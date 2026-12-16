'use strict';
// 跨端一致性：用 vm 加载浏览器 codec.js（绑定 window + TextDecoder/Encoder），
// 验证它能正确解码服务端 BinaryProtocol 编码的帧，且编码的 input 服务端能解。
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const assert = require('assert');
const BP = require('../dist/network/BinaryProtocol');
const P = require('../dist/network/Protocol');

let pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + ' -> ' + e.message); }
}
function near(a, b, eps) { assert.ok(Math.abs(a - b) <= eps, `expected ${b} got ${a}`); }

// 加载客户端 codec.js
const win = {};
const ctx = { window: win, TextDecoder, TextEncoder, Uint8Array, DataView, ArrayBuffer, Math, JSON, console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '../../web/js/codec.js'), 'utf8'), ctx);
const Codec = win.TankCodec;

const NOW = 1_800_000_000_000;
const snap = {
  serverTick: 777,
  players: [{
    playerId: 'P_x', nickname: '跨端测试', x: 1234.56, y: 789.12,
    aimAngle: -0.5, health: 8, maxHealth: 10, kills: 2, deaths: 1, alive: true, survivalMs: 12345,
    sprint: true, velX: -50.5, velY: 20.25, bonusBounces: 1, maxBounces: 3,
    phaseUntil: NOW + 10000, phased: true, shield: 1,
    spreadUntil: 0, spreading: false, rapidUntil: NOW + 20000, rapid: true,
    burstUntil: 0, bursting: false,
  }],
  bullets: [{ bulletId: 'B1', ownerId: 'P_x', x: 100, y: 200, angle: 0.3, velocityX: 10, velocityY: -20, bounceCount: 2 }],
  shells: [{ shellId: 'S1', ownerId: 'P_x', fromX: 1, fromY: 2, toX: 3, toY: 4, bornAt: NOW - 100, landAt: NOW + 500 }],
  pickups: [{ pickupId: 'K1', type: 'health', x: 500, y: 600 }, { pickupId: 'K2', type: 'burst', x: 0, y: 0 }],
};

console.log('\n=== 客户端解码服务端快照 ===');
const serverFrame = BP.encodeFrame(P.MsgType.GAME_SNAPSHOT, snap, NOW);
// 转成浏览器收到的 ArrayBuffer
const ab = serverFrame.buffer.slice(serverFrame.byteOffset, serverFrame.byteOffset + serverFrame.byteLength);
const env = Codec.decodeFrame(ab);

ok('解码出正确 type', () => assert.strictEqual(env.type, 'game_snapshot'));
ok('serverTick', () => assert.strictEqual(env.data.serverTick, 777));
ok('玩家标量+中文昵称', () => {
  const p = env.data.players[0], o = snap.players[0];
  ['playerId','nickname','health','maxHealth','kills','deaths','alive','survivalMs','sprint',
   'bonusBounces','maxBounces','phased','shield','spreading','rapid','bursting']
    .forEach(k => assert.strictEqual(p[k], o[k], k));
  ['x','y','aimAngle','velX','velY'].forEach(k => near(p[k], o[k], 0.01));
});
ok('玩家到期时间', () => {
  const p = env.data.players[0], o = snap.players[0];
  near(p.phaseUntil, o.phaseUntil, 3);
  near(p.rapidUntil, o.rapidUntil, 3);
  assert.strictEqual(p.spreadUntil, 0);
  assert.strictEqual(p.burstUntil, 0);
});
ok('子弹', () => {
  const b = env.data.bullets[0], o = snap.bullets[0];
  assert.strictEqual(b.bulletId, 'B1'); assert.strictEqual(b.bounceCount, 2);
  ['x','y','angle','velocityX','velocityY'].forEach(k => near(b[k], o[k], 0.01));
});
ok('炮弹', () => {
  const s = env.data.shells[0], o = snap.shells[0];
  assert.strictEqual(s.shellId, 'S1');
  ['fromX','fromY','toX','toY'].forEach(k => near(s[k], o[k], 0.01));
  near(s.bornAt, o.bornAt, 3); near(s.landAt, o.landAt, 3);
});
ok('道具类型 ID 还原', () => {
  assert.strictEqual(env.data.pickups[0].type, 'health');
  assert.strictEqual(env.data.pickups[1].type, 'burst');
});

console.log('\n=== 客户端编码 input -> 服务端解码 ===');
const iab = Codec.encodeInput(512, -1, 1, -1.57, true);
const ibuf = Buffer.from(iab);
const ienv = BP.decodeFrame(ibuf);
ok('input type', () => assert.strictEqual(ienv.type, P.MsgType.INPUT));
ok('input 字段', () => {
  assert.strictEqual(ienv.data.sequence, 512);
  assert.strictEqual(ienv.data.moveX, -1);
  assert.strictEqual(ienv.data.moveY, 1);
  assert.strictEqual(ienv.data.sprint, true);
  near(ienv.data.aimAngle, -1.57, 0.01);
});

console.log('\n=== 客户端解码低频事件 ===');
['pickup_collected', 'leaderboard', 'artillery_exploded'].forEach(type => {
  ok(type, () => {
    const data = type === 'leaderboard' ? { players: [{ rank: 1, nickname: '榜首' }] } : { x: 10, y: 20, type: 'heal' };
    const tid = BP.encodeFrame(type, data);
    const tab = tid.buffer.slice(tid.byteOffset, tid.byteOffset + tid.byteLength);
    const e = Codec.decodeFrame(tab);
    assert.strictEqual(e.type, type);
    assert.deepStrictEqual(e.data, data);
  });
});

console.log(`\n结果: ${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
