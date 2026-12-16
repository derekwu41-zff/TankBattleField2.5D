'use strict';
// 真实运行时主线程剖析：让页面真实加入游戏，采集 5s 内 CDP Performance metrics 差值，
// 并统计 rAF 帧间隔。看主线程时间花在 Script 还是 Layout/RecalcStyle。
// HACK_DOM=1 时注入"脏检查版 updateHud"，对比优化效果。
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = process.env.URL || 'http://106.13.214.171:8080';
const DPR = Number(process.env.DPR || 1);
const SECS = Number(process.env.SECS || 5);
const HACK_DOM = process.env.HACK_DOM === '1';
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

  // 可选：拦截请求，用本地新版文件替换，保证只有一份渲染循环
  if (process.env.LOCAL_WEB) {
    const fs = require('fs');
    const path = require('path');
    await page.setRequestInterception(true);
    page.on('request', req => {
      const u = req.url();
      const m = u.match(/\/js\/(game|render)\.js$/);
      if (m) {
        const p = path.join(process.env.LOCAL_WEB, 'js', m[1] + '.js');
        if (fs.existsSync(p)) {
          return req.respond({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(p) });
        }
      }
      req.continue();
    });
  }
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction("window.__tankDebug && window.__tankDebug.state && window.__tankDebug.state.renderer", { timeout: 15000 });

  // 截断网络，直接注入"已加入"状态 + 丰富快照，让真实 loop() 跑完整渲染+HUD
  await page.evaluate(() => {
    const S = window.__tankDebug.state;
    S.net.onMessage = function () {};
    S.authed = true; S.joined = true; S.myId = 'P0';
    const now = performance.now(), nowMs = Date.now();
    const players = [];
    for (let i = 0; i < 3; i++) players.push({
      playerId: 'P' + i, nickname: '玩家' + i,
      x: 3000 + i * 120 - 120, y: 3000, velX: 60, velY: -40, aimAngle: 0.6, sprint: false,
      health: 10, maxHealth: 10, alive: true, kills: i, deaths: 0, survivalMs: 120000,
      bonusBounces: 2, maxBounces: 3, shield: 1,
      spreading: true, spreadUntil: nowMs + 60000,
      rapid: true, rapidUntil: nowMs + 60000,
      bursting: true, burstUntil: nowMs + 60000, phased: false, phaseUntil: 0
    });
    const bullets = [];
    for (let i = 0; i < 20; i++) bullets.push({ bulletId: 'B' + i, x: 2900 + (i * 37) % 400, y: 2900 + (i * 53) % 400 });
    const snap = { players, bullets, pickups: [], serverTick: 1 };
    S.currSnap = snap; S.prevSnap = snap; S.currAt = now; S.prevAt = now - 33;
    // 显示 HUD，否则 updateHud 操作 hidden 元素可能被优化
    ['hud','tip'].forEach(id => { const e = document.getElementById(id); if (e) e.classList.remove('hidden'); });
  });
  await sleep(500);

  // 可选：注入脏检查版 updateHud（在页面内 monkey-patch 需要拿到闭包函数，不可行）
  // 改为：直接 patch DOM 元素的 setter 统计写入次数与强制布局次数
  await page.evaluate(() => {
    window.__domWrites = 0; window.__rafGaps = []; window.__lastRaf = 0;
    // 统计 textContent / style 写入次数
    var proto = Object.getOwnPropertyDescriptor(Node.prototype, 'textContent') ? Node.prototype : Element.prototype;
    const tcDesc = Object.getOwnPropertyDescriptor(proto, 'textContent');
    if (tcDesc && tcDesc.set) Object.defineProperty(proto, 'textContent', {
      get: tcDesc.get,
      set: function (v) { window.__domWrites++; return tcDesc.set.call(this, v); },
      configurable: true
    });
    function raf(ts) {
      if (window.__lastRaf) window.__rafGaps.push(ts - window.__lastRaf);
      window.__lastRaf = ts;
      requestAnimationFrame(raf);
    }
    requestAnimationFrame(raf);
  });

  const client = await page.target().createCDPSession();
  await client.send('Performance.enable');
  const m0 = await client.send('Performance.getMetrics');
  const get = (m, n) => (m.metrics.find(x => x.name === n) || { value: 0 }).value;
  const t0 = Date.now();
  const w0 = await page.evaluate(() => window.__domWrites);
  await page.evaluate(() => { window.__rafGaps.length = 0; });
  await sleep(SECS * 1000);
  const m1 = await client.send('Performance.getMetrics');
  const dtSec = (Date.now() - t0) / 1000;
  const w1 = await page.evaluate(() => window.__domWrites);
  const gaps = await page.evaluate(() => window.__rafGaps.slice());

  const d = (n) => (get(m1, n) - get(m0, n));
  const avgGap = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
  const p95 = gaps.length ? gaps.slice().sort((a, b) => a - b)[Math.floor(gaps.length * 0.95)] : 0;
  const over20 = gaps.filter(g => g > 20).length;

  console.log(`\n===== 主线程实测 dpr=${DPR} ${dtSec.toFixed(1)}s (真实联机) =====`);
  console.log('ScriptDuration:   ' + d('ScriptDuration').toFixed(3) + 's  (' + (d('ScriptDuration') / dtSec * 100).toFixed(1) + '% 主线程)');
  console.log('LayoutDuration:   ' + d('LayoutDuration').toFixed(3) + 's');
  console.log('RecalcStyleDur:   ' + d('RecalcStyleDuration').toFixed(3) + 's');
  console.log('TaskDuration:     ' + d('TaskDuration').toFixed(3) + 's');
  console.log('LayoutCount:      ' + d('LayoutCount'));
  console.log('RecalcStyleCount: ' + d('RecalcStyleCount'));
  console.log('DOM textContent写入: ' + (w1 - w0) + ' 次  (' + ((w1 - w0) / dtSec).toFixed(0) + '/s)');
  console.log('rAF 帧数:         ' + gaps.length + '  平均间隔 ' + avgGap.toFixed(1) + 'ms  p95 ' + p95.toFixed(1) + 'ms  >20ms帧 ' + over20);
  if (errors.length) console.log('页面错误:', errors.slice(0, 5).join(' | '));
  await browser.close();
})().catch(e => { console.error('ERR', e.message); process.exit(1); });
