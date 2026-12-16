import { config } from '../config/GameConfig';
import type { DatabaseService } from '../database/Database';
import { createPlayer, resetMotion, TANK_CLASSES, type Player, type TankClass } from '../models/Player';
import { createBullet, type Bullet } from '../models/Bullet';
import { createArtilleryShell, type ArtilleryShell } from '../models/ArtilleryShell';
import { createPickup, type Pickup } from '../models/Pickup';
import type { Vec2 } from './Geometry';
import {
  add, scale, sub, len, normalize, clamp, lenSq,
  closestPointOnSegment, clearanceToWall, resolveCircleWall, circleWallNormal,
  reflect, sweepCircleWall, sweepSegmentCircle,
} from './Geometry';
import { SpatialGrid } from './SpatialGrid';
import { SpawnManager } from './SpawnManager';
import {
  MsgType, send, type GameSnapshotData, type PlayerSnapshot,
  type BulletSnapshot, type PickupSnapshot,
} from '../network/Protocol';
import { encodeFrame } from '../network/BinaryProtocol';
import type WebSocket from 'ws';

interface ClientConn {
  ws: WebSocket;
  playerId: string | null;
  socketId: string;
}

/**
 * V14 连射待发射队列：一次射击触发的后续轮次，由 tick 按 burstIntervalMs 驱动。
 * 同一方向内的多发角度相同（跟随发射瞬间的瞄准角），仅发射时刻不同。
 */
interface PendingBurst {
  offsets: number[];   // 本组待发射的角度偏移集合（由霰弹方向决定）
  roundsLeft: number;  // 剩余轮数
  nextAt: number;      // 下一轮发射的服务端时间 ms
  maxBounces: number;  // 发射瞬间锁定的反弹次数（不追溯后续变化）
}

/**
 * 单房间：所有玩家/炮弹权威状态、固定步长 tick、碰撞与结算。
 * 依据 tank.txt §7-§10：服务端负责最终碰撞、射击间隔、反弹次数。
 */
export class GameRoom {
  private players = new Map<string, Player>();       // playerId -> Player
  private bullets = new Map<string, Bullet>();       // bulletId -> Bullet
  private shells = new Map<string, ArtilleryShell>();// 高射炮弹（越障、落点范围伤害）
  private pickups = new Map<string, Pickup>();       // V6 地图道具（反弹 +1）
  private pendingBursts = new Map<string, PendingBurst>(); // V14 playerId -> 连射待发射队列
  private conns = new Map<string, ClientConn>();     // socketId -> conn
  private grid: SpatialGrid<(typeof config.walls)[number]>;
  private spawns = new SpawnManager();
  private db: DatabaseService;
  private tickCount = 0;
  private seq = 0;
  private lastPickupSpawnAt = 0;
  private nextAirdropAt = 0;
  private airdrop: {
    id: string;
    x: number;
    y: number;
    phase: 'incoming' | 'landed';
    landAt: number;
    expireAt: number;
  } | null = null;
  // 互动地形机关：加速带、草丛隐身区、可破坏再生木箱
  private boostPads: { id: string; x: number; y: number; r: number }[] = [];
  private bushes: { id: string; x: number; y: number; r: number }[] = [];
  private crates: { id: string; x: number; y: number; r: number; hp: number; maxHp: number; respawnAt: number }[] = [];
  private portals: { id: string; pair: number; x: number; y: number; r: number; color: string }[] = [];
  private frenzyZone: { x: number; y: number; r: number; endAt: number } | null = null;
  private nextFrenzyAt = 0;
  // 地雷陷阱列表（由 mine 道具布设，存在 45s，敌方靠近 38px 引爆）
  private mines: { id: string; ownerId: string; x: number; y: number; expireAt: number }[] = [];
  private lastStatusSyncAt = 0;
  // 地图新机关：连锁爆炸油桶、冰面漂移区、泥沼减速区、定时开合激光门
  private barrels: { id: string; x: number; y: number; r: number; alive: boolean; chainAt: number; chainOwner: string; respawnAt: number }[] = [];
  private iceZones: { id: string; x: number; y: number; r: number }[] = [];
  private mudZones: { id: string; x: number; y: number; r: number }[] = [];
  private laserGates: { id: string; startX: number; startY: number; endX: number; endY: number; thickness: number; active: boolean }[] = [];
  private nextGateToggleAt = 0;
  private lastLaserBurnAt = new Map<string, number>();
  // 全图特殊天气突袭事件（反弹风暴 / 高射炮轰炸时刻，每 105s 轮换 20s）
  private weather: { type: 'ricochet_storm' | 'artillery_blitz'; label: string; endAt: number } | null = null;
  private nextWeatherAt = 0;
  private weatherToggle = 0;
  // 高射炮炸毁的内墙（wallId -> 复原时间戳 ms，10 秒后自动复原）
  private brokenWalls = new Map<string, number>();
  private wallById = new Map<string, typeof config.walls[number]>();
  // 轻量 AI 补位：当在线真人不足 BOT_FILL_MIN 时自动补足，真人加入自动让位，无人时清空
  private botTarget = Number(process.env.BOT_FILL_MIN ?? 6);
  private lastBotManageAt = 0;
  private botBrains = new Map<string, { nextThinkAt: number; dirX: number; dirY: number; lastX: number; lastY: number }>();
  private botSeq = 0;
  private tickTimer: NodeJS.Timeout | null = null;
  private leaderboardTimer: NodeJS.Timeout | null = null;

  constructor(db: DatabaseService) {
    this.db = db;
    this.grid = new SpatialGrid(config.map.width, config.map.height, 300);
    this.grid.insertAll(config.walls);
    for (const w of config.walls) this.wallById.set(w.id, w);
    this.initTerrainGimmicks();
  }

  /** 初始化地图互动机关（自动避开墙体，确保不卡墙）。 */
  private initTerrainGimmicks(): void {
    const pickSafe = (cx: number, cy: number, clear: number): Vec2 => {
      const offsets = [[0,0],[70,0],[-70,0],[0,70],[0,-70],[80,80],[-80,-80],[80,-80],[-80,80]];
      for (const [ox, oy] of offsets) {
        const p = { x: Math.round(cx + ox), y: Math.round(cy + oy) };
        const near = this.grid.query(p.x, p.y, clear + 60);
        if (!near.some(w => clearanceToWall(p, w) < clear)) return p;
      }
      return { x: Math.round(cx), y: Math.round(cy) };
    };
    const padAnchors = [
      [830, 830], [3170, 3170], [3170, 830], [830, 3170], [2000, 1170], [2000, 2830],
    ];
    this.boostPads = padAnchors.map(([x, y], i) => {
      const p = pickSafe(x, y, 42);
      return { id: `BP_${i}`, x: p.x, y: p.y, r: 78 };
    });
    const bushAnchors = [
      [1050, 1750], [2950, 2250], [1750, 2950], [2250, 1050],
      [1050, 2950], [2950, 1050], [1500, 1100], [2500, 2900],
    ];
    this.bushes = bushAnchors.map(([x, y], i) => {
      const p = pickSafe(x, y, 36);
      return { id: `BS_${i}`, x: p.x, y: p.y, r: 142 };
    });
    const crateAnchors = [
      // 中腹木箱
      [1500, 1500], [2500, 2500], [2500, 1500], [1500, 2500],
      [2000, 1500], [2000, 2500], [1500, 2000], [2500, 2000],
      // 边缘区域增设木箱
      [420, 1300], [420, 2700], [3580, 1300], [3580, 2700],
      [1300, 420], [2700, 420], [1300, 3580], [2700, 3580],
    ];
    this.crates = crateAnchors.map(([x, y], i) => {
      const p = pickSafe(x, y, 46);
      return { id: `CR_${i}`, x: p.x, y: p.y, r: 24, hp: 3, maxHp: 3, respawnAt: 0 };
    });
    // 2 对双向传送门（蓝门对：左上 <-> 右下；紫门对：右上 <-> 左下）
    const portalDefs: [number, number, number, string][] = [
      [520, 520, 0, '#29b6f6'], [3480, 3480, 0, '#29b6f6'],
      [3480, 520, 1, '#ab47bc'], [520, 3480, 1, '#ab47bc'],
    ];
    this.portals = portalDefs.map(([x, y, pair, color], i) => {
      const p = pickSafe(x, y, 48);
      return { id: `PT_${i}`, pair, x: p.x, y: p.y, r: 34, color };
    });
    // 12 个红色油桶（中腹连环桶 + 边缘区域油桶，边缘交火更刺激）
    const barrelAnchors = [
      [1820, 1820], [1915, 1845],
      [2180, 2180], [2085, 2155],
      [1200, 1200], [2800, 2800],
      [460, 2000], [3540, 2000], [2000, 460], [2000, 3540],
      [780, 780], [3220, 3220],
    ];
    this.barrels = barrelAnchors.map(([x, y], i) => {
      const p = pickSafe(x, y, 40);
      return { id: `BR_${i}`, x: p.x, y: p.y, r: 21, alive: true, chainAt: 0, chainOwner: '', respawnAt: 0 };
    });
    // 冰面漂移区（3 块大面积）与泥沼减速区（3 块大面积）
    this.iceZones = [[1150, 2250], [2850, 1750], [2000, 680]].map(([x, y], i) => {
      const p = pickSafe(x, y, 40);
      return { id: `ICE_${i}`, x: p.x, y: p.y, r: 215 };
    });
    this.mudZones = [[2250, 1150], [1750, 2850], [2000, 3320]].map(([x, y], i) => {
      const p = pickSafe(x, y, 40);
      return { id: `MUD_${i}`, x: p.x, y: p.y, r: 165 };
    });
    // 3 道定时开合激光门（每 10 秒红绿切换）
    this.laserGates = [
      { id: 'LG_0', startX: 1920, startY: 1680, endX: 2080, endY: 1680, thickness: 12, active: true },
      { id: 'LG_1', startX: 1920, startY: 2320, endX: 2080, endY: 2320, thickness: 12, active: true },
      { id: 'LG_2', startX: 1680, startY: 1920, endX: 1680, endY: 2080, thickness: 12, active: false },
    ];
  }

  private aliveBarrelsPayload() {
    return this.barrels.filter(b => b.alive).map(b => ({ id: b.id, x: b.x, y: b.y, r: b.r }));
  }

  private broadcastBarrels(): void {
    this.broadcast(MsgType.WORLD_STATE, { barrels: this.aliveBarrelsPayload() });
  }

  private brokenWallsPayload(now: number): { id: string; remainMs: number }[] {
    const out: { id: string; remainMs: number }[] = [];
    for (const [id, until] of this.brokenWalls) {
      out.push({ id, remainMs: Math.max(0, until - now) });
    }
    return out;
  }

  private broadcastBrokenWalls(now: number): void {
    this.broadcast(MsgType.WORLD_STATE, { brokenWalls: this.brokenWallsPayload(now) });
  }

  private findPairedPortal(id: string, pair: number) {
    for (const pt of this.portals) {
      if (pt.pair === pair && pt.id !== id) return pt;
    }
    return null;
  }

  private isInFrenzyZone(pos: Vec2): boolean {
    if (!this.frenzyZone) return false;
    const dx = pos.x - this.frenzyZone.x, dy = pos.y - this.frenzyZone.y;
    return dx * dx + dy * dy <= this.frenzyZone.r * this.frenzyZone.r;
  }

  private aliveCratesPayload() {
    return this.crates
      .filter(c => c.hp > 0)
      .map(c => ({ id: c.id, x: c.x, y: c.y, r: c.r, hp: c.hp, maxHp: c.maxHp }));
  }

  private broadcastCrates(): void {
    this.broadcast(MsgType.WORLD_STATE, { crates: this.aliveCratesPayload() });
  }

  private broadcastMines(): void {
    this.broadcast(MsgType.WORLD_STATE, {
      mines: this.mines.map(m => ({ id: m.id, ownerId: m.ownerId, x: m.x, y: m.y })),
    });
  }

  private tankRadiusOf(p: Player, now: number): number {
    return config.tank.radius * (p.miniUntil > now ? 0.7 : 1);
  }

  private profilesPayload(): Record<string, { skin: string; tankClass: TankClass }> {
    const out: Record<string, { skin: string; tankClass: TankClass }> = {};
    for (const p of this.players.values()) {
      out[p.id] = { skin: p.skin, tankClass: p.tankClass };
    }
    return out;
  }

  /** 游戏内更新玩家昵称、坦克流派与涂装（由 ESC 菜单发起，按比例调整生命避免白嫖回血）。 */
  updatePlayerProfile(
    player: Player,
    nickname: string,
    tankClass: TankClass,
    skin: string,
  ): void {
    const oldMax = this.effectiveMaxHealth(player);
    const ratio = oldMax > 0 ? player.health / oldMax : 1;
    player.nickname = nickname;
    player.tankClass = tankClass;
    player.skin = skin;
    const newMax = this.effectiveMaxHealth(player);
    if (player.alive) {
      player.health = Math.max(1, Math.min(newMax, Math.round(newMax * ratio)));
    }
    this.broadcastProfiles();
    this.broadcast(MsgType.LEADERBOARD, { players: this.liveLeaderboard() });
  }

  private lastEmoteAt = new Map<string, number>();

  /** 快捷表情气泡：白名单校验 + 1.5s 节流防刷屏。 */
  handleEmote(player: Player, emote: string, now: number): void {
    const allowed = ['😎', '😂', '🔥', '😱'];
    if (!allowed.includes(emote)) return;
    const prev = this.lastEmoteAt.get(player.id) ?? 0;
    if (now - prev < 1500) return;
    this.lastEmoteAt.set(player.id, now);
    this.broadcast(MsgType.EMOTE_BROADCAST, { playerId: player.id, emote });
  }

  private broadcastProfiles(): void {
    this.broadcast(MsgType.WORLD_STATE, { profiles: this.profilesPayload() });
  }

  get playerCount(): number { return this.players.size; }
  get humanCount(): number {
    let n = 0;
    for (const p of this.players.values()) if (!p.isBot) n++;
    return n;
  }
  get isFull(): boolean { return this.humanCount >= config.server.maxPlayers; }

  addConnection(ws: WebSocket, socketId: string): void {
    this.conns.set(socketId, { ws, playerId: null, socketId });
  }

  removeConnection(socketId: string): void {
    const conn = this.conns.get(socketId);
    if (!conn) return;
    if (conn.playerId) {
      const p = this.players.get(conn.playerId);
      if (p && p.socketId === socketId) {
        this.pendingBursts.delete(conn.playerId);
        this.players.delete(conn.playerId);
        this.broadcast(MsgType.PLAYER_LEFT, {
          playerId: p.id, nickname: p.nickname, isBot: !!p.isBot,
        }, socketId);
        this.broadcastProfiles();
      }
    }
    this.conns.delete(socketId);
  }

  /** 绑定玩家进房间。AUTH_SUCCESS 由 MessageHandler 统一发送（携带 token），此处不发。 */
  bindPlayerWithStats(
    socketId: string, player: Player, stats: { totalKills: number; totalDeaths: number },
  ): void {
    const conn = this.conns.get(socketId);
    if (!conn) return;
    conn.playerId = player.id;
    player.totalKills = stats.totalKills;
    player.totalDeaths = stats.totalDeaths;
    const now = Date.now();
    player.spawnedAt = now;          // V13 开始计时本次存活
    player.invulnUntil = now + 2000; // 出生前 2 秒无敌保护
    // 真人加入时，若房间人数超过补位目标且存在机器人，先让一名机器人退场让位
    if (!player.isBot && this.players.size >= this.botTarget) {
      this.removeOneBot();
    }
    this.players.set(player.id, player);
    this.broadcast(MsgType.PLAYER_JOINED, {
      playerId: player.id, nickname: player.nickname, invulnMs: 2000, isBot: !!player.isBot,
    }, socketId);
    // 下发地图互动机关（加速带、草丛、木箱、传送门、狂暴圈）与全体涂装/职业
    this.sendToSocket(socketId, MsgType.WORLD_STATE, {
      boostPads: this.boostPads,
      bushes: this.bushes,
      crates: this.aliveCratesPayload(),
      portals: this.portals,
      frenzyZone: this.frenzyZone ? {
        x: this.frenzyZone.x, y: this.frenzyZone.y, r: this.frenzyZone.r,
        remainMs: Math.max(0, this.frenzyZone.endAt - Date.now()),
      } : null,
      mines: this.mines.map(m => ({ id: m.id, ownerId: m.ownerId, x: m.x, y: m.y })),
      barrels: this.aliveBarrelsPayload(),
      iceZones: this.iceZones,
      mudZones: this.mudZones,
      laserGates: this.laserGates,
      brokenWalls: this.brokenWallsPayload(now),
      weather: this.weather ? {
        type: this.weather.type, label: this.weather.label,
        remainMs: Math.max(0, this.weather.endAt - Date.now()),
      } : null,
      profiles: this.profilesPayload(),
    });
    // 通知其他玩家新进玩家的涂装/职业
    this.broadcast(MsgType.WORLD_STATE, { profiles: this.profilesPayload() }, socketId);
    // 若场上存在预告中或已落地的黄金空投，同步给新进玩家
    if (this.airdrop) {
      this.sendToSocket(socketId, MsgType.AIRDROP_EVENT, {
        phase: this.airdrop.phase,
        id: this.airdrop.id,
        x: this.airdrop.x,
        y: this.airdrop.y,
        remainMs: Math.max(0, this.airdrop.landAt - Date.now()),
      });
    }
  }

  hasPlayer(playerId: string): boolean { return this.players.has(playerId); }

  /** 昵称归一化：去首尾空白、全/半角统一、忽略大小写，用于同名判定。 */
  static normalizeNickname(nickname: string): string {
    return String(nickname ?? '').trim().normalize('NFKC').toLowerCase();
  }

  /** 是否已有其他在线玩家使用该昵称（exceptPlayerId：同一身份重连不算冲突）。 */
  isNicknameOnline(nickname: string, exceptPlayerId?: string): boolean {
    const key = GameRoom.normalizeNickname(nickname);
    if (!key) return false;
    for (const p of this.players.values()) {
      if (p.id !== exceptPlayerId && GameRoom.normalizeNickname(p.nickname) === key) return true;
    }
    return false;
  }

  pickInitialSpawn(): Vec2 {
    return this.spawns.pickSpawn(this.players.values());
  }

  kickSocket(socketId: string, reason: string): void {
    const conn = this.conns.get(socketId);
    if (!conn) return;
    send(conn.ws, MsgType.ERROR, { reason });
    this.removeConnection(socketId);
    try { conn.ws.close(4001, reason); } catch { /* 已断开 */ }
  }

  sendToSocket(socketId: string, type: string, data: unknown): void {
    const conn = this.conns.get(socketId);
    if (conn && conn.ws.readyState === 1) {
      send(conn.ws, type as never, data);
    }
  }

  getPlayerBySocket(socketId: string): Player | null {
    const conn = this.conns.get(socketId);
    if (!conn || !conn.playerId) return null;
    return this.players.get(conn.playerId) ?? null;
  }

  handleInput(player: Player, data: Record<string, unknown>, now: number): void {
    const seq = Number(data.sequence ?? 0);
    if (seq < player.lastMoveSeq) return;   // 丢弃乱序旧包
    player.lastMoveSeq = seq;
    player.lastInput = {
      moveX: clamp(Number(data.moveX ?? 0), -1, 1),
      moveY: clamp(Number(data.moveY ?? 0), -1, 1),
      sprint: data.sprint === true,
    };
    player.aimAngle = Number(data.aimAngle ?? player.aimAngle);
  }

  /**
   * 惯性移动积分（服务端权威）。依据用户 V2 需求：加速/减速/Shift 冲刺。
   * 目标速度 = 方向 × 基础速度 × (冲刺?倍率:1)
   * 当前速度按加速度逼近目标速度（有输入）或按摩擦衰减到 0（无输入）；
   * 反向输入时用更大加速度，转向更利落。位置 = 位置 + 速度 × dt。
   */
  private integrateMovement(p: Player, dt: number): void {
    const { moveX, moveY, sprint } = p.lastInput;
    p.sprint = sprint;
    let dir = normalize({ x: moveX, y: moveY });
    const hasInput = lenSq(dir) >= 1e-6;
    if (!hasInput) dir = { x: 0, y: 0 };

    // 踩中加速带 / 冰面漂移区 / 泥沼减速区
    let padBoost = 1;
    let onIce = false;
    let inMud = false;
    for (let i = 0; i < this.boostPads.length; i++) {
      const bp = this.boostPads[i];
      const dx = p.pos.x - bp.x, dy = p.pos.y - bp.y;
      if (dx * dx + dy * dy <= bp.r * bp.r) { padBoost = 1.45; break; }
    }
    for (let i = 0; i < this.iceZones.length; i++) {
      const iz = this.iceZones[i];
      const dx = p.pos.x - iz.x, dy = p.pos.y - iz.y;
      if (dx * dx + dy * dy <= iz.r * iz.r) { onIce = true; break; }
    }
    for (let i = 0; i < this.mudZones.length; i++) {
      const mz = this.mudZones[i];
      const dx = p.pos.x - mz.x, dy = p.pos.y - mz.y;
      if (dx * dx + dy * dy <= mz.r * mz.r) { inMud = true; break; }
    }
    const classSpeed = TANK_CLASSES[p.tankClass].speedMult;
    // 6 阶局内段位移速被动：精英(2)+5% / 猎手(3)+6% / 王牌(5)+8% / 统帅(7)+10% / 战神(10)+12%
    const rankSpeed = p.streak >= 10 ? 1.12
      : p.streak >= 7 ? 1.10
      : p.streak >= 5 ? 1.08
      : p.streak >= 3 ? 1.06
      : p.streak >= 2 ? 1.05 : 1.0;
    const nowMove = Date.now();
    const miniBoost = p.miniUntil > nowMove ? 1.2 : 1.0;
    const slowMult = p.slowUntil > nowMove ? 0.58 : 1.0;
    const terrainMult = (onIce ? 1.18 : 1.0) * (inMud ? 0.62 : 1.0);
    const baseSpeed = config.tank.speed * classSpeed * rankSpeed * miniBoost * slowMult * terrainMult * (sprint ? config.tank.sprintMultiplier : 1) * padBoost;
    const target = scale(dir, hasInput ? baseSpeed : 0);

    // 选择加速度：冰面大幅降低摩擦与转向阻力，产生漂移甩尾手感
    let rate = config.tank.friction * (onIce ? 0.22 : 1);
    if (hasInput) {
      const opposing = lenSq(add(p.vel, scale(target, -1))) > lenSq(p.vel) + lenSq(target);
      rate = config.tank.acceleration * (opposing ? config.tank.brakeOnDirectionChange : 1) * (onIce ? 0.35 : 1);
    }
    const maxDelta = rate * dt;
    const diff = sub(target, p.vel);
    const diffLen = Math.sqrt(lenSq(diff));
    if (diffLen <= maxDelta) {
      p.vel = target;
    } else {
      p.vel = add(p.vel, scale(diff, maxDelta / diffLen));
    }

    p.pos = add(p.pos, scale(p.vel, dt));
  }

  /**
   * 单个玩家的完整移动推进：惯性积分 → 墙碰撞 → 边界钳制。
   * 穿墙术生效时跳过全部墙体碰撞（外边界仍钳制，避免开出地图）。
   */
  private movePlayer(p: Player, dt: number, now: number): void {
    this.integrateMovement(p, dt);
    let pos = p.pos;
    if (!this.isPhased(p, now)) {
      // 墙体碰撞：推出穿透，并抵消速度沿墙法线的分量（顶墙不积攒惯性）
      for (let i = 0; i < 3; i++) {
        const near = this.grid.query(pos.x, pos.y, config.tank.radius + 60);
        for (const w of near) {
          if (this.brokenWalls.size > 0 && this.brokenWalls.has(w.id)) continue;
          const push = resolveCircleWall(pos, config.tank.radius, w);
          pos = add(pos, push);
          if (lenSq(push) > 1e-8) {
            const n = normalize(push);
            const into = p.vel.x * n.x + p.vel.y * n.y;
            if (into < 0) p.vel = sub(p.vel, scale(n, into));
          }
        }
      }
      // 可破坏木箱碰撞（圆形推开）
      for (let i = 0; i < this.crates.length; i++) {
        const cr = this.crates[i];
        if (cr.hp <= 0) continue;
        const dx = pos.x - cr.x, dy = pos.y - cr.y;
        const minD = config.tank.radius + cr.r;
        const dSq = dx * dx + dy * dy;
        if (dSq < minD * minD) {
          const d = Math.sqrt(dSq) || 0.001;
          const nx = dx / d, ny = dy / d;
          pos = { x: cr.x + nx * minD, y: cr.y + ny * minD };
          const into = p.vel.x * nx + p.vel.y * ny;
          if (into < 0) p.vel = { x: p.vel.x - nx * into, y: p.vel.y - ny * into };
        }
      }
      // 存活油桶圆形碰撞 + 开启中的激光门阻挡/灼烧
      for (let i = 0; i < this.barrels.length; i++) {
        const br = this.barrels[i];
        if (!br.alive) continue;
        const dx = pos.x - br.x, dy = pos.y - br.y;
        const minD = config.tank.radius + br.r;
        const dSq = dx * dx + dy * dy;
        if (dSq < minD * minD) {
          const d = Math.sqrt(dSq) || 0.001;
          pos = { x: br.x + (dx / d) * minD, y: br.y + (dy / d) * minD };
        }
      }
      for (let i = 0; i < this.laserGates.length; i++) {
        const lg = this.laserGates[i];
        if (!lg.active) continue;
        const push = resolveCircleWall(pos, config.tank.radius, lg);
        if (lenSq(push) > 1e-6) {
          pos = add(pos, push);
          const lastBurn = this.lastLaserBurnAt.get(p.id) ?? 0;
          if (now - lastBurn >= 850) {
            this.lastLaserBurnAt.set(p.id, now);
            const res = this.applyDamage(p, '', now, 1, 'laser_gate');
            if (!res.blocked) {
              this.broadcast(MsgType.HIT, {
                x: Math.round(pos.x), y: Math.round(pos.y),
                killerId: '', victimId: p.id, selfHit: false, fatal: res.fatal, damage: 1,
              });
            }
          }
        }
      }
    }
    // 边界钳制：穿墙也不能离开地图
    const minX = config.tank.radius + 30, maxX = config.map.width - config.tank.radius - 30;
    const minY = config.tank.radius + 30, maxY = config.map.height - config.tank.radius - 30;
    if (pos.x < minX) { pos.x = minX; if (p.vel.x < 0) p.vel.x = 0; }
    if (pos.x > maxX) { pos.x = maxX; if (p.vel.x > 0) p.vel.x = 0; }
    if (pos.y < minY) { pos.y = minY; if (p.vel.y < 0) p.vel.y = 0; }
    if (pos.y > maxY) { pos.y = maxY; if (p.vel.y > 0) p.vel.y = 0; }
    p.pos = pos;

    // 双向传送门检测（5 秒个人冷却）
    if (now >= p.portalCooldownUntil) {
      for (let i = 0; i < this.portals.length; i++) {
        const pt = this.portals[i];
        const dx = p.pos.x - pt.x, dy = p.pos.y - pt.y;
        if (dx * dx + dy * dy <= pt.r * pt.r) {
          const dest = this.findPairedPortal(pt.id, pt.pair);
          if (dest) {
            p.pos = { x: dest.x, y: dest.y };
            p.portalCooldownUntil = now + 5000;
          }
          break;
        }
      }
    }
  }

  /**
   * 当前玩家的有效最大反弹次数：基础值 + 永久道具叠加，硬上限 config.pickup.bounceMax。
   * 反弹增益不再随时间到期，只在死亡时清零。
   */
  private effectiveMaxBounces(player: Player, _now: number): number {
    const storm = this.weather && this.weather.type === 'ricochet_storm' ? 2 : 0;
    return Math.min(config.bullet.maxBounces + player.bonusBounces, config.pickup.bounceMax) + storm;
  }

  /** 是否处于穿墙术状态（服务端权威，子弹/移动判定均以此为准）。 */
  private isPhased(player: Player, now: number): boolean {
    return player.phaseUntil > now;
  }

  /** V11 是否处于霰弹状态（服务端权威，射击判定以此为准）。 */
  private isSpreading(player: Player, now: number): boolean {
    return player.spreadUntil > now;
  }

  /** V11 是否处于高射炮急速状态（服务端权威，冷却判定以此为准）。 */
  private isRapid(player: Player, now: number): boolean {
    return player.rapidUntil > now;
  }

  /** 连射状态判断 */
  private isBursting(player: Player, now: number): boolean {
    return player.burstUntil > now;
  }

  /** 巨型炮弹（加粗弹丸体积）状态判断 */
  private isGiant(player: Player, now: number): boolean {
    return player.giantUntil > now;
  }

  /** V13 当前有效最大生命：基础值 + 生命强化增益，硬上限 config.pickup.healthMax。 */
  private effectiveMaxHealth(player: Player): number {
    const base = TANK_CLASSES[player.tankClass]?.baseHealth ?? config.tank.maxHealth;
    // 统帅(7杀)+1 最大生命，战神(10杀)+2 最大生命
    const rankBonus = player.streak >= 10 ? 2 : (player.streak >= 7 ? 1 : 0);
    return Math.min(base + player.bonusHealth + rankBonus, config.pickup.healthMax);
  }

  /** V13 本次生命已存活时长 ms（出生到当前/死亡，服务端权威）。 */
  private survivalMs(player: Player, now: number): number {
    return player.spawnedAt > 0 ? Math.max(0, now - player.spawnedAt) : 0;
  }

  /** V11 当前高射炮冷却时间：急速期间降到 config.pickup.rapidCooldownMs。 */
  private effectiveArtilleryCooldown(player: Player, now: number): number {
    if (this.weather && this.weather.type === 'artillery_blitz') return 800;
    return this.isRapid(player, now) ? config.pickup.rapidCooldownMs : config.artillery.cooldownMs;
  }

  /** 当前护盾层数（服务端权威，伤害结算以此为抵扣依据）。 */
  private shieldOf(player: Player): number {
    return Math.max(0, player.shield || 0);
  }

  /**
   * 道具刷新（V12）：场上目标数量 = clamp(max(在线玩家数, minActive), maxActive)。
   * 即在线人数不足 minActive(5) 时仍保底 5 个，保证场上始终至少展示 5 个道具。
   * 每 spawnIntervalMs 补一个，位置随机且避开墙/玩家/其它道具。
   */
  private updatePickups(now: number): void {
    const cfg = config.pickup;
    const minActive = Math.max(0, cfg.minActive || 0);
    const target = Math.min(Math.max(this.players.size, minActive), cfg.maxActive);
    // 玩家掉线导致目标数下降时，回收多余的道具（留出 6 个余量给击败掉落的战利品，最早生成的优先）
    if (this.pickups.size > target + 6) {
      const excess = [...this.pickups.values()]
        .sort((a, b) => a.bornAt - b.bornAt)
        .slice(0, this.pickups.size - (target + 6));
      for (const pk of excess) this.pickups.delete(pk.id);
    }
    if (this.pickups.size >= target || now - this.lastPickupSpawnAt < cfg.spawnIntervalMs) return;
    this.lastPickupSpawnAt = now;

    const bounds = config.map;
    const margin = cfg.radius + 40;
    // 分区分散生成：按 4x4 扇区统计密度，优先在当前最稀疏的扇区随机选点，并拉大道具间距
    const S = 4;
    const secW = bounds.width / S, secH = bounds.height / S;
    const counts = new Array(S * S).fill(0);
    for (const pk of this.pickups.values()) {
      const sx = Math.max(0, Math.min(S - 1, Math.floor(pk.pos.x / secW)));
      const sy = Math.max(0, Math.min(S - 1, Math.floor(pk.pos.y / secH)));
      counts[sy * S + sx]++;
    }
    const minCnt = Math.min(...counts);
    const sparseSectors: number[] = [];
    for (let i = 0; i < counts.length; i++) if (counts[i] <= minCnt + 1) sparseSectors.push(i);

    for (let attempt = 0; attempt < 90; attempt++) {
      let pos: Vec2;
      if (attempt < 50 && sparseSectors.length > 0) {
        const sec = sparseSectors[Math.floor(Math.random() * sparseSectors.length)];
        const sx = sec % S, sy = Math.floor(sec / S);
        const x0 = Math.max(margin, sx * secW), x1 = Math.min(bounds.width - margin, (sx + 1) * secW);
        const y0 = Math.max(margin, sy * secH), y1 = Math.min(bounds.height - margin, (sy + 1) * secH);
        pos = { x: Math.round(x0 + Math.random() * Math.max(1, x1 - x0)), y: Math.round(y0 + Math.random() * Math.max(1, y1 - y0)) };
      } else {
        pos = {
          x: Math.round(margin + Math.random() * (bounds.width - margin * 2)),
          y: Math.round(margin + Math.random() * (bounds.height - margin * 2)),
        };
      }
      // 避开墙体与边界：道具中心距墙 >= 道具半径 + 坦克半径
      const near = this.grid.query(pos.x, pos.y, cfg.radius + config.tank.radius + 60);
      if (near.some(w => clearanceToWall(pos, w) < cfg.radius + config.tank.radius)) continue;
      // 避开玩家出生/当前位置附近
      let tooClose = false;
      for (const p of this.players.values()) {
        if (Math.hypot(p.pos.x - pos.x, p.pos.y - pos.y) < cfg.spawnMinPlayerDist) {
          tooClose = true; break;
        }
      }
      if (tooClose) continue;
      // 拉大道具间最小分散间距（前 55 次要求 >= 340px，之后放宽到 170px 兜底）
      const minPkDist = attempt < 55 ? 340 : 170;
      for (const pk of this.pickups.values()) {
        if (Math.hypot(pk.pos.x - pos.x, pk.pos.y - pos.y) < minPkDist) {
          tooClose = true; break;
        }
      }
      if (tooClose) continue;

      const id = `U${++this.seq}`;
      const types = config.pickup.types && config.pickup.types.length
        ? config.pickup.types : ['bounce'];
      // 增强种类随机性与多样性：优先从场上出现次数最少的道具池中随机挑选
      const typeCount = new Map<string, number>();
      for (const t of types) typeCount.set(t, 0);
      for (const pk of this.pickups.values()) typeCount.set(pk.type, (typeCount.get(pk.type) ?? 0) + 1);
      const minTypeCnt = Math.min(...typeCount.values());
      const candidates = types.filter(t => (typeCount.get(t) ?? 0) <= minTypeCnt);
      const pool = candidates.length > 0 ? candidates : types;
      const type = pool[Math.floor(Math.random() * pool.length)] as Pickup['type'];
      const pickup = createPickup({ id, type, pos, bornAt: now });
      this.pickups.set(id, pickup);
      this.broadcast(MsgType.PICKUP_COLLECTED, {
        pickupId: id, playerId: '', spawned: true, type,
        x: pickup.pos.x, y: pickup.pos.y,
      });
      return;
    }
  }

  /**
   * 道具拾取判定：坦克圆与道具圆相交即拾取。
   *  - bounce：反弹次数 +1，永久有效直到死亡，封顶 config.pickup.bounceMax。
   *  - phase ：穿墙术，基础 60s；重复拾取在剩余时间上叠加（不重置为 60s）。
   *  - heal  ：立即回满血（config.tank.maxHealth），满血时拾取无额外收益但仍消耗道具。
   *  - shield：护盾 +1 层，封顶 config.pickup.shieldMax；每层抵挡一次伤害（子弹/高射炮通用）。
   *  - spread：霰弹，基础 60s；重复拾取在剩余时间上叠加，死亡清零。
   *  - rapid ：高射炮急速（CD 1s），基础 60s；重复拾取叠加，死亡清零。
   *  - health：生命强化，最大生命 +1（封顶 10），当前血同步 +1，死亡清零。
   *  - burst ：连射（每次 3 发），基础 60s；重复拾取叠加，死亡清零；与霰弹相乘为 9 发。
   */
  private collectPickups(now: number): void {
    if (this.pickups.size === 0) return;
    const reach = config.tank.radius + config.pickup.radius;
    const reachSq = reach * reach;
    for (const pk of this.pickups.values()) {
      let collector: Player | null = null;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const dx = p.pos.x - pk.pos.x;
        if (dx > reach || dx < -reach) continue;
        const dy = p.pos.y - pk.pos.y;
        if (dy > reach || dy < -reach) continue;
        if (dx * dx + dy * dy <= reachSq) {
          collector = p; break;
        }
      }
      if (!collector) continue;

      this.pickups.delete(pk.id);
      let healedTo: number | undefined;
      let healedFrom: number | undefined;
      let shieldTo: number | undefined;
      let healthTo: number | undefined;
      let maxHealthTo: number | undefined;
      if (pk.type === 'health') {
        // V13 生命强化：最大生命 +1（封顶），当前血同步 +1（不超过新上限）
        const cap = Math.max(0, config.pickup.healthMax - config.tank.maxHealth);
        collector.bonusHealth = Math.min(collector.bonusHealth + 1, cap);
        maxHealthTo = this.effectiveMaxHealth(collector);
        collector.health = Math.min(collector.health + 1, maxHealthTo);
        healthTo = collector.health;
      } else if (pk.type === 'burst') {
        // V13 连射：叠加而非重置
        const base = Math.max(now, collector.burstUntil);
        collector.burstUntil = base + config.pickup.burstDurationMs;
      } else if (pk.type === 'giant') {
        // 巨型炮弹（加粗弹丸体积）：30s 叠加而非重置
        const base = Math.max(now, collector.giantUntil);
        collector.giantUntil = base + (config.pickup.giantDurationMs ?? 30000);
      } else if (pk.type === 'homing') {
        collector.homingUntil = Math.max(now, collector.homingUntil) + 30000;
      } else if (pk.type === 'frost') {
        collector.frostUntil = Math.max(now, collector.frostUntil) + 30000;
      } else if (pk.type === 'laser') {
        collector.laserUntil = Math.max(now, collector.laserUntil) + 30000;
      } else if (pk.type === 'magnet') {
        collector.magnetUntil = Math.max(now, collector.magnetUntil) + 30000;
      } else if (pk.type === 'mini') {
        collector.miniUntil = Math.max(now, collector.miniUntil) + 30000;
      } else if (pk.type === 'art_spread') {
        collector.artSpreadUntil = Math.max(now, collector.artSpreadUntil) + (config.pickup.artSpreadDurationMs ?? 30000);
      } else if (pk.type === 'mine') {
        // 立即在车尾布设一颗半隐形地雷（单人最多 3 颗）
        const ownMines = this.mines.filter(m => m.ownerId === collector!.id);
        if (ownMines.length >= 3) {
          const oldest = ownMines[0];
          this.mines = this.mines.filter(m => m.id !== oldest.id);
        }
        const mx = Math.round(clamp(collector.pos.x - Math.cos(collector.aimAngle) * 26, 50, config.map.width - 50));
        const my = Math.round(clamp(collector.pos.y - Math.sin(collector.aimAngle) * 26, 50, config.map.height - 50));
        this.mines.push({ id: `MN_${++this.seq}`, ownerId: collector.id, x: mx, y: my, expireAt: now + 45000 });
        this.broadcastMines();
      } else if (pk.type === 'phase') {
        // 叠加而非重置：已有剩余时间 + 本次 60s
        const base = Math.max(now, collector.phaseUntil);
        collector.phaseUntil = base + config.pickup.phaseDurationMs;
      } else if (pk.type === 'spread') {
        // V11 霰弹：叠加而非重置
        const base = Math.max(now, collector.spreadUntil);
        collector.spreadUntil = base + config.pickup.spreadDurationMs;
      } else if (pk.type === 'rapid') {
        // V11 高射炮急速：叠加而非重置
        const base = Math.max(now, collector.rapidUntil);
        collector.rapidUntil = base + config.pickup.rapidDurationMs;
      } else if (pk.type === 'heal') {
        // Bug 修复：按玩家当前有效最大生命值回满（兼容重装 5 血、生命强化与段位上限），不再硬编码 3
        healedFrom = collector.health;
        collector.health = this.effectiveMaxHealth(collector);
        healedTo = collector.health;
      } else if (pk.type === 'shield') {
        // 护盾 +1 层，封顶
        collector.shield = Math.min(this.shieldOf(collector) + 1, config.pickup.shieldMax);
        shieldTo = collector.shield;
      } else {
        const base = config.bullet.maxBounces;
        collector.bonusBounces = Math.min(
          collector.bonusBounces + 1, Math.max(0, config.pickup.bounceMax - base),
        );
      }
      this.broadcast(MsgType.PICKUP_COLLECTED, {
        pickupId: pk.id, playerId: collector.id, spawned: false, type: pk.type,
        x: pk.pos.x, y: pk.pos.y,
        bonusBounces: collector.bonusBounces,
        maxBounces: this.effectiveMaxBounces(collector, now),
        phaseUntil: collector.phaseUntil,
        spreadUntil: collector.spreadUntil,
        rapidUntil: collector.rapidUntil,
        burstUntil: collector.burstUntil,
        giantUntil: collector.giantUntil,
        artSpreadUntil: collector.artSpreadUntil,
        health: collector.health, healedFrom, healedTo, shieldTo,
        healthTo, maxHealthTo,
      });
    }
  }

  /**
   * 射击：服务端独立校验冷却与场上弹数上限。依据 §7.4
   * V14 霰弹决定"方向集合"（无霰弹 1 个方向；有霰弹 N 个方向，默认夹角 20°）；
   * 连射决定"每个方向的发射轮数"（默认 3 轮）。同一方向内的多发角度相同、
   * 跟随各自发射瞬间的瞄准角，仅发射时刻不同；其余轮次由 tick 按 burstIntervalMs 驱动。
   * 叠加时：3 个方向 × 每方向 3 发 = 9 发，分 3 轮、每轮 3 个方向各 1 枚。
   */
  handleShoot(player: Player, now: number): void {
    if (!player.alive) return;
    // 6 阶局内段位射速被动 + 狂暴积分圈内射速提升 30%
    const rankShoot = player.streak >= 10 ? 0.86
      : player.streak >= 7 ? 0.90
      : player.streak >= 5 ? 0.92 : 1.0;
    const frenzyShoot = this.isInFrenzyZone(player.pos) ? 0.7 : 1.0;
    const shootCd = config.tank.shootIntervalMs * (TANK_CLASSES[player.tankClass]?.shootIntervalMult ?? 1) * rankShoot * frenzyShoot;
    if (now - player.lastShootTime < shootCd) return;

    const spreading = this.isSpreading(player, now);
    const bursting = this.isBursting(player, now);
    // 方向集合：由霰弹决定；无霰弹时仅沿瞄准方向 1 个
    const c = Math.max(1, Math.floor(config.pickup.spreadBulletCount));
    const half = (config.pickup.spreadAngleDeg * Math.PI) / 180;
    const offsets: number[] = [];
    if (!spreading || c === 1) {
      offsets.push(0);
    } else {
      for (let i = 0; i < c; i++) offsets.push(-half + (2 * half * i) / (c - 1));
    }
    // 发射轮数：由连射决定（每个方向连续发射的次数）；无连射时 1 轮
    const rounds = bursting ? Math.max(1, Math.floor(config.pickup.burstBulletCount)) : 1;
    const totalShots = offsets.length * rounds;

    // 容量按本次射击预留的总发数同比放大，保证可连续射击
    let aliveCount = 0;
    for (const b of this.bullets.values()) if (b.ownerId === player.id) aliveCount++;
    const capacity = config.tank.maxAliveBulletsPerPlayer * totalShots;
    if (aliveCount + totalShots > capacity) return;

    player.lastShootTime = now;
    const maxBounces = this.effectiveMaxBounces(player, now);

    // 立即发出第一轮，其余轮次入队由 tick 按间隔驱动
    this.emitBulletRound(player, offsets, now, maxBounces);
    if (rounds > 1) {
      this.pendingBursts.set(player.id, {
        offsets, roundsLeft: rounds - 1,
        nextAt: now + config.pickup.burstIntervalMs, maxBounces,
      });
    } else {
      this.pendingBursts.delete(player.id);
    }
  }

  /** V14 按给定方向偏移集合发出一轮子弹（每个方向 1 枚）。 */
  private emitBulletRound(player: Player, offsets: number[], now: number, maxBounces: number): void {
    const giant = this.isGiant(player, now);
    const homing = player.homingUntil > now;
    const frost = player.frostUntil > now;
    const laser = player.laserUntil > now;
    const bRadius = config.bullet.radius * (giant ? (config.pickup.giantRadiusMult ?? 2.2) : 1);
    const speed = config.bullet.speed * (laser ? 1.85 : 1);
    const maxDist = config.bullet.maxDistance * (laser ? 1.4 : 1);
    for (const off of offsets) {
      const angle = player.aimAngle + off;
      const dir = { x: Math.cos(angle), y: Math.sin(angle) };
      const muzzle = add(player.pos, scale(dir, this.tankRadiusOf(player, now) + bRadius + 2));
      const vel = scale(dir, speed);
      const id = `B${++this.seq}`;
      this.bullets.set(id, createBullet({
        id, ownerId: player.id, pos: muzzle, vel, bornAt: now, maxBounces,
        radius: bRadius, giant, homing, frost, laser, maxDist,
      }));
    }
  }

  /** V14 驱动连射队列：到点后按玩家当前瞄准角发出下一轮，直到轮数耗尽。 */
  private updatePendingBursts(now: number): void {
    for (const [playerId, burst] of [...this.pendingBursts]) {
      const player = this.players.get(playerId);
      if (!player || !player.alive) {
        this.pendingBursts.delete(playerId);
        continue;
      }
      if (now < burst.nextAt) continue;
      this.emitBulletRound(player, burst.offsets, now, burst.maxBounces);
      burst.roundsLeft -= 1;
      // 以 now 为基准排下一轮，避免 tick 抖动导致轮次积压
      burst.nextAt = now + config.pickup.burstIntervalMs;
      if (burst.roundsLeft <= 0) this.pendingBursts.delete(playerId);
    }
  }

  /**
   * 高射炮（V4）：无视障碍，沿瞄准方向飞固定射程后引爆。
   * 服务端权威：冷却、落点、飞行时间、范围伤害全部在此计算；客户端仅渲染特效。
   */
  handleArtillery(player: Player, now: number): void {
    if (!player.alive) return;
    const a = config.artillery;
    // V11 急速期间冷却降到 1s；增益到期后自动恢复默认冷却
    if (now - player.lastArtilleryTime < this.effectiveArtilleryCooldown(player, now)) return;

    player.lastArtilleryTime = now;
    const m = config.tank.radius + config.map.boundaryThickness * 0.5;
    const spreadRad = ((config.pickup.artSpreadAngleDeg ?? 20) * Math.PI) / 180;
    const angles = player.artSpreadUntil > now
      ? [player.aimAngle, player.aimAngle - spreadRad, player.aimAngle + spreadRad]
      : [player.aimAngle];

    for (const ang of angles) {
      const dir = { x: Math.cos(ang), y: Math.sin(ang) };
      // 落点 = 发射点 + 方向 × 固定射程，并钳制在地图内
      const rawTo = add(player.pos, scale(dir, a.range));
      const to: Vec2 = {
        x: clamp(rawTo.x, m, config.map.width - m),
        y: clamp(rawTo.y, m, config.map.height - m),
      };
      const flightMs = (len(sub(to, player.pos)) / a.shellSpeed) * 1000;
      const id = `A${++this.seq}`;
      const shell = createArtilleryShell({
        id, ownerId: player.id, from: { ...player.pos }, to,
        bornAt: now, landAt: now + flightMs,
      });
      this.shells.set(id, shell);
      this.broadcast(MsgType.ARTILLERY_LAUNCHED, {
        shellId: id, ownerId: player.id,
        fromX: shell.from.x, fromY: shell.from.y,
        toX: shell.to.x, toY: shell.to.y,
        flightMs: Math.round(flightMs),
      });
    }
  }

  start(): void {
    // V22：用"目标时间表"驱动 tick，替代 setInterval。
    // setInterval 在负载高时会持续漂移（实际 tick 率 < 配置值），导致快照时间线与真实时间不一致，
    // 客户端插值节奏忽快忽慢。这里按固定时间表推进，落后时补跑（最多 3 帧），保证平均 tick 率精确。
    const interval = 1000 / config.server.tickRate;
    let nextAt = performance.now();
    const loop = (): void => {
      const t = performance.now();
      // 空房休眠：无玩家、无连接、无在飞炮弹时降频至 500ms，闲时 CPU 趋近 0%
      if (this.players.size === 0 && this.conns.size === 0 && this.bullets.size === 0 && this.shells.size === 0) {
        nextAt = t + 500;
        this.tickTimer = setTimeout(loop, 500);
        return;
      }
      let n = 0;
      while (t >= nextAt && n < 3) {
        this.tick(Date.now());
        nextAt += interval;
        n++;
      }
      if (t - nextAt > interval * 3) nextAt = t; // 严重卡顿：放弃追赶，避免雪崩
      this.tickTimer = setTimeout(loop, Math.max(0, nextAt - performance.now()));
    };
    this.tickTimer = setTimeout(loop, interval);
    this.leaderboardTimer = setInterval(
      () => {
        if (this.conns.size === 0) return;
        this.broadcast(MsgType.LEADERBOARD, { players: this.liveLeaderboard() });
      },
      config.server.permanentLeaderboardRefreshMs,
    );
  }

  stop(): void {
    if (this.tickTimer) clearTimeout(this.tickTimer);
    if (this.leaderboardTimer) clearInterval(this.leaderboardTimer);
  }

  private tick(now: number): void {
    this.tickCount++;
    // V23 性能优化：无玩家且无活跃连接时跳过物理与广播，避免 1 核服务器空转耗 CPU
    if (this.players.size === 0 && this.conns.size === 0 && this.bullets.size === 0 && this.shells.size === 0) {
      return;
    }
    const dt = 1 / config.server.tickRate;

    // 1) 玩家移动 + 墙碰撞（权威）
    for (const p of this.players.values()) {
      if (!p.alive) {
        // 仅 AI 机器人自动复活；真人玩家由客户端手动点击复活（触发 requestRespawn）
        if (p.isBot && p.respawnAt > 0 && now >= p.respawnAt) this.respawn(p, now);
        continue;
      }
      // 1a/1b/1c) 惯性积分 + 墙体碰撞（穿墙术期间跳过）+ 边界钳制
      this.movePlayer(p, dt, now);
    }

    // 1d) V14 连射队列：按 burstIntervalMs 驱动后续轮次（每轮按当前瞄准角发出）
    this.updatePendingBursts(now);

    // 2) 炮弹推进 + 反弹 + 命中
    this.updateBullets(dt, now);

    // 2b) 高射炮弹推进 + 落点范围伤害（无视墙）
    this.updateShells(now);

    // 2c) V6 道具：刷新与拾取（服务端权威）+ 吸铁石吸附 + 地雷触发检测
    this.updatePickups(now);
    this.pullPickupsForMagnet(dt, now);
    this.collectPickups(now);
    this.updateMines(now);
    this.syncExtraStatuses(now);

    // 2d) 定时全图黄金空投（预告 -> 落地 -> 抢夺/过期）
    this.updateAirdrop(now);

    // 2e) 可破坏木箱定时再生 + 连锁油桶 + 激光门定时开关 + 限时狂暴积分圈
    this.updateCrates(now);
    this.updateBarrels(now);
    this.updateLaserGates(now);
    this.updateBrokenWalls(now);
    this.updateFrenzyZone(now);
    this.updateWeather(now);

    // 2f) 轻量 AI 补位管理与决策（每 250ms 决策一次，1 核 CPU 开销可忽略）
    this.updateBots(now);

    // 3) 广播快照（V20：与物理解耦降频，物理仍 30Hz，快照按 snapshotBroadcastHz）
    const hz = config.server.snapshotBroadcastHz || config.server.tickRate;
    // V22 修复：旧实现 every = round(30/20) = round(1.5) = 2，实际只有 15Hz（每 66.7ms 一帧）。
    // 改为累加器：按 hz/tickRate 比例决定本 tick 是否广播，平均频率精确等于 snapshotBroadcastHz。
    // （30→20Hz 时间隔为 33/67ms 交替，客户端按 serverTick 时间轴插值，对不等间隔免疫。）
    const ratio = Math.min(1, hz / config.server.tickRate);
    if (Math.floor(this.tickCount * ratio) !== Math.floor((this.tickCount - 1) * ratio)) {
      this.broadcast(MsgType.GAME_SNAPSHOT, this.snapshot(now));
    }
  }

  private updateBullets(dt: number, now: number): void {
    const toDelete: string[] = [];
    let wallImpactsSent = 0; // 单 tick 最多广播 6 次撞墙火花，防止多人连发混战触发广播风暴

    for (const b of this.bullets.values()) {
      // 追踪弹：每 tick 搜索前方 280px 扇形内最近存活敌方并平滑转向
      if (b.homing) {
        let bestT: Player | null = null;
        let bestDSq = 280 * 280;
        const spd = Math.hypot(b.vel.x, b.vel.y) || config.bullet.speed;
        const curAng = Math.atan2(b.vel.y, b.vel.x);
        for (const p of this.players.values()) {
          if (!p.alive || p.id === b.ownerId) continue;
          const dx = p.pos.x - b.pos.x, dy = p.pos.y - b.pos.y;
          const dSq = dx * dx + dy * dy;
          if (dSq >= bestDSq) continue;
          let diff = Math.atan2(dy, dx) - curAng;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          if (Math.abs(diff) <= 0.9) { bestDSq = dSq; bestT = p; }
        }
        if (bestT) {
          let diff = Math.atan2(bestT.pos.y - b.pos.y, bestT.pos.x - b.pos.x) - curAng;
          while (diff > Math.PI) diff -= Math.PI * 2;
          while (diff < -Math.PI) diff += Math.PI * 2;
          const maxTurn = 2.6 * dt;
          const nextAng = curAng + clamp(diff, -maxTurn, maxTurn);
          b.vel = { x: Math.cos(nextAng) * spd, y: Math.sin(nextAng) * spd };
          b.angle = nextAng;
        }
      }
      const bRadius = b.radius || config.bullet.radius;
      const from = { ...b.pos };
      const to = add(from, scale(b.vel, dt));

      // ---- 2a) 墙体扫掠：取路径附近格子里的墙，找最早命中 ----
      const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
      const reach = len(sub(to, from)) + bRadius + 60;
      const nearWalls = this.grid.query(mid.x, mid.y, reach);
      let best: { t: number; normal: Vec2 } | null = null;
      for (const w of nearWalls) {
        if (this.brokenWalls.size > 0 && this.brokenWalls.has(w.id)) continue;
        const hit = sweepCircleWall(from, to, bRadius, w);
        if (hit && (!best || hit.t < best.t)) best = hit;
      }
      // 开启中的激光门也阻挡普通子弹
      for (const lg of this.laserGates) {
        if (!lg.active) continue;
        const hit = sweepCircleWall(from, to, bRadius, lg);
        if (hit && (!best || hit.t < best.t)) best = hit;
      }

      // ---- 2b) 地图边界视为墙（反弹/销毁）----
      const boundHit = this.boundaryHit(to, bRadius);
      if (boundHit && (!best || boundHit.t <= best.t)) best = boundHit;

      let travel = len(sub(to, from));
      if (best) {
        // 激光狙击可穿透 1 面内墙（外边界不穿透）
        if (b.laser && (b.wallPierceLeft ?? 0) > 0 && best !== boundHit) {
          b.wallPierceLeft = (b.wallPierceLeft ?? 1) - 1;
          b.pos = to;
        } else {
          travel = len(sub(add(from, scale(sub(to, from), best.t)), from));
          b.pos = add(from, scale(sub(to, from), best.t));
          if (b.bounceCount >= b.maxBounces) {
            // 撞墙且不再反弹 → 广播火花特效（单 tick 限流 6 次，防止广播风暴）
            if (wallImpactsSent < 6) {
              wallImpactsSent++;
              this.broadcast(MsgType.BULLET_WALL_IMPACT, {
                bulletId: b.id, ownerId: b.ownerId,
                x: Math.round(b.pos.x), y: Math.round(b.pos.y),
              });
            }
            toDelete.push(b.id);
            continue;
          }
          b.bounceCount += 1;
          b.vel = reflect(b.vel, best.normal);
          // 自己的子弹反弹后不再对自己造成伤害
          // 从墙面稍微推出，避免重复触发同一碰撞
          b.pos = add(b.pos, scale(best.normal, bRadius + 1));
        }
      } else {
        b.pos = to;
      }

      // ---- 2b-2) 子弹穿越双向传送门（每颗子弹最多穿一次，防无限循环）----
      if (!b.teleported) {
        for (let pi = 0; pi < this.portals.length; pi++) {
          const pt = this.portals[pi];
          const dx = b.pos.x - pt.x, dy = b.pos.y - pt.y;
          if (dx * dx + dy * dy <= pt.r * pt.r) {
            const dest = this.findPairedPortal(pt.id, pt.pair);
            if (dest) {
              b.teleported = true;
              const dir = normalize(b.vel);
              b.pos = add({ x: dest.x, y: dest.y }, scale(dir, pt.r + bRadius + 4));
            }
            break;
          }
        }
      }

      // ---- 2c-0b) 连锁爆炸油桶命中检测 ----
      let hitBarrel = false;
      for (let bi = 0; bi < this.barrels.length; bi++) {
        const br = this.barrels[bi];
        if (!br.alive) continue;
        if (sweepSegmentCircle(from, b.pos, br, br.r + bRadius)) {
          toDelete.push(b.id);
          this.detonateBarrel(br, b.ownerId, now);
          hitBarrel = true;
          break;
        }
      }
      if (hitBarrel) continue;

      // ---- 2c-0) 可破坏木箱命中检测 ----
      let hitCrate = false;
      for (let ci = 0; ci < this.crates.length; ci++) {
        const cr = this.crates[ci];
        if (cr.hp <= 0) continue;
        if (sweepSegmentCircle(from, b.pos, cr, cr.r + bRadius)) {
          toDelete.push(b.id);
          this.damageCrate(cr, config.bullet.damage, now);
          hitCrate = true;
          break;
        }
      }
      if (hitCrate) continue;

      // ---- 2c) 坦克命中检测（先做 AABB 粗筛，再沿 from->pos 扫掠，支持迷你化半径与激光穿透）----
      let hitVictim: Player | null = null;
      const maxHitR = config.tank.radius + bRadius;
      const bMinX = (from.x < b.pos.x ? from.x : b.pos.x) - maxHitR;
      const bMaxX = (from.x > b.pos.x ? from.x : b.pos.x) + maxHitR;
      const bMinY = (from.y < b.pos.y ? from.y : b.pos.y) - maxHitR;
      const bMaxY = (from.y > b.pos.y ? from.y : b.pos.y) + maxHitR;
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (p.id === b.ownerId) continue; // 自己的子弹（含反弹）绝不伤害自己
        if (b.hitIds && b.hitIds.includes(p.id)) continue;
        const px = p.pos.x, py = p.pos.y;
        if (px < bMinX || px > bMaxX || py < bMinY || py > bMaxY) continue;
        if (sweepSegmentCircle(from, b.pos, p.pos, this.tankRadiusOf(p, now) + bRadius)) {
          hitVictim = p;
          break;
        }
      }
      if (hitVictim) {
        const dmg = config.bullet.damage;
        const res = this.applyDamage(hitVictim, b.ownerId, now, dmg, 'bullet');
        // 冰冻弹命中附加 2.2 秒冰霜减速
        if (b.frost && !res.blocked && hitVictim.alive) {
          hitVictim.slowUntil = Math.max(hitVictim.slowUntil, now + 2200);
        }
        if (!res.blocked) {
          this.broadcast(MsgType.HIT, {
            x: Math.round(b.pos.x), y: Math.round(b.pos.y),
            killerId: b.ownerId, victimId: hitVictim.id,
            selfHit: b.ownerId === hitVictim.id, fatal: res.fatal,
            damage: dmg, frost: !!b.frost,
          });
        }
        if (b.laser && (b.tankPierceLeft ?? 0) > 0) {
          b.tankPierceLeft = (b.tankPierceLeft ?? 1) - 1;
          if (b.hitIds) b.hitIds.push(hitVictim.id);
        } else {
          toDelete.push(b.id);
          continue;
        }
      }

      // ---- 2d) 距离/超时 ----
      b.distanceTravelled += travel;
      if (b.distanceTravelled >= (b.maxDist ?? config.bullet.maxDistance) || now - b.bornAt > 5000) {
        toDelete.push(b.id);
      }
    }

    for (const id of toDelete) this.bullets.delete(id);
  }

  /** 高射炮弹：到点即引爆，对落点半径内所有存活玩家造成 2× 普通子弹伤害。 */
  private updateShells(now: number): void {
    const a = config.artillery;
    const exploded: ArtilleryShell[] = [];
    for (const s of this.shells.values()) {
      if (now >= s.landAt) exploded.push(s);
    }
    if (exploded.length === 0) return;

    for (const s of exploded) {
      this.shells.delete(s.id);
      const owner = this.players.get(s.ownerId);
      const radMult = owner ? (TANK_CLASSES[owner.tankClass]?.artilleryRadiusMult ?? 1) : 1;
      const effRadius = Math.round(a.explodeRadius * radMult);
      // 广播落点爆炸特效
      this.broadcast(MsgType.ARTILLERY_EXPLODED, {
        shellId: s.id, ownerId: s.ownerId,
        x: Math.round(s.to.x), y: Math.round(s.to.y),
        radius: effRadius,
      });
      // 范围伤害：可误伤自己与队友，服务端权威
      const victims: Player[] = [];
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        const d = Math.hypot(p.pos.x - s.to.x, p.pos.y - s.to.y);
        if (d <= effRadius + config.tank.radius) victims.push(p);
      }
      for (const v of victims) {
        const res = this.applyDamage(v, s.ownerId, now, a.damage, 'artillery');
        // 护盾已通过 SHIELD_BLOCK 单独广播，跳过普通命中事件
        if (!res.blocked) {
          this.broadcast(MsgType.HIT, {
            x: Math.round(v.pos.x), y: Math.round(v.pos.y),
            killerId: s.ownerId, victimId: v.id,
            selfHit: s.ownerId === v.id, fatal: res.fatal,
            damage: a.damage,
          });
        }
      }
      // 高射炮范围波及可破坏木箱与油桶
      for (const cr of this.crates) {
        if (cr.hp <= 0) continue;
        if (Math.hypot(cr.x - s.to.x, cr.y - s.to.y) <= a.explodeRadius + cr.r) {
          this.damageCrate(cr, a.damage, now);
        }
      }
      for (const br of this.barrels) {
        if (!br.alive) continue;
        if (Math.hypot(br.x - s.to.x, br.y - s.to.y) <= effRadius + br.r) {
          this.detonateBarrel(br, s.ownerId, now);
        }
      }
      // 高射炮爆炸范围破坏内墙（外边界墙 thickness>=40 不可破坏），10 秒后自动复原
      const nearWalls = this.grid.query(s.to.x, s.to.y, effRadius + 60);
      let wallBroken = false;
      for (const w of nearWalls) {
        if (w.thickness >= 40) continue;
        if (clearanceToWall(s.to, w) <= effRadius) {
          this.brokenWalls.set(w.id, now + 10000);
          wallBroken = true;
        }
      }
      if (wallBroken) this.broadcastBrokenWalls(now);
    }
  }

  /** 地图边界命中检测：返回 t 与朝内的法线。 */
  private boundaryHit(pos: Vec2, radius: number): { t: number; normal: Vec2 } | null {
    const w = config.map.width, h = config.map.height;
    const m = radius + config.map.boundaryThickness * 0.5;
    // 这里用当前帧末位置判定越界，t 近似取 0.99（边界碰撞发生在帧末附近）
    if (pos.x < m) return { t: 1, normal: { x: 1, y: 0 } };
    if (pos.x > w - m) return { t: 1, normal: { x: -1, y: 0 } };
    if (pos.y < m) return { t: 1, normal: { x: 0, y: 1 } };
    if (pos.y > h - m) return { t: 1, normal: { x: 0, y: -1 } };
    return null;
  }

  /** 轻量 AI 补位：人少补足至 botTarget（默认 6 辆），无真人时全部清空避免空转。 */
  private removeOneBot(): boolean {
    for (const [id, p] of this.players) {
      if (p.isBot) {
        this.pendingBursts.delete(id);
        this.botBrains.delete(id);
        this.players.delete(id);
        this.broadcast(MsgType.PLAYER_LEFT, { playerId: id, nickname: p.nickname, isBot: true });
        return true;
      }
    }
    return false;
  }

  private spawnBot(now: number): void {
    const names = ['铁锤', '疾风', '猎手', '堡垒', '幽灵', '雷霆', '战隼', '赤焰'];
    const skins = ['crimson', 'emerald', 'cobalt', 'violet', 'obsidian', 'amber'];
    const classes: TankClass[] = ['balanced', 'assault', 'heavy'];
    const idx = this.botSeq++;
    const nick = `[AI] ${names[idx % names.length]}${idx >= names.length ? (idx % 9 + 1) : ''}`;
    const pos = this.pickInitialSpawn();
    const bot = GameRoom.newPlayer(
      pos, nick, `BOT_${idx}`,
      skins[idx % skins.length],
      classes[idx % classes.length],
      true,
    );
    bot.id = `BOT_${idx}_${now.toString(36)}`;
    bot.spawnedAt = now;
    bot.invulnUntil = now + 2000;
    this.players.set(bot.id, bot);
    this.botBrains.set(bot.id, {
      nextThinkAt: now + 300,
      dirX: Math.random() < 0.5 ? 1 : -1,
      dirY: Math.random() < 0.5 ? 1 : -1,
      lastX: pos.x,
      lastY: pos.y,
    });
    this.broadcast(MsgType.PLAYER_JOINED, { playerId: bot.id, nickname: bot.nickname, isBot: true });
    this.broadcastProfiles();
  }

  private updateBots(now: number): void {
    const humans = this.humanCount;
    // 无真人在线：立刻清理全部机器人，保持服务器零空转
    if (humans === 0) {
      if (this.botBrains.size > 0) {
        while (this.removeOneBot()) { /* 清空 */ }
        this.broadcastProfiles();
      }
      return;
    }

    // 每 2.5 秒检查一次是否需要补位或收缩
    if (this.botTarget > 0 && now - this.lastBotManageAt >= 2500) {
      this.lastBotManageAt = now;
      if (this.players.size < this.botTarget) {
        this.spawnBot(now);
      } else if (this.players.size > this.botTarget && this.botBrains.size > 0) {
        if (this.removeOneBot()) this.broadcastProfiles();
      }
    }

    // 驱动存活机器人决策（每 260ms 思考一次）
    for (const [id, brain] of this.botBrains) {
      const bot = this.players.get(id);
      if (!bot || !bot.alive) continue;
      if (now < brain.nextThinkAt) continue;
      brain.nextThinkAt = now + 240 + Math.floor(Math.random() * 80);

      // 1) 寻找最近存活目标（优先攻击 660 范围内的敌人）
      let target: Player | null = null;
      let bestDistSq = 660 * 660;
      for (const other of this.players.values()) {
        if (!other.alive || other.id === bot.id) continue;
        const dx = other.pos.x - bot.pos.x, dy = other.pos.y - bot.pos.y;
        const dSq = dx * dx + dy * dy;
        if (dSq < bestDistSq) { bestDistSq = dSq; target = other; }
      }

      if (target) {
        const dx = target.pos.x - bot.pos.x, dy = target.pos.y - bot.pos.y;
        const dist = Math.sqrt(bestDistSq) || 1;
        // 轻微瞄准散布，保留真人对抗乐趣
        bot.aimAngle = Math.atan2(dy, dx) + (Math.random() - 0.5) * 0.22;
        if (dist > 260) {
          brain.dirX = Math.abs(dx) > 40 ? (dx > 0 ? 1 : -1) : 0;
          brain.dirY = Math.abs(dy) > 40 ? (dy > 0 ? 1 : -1) : 0;
        } else {
          // 贴近时横向走位躲子弹
          brain.dirX = dy > 0 ? 1 : -1;
          brain.dirY = dx > 0 ? -1 : 1;
        }
        bot.lastInput = { moveX: brain.dirX, moveY: brain.dirY, sprint: dist > 380 };
        if (dist < 560) this.handleShoot(bot, now);
        if (dist > 220 && dist < 440 && Math.random() < 0.22) this.handleArtillery(bot, now);
      } else {
        // 2) 优先抢已落地空投或附近道具，否则巡航遇墙换向
        let goal: Vec2 | null = null;
        if (this.airdrop && this.airdrop.phase === 'landed') {
          goal = { x: this.airdrop.x, y: this.airdrop.y };
        } else {
          let bestPkSq = 550 * 550;
          for (const pk of this.pickups.values()) {
            const dx = pk.pos.x - bot.pos.x, dy = pk.pos.y - bot.pos.y;
            const dSq = dx * dx + dy * dy;
            if (dSq < bestPkSq) { bestPkSq = dSq; goal = pk.pos; }
          }
        }
        if (goal) {
          const dx = goal.x - bot.pos.x, dy = goal.y - bot.pos.y;
          brain.dirX = Math.abs(dx) > 30 ? (dx > 0 ? 1 : -1) : 0;
          brain.dirY = Math.abs(dy) > 30 ? (dy > 0 ? 1 : -1) : 0;
          bot.aimAngle = Math.atan2(dy, dx);
        } else {
          const movedSq = (bot.pos.x - brain.lastX) ** 2 + (bot.pos.y - brain.lastY) ** 2;
          if (movedSq < 25 * 25 || Math.random() < 0.14) {
            const dirs = [-1, 0, 1];
            brain.dirX = dirs[Math.floor(Math.random() * 3)];
            brain.dirY = dirs[Math.floor(Math.random() * 3)];
            if (brain.dirX === 0 && brain.dirY === 0) brain.dirX = 1;
          }
          bot.aimAngle = Math.atan2(brain.dirY, brain.dirX);
        }
        bot.lastInput = { moveX: brain.dirX, moveY: brain.dirY, sprint: false };
      }
      brain.lastX = bot.pos.x;
      brain.lastY = bot.pos.y;
    }
  }

  /** 木箱受击：血量归零后破碎，60% 概率掉落增益道具，30 秒后再生。 */
  private damageCrate(
    cr: { id: string; x: number; y: number; r: number; hp: number; maxHp: number; respawnAt: number },
    dmg: number,
    now: number,
  ): void {
    cr.hp = Math.max(0, cr.hp - dmg);
    this.broadcast(MsgType.BULLET_WALL_IMPACT, {
      bulletId: cr.id, ownerId: '', x: cr.x, y: cr.y,
    });
    if (cr.hp <= 0) {
      cr.respawnAt = now + 30000;
      if (Math.random() < 0.6) this.spawnLootDrop({ x: cr.x, y: cr.y }, undefined, now);
    }
    this.broadcastCrates();
  }

  /** 限时狂暴积分圈：与黄金空投错开周期，持续 25 秒，圈内射速提升 + 击杀双倍分。 */
  private updateFrenzyZone(now: number): void {
    if (this.players.size === 0) return;
    if (!this.frenzyZone) {
      if (this.nextFrenzyAt === 0) {
        this.nextFrenzyAt = now + 50000;
        return;
      }
      if (now < this.nextFrenzyAt) return;
      const x = Math.round(900 + Math.random() * (config.map.width - 1800));
      const y = Math.round(900 + Math.random() * (config.map.height - 1800));
      this.frenzyZone = { x, y, r: 340, endAt: now + 25000 };
      this.broadcast(MsgType.WORLD_STATE, {
        frenzyZone: { x, y, r: 340, remainMs: 25000 },
      });
      return;
    }
    if (now >= this.frenzyZone.endAt) {
      this.frenzyZone = null;
      this.nextFrenzyAt = now + 75000;
      this.broadcast(MsgType.WORLD_STATE, { frenzyZone: null });
    }
  }

  /** 引爆油桶：范围 130 造成 2 点伤害，震碎附近木箱，并触发 150px 内相邻油桶 180ms 连环爆破。 */
  private detonateBarrel(
    br: { id: string; x: number; y: number; r: number; alive: boolean; chainAt: number; chainOwner: string; respawnAt: number },
    ownerId: string,
    now: number,
  ): void {
    if (!br.alive) return;
    br.alive = false;
    br.chainAt = 0;
    br.respawnAt = now + 25000;
    const rad = 130;
    this.broadcast(MsgType.ARTILLERY_EXPLODED, {
      shellId: br.id, ownerId, x: br.x, y: br.y, radius: rad,
    });
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      if (Math.hypot(p.pos.x - br.x, p.pos.y - br.y) <= rad + this.tankRadiusOf(p, now)) {
        const res = this.applyDamage(p, ownerId, now, 2, 'barrel');
        if (!res.blocked) {
          this.broadcast(MsgType.HIT, {
            x: Math.round(p.pos.x), y: Math.round(p.pos.y),
            killerId: ownerId, victimId: p.id, selfHit: ownerId === p.id, fatal: res.fatal, damage: 2,
          });
        }
      }
    }
    for (const cr of this.crates) {
      if (cr.hp > 0 && Math.hypot(cr.x - br.x, cr.y - br.y) <= rad + cr.r) {
        this.damageCrate(cr, 2, now);
      }
    }
    for (const other of this.barrels) {
      if (other.alive && other.chainAt === 0 && Math.hypot(other.x - br.x, other.y - br.y) <= 155) {
        other.chainAt = now + 180;
        other.chainOwner = ownerId;
      }
    }
    this.broadcastBarrels();
  }

  private updateBarrels(now: number): void {
    let respawned = false;
    for (const br of this.barrels) {
      if (br.alive && br.chainAt > 0 && now >= br.chainAt) {
        this.detonateBarrel(br, br.chainOwner, now);
      } else if (!br.alive && br.respawnAt > 0 && now >= br.respawnAt) {
        br.alive = true;
        br.respawnAt = 0;
        respawned = true;
      }
    }
    if (respawned) this.broadcastBarrels();
  }

  /** 被炸毁的内墙 10 秒后自动复原；若复原瞬间有坦克停在墙体上则顺延 500ms 避免卡墙。 */
  private updateBrokenWalls(now: number): void {
    if (this.brokenWalls.size === 0) return;
    let changed = false;
    for (const [id, until] of [...this.brokenWalls]) {
      if (now < until) continue;
      const w = this.wallById.get(id);
      if (w) {
        let occupied = false;
        for (const p of this.players.values()) {
          if (!p.alive || this.isPhased(p, now)) continue;
          if (clearanceToWall(p.pos, w) < config.tank.radius + 4) {
            occupied = true;
            break;
          }
        }
        if (occupied) {
          this.brokenWalls.set(id, now + 500);
          continue;
        }
      }
      this.brokenWalls.delete(id);
      changed = true;
    }
    if (changed) this.broadcastBrokenWalls(now);
  }

  /** 全图特殊天气突袭：反弹风暴（全员反弹+2）与高射炮轰炸时刻（CD 0.8s）轮换，持续 20s。 */
  private updateWeather(now: number): void {
    if (this.players.size === 0) return;
    if (!this.weather) {
      if (this.nextWeatherAt === 0) {
        this.nextWeatherAt = now + 75000;
        return;
      }
      if (now < this.nextWeatherAt) return;
      const isStorm = (this.weatherToggle++ % 2) === 0;
      const type = isStorm ? 'ricochet_storm' : 'artillery_blitz';
      const label = isStorm ? '反弹风暴 · 全员子弹反弹 +2' : '轰炸时刻 · 全员高射炮 CD 0.8s';
      this.weather = { type, label, endAt: now + 20000 };
      this.broadcast(MsgType.WORLD_STATE, { weather: { type, label, remainMs: 20000 } });
      return;
    }
    if (now >= this.weather.endAt) {
      this.weather = null;
      this.nextWeatherAt = now + 105000;
      this.broadcast(MsgType.WORLD_STATE, { weather: null });
    }
  }

  /** 定时开合激光门：每 10 秒红/绿切换一次。 */
  private updateLaserGates(now: number): void {
    if (this.nextGateToggleAt === 0) {
      this.nextGateToggleAt = now + 10000;
      return;
    }
    if (now < this.nextGateToggleAt) return;
    this.nextGateToggleAt = now + 10000;
    for (const lg of this.laserGates) lg.active = !lg.active;
    this.broadcast(MsgType.WORLD_STATE, { laserGates: this.laserGates });
  }

  private updateCrates(now: number): void {
    let changed = false;
    for (const cr of this.crates) {
      if (cr.hp <= 0 && cr.respawnAt > 0 && now >= cr.respawnAt) {
        cr.hp = cr.maxHp;
        cr.respawnAt = 0;
        changed = true;
      }
    }
    if (changed) this.broadcastCrates();
  }

  /** 电磁吸铁石：把 280px 内的地面道具平滑拉向开启吸铁石的玩家。 */
  private pullPickupsForMagnet(dt: number, now: number): void {
    const pullR = 280;
    const pullRSq = pullR * pullR;
    const pullSpd = 340 * dt;
    for (const p of this.players.values()) {
      if (!p.alive || p.magnetUntil <= now) continue;
      for (const pk of this.pickups.values()) {
        const dx = p.pos.x - pk.pos.x, dy = p.pos.y - pk.pos.y;
        const dSq = dx * dx + dy * dy;
        if (dSq > 1 && dSq <= pullRSq) {
          const d = Math.sqrt(dSq);
          const step = Math.min(d, pullSpd);
          pk.pos.x += (dx / d) * step;
          pk.pos.y += (dy / d) * step;
        }
      }
    }
  }

  /** 地雷更新：清理过期地雷，敌方靠近 38px 引爆造成 2 点范围伤害。 */
  private updateMines(now: number): void {
    if (this.mines.length === 0) return;
    let changed = false;
    const keep: typeof this.mines = [];
    for (const m of this.mines) {
      if (now >= m.expireAt) { changed = true; continue; }
      let triggered = false;
      for (const p of this.players.values()) {
        if (!p.alive || p.id === m.ownerId) continue;
        const dx = p.pos.x - m.x, dy = p.pos.y - m.y;
        if (dx * dx + dy * dy <= 38 * 38) { triggered = true; break; }
      }
      if (!triggered) { keep.push(m); continue; }
      changed = true;
      // 地雷引爆：爆炸特效 + 半径 85 范围 2 点伤害
      this.broadcast(MsgType.ARTILLERY_EXPLODED, {
        shellId: m.id, ownerId: m.ownerId, x: m.x, y: m.y, radius: 85,
      });
      for (const p of this.players.values()) {
        if (!p.alive) continue;
        if (Math.hypot(p.pos.x - m.x, p.pos.y - m.y) <= 85 + this.tankRadiusOf(p, now)) {
          const res = this.applyDamage(p, m.ownerId, now, 2, 'mine');
          if (!res.blocked) {
            this.broadcast(MsgType.HIT, {
              x: Math.round(p.pos.x), y: Math.round(p.pos.y),
              killerId: m.ownerId, victimId: p.id, selfHit: m.ownerId === p.id,
              fatal: res.fatal, damage: 2,
            });
          }
        }
      }
    }
    if (changed) {
      this.mines = keep;
      this.broadcastMines();
    }
  }

  /** 每 250ms 检查扩展状态（mini / slowed / magnet），仅在状态签名真正发生变化时才全服广播。 */
  private syncExtraStatuses(now: number): void {
    if (now - this.lastStatusSyncAt < 250) return;
    this.lastStatusSyncAt = now;
    const statusMap: Record<string, { mini?: boolean; slowed?: boolean; magnet?: boolean }> = {};
    let sig = '';
    for (const p of this.players.values()) {
      const mini = p.miniUntil > now;
      const slowed = p.slowUntil > now;
      const magnet = p.magnetUntil > now;
      if (mini || slowed || magnet) {
        statusMap[p.id] = { ...(mini ? { mini: true } : {}), ...(slowed ? { slowed: true } : {}), ...(magnet ? { magnet: true } : {}) };
        sig += p.id + ':' + (mini ? 1 : 0) + (slowed ? 1 : 0) + (magnet ? 1 : 0) + ';';
      }
    }
    if (sig !== this._lastStatusSig) {
      this._lastStatusSig = sig;
      this.broadcast(MsgType.WORLD_STATE, { statusMap });
    }
  }
  private _lastStatusSig = '';

  /** 定时全图黄金空投：首轮 18 秒降临，之后每 35 秒一次，提前 5 秒预告落点，落地后给予强力组合 Buff。 */
  private updateAirdrop(now: number): void {
    if (this.players.size === 0) return;
    if (!this.airdrop) {
      if (this.nextAirdropAt === 0) {
        this.nextAirdropAt = now + 18000;
        return;
      }
      if (now < this.nextAirdropAt) return;
      // 60% 中腹区域 [900..width-900]，40% 地图外围边缘环带 [260..width-260]（提升边缘空投概率）
      const spawnEdge = Math.random() < 0.4;
      const minX = spawnEdge ? 260 : 900, maxX = config.map.width - minX;
      const minY = spawnEdge ? 260 : 900, maxY = config.map.height - minY;
      let pos: Vec2 = { x: config.map.width / 2, y: config.map.height / 2 };
      for (let attempt = 0; attempt < 60; attempt++) {
        const cand = {
          x: Math.round(minX + Math.random() * (maxX - minX)),
          y: Math.round(minY + Math.random() * (maxY - minY)),
        };
        if (spawnEdge && cand.x > 850 && cand.x < config.map.width - 850 && cand.y > 850 && cand.y < config.map.height - 850) {
          continue;
        }
        const near = this.grid.query(cand.x, cand.y, 90);
        if (!near.some(w => clearanceToWall(cand, w) < 46)) { pos = cand; break; }
      }
      const id = `AD_${now.toString(36)}`;
      this.airdrop = {
        id, x: pos.x, y: pos.y,
        phase: 'incoming',
        landAt: now + 5000,
        expireAt: now + 50000,
      };
      this.broadcast(MsgType.AIRDROP_EVENT, {
        phase: 'incoming', id, x: pos.x, y: pos.y, remainMs: 5000,
      });
      return;
    }

    const ad = this.airdrop;
    if (ad.phase === 'incoming') {
      if (now >= ad.landAt) {
        ad.phase = 'landed';
        this.broadcast(MsgType.AIRDROP_EVENT, {
          phase: 'landed', id: ad.id, x: ad.x, y: ad.y,
        });
      }
      return;
    }

    // 已落地：检测是否过期
    if (now >= ad.expireAt) {
      this.broadcast(MsgType.AIRDROP_EVENT, { phase: 'expired', id: ad.id });
      this.airdrop = null;
      this.nextAirdropAt = now + 35000;
      return;
    }

    // 已落地：检测是否有存活玩家触碰抢夺
    const reach = config.tank.radius + 28;
    const reachSq = reach * reach;
    for (const p of this.players.values()) {
      if (!p.alive) continue;
      const dx = p.pos.x - ad.x, dy = p.pos.y - ad.y;
      if (dx * dx + dy * dy <= reachSq) {
        // 发放黄金空投强力组合补给：回满血 + 护盾+2(封顶) + 急速25s + 连射25s
        p.health = this.effectiveMaxHealth(p);
        p.shield = Math.min(config.pickup.shieldMax, this.shieldOf(p) + 2);
        p.rapidUntil = Math.max(now, p.rapidUntil) + 25000;
        p.burstUntil = Math.max(now, p.burstUntil) + 25000;
        this.broadcast(MsgType.AIRDROP_EVENT, {
          phase: 'claimed', id: ad.id, x: ad.x, y: ad.y,
          playerId: p.id, nickname: p.nickname,
        });
        this.airdrop = null;
        this.nextAirdropAt = now + 35000;
        return;
      }
    }
  }

  /** 击败掉落战利品：在受害者位置原地生成一个增益道具（封顶 maxActive + 6 防无限堆积）。 */
  private spawnLootDrop(pos: Vec2, preferredType: Pickup['type'] | undefined, now: number): void {
    const cfg = config.pickup;
    if (this.pickups.size >= cfg.maxActive + 6) return;
    const pool = cfg.types && cfg.types.length ? cfg.types : ['bounce', 'shield', 'heal', 'spread', 'rapid', 'burst'];
    const type = ((preferredType && pool.includes(preferredType))
      ? preferredType
      : pool[Math.floor(Math.random() * pool.length)]) as Pickup['type'];
    const id = `PK_L_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const margin = cfg.radius + 36;
    const clampedPos = {
      x: Math.round(clamp(pos.x, margin, config.map.width - margin)),
      y: Math.round(clamp(pos.y, margin, config.map.height - margin)),
    };
    this.pickups.set(id, createPickup({ id, type, pos: clampedPos, bornAt: now }));
  }

  /**
   * 结算一次伤害，返回 { fatal, blocked }。
   * V10：护盾优先抵扣——每层抵挡一次伤害（子弹/高射炮通用），不扣血、不死亡；
   * 抵扣时广播 SHIELD_BLOCK，调用方据此跳过普通 HIT 反馈。
   */
  private applyDamage(
    victim: Player,
    killerId: string,
    now: number,
    damage?: number,
    weapon: 'bullet' | 'artillery' | 'laser_gate' | 'barrel' | 'mine' = 'bullet',
  ): { fatal: boolean; blocked: boolean } {
    // 出生/复活前 2 秒无敌保护：免疫一切伤害，不扣血、不消耗护盾
    if (victim.invulnUntil > now) {
      return { fatal: false, blocked: true };
    }
    if (this.shieldOf(victim) > 0) {
      victim.shield -= 1;
      this.broadcast(MsgType.SHIELD_BLOCK, {
        x: Math.round(victim.pos.x), y: Math.round(victim.pos.y),
        playerId: victim.id, attackerId: killerId,
        shieldLeft: victim.shield,
      });
      return { fatal: false, blocked: true };
    }
    victim.health -= damage ?? config.bullet.damage;
    if (victim.health > 0) return { fatal: false, blocked: false };
    // V13 结算本次存活时长：取历史最长值写入永久榜（机器人不写库）
    const survived = this.survivalMs(victim, now);
    if (survived > 0 && !victim.isBot) this.db.recordSurvival(victim.id, survived);

    const victimStreak = victim.streak;
    const lootPref: Pickup['type'] | undefined =
      victim.bonusBounces > 0 ? 'bounce' : victim.bonusHealth > 0 ? 'health' : undefined;

    victim.alive = false;
    victim.deaths += 1;
    victim.streak = 0;
    victim.respawnAt = now + config.tank.respawnMs;
    // 尸体停留时间减半（respawnMs / 2）
    victim.corpseUntil = now + Math.round(config.tank.respawnMs * 0.5);
    this.pendingBursts.delete(victim.id);   // V14 死亡时未发完的连射轮次作废
    // 死亡清空全部道具增益：反弹、穿墙、护盾、霰弹、高射炮急速、生命强化、连射均在此时失效
    victim.bonusBounces = 0;
    victim.phaseUntil = 0;
    victim.shield = 0;
    victim.spreadUntil = 0;
    victim.rapidUntil = 0;
    victim.bonusHealth = 0;
    victim.burstUntil = 0;
    victim.giantUntil = 0;
    victim.homingUntil = 0;
    victim.frostUntil = 0;
    victim.laserUntil = 0;
    victim.magnetUntil = 0;
    victim.miniUntil = 0;
    victim.slowUntil = 0;

    // 击败掉落战利品道具
    this.spawnLootDrop(victim.pos, lootPref, now);

    const killer = this.players.get(killerId);
    if (killer && killer.id !== victim.id) {
      const bountyClaimed = victimStreak >= 3;
      const inFrenzy = this.isInFrenzyZone(killer.pos) || this.isInFrenzyZone(victim.pos);
      const revenge = killer.nemesisId === victim.id;
      victim.nemesisId = killer.id;
      if (revenge) killer.nemesisId = null;
      const prevStreak = killer.streak;
      killer.streak += 1;
      // 单命连续击杀累计（无 10 秒限制，阵亡后重置）：二连击破 / 三连决胜 / 四连超凡 / 五连绝世 / 超神
      killer.multiKill += 1;
      killer.lastKillAt = now;
      const mk = killer.multiKill;
      let artilleryReset = false;

      killer.kills += 1 + (bountyClaimed ? 1 : 0) + (inFrenzy ? 1 : 0); // 赏金/狂暴圈内击杀额外加分
      killer.totalKills += 1;
      victim.totalDeaths += 1;
      // 击杀回血 +1；复仇成功回满血 + 1层护盾；终结赏金额外 +1 护盾；晋升7杀战神同步补1血
      if (killer.alive) {
        const kMax = this.effectiveMaxHealth(killer);
        if (revenge) {
          killer.health = kMax;
          killer.shield = Math.min(config.pickup.shieldMax, this.shieldOf(killer) + 1);
        } else {
          const hpStep = (prevStreak < 7 && killer.streak >= 7) || (prevStreak < 10 && killer.streak >= 10);
          const extraHp = hpStep ? 2 : 1;
          killer.health = Math.min(kMax, killer.health + extraHp);
        }
        if (bountyClaimed) {
          killer.shield = Math.min(config.pickup.shieldMax, this.shieldOf(killer) + 1);
        }
        // 10 秒连杀阶梯奖励
        const baseHp = TANK_CLASSES[killer.tankClass]?.baseHealth ?? config.tank.maxHealth;
        const maxBonusHp = Math.max(0, config.pickup.healthMax - baseHp);
        if (mk === 2) {
          // 二连击破：额外回血 +1 + 高射炮冷却清零
          killer.health = Math.min(this.effectiveMaxHealth(killer), killer.health + 1);
          killer.lastArtilleryTime = 0;
          artilleryReset = true;
        } else if (mk === 3) {
          // 三连决胜：+1 层护盾 + 8 秒高射炮急速
          killer.shield = Math.min(config.pickup.shieldMax, this.shieldOf(killer) + 1);
          killer.rapidUntil = Math.max(killer.rapidUntil, now) + 8000;
        } else if (mk === 4) {
          // 四连超凡：回满血 + 1 层护盾 + 10 秒巨型炮弹
          killer.health = this.effectiveMaxHealth(killer);
          killer.shield = Math.min(config.pickup.shieldMax, this.shieldOf(killer) + 1);
          killer.giantUntil = Math.max(killer.giantUntil, now) + 10000;
        } else if (mk === 5) {
          // 五连绝世：生命上限 +2 并回满 + 护盾至少 2 层 + 12 秒散射与连发
          killer.bonusHealth = Math.min(maxBonusHp, killer.bonusHealth + 2);
          killer.health = this.effectiveMaxHealth(killer);
          killer.shield = Math.min(config.pickup.shieldMax, Math.max(this.shieldOf(killer), 2));
          killer.spreadUntil = Math.max(killer.spreadUntil, now) + 12000;
          killer.burstUntil = Math.max(killer.burstUntil, now) + 12000;
        } else if (mk > 5) {
          // 超神：每追加 1 杀 生命上限 +1 + 回血 +2 + 高射炮冷却清零
          killer.bonusHealth = Math.min(maxBonusHp, killer.bonusHealth + 1);
          killer.health = Math.min(this.effectiveMaxHealth(killer), killer.health + 2);
          killer.lastArtilleryTime = 0;
          artilleryReset = true;
        }
      }
      // 事务写入永久统计（只在真人击杀真人时双写库，避免机器人脏数据污染永久榜）
      if (!killer.isBot && !victim.isBot) {
        this.db.recordKill(killer.id, victim.id, now);
      } else if (!killer.isBot) {
        this.db.updateLastLogin(killer.id, now);
      } else if (!victim.isBot) {
        this.db.updateLastLogin(victim.id, now);
      }
      this.broadcast(MsgType.PLAYER_KILLED, {
        killerId: killer.id, victimId: victim.id,
        killerName: killer.nickname, victimName: victim.nickname,
        killerKills: killer.kills,
        streak: killer.streak,
        multiKill: mk,
        artilleryReset,
        victimStreak,
        victimSurvivedMs: survived,
        bountyClaimed,
        revenge,
        weapon,
      });
    } else {
      // 环境伤害（激光门）或自伤（反弹弹/油桶/地雷/高射炮）：只记死亡（机器人不写库）
      victim.totalDeaths += 1;
      if (!victim.isBot) this.db.updateLastLogin(victim.id, now);
      this.broadcast(MsgType.PLAYER_KILLED, {
        killerId: killerId, victimId: victim.id,
        victimName: victim.nickname,
        victimStreak,
        victimSurvivedMs: survived,
        suicide: weapon !== 'laser_gate',
        hazard: weapon === 'laser_gate',
        weapon,
      });
    }
    return { fatal: true, blocked: false };
  }

  /** 真人玩家手动请求复活：校验是否已阵亡且达到最短复活冷却。 */
  requestRespawn(p: Player, now: number): void {
    if (p.alive) return;
    if (p.respawnAt > 0 && now < p.respawnAt - 100) return;
    this.respawn(p, now);
  }

  private respawn(p: Player, now: number): void {
    const spawn = this.spawns.pickSpawn(this.players.values(), p.id);
    p.pos = spawn;
    resetMotion(p);              // 清除残留惯性与输入，避免复活瞬间"鬼畜"移动
    p.bonusHealth = 0;
    p.health = this.effectiveMaxHealth(p); // 恢复对应职业基础生命
    p.alive = true;
    p.streak = 0;
    p.multiKill = 0;
    p.lastKillAt = 0;
    p.respawnAt = 0;
    p.corpseUntil = 0;
    p.invulnUntil = now + 2000;  // 复活后 2 秒无敌保护
    p.lastShootTime = 0;
    p.bonusBounces = 0;
    p.phaseUntil = 0;
    p.shield = 0;
    p.spreadUntil = 0;
    p.rapidUntil = 0;
    p.bonusHealth = 0;
    p.burstUntil = 0;
    p.giantUntil = 0;
    p.homingUntil = 0;
    p.frostUntil = 0;
    p.laserUntil = 0;
    p.magnetUntil = 0;
    p.miniUntil = 0;
    p.artSpreadUntil = 0;
    p.slowUntil = 0;
    this.pendingBursts.delete(p.id);  // V14 复活时清空残留连射队列
    p.spawnedAt = now;           // V13 复活后重新开始计时本次存活
    this.broadcast(MsgType.PLAYER_RESPAWNED, {
      playerId: p.id, x: p.pos.x, y: p.pos.y, invulnMs: 2000,
    });
  }

  private snapshot(now: number = Date.now()): GameSnapshotData {
    const players: PlayerSnapshot[] = [];
    for (const p of this.players.values()) {
      players.push({
        playerId: p.id, nickname: p.nickname,
        x: Math.round(p.pos.x * 100) / 100,
        y: Math.round(p.pos.y * 100) / 100,
        aimAngle: Math.round(p.aimAngle * 1000) / 1000,
        health: p.health, maxHealth: this.effectiveMaxHealth(p),
        kills: p.kills, deaths: p.deaths, alive: p.alive,
        streak: p.streak,
        survivalMs: this.survivalMs(p, now),
        sprint: p.sprint,
        velX: Math.round(p.vel.x * 100) / 100,
        velY: Math.round(p.vel.y * 100) / 100,
        bonusBounces: p.bonusBounces,
        maxBounces: this.effectiveMaxBounces(p, now),
        phaseUntil: p.phaseUntil,
        phased: this.isPhased(p, now),
        shield: this.shieldOf(p),
        spreadUntil: p.spreadUntil,
        spreading: this.isSpreading(p, now),
        rapidUntil: p.rapidUntil,
        rapid: this.isRapid(p, now),
        burstUntil: p.burstUntil,
        bursting: this.isBursting(p, now),
        ...(this.isGiant(p, now) ? { giant: true } : {}),
        ...(!p.alive && p.corpseUntil > 0 && now >= p.corpseUntil ? { hideCorpse: true } : {}),
      });
    }
    const bullets: BulletSnapshot[] = [];
    for (const b of this.bullets.values()) {
      bullets.push({
        bulletId: b.id, ownerId: b.ownerId,
        x: Math.round(b.pos.x), y: Math.round(b.pos.y),
        angle: Math.round(b.angle * 1000) / 1000,
        velocityX: Math.round(b.vel.x), velocityY: Math.round(b.vel.y),
        bounceCount: b.bounceCount,
        ...(b.giant ? { giant: true } : {}),
        ...(b.homing ? { homing: true } : {}),
        ...(b.frost ? { frost: true } : {}),
        ...(b.laser ? { laser: true } : {}),
      });
    }
    const shells = [];
    for (const s of this.shells.values()) {
      shells.push({
        shellId: s.id, ownerId: s.ownerId,
        fromX: Math.round(s.from.x), fromY: Math.round(s.from.y),
        toX: Math.round(s.to.x), toY: Math.round(s.to.y),
        bornAt: s.bornAt, landAt: s.landAt,
      });
    }
    const pickups: PickupSnapshot[] = [];
    for (const pk of this.pickups.values()) {
      pickups.push({
        pickupId: pk.id, type: pk.type,
        x: Math.round(pk.pos.x), y: Math.round(pk.pos.y),
      });
    }
    return { serverTick: this.tickCount, players, bullets, shells, pickups };
  }

  private liveLeaderboard(): Partial<PlayerSnapshot>[] {
    return [...this.players.values()]
      .sort((a, b) => b.kills - a.kills)
      .slice(0, config.server.liveLeaderboardTop)
      .map(p => ({
        playerId: p.id, nickname: p.nickname,
        health: p.health, maxHealth: this.effectiveMaxHealth(p),
        kills: p.kills, deaths: p.deaths, alive: p.alive,
        streak: p.streak,
      }));
  }

  broadcast(type: string, data: unknown, excludeSocketId?: string): void {
    if (this.conns.size === 0) return;
    // V20：二进制帧编码一次，所有连接复用同一 Buffer。
    // V23 背压保护（1 核 2GB）：弱网/卡顿客户端发送缓冲积压时跳过可丢弃的快照帧，
    // 严重积压(>512KB)直接断开僵尸连接，防止单客户端拖垮整机内存与单核事件循环。
    const payload = encodeFrame(type as never, data);
    const isSnapshot = type === MsgType.GAME_SNAPSHOT;
    for (const [sid, conn] of this.conns) {
      if (sid === excludeSocketId) continue;
      if (conn.ws.readyState !== 1) continue;
      const queued = conn.ws.bufferedAmount;
      if (queued > 512 * 1024) {
        try { conn.ws.terminate(); } catch { /* 忽略 */ }
        continue;
      }
      if (isSnapshot && queued > 16 * 1024) continue;
      conn.ws.send(payload);
    }
  }

  static newPlayerId(): string {
    return `P_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  }

  static newPlayer(
    pos: Vec2, nickname: string, socketId: string,
    skin?: string, tankClass?: TankClass, isBot?: boolean,
  ): Player {
    return createPlayer({
      id: GameRoom.newPlayerId(),
      nickname,
      socketId,
      pos,
      totalKills: 0,
      totalDeaths: 0,
      skin,
      tankClass,
      isBot,
    });
  }
}
