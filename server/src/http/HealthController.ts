import type { FastifyInstance } from 'fastify';
import { configFingerprint } from '../config/GameConfig';
import type { GameRoom } from '../game/GameRoom';

export function registerHealthRoutes(app: FastifyInstance, room: GameRoom): void {
  app.get('/health', async () => ({
    status: 'ok',
    uptimeSec: Math.floor(process.uptime()),
    online: room.playerCount,
    configFingerprint: configFingerprint(),
  }));
}
