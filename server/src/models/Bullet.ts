import type { Vec2 } from '../game/Geometry';

/** 炮弹运行时状态。依据 tank.txt V1.1 §8 */
export interface Bullet {
  id: string;
  ownerId: string;
  pos: Vec2;
  vel: Vec2;
  angle: number;
  bounceCount: number;
  /** 发射瞬间锁定的最大反弹次数（道具增益在飞行途中到期不影响已发射子弹） */
  maxBounces: number;
  /** 弹丸半径（普通为 config.bullet.radius，巨型炮弹放大） */
  radius: number;
  /** 是否为巨型炮弹 */
  giant: boolean;
  /** 追踪弹 / 冰冻弹 / 激光穿甲标记 */
  homing?: boolean;
  frost?: boolean;
  laser?: boolean;
  wallPierceLeft?: number;
  tankPierceLeft?: number;
  hitIds?: string[];
  maxDist?: number;
  /** 是否已经穿过一次传送门（防止死循环） */
  teleported?: boolean;
  distanceTravelled: number;
  bornAt: number;
  /** 发射者自身的碰撞宽限：离开自身半径前不命中自己，反弹后取消宽限 */
  selfGrace: boolean;
}

export function createBullet(init: {
  id: string; ownerId: string; pos: Vec2; vel: Vec2; bornAt: number; maxBounces: number;
  radius?: number; giant?: boolean; homing?: boolean; frost?: boolean; laser?: boolean; maxDist?: number;
}): Bullet {
  return {
    id: init.id,
    ownerId: init.ownerId,
    pos: { ...init.pos },
    vel: { ...init.vel },
    angle: Math.atan2(init.vel.y, init.vel.x),
    bounceCount: 0,
    maxBounces: Math.max(0, Math.floor(init.maxBounces)),
    radius: init.radius ?? 4.5,
    giant: !!init.giant,
    homing: !!init.homing,
    frost: !!init.frost,
    laser: !!init.laser,
    wallPierceLeft: init.laser ? 1 : 0,
    tankPierceLeft: init.laser ? 1 : 0,
    hitIds: init.laser ? [] : undefined,
    maxDist: init.maxDist,
    distanceTravelled: 0,
    bornAt: init.bornAt,
    selfGrace: true,
  };
}
