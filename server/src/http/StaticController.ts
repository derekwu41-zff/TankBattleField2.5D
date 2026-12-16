import type { FastifyInstance, FastifyReply } from 'fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';

/**
 * 静态资源托管：把网页客户端目录挂在根路径，与 HTTP API / WebSocket 同源同端口。
 * 目的：本地一条命令起步，公网 Nginx 只需反代单一端口（静态 + WSS 升级一并解决）。
 * 零新增依赖（不用 @fastify/static），避免原生模块 ABI 风险。
 */

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
};

export function registerStaticRoutes(app: FastifyInstance, webDir: string): void {
  const root = path.resolve(webDir);
  const indexFile = path.join(root, 'index.html');

  const sendFile = (reply: FastifyReply, file: string): FastifyReply => {
    const ext = path.extname(file).toLowerCase();
    reply.header('Content-Type', MIME[ext] ?? 'application/octet-stream');
    // 开发期统一 no-cache：改代码后浏览器刷新即生效，避免旧 JS 造成"改了没变化"
    reply.header('Cache-Control', 'no-cache');
    // 用 Buffer 同步发送：文件都很小，避免 async handler 中 stream 生命周期冲突
    // （createReadStream 在此场景会触发 "stream closed prematurely"）
    return reply.send(fs.readFileSync(file));
  };

  // 通配符路由：静态文件存在则发送，否则回退到 index.html（SPA 友好）
  app.get('/*', (request, reply) => {
    const raw = (request.params as { '*'?: string })['*'] ?? '';
    let rel: string;
    try {
      rel = decodeURIComponent(raw);
    } catch {
      reply.code(400).send('bad request');
      return;
    }
    // 归一化 + 路径穿越防护：解析后必须仍在 root 之内
    const target = path.resolve(root, '.' + path.sep + rel);
    const inside = target === root || target.startsWith(root + path.sep);
    if (!inside) {
      reply.code(403).send('forbidden');
      return;
    }
    try {
      if (fs.existsSync(target) && fs.statSync(target).isFile()) {
        return sendFile(reply, target);
      }
    } catch {
      /* 落到下面的回退 */
    }
    // 有扩展名的资源找不到就 404（避免把 /js/xxx.js 误当 SPA 路由）
    if (path.extname(target)) {
      return reply.code(404).send('not found');
    }
    if (fs.existsSync(indexFile)) {
      return sendFile(reply, indexFile);
    }
    return reply.code(404).type('text/plain').send('网页客户端未找到：请确认 WEB_DIR 指向 web 目录');
  });
}
