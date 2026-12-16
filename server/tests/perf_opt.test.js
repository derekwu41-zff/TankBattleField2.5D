/* 性能重构回归测试：验证插值对象池与旧实现语义等价、特效封顶正确、视口裁剪不误杀。 */
'use strict';

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('FAIL:', msg); } }
function near(a, b, eps) { return Math.abs(a - b) < (eps || 1e-9); }

// ---------- 被测：与 game.js 中完全一致的新实现 ----------
var interpView = { players: [], bullets: [] };
var lerpPlayers = interpView.players;
var lerpBullets = interpView.bullets;
var playerSlots = [];
var bulletSlots = [];
var lookup = Object.create(null);
var hasOwn = Object.prototype.hasOwnProperty;

function clearLookup() {
  for (var k in lookup) { if (hasOwn.call(lookup, k)) delete lookup[k]; }
}
function copyFields(dst, src) {
  for (var k in src) { if (hasOwn.call(src, k)) dst[k] = src[k]; }
  return dst;
}
function interpolate(prev, curr, alpha) {
  if (!curr) { lerpPlayers.length = 0; lerpBullets.length = 0; return interpView; }
  var cp = curr.players || [];
  var cb = curr.bullets || [];
  var i;
  if (!prev || alpha >= 1) {
    lerpPlayers.length = cp.length;
    for (i = 0; i < cp.length; i++) lerpPlayers[i] = cp[i];
    lerpBullets.length = cb.length;
    for (i = 0; i < cb.length; i++) lerpBullets[i] = cb[i];
    return interpView;
  }
  var pp = prev.players || [];
  clearLookup();
  for (i = 0; i < pp.length; i++) lookup[pp[i].playerId] = pp[i];
  lerpPlayers.length = cp.length;
  for (i = 0; i < cp.length; i++) {
    var cur = cp[i];
    var slot = playerSlots[i] || (playerSlots[i] = {});
    copyFields(slot, cur);
    var old = lookup[cur.playerId];
    if (old) {
      slot.x = old.x + (cur.x - old.x) * alpha;
      slot.y = old.y + (cur.y - old.y) * alpha;
    }
    lerpPlayers[i] = slot;
  }
  var pb = prev.bullets || [];
  clearLookup();
  for (i = 0; i < pb.length; i++) lookup[pb[i].bulletId] = pb[i];
  lerpBullets.length = cb.length;
  for (i = 0; i < cb.length; i++) {
    var curB = cb[i];
    var slotB = bulletSlots[i] || (bulletSlots[i] = {});
    copyFields(slotB, curB);
    var oldB = lookup[curB.bulletId];
    if (oldB) {
      slotB.x = oldB.x + (curB.x - oldB.x) * alpha;
      slotB.y = oldB.y + (curB.y - oldB.y) * alpha;
    }
    lerpBullets[i] = slotB;
  }
  return interpView;
}

// ---------- 参照：旧实现 ----------
function oldInterpolate(prev, curr, alpha) {
  if (!curr) return { players: [], bullets: [] };
  if (!prev || alpha >= 1) return { players: curr.players || [], bullets: curr.bullets || [] };
  var pmap = {};
  (prev.players || []).forEach(function (p) { pmap[p.playerId] = p; });
  var players = (curr.players || []).map(function (p) {
    var old = pmap[p.playerId];
    if (!old) return p;
    return Object.assign({}, p, { x: old.x + (p.x - old.x) * alpha, y: old.y + (p.y - old.y) * alpha });
  });
  var bmap = {};
  (prev.bullets || []).forEach(function (b) { bmap[b.bulletId] = b; });
  var bullets = (curr.bullets || []).map(function (b) {
    var old = bmap[b.bulletId];
    if (!old) return b;
    return Object.assign({}, b, { x: old.x + (b.x - old.x) * alpha, y: old.y + (b.y - old.y) * alpha });
  });
  return { players: players, bullets: bullets };
}

function snap(players, bullets) { return { players: players, bullets: bullets, serverTick: 1 }; }

// ---------- 用例 1：无 prev / alpha>=1 走快速路径，引用与值均一致 ----------
(function () {
  var curr = snap(
    [{ playerId: 'P1', x: 10, y: 20, hp: 3, shield: 1 }],
    [{ bulletId: 'B1', x: 5, y: 6, bounceCount: 0 }]
  );
  var v = interpolate(null, curr, 0);
  ok(v.players.length === 1 && v.players[0] === curr.players[0], 'no-prev 玩家引用直通');
  ok(v.bullets[0] === curr.bullets[0], 'no-prev 子弹引用直通');
  var v2 = interpolate(snap([{ playerId: 'P1', x: 0, y: 0 }], []), curr, 1);
  ok(v2.players[0].x === 10, 'alpha=1 使用当前值');
})();

// ---------- 用例 2：插值核心，新旧逐字段比对 ----------
(function () {
  var prev = snap(
    [
      { playerId: 'P1', x: 0, y: 0, hp: 3, shield: 1, spreading: true },
      { playerId: 'P2', x: 100, y: 100, hp: 2, shield: 0, spreading: false }
    ],
    [{ bulletId: 'B1', x: 0, y: 0, bounceCount: 1, ownerId: 'P1' }]
  );
  var curr = snap(
    [
      { playerId: 'P1', x: 30, y: 60, hp: 3, shield: 0, spreading: false },
      { playerId: 'P2', x: 130, y: 140, hp: 1, shield: 2, spreading: true }
    ],
    [{ bulletId: 'B1', x: 100, y: 200, bounceCount: 2, ownerId: 'P1' }]
  );
  var a = 0.5;
  var nv = interpolate(prev, curr, a);
  var ov = oldInterpolate(prev, curr, a);
  ok(nv.players.length === ov.players.length, '玩家数量一致');
  for (var i = 0; i < ov.players.length; i++) {
    var np = nv.players[i], op = ov.players[i];
    for (var k in op) ok(np[k] === op[k], '玩家字段 ' + k + '[' + i + '] 一致');
  }
  ok(near(nv.players[0].x, 15) && near(nv.players[0].y, 30), 'P1 位置插值 0.5');
  ok(near(nv.bullets[0].x, 50) && near(nv.bullets[0].y, 100), 'B1 位置插值 0.5');
  ok(nv.bullets[0].bounceCount === 2 && nv.bullets[0].ownerId === 'P1', '子弹其它字段取当前帧');
})();

// ---------- 用例 3：新增实体（prev 无匹配）保留当前帧原值 ----------
(function () {
  var prev = snap([{ playerId: 'P1', x: 0, y: 0 }], []);
  var curr = snap(
    [{ playerId: 'NEW', x: 77, y: 88, hp: 5 }],
    [{ bulletId: 'NB', x: 9, y: 8, bounceCount: 0 }]
  );
  var nv = interpolate(prev, curr, 0.5);
  ok(nv.players[0].x === 77 && nv.players[0].hp === 5, '新玩家不插值，保留当前值');
  ok(nv.bullets[0].x === 9, '新子弹不插值，保留当前值');
})();

// ---------- 用例 4：对象池复用不串字段、不泄漏旧实体 ----------
(function () {
  var prev = snap([{ playerId: 'A', x: 0, y: 0 }, { playerId: 'B', x: 10, y: 10 }], []);
  var curr = snap([{ playerId: 'A', x: 20, y: 20 }, { playerId: 'B', x: 30, y: 30 }], []);
  interpolate(prev, curr, 0.5);
  // 下一帧只剩 1 个玩家
  var curr2 = snap([{ playerId: 'B', x: 40, y: 40, shield: 3 }], []);
  var nv = interpolate(curr, curr2, 0.5);
  ok(nv.players.length === 1, '数组长度收缩到 1');
  ok(nv.players[0].playerId === 'B', '保留的是 B');
  ok(near(nv.players[0].x, 35), 'B 插值正确');
  ok(nv.players[0].shield === 3, '新字段写入');
})();

// ---------- 用例 5：特效封顶 ----------
(function () {
  var fx = [];
  for (var i = 0; i < 500; i++) fx.push({ born: i, duration: 1000 });
  var MAX_FX = 120;
  if (fx.length > MAX_FX) fx.splice(0, fx.length - MAX_FX);
  ok(fx.length === 120, '特效裁剪到 120');
  ok(fx[0].born === 380 && fx[119].born === 499, '保留最近 120 个');
})();

// ---------- 用例 6：视口裁剪包围盒不误杀中心在屏内的特效 ----------
(function () {
  var width = 1280, height = 720;
  function inView(wx, wy, cameraX, cameraY, margin) {
    var sx = wx - cameraX + width / 2, sy = wy - cameraY + height / 2;
    return !(sx < -margin || sx > width + margin || sy < -margin || sy > height + margin);
  }
  ok(inView(100, 100, 100, 100, 130), '屏幕中心特效保留');
  ok(!inView(100000, 100000, 100, 100, 130), '屏幕外特效裁剪');
  ok(inView(640, 100, 0, 100, 130), '右边界内特效保留');
})();

console.log('perf_opt.test:', pass, 'passed,', fail, 'failed');
process.exit(fail ? 1 : 0);
