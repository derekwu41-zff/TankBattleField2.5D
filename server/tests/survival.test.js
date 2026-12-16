/**
 * V13 存活时间与双榜专项测试：
 *  - 旧库增量迁移：自动补 longest_survival_ms 列
 *  - recordSurvival 仅保留历史单次最长值（不累加、不被更短覆盖）
 *  - 击杀榜与存活榜相互独立排序
 *  - rankOf / survivalRankOf 返回名次 + 自身数值
 *  - 快照下发 survivalMs / maxHealth；死亡结算存活、增益清零
 * 运行：node tests/survival.test.js
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { DatabaseService } = require('../dist/database/Database');
const { GameRoom } = require('../dist/game/GameRoom');
const { config } = require('../dist/config/GameConfig');

let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? '  OK  ' : ' FAIL ') + m); c ? pass++ : fail++; };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tank-survival-'));
const dbPath = path.join(tmp, 'test.db');

// 1) 模拟旧库：建一个没有 longest_survival_ms 列的 players 表
const Database = require('better-sqlite3');
const legacy = new Database(dbPath);
legacy.exec(`
  CREATE TABLE players (
    id TEXT PRIMARY KEY, nickname TEXT NOT NULL, auth_token_hash TEXT NOT NULL,
    total_kills INTEGER NOT NULL DEFAULT 0, total_deaths INTEGER NOT NULL DEFAULT 0,
    created_at INTEGER NOT NULL, last_login_at INTEGER NOT NULL
  );
`);
legacy.prepare(`INSERT INTO players (id,nickname,auth_token_hash,total_kills,total_deaths,created_at,last_login_at)
  VALUES (?,?,?,?,?,?,?)`).run('P_OLD', '旧玩家', 'x', 5, 2, 1000, 1000);
legacy.close();

// 2) 打开即触发增量迁移
const db = new DatabaseService(dbPath);
const cols = db.db ? null : null; // 不直接访问私有 db，用查询验证列存在
const rowOld = db.getPlayer('P_OLD');
ok(rowOld && typeof rowOld.longest_survival_ms === 'number' && rowOld.longest_survival_ms === 0,
  '旧库迁移：原有玩家补 longest_survival_ms=0');

// 3) 造三个玩家
function mkPlayer(id, nickname, kills, created) {
  db.createPlayer({
    id, nickname, auth_token_hash: 'x', total_kills: kills, total_deaths: 0,
    longest_survival_ms: 0, created_at: created, last_login_at: created,
  });
}
mkPlayer('P_A', '甲', 10, 2000);
mkPlayer('P_B', '乙', 3, 3000);
mkPlayer('P_C', '丙', 7, 4000);

// 4) recordSurvival 取历史最长
db.recordSurvival('P_A', 30000);
db.recordSurvival('P_A', 90000);
db.recordSurvival('P_A', 45000); // 更短，不应覆盖
ok(db.getPlayer('P_A').longest_survival_ms === 90000,
  '存活时长取历史最长（90000ms，更短不覆盖）');
db.recordSurvival('P_B', 150000);
db.recordSurvival('P_C', 60000);

// 5) 双榜独立排序
const killBoard = db.permanentLeaderboard(20);
const survBoard = db.survivalLeaderboard(20);
ok(killBoard.map(r => r.id).join(',') === 'P_A,P_C,P_OLD,P_B', '击杀榜按 total_kills 排序');
ok(survBoard.map(r => r.id).join(',') === 'P_B,P_A,P_C,P_OLD',
  '存活榜按 longest_survival_ms 排序（与击杀榜不同）');
ok(killBoard.map(r => r.id).join(',') !== survBoard.map(r => r.id).join(','),
  '两榜顺序相互独立');
ok(db.permanentLeaderboard(2).length === 2, '击杀榜支持 limit 前 N');
ok(db.survivalLeaderboard(2).length === 2, '存活榜支持 limit 前 N');

// 6) rank 查询带数值
const kr = db.rankOf('P_C');
ok(kr && kr.rank === 2 && kr.totalKills === 7 && kr.totalDeaths === 0,
  'rankOf 返回名次与自身击杀/死亡数');
const sr = db.survivalRankOf('P_A');
ok(sr && sr.rank === 2 && sr.survivalMs === 90000,
  'survivalRankOf 返回存活名次与自身最长存活');
ok(db.rankOf('NOPE') === null && db.survivalRankOf('NOPE') === null,
  '不存在的玩家 rank 返回 null');

// 7) 快照字段 + 死亡结算存活
const fakeDb = {
  recordKill() {}, updateLastLogin() {},
  recorded: null,
  recordSurvival(id, ms) { this.recorded = { id, ms }; },
};
const room = new GameRoom(fakeDb);
const ws = { readyState: 1, send() {} };
room.addConnection(ws, 'S1');
const p = GameRoom.newPlayer({ x: 2000, y: 2000 }, '快照玩家', 'S1');
room.bindPlayerWithStats('S1', p, { totalKills: 0, totalDeaths: 0 });
p.spawnedAt = Date.now() - 12000; // 已存活 12 秒
const snap = room.snapshot();
const self = snap.players.find(x => x.playerId === p.id);
ok(self && typeof self.survivalMs === 'number' && self.survivalMs >= 12000,
  '快照下发 survivalMs（>=12000）');
ok(self && self.maxHealth === config.tank.maxHealth, '快照下发 maxHealth');
room.applyDamage(p, 'enemy', Date.now(), 999);
ok(fakeDb.recorded && fakeDb.recorded.id === p.id && fakeDb.recorded.ms >= 12000,
  '死亡时结算本次存活时长并写入 DB');
room.stop();

db.close();
fs.rmSync(tmp, { recursive: true, force: true });
console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
