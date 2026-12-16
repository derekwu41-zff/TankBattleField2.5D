import type { FastifyInstance } from 'fastify';
import type { DatabaseService } from '../database/Database';

/** HTTP 排行榜接口（浏览器排行榜页面可直接 GET）。依据 §11.2 / §4.5 */
export function registerLeaderboardRoutes(app: FastifyInstance, db: DatabaseService): void {
  // V13：历史总榜拆分为「击杀榜」与「存活榜」，相互独立，各取前 20。
  app.get('/api/leaderboard', async (request) => {
    const q = request.query as { limit?: string; playerId?: string };
    // 前端请求 limit 仅作上限参考；两榜固定前 20，保证相互独立且展示一致
    const top = Math.min(Math.max(parseInt(q.limit ?? '20', 10) || 20, 1), 20);
    const killRows = db.permanentLeaderboard(top);
    const survivalRows = db.survivalLeaderboard(top);
    const players = killRows.map((r, i) => ({
      rank: i + 1,
      playerId: r.id,
      nickname: r.nickname,
      totalKills: r.total_kills,
      totalDeaths: r.total_deaths,
    }));
    const survival = survivalRows.map((r, i) => ({
      rank: i + 1,
      playerId: r.id,
      nickname: r.nickname,
      survivalMs: r.longest_survival_ms,
    }));
    const selfRank = q.playerId ? db.rankOf(q.playerId) : null;
    const selfSurvivalRank = q.playerId ? db.survivalRankOf(q.playerId) : null;
    return { players, survival, selfRank, selfSurvivalRank };
  });
}
