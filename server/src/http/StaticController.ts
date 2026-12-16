import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as zlib from 'node:zlib';

/**
 * 静态资源托管：把网页客户端目录挂在根路径，与 HTTP API / WebSocket 同源同端口。
 * 性能优化（1 核 2G / 2.5D）：
 *  - 内存缓存 + mtimeMs 校验：避免多人刷新时反复同步读盘；改代码刷新依然即时生效。
 *  - 预压缩 gzip（three.min.js ~670KB -> ~160KB，节省 ~75% 下行带宽且零重复压缩 CPU）。
 *  - ETag / 304 Not Modified：二次刷新 0 字节回包；vendor 库开启 7 天不可变强缓存。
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

const COMPRESSIBLE = new Set(['.html', '.js', '.mjs', '.css', '.json', '.svg', '.txt']);

interface CachedAsset {
  mtimeMs: number;
  etag: string;
  raw: Buffer;
  gz: Buffer | null;
}

export function registerStaticRoutes(app: FastifyInstance, webDir: string): void {
  const root = path.resolve(webDir);
  const indexFile = path.join(root, 'index.html');
  const cache = new Map<string, CachedAsset>();

  const loadAsset = (file: string, ext: string): CachedAsset => {
    const stat = fs.statSync(file);
    const hit = cache.get(file);
    if (hit && hit.mtimeMs === stat.mtimeMs) return hit;
    const raw = fs.readFileSync(file);
    const gz = COMPRESSIBLE.has(ext) && raw.length >= 1024 ? zlib.gzipSync(raw, { level: 6 }) : null;
    const entry: CachedAsset = {
      mtimeMs: stat.mtimeMs,
      etag: `"${Math.floor(stat.mtimeMs).toString(36)}-${raw.length.toString(36)}"`,
      raw,
      gz,
    };
    cache.set(file, entry);
    return entry;
  };

  const sendFile = (request: FastifyRequest, reply: FastifyReply, file: string): FastifyReply => {
    const ext = path.extname(file).toLowerCase();
    const asset = loadAsset(file, ext);
    const isVendor = file.includes(`${path.sep}vendor${path.sep}`);
    reply.header('Content-Type', MIME[ext] ?? 'application/octet-stream');
    reply.header('ETag', asset.etag);
    reply.header('Cache-Control', isVendor ? 'public, max-age=604800, immutable' : 'no-cache');
    reply.header('Vary', 'Accept-Encoding');

    if (request.headers['if-none-match'] === asset.etag) {
      return reply.code(304).send();
    }
    const ae = String(request.headers['accept-encoding'] ?? '');
    if (asset.gz && ae.includes('gzip')) {
      reply.header('Content-Encoding', 'gzip');
      return reply.send(asset.gz);
    }
    return reply.send(asset.raw);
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
        return sendFile(request, reply, target);
      }
    } catch {
      /* 落到下面的回退 */
    }
    // 有扩展名的资源找不到就 404（避免把 /js/xxx.js 误当 SPA 路由）
    if (path.extname(target)) {
      return reply.code(404).send('not found');
    }
    if (fs.existsSync(indexFile)) {
      return sendFile(request, reply, indexFile);
    }
    return reply.code(404).type('text/plain').send('网页客户端未找到：请确认 WEB_DIR 指向 web 目录');
  });
}
