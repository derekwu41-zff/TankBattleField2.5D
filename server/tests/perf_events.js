/**
 * 事件风暴诊断：N 个客户端持续射击，统计单个客户端每秒收到的各类事件数量。
 */
'use strict';
const WebSocket = require('ws');
const URL = process.env.WS_URL || 'ws://127.0.0.1:8099';
const sleep = ms => new Promise(r => setTimeout(r, ms));

function Client(nick) {
  this.nick = nick; this.ws = null; this.id = null; this.counts = {}; this.bytes = 0;
}
Client.prototype.open = function () {
  return new Promise((res, rej) => {
    this.ws = new WebSocket(URL);
    this.ws.on('open', res); this.ws.on('error', rej);
    this.ws.on('message', buf => {
      const s = buf.toString(); this.bytes += s.length;
      let m; try { m = JSON.parse(s); } catch (e) { return; }
      this.counts[m.type] = (this.counts[m.type] || 0) + 1;
      if (m.type === 'auth_success') this.id = m.data.playerId;
    });
  });
};
Client.prototype.send = function (t, d) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify({ type: t, data: d || {} })); };
Client.prototype.close = function () { if (this.ws) this.ws.close(); };

async function scenario(n, dur) {
  const cs = [];
  for (let i = 0; i < n; i++) { const c = new Client('evt_' + n + '_' + i); await c.open(); cs.push(c); }
  cs.forEach(c => c.send('register', { nickname: c.nick }));
  await sleep(300);
  cs.forEach(c => { c.counts = {}; c.bytes = 0; });
  const drive = setInterval(() => {
    cs.forEach((c, i) => { c.send('input', { sequence: Date.now() % 1e5, moveX: 0, moveY: 0, aimAngle: i, sprint: false }); c.send('shoot', {}); });
  }, 550); // 每 550ms 射击（略高于 500ms 冷却）
  await sleep(dur);
  clearInterval(drive);
  const main = cs[0];
  const total = Object.values(main.counts).reduce((a, b) => a + b, 0);
  console.log(`players=${n} | 事件总数=${total} (${(total/(dur/1000)).toFixed(0)}/s) | 字节=${(main.bytes/1024).toFixed(0)}KB (${(main.bytes/1024/(dur/1000)).toFixed(1)}KB/s)`);
  console.log('  明细:', JSON.stringify(main.counts));
  cs.forEach(c => c.close());
  await sleep(300);
}
(async () => {
  console.log('=== 事件风暴诊断（每玩家持续射击）===');
  for (const n of [1, 3, 6]) await scenario(n, 3000);
  process.exit(0);
})();
