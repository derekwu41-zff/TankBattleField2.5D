'use strict';
// 确定性渲染基准：直接 tight-loop 调用各绘制阶段 N 次，用墙钟算每帧耗时。
// 不受 rAF 节流 / headless GPU 影响。分别测 dpr=1 与 dpr=2。
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.URL || 'http://106.13.214.171:8080';
const DPR = Number(process.env.DPR || 1);
const N = Number(process.env.N || 300);
const NPLAYERS = Number(process.env.NPLAYERS || 3);
const NBULLETS = Number(process.env.NBULLETS || 20);
const NFX = Number(process.env.NFX || 0);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));

(async () => {
  const browser = await puppeteer.launch({
    executablePath: CHROME, headless: 'new',
    args: ['--no-sandbox', '--disable-gpu', `--force-device-scale-factor=${DPR}`]
  });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720, deviceScaleFactor: DPR });
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction("window.__tankDebug && window.__tankDebug.state && window.__tankDebug.state.renderer", { timeout: 15000 });
  await sleep(400);

  const res = await page.evaluate((N, n, nb, nfx) => {
    const S = window.__tankDebug.state;
    const R = S.renderer;
    const now = performance.now(), nowMs = Date.now();
    // 构造场景
    const players = [];
    for (let i = 0; i < n; i++) players.push({
      playerId: 'P' + i, nickname: '玩家' + i,
      x: 3000 + (i % 3) * 120 - 120, y: 3000 + Math.floor(i / 3) * 120,
      velX: 60, velY: -40, aimAngle: 0.6, sprint: i % 2 === 0,
      health: 10, maxHealth: 10, alive: true, kills: i, deaths: 0, survivalMs: 120000,
      bonusBounces: 2, maxBounces: 3, shield: 1,
      spreading: true, spreadUntil: nowMs + 60000,
      rapid: true, rapidUntil: nowMs + 60000,
      bursting: true, burstUntil: nowMs + 60000, phased: false, phaseUntil: 0
    });
    const bullets = [];
    for (let i = 0; i < nb; i++) bullets.push({ bulletId: 'B' + i, x: 2900 + (i * 37) % 400, y: 2900 + (i * 53) % 400, vx: 100, vy: 50 });
    const fx = [];
    const kinds = ['spark', 'boom', 'launch', 'heal', 'shield_block', 'spread', 'rapid', 'health_up', 'burst'];
    for (let i = 0; i < nfx; i++) fx.push({
      kind: kinds[i % kinds.length], x: 2900 + (i * 41) % 400, y: 2900 + (i * 29) % 400,
      fromX: 2800, fromY: 2800, toX: 3200, toY: 3200, radius: 60, ang: 0.5,
      born: now - (i % 200), duration: 5000
    });
    const pickups = [];
    for (let i = 0; i < 8; i++) pickups.push({ x: 2850 + i * 40, y: 2950, type: kinds[i % kinds.length] });

    R.updateCamera(players[0], { players }, 1);
    const view = { players, bullets, pickups, fx, myId: 'P0', nowPerf: now };

    // 预热
    for (let i = 0; i < 20; i++) R.render(view);

    const bench = (fn) => {
      const t0 = performance.now();
      for (let i = 0; i < N; i++) fn();
      return (performance.now() - t0) / N;
    };
    const ctx = R.ctx;
    const out = {
      width: R.width, height: R.height, dpr: R.dpr,
      canvasPx: R.canvas.width + 'x' + R.canvas.height,
      fullRender: bench(() => R.render(view)),
      fillRect: bench(() => { ctx.save(); ctx.fillStyle = '#101010'; ctx.fillRect(0, 0, R.width, R.height); ctx.restore(); }),
      grid: bench(() => R._drawGrid()),
      walls: bench(() => R._drawWalls()),
      pickups: bench(() => R._drawPickups(pickups, now)),
      bullets: bench(() => R._drawBullets(bullets)),
      players: bench(() => R._drawPlayers(players, 'P0')),
      fx: bench(() => R._drawFx(fx, now))
    };
    return out;
  }, N, NPLAYERS, NBULLETS, NFX);

  console.log(`\n===== 渲染基准 dpr=${DPR} canvas=${res.canvasPx} players=${NPLAYERS} bullets=${NBULLETS} fx=${NFX} (N=${N}) =====`);
  console.log('单帧总渲染:   ' + res.fullRender.toFixed(3) + ' ms  (' + (1000 / res.fullRender).toFixed(0) + ' fps 上限)');
  const parts = [['fillRect', res.fillRect], ['grid', res.grid], ['walls', res.walls], ['pickups', res.pickups], ['bullets', res.bullets], ['players', res.players], ['fx', res.fx]];
  for (const [k, v] of parts) console.log('  ' + k.padEnd(10) + v.toFixed(3) + ' ms');
  const sum = parts.reduce((a, b) => a + b[1], 0);
  console.log('  阶段合计:  ' + sum.toFixed(3) + ' ms');
  if (errors.length) console.log('页面错误:', errors.slice(0, 5).join(' | '));
  await browser.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
