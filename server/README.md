# Tank Battle Field — 服务端

Node.js + TypeScript + ws + SQLite(WAL)。依据 `../file/tank.txt` V1.1 实现。
**当前进度：Phase 3 + Phase 4 的服务端骨架已落地并可编译运行**；Phase 5 部署脚本（Docker/Nginx）待后续。

## 快速开始

**Windows 最简单：双击 `start.bat`**（自动用 WorkBuddy 内置 Node 22，避开系统里其它 Node 的 ABI 冲突）。

命令行方式：
```bash
cd server
npm install
npm run build
npm start
```

> **重要（原生模块 ABI）**：`better-sqlite3` 是原生模块，绑定编译时的 Node ABI，不能跨 Node 版本使用。
> 若报 `NODE_MODULE_VERSION xxx` 不匹配或 `Could not locate the bindings file`，
> 双击 `rebuild-native.bat`（用**要运行服务的那个 Node** 重编译），或命令行执行
> `npm rebuild better-sqlite3`，然后再启动。切勿在 A 版本装依赖、用 B 版本启动。

- HTTP `GET http://127.0.0.1:8080/health` — 健康检查（含配置指纹）
- HTTP `GET http://127.0.0.1:8080/api/leaderboard?limit=100&playerId=xxx` — 永久排行榜
- WS `ws://127.0.0.1:8080` — 游戏连接

环境变量：`PORT`(8080)、`HOST`(0.0.0.0)、`DB_PATH`(data/tank_battle.db)。

## 测试

```bash
# 终端1：npm start
# 终端2：
node tests/geometry.test.js   # 几何/反弹单测（17 项）
node tests/smoke.js           # WS 协议链路冒烟（注册/认证/输入/射击/快照/PING/排行榜）
```

## 目录职责

| 路径 | 职责 |
|---|---|
| `src/app.ts` | 入口：Fastify + WS 同端口、优雅关闭 |
| `src/config/GameConfig.ts` | 读 `data/*.json`，配置指纹校验 |
| `src/network/Protocol.ts` | 消息类型与 `{type,data}` 编解码 |
| `src/network/MessageHandler.ts` | 消息路由、匿名注册/认证、单会话约束 |
| `src/network/WebSocketServer.ts` | 连接生命周期 |
| `src/game/GameRoom.ts` | 单房间权威状态、固定 tick、移动/弹道/结算 |
| `src/game/Geometry.ts` | 圆-线段碰撞、反射、扫掠（与客户端 GDScript 对应） |
| `src/game/SpatialGrid.ts` | 空间网格，避免每帧全量碰撞 |
| `src/game/SpawnManager.ts` | 安全出生点选择 |
| `src/game/AuthService.ts` | token 生成/sha256 存储/恒定时间校验 |
| `src/database/Database.ts` | SQLite WAL、事务化击杀结算、安全备份 |
| `src/http/*` | 健康检查、排行榜 HTTP 接口 |

## 配置同源（重要）

`data/map_config.json` 与 `data/game_config.json` 由 `../file/gen_config.js` 生成，
与客户端 `../game/data/` 下同名文件字节一致。修改配置必须改生成器后重新生成两端，禁止手改副本。

## 数据库持久化与备份

Docker 部署时 `data/` 必须挂持久化卷。备份禁止在 WAL 运行时只复制主库文件：

```js
await db.backup('/backup/tank_battle_YYYYMMDD.db'); // SQLite backup API，含 WAL 事务
```

恢复：停服 → 用备份文件覆盖 `data/tank_battle.db` → 重启（WAL 文件需一并清理或保留同批）。
