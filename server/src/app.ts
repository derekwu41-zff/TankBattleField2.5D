import Fastify from 'fastify';
import * as path from 'node:path';
import { config } from './config/GameConfig';
import { DatabaseService } from './database/Database';
import { AuthService } from './game/AuthService';
import { GameRoom } from './game/GameRoom';
import { MessageHandler } from './network/MessageHandler';
import { WebSocketGateway } from './network/WebSocketServer';
import { registerHealthRoutes } from './http/HealthController';
import { registerLeaderboardRoutes } from './http/LeaderboardController';
import { registerStaticRoutes } from './http/StaticController';

const PORT = Number(process.env.PORT ?? 8080);
const HOST = process.env.HOST ?? '0.0.0.0';
const DB_PATH = process.env.DB_PATH ?? path.resolve(process.cwd(), 'data/tank_battle.db');
// 网页客户端目录：默认 ../web（相对 server），可用 WEB_DIR 覆盖
const WEB_DIR = process.env.WEB_DIR ?? path.resolve(process.cwd(), '../web');

async function main(): Promise<void> {
  const db = new DatabaseService(DB_PATH);
  const auth = new AuthService(db);
  const room = new GameRoom(db);
  const handler = new MessageHandler(room, auth, db);

  const app = Fastify({ logger: { level: process.env.LOG_LEVEL ?? 'warn' } });
  registerHealthRoutes(app, room);
  registerLeaderboardRoutes(app, db);
  registerStaticRoutes(app, WEB_DIR);
  await app.ready();

  // Fastify 底层 server 复用于 WebSocket 升级
  const gateway = new WebSocketGateway(app.server as import('node:http').Server, room, handler);
  room.start();

  await app.listen({ port: PORT, host: HOST });
  console.log(`[TankBattle] HTTP+WS 监听 ${HOST}:${PORT} | tickRate=${config.server.tickRate}Hz | snapshotHz=${config.server.snapshotBroadcastHz ?? config.server.tickRate}Hz | maxPlayers=${config.server.maxPlayers}`);

  let shuttingDown = false;
  const shutdown = async (): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    // 兜底：无论关闭流程是否卡住，3 秒后强制退出，避免 SIGTERM 挂起导致 restart 死锁
    const hardExit = setTimeout(() => process.exit(0), 3000);
    hardExit.unref();
    room.stop();
    gateway.close();
    try { await app.close(); } catch { /* 关闭异常不阻断退出 */ }
    try { db.close(); } catch { /* 同上 */ }
    clearTimeout(hardExit);
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error('[TankBattle] 启动失败:', err);
  process.exit(1);
});
