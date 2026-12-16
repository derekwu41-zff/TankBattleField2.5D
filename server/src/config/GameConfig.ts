import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * 服务端配置读取。唯一数据源：data/ 下由 file/gen_config.js 生成的 json。
 * 与客户端 game/data 下同名文件必须一致。
 */

export interface Wall {
  id: string;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  thickness: number;
}

export interface SpawnPoint {
  x: number;
  y: number;
  wallClearance: number;
}

export interface MapConfig {
  version: number;
  map: { width: number; height: number; boundaryThickness: number; units: string };
  walls: Wall[];
  spawnPoints: SpawnPoint[];
}

export interface GameSettings {
  version: number;
  server: {
    tickRate: number;
    snapshotBroadcastHz?: number; // V20：快照广播频率，缺省则用 tickRate
    maxPlayers: number;
    liveLeaderboardTop: number;
    permanentLeaderboardTop: number;
    permanentLeaderboardRefreshMs: number;
  };
  tank: {
    maxHealth: number;
    speed: number;
    radius: number;
    shootIntervalMs: number;
    respawnMs: number;
    maxAliveBulletsPerPlayer: number;
    // V2：加速与惯性（服务端权威积分）
    sprintMultiplier: number;
    acceleration: number;
    friction: number;
    brakeOnDirectionChange: number;
  };
  bullet: {
    speed: number;
    radius: number;
    damage: number;
    maxBounces: number;
    maxDistance: number;
  };
  artillery: {
    cooldownMs: number;
    range: number;
    shellSpeed: number;
    explodeRadius: number;
    damage: number;
    shellRadius: number;  // V5：飞行弹体视觉半径（客户端渲染用）
    aimLeadMs: number;
  };
  pickup: {
    minActive: number;       // V12 场上道具数下限（至少同时存在 5 个）
    maxActive: number;
    radius: number;
    bounceMax: number;       // 反弹次数硬上限（永久至死亡）
    phaseDurationMs: number; // 穿墙术单次时长，重复拾取叠加
    shieldMax: number;       // 护盾层数上限（每层抵挡一次伤害）
    spreadDurationMs: number; // V11 霰弹单次时长 60s，重复拾取叠加
    spreadAngleDeg: number;   // V11 霰弹两侧子弹相对中心弹的夹角（度，V14 改为 20）
    spreadBulletCount: number;// V11 每次射击发射的方向数（默认 3）
    rapidDurationMs: number;  // V11 高射炮急速单次时长 60s，重复拾取叠加
    rapidCooldownMs: number;  // V11 急速期间高射炮冷却 1s
    healthMax: number;        // V13 生命上限硬顶 10
    burstDurationMs: number;  // 连射单次时长 30s，重复拾取叠加
    burstBulletCount: number; // V14 每个方向的连续发射次数（默认 3）
    burstIntervalMs: number;  // V14 相邻两发的发射间隔（ms），服务端 tick 驱动
    giantDurationMs?: number; // 巨型炮弹单次时长 30s，重复拾取叠加
    giantRadiusMult?: number; // 巨型炮弹半径放大倍率（默认 2.2）
    artSpreadDurationMs?: number; // 高射炮霰弹单次时长 30s，重复拾取叠加
    artSpreadAngleDeg?: number;   // 高射炮霰弹对称夹角（默认 20°）
    spawnMinPlayerDist: number;
    spawnIntervalMs: number;
    types: string[];         // 可生成道具类型
  };
}

function readJson<T>(rel: string): T {
  const full = path.resolve(process.cwd(), rel);
  const raw = fs.readFileSync(full, 'utf8');
  return JSON.parse(raw) as T;
}

const mapConfig = readJson<MapConfig>('data/map_config.json');
const settings = readJson<GameSettings>('data/game_config.json');

export const config = {
  map: mapConfig.map,
  walls: mapConfig.walls,
  spawnPoints: mapConfig.spawnPoints,
  server: settings.server,
  tank: settings.tank,
  bullet: settings.bullet,
  artillery: settings.artillery,
  pickup: settings.pickup,
};

/** 校验客户端/服务端配置同源：比较 json 文本 sha256 的前 12 位。 */
export function configFingerprint(): string {
  const crypto = require('node:crypto') as typeof import('node:crypto');
  const a = fs.readFileSync(path.resolve(process.cwd(), 'data/map_config.json'));
  const b = fs.readFileSync(path.resolve(process.cwd(), 'data/game_config.json'));
  const h = crypto.createHash('sha256');
  h.update(a).update(b);
  return h.digest('hex').slice(0, 12);
}
