import type { Vec2 } from '../game/Geometry';

export type TankClass = 'balanced' | 'assault' | 'heavy';

export const TANK_CLASSES: Record<TankClass, {
  baseHealth: number;
  speedMult: number;
  shootIntervalMult: number;
  artilleryRadiusMult: number;
}> = {
  balanced: { baseHealth: 3, speedMult: 1.0,  shootIntervalMult: 1.0,  artilleryRadiusMult: 1.0 },
  assault:  { baseHealth: 2, speedMult: 1.22, shootIntervalMult: 0.72, artilleryRadiusMult: 0.9 },
  heavy:    { baseHealth: 5, speedMult: 0.85, shootIntervalMult: 1.15, artilleryRadiusMult: 1.32 },
};

export const TANK_SKINS = ['amber', 'crimson', 'emerald', 'cobalt', 'violet', 'obsidian'] as const;

export function normalizeTankClass(v: unknown): TankClass {
  const s = String(v ?? '');
  return (s === 'assault' || s === 'heavy') ? s : 'balanced';
}

export function normalizeSkin(v: unknown): string {
  const s = String(v ?? '');
  return (TANK_SKINS as readonly string[]).includes(s) ? s : 'amber';
}

/** 在线玩家的运行时状态（内存）。永久统计在 DB，两者分离。依据 §4.4 */
export interface Player {
  id: string;
  nickname: string;
  socketId: string;
  skin: string;           // 坦克涂装色系
  tankClass: TankClass;   // 坦克职业：balanced / assault / heavy
  isBot?: boolean;        // 是否为 AI 补位机器人
  pos: Vec2;
  vel: Vec2;              // 当前速度向量（单位/秒）：服务端权威惯性积分
  sprint: boolean;        // 本帧是否按住 Shift 加速
  aimAngle: number;
  health: number;
  alive: boolean;
  kills: number;          // 本局击杀
  deaths: number;         // 本局死亡
  streak: number;         // 当前连杀数（>=2 军衔进化，>=3 赏金目标，死亡清零）
  multiKill: number;      // 10 秒内连续击杀计数（超时或阵亡清零）
  lastKillAt: number;     // 上次击杀时间戳 ms
  nemesisId: string | null; // 最近击杀自己的宿敌 ID（复仇成功后清零）
  portalCooldownUntil: number; // 传送门个人冷却到期时间戳 ms
  totalKills: number;     // 永久（来自 DB，击杀时同步 +1）
  totalDeaths: number;    // 永久
  lastShootTime: number;  // 服务器时间戳 ms（普通子弹）
  lastArtilleryTime: number; // 高射炮上次发射时间 ms
  bonusBounces: number;   // 永久反弹增益（死亡清零，上限见 config.pickup.bounceMax）
  phaseUntil: number;     // 穿墙术到期服务器时间 ms，0 表示无增益；重复拾取叠加时长
  shield: number;         // 护盾层数（V10）：每抵挡一次伤害消耗一层，子弹/高射炮通用，死亡清零
  spreadUntil: number;    // V11 霰弹到期服务器时间 ms，0 表示无增益；重复拾取叠加时长
  rapidUntil: number;     // V11 高射炮急速到期服务器时间 ms，0 表示无增益；重复拾取叠加时长
  bonusHealth: number;    // V13 生命强化：最大生命增量（永久至死亡，封顶 config.pickup.healthMax - 基础）
  burstUntil: number;     // 连射到期服务器时间 ms，0 表示无增益；重复拾取叠加时长
  giantUntil: number;     // 巨型炮弹（加粗弹丸体积）到期服务器时间 ms，0 表示无增益
  homingUntil: number;    // 追踪弹到期服务器时间 ms
  frostUntil: number;     // 冰冻弹到期服务器时间 ms
  laserUntil: number;     // 激光狙击到期服务器时间 ms
  magnetUntil: number;    // 电磁吸铁石到期服务器时间 ms
  miniUntil: number;      // 迷你化（体积缩小 + 移速提升）到期服务器时间 ms
  artSpreadUntil: number; // 高射炮霰弹（3 枚对称 ±20° 发射）到期服务器时间 ms
  slowUntil: number;      // 被冰冻弹减速到期服务器时间 ms
  spawnedAt: number;      // V13 本次出生/复活时间戳 ms，用于统计单次存活时长
  respawnAt: number;      // 服务器时间戳 ms，允许复活的最早时刻（AI 自动复活，真人手动点击）
  corpseUntil: number;    // 阵亡尸体停留截止时间戳 ms（为 respawnMs 的一半）
  invulnUntil: number;    // 出生/复活无敌保护截止时间戳 ms（2 秒）
  lastMoveSeq: number;
  lastInput: { moveX: number; moveY: number; sprint: boolean };
}

/** 复位运动状态（出生/复活时调用，清除残留惯性与输入）。 */
export function resetMotion(p: Player): void {
  p.vel = { x: 0, y: 0 };
  p.sprint = false;
  p.lastInput = { moveX: 0, moveY: 0, sprint: false };
  p.lastMoveSeq = 0;
}

export function createPlayer(init: {
  id: string; nickname: string; socketId: string; pos: Vec2;
  totalKills: number; totalDeaths: number;
  skin?: string; tankClass?: TankClass; isBot?: boolean;
}): Player {
  const tankClass = normalizeTankClass(init.tankClass);
  const maxHealth = TANK_CLASSES[tankClass].baseHealth;
  return {
    id: init.id,
    nickname: init.nickname,
    socketId: init.socketId,
    skin: normalizeSkin(init.skin),
    tankClass,
    isBot: !!init.isBot,
    pos: { ...init.pos },
    vel: { x: 0, y: 0 },
    sprint: false,
    aimAngle: 0,
    health: maxHealth,
    alive: true,
    kills: 0,
    deaths: 0,
    streak: 0,
    multiKill: 0,
    lastKillAt: 0,
    nemesisId: null,
    portalCooldownUntil: 0,
    totalKills: init.totalKills,
    totalDeaths: init.totalDeaths,
    lastShootTime: 0,
    lastArtilleryTime: 0,
    bonusBounces: 0,
    phaseUntil: 0,
    shield: 0,
    spreadUntil: 0,
    rapidUntil: 0,
    bonusHealth: 0,
    burstUntil: 0,
    giantUntil: 0,
    homingUntil: 0,
    frostUntil: 0,
    laserUntil: 0,
    magnetUntil: 0,
    miniUntil: 0,
    artSpreadUntil: 0,
    slowUntil: 0,
    spawnedAt: 0,           // 由 bindPlayerWithStats 绑定时设置为绑定时刻
    respawnAt: 0,
    corpseUntil: 0,
    invulnUntil: 0,
    lastMoveSeq: 0,
    lastInput: { moveX: 0, moveY: 0, sprint: false },
  };
}
