/**
 * 几何与反弹逻辑单测（编译后的 dist 模块）。运行：node tests/geometry.test.js
 */
'use strict';
const G = require('../dist/game/Geometry.js');
let pass = 0, fail = 0;
function ok(cond, name) { if (cond) { pass++; console.log('  PASS', name); } else { fail++; console.log('  FAIL', name); } }
function near(a, b, eps = 1e-6) { return Math.abs(a - b) < eps; }

console.log('== 反射公式 r = v - 2(v·n)n ==');
// 垂直撞水平墙(n=(0,1))，速度应完全反向
let r = G.reflect({ x: 0, y: 600 }, { x: 0, y: 1 });
ok(near(r.x, 0) && near(r.y, -600), '垂直入射反向');
// 45度撞水平墙：y 反向，x 保持
r = G.reflect({ x: 100, y: 100 }, { x: 0, y: 1 });
ok(near(r.x, 100) && near(r.y, -100), '斜入射保水平分量');
// 速度大小守恒
const speedIn = Math.hypot(100, 100), speedOut = Math.hypot(r.x, r.y);
ok(near(speedIn, speedOut), '反弹前后速度大小守恒');
// 平行墙不反弹（v·n=0）
r = G.reflect({ x: 600, y: 0 }, { x: 0, y: 1 });
ok(near(r.x, 600) && near(r.y, 0), '平行入射不变');

console.log('== 点到线段最近点 ==');
const a = { x: 0, y: 0 }, b = { x: 100, y: 0 };
let cp = G.closestPointOnSegment({ x: 50, y: 30 }, a, b);
ok(near(cp.x, 50) && near(cp.y, 0), '投影落在段内');
cp = G.closestPointOnSegment({ x: 150, y: 20 }, a, b);
ok(near(cp.x, 100) && near(cp.y, 0), '投影超右端夹紧到端点');
cp = G.closestPointOnSegment({ x: -20, y: 10 }, a, b);
ok(near(cp.x, 0) && near(cp.y, 0), '投影超左端夹紧到端点');

console.log('== 净距（扣除半厚度）==');
const wall = { startX: 0, startY: 0, endX: 100, endY: 0, thickness: 40 };
ok(near(G.clearanceToWall({ x: 50, y: 30 }, wall), 10), '线上方30净距=10');
ok(near(G.clearanceToWall({ x: 50, y: 10 }, wall), -10), '线内10净距=-10');

console.log('== 圆推出墙 ==');
let push = G.resolveCircleWall({ x: 50, y: 25 }, 5, wall); // 半厚20+半径5=25，正好接触
ok(near(G.len(push), 0), '恰好接触不推出');
push = G.resolveCircleWall({ x: 50, y: 20 }, 5, wall);
ok(near(push.y, 5), '深入5推出5');
push = G.resolveCircleWall({ x: 50, y: 0 }, 5, wall); // 圆心在线上，取法线
ok(G.len(push) > 24.9 && G.len(push) < 25.1, '圆心在线上取法线推出25');

console.log('== 扫掠检测（防穿墙）==');
// 高速从 y=30 到 y=-30，半径5，墙半厚20 => 应命中
let hit = G.sweepCircleWall({ x: 50, y: 30 }, { x: 50, y: -30 }, 5, wall);
ok(hit !== null && hit.t > 0 && hit.t < 1, '高速穿越被检出');
ok(hit && near(hit.normal.y, 1, 1e-3), '命中法线朝上');
// 从上方远离墙，不命中
hit = G.sweepCircleWall({ x: 50, y: 30 }, { x: 50, y: 100 }, 5, wall);
ok(hit === null, '远离墙不误报');
// 线段-圆命中
ok(G.sweepSegmentCircle({ x: -50, y: 0 }, { x: 50, y: 0 }, { x: 0, y: 0 }, 10), '线段穿圆命中');
ok(!G.sweepSegmentCircle({ x: -50, y: 30 }, { x: 50, y: 30 }, { x: 0, y: 0 }, 10), '线段远离圆不命中');

console.log(`\n结果: ${pass} 通过 / ${fail} 失败`);
process.exit(fail === 0 ? 0 : 1);
