/**
 * 网络协议定义。统一消息格式 { type, data }，第一版 JSON。依据 tank.txt V1.1 §12
 */

export const MsgType = {
  // 客户端 -> 服务端
  REGISTER: 'register',
  AUTHENTICATE: 'authenticate',
  INPUT: 'input',
  SHOOT: 'shoot',
  ARTILLERY: 'artillery',   // 高射炮发射（V4）
  PING: 'ping',
  GET_LEADERBOARD: 'get_leaderboard',
  UPDATE_PROFILE: 'update_profile',
  EMOTE: 'emote',
  RESPAWN: 'respawn',

  // 服务端 -> 客户端
  AUTH_SUCCESS: 'auth_success',
  AUTH_FAILED: 'auth_failed',
  GAME_SNAPSHOT: 'game_snapshot',
  PLAYER_JOINED: 'player_joined',
  PLAYER_LEFT: 'player_left',
  PLAYER_KILLED: 'player_killed',
  PLAYER_RESPAWNED: 'player_respawned',
  ARTILLERY_LAUNCHED: 'artillery_launched',  // 高射炮升空特效
  ARTILLERY_EXPLODED: 'artillery_exploded',  // 高射炮落点爆炸特效
  BULLET_WALL_IMPACT: 'bullet_wall_impact',  // 子弹撞墙销毁：火花特效
  HIT: 'hit',                                // 命中坦克：击中/击杀反馈音
  SHIELD_BLOCK: 'shield_block',              // V10 护盾抵挡伤害：护盾破碎特效/音
  PICKUP_COLLECTED: 'pickup_collected',      // V6 道具拾取特效/音频
  LEADERBOARD: 'leaderboard',
  ROOM_FULL: 'room_full',
  ERROR: 'error',
  PONG: 'pong',
  AIRDROP_EVENT: 'airdrop_event',
  WORLD_STATE: 'world_state',
  PROFILE_UPDATED: 'profile_updated',
  EMOTE_BROADCAST: 'emote_broadcast',
} as const;

export type MsgTypeName = (typeof MsgType)[keyof typeof MsgType];

export interface Envelope<T = unknown> {
  type: MsgTypeName;
  data: T;
}

export interface PlayerSnapshot {
  playerId: string;
  nickname: string;
  x: number;
  y: number;
  aimAngle: number;
  health: number;
  maxHealth: number;      // V13 当前有效最大生命（含生命强化增益）
  kills: number;
  deaths: number;
  alive: boolean;
  survivalMs: number;     // V13 本次生命已存活时长 ms（存活时间统计用）
  sprint: boolean;        // 是否正在加速（供客户端渲染尾焰/速度感）
  velX: number;           // 速度向量（供客户端做视觉惯性预测）
  velY: number;
  bonusBounces: number;   // 永久反弹增益次数（死亡清零）
  maxBounces: number;     // 当前有效最大反弹次数（含基础值与增益，封顶 5）
  phaseUntil: number;     // 穿墙术到期服务器时间 ms（HUD 倒计时）
  phased: boolean;        // 当前是否处于穿墙状态（供客户端渲染特效）
  shield: number;         // 当前护盾层数（HUD 显示 / 客户端绘制护盾光环）
  spreadUntil: number;    // V11 霰弹到期服务器时间 ms（HUD 倒计时）
  spreading: boolean;     // V11 当前是否处于霰弹状态
  rapidUntil: number;     // V11 高射炮急速到期服务器时间 ms（HUD 倒计时）
  rapid: boolean;         // V11 当前是否处于高射炮急速状态
  burstUntil: number;     // 连射到期服务器时间 ms（HUD 倒计时）
  bursting: boolean;      // 当前是否处于连射状态
  giant?: boolean;        // 当前是否处于巨型炮弹状态（加粗弹丸）
  hideCorpse?: boolean;   // 阵亡尸体停留时间已过（客户端不再绘制尸体）
  streak?: number;        // 当前连杀数（实时排行榜段位展示用）
}

export interface BulletSnapshot {
  bulletId: string;
  ownerId: string;
  x: number;
  y: number;
  angle: number;
  velocityX: number;
  velocityY: number;
  bounceCount: number;
  giant?: boolean;        // 是否为巨型炮弹
  homing?: boolean;       // 追踪弹
  frost?: boolean;        // 冰冻弹
  laser?: boolean;        // 激光穿甲弹
}

export interface ArtilleryShellSnapshot {
  shellId: string;
  ownerId: string;
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  bornAt: number;
  landAt: number;
}

export interface PickupSnapshot {
  pickupId: string;
  type: string;
  x: number;
  y: number;
}

export interface GameSnapshotData {
  serverTick: number;
  players: PlayerSnapshot[];
  bullets: BulletSnapshot[];
  shells: ArtilleryShellSnapshot[];
  pickups: PickupSnapshot[];
}

/** 安全解析：返回 null 表示非法报文。 */
export function parseMessage(raw: string): Envelope | null {
  try {
    const obj = JSON.parse(raw) as Partial<Envelope>;
    if (typeof obj !== 'object' || obj === null) return null;
    if (typeof obj.type !== 'string') return null;
    const data = obj.data !== undefined ? obj.data : {};
    if (typeof data !== 'object' || data === null) return null;
    return { type: obj.type as MsgTypeName, data };
  } catch {
    return null;
  }
}

/**
 * V20：send 改为发送二进制帧。为避免与 BinaryProtocol 循环依赖，这里做惰性 require。
 * 帧格式见 BinaryProtocol.ts：[typeId:u8][payload]。
 */
export function send(ws: { send(data: Buffer): void }, type: MsgTypeName, data: unknown, now?: number): void {
  if (ws.send && typeof ws.send === 'function') {
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { encodeFrame } = require('./BinaryProtocol') as typeof import('./BinaryProtocol');
    ws.send(encodeFrame(type, data, now));
  }
}
