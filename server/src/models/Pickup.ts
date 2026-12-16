import type { Vec2 } from '../game/Geometry';

/** 道具类型：bounce = 子弹反弹 +1（永久/死亡重置）；phase = 穿墙术（60s，可叠加）；heal = 立即回满血；shield = 护盾（抵挡一次伤害，可叠加层数）；spread = 霰弹（3 发扇形，60s 可叠加）；rapid = 高射炮急速（CD 1s，60s 可叠加）；health = 生命强化（最大生命 +1，死亡重置，上限 10）；burst = 连射（每次 3 发，60s 可叠加，与霰弹相乘 9 发）。 */
export type PickupType =
  | 'bounce' | 'phase' | 'heal' | 'shield' | 'spread' | 'rapid' | 'health' | 'burst' | 'giant'
  | 'homing' | 'frost' | 'laser' | 'mine' | 'magnet' | 'mini' | 'art_spread';

/** 地图上的可拾取道具（服务端权威）。 */
export interface Pickup {
  id: string;
  type: PickupType;
  pos: Vec2;
  bornAt: number;
}

export function createPickup(init: {
  id: string; type: PickupType; pos: Vec2; bornAt: number;
}): Pickup {
  return {
    id: init.id,
    type: init.type,
    pos: { ...init.pos },
    bornAt: init.bornAt,
  };
}
