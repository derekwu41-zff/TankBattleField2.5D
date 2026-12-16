import { WebSocketServer as WSS, type WebSocket } from 'ws';
import type { MessageHandler } from './MessageHandler';
import type { GameRoom } from '../game/GameRoom';

/** WebSocket 接入层：连接生命周期交给 MessageHandler，房间连接表交给 GameRoom。 */
export class WebSocketGateway {
  private wss: WSS;
  private counter = 0;
  private heartbeatTimer: NodeJS.Timeout;

  constructor(server: import('node:http').Server, room: GameRoom, handler: MessageHandler) {
    // V23 性能优化（1 核 2GB）：
    //  - perMessageDeflate: false 禁用逐帧 zlib 压缩，避免 1 核 CPU 被压缩打满；
    //  - maxPayload: 16KB 防止恶意超大报文消耗内存；
    //  - 30s 心跳保活，自动清理掉线僵尸连接释放槽位与广播开销。
    this.wss = new WSS({ server, perMessageDeflate: false, maxPayload: 16 * 1024 });
    this.wss.on('connection', (ws: WebSocket) => {
      // 关闭 TCP Nagle 算法，消除 20Hz 高频小包 40~200ms 粘包延迟
      const rawSock = (ws as unknown as { _socket?: { setNoDelay?: (noDelay?: boolean) => void } })._socket;
      if (rawSock && typeof rawSock.setNoDelay === 'function') {
        try { rawSock.setNoDelay(true); } catch { /* 忽略 */ }
      }
      const socketId = `S${++this.counter}_${Date.now().toString(36)}`;
      (ws as WebSocket & { isAlive?: boolean }).isAlive = true;
      ws.on('pong', () => { (ws as WebSocket & { isAlive?: boolean }).isAlive = true; });
      room.addConnection(ws, socketId);
      ws.on('message', (buf: Buffer) => {
        // V20：直接传二进制 Buffer，由 MessageHandler 统一解码文本/二进制帧
        handler.handle(socketId, buf);
      });
      ws.on('close', () => handler.onDisconnect(socketId));
      ws.on('error', () => handler.onDisconnect(socketId));
    });

    this.heartbeatTimer = setInterval(() => {
      for (const ws of this.wss.clients) {
        const sock = ws as WebSocket & { isAlive?: boolean };
        if (sock.isAlive === false) {
          try { ws.terminate(); } catch { /* 忽略 */ }
          continue;
        }
        sock.isAlive = false;
        try { ws.ping(); } catch { /* 忽略 */ }
      }
    }, 30000);
    this.heartbeatTimer.unref();
  }

  /**
   * 关闭网关：先强制终止所有客户端连接，再关闭 wss。
   * 原因：Fastify 的 app.close() 会等待底层 HTTP server 的所有连接结束，
   * 若仍有 WebSocket 存活则互相等待导致 SIGTERM 卡死（systemctl restart 挂起）。
   * 主动 terminate 可让连接在 app.close() 之前断开，保证进程可优雅退出。
   */
  close(): void {
    clearInterval(this.heartbeatTimer);
    for (const ws of this.wss.clients) {
      try { ws.terminate(); } catch { /* 已关闭的忽略 */ }
    }
    this.wss.close();
  }
}
