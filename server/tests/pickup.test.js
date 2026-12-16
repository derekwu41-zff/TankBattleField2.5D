/**
 * 道具专项测试：
 *  - 生成上限 min(在线人数, 10)；两种类型随机生成
 *  - 反弹 +1 永久有效（不再 60s 到期），死亡清零，上限 5，子弹发射时锁定
 *  - 穿墙术 60s，重复拾取时长叠加，死亡清零，穿墙时确实可越过墙体
 *  - 恢复：立即回满血，满血拾取无额外收益，事件携带前后血量
 *  - V11 霰弹：60s 可叠加、死亡清零；射击一次发 3 发（中心 ±20°，V14 由 30° 收窄），每发继承反弹次数
 *  - V11 高射炮急速：CD 降到 1s，60s 可叠加、死亡清零，到期恢复默认冷却；V14 验证服务端实际发射冷却为 1s
 *  - V13 生命强化：上限 +1（封顶 10）、当前血同步 +1、死亡重置
 *  - V14 连射：沿瞄准方向按间隔连续发 3 发（首轮立即、其余由 tick 驱动）；与霰弹叠加时 3 方向各 3 发共 9 发；
 *    每发继承反弹、60s 叠加、死亡清零且未发完队列作废
 *  - 八种道具均会随机生成
 * 直接驱动编译后的 GameRoom（无网络抖动），运行：node tests/pickup.test.js
 */
'use strict';
const assert = require('node:assert/strict');
const { GameRoom } = require('../dist/game/GameRoom');
const { config } = require('../dist/config/GameConfig');
const { createPickup } = require('../dist/models/Pickup');

let pass = 0, fail = 0;
const ok = (c, m) => { console.log((c ? '  OK  ' : ' FAIL ') + m); c ? pass++ : fail++; };

function fakeDb() {
  return {
    recordKill() {}, updateLastLogin() {}, recordSurvival() {},
  };
}

function joinRoom(room, nickname, pos) {
  const sent = [];
  const ws = { readyState: 1, send(payload) { sent.push(require('./_decode').decodeSent(payload)); } };
  const socketId = 'S_' + nickname;
  room.addConnection(ws, socketId);
  const player = GameRoom.newPlayer(pos || { x: 2000, y: 2000 }, nickname, socketId);
  room.bindPlayerWithStats(socketId, player, { totalKills: 0, totalDeaths: 0 });
  return { player, sent, socketId };
}

function snapshotOf(sent) {
  const list = sent.filter(m => m.type === 'game_snapshot');
  return list[list.length - 1].data;
}

let pickSeq = 0;
function placeOnPickup(player, room, now, type) {
  // 测试特权：在玩家脚下放一个道具并立即触发拾取，避开移动与位置随机性
  const id = 'TEST_PICK_' + (++pickSeq);
  room.pickups.set(id, createPickup({
    id, type: type || 'bounce', pos: { x: player.pos.x, y: player.pos.y }, bornAt: now,
  }));
  room.collectPickups(now);
}

/** 沿一面内墙的法线方向推进 40 帧，返回终点相对墙的有向距离（正=已穿到另一侧）。 */
function crossWall(phased) {
  const room = new GameRoom(fakeDb());
  const a = joinRoom(room, phased ? 'PhaseRun' : 'NormalRun');
  const p = a.player;
  const w = config.walls.find(x => x.id.startsWith('M'));
  assert.ok(w, '地图应含内墙');
  const mx = (w.startX + w.endX) / 2, my = (w.startY + w.endY) / 2;
  const dx = w.endX - w.startX, dy = w.endY - w.startY;
  const L = Math.hypot(dx, dy) || 1;
  const nx = -dy / L, ny = dx / L; // 墙法线
  p.pos = { x: mx - nx * 80, y: my - ny * 80 };
  p.vel = { x: 0, y: 0 };
  p.lastInput = { moveX: nx, moveY: ny, sprint: false };
  if (phased) p.phaseUntil = Date.now() + 60000;
  const now = Date.now();
  for (let i = 0; i < 40; i++) room.movePlayer(p, 1 / 30, now);
  room.stop();
  return (p.pos.x - mx) * nx + (p.pos.y - my) * ny;
}

(async () => {
  console.log('=== 道具专项测试（反弹永久 / 穿墙叠加）===');
  const room = new GameRoom(fakeDb());
  const a = joinRoom(room, 'PickA');
  const b = joinRoom(room, 'PickB');

  // 1) 生成数量（V12）：clamp(max(在线人数2, 下限5), 上限10)，逐步刷新应保底 5 个
  for (let i = 0; i < 10; i++) {
    room.updatePickups(Date.now() + i * (config.pickup.spawnIntervalMs + 10));
  }
  ok(room.pickups.size > 0, '刷新出道具');
  ok(room.pickups.size >= config.pickup.minActive,
    '在线 2 人时道具数保底 ' + config.pickup.minActive + '（实际 ' + room.pickups.size + '）');
  ok(room.pickups.size <= config.pickup.maxActive, '道具数不超过生成上限 10');

  // 1b) 单人在线也保底 5 个；超过 10 人时封顶 10 个
  const soloRoom = new GameRoom(fakeDb());
  joinRoom(soloRoom, 'Solo');
  for (let i = 0; i < 10; i++) {
    soloRoom.updatePickups(Date.now() + i * (config.pickup.spawnIntervalMs + 10));
  }
  ok(soloRoom.pickups.size >= config.pickup.minActive,
    '单人在线时道具数仍保底 ' + config.pickup.minActive + '（实际 ' + soloRoom.pickups.size + '）');
  ok(soloRoom.pickups.size <= config.pickup.maxActive, '单人时道具数也不超过上限 10');
  soloRoom.stop();

  // 2) 快照包含道具与新增玩家字段
  // V20 快照广播降到 20Hz（每 N tick 一次），多 tick 几次确保至少广播一帧
  for (let t = 0; t < 4 && !a.sent.some(m => m.type === 'game_snapshot'); t++) room.tick(Date.now());
  const snap = snapshotOf(a.sent);
  ok(Array.isArray(snap.pickups), '快照含 pickups 数组');
  ok(snap.pickups.length === room.pickups.size, '快照道具数与服务端一致');
  const ps = snap.players.find(p => p.playerId === a.player.id);
  ok(ps && typeof ps.maxBounces === 'number', '快照玩家含 maxBounces');
  ok(ps && typeof ps.phaseUntil === 'number' && typeof ps.phased === 'boolean',
    '快照玩家含 phaseUntil / phased');
  ok(config.bullet.maxBounces === 0, '默认反弹次数为 0');

  // 3) 反弹永久：拾取后 +1，长时间后依然有效（无到期时间字段）
  const t0 = Date.now();
  placeOnPickup(a.player, room, t0, 'bounce');
  ok(a.player.bonusBounces === 1, '拾取反弹道具后 bonusBounces=1');
  ok(a.player.bounceUntil === undefined, '反弹不再使用到期时间字段');
  ok(room.effectiveMaxBounces(a.player, t0 + 24 * 3600 * 1000) === 1,
    '反弹增益 24h 后仍有效（永久）');

  // 4) 反复拾取继续 +1，封顶 3（V10 由 5 下调，不再有"重置计时"概念）
  for (let i = 0; i < 8; i++) placeOnPickup(a.player, room, t0 + 5000 + i, 'bounce');
  ok(a.player.bonusBounces === 3, '反弹增益封顶 3（实际 ' + a.player.bonusBounces + '）');
  ok(room.effectiveMaxBounces(a.player, t0 + 99 * 3600 * 1000) === 3,
    '永久反弹封顶 3 且长期有效');

  // 5) 子弹发射锁定反弹次数；随后死亡清空增益，但已发射子弹不变
  a.player.lastShootTime = 0;
  a.player.aimAngle = 0;
  room.handleShoot(a.player, t0);
  const bullet = [...room.bullets.values()].find(x => x.ownerId === a.player.id);
  ok(!!bullet && bullet.maxBounces === 3, '子弹锁定发射时反弹次数 3');
  room.applyDamage(a.player, 'someone', t0 + 100, 999);
  ok(!a.player.alive, '致命伤害后玩家死亡');
  ok(a.player.bonusBounces === 0, '死亡后反弹增益清零');
  ok(room.effectiveMaxBounces(a.player, t0 + 100) === 0, '死亡后有效反弹次数回到 0');
  ok(bullet && bullet.maxBounces === 3, '已发射子弹的反弹次数不被死亡追溯修改');
  a.player.alive = true;                 // 后续测试复用
  a.player.pos = { x: 100, y: 100 };     // 移开，避免抢走 b 脚下的道具

  // 6) 穿墙术：单次 60s；重复拾取时长叠加而非重置
  const pw = Date.now();
  placeOnPickup(b.player, room, pw, 'phase');
  ok(b.player.phaseUntil === pw + config.pickup.phaseDurationMs, '穿墙首次拾取 = 当前 + 60s');
  const firstUntil = b.player.phaseUntil;
  placeOnPickup(b.player, room, pw + 5000, 'phase');
  ok(b.player.phaseUntil === firstUntil + config.pickup.phaseDurationMs,
    '第二次拾取在剩余时间上叠加 60s（累计 120s）');
  placeOnPickup(b.player, room, pw + 10000, 'phase');
  ok(b.player.phaseUntil === pw + 3 * config.pickup.phaseDurationMs,
    '第三次拾取累计 180s');

  // 7) 拾取事件带关键信息
  const evtRoom = new GameRoom(fakeDb());
  const c = joinRoom(evtRoom, 'PickC');
  c.sent.length = 0;
  placeOnPickup(c.player, evtRoom, Date.now(), 'phase');
  const evt = c.sent.find(m => m.type === 'pickup_collected' && m.data && !m.data.spawned);
  ok(!!evt, '广播 pickup_collected 事件');
  ok(evt && evt.data.playerId === c.player.id && evt.data.type === 'phase',
    '事件含拾取者 ID 与道具类型');
  ok(evt && typeof evt.data.phaseUntil === 'number', '事件含穿墙到期时间');
  evtRoom.stop();

  // 8) 穿墙增益死亡清零
  room.applyDamage(b.player, a.player.id, pw + 20000, 999);
  ok(b.player.phaseUntil === 0, '死亡后穿墙增益清零');

  // 9) 实际移动：普通状态被墙挡住，穿墙状态可越过同一面墙
  const normalSide = crossWall(false);
  const phaseSide = crossWall(true);
  ok(normalSide < 0, '普通坦克被墙挡住（有向距离 ' + normalSide.toFixed(1) + '）');
  ok(phaseSide > 0, '穿墙坦克越过墙体（有向距离 ' + phaseSide.toFixed(1) + '）');

  // 10) 三种道具都会随机生成
  const typeRoom = new GameRoom(fakeDb());
  joinRoom(typeRoom, 'TypeA');
  const seen = new Set();
  for (let i = 0; i < 120; i++) {
    typeRoom.pickups.clear();
    typeRoom.updatePickups(Date.now() + i * (config.pickup.spawnIntervalMs + 10));
    for (const pk of typeRoom.pickups.values()) seen.add(pk.type);
  }
  ok(seen.has('bounce') && seen.has('phase') && seen.has('heal') && seen.has('shield') &&
     seen.has('spread') && seen.has('rapid') && seen.has('health') && seen.has('burst'),
    '八种道具均会生成（实际 ' + [...seen].join(',') + '）');
  typeRoom.stop();

  // 11) 恢复道具：受伤后拾取立即回满血
  const healRoom = new GameRoom(fakeDb());
  const h = joinRoom(healRoom, 'HealA');
  h.player.health = 1;
  placeOnPickup(h.player, healRoom, Date.now(), 'heal');
  ok(h.player.health === config.tank.maxHealth,
    '恢复道具将 1 血回满到 ' + config.tank.maxHealth);
  const healEvt = h.sent.find(m => m.type === 'pickup_collected' && m.data && !m.data.spawned);
  ok(healEvt && healEvt.data.type === 'heal', '恢复拾取事件类型=heal');
  ok(healEvt && healEvt.data.healedFrom === 1 && healEvt.data.healedTo === config.tank.maxHealth,
    '恢复事件含回血前后值(1→' + config.tank.maxHealth + ')');

  // 12) 满血时拾取恢复：不溢出，仍消耗道具
  h.player.health = config.tank.maxHealth;
  placeOnPickup(h.player, healRoom, Date.now() + 10, 'heal');
  ok(h.player.health === config.tank.maxHealth, '满血拾取恢复不溢出上限');
  healRoom.stop();

  // ===== V10 护盾专项 =====
  const { createBullet } = require('../dist/models/Bullet');
  const { createArtilleryShell } = require('../dist/models/ArtilleryShell');
  const shRoom = new GameRoom(fakeDb());
  const atk = joinRoom(shRoom, 'Atk', { x: 2000, y: 1800 });
  const def = joinRoom(shRoom, 'Def', { x: 625, y: 625 });
  const shNow = Date.now();

  // 13) 护盾拾取：+1 层、封顶 3、事件携带 shieldTo
  placeOnPickup(def.player, shRoom, shNow, 'shield');
  ok(def.player.shield === 1, '首次拾取护盾 shield=1');
  for (let i = 0; i < 6; i++) placeOnPickup(def.player, shRoom, shNow + 10 + i, 'shield');
  ok(def.player.shield === config.pickup.shieldMax, '护盾封顶 ' + config.pickup.shieldMax + '（实际 ' + def.player.shield + '）');
  const shEvt = def.sent.find(m => m.type === 'pickup_collected' && m.data && !m.data.spawned && m.data.type === 'shield');
  ok(shEvt && typeof shEvt.data.shieldTo === 'number', '护盾拾取事件含 shieldTo');
  const shSnap = shRoom.snapshot(shNow);
  const defSnap = shSnap.players.find(p => p.playerId === def.player.id);
  ok(defSnap && defSnap.shield === config.pickup.shieldMax, '快照下发护盾层数');

  // 14) 护盾抵挡普通子弹：不掉血、发 shield_block、不发 hit
  def.player.shield = 1;
  def.player.health = 2;
  def.player.alive = true;
  def.player.pos = { x: 625, y: 625 };
  atk.sent.length = 0; def.sent.length = 0;
  shRoom.bullets.set('SHB', createBullet({
    id: 'SHB', ownerId: atk.player.id, pos: { x: 625, y: 600 },
    vel: { x: 0, y: 600 }, bornAt: shNow, maxBounces: 0,
  }));
  for (let i = 0; i < 4; i++) shRoom.updateBullets(1 / 30, shNow);
  const blocks1 = def.sent.filter(m => m.type === 'shield_block').map(m => m.data);
  const hits1 = def.sent.filter(m => m.type === 'hit');
  ok(blocks1.length === 1, '子弹被护盾抵挡：广播 1 次 shield_block');
  ok(blocks1[0] && blocks1[0].playerId === def.player.id && blocks1[0].shieldLeft === 0,
    'shield_block 含被抵挡者与剩余层数 0');
  ok(hits1.length === 0, '护盾抵挡时不广播普通 hit');
  ok(def.player.health === 2 && def.player.shield === 0 && def.player.alive,
    '抵挡后血量不变(2)、护盾清零、仍存活');
  ok(!shRoom.bullets.has('SHB'), '被抵挡的子弹销毁');

  // 15) 护盾抵挡高射炮范围伤害（2 点）：不掉血、发 shield_block
  def.player.shield = 1;
  def.player.health = 2;
  def.player.alive = true;
  def.sent.length = 0; atk.sent.length = 0;
  shRoom.shells.set('SHS', createArtilleryShell({
    id: 'SHS', ownerId: atk.player.id,
    from: { x: 2000, y: 2000 }, to: { x: 625, y: 625 },
    bornAt: shNow, landAt: shNow,
  }));
  shRoom.updateShells(shNow + 1);
  const blocks2 = def.sent.filter(m => m.type === 'shield_block');
  const hits2 = def.sent.filter(m => m.type === 'hit');
  ok(blocks2.length === 1, '高射炮伤害被护盾抵挡：广播 shield_block');
  ok(hits2.length === 0, '高射炮被抵挡时不广播 hit');
  ok(def.player.health === 2 && def.player.shield === 0,
    '高射炮 2 点伤害被整层抵挡，血量不变');

  // 16) 无护盾时同样伤害会掉血（对照组，证明抵扣有效）
  def.player.shield = 0;
  def.player.health = 2;
  def.player.alive = true;
  const res = shRoom.applyDamage(def.player, atk.player.id, shNow, 1);
  ok(def.player.health === 1 && res.blocked === false, '无护盾时正常掉血（对照）');

  // 17) 死亡清空护盾：先破盾（每次伤害消耗一层），再致命一击
  def.player.alive = true;
  def.player.health = 1;
  def.player.shield = 2;
  def.player.respawnAt = 0;
  shRoom.applyDamage(def.player, atk.player.id, shNow, 1); // 破盾 1 层
  shRoom.applyDamage(def.player, atk.player.id, shNow, 1); // 破盾 1 层
  ok(def.player.shield === 0 && def.player.alive, '两层护盾先被消耗，玩家仍存活');
  shRoom.applyDamage(def.player, atk.player.id, shNow, 5); // 致命
  ok(!def.player.alive && def.player.shield === 0, '死亡后护盾清零');
  shRoom.stop();

  // ===== V11 霰弹专项 =====
  const spRoom = new GameRoom(fakeDb());
  const shooter = joinRoom(spRoom, 'SpreadP', { x: 2000, y: 2000 });
  const spNow = Date.now();

  // 18) 霰弹拾取：60s 可叠加，事件/快照携带字段
  placeOnPickup(shooter.player, spRoom, spNow, 'spread');
  ok(shooter.player.spreadUntil === spNow + config.pickup.spreadDurationMs,
    '霰弹首次拾取 = 当前 + 60s');
  const spFirst = shooter.player.spreadUntil;
  placeOnPickup(shooter.player, spRoom, spNow + 5000, 'spread');
  ok(shooter.player.spreadUntil === spFirst + config.pickup.spreadDurationMs,
    '霰弹重复拾取在剩余时间上叠加 60s（累计 120s）');
  const spEvt = shooter.sent.find(m => m.type === 'pickup_collected' && m.data && !m.data.spawned && m.data.type === 'spread');
  ok(spEvt && typeof spEvt.data.spreadUntil === 'number', '霰弹拾取事件含 spreadUntil');
  const spSnap = spRoom.snapshot(spNow);
  const spSelf = spSnap.players.find(p => p.playerId === shooter.player.id);
  ok(spSelf && spSelf.spreading === true && typeof spSelf.spreadUntil === 'number',
    '快照下发 spreading / spreadUntil');

  // 19) 霰弹射击：一次 3 发，中心沿瞄准方向、两侧 ±20°（V14），继承反弹次数
  shooter.player.lastShootTime = 0;
  shooter.player.bonusBounces = 2;          // 模拟已吃 2 次反弹
  shooter.player.aimAngle = 0;              // 朝 +X
  const expectBounces = Math.min(config.bullet.maxBounces + 2, config.pickup.bounceMax);
  spRoom.bullets.clear();
  spRoom.handleShoot(shooter.player, spNow + 10000);
  const shots = [...spRoom.bullets.values()].filter(b => b.ownerId === shooter.player.id);
  ok(shots.length === 3, '霰弹一次发射 3 发（实际 ' + shots.length + '）');
  const angles = shots.map(b => Math.atan2(b.vel.y, b.vel.x)).sort((a, b) => a - b);
  const half = config.pickup.spreadAngleDeg * Math.PI / 180;
  ok(Math.abs(angles[1] - 0) < 1e-6, '中间弹沿瞄准方向 0°');
  ok(Math.abs(angles[0] + half) < 1e-6, '左侧弹为 -' + config.pickup.spreadAngleDeg + '°');
  ok(Math.abs(angles[2] - half) < 1e-6, '右侧弹为 +' + config.pickup.spreadAngleDeg + '°');
  ok(shots.every(b => b.maxBounces === expectBounces),
    '三发子弹均继承反弹次数 ' + expectBounces);
  // 弹速一致（同向同速）
  ok(shots.every(b => Math.abs(Math.hypot(b.vel.x, b.vel.y) - config.bullet.speed) < 1e-6),
    '三发子弹速度均为配置弹速');

  // 20) 霰弹期间容量按 3 倍放大，可连续射击（不会发一次就卡住）
  spRoom.bullets.clear();
  shooter.player.lastShootTime = 0;
  for (let k = 0; k < 4; k++) {
    shooter.player.lastShootTime = 0;
    spRoom.handleShoot(shooter.player, spNow + 20000 + k * 600);
  }
  ok([...spRoom.bullets.values()].filter(b => b.ownerId === shooter.player.id).length === 12,
    '霰弹期间可连续射击 4 次共 12 发（容量已放大）');

  // 21) 霰弹到期后恢复单发；死亡清零增益
  shooter.player.spreadUntil = spNow - 1;   // 令其过期
  spRoom.bullets.clear();
  shooter.player.lastShootTime = 0;
  spRoom.handleShoot(shooter.player, spNow + 30000);
  ok([...spRoom.bullets.values()].filter(b => b.ownerId === shooter.player.id).length === 1,
    '霰弹到期后恢复为单发');
  shooter.player.spreadUntil = spNow + 60000;
  spRoom.applyDamage(shooter.player, 'enemy', spNow + 31000, 999);
  ok(shooter.player.spreadUntil === 0, '死亡后霰弹增益清零');
  spRoom.stop();

  // ===== V11 高射炮急速专项 =====
  const raRoom = new GameRoom(fakeDb());
  const rapidP = joinRoom(raRoom, 'RapidP', { x: 2000, y: 2000 });
  const raNow = Date.now();

  // 22) 急速拾取：60s 可叠加，事件/快照携带字段
  placeOnPickup(rapidP.player, raRoom, raNow, 'rapid');
  ok(rapidP.player.rapidUntil === raNow + config.pickup.rapidDurationMs,
    '急速首次拾取 = 当前 + 60s');
  const raFirst = rapidP.player.rapidUntil;
  placeOnPickup(rapidP.player, raRoom, raNow + 5000, 'rapid');
  ok(rapidP.player.rapidUntil === raFirst + config.pickup.rapidDurationMs,
    '急速重复拾取叠加 60s（累计 120s）');
  const raEvt = rapidP.sent.find(m => m.type === 'pickup_collected' && m.data && !m.data.spawned && m.data.type === 'rapid');
  ok(raEvt && typeof raEvt.data.rapidUntil === 'number', '急速拾取事件含 rapidUntil');
  const raSnap = raRoom.snapshot(raNow);
  const raSelf = raSnap.players.find(p => p.playerId === rapidP.player.id);
  ok(raSelf && raSelf.rapid === true && typeof raSelf.rapidUntil === 'number',
    '快照下发 rapid / rapidUntil');

  // 23) 急速期间高射炮冷却 1s：1.1s 后可再发，再用默认 3s 对照
  rapidP.player.lastArtilleryTime = 0;
  raRoom.shells.clear();
  raRoom.handleArtillery(rapidP.player, raNow + 10000);
  ok(raRoom.shells.size === 1, '急速期间首发高射炮成功');
  raRoom.handleArtillery(rapidP.player, raNow + 10000 + 1100);
  ok(raRoom.shells.size === 2, '急速期间 1.1s 后可再发（CD 1s）');
  // 默认冷却对照：无急速状态下 1.1s 内不能发
  const normRoom = new GameRoom(fakeDb());
  const normP = joinRoom(normRoom, 'NormArt', { x: 2000, y: 2000 });
  normP.player.lastArtilleryTime = 0;
  normRoom.handleArtillery(normP.player, raNow);
  normRoom.handleArtillery(normP.player, raNow + 1100);
  ok(normRoom.shells.size === 1, '无急速时 1.1s 内不能连发（默认 CD 3s）');
  normRoom.stop();

  // 24) 急速到期后恢复默认冷却；死亡清零
  rapidP.player.rapidUntil = raNow - 1;
  rapidP.player.lastArtilleryTime = raNow + 40000;
  raRoom.shells.clear();
  raRoom.handleArtillery(rapidP.player, raNow + 40000 + 1100);
  ok(raRoom.shells.size === 0, '急速到期后恢复默认 3s 冷却（1.1s 不能发）');
  rapidP.player.rapidUntil = raNow + 60000;
  raRoom.applyDamage(rapidP.player, 'enemy', raNow + 45000, 999);
  ok(rapidP.player.rapidUntil === 0, '死亡后急速增益清零');
  raRoom.stop();

  // ===== V13 生命强化专项 =====
  const hpRoom = new GameRoom(fakeDb());
  const hpP = joinRoom(hpRoom, 'HpP', { x: 2000, y: 2000 });
  const hpNow = Date.now();

  // 25) 生命强化：上限 +1、当前血同步 +1，封顶 healthMax，快照下发 maxHealth
  ok(hpRoom.effectiveMaxHealth(hpP.player) === config.tank.maxHealth,
    '初始最大生命 = 基础 ' + config.tank.maxHealth);
  placeOnPickup(hpP.player, hpRoom, hpNow, 'health');
  ok(hpP.player.bonusHealth === 1, '拾取生命强化 bonusHealth=1');
  ok(hpP.player.health === config.tank.maxHealth + 1,
    '当前血同步 +1（=' + (config.tank.maxHealth + 1) + '）');
  const hpSnap0 = hpRoom.snapshot(hpNow);
  const hpSelf0 = hpSnap0.players.find(p => p.playerId === hpP.player.id);
  ok(hpSelf0 && hpSelf0.maxHealth === config.tank.maxHealth + 1, '快照下发提升后的 maxHealth');

  // 26) 可叠加至上限 10（基础 3 → 最多 +7），不溢出
  for (let i = 0; i < 12; i++) placeOnPickup(hpP.player, hpRoom, hpNow + 10 + i, 'health');
  const cap = Math.max(0, config.pickup.healthMax - config.tank.maxHealth);
  ok(hpP.player.bonusHealth === cap, '生命强化封顶 +' + cap + '（实际 ' + hpP.player.bonusHealth + '）');
  ok(hpRoom.effectiveMaxHealth(hpP.player) === config.pickup.healthMax,
    '有效最大生命封顶 ' + config.pickup.healthMax);
  ok(hpP.player.health === config.pickup.healthMax, '当前血不超过上限 ' + config.pickup.healthMax);
  const hpEvts = hpP.sent.filter(m => m.type === 'pickup_collected' && m.data && !m.data.spawned && m.data.type === 'health');
  ok(hpEvts.length > 0 && hpEvts[0].data.maxHealthTo === config.tank.maxHealth + 1,
    '首次生命强化事件含 maxHealthTo=' + (config.tank.maxHealth + 1));
  ok(hpEvts[hpEvts.length - 1].data.maxHealthTo === config.pickup.healthMax,
    '封顶时事件含 maxHealthTo=' + config.pickup.healthMax);

  // 27) 接近上限时拾取不溢出；死亡重置为 3，复活回到 3
  hpP.player.health = config.pickup.healthMax - 1;
  placeOnPickup(hpP.player, hpRoom, hpNow + 100, 'health');
  ok(hpP.player.health === config.pickup.healthMax, '接近上限时拾取 +1 不溢出');
  hpRoom.applyDamage(hpP.player, 'enemy', hpNow + 200, config.pickup.healthMax + 5);
  ok(!hpP.player.alive && hpP.player.bonusHealth === 0, '死亡后生命强化增益清零');
  ok(hpP.player.health <= 0, '死亡时血量降至 0 以下');
  hpRoom.respawn(hpP.player, hpNow + 300);
  ok(hpP.player.health === config.tank.maxHealth && hpP.player.alive,
    '复活后血量回到基础 ' + config.tank.maxHealth);
  hpRoom.stop();

  // ===== V13 连射专项 =====
  const buRoom = new GameRoom(fakeDb());
  const buP = joinRoom(buRoom, 'BurstP', { x: 2000, y: 2000 });
  const buNow = Date.now();

  // 28) 连射拾取：60s 可叠加，事件/快照携带字段
  placeOnPickup(buP.player, buRoom, buNow, 'burst');
  ok(buP.player.burstUntil === buNow + config.pickup.burstDurationMs,
    '连射首次拾取 = 当前 + 60s');
  const buFirst = buP.player.burstUntil;
  placeOnPickup(buP.player, buRoom, buNow + 5000, 'burst');
  ok(buP.player.burstUntil === buFirst + config.pickup.burstDurationMs,
    '连射重复拾取叠加 60s（累计 120s）');
  const buEvt = buP.sent.find(m => m.type === 'pickup_collected' && m.data && !m.data.spawned && m.data.type === 'burst');
  ok(buEvt && typeof buEvt.data.burstUntil === 'number', '连射拾取事件含 burstUntil');
  const buSnap = buRoom.snapshot(buNow);
  const buSelf = buSnap.players.find(p => p.playerId === buP.player.id);
  ok(buSelf && buSelf.bursting === true && typeof buSelf.burstUntil === 'number',
    '快照下发 bursting / burstUntil');

  // 29) V14 连射：首轮立即发 1 发，其余 2 发按 burstIntervalMs 由 tick 驱动，均沿瞄准方向
  buP.player.lastShootTime = 0;
  buP.player.bonusBounces = 1;
  buP.player.aimAngle = 0;
  buP.player.spreadUntil = 0; // 确保无霰弹
  buRoom.bullets.clear();
  buRoom.pendingBursts.clear();
  const t29 = buNow + 10000;
  buRoom.handleShoot(buP.player, t29);
  let buShots = [...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id);
  ok(buShots.length === 1, '连射首轮立即发 1 发（实际 ' + buShots.length + '）');
  ok(buRoom.pendingBursts.has(buP.player.id), '连射剩余 2 轮已入队');
  buRoom.updatePendingBursts(t29 + config.pickup.burstIntervalMs - 1);
  buShots = [...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id);
  ok(buShots.length === 1, '未到发射间隔时不提前发弹');
  buRoom.updatePendingBursts(t29 + config.pickup.burstIntervalMs);
  buShots = [...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id);
  ok(buShots.length === 2, '间隔到点发出第 2 发');
  buRoom.updatePendingBursts(t29 + config.pickup.burstIntervalMs * 2);
  buShots = [...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id);
  ok(buShots.length === config.pickup.burstBulletCount,
    '连射共 ' + config.pickup.burstBulletCount + ' 发（实际 ' + buShots.length + '）');
  ok(!buRoom.pendingBursts.has(buP.player.id), '轮次发完后队列清空');
  ok(buShots.every(b => Math.abs(Math.atan2(b.vel.y, b.vel.x)) < 1e-6),
    '连射各发均沿瞄准方向 0°（无扇形角度偏移）');
  const buBorns = buShots.map(b => b.bornAt);
  ok(buBorns[0] === t29 && buBorns[1] === t29 + config.pickup.burstIntervalMs &&
     buBorns[2] === t29 + config.pickup.burstIntervalMs * 2,
    '连射 3 发在不同时刻生成（间隔 ' + config.pickup.burstIntervalMs + 'ms）');
  ok(buShots.every(b => b.maxBounces === Math.min(config.bullet.maxBounces + 1, config.pickup.bounceMax)),
    '连射子弹继承反弹次数');

  // 30) V14 连射 × 霰弹 = 3 个方向各连续发 3 发，共 9 发（同一方向角度相同、仅时刻不同）
  buP.player.lastShootTime = 0;
  buP.player.spreadUntil = buNow + 60000;
  buRoom.bullets.clear();
  buRoom.pendingBursts.clear();
  const t30 = buNow + 11000;
  buRoom.handleShoot(buP.player, t30);
  let combo = [...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id);
  ok(combo.length === config.pickup.spreadBulletCount,
    '叠加首轮：3 个方向各发 1 发（实际 ' + combo.length + '）');
  const half30 = config.pickup.spreadAngleDeg * Math.PI / 180;
  const firstAngles = combo.map(b => Math.atan2(b.vel.y, b.vel.x)).sort((a, b) => a - b);
  ok(Math.abs(firstAngles[0] + half30) < 1e-6 && Math.abs(firstAngles[1]) < 1e-6 &&
     Math.abs(firstAngles[2] - half30) < 1e-6, '叠加首轮方向为 -20° / 0° / +20°');
  buRoom.updatePendingBursts(t30 + config.pickup.burstIntervalMs);
  buRoom.updatePendingBursts(t30 + config.pickup.burstIntervalMs * 2);
  combo = [...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id);
  ok(combo.length === config.pickup.burstBulletCount * config.pickup.spreadBulletCount,
    '连射×霰弹共 9 发（实际 ' + combo.length + '）');
  const byAngle = {};
  for (const b of combo) {
    const k = Math.atan2(b.vel.y, b.vel.x).toFixed(6);
    byAngle[k] = (byAngle[k] || 0) + 1;
  }
  ok(Object.keys(byAngle).length === config.pickup.spreadBulletCount,
    '9 发仅分布在霰弹的 3 个方向上');
  ok(Object.values(byAngle).every(n => n === config.pickup.burstBulletCount),
    '每个方向各连续发射 ' + config.pickup.burstBulletCount + ' 发');

  // 31) 容量按总发数放大可连续射击；到期恢复单发；死亡时队列作废
  buRoom.bullets.clear();
  buRoom.pendingBursts.clear();
  for (let k = 0; k < 3; k++) {
    buP.player.lastShootTime = 0;
    const tk = buNow + 20000 + k * 600;
    buRoom.handleShoot(buP.player, tk);
    buRoom.updatePendingBursts(tk + config.pickup.burstIntervalMs);
    buRoom.updatePendingBursts(tk + config.pickup.burstIntervalMs * 2);
  }
  ok([...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id).length === 27,
    '连射+霰弹期间连续 3 次共 27 发（容量已放大）');
  buP.player.burstUntil = buNow - 1;
  buP.player.spreadUntil = buNow - 1;
  buRoom.bullets.clear();
  buRoom.pendingBursts.clear();
  buP.player.lastShootTime = 0;
  buRoom.handleShoot(buP.player, buNow + 30000);
  ok([...buRoom.bullets.values()].filter(b => b.ownerId === buP.player.id).length === 1,
    '连射/霰弹到期后恢复单发');
  ok(!buRoom.pendingBursts.has(buP.player.id), '到期后无残留连射队列');
  buP.player.burstUntil = buNow + 60000;
  buRoom.bullets.clear();
  buRoom.pendingBursts.clear();
  buP.player.lastShootTime = 0;
  buRoom.handleShoot(buP.player, buNow + 30500);
  ok(buRoom.pendingBursts.has(buP.player.id), '死亡前存在未发完的连射队列');
  buRoom.applyDamage(buP.player, 'enemy', buNow + 31000, 999);
  ok(buP.player.burstUntil === 0, '死亡后连射增益清零');
  ok(!buRoom.pendingBursts.has(buP.player.id), '死亡后未发完的连射队列作废');
  buRoom.stop();

  // ===== V14 高射炮急速实际发射冷却专项 =====
  const arRoom = new GameRoom(fakeDb());
  const arP = joinRoom(arRoom, 'RapidCdP', { x: 2000, y: 2000 });
  const arNow = Date.now();
  arP.player.aimAngle = 0;
  const launches = () => arP.sent.filter(m => m.type === 'artillery_launched').length;

  // 32) 无急速：1.1s 后仍不能发射第二发（默认 3s CD）
  arP.player.lastArtilleryTime = 0;
  const arBase = launches();
  arRoom.handleArtillery(arP.player, arNow);
  arRoom.handleArtillery(arP.player, arNow + 1100);
  ok(launches() === arBase + 1, '默认冷却 3s：1.1s 后无法发射第二发');
  arRoom.handleArtillery(arP.player, arNow + 3000);
  ok(launches() === arBase + 2, '默认冷却 3s：满 3s 后可发射第二发');

  // 33) 拾取急速：1.1s 后即可发射第二发（1s CD）——服务端实际生效
  placeOnPickup(arP.player, arRoom, arNow + 4000, 'rapid');
  ok(arP.player.rapidUntil > arNow + 4000, '急速道具已拾取');
  arP.player.lastArtilleryTime = arNow + 4000;
  const arRapidBase = launches();
  arRoom.handleArtillery(arP.player, arNow + 5100);
  ok(launches() === arRapidBase + 1, '急速状态：1.1s 后即可发射第二发（实际 CD 为 1s）');
  arRoom.handleArtillery(arP.player, arNow + 5600);
  ok(launches() === arRapidBase + 1, '急速状态：0.6s 时仍不能发射');

  // 34) 急速到期后恢复默认 3s 冷却
  arP.player.rapidUntil = arNow + 5000;
  arP.player.lastArtilleryTime = arNow + 6000;
  const arAfterBase = launches();
  arRoom.handleArtillery(arP.player, arNow + 8000);
  ok(launches() === arAfterBase, '急速到期后恢复 3s：2s 时不能发射');
  arRoom.handleArtillery(arP.player, arNow + 9000);
  ok(launches() === arAfterBase + 1, '急速到期后恢复 3s：满 3s 可发射');
  arRoom.stop();

  room.stop();
  console.log('结果: ' + pass + ' 通过 / ' + fail + ' 失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
