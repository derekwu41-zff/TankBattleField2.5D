import type { Vec2 } from '../game/Geometry';

/**
 * 高射炮弹：越过所有障碍、直线飞到固定射程后引爆，落点对范围内目标造成范围伤害。
 * 发射/爆炸时机与伤害全部由服务端权威计算；客户端只依据事件渲染抛物线弹道与爆炸特效。
 */
export interface ArtilleryShell {
  id: string;
  ownerId: string;
  from: Vec2;        // 发射点
  to: Vec2;          // 落点（固定射程末端，已钳制在地图内）
  bornAt: number;    // 发射时间戳 ms
  landAt: number;    // 落地/引爆时间戳 ms
}

export function createArtilleryShell(init: {
  id: string; ownerId: string; from: Vec2; to: Vec2; bornAt: number; landAt: number;
}): ArtilleryShell {
  return {
    id: init.id,
    ownerId: init.ownerId,
    from: { ...init.from },
    to: { ...init.to },
    bornAt: init.bornAt,
    landAt: init.landAt,
  };
}
