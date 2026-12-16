/**
 * 真实浏览器帧率测量：加载线上游戏页面，注入 N 个模拟玩家快照，测量 requestAnimationFrame 帧间隔。
 */
'use strict';
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.URL || 'http://106.13.214.171:8080';
const OVERRIDE = process.env.RENDER_JS || ''; // 本地 render.js 路径，用于对比优化效果

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction("window.__tankDebug && window.__tankDebug.state && window.__tankDebug.state.renderer", { timeout: 15000 });

  if (OVERRIDE) {
    const code = fs.readFileSync(OVERRIDE, 'utf8');
    // 替换全局渲染器/小地图构造函数，再用新代码重建实例
    await page.evaluate((code) => {
      const S = window.__tankDebug.state;
      const mapCfg = S.config.mapConfig, gameCfg = S.config.gameConfig;
      // 用 eval 在全局作用域重定义（IIFE 挂到 window）
      (0, eval)(code);
      S.renderer = new window.TankRenderer(document.getElementById('game'), mapCfg, gameCfg);
      S.minimap = new window.TankMinimap(document.getElementById('minimap'), mapCfg);
    }, code);
    console.log('[已注入本地 render.js 覆盖]');
  }

  for (const n of [1, 3, 6, 10]) {
    const result = await page.evaluate(async (n) => {
      const S = window.__tankDebug.state;
      function makeSnap(tick) {
        const players = [];
        for (let i = 0; i < n; i++) {
          players.push({
            playerId: 'P' + i, nickname: '玩家' + i,
            x: 3000 + (i % 3) * 200, y: 3000 + Math.floor(i / 3) * 200,
            aimAngle: i * 0.7, health: 3, maxHealth: 3, kills: 0, deaths: 0, alive: true,
            survivalMs: 1000, sprint: i % 2 === 0, velX: 150, velY: 80,
            phased: i % 4 === 0, shield: i % 3 === 0 ? 1 : 0, spreading: i % 5 === 0,
            rapid: i % 6 === 0, bursting: i % 7 === 0,
          });
        }
        const bullets = [];
        for (let i = 0; i < n * 5; i++) {
          bullets.push({ bulletId: 'B' + i, ownerId: 'P' + (i % n), x: 3000 + i * 3, y: 3000 + i * 2,
            angle: 0, velocityX: 300, velocityY: 200, bounceCount: i % 3 });
        }
        const pickups = [];
        const types = ['bounce','phase','heal','shield','spread','rapid','health','burst'];
        for (let i = 0; i < 8; i++) pickups.push({ pickupId: 'U' + i, type: types[i], x: 2000 + i * 100, y: 2000 + i * 120 });
        return { serverTick: tick, players, bullets, shells: [], pickups };
      }
      let tick = 0;
      S.authed = true; S.joined = true; S.myId = 'P0';
      const first = makeSnap(++tick);
      S.currSnap = first; S.currAt = performance.now();
      const injector = setInterval(() => {
        S.prevSnap = S.currSnap; S.prevAt = S.currAt;
        S.currSnap = makeSnap(++tick); S.currAt = performance.now();
        // 模拟真实场景：每个玩家持续产生的火花特效（撞墙/命中），这是场景关键
        if (!window.__fxOn) return;
        const now = performance.now();
        for (let i = 0; i < n; i++) {
          for (let k = 0; k < 3; k++) {
            S.fx.push({ kind: 'spark', x: 2900 + Math.random()*400, y: 2900 + Math.random()*400, born: now, duration: 300 });
          }
        }
      }, 33);
      const frames = [];
      await new Promise(resolve => {
        let count = 0, last = performance.now();
        function measure(now) {
          if (count > 0) frames.push(now - last);
          last = now; count++;
          if (count < 120) requestAnimationFrame(measure); else resolve();
        }
        requestAnimationFrame(measure);
      });
      clearInterval(injector);
      const sorted = frames.slice().sort((a,b)=>a-b);
      const avg = frames.reduce((a,b)=>a+b,0)/frames.length;
      return { avg: +avg.toFixed(2), p95: +sorted[Math.floor(sorted.length*0.95)].toFixed(2), max: +sorted[sorted.length-1].toFixed(2), fps: +(1000/avg).toFixed(1) };
    }, n);
    console.log(`players=${n}: avg=${result.avg}ms (${result.fps}fps) p95=${result.p95}ms max=${result.max}ms`);
  }
  await browser.close();
  process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
