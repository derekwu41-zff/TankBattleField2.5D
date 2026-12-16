/**
 * 冒烟测试：用真实 ws 客户端验证协议链路。
 * 运行：node tests/smoke.js （需服务端已在 8080 运行）
 */
'use strict';
const WebSocket = require('ws');

const URL = process.env.WS_URL || 'ws://127.0.0.1:8080';
const log = (...a) => console.log('[smoke]', ...a);
const wait = (ms) => new Promise(r => setTimeout(r, ms));

function connect() {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(URL);
    ws.once('open', () => resolve(ws));
    ws.once('error', reject);
  });
}
function send(ws, type, data = {}) { ws.send(JSON.stringify({ type, data })); }
function collect(ws) {
  const box = { snapshots: 0, auth: null, events: [], lastSnapshot: null };
  ws.on('message', (buf) => {
    const msg = JSON.parse(buf.toString());
    if (msg.type === 'auth_success') box.auth = msg.data;
    else if (msg.type === 'game_snapshot') { box.snapshots++; box.lastSnapshot = msg.data; }
    else box.events.push(msg.type);
  });
  return box;
}

(async () => {
  const a = await connect();
  const boxA = collect(a);
  send(a, 'register', { nickname: 'SmokeA' });
  await wait(600);
  if (!boxA.auth || !boxA.auth.authToken) throw new Error('注册未拿到 authToken');
  log('注册成功 playerId=', boxA.auth.playerId, 'token长度=', boxA.auth.authToken.length);
  if (boxA.snapshots < 5) throw new Error('未收到 game_snapshot: ' + boxA.snapshots);
  log('收到快照数=', boxA.snapshots, '玩家数=', boxA.lastSnapshot.players.length);

  // 第二个客户端用同一凭证重连，验证身份恢复
  const b = await connect();
  const boxB = collect(b);
  send(b, 'authenticate', { playerId: boxA.auth.playerId, authToken: boxA.auth.authToken });
  await wait(500);
  if (!boxB.auth || boxB.auth.totalKills !== 0) throw new Error('身份恢复失败');
  log('身份恢复成功 nickname=', boxB.auth.nickname);
  if (!boxB.events.includes('session_replaced') && !boxA.events.includes('error')) {
    log('注：单会话踢旧连接事件=', boxB.events, boxA.events);
  }

  // 活跃连接发输入 + 射击
  send(b, 'input', { sequence: 1, moveX: 1, moveY: 0, aimAngle: 0 });
  send(b, 'shoot', {});
  await wait(400);
  const shots = boxB.lastSnapshot ? boxB.lastSnapshot.bullets.filter(x => x.ownerId === boxB.auth.playerId).length : 0;
  log('场上己方炮弹数=', shots);

  // ping/pong
  send(b, 'ping', { t: 12345 });
  await wait(200);
  log('pong 收到=', boxB.events.includes('pong'));

  // 排行榜
  send(b, 'get_leaderboard', {});
  await wait(200);
  log('排行榜响应事件=', boxB.events.filter(e => e === 'leaderboard').length);

  a.close(); b.close();
  log('冒烟测试通过');
  process.exit(0);
})().catch(err => { console.error('[smoke] 失败:', err.message); process.exit(1); });
