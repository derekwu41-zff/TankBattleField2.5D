/**
 * 圆-线段(带厚度)碰撞的纯函数集合。
 * 与客户端 game/scripts/world/Geometry.gd 逐函数对应，改动必须两端同步。
 * 墙 = 线段 + thickness，等价于胶囊：点到线段距离 <= thickness/2 即命中。
 * 反射公式依据 tank.txt V1.1 §8.3: r = v - 2*(v·n)*n
 */

export interface Vec2 { x: number; y: number; }
export interface WallLike {
  startX: number; startY: number; endX: number; endY: number; thickness: number;
}

export function sub(a: Vec2, b: Vec2): Vec2 { return { x: a.x - b.x, y: a.y - b.y }; }
export function add(a: Vec2, b: Vec2): Vec2 { return { x: a.x + b.x, y: a.y + b.y }; }
export function scale(a: Vec2, s: number): Vec2 { return { x: a.x * s, y: a.y * s }; }
export function dot(a: Vec2, b: Vec2): number { return a.x * b.x + a.y * b.y; }
export function lenSq(a: Vec2): number { return dot(a, a); }
export function len(a: Vec2): number { return Math.sqrt(lenSq(a)); }
export function normalize(a: Vec2): Vec2 {
  const l = len(a);
  return l > 1e-6 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
}
export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

/** 点到线段最近点。t 由投影比例 clamp 到 [0,1]。 */
export function closestPointOnSegment(p: Vec2, a: Vec2, b: Vec2): Vec2 {
  const ab = sub(b, a);
  const lenSqAB = lenSq(ab);
  if (lenSqAB <= 1e-6) return { ...a };
  const t = clamp(dot(sub(p, a), ab) / lenSqAB, 0, 1);
  return add(a, scale(ab, t));
}

/** 点到带厚度线段的有符号净距（已扣掉半厚度）。负数表示点落在墙体内。 */
export function clearanceToWall(p: Vec2, w: WallLike): number {
  const a = { x: w.startX, y: w.startY };
  const b = { x: w.endX, y: w.endY };
  const closest = closestPointOnSegment(p, a, b);
  return len(sub(p, closest)) - w.thickness * 0.5;
}

/** 圆(center,radius) 与墙相交时，返回把圆推出墙的最小平移向量；不相交返回零向量。 */
export function resolveCircleWall(center: Vec2, radius: number, w: WallLike): Vec2 {
  const a = { x: w.startX, y: w.startY };
  const b = { x: w.endX, y: w.endY };
  const closest = closestPointOnSegment(center, a, b);
  const delta = sub(center, closest);
  const distance = len(delta);
  const minDist = radius + w.thickness * 0.5;
  if (distance >= minDist) return { x: 0, y: 0 };
  let normal: Vec2;
  if (distance > 1e-4) {
    normal = scale(delta, 1 / distance);
  } else {
    const ab = normalize(sub(b, a));
    normal = { x: -ab.y, y: ab.x };
  }
  return scale(normal, minDist - distance);
}

/** 向量反射：r = v - 2*(v·n)*n。n 必须是单位向量。 */
export function reflect(velocity: Vec2, normal: Vec2): Vec2 {
  const factor = 2 * dot(velocity, normal);
  return { x: velocity.x - factor * normal.x, y: velocity.y - factor * normal.y };
}

/** 圆与带厚度线段命中时，返回单位法线（墙指向圆心）；未命中返回零向量。 */
export function circleWallNormal(center: Vec2, radius: number, w: WallLike): Vec2 {
  const push = resolveCircleWall(center, radius, w);
  if (lenSq(push) <= 1e-6) return { x: 0, y: 0 };
  return normalize(push);
}

/**
 * 线段-圆扫掠检测（用于高速炮弹，避免穿墙）。
 * 返回命中参数 t∈[0,1] 与命中点法线；无命中返回 null。
 * 采用 8 次二分逼近：先按步长采样找到首个相交区间，再二分细化。
 */
export function sweepCircleWall(
  from: Vec2, to: Vec2, radius: number, w: WallLike,
): { t: number; normal: Vec2 } | null {
  const steps = 8;
  let prevT = 0;
  let prevHit = clearanceToWall(from, w) < radius;
  if (prevHit) {
    return { t: 0, normal: circleWallNormal(from, radius, w) };
  }
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const probe = add(from, scale(sub(to, from), t));
    const hit = clearanceToWall(probe, w) < radius;
    if (hit) {
      let lo = prevT, hi = t;
      for (let k = 0; k < 12; k++) {
        const mid = (lo + hi) / 2;
        const mp = add(from, scale(sub(to, from), mid));
        if (clearanceToWall(mp, w) < radius) hi = mid; else lo = mid;
      }
      const cp = add(from, scale(sub(to, from), hi));
      // 二分收敛点几乎贴在碰撞边界上，推出量可能被阈值判为 0；
      // 沿运动方向再推进一小段取「明确在墙内」的点算法线，保证方向稳定。
      const travelDir = normalize(sub(to, from));
      const inside = add(cp, scale(travelDir, Math.min(2, radius)));
      return { t: hi, normal: circleWallNormal(inside, radius, w) };
    }
    prevT = t;
  }
  return null;
}

/** 线段与圆的最近距离判定：炮弹路径(from->to)是否击中圆心center、半径r的圆。 */
export function sweepSegmentCircle(from: Vec2, to: Vec2, center: Vec2, r: number): boolean {
  const d = sub(to, from);
  const f = sub(from, center);
  const a = lenSq(d);
  if (a <= 1e-9) return lenSq(f) <= r * r;
  const b = 2 * dot(f, d);
  const c = lenSq(f) - r * r;
  let disc = b * b - 4 * a * c;
  if (disc < 0) return false;
  disc = Math.sqrt(disc);
  const t1 = (-b - disc) / (2 * a);
  const t2 = (-b + disc) / (2 * a);
  return (t1 >= 0 && t1 <= 1) || (t2 >= 0 && t2 <= 1) || (t1 < 0 && t2 > 1);
}
