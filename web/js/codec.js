/* 二进制帧编解码（V20 性能优化）——与服务端 server/src/network/BinaryProtocol.ts 严格对齐。
 * 帧格式：[ typeId:u8 ][ payload ]
 *  - GAME_SNAPSHOT(19)：紧凑定长二进制，解码产物字段与旧 JSON 版完全一致。
 *  - INPUT(3)：紧凑定长二进制编码（客户端上行）。
 *  - 其余事件：payload = UTF-8(JSON(data))。
 * 解码后交给 net.js -> game.js 的 onMessage(type, data)，上层逻辑零改动。
 */
(function (global) {
  'use strict';

  // 与服务端 TypeId 一致
  var TypeId = {
    REGISTER: 1, AUTHENTICATE: 2, INPUT: 3, SHOOT: 4, ARTILLERY: 5, PING: 6, GET_LEADERBOARD: 7, UPDATE_PROFILE: 8, EMOTE: 9, RESPAWN: 10,
    AUTH_SUCCESS: 17, AUTH_FAILED: 18, GAME_SNAPSHOT: 19, PLAYER_JOINED: 20, PLAYER_LEFT: 21,
    PLAYER_KILLED: 22, PLAYER_RESPAWNED: 23, ARTILLERY_LAUNCHED: 24, ARTILLERY_EXPLODED: 25,
    BULLET_WALL_IMPACT: 26, HIT: 27, SHIELD_BLOCK: 28, PICKUP_COLLECTED: 29, LEADERBOARD: 30,
    ROOM_FULL: 31, ERROR: 32, PONG: 33, AIRDROP_EVENT: 34, WORLD_STATE: 35, PROFILE_UPDATED: 36, EMOTE_BROADCAST: 37
  };
  var ID_TO_TYPE = {
    1: 'register', 2: 'authenticate', 3: 'input', 4: 'shoot', 5: 'artillery', 6: 'ping', 7: 'get_leaderboard', 8: 'update_profile', 9: 'emote', 10: 'respawn',
    17: 'auth_success', 18: 'auth_failed', 19: 'game_snapshot', 20: 'player_joined', 21: 'player_left',
    22: 'player_killed', 23: 'player_respawned', 24: 'artillery_launched', 25: 'artillery_exploded',
    26: 'bullet_wall_impact', 27: 'hit', 28: 'shield_block', 29: 'pickup_collected', 30: 'leaderboard',
    31: 'room_full', 32: 'error', 33: 'pong', 34: 'airdrop_event', 35: 'world_state', 36: 'profile_updated', 37: 'emote_broadcast'
  };
  var TYPE_TO_ID = {};
  for (var k in ID_TO_TYPE) if (ID_TO_TYPE.hasOwnProperty(k)) TYPE_TO_ID[ID_TO_TYPE[k]] = Number(k);

  var PICKUP_TYPES = [
    'bounce', 'phase', 'heal', 'shield', 'spread', 'rapid', 'health', 'burst', 'giant',
    'homing', 'frost', 'laser', 'mine', 'magnet', 'mini', 'art_spread'
  ];
  var SNAP_VERSION = 1;
  var decoder = new TextDecoder('utf-8');

  // ---- 读游标 ----
  function Reader(view, start, end) {
    this.v = view; this.off = start; this.end = end;
  }
  Reader.prototype._need = function (n) {
    if (this.off + n > this.end) throw new Error('binary frame truncated');
  };
  Reader.prototype.u8 = function () { this._need(1); return this.v.getUint8(this.off++); };
  Reader.prototype.i8 = function () { this._need(1); return this.v.getInt8(this.off++); };
  Reader.prototype.u16 = function () { this._need(2); var x = this.v.getUint16(this.off, true); this.off += 2; return x; };
  Reader.prototype.i16 = function () { this._need(2); var x = this.v.getInt16(this.off, true); this.off += 2; return x; };
  Reader.prototype.u32 = function () { this._need(4); var x = this.v.getUint32(this.off, true); this.off += 4; return x; };
  Reader.prototype.i32 = function () { this._need(4); var x = this.v.getInt32(this.off, true); this.off += 4; return x; };
  Reader.prototype.f64 = function () { this._need(8); var x = this.v.getFloat64(this.off, true); this.off += 8; return x; };
  Reader.prototype.fixed = function () { return this.i32() / 100; };
  Reader.prototype.str = function () {
    var len = this.u16(); this._need(len);
    var s = decoder.decode(new Uint8Array(this.v.buffer, this.v.byteOffset + this.off, len));
    this.off += len; return s;
  };

  // ---- 写游标（仅上行 input 用）----
  function Writer(size) {
    this.buf = new ArrayBuffer(size || 32);
    this.v = new DataView(this.buf);
    this.off = 0;
    this.enc = new TextEncoder('utf-8');
  }
  Writer.prototype.u8 = function (x) { this.v.setUint8(this.off++, x & 0xff); };
  Writer.prototype.u16 = function (x) { this.v.setUint16(this.off, x & 0xffff, true); this.off += 2; };
  Writer.prototype.u32 = function (x) { this.v.setUint32(this.off, x >>> 0, true); this.off += 4; };
  Writer.prototype.i8 = function (x) { this.v.setInt8(this.off++, Math.max(-128, Math.min(127, x | 0))); };
  Writer.prototype.fixed = function (x) { this.v.setInt32(this.off, Math.round(x * 100) | 0, true); this.off += 4; };

  function decodeSnapshot(r) {
    var version = r.u8();
    if (version !== SNAP_VERSION) throw new Error('unsupported snapshot version ' + version);
    var serverTick = r.u32();
    var base = r.f64();
    var np = r.u16(), nb = r.u16(), ns = r.u16(), nk = r.u16();

    var players = new Array(np);
    for (var i = 0; i < np; i++) {
      var x = r.fixed(), y = r.fixed();
      var aimAngle = r.fixed();
      var velX = r.fixed(), velY = r.fixed();
      var health = r.i16(), maxHealth = r.i16();
      var kills = r.i16(), deaths = r.i16();
      var survivalMs = r.i32();
      var flags = r.u8();
      var bonusBounces = r.i16(), maxBounces = r.i16(), shield = r.i16();
      var phaseRem = r.u32(), spreadRem = r.u32(), rapidRem = r.u32(), burstRem = r.u32();
      var playerId = r.str(), nickname = r.str();
      var toUntil = function (rem) { return rem === 0 ? 0 : base + rem; };
      players[i] = {
        playerId: playerId, nickname: nickname, x: x, y: y, aimAngle: aimAngle,
        health: health, maxHealth: maxHealth, kills: kills, deaths: deaths,
        alive: !!(flags & 1), survivalMs: survivalMs,
        sprint: !!(flags & 2), velX: velX, velY: velY,
        bonusBounces: bonusBounces, maxBounces: maxBounces,
        phaseUntil: toUntil(phaseRem), phased: !!(flags & 4), shield: shield,
        spreadUntil: toUntil(spreadRem), spreading: !!(flags & 8),
        rapidUntil: toUntil(rapidRem), rapid: !!(flags & 16),
        burstUntil: toUntil(burstRem), bursting: !!(flags & 32),
        giant: !!(flags & 64),
        hideCorpse: !!(flags & 128)
      };
    }

    var bullets = new Array(nb);
    for (var j = 0; j < nb; j++) {
      var bx = r.fixed(), by = r.fixed();
      var angle = r.fixed();
      var vx = r.fixed(), vy = r.fixed();
      var rawBounce = r.u8();
      var bounceCount = rawBounce & 0x0f;
      var isHoming = !!(rawBounce & 0x10);
      var isFrost = !!(rawBounce & 0x20);
      var isLaser = !!(rawBounce & 0x40);
      var isGiant = !!(rawBounce & 0x80);
      var bulletId = r.str(), ownerId = r.str();
      bullets[j] = {
        bulletId: bulletId, ownerId: ownerId, x: bx, y: by, angle: angle,
        velocityX: vx, velocityY: vy, bounceCount: bounceCount,
        giant: isGiant, homing: isHoming, frost: isFrost, laser: isLaser
      };
    }

    var shells = new Array(ns);
    for (var m = 0; m < ns; m++) {
      var fx = r.fixed(), fy = r.fixed(), tx = r.fixed(), ty = r.fixed();
      var bornAt = base + r.i32();
      var landAt = base + r.i32();
      var shellId = r.str(), shellOwner = r.str();
      shells[m] = {
        shellId: shellId, ownerId: shellOwner, fromX: fx, fromY: fy, toX: tx, toY: ty,
        bornAt: bornAt, landAt: landAt
      };
    }

    var pickups = new Array(nk);
    for (var n = 0; n < nk; n++) {
      var typeId = r.u8();
      var px = r.fixed(), py = r.fixed();
      var pickupId = r.str();
      pickups[n] = { pickupId: pickupId, type: PICKUP_TYPES[typeId] || 'bounce', x: px, y: py };
    }

    return { serverTick: serverTick, players: players, bullets: bullets, shells: shells, pickups: pickups };
  }

  /**
   * 解码 ArrayBuffer 帧 -> { type, data }，与旧 onMessage(type,data) 对接。
   * 返回 null 表示非法帧。
   */
  function decodeFrame(buffer) {
    try {
      var view = new DataView(buffer);
      if (view.byteLength < 1) return null;
      var id = view.getUint8(0);
      var type = ID_TO_TYPE[id];
      if (!type) return null;
      var r = new Reader(view, 1, view.byteLength);
      if (type === 'game_snapshot') {
        return { type: type, data: decodeSnapshot(r) };
      }
      // 其余事件：payload = UTF-8 JSON(data)
      var payload = decoder.decode(new Uint8Array(buffer, 1, view.byteLength - 1));
      var data = payload ? JSON.parse(payload) : {};
      return { type: type, data: data };
    } catch (e) {
      return null;
    }
  }

  /** 编码 input 上行帧：[ id=3 ][ sequence u32 ][ moveX i8(-100..100) ][ moveY i8(-100..100) ][ aim fixed ][ sprint u8 ] */
  function encodeInput(seq, moveX, moveY, aimAngle, sprint) {
    var w = new Writer(17);
    w.u8(TypeId.INPUT);
    w.u32(seq);
    w.i8(Math.round(Math.max(-1, Math.min(1, moveX || 0)) * 100));
    w.i8(Math.round(Math.max(-1, Math.min(1, moveY || 0)) * 100));
    w.fixed(aimAngle);
    w.u8(sprint ? 1 : 0);
    return w.buf;
  }

  var textEnc = new TextEncoder('utf-8');
  /** 编码低频事件上行帧：[ typeId ][ UTF-8 JSON(data) ] */
  function encodeEvent(type, data) {
    var id = TYPE_TO_ID[type];
    if (!id) return null;
    var body = textEnc.encode(JSON.stringify(data || {}));
    var out = new Uint8Array(1 + body.length);
    out[0] = id;
    out.set(body, 1);
    return out.buffer;
  }

  global.TankCodec = {
    TypeId: TypeId,
    decodeFrame: decodeFrame,
    encodeInput: encodeInput,
    encodeEvent: encodeEvent
  };
})(window);
