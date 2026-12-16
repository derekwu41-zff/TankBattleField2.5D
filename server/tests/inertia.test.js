/**
 * 惯性/加速/冲刺验证（真实协议路径）：
 * 注册客户端 -> 发送持续移动输入 -> 采样快照里的 velX/velY/sprint
 * 验证：① 速度从 0 逐渐逼近上限（非瞬时）；② Shift 冲刺速度更高；
 *       ③ 松开输入后速度按摩擦衰减；④ 反向输入能转向。
 * 前置：服务端已在 127.0.0.1:8080 运行（新配置 V3 迷宫地图）。
 * 注意：迷宫地图障碍密集，长时间单向移动会撞墙导致法线速度清零，
 *       故每个阶段都在撞墙前完成采样，冲刺阶段换干净客户端从出生点起测。
 */
'use strict';
const WebSocket = require('ws');
const URL = process.env.WS_URL || 'ws://127.0.0.1:8080';
let fail = 0;
const ok = (c, m) => { console.log((c ? 'OK  ' : 'FAIL') + ' ' + m); if (!c) fail++; };
const sleep = ms => new Promise(r => setTimeout(r, ms));

function mkClient() {
  const c = { ws: null, id: null, last: null, seq: 0 };
  c.open = () => new Promise((resolve, reject) => {
    c.ws = new WebSocket(URL);
    c.ws.on('open', resolve);
    c.ws.on('error', reject);
    c.ws.on('message', b => {
      const m = require('./_decode').decodeSent(b);
      if (m.type === 'auth_success') { c.id = m.data.playerId; resolve(); }
      if (m.type === 'game_snapshot') c.last = m.data;
    });
  });
  c.input = (mx, my, sprint) => c.ws.send(require('./_decode').encodeClient('input', {
    sequence: ++c.seq, moveX: mx, moveY: my, aimAngle: 0, sprint
  }));
  c.self = () => c.last && c.last.players.find(p => p.playerId === c.id);
  c.close = () => c.ws && c.ws.close();
  return c;
}

(async () => {
  const c = mkClient();
  await c.open();
  c.ws.send(require('./_decode').encodeClient('register', { nickname: 'Inertia_Test' }));
  await sleep(200);
  ok(!!c.id, '客户端注册成功');

  // ① 持续向右移动，采样速度成长曲线（每 50ms 一次，共约 400ms，撞墙前完成）
  const curve = [];
  for (let i = 0; i < 8; i++) {
    c.input(1, 0, false);
    await sleep(50);
    const s = c.self();
    if (s) curve.push(Math.round(Math.hypot(s.velX, s.velY)));
  }
  console.log('  加速曲线(单位/秒):', curve.join(' -> '));
  // 撞墙会使末值归零，故用"峰值出现在采样中后段 + 存在中间递增速度"判定渐进，
  // 不依赖末值（迷宫地图障碍密集，单向移动随时可能撞墙）
  const peak = Math.max(...curve);
  const peakIdx = curve.indexOf(peak);
  const hasRamp = curve.some(v => v > 0 && v < 210); // 存在 0~210 之间的中间速度
  // V20 快照降到 20Hz 后 400ms 窗口内采样点对应时刻前移，峰值约 173；
  // 判定核心是"存在中间递增速度 + 峰值在中后段"，用 >=150 覆盖采样抖动即可。
  ok(curve.length >= 5 && peak >= 150 && peakIdx >= 2 && hasRamp,
    '速度从低到高渐进（存在加速过程，非瞬时）');
  ok(peak <= 225, '普通移动速度不超过上限 220（含取整误差）');

  // 读取权威配置（冲刺上限、地图宽度）——同时用于方向选择，避免撞边界
  const http = require('http');
  const gc = await new Promise(res => {
    http.get('http://127.0.0.1:8080/data/game_config.json', r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d)));
    });
  });
  const mapCfg = await new Promise(res => {
    http.get('http://127.0.0.1:8080/data/map_config.json', r => {
      let d = ''; r.on('data', c => d += c); r.on('end', () => res(JSON.parse(d)));
    });
  });

  // ② Shift 冲刺：换新客户端从出生点起测，避免上一阶段撞墙残留影响
  c.close();
  const c2 = mkClient();
  await c2.open();
  c2.ws.send(require('./_decode').encodeClient('register', { nickname: 'Sprint_Test' }));
  await sleep(250);
  // V4 随机复活：根据自身 x 选离边界更远的方向冲刺，避免撞墙导致速度归零
  const s0 = c2.self();
  const dirX = (mapCfg.map.width - s0.x) > s0.x ? 1 : -1;
  const sprintCurve = [];
  for (let i = 0; i < 9; i++) {   // 撞墙前采样窗口：V4 加速度低，9×50ms 可突破普通上限 220
    c2.input(dirX, 0, true);
    await sleep(50);
    const s = c2.self();
    if (s) sprintCurve.push(Math.round(Math.hypot(s.velX, s.velY)));
  }
  console.log('  冲刺方向=' + (dirX > 0 ? '+x' : '-x') + ' 曲线(单位/秒):', sprintCurve.join(' -> '));
  const normalMax = Math.max(...curve);   // 用峰值而非末值，避免撞墙归零干扰
  const sprintMax = Math.max(...sprintCurve);
  ok(sprintMax > normalMax, 'Shift 冲刺速度(' + sprintMax + ') 峰值高于普通上限(' + normalMax + ')');
  ok(gc.tank.sprintMultiplier === 1.5 && gc.tank.speed === 220,
    '冲刺目标上限 = speed(' + gc.tank.speed + ') × ' + gc.tank.sprintMultiplier + ' = 330');
  const rising = sprintCurve.slice().filter(v => v > 0);
  ok(rising.length >= 3 && rising[rising.length - 1] > rising[0],
    '冲刺速度持续上升（惯性积分生效）');
  ok(c2.self().sprint === true, '快照 sprint 标志为 true');

  // ③ 松手摩擦衰减：换新客户端从静止加速后立刻松手，避开冲刺撞墙干扰
  c2.close();
  const cR = mkClient();
  await cR.open();
  cR.ws.send(require('./_decode').encodeClient('register', { nickname: 'Friction_Test' }));
  await sleep(250);
  for (let i = 0; i < 6; i++) { cR.input(dirX, 0, false); await sleep(50); }
  const beforeRelease = Math.hypot(cR.self().velX, cR.self().velY);
  for (let i = 0; i < 6; i++) { cR.input(0, 0, false); await sleep(50); }
  const afterRelease = Math.hypot(cR.self().velX, cR.self().velY);
  console.log('  松手速度: ' + Math.round(beforeRelease) + ' -> ' + Math.round(afterRelease));
  ok(afterRelease < beforeRelease * 0.75 && beforeRelease > 20,
    '松开输入后速度按摩擦衰减（V4 惯性增强，衰减更缓）');
  cR.close();

  // ④ 反向输入可转向：换新客户端从静止朝 -dirX 移动，验证 velX 符号可控（避开高速反转+撞墙）
  const c3 = mkClient();
  await c3.open();
  c3.ws.send(require('./_decode').encodeClient('register', { nickname: 'Flip_Test' }));
  await sleep(250);
  for (let i = 0; i < 6; i++) { c3.input(-dirX, 0, false); await sleep(50); }
  const flip = c3.self();
  console.log('  反向 velX: ' + Math.round(flip.velX) + '（期望符号 ' + (-dirX) + '）');
  ok(Math.sign(flip.velX) === -dirX && Math.abs(flip.velX) > 20,
    '反向输入后 velX 符号正确（可朝任意方向移动）');
  c3.close();

  try {
    const D = require('better-sqlite3'), path = require('path');
    const db = new D(path.resolve(__dirname, '../data/tank_battle.db'));
    db.pragma('busy_timeout=5000');
    db.prepare("delete from players where nickname like '%_Test'").run();
    db.close();
  } catch (e) {}

  console.log(fail === 0 ? '\n惯性/冲刺验证全部通过' : '\n有 ' + fail + ' 项失败');
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('测试异常:', e); process.exit(1); });
