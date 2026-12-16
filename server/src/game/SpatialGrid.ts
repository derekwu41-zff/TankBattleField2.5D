import type { WallLike } from './Geometry';

/**
 * 空间网格：把地图切分为 cellSize 的格子，
 * 墙按 AABB 落入格子，查询时只取运动路径附近的墙，避免每枚炮弹遍历全部墙。
 * V23 性能优化（1 核 2GB）：
 *  - 使用一维整数索引数组替代 Map<string, T[]>，消除每秒上万次 "${cx},${cy}" 模板字符串分配；
 *  - 使用自增整数 stamp + Uint32Array 替代每次查询 new Set<string>() 去重，显著降低 V8 GC 压力。
 */
export class SpatialGrid<T extends WallLike & { id?: string }> {
  readonly cellSize: number;
  readonly width: number;
  readonly height: number;
  private cols: number;
  private rows: number;
  private cells: (number[] | null)[];
  private items: T[] = [];
  private seenStamp: Uint32Array = new Uint32Array(0);
  private stamp = 0;

  constructor(width: number, height: number, cellSize = 300) {
    this.width = width;
    this.height = height;
    this.cellSize = cellSize;
    this.cols = Math.max(1, Math.ceil(width / cellSize));
    this.rows = Math.max(1, Math.ceil(height / cellSize));
    this.cells = new Array(this.cols * this.rows).fill(null);
  }

  private inset(w: WallLike): number { return w.thickness * 0.5 + 2; }

  insert(w: T): void {
    const idx = this.items.length;
    this.items.push(w);
    if (this.seenStamp.length < this.items.length) {
      const next = new Uint32Array(Math.max(128, this.items.length * 2));
      next.set(this.seenStamp);
      this.seenStamp = next;
    }
    const m = this.inset(w);
    const minX = Math.min(w.startX, w.endX) - m;
    const maxX = Math.max(w.startX, w.endX) + m;
    const minY = Math.min(w.startY, w.endY) - m;
    const maxY = Math.max(w.startY, w.endY) + m;
    const x0 = Math.max(0, Math.min(this.cols - 1, Math.floor(minX / this.cellSize)));
    const x1 = Math.max(0, Math.min(this.cols - 1, Math.floor(maxX / this.cellSize)));
    const y0 = Math.max(0, Math.min(this.rows - 1, Math.floor(minY / this.cellSize)));
    const y1 = Math.max(0, Math.min(this.rows - 1, Math.floor(maxY / this.cellSize)));
    for (let cy = y0; cy <= y1; cy++) {
      const rowOff = cy * this.cols;
      for (let cx = x0; cx <= x1; cx++) {
        const cellIdx = rowOff + cx;
        let bucket = this.cells[cellIdx];
        if (!bucket) {
          bucket = [];
          this.cells[cellIdx] = bucket;
        }
        bucket.push(idx);
      }
    }
  }

  insertAll(walls: T[]): void { for (const w of walls) this.insert(w); }

  /** 查询点附近 radius 范围内格子中可能出现的墙（整数戳去重，零字符串/Set 分配）。 */
  query(x: number, y: number, radius: number): T[] {
    const x0 = Math.max(0, Math.floor((x - radius) / this.cellSize));
    const x1 = Math.min(this.cols - 1, Math.floor((x + radius) / this.cellSize));
    const y0 = Math.max(0, Math.floor((y - radius) / this.cellSize));
    const y1 = Math.min(this.rows - 1, Math.floor((y + radius) / this.cellSize));
    const out: T[] = [];
    if (x0 > x1 || y0 > y1) return out;

    let s = ++this.stamp;
    if (s >= 0xfffffffe) {
      this.seenStamp.fill(0);
      this.stamp = 1;
      s = 1;
    }

    const cells = this.cells;
    const seen = this.seenStamp;
    const items = this.items;
    const cols = this.cols;

    for (let cy = y0; cy <= y1; cy++) {
      const rowOff = cy * cols;
      for (let cx = x0; cx <= x1; cx++) {
        const bucket = cells[rowOff + cx];
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const idx = bucket[i];
          if (seen[idx] === s) continue;
          seen[idx] = s;
          out.push(items[idx]);
        }
      }
    }
    return out;
  }
}
