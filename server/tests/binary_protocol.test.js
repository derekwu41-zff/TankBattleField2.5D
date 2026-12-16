'use strict';
// V20 二进制协议 round-trip 测试：验证编码再解码后与原始对象语义一致。
// 直接测编译后的 dist（与线上运行完全一致）。
const assert = require('assert');
const BP = require('../dist/network/BinaryProtocol');
const P = require('../dist/network/Protocol');

let pass = 0, fail = 0;
function ok(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + ' -> ' + e.message); }
}
function near(a, b, eps, label) {
  assert.ok(Math.abs(a - b) <= eps, (label || '') + ` expected ${b} got ${a} (eps ${eps})`);
}

console.log('\n=== 快照 round-trip ===');
const NOW = 1_800_000_000_000;
const snap = {
  serverTick: 12345,
  players: [{
    playerId: 'P_abc123_xyz', nickname: '玩家甲',
    x: 1234.56, y: 789.01, aimAngle: -0.785,
    health: 7, maxHealth: 10, kills: 3, deaths: 2, alive: true, survivalMs: 45000,
    sprint: true, velX: -123.45, velY: 67.89,
    bonusBounces: 2, maxBounces: 4,
    phaseUntil: NOW + 32100, phased: true, shield: 2,
    spreadUntil: NOW + 45400, spreading: false,
    rapidUntil: NOW + 56700, rapid: true,
    burstUntil: NOW + 67800, bursting: false,
  }, {
    playerId: 'P_def456_uvw', nickname: '坦克乙',
    x: 0, y: 4000, aimAngle: 3.141,
    health: 0, maxHealth: 6, kills: 0, deaths: 9, alive: false, survivalMs: 0,
    sprint: false, velX: 0, velY: 0,
    bonusBounces: 0, maxBounces: 2,
    phaseUntil: 0, phased: false, shield: 0,
    spreadUntil: 0, spreading: false,
    rapidUntil: 0, rapid: false,
    burstUntil: 0, bursting: false,
  }],
  bullets: [{
    bulletId: 'B_1', ownerId: 'P_abc123_xyz',
    x: 2000.25, y: 3000.75, angle: 1.234,
    velocityX: -450.5, velocityY: 320.1, bounceCount: 2,
  }],
  shells: [{
    shellId: 'S_1', ownerId: 'P_def456_uvw',
    fromX: 100, fromY: 200, toX: 3000, toY: 3100,
    bornAt: NOW - 200, landAt: NOW + 400,
  }],
  pickups: [
    { pickupId: 'PK_1', type: 'burst', x: 1500, y: 2500 },
    { pickupId: 'PK_2', type: 'bounce', x: 0, y: 0 },
    { pickupId: 'PK_3', type: 'rapid', x: 3999.99, y: 3999.99 },
  ],
};

const frame = BP.encodeFrame(P.MsgType.GAME_SNAPSHOT, snap, NOW);
const env = BP.decodeFrame(frame, NOW);
const dec = env.data;

ok('typeId 帧头正确 = GAME_SNAPSHOT', () => {
  assert.strictEqual(frame.readUInt8(0), BP.TypeId.GAME_SNAPSHOT);
  assert.strictEqual(env.type, P.MsgType.GAME_SNAPSHOT);
});
ok('serverTick 一致', () => assert.strictEqual(dec.serverTick, snap.serverTick));
ok('players 数量一致', () => assert.strictEqual(dec.players.length, snap.players.length));

snap.players.forEach((p, i) => {
  ok(`player[${i}] 标量字段`, () => {
    const d = dec.players[i];
    ['playerId','nickname','health','maxHealth','kills','deaths','alive','survivalMs',
     'sprint','bonusBounces','maxBounces','phased','shield','spreading','rapid','bursting']
      .forEach(k => assert.deepStrictEqual(d[k], p[k], `field ${k}`));
    near(d.x, p.x, 0.01, 'x'); near(d.y, p.y, 0.01, 'y');
    near(d.aimAngle, p.aimAngle, 0.01, 'aimAngle');
    near(d.velX, p.velX, 0.01, 'velX'); near(d.velY, p.velY, 0.01, 'velY');
  });
  ok(`player[${i}] 到期时间(绝对,±2ms)`, () => {
    const d = dec.players[i];
    near(d.phaseUntil, p.phaseUntil, 2, 'phaseUntil');
    near(d.spreadUntil, p.spreadUntil, 2, 'spreadUntil');
    near(d.rapidUntil, p.rapidUntil, 2, 'rapidUntil');
    near(d.burstUntil, p.burstUntil, 2, 'burstUntil');
  });
});

ok('bullets round-trip', () => {
  assert.strictEqual(dec.bullets.length, 1);
  const b = dec.bullets[0], o = snap.bullets[0];
  ['bulletId','ownerId','bounceCount'].forEach(k => assert.strictEqual(b[k], o[k], k));
  ['x','y','angle','velocityX','velocityY'].forEach(k => near(b[k], o[k], 0.01, k));
});
ok('shells round-trip', () => {
  assert.strictEqual(dec.shells.length, 1);
  const s = dec.shells[0], o = snap.shells[0];
  ['shellId','ownerId'].forEach(k => assert.strictEqual(s[k], o[k], k));
  ['fromX','fromY','toX','toY'].forEach(k => near(s[k], o[k], 0.01, k));
  near(s.bornAt, o.bornAt, 3, 'bornAt'); near(s.landAt, o.landAt, 3, 'landAt');
});
ok('pickups round-trip (type 用 ID)', () => {
  assert.strictEqual(dec.pickups.length, snap.pickups.length);
  snap.pickups.forEach((o, i) => {
    const pk = dec.pickups[i];
    assert.strictEqual(pk.pickupId, o.pickupId);
    assert.strictEqual(pk.type, o.type);
    near(pk.x, o.x, 0.01); near(pk.y, o.y, 0.01);
  });
});
ok('中文昵称 UTF-8 无损', () => assert.strictEqual(dec.players[0].nickname, '玩家甲'));

console.log('\n=== 报文体积对比 ===');
const jsonSize = Buffer.byteLength(JSON.stringify({ type: 'game_snapshot', data: snap }), 'utf8');
console.log(`  JSON: ${jsonSize} B   二进制: ${frame.length} B   压缩: ${(100 - frame.length / jsonSize * 100).toFixed(1)}%`);
ok('二进制快照明显小于 JSON', () => assert.ok(frame.length < jsonSize * 0.8, `${frame.length} vs ${jsonSize}`));

console.log('\n=== 输入上行 round-trip ===');
const input = { sequence: 999, moveX: -1, moveY: 1, aimAngle: -1.57, sprint: true };
const iframe = BP.encodeFrame(P.MsgType.INPUT, input);
const ienv = BP.decodeFrame(iframe);
ok('typeId = INPUT', () => assert.strictEqual(ienv.type, P.MsgType.INPUT));
ok('input 字段一致', () => {
  ['sequence','moveX','moveY','sprint'].forEach(k => assert.strictEqual(ienv.data[k], input[k], k));
  near(ienv.data.aimAngle, input.aimAngle, 0.01, 'aimAngle');
});
ok('输入帧 <= 16B', () => assert.ok(iframe.length <= 16, `${iframe.length}`));

console.log('\n=== 低频事件 JSON payload round-trip ===');
const events = [
  [P.MsgType.PICKUP_COLLECTED, { playerId: 'P_1', type: 'shield', x: 10, y: 20 },
    ['playerId','type','x','y']],
  [P.MsgType.LEADERBOARD, { players: [{ rank: 1, nickname: '第一名', totalKills: 9, totalDeaths: 1 }] }, ['players']],
  [P.MsgType.AUTH_SUCCESS, { playerId: 'P_1', authToken: 'tok', nickname: '甲', totalKills: 0, totalDeaths: 0 },
    ['playerId','authToken','nickname']],
];
events.forEach(([type, data, keys]) => {
  ok(`${type} 事件`, () => {
    const f = BP.encodeFrame(type, data);
    const e = BP.decodeFrame(f);
    assert.strictEqual(e.type, type);
    keys.forEach(k => assert.deepStrictEqual(e.data[k], data[k], k));
  });
});

console.log('\n=== 异常帧处理 ===');
ok('空帧返回 null', () => assert.strictEqual(BP.decodeFrame(Buffer.alloc(0)), null));
ok('未知 typeId 返回 null', () => assert.strictEqual(BP.decodeFrame(Buffer.from([200, 1, 2])), null));

console.log(`\n结果: ${pass} 通过 / ${fail} 失败\n`);
process.exit(fail ? 1 : 0);
