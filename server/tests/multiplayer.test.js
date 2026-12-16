/**
 * 多客户端联机链路测试（模拟多个浏览器）：
 * 1) 两个客户端各自 register 拿到不同身份 -> AUTH_SUCCESS
 * 2) 各自发 INPUT + SHOOT
 * 3) 收 GAME_SNAPSHOT，验证两个玩家同时在场、坐标与瞄准同步、子弹生成
 * 4) 验证 LEADERBOARD 实时榜包含两人
 * 5) 断线后 PLAYER_LEFT 广播、在线人数回落
 * 运行前置：服务端已在 127.0.0.1:8080 运行
 */
'use strict';
const WebSocket = require('ws');

const URL = process.env.WS_URL || 'ws://127.0.0.1:8080';
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function Client(nickname) {
  this.nickname = nickname;
  this.ws = null;
  this.messages = [];
  this.playerId = null;
  this.authToken = null;
  this.snapshots = [];
  this.ready = false;
}
Client.prototype.open = function () {
  return new Promise((resolve, reject) => {
    this.ws = new WebSocket(URL);
    this.ws.on('open', () => resolve());
    this.ws.on('error', reject);
    this.ws.on('message', buf => {
      let msg;
      try { msg = require('./_decode').decodeSent(buf); } catch (e) { return; }
      this.messages.push(msg);
      if (msg.type === 'auth_success') {
        this.playerId = msg.data.playerId;
        this.authToken = msg.data.authToken;
        this.ready = true;
      }
      if (msg.type === 'game_snapshot') this.snapshots.push(msg.data);
    });
  });
};
Client.prototype.send = function (type, data) {
  this.ws.send(require('./_decode').encodeClient(type, data));
};
Client.prototype.lastSnapshot = function () {
  return this.snapshots.length ? this.snapshots[this.snapshots.length - 1] : null;
};
Client.prototype.close = function () { if (this.ws) this.ws.close(); };

(async () => {
  const a = new Client('Alice_Test');
  const b = new Client('Bob_Test');

  await a.open();
  await b.open();
  ok(true, '两个客户端 WebSocket 连接成功');

  a.send('register', { nickname: a.nickname });
  b.send('register', { nickname: b.nickname });
  await sleep(400);

  ok(a.ready && !!a.playerId, '客户端 A 注册成功拿到 playerId: ' + (a.playerId || 'null'));
  ok(b.ready && !!b.playerId, '客户端 B 注册成功拿到 playerId: ' + (b.playerId || 'null'));
  ok(a.playerId !== b.playerId, '两个客户端身份不同（匿名 ID 唯一）');
  ok(!!a.authToken && !!b.authToken && a.authToken !== b.authToken, '两个客户端 authToken 不同且非空');

  // 各自移动 + 瞄准 + 射击
  a.send('input', { sequence: 1, moveX: 1, moveY: 0, aimAngle: 0 });
  b.send('input', { sequence: 1, moveX: -1, moveY: 0, aimAngle: Math.PI });
  a.send('shoot', {});
  b.send('shoot', {});
  await sleep(500);

  const snapA = a.lastSnapshot();
  const snapB = b.lastSnapshot();
  ok(!!snapA && !!snapB, '两个客户端都收到 GAME_SNAPSHOT');
  if (!snapA) { console.log('\n有 ' + fail + ' 项失败'); a.close(); b.close(); process.exit(1); }

  const idsInA = snapA.players.map(p => p.playerId);
  ok(idsInA.includes(a.playerId) && idsInA.includes(b.playerId),
    '快照中同时包含 A 和 B 两个玩家（同一房间，人数=' + snapA.players.length + '）');

  const pa = snapA.players.find(p => p.playerId === a.playerId);
  const pb = snapA.players.find(p => p.playerId === b.playerId);
  ok(!!pa && pa.nickname === 'Alice_Test', 'A 的玩家状态含正确昵称');
  ok(!!pb && pb.nickname === 'Bob_Test', 'B 的玩家状态含正确昵称');
  ok(pa && pa.x > 0 && pb && pb.x > 0, '两个玩家都有有效世界坐标');
  ok(Number.isFinite(pa.aimAngle) && Number.isFinite(pb.aimAngle), '瞄准角同步为有效数值');

  // 子弹同步（射出后短时间内应有子弹在场）
  const bulletsSeen = a.snapshots.some(s => s.bullets && s.bullets.length > 0);
  ok(bulletsSeen, '快照中出现子弹（射击同步到所有客户端）');

  // B 收到的快照也应含 A —— 双向同步
  const idsInB = (snapB ? snapB.players : []).map(p => p.playerId);
  ok(idsInB.includes(a.playerId), 'B 的快照中也包含 A（双向同步）');

  // 排行榜：服务端每 5s 广播一次实时榜，测试主动请求以避免长等待
  a.send('get_leaderboard', {});
  await sleep(200);
  const lbMsg = a.messages.slice().reverse().find(m => m.type === 'leaderboard');
  ok(!!lbMsg && Array.isArray(lbMsg.data.players), '收到排行榜消息（get_leaderboard 响应）');
  if (lbMsg) {
    // WS get_leaderboard 与 HTTP /api/leaderboard 均只返回前 20 名；当库中真实玩家较多时，
    // 0 击杀的测试玩家会被挤出前 20（按 total_kills DESC, created_at ASC 排序），
    // 因此改用 HTTP 接口按 playerId 精确查询自身排名，验证两名测试玩家确实已入库。
    const httpBase = URL.replace(/^ws/, 'http');
    async function rankOf(pid) {
      const res = await fetch(httpBase + '/api/leaderboard?limit=20&playerId=' + encodeURIComponent(pid));
      const json = await res.json();
      return json.selfRank && json.selfRank.rank;
    }
    const rankA = await rankOf(a.playerId);
    const rankB = await rankOf(b.playerId);
    ok(!!rankA && !!rankB, '排行榜数据库包含两名测试玩家（HTTP 按 playerId 精确查询）');
  }

  // B 断线，验证 A 侧人数回落 + PLAYER_LEFT
  const before = a.lastSnapshot().players.length;
  b.close();
  await sleep(500);
  const after = a.lastSnapshot().players.length;
  ok(after === before - 1, 'B 断线后 A 侧在线人数从 ' + before + ' 回落到 ' + after);
  const leftMsg = a.messages.find(m => m.type === 'player_left' && m.data.playerId === b.playerId);
  ok(!!leftMsg, 'A 收到 B 的 PLAYER_LEFT 广播');

  a.close();

  // 清理测试玩家
  try {
    const D = require('better-sqlite3');
    const path = require('path');
    const db = new D(path.resolve(__dirname, '../data/tank_battle.db'));
    db.pragma('busy_timeout=5000');
    const n = db.prepare("delete from players where nickname like '%_Test'").run();
    console.log('清理测试玩家数: ' + n.changes);
    db.close();
  } catch (e) {
    console.log('（清理测试玩家跳过: ' + e.message + '）');
  }

  console.log(fail === 0 ? '\n多客户端联机链路全部通过' : '\n有 ' + fail + ' 项失败');
  process.exit(fail ? 1 : 0);
})().catch(e => {
  console.error('测试异常:', e);
  process.exit(1);
});
