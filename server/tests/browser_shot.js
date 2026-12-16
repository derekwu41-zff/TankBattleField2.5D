/** 截图对比：加载游戏页，注入模拟快照，截主画面与小地图。 */
'use strict';
const fs = require('fs');
const puppeteer = require('puppeteer-core');
const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const URL = 'http://106.13.214.171:8080';
const OUT = process.env.OUT || 'D:/AIAgent/workBuddy/2026-12-14-13-46-21/deploy_tools/shot.png';
const OVERRIDE = process.env.RENDER_JS || '';

(async () => {
  const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const page = await browser.newPage();
  await page.setViewport({ width: 1280, height: 720 });
  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction("window.__tankDebug && window.__tankDebug.state && window.__tankDebug.state.renderer", { timeout: 15000 });
  if (OVERRIDE) {
    const code = fs.readFileSync(OVERRIDE, 'utf8');
    await page.evaluate((code) => {
      const S = window.__tankDebug.state;
      (0, eval)(code);
      S.renderer = new window.TankRenderer(document.getElementById('game'), S.config.mapConfig, S.config.gameConfig);
      S.minimap = new window.TankMinimap(document.getElementById('minimap'), S.config.mapConfig);
    }, code);
  }
  await page.evaluate(() => {
    const S = window.__tankDebug.state;
    const types = ['bounce','phase','heal','shield','spread','rapid','health','burst'];
    const players = [];
    for (let i = 0; i < 4; i++) players.push({
      playerId: 'P'+i, nickname: '玩家'+i, x: 3000+(i%2)*180, y: 3000+Math.floor(i/2)*180,
      aimAngle: i*0.9, health: 3, maxHealth: 3, alive: true, velX: i%2?160:0, velY: 80,
      sprint: i===0, phased: i===1, shield: i===2?2:0, spreading: i===3, rapid: false, bursting: i===0
    });
    const bullets = [];
    for (let i=0;i<12;i++) bullets.push({bulletId:'B'+i,ownerId:'P'+(i%4),x:2960+i*8,y:2960+i*6,angle:0,velocityX:300,velocityY:200,bounceCount:i%3});
    const pickups=[]; for(let i=0;i<8;i++)pickups.push({pickupId:'U'+i,type:types[i],x:2600+i*90,y:2600+i*110});
    const snap={serverTick:1,players,bullets,shells:[],pickups};
    S.authed=true;S.joined=true;S.myId='P0';S.prevSnap=snap;S.currSnap=snap;S.currAt=performance.now();S.prevAt=S.currAt-33;
    document.getElementById('lobby').style.display='none';
    document.getElementById('hud').classList.remove('hidden');
    S.renderer.render(S.renderer ? snap : snap);
    const now = performance.now();
    const fx = [
      { kind:'spark', x:3050, y:3050, born:now-100, duration:300 },
      { kind:'spark', x:3100, y:3000, born:now-200, duration:300 },
      { kind:'boom', x:2850, y:3200, radius:100, born:now-250, duration:620 },
      { kind:'launch', fromX:2800, fromY:2800, toX:2900, toY:2950, born:now-300, duration:600 }
    ];
    S.renderer.render(Object.assign({},snap,{myId:'P0',pickups,nowPerf:now,fx:fx}));
    S.minimap.render(players[0], pickups);
  });
  await page.screenshot({ path: OUT });
  console.log('saved', OUT);
  await browser.close();
  process.exit(0);
})().catch(e => { console.error('ERR', e); process.exit(1); });
