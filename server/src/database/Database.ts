import Database from 'better-sqlite3';
import * as path from 'node:path';
import * as fs from 'node:fs';

/**
 * SQLite 数据访问层。WAL 模式 + 外键 + busy_timeout，事务化写入。
 * 依据 tank.txt V1.1 §4.2 / §4.7：
 *  - 数据库文件位于持久化目录 data/
 *  - 备份必须用 sqlite3 backup API，禁止运行中只复制主库文件而忽略 WAL
 */

export interface PlayerRow {
  id: string;
  nickname: string;
  auth_token_hash: string;
  total_kills: number;
  total_deaths: number;
  longest_survival_ms: number;  // V13 单次最长存活时长（ms），存活榜按此排序
  created_at: number;
  last_login_at: number;
}

export class DatabaseService {
  private db: Database.Database;

  constructor(dbPath: string) {
    fs.mkdirSync(path.dirname(dbPath), { recursive: true });
    this.db = new Database(dbPath);
    this.db.pragma('journal_mode = WAL');
    this.db.pragma('foreign_keys = ON');
    this.db.pragma('busy_timeout = 5000');
    this.db.pragma('synchronous = NORMAL');
    this.migrate();
  }

  private migrate(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS players (
        id               TEXT PRIMARY KEY,
        nickname         TEXT NOT NULL,
        auth_token_hash  TEXT NOT NULL,
        total_kills      INTEGER NOT NULL DEFAULT 0,
        total_deaths     INTEGER NOT NULL DEFAULT 0,
        created_at       INTEGER NOT NULL,
        last_login_at    INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_players_total_kills ON players(total_kills DESC, created_at ASC);
    `);
    // V13 增量迁移：旧库补 longest_survival_ms 列与索引（幂等）
    const cols = this.db.prepare('PRAGMA table_info(players)').all() as { name: string }[];
    if (!cols.some(c => c.name === 'longest_survival_ms')) {
      this.db.exec(`
        ALTER TABLE players ADD COLUMN longest_survival_ms INTEGER NOT NULL DEFAULT 0;
        CREATE INDEX IF NOT EXISTS idx_players_survival ON players(longest_survival_ms DESC, created_at ASC);
      `);
    }
  }

  getPlayer(id: string): PlayerRow | undefined {
    return this.db.prepare('SELECT * FROM players WHERE id = ?').get(id) as PlayerRow | undefined;
  }

  createPlayer(row: PlayerRow): void {
    this.db.prepare(`
      INSERT INTO players (id, nickname, auth_token_hash, total_kills, total_deaths, longest_survival_ms, created_at, last_login_at)
      VALUES (@id, @nickname, @auth_token_hash, @total_kills, @total_deaths, @longest_survival_ms, @created_at, @last_login_at)
    `).run(row);
  }

  updateLastLogin(id: string, at: number): void {
    this.db.prepare('UPDATE players SET last_login_at = ? WHERE id = ?').run(at, id);
  }

  updateNickname(id: string, nickname: string): void {
    this.db.prepare('UPDATE players SET nickname = ? WHERE id = ?').run(nickname, id);
  }

  /** 击杀结算：在一个事务内同时给击杀者 +1 kill、被击杀者 +1 death，保证一致性。 */
  recordKill(killerId: string, victimId: string, at: number): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('UPDATE players SET total_kills = total_kills + 1, last_login_at = ? WHERE id = ?')
        .run(at, killerId);
      this.db.prepare('UPDATE players SET total_deaths = total_deaths + 1, last_login_at = ? WHERE id = ?')
        .run(at, victimId);
    });
    tx();
  }

  /** V13 存活结算：仅当本次时长超过历史最长时更新（存活榜取单次最长）。 */
  recordSurvival(playerId: string, survivalMs: number): void {
    this.db.prepare(`
      UPDATE players
      SET longest_survival_ms = MAX(longest_survival_ms, ?), last_login_at = ?
      WHERE id = ?
    `).run(Math.max(0, Math.floor(survivalMs)), Date.now(), playerId);
  }

  /** 永久排行榜：total_kills 降序，相同按 created_at 升序（先达到者优先，稳定排序）。 */
  permanentLeaderboard(limit: number): PlayerRow[] {
    return this.db.prepare(`
      SELECT * FROM players ORDER BY total_kills DESC, created_at ASC LIMIT ?
    `).all(limit) as PlayerRow[];
  }

  /** V13 存活排行榜：longest_survival_ms 降序，与击杀榜相互独立。 */
  survivalLeaderboard(limit: number): PlayerRow[] {
    return this.db.prepare(`
      SELECT * FROM players ORDER BY longest_survival_ms DESC, created_at ASC LIMIT ?
    `).all(limit) as PlayerRow[];
  }

  /** V13 查询指定玩家的存活榜排名与自己的最长存活（不在前 N 也能查自己）。 */
  survivalRankOf(playerId: string): { rank: number; survivalMs: number } | null {
    const me = this.getPlayer(playerId);
    if (!me) return null;
    const row = this.db.prepare(`
      SELECT COUNT(*) + 1 AS rank FROM players
      WHERE longest_survival_ms > (SELECT longest_survival_ms FROM players WHERE id = ?)
         OR (longest_survival_ms = (SELECT longest_survival_ms FROM players WHERE id = ?)
             AND created_at < (SELECT created_at FROM players WHERE id = ?))
    `).get(playerId, playerId, playerId) as { rank: number };
    return { rank: row.rank, survivalMs: me.longest_survival_ms };
  }

  /** 查询指定玩家击杀榜排名与自己的战绩（不在前 N 名时也能查自己）。 */
  rankOf(playerId: string): { rank: number; totalKills: number; totalDeaths: number } | null {
    const me = this.getPlayer(playerId);
    if (!me) return null;
    const row = this.db.prepare(`
      SELECT COUNT(*) + 1 AS rank FROM players
      WHERE total_kills > (SELECT total_kills FROM players WHERE id = ?)
         OR (total_kills = (SELECT total_kills FROM players WHERE id = ?) AND created_at < (SELECT created_at FROM players WHERE id = ?))
    `).get(playerId, playerId, playerId) as { rank: number };
    return { rank: row.rank, totalKills: me.total_kills, totalDeaths: me.total_deaths };
  }

  /** 安全备份：使用 SQLite 官方 backup API，把 WAL 中的事务一并写入目标文件。 */
  async backup(destPath: string): Promise<void> {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    // better-sqlite3 的 backup 目标参数是「文件路径」，由库内部打开目标库并原子复制。
    await this.db.backup(destPath);
  }

  close(): void { this.db.close(); }
}
