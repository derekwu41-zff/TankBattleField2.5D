'use strict';
// 确定性 CPU 剖析：隔离网络，注入 3 玩家 + 大量子弹/特效，用 CDP Profiler 采样函数级热点。
// 分别测 dpr=1 与 dpr=2，定位真实瓶颈函数。
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.URL || 'http://106.13.214.171:8080';
const DPR = Number(process.env.DPR || 1);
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
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction("window.__tankDebug && window.__tankDebug.state && window.__tankDebug.state.renderer", { timeout: 15000 });
  await sleep(500);

  // 截断网络：让真实快照不再覆盖注入数据
  await page.evaluate(() => {
    const S = window.__tankDebug.state;
    S.net.onMessage = function () {};
    S.authed = true; S.joined = true; S.myId = 'P0';
  });

  // 注入满负载场景（近似真实：3 玩家 + 子弹 + 特效，每人带 buff）
  await page.evaluate((n, nb, nfx) => {
    const S = window.__tankDebug.state;
    const now = performance.now();
    const nowMs = Date.now();
    const players = [];
    for (let i = 0; i < n; i++) {
      players.push({
        playerId: 'P' + i, nickname: '玩家' + i,
        x: 3000 + (i % 3) * 120 - 120, y: 3000 + Math.floor(i / 3) * 120,
        velX: 60, velY: -40, aimAngle: 0.6, sprint: i % 2 === 0,
        health: 10, maxHealth: 10, alive: true, kills: i, deaths: 0, survivalMs: 120000,
        bonusBounces: 2, maxBounces: 3, shield: 1,
        spreading: true, spreadUntil: nowMs + 60000,
        rapid: true, rapidUntil: nowMs + 60000,
        bursting: true, burstUntil: nowMs + 60000,
        phased: false, phaseUntil: 0
      });
    }
    const bullets = [];
    for (let i = 0; i < nb; i++) {
      bullets.push({
        bulletId: 'B' + i,
        x: 2900 + (i * 37) % 400, y: 2900 + (i * 53) % 400,
        vx: 100, vy: 50
      });
    }
    const fx = [];
    const kinds = ['spark', 'boom', 'launch', 'heal', 'shield_block', 'spread', 'rapid', 'health_up', 'burst'];
    for (let i = 0; i < nfx; i++) {
      fx.push({
        kind: kinds[i % kinds.length],
        x: 2900 + (i * 41) % 400, y: 2900 + (i * 29) % 400,
        fromX: 2800, fromY: 2800, toX: 3200, toY: 3200,
        radius: 60, ang: 0.5,
        born: now - (i % 200), duration: 5000
      });
    }
    const snap = { players, bullets, pickups: [], serverTick: 1 };
    S.currSnap = snap; S.prevSnap = snap;
    S.currAt = now; S.prevAt = now - 33;
    S.fx = fx;
    // 冻结快照更新：直接覆盖 handleSnapshot 无效果（已截断 onMessage），循环用 currSnap 渲染
  }, NPLAYERS, NBULLETS, NFX);

  // 等渲染稳定
  await sleep(500);

  // CDP CPU Profiler
  const client = await page.target().createCDPSession();
  await client.send('Profiler.enable');
  await client.send('Profiler.setSamplingInterval', { interval: 200 }); // 0.2ms
  await client.send('Profiler.start');
  await sleep(4000);
  const { profile } = await client.send('Profiler.stop');

  // 聚合 self time by function
  const byId = new Map();
  for (const node of profile.nodes) byId.set(node.id, node);
  const samples = profile.samples || [];
  const timeDeltas = profile.timeDeltas || [];
  const selfUs = new Map();
  for (let i = 0; i < samples.length; i++) {
    const node = byId.get(samples[i]);
    if (!node) continue;
    const cf = node.callFrame || {};
    const name = (cf.functionName || '(anonymous)') + ' @' + ((cf.url || '').split('/').pop() || '') + ':' + (cf.lineNumber + 1);
    const dt = (timeDeltas[i] || 0) / 1000; // us -> ms
    selfUs.set(name, (selfUs.get(name) || 0) + dt);
  }
  const total = Array.from(selfUs.values()).reduce((a, b) => a + b, 0);
  const top = Array.from(selfUs.entries()).sort((a, b) => b[1] - a[1]).slice(0, 25);
  console.log(`\n===== CPU Profile: dpr=${DPR} players=${NPLAYERS} bullets=${NBULLETS} fx=${NFX} (4s采样) =====`);
  console.log('total sampled ms:', total.toFixed(1));
  for (const [name, ms] of top) {
    console.log((ms / total * 100).toFixed(2).padStart(6) + '%  ' + ms.toFixed(1).padStart(7) + 'ms  ' + name);
  }

  await browser.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
