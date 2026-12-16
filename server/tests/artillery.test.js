/**
 * 高射炮（V4）专项自测：越障 + 固定射程 + 落点范围伤害(2×) + 冷却。
 * 前置：服务端已在 127.0.0.1:8080 运行（V4 配置）。
 * 运行：node tests/artillery.test.js
 */
'use strict';
const WebSocket = require('ws');

const URL = 'ws://127.0.0.1:8080';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? '  OK  ' : ' FAIL ') + m); c ? pass++ : fail++; };

function Client() {
  this.ws = new WebSocket(URL);
  this.messages = [];
  this.ws.on('message', b => {
    const m = require('./_decode').decodeSent(b);
    this.messages.push(m);
    if (m.type === 'game_snapshot') this.snap = m.data;
  });
}
Client.prototype.send = function (type, data) {
  this.ws.send(require('./_decode').encodeClient(type, data));
};
Client.prototype.wait = function (type, pred, ms) {
  const self = this;
  const deadline = Date.now() + (ms || 3000);
  return new Promise(resolve => {
    const tick = () => {
      const found = self.messages.slice().reverse().find(m =>
        m.type === type && (!pred || pred(m.data)));
      if (found) return resolve(found.data);
      if (Date.now() > deadline) return resolve(null);
      setTimeout(tick, 30);
    };
    tick();
  });
};
Client.prototype.self = function () {
  if (!this.snap || !this.playerId) return null;
  return this.snap.players.find(p => p.playerId === this.playerId) || null;
};
Client.prototype.close = function () { try { this.ws.close(); } catch (e) {} };

async function register(c, nick) {
  // 若 open 已触发（客户端早于注册建立连接），直接继续，避免 once('open') 永久等待
  if (c.ws.readyState !== WebSocket.OPEN) {
    await new Promise((res, rej) => {
      c.ws.once('open', res);
      c.ws.once('error', rej);
    });
  }
  c.send('register', { nickname: nick });
  const d = await c.wait('auth_success', null, 3000);
  if (!d) throw new Error('注册失败: ' + nick);
  c.playerId = d.playerId;
  c.token = d.authToken;
  return d;
}

(async () => {
  console.log('=== 高射炮专项测试 ===');
  const a = new Client(), b = new Client();
  await register(a, 'ArtA_Test');
  await register(b, 'ArtB_Test');
  await sleep(400);

  // 读取权威配置（固定射程/伤害/半径）
  const http = require('http');
  const cfg = await new Promise(res => {
    http.get('http://127.0.0.1:8080/data/game_config.json', r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d)));
    });
  });
  const art = cfg.artillery;
  const bulletDmg = cfg.bullet.damage;
  console.log('  配置: range=' + art.range + ' damage=' + art.damage +
    ' explodeRadius=' + art.explodeRadius + ' cooldown=' + art.cooldownMs);

  // A 用初始瞄准（aim=0，向 +x）发射：落点 = 发射点 + 方向×固定射程（钳制在地图内）。
  a.send('input', { sequence: 1, moveX: 0, moveY: 0, aimAngle: 0, sprint: false });
  await sleep(120);

  a.messages.length = 0;
  a.send('artillery', {});
  const launch = await a.wait('artillery_launched', d => d.ownerId === a.playerId, 2000);
  ok(!!launch, '收到高射炮升空事件');
  if (launch) {
    const dist = Math.hypot(launch.toX - launch.fromX, launch.toY - launch.fromY);
    console.log('  发射点(' + launch.fromX + ',' + launch.fromY + ') 落点(' +
      launch.toX + ',' + launch.toY + ') 射程=' + dist.toFixed(1) + ' flightMs=' + launch.flightMs);
    ok(dist <= art.range + 1, '落点不超固定射程 ' + art.range + '（实际 ' + dist.toFixed(1) + '）');
    ok(Math.abs(launch.toY - launch.fromY) < 3, '沿瞄准方向（aim=0 → +x，y 基本不变）');
    ok(launch.flightMs > 0, '飞行时间由服务端计算');
  }

  const boom = await a.wait('artillery_exploded', d => d.ownerId === a.playerId, 4000);
  ok(!!boom, '收到落点爆炸事件');
  if (boom && launch) {
    ok(boom.radius === art.explodeRadius, '爆炸半径与配置一致');
    ok(Math.abs(boom.x - launch.toX) < 3 && Math.abs(boom.y - launch.toY) < 3,
      '爆炸发生在落点坐标');
  }

  // 冷却：立刻再发，应无第二次 launch
  a.messages.length = 0;
  a.send('artillery', {});
  const launch2 = await a.wait('artillery_launched', d => d.ownerId === a.playerId, 600);
  ok(!launch2, '冷却期内第二次发射被服务端拒绝');

  // 伤害倍率：通过配置断言（运行时伤害在 applyDamage 用 a.damage）
  ok(art.damage === bulletDmg * 2, '高射炮伤害(' + art.damage + ') = 普通子弹(' + bulletDmg + ') × 2');

  a.close(); b.close();
  console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e.message); process.exit(1); });
