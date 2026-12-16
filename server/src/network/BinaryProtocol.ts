/**
 * 二进制帧协议（V20 性能优化）。
 *
 * 背景：原协议用 JSON 文本帧，game_snapshot 每秒 20~30 次、含全部玩家/子弹/道具，
 * 每帧 JSON.stringify + 客户端 JSON.parse 是大报文主线开销。改为二进制：
 *
 *   帧格式：[ typeId:u8 ][ payload ... ]
 *   - GAME_SNAPSHOT：紧凑定长二进制（去键名、数值用定宽），解码后对象结构与 JSON 版完全一致。
 *   - INPUT：紧凑定长二进制（上行高频）。
 *   - 其它低频事件：payload = UTF-8(JSON)，仅首字节换成长度更短的 typeId。
 *
 * 设计原则：解码产物与旧 JSON 版字段一一对应，上层 game.js / render.js 零改动。
 * 时间戳（phaseUntil 等）在快照里用"剩余毫秒"传输，解码时以收到时刻重建绝对时间，
 * 避免 large number 精度问题且与客户端 Date.now() 同一时基。
 */

import { MsgType, type MsgTypeName, type Envelope } from './Protocol';
import type {
  GameSnapshotData, PlayerSnapshot, BulletSnapshot,
  ArtilleryShellSnapshot, PickupSnapshot,
} from './Protocol';

// 消息类型 ID（两端必须一致；客户端 web/js/codec.js 有对应表）
export const TypeId = {
  // C->S
  REGISTER: 1,
  AUTHENTICATE: 2,
  INPUT: 3,
  SHOOT: 4,
  ARTILLERY: 5,
  PING: 6,
  GET_LEADERBOARD: 7,
  UPDATE_PROFILE: 8,
  EMOTE: 9,
  RESPAWN: 10,
  // S->C
  AUTH_SUCCESS: 17,
  AUTH_FAILED: 18,
  GAME_SNAPSHOT: 19,
  PLAYER_JOINED: 20,
  PLAYER_LEFT: 21,
  PLAYER_KILLED: 22,
  PLAYER_RESPAWNED: 23,
  ARTILLERY_LAUNCHED: 24,
  ARTILLERY_EXPLODED: 25,
  BULLET_WALL_IMPACT: 26,
  HIT: 27,
  SHIELD_BLOCK: 28,
  PICKUP_COLLECTED: 29,
  LEADERBOARD: 30,
  ROOM_FULL: 31,
  ERROR: 32,
  PONG: 33,
  AIRDROP_EVENT: 34,
  WORLD_STATE: 35,
  PROFILE_UPDATED: 36,
  EMOTE_BROADCAST: 37,
} as const;

const ID_TO_TYPE: Record<number, MsgTypeName> = {
  [TypeId.REGISTER]: MsgType.REGISTER,
  [TypeId.AUTHENTICATE]: MsgType.AUTHENTICATE,
  [TypeId.INPUT]: MsgType.INPUT,
  [TypeId.SHOOT]: MsgType.SHOOT,
  [TypeId.ARTILLERY]: MsgType.ARTILLERY,
  [TypeId.PING]: MsgType.PING,
  [TypeId.GET_LEADERBOARD]: MsgType.GET_LEADERBOARD,
  [TypeId.UPDATE_PROFILE]: MsgType.UPDATE_PROFILE,
  [TypeId.EMOTE]: MsgType.EMOTE,
  [TypeId.RESPAWN]: MsgType.RESPAWN,
  [TypeId.AUTH_SUCCESS]: MsgType.AUTH_SUCCESS,
  [TypeId.AUTH_FAILED]: MsgType.AUTH_FAILED,
  [TypeId.GAME_SNAPSHOT]: MsgType.GAME_SNAPSHOT,
  [TypeId.PLAYER_JOINED]: MsgType.PLAYER_JOINED,
  [TypeId.PLAYER_LEFT]: MsgType.PLAYER_LEFT,
  [TypeId.PLAYER_KILLED]: MsgType.PLAYER_KILLED,
  [TypeId.PLAYER_RESPAWNED]: MsgType.PLAYER_RESPAWNED,
  [TypeId.ARTILLERY_LAUNCHED]: MsgType.ARTILLERY_LAUNCHED,
  [TypeId.ARTILLERY_EXPLODED]: MsgType.ARTILLERY_EXPLODED,
  [TypeId.BULLET_WALL_IMPACT]: MsgType.BULLET_WALL_IMPACT,
  [TypeId.HIT]: MsgType.HIT,
  [TypeId.SHIELD_BLOCK]: MsgType.SHIELD_BLOCK,
  [TypeId.PICKUP_COLLECTED]: MsgType.PICKUP_COLLECTED,
  [TypeId.LEADERBOARD]: MsgType.LEADERBOARD,
  [TypeId.ROOM_FULL]: MsgType.ROOM_FULL,
  [TypeId.ERROR]: MsgType.ERROR,
  [TypeId.PONG]: MsgType.PONG,
  [TypeId.AIRDROP_EVENT]: MsgType.AIRDROP_EVENT,
  [TypeId.WORLD_STATE]: MsgType.WORLD_STATE,
  [TypeId.PROFILE_UPDATED]: MsgType.PROFILE_UPDATED,
  [TypeId.EMOTE_BROADCAST]: MsgType.EMOTE_BROADCAST,
};

const TYPE_TO_ID: Record<string, number> = {};
for (const id of Object.keys(ID_TO_TYPE)) {
  TYPE_TO_ID[ID_TO_TYPE[Number(id)]] = Number(id);
}

// ---------------------------------------------------------------------------
// 工具：可扩容 Buffer 写入器（避免手工算偏移出错）
// ---------------------------------------------------------------------------
class Writer {
  private buf: Buffer;
  private off = 0;
  constructor(initial = 256) { this.buf = Buffer.allocUnsafe(initial); }
  private ensure(n: number): void {
    if (this.off + n <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.off + n) cap *= 2;
    const next = Buffer.allocUnsafe(cap);
    this.buf.copy(next, 0, 0, this.off);
    this.buf = next;
  }
  u8(v: number): this { this.ensure(1); this.buf.writeUInt8(v & 0xff, this.off); this.off += 1; return this; }
  i8(v: number): this { this.ensure(1); this.buf.writeInt8(Math.max(-128, Math.min(127, v | 0)), this.off); this.off += 1; return this; }
  u16(v: number): this { this.ensure(2); this.buf.writeUInt16LE(v & 0xffff, this.off); this.off += 2; return this; }
  i16(v: number): this { this.ensure(2); this.buf.writeInt16LE(Math.max(-32768, Math.min(32767, v | 0)), this.off); this.off += 2; return this; }
  u32(v: number): this { this.ensure(4); this.buf.writeUInt32LE(v >>> 0, this.off); this.off += 4; return this; }
  f64(v: number): this { this.ensure(8); this.buf.writeDoubleLE(v, this.off); this.off += 8; return this; }
  // 定点数：保留 1/100 精度，范围足够坐标/角度/速度
  fixed(v: number): this { return this.i32(Math.round(v * 100)); }
  i32(v: number): this { this.ensure(4); this.buf.writeInt32LE(v | 0, this.off); this.off += 4; return this; }
  str(s: string): this {
    const str = String(s ?? '');
    const byteLen = Math.min(Buffer.byteLength(str, 'utf8'), 0xffff);
    this.ensure(2 + byteLen);
    this.buf.writeUInt16LE(byteLen, this.off);
    this.off += 2;
    if (byteLen > 0) {
      this.buf.write(str, this.off, byteLen, 'utf8');
      this.off += byteLen;
    }
    return this;
  }
  bytes(): Buffer { return this.buf.subarray(0, this.off); }
}

class Reader {
  private buf: Buffer;
  private off = 0;
  constructor(buf: Buffer) { this.buf = buf; }
  private need(n: number): void {
    if (this.off + n > this.buf.length) throw new Error('binary frame truncated');
  }
  u8(): number { this.need(1); const v = this.buf.readUInt8(this.off); this.off += 1; return v; }
  i8(): number { this.need(1); const v = this.buf.readInt8(this.off); this.off += 1; return v; }
  u16(): number { this.need(2); const v = this.buf.readUInt16LE(this.off); this.off += 2; return v; }
  i16(): number { this.need(2); const v = this.buf.readInt16LE(this.off); this.off += 2; return v; }
  u32(): number { this.need(4); const v = this.buf.readUInt32LE(this.off); this.off += 4; return v; }
  i32(): number { this.need(4); const v = this.buf.readInt32LE(this.off); this.off += 4; return v; }
  f64(): number { this.need(8); const v = this.buf.readDoubleLE(this.off); this.off += 8; return v; }
  fixed(): number { return this.i32() / 100; }
  str(): string {
    const len = this.u16();
    this.need(len);
    const s = this.buf.toString('utf8', this.off, this.off + len);
    this.off += len;
    return s;
  }
  done(): boolean { return this.off >= this.buf.length; }
}

// ---------------------------------------------------------------------------
// 快照二进制编码
// ---------------------------------------------------------------------------
const SNAP_VERSION = 1;

function encodeSnapshot(data: GameSnapshotData, now: number): Buffer {
  // V23 性能优化：按实体数量预估缓冲容量，避免每帧快照反复扩容拷贝
  const est = 64
    + data.players.length * 112
    + data.bullets.length * 56
    + data.shells.length * 64
    + data.pickups.length * 32;
  const w = new Writer(est);
  w.u8(SNAP_VERSION);
  w.u32(data.serverTick >>> 0);
  w.f64(now); // 基准时刻 f64（Date.now() 超出 u32 范围，必须用双精度）
  w.u16(data.players.length);
  w.u16(data.bullets.length);
  w.u16(data.shells.length);
  w.u16(data.pickups.length);

  for (const p of data.players) {
    w.fixed(p.x); w.fixed(p.y);
    w.fixed(p.aimAngle);
    w.fixed(p.velX); w.fixed(p.velY);
    w.i16(p.health); w.i16(p.maxHealth);
    w.i16(p.kills); w.i16(p.deaths);
    w.i32(p.survivalMs | 0);
    // 标志位打包
    let flags = 0;
    if (p.alive) flags |= 1;
    if (p.sprint) flags |= 2;
    if (p.phased) flags |= 4;
    if (p.spreading) flags |= 8;
    if (p.rapid) flags |= 16;
    if (p.bursting) flags |= 32;
    if (p.giant) flags |= 64;
    if (p.hideCorpse) flags |= 128;
    w.u8(flags);
    w.i16(p.bonusBounces); w.i16(p.maxBounces); w.i16(p.shield);
    // 到期时间 -> 剩余毫秒（u32，封顶 ~49 天，足够）
    w.u32(Math.max(0, Math.min(0xffffffff, p.phaseUntil - now)));
    w.u32(Math.max(0, Math.min(0xffffffff, p.spreadUntil - now)));
    w.u32(Math.max(0, Math.min(0xffffffff, p.rapidUntil - now)));
    w.u32(Math.max(0, Math.min(0xffffffff, p.burstUntil - now)));
    w.str(p.playerId); w.str(p.nickname);
  }

  for (const b of data.bullets) {
    w.fixed(b.x); w.fixed(b.y);
    w.fixed(b.angle);
    w.fixed(b.velocityX); w.fixed(b.velocityY);
    const bFlags = (b.bounceCount & 0x0f)
      | (b.homing ? 0x10 : 0)
      | (b.frost ? 0x20 : 0)
      | (b.laser ? 0x40 : 0)
      | (b.giant ? 0x80 : 0);
    w.u8(bFlags);
    w.str(b.bulletId); w.str(b.ownerId);
  }

  for (const s of data.shells) {
    w.fixed(s.fromX); w.fixed(s.fromY);
    w.fixed(s.toX); w.fixed(s.toY);
    w.i32(Math.round(s.bornAt - now)); // 相对基准的有符号毫秒（已升空则为负）
    w.i32(Math.round(s.landAt - now));
    // 说明：shells 客户端渲染并不使用（高射炮弹道走 artillery_launched 事件），
    // 保留字段只为与 JSON 版对象结构一致。
    w.str(s.shellId); w.str(s.ownerId);
  }

  for (const pk of data.pickups) {
    w.u8(pickupTypeToId(pk.type));
    w.fixed(pk.x); w.fixed(pk.y);
    w.str(pk.pickupId);
  }
  return w.bytes();
}

const PICKUP_TYPES = [
  'bounce', 'phase', 'heal', 'shield', 'spread', 'rapid', 'health', 'burst', 'giant',
  'homing', 'frost', 'laser', 'mine', 'magnet', 'mini', 'art_spread',
];
function pickupTypeToId(t: string): number {
  const i = PICKUP_TYPES.indexOf(t);
  return i < 0 ? 255 : i;
}
function pickupIdToType(id: number): string {
  return PICKUP_TYPES[id] || 'bounce';
}

// ---------------------------------------------------------------------------
// 输入上行编码/解码：[ id ][ sequence u32 ][ moveX i8 ][ moveY i8 ][ aim fixed ][ sprint u8 ]
// ---------------------------------------------------------------------------
function encodeInput(data: Record<string, unknown>): Buffer {
  const w = new Writer(20);
  w.u32(Number(data.sequence ?? 0) >>> 0);
  w.i8(Math.round(Math.max(-1, Math.min(1, Number(data.moveX ?? 0))) * 100));
  w.i8(Math.round(Math.max(-1, Math.min(1, Number(data.moveY ?? 0))) * 100));
  w.fixed(Number(data.aimAngle ?? 0));
  w.u8(data.sprint === true ? 1 : 0);
  return w.bytes();
}

function decodeInput(buf: Buffer): Record<string, unknown> {
  const r = new Reader(buf);
  const sequence = r.u32();
  const moveX = r.i8() / 100;
  const moveY = r.i8() / 100;
  const aimAngle = r.fixed();
  const sprint = r.u8() === 1;
  return { sequence, moveX, moveY, aimAngle, sprint };
}

// ---------------------------------------------------------------------------
// 帧封装
// ---------------------------------------------------------------------------
/** 编码一帧为二进制 Buffer。 */
export function encodeFrame(type: MsgTypeName, data: unknown, now = Date.now()): Buffer {
  const id = TYPE_TO_ID[type];
  if (id === undefined) throw new Error('unknown msg type: ' + type);
  if (type === MsgType.GAME_SNAPSHOT) {
    const body = encodeSnapshot(data as GameSnapshotData, now);
    const out = Buffer.allocUnsafe(1 + body.length);
    out.writeUInt8(id, 0);
    body.copy(out, 1);
    return out;
  }
  if (type === MsgType.INPUT) {
    const body = encodeInput(data as Record<string, unknown>);
    const out = Buffer.allocUnsafe(1 + body.length);
    out.writeUInt8(id, 0);
    body.copy(out, 1);
    return out;
  }
  // 低频事件：首字节 id + UTF-8(JSON(data))。type 已在帧头，payload 只存 data 本身。
  const json = Buffer.from(JSON.stringify(data ?? {}), 'utf8');
  const out = Buffer.allocUnsafe(1 + json.length);
  out.writeUInt8(id, 0);
  json.copy(out, 1);
  return out;
}

/** 解码一帧。返回 null 表示非法/不认识。 */
export function decodeFrame(buf: Buffer, now = Date.now()): Envelope | null {
  try {
    if (!buf || buf.length < 1) return null;
    const id = buf.readUInt8(0);
    const type = ID_TO_TYPE[id];
    if (!type) return null;
    const body = buf.subarray(1);

    if (type === MsgType.INPUT) {
      return { type, data: decodeInput(body) };
    }
    if (type === MsgType.GAME_SNAPSHOT) {
      // 兼容旧客户端 JSON 版快照：payload 以 '{' 开头
      if (body[0] === 0x7b) {
        return { type, data: JSON.parse(body.toString('utf8')) as GameSnapshotData };
      }
      return { type, data: decodeSnapshot(body, now) };
    }
    // 其余低频事件（register/auth/ping/leaderboard/特效）payload 是 JSON(data)。
    // 兼容旧客户端发的 {type,data} 整包格式。
    let data: unknown = {};
    if (body.length > 0) {
      const parsed = JSON.parse(body.toString('utf8'));
      if (parsed && typeof parsed === 'object' && parsed.type === type && 'data' in parsed) {
        data = parsed.data;
      } else {
        data = parsed;
      }
    }
    return { type, data };
  } catch {
    return null;
  }
}

/** 只在服务端用：把解码后的快照二进制还原成对象（供测试）。 */
export function decodeSnapshot(body: Buffer, now = Date.now()): GameSnapshotData {
  const r = new Reader(body);
  const version = r.u8();
  if (version !== SNAP_VERSION) throw new Error('unsupported snapshot version: ' + version);
  const serverTick = r.u32();
  const base = r.f64(); // 编码基准时刻（f64）
  const np = r.u16(), nb = r.u16(), ns = r.u16(), nk = r.u16();

  const players: PlayerSnapshot[] = [];
  for (let i = 0; i < np; i++) {
    const x = r.fixed(), y = r.fixed();
    const aimAngle = r.fixed();
    const velX = r.fixed(), velY = r.fixed();
    const health = r.i16(), maxHealth = r.i16();
    const kills = r.i16(), deaths = r.i16();
    const survivalMs = r.i32();
    const flags = r.u8();
    const bonusBounces = r.i16(), maxBounces = r.i16(), shield = r.i16();
    // remain=0 表示"无增益"（原值为 0），还原为 0；否则 base+remain 重建绝对时间
    const toUntil = (remain: number): number => remain === 0 ? 0 : base + remain;
    const phaseUntil = toUntil(r.u32());
    const spreadUntil = toUntil(r.u32());
    const rapidUntil = toUntil(r.u32());
    const burstUntil = toUntil(r.u32());
    const playerId = r.str(); const nickname = r.str();
    players.push({
      playerId, nickname, x, y, aimAngle,
      health, maxHealth, kills, deaths,
      alive: !!(flags & 1), survivalMs,
      sprint: !!(flags & 2),
      velX, velY, bonusBounces, maxBounces,
      phaseUntil, phased: !!(flags & 4), shield,
      spreadUntil, spreading: !!(flags & 8),
      rapidUntil, rapid: !!(flags & 16),
      burstUntil, bursting: !!(flags & 32),
      ...(flags & 64 ? { giant: true } : {}),
      ...(flags & 128 ? { hideCorpse: true } : {}),
    });
  }

  const bullets: BulletSnapshot[] = [];
  for (let i = 0; i < nb; i++) {
    const x = r.fixed(), y = r.fixed();
    const angle = r.fixed();
    const velocityX = r.fixed(), velocityY = r.fixed();
    const rawBounce = r.u8();
    const bounceCount = rawBounce & 0x0f;
    const isHoming = !!(rawBounce & 0x10);
    const isFrost = !!(rawBounce & 0x20);
    const isLaser = !!(rawBounce & 0x40);
    const isGiant = !!(rawBounce & 0x80);
    const bulletId = r.str(); const ownerId = r.str();
    bullets.push({
      bulletId, ownerId, x, y, angle, velocityX, velocityY, bounceCount,
      ...(isGiant ? { giant: true } : {}),
      ...(isHoming ? { homing: true } : {}),
      ...(isFrost ? { frost: true } : {}),
      ...(isLaser ? { laser: true } : {}),
    });
  }

  const shells: ArtilleryShellSnapshot[] = [];
  for (let i = 0; i < ns; i++) {
    const fromX = r.fixed(), fromY = r.fixed();
    const toX = r.fixed(), toY = r.fixed();
    const bornAt = base + r.i32();
    const landAt = base + r.i32();
    const shellId = r.str(); const ownerId = r.str();
    shells.push({ shellId, ownerId, fromX, fromY, toX, toY, bornAt, landAt });
  }

  const pickups: PickupSnapshot[] = [];
  for (let i = 0; i < nk; i++) {
    const type = pickupIdToType(r.u8());
    const x = r.fixed(), y = r.fixed();
    const pickupId = r.str();
    pickups.push({ pickupId, type, x, y });
  }

  return { serverTick, players, bullets, shells, pickups };
}
