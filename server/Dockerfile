# Tank Battle 服务端镜像
# 构建上下文 = tankBattleField/ 项目根目录（见根目录 docker-compose.yml）
FROM node:22-bookworm-slim AS build

WORKDIR /build/server
# 先复制依赖清单，利用 Docker 层缓存
COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev=false

# 复制源码并编译 TypeScript
COPY server/tsconfig.json ./
COPY server/src ./src
RUN npm run build

# ---------- 运行阶段 ----------
FROM node:22-bookworm-slim AS runtime
WORKDIR /app/server

# better-sqlite3 是原生模块，运行阶段需要同样的 Node ABI。
# npm ci 会在此阶段重新构建原生模块，确保 ABI 与镜像 Node 一致（规避跨 ABI 崩溃）。
COPY server/package.json server/package-lock.json ./
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ ca-certificates \
 && npm ci --omit=dev \
 && apt-get purge -y python3 make g++ \
 && apt-get autoremove -y \
 && rm -rf /var/lib/apt/lists/*

# 从构建阶段拿编译产物；权威配置随服务端
COPY --from=build /build/server/dist ./dist
COPY server/data/*.json ./data/

# 网页客户端：由 Nginx 直接托管，镜像内也放一份便于纯 Node 模式
COPY web /app/web

ENV NODE_ENV=production \
    PORT=8080 \
    HOST=0.0.0.0 \
    DB_PATH=/app/server/data/tank_battle.db \
    WEB_DIR=/app/web

EXPOSE 8080
CMD ["node", "dist/app.js"]
