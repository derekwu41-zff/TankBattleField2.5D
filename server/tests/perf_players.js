/**
 * 压力诊断：模拟 1/3/6 个客户端持续移动+射击，测量服务端实际 tick 频率与快照体积。
 * 用于判断"多玩家卡顿"是服务端算不过来（tick 变慢）还是客户端渲染问题。
 */
'use strict';
const WebSocket = require('ws');
const URL = process.env.WS_URL || 'ws://127.0.0.1:8099';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function Client(nick) {
  this.nick = nick; this.ws = null; this.id = null;
  this.snapCount = 0; this.lastSnapMs = 0; this.gaps = []; this.snapBytes = 0;
}
Client.prototype.open = function () {
  return new Promise((res, rej) => {
    this.ws = new WebSocket(URL);
    this.ws.on('open', res);
    this.ws.on('error', rej);
    this.ws.on('message', buf => {
      const s = buf.toString();
      let msg; try { msg = JSON.parse(s); } catch (e) { return; }
      if (msg.type === 'auth_success') this.id = msg.data.playerId;
      if (msg.type === 'game_snapshot') {
        const now = Date.now();
        if (this.lastSnapMs) this.gaps.push(now - this.lastSnapMs);
        this.lastSnapMs = now;
        this.snapCount++;
        if (!this.snapBytes) this.snapBytes = s.length;
      }
    });
  });
};
Client.prototype.send = function (t, d) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: t, data: d || {} })); };
Client.prototype.close = function () { if (this.ws) this.ws.close(); };

function stats(arr) {
  if (!arr.length) return { avg: 0, max: 0, p95: 0 };
  const s = arr.slice().sort((a, b) => a - b);
  const avg = arr.reduce((x, y) => x + y, 0) / arr.length;
  return { avg: +avg.toFixed(1), max: s[s.length - 1], p95: s[Math.floor(s.length * 0.95)] };
}

async function runScenario(nPlayers, durationMs) {
  const clients = [];
  for (let i = 0; i < nPlayers; i++) {
    const c = new Client('perf_' + nPlayers + '_' + i);
    await c.open(); clients.push(c);
  }
  clients.forEach(c => c.send('register', { nickname: c.nick }));
  await sleep(300);

  const drive = setInterval(() => {
    clients.forEach((c, i) => {
      c.send('input', { sequence: Date.now() % 100000, moveX: (i % 2 ? 1 : -1), moveY: (i % 3 ? 1 : -1), aimAngle: i, sprint: false });
      c.send('shoot', {});
    });
  }, 100);

  await sleep(durationMs);
  clearInterval(drive);

  // 用主客户端的快照间隔衡量 tick 稳定性
  const main = clients[0];
  const g = stats(main.gaps);
  console.log(`players=${nPlayers} | snapCount=${main.snapCount} | 快照间隔 avg=${g.avg}ms p95=${g.p95}ms max=${g.max}ms | 快照大小=${main.snapBytes}B`);
  clients.forEach(c => c.close());
  await sleep(300);
}

(async () => {
  console.log('=== 服务端 tick 压力测试（间隔应≈33ms，越大越卡）===');
  for (const n of [1, 3, 6]) await runScenario(n, 3000);
  process.exit(0);
})();
