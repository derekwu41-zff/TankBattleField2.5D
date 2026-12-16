import { config } from '../config/GameConfig';
import { clearanceToWall, type Vec2, type WallLike } from './Geometry';
import type { Player } from '../models/Player';

/**
 * 出生点选择：不在墙内、不在其他坦克碰撞范围内、优先安全位置。依据 §5.5
 */
export class SpawnManager {
  private walls: WallLike[];
  private tankRadius: number;
  private spawnPoints: Vec2[];

  constructor() {
    this.walls = config.walls;
    this.tankRadius = config.tank.radius;
    this.spawnPoints = config.spawnPoints.map(s => ({ x: s.x, y: s.y }));
  }

  private minClearance(p: Vec2): number {
    let m = Infinity;
    for (const w of this.walls) m = Math.min(m, clearanceToWall(p, w));
    return m;
  }

  private collidesWithPlayers(p: Vec2, players: Iterable<Player>): boolean {
    const need = this.tankRadius * 2 + 4;
    for (const pl of players) {
      if (!pl.alive) continue;
      const dx = pl.pos.x - p.x, dy = pl.pos.y - p.y;
      if (dx * dx + dy * dy < need * need) return true;
    }
    return false;
  }

  /** 在候选点附近随机取一个安全位置（V4：复活点随机化，不再固定选最远点） */
  private randomAround(base: Vec2): Vec2 {
    for (let r = 0; r <= 180; r += 30) {
      for (let a = 0; a < 360; a += 45) {
        const rad = (a * Math.PI) / 180 + Math.random() * 0.3;
        const cand = {
          x: Math.round(base.x + r * Math.cos(rad)),
          y: Math.round(base.y + r * Math.sin(rad)),
        };
        if (this.minClearance(cand) >= this.tankRadius + 30) return cand;
      }
    }
    return { ...base };
  }

  /** 选一个安全出生点：V4 从安全候选点中随机抽一个（避开墙与其他坦克）。 */
  pickSpawn(players: Iterable<Player>, excludeSelfId?: string): Vec2 {
    const alive = [...players].filter(p => p.id !== excludeSelfId && p.alive);
    const candidates = this.spawnPoints.filter(base => {
      if (this.minClearance(base) < this.tankRadius + 8) return false;
      return !this.collidesWithPlayers(base, alive);
    });

    // 随机洗牌后逐个尝试其邻域随机点，进一步去除位置规律性
    for (let i = candidates.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
    }
    for (const base of candidates) {
      const cand = this.randomAround(base);
      if (!this.collidesWithPlayers(cand, alive)) return cand;
    }

    // 兜底：出生点都被占，则在候选点周边做螺旋搜索
    for (const base of this.spawnPoints) {
      for (let r = 60; r <= 600; r += 60) {
        for (let a = 0; a < 360; a += 30) {
          const rad = (a * Math.PI) / 180;
          const cand = {
            x: Math.round(base.x + r * Math.cos(rad)),
            y: Math.round(base.y + r * Math.sin(rad)),
          };
          if (this.minClearance(cand) < this.tankRadius + 8) continue;
          if (this.collidesWithPlayers(cand, alive)) continue;
          return cand;
        }
      }
    }
    // 极端兜底：返回第一个候选点（理论上不会触发）
    return { ...this.spawnPoints[0] };
  }
}
