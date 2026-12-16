/**
 * 命中反馈与撞墙火花专项测试：
 *  - 子弹射程配置 1400（飞行时间 < 超时）
 *  - 子弹撞墙且不再反弹 → 广播 bullet_wall_impact；反弹中撞墙不广播
 *  - 子弹命中坦克 → 广播 hit（含 killerId/victimId/fatal）
 *  - 高射炮范围命中 → 每个受害者广播一次 hit，且同时广播爆炸特效
 * 直接驱动编译后的 GameRoom，运行：node tests/impact.test.js
 */
'use strict';
const assert = require('node:assert/strict');
const { GameRoom } = require('../dist/game/GameRoom');
const { config } = require('../dist/config/GameConfig');
const { createBullet } = require('../dist/models/Bullet');
const { createArtilleryShell } = require('../dist/models/ArtilleryShell');

let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? '  OK  ' : ' FAIL ') + m); c ? pass++ : fail++; };

function joinRoom(room, nick, pos) {
  const sent = [];
  const ws = { readyState: 1, send(payload) { sent.push(require('./_decode').decodeSent(payload)); } };
  const sid = 'S_' + nick;
  room.addConnection(ws, sid);
  const player = GameRoom.newPlayer(pos || { x: 2000, y: 2000 }, nick, sid);
  room.bindPlayerWithStats(sid, player, { totalKills: 0, totalDeaths: 0 });
  return { player, sent, sid };
}
function events(sent, type) {
  return sent.filter(m => m.type === type).map(m => m.data);
}
/** 取一面内墙的中点与法线，构造朝墙飞行的子弹起点。 */
function wallHitSetup(room, shooter, id, maxBounces) {
  const w = config.walls.find(x => x.id.startsWith('M'));
  assert.ok(w, '地图应含内墙');
  const mx = (w.startX + w.endX) / 2, my = (w.startY + w.endY) / 2;
  const dx = w.endX - w.startX, dy = w.endY - w.startY;
  const L = Math.hypot(dx, dy) || 1;
  const n = { x: -dy / L, y: dx / L };
  const pos = { x: mx - n.x * 28, y: my - n.y * 28 };
  const b = createBullet({
    id, ownerId: shooter.player.id, pos,
    vel: { x: n.x * 600, y: n.y * 600 }, bornAt: Date.now(), maxBounces,
  });
  room.bullets.set(id, b);
  return { b, n };
}

(async () => {
  console.log('=== 命中反馈 / 撞墙火花专项测试 ===');
  const room = new GameRoom({ recordKill() {}, updateLastLogin() {} });
  const shooter = joinRoom(room, 'Shooter', { x: 3375, y: 3375 });
  const victim = joinRoom(room, 'Victim', { x: 625, y: 625 });
  const now = Date.now();

  // 1) 射程配置
  ok(config.bullet.maxDistance === 1400, '子弹射程提升到 1400（原 900）');
  ok(config.bullet.maxDistance / config.bullet.speed < 5,
    '射程/速度 = 2.33s，小于子弹 5s 超时上限');

  // 2) 撞墙且不再反弹 → 广播火花
  shooter.sent.length = 0;
  const w1 = wallHitSetup(room, shooter, 'WB0', 0);
  for (let i = 0; i < 4; i++) room.updateBullets(1 / 30, now);
  const wallEvts = events(shooter.sent, 'bullet_wall_impact');
  ok(wallEvts.length === 1, '撞墙销毁广播 1 次火花事件（实际 ' + wallEvts.length + '）');
  ok(wallEvts[0] && wallEvts[0].ownerId === shooter.player.id, '火花事件带 ownerId');
  ok(typeof wallEvts[0].x === 'number' && typeof wallEvts[0].y === 'number',
    '火花事件带撞击坐标');
  ok(!room.bullets.has('WB0'), '撞击后子弹被销毁');

  // 3) 有反弹次数时撞墙继续飞，不广播火花；次数用尽后再撞才广播
  shooter.sent.length = 0;
  const w2 = wallHitSetup(room, shooter, 'WB1', 1);
  room.updateBullets(1 / 30, now);
  ok(w2.b.bounceCount === 1 && events(shooter.sent, 'bullet_wall_impact').length === 0,
    '反弹中的子弹撞墙不播火花（bounceCount=' + w2.b.bounceCount + '）');
  w2.b.vel = { x: w2.n.x * 600, y: w2.n.y * 600 }; // 人为再撞一次
  room.updateBullets(1 / 30, now);
  ok(events(shooter.sent, 'bullet_wall_impact').length === 1,
    '反弹次数用尽后撞墙才播火花');
  ok(!room.bullets.has('WB1'), '第二次撞墙后子弹销毁');

  // 4) 子弹命中敌人 → hit 事件（非致命）
  victim.player.pos = { x: 625, y: 625 };
  victim.player.health = 3;
  victim.player.alive = true;
  shooter.sent.length = 0;
  room.bullets.set('BH0', createBullet({
    id: 'BH0', ownerId: shooter.player.id, pos: { x: 625, y: 600 },
    vel: { x: 0, y: 600 }, bornAt: now, maxBounces: 0,
  }));
  for (let i = 0; i < 4; i++) room.updateBullets(1 / 30, now);
  const hits = events(shooter.sent, 'hit');
  ok(hits.length === 1, '命中敌人广播 1 次 hit（实际 ' + hits.length + '）');
  ok(hits[0] && hits[0].killerId === shooter.player.id &&
    hits[0].victimId === victim.player.id, 'hit 事件带命中者与被命中者');
  ok(hits[0] && hits[0].fatal === false && hits[0].selfHit === false,
    '非致命命中标记正确');

  // 5) 致命命中 → fatal=true
  victim.player.health = 1;
  victim.player.alive = true;
  shooter.sent.length = 0;
  room.bullets.set('BH1', createBullet({
    id: 'BH1', ownerId: shooter.player.id, pos: { x: 625, y: 600 },
    vel: { x: 0, y: 600 }, bornAt: now, maxBounces: 0,
  }));
  for (let i = 0; i < 4; i++) room.updateBullets(1 / 30, now);
  const fatalHits = events(shooter.sent, 'hit');
  ok(fatalHits.length === 1 && fatalHits[0].fatal === true, '致命命中标记 fatal=true');

  // 6) 高射炮爆炸 → 每个受害者一次 hit + 一次爆炸特效事件
  victim.player.health = 3;
  victim.player.alive = true;
  shooter.sent.length = 0;
  room.shells.set('SH0', createArtilleryShell({
    id: 'SH0', ownerId: shooter.player.id,
    from: { x: 2000, y: 2000 }, to: { x: 625, y: 625 },
    bornAt: now, landAt: now,
  }));
  room.updateShells(now + 1);
  ok(events(shooter.sent, 'artillery_exploded').length === 1, '爆炸特效事件仍正常广播');
  const artHits = events(shooter.sent, 'hit');
  ok(artHits.length === 1 && artHits[0].killerId === shooter.player.id &&
    artHits[0].victimId === victim.player.id, '高射炮范围命中广播 hit');
  ok(artHits[0] && artHits[0].x === 625 && artHits[0].y === 625,
    '高射炮 hit 坐标取被命中者位置');

  room.stop();
  console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
