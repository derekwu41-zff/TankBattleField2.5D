/* 渲染层：Canvas 2D 绘制地图、坦克、子弹、相机跟随、插值。依据 tank.txt V1.1 §5/§6/§12 */
(function (global) {
  'use strict';

  var COLORS = {
    bg: '#f3f1ea',
    wall: '#1b1e23',
    self: '#e8941d',
    selfDark: '#c4760e',
    enemy: '#3a6ea5',
    enemyDark: '#274b73',
    bullet: '#ffb02e',
    bulletGlow: 'rgba(255,176,46,.35)',
    bulletBounced: '#e53935',
    bulletBouncedGlow: 'rgba(229,57,53,.35)',
    pickupBounce: '#2e7d32',
    pickupBounceGlow: 'rgba(46,125,50,.14)',
    pickupPhase: '#00838f',
    pickupPhaseGlow: 'rgba(0,131,143,.16)',
    pickupHeal: '#c62828',
    pickupHealGlow: 'rgba(198,40,40,.16)',
    pickupShield: '#1565c0',
    pickupShieldGlow: 'rgba(21,101,192,.16)',
    pickupSpread: '#7b1fa2',
    pickupSpreadGlow: 'rgba(123,31,162,.16)',
    pickupRapid: '#ef6c00',
    pickupRapidGlow: 'rgba(239,108,0,.16)',
    pickupHealth: '#388e3c',
    pickupHealthGlow: 'rgba(56,142,60,.16)',
    pickupBurst: '#4527a0',
    pickupBurstGlow: 'rgba(69,39,160,.16)',
    pickupGiant: '#d84315',
    pickupGiantGlow: 'rgba(216,67,21,.18)',
    shield: '#42a5f5',
    phased: '#00acc1',
    spreading: '#ce93d8',
    rapid: '#ffb74d',
    bursting: '#b39ddb',
    dead: '#9a9a9a',
    gridLine: '#e7e4da'
  };

  // 生成一张 128×128 的径向光晕贴纸（中心→边缘），供火花/爆炸绘制时缩放复用。
  function makeGlowSprite(stops) {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var g = c.getContext('2d');
    var grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    for (var i = 0; i < stops.length; i++) grad.addColorStop(stops[i][0], stops[i][1]);
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
    return c;
  }

  function Renderer(canvas, mapConfig, gameConfig) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mapConfig = mapConfig;
    this.gameConfig = gameConfig;
    this.width = 0;
    this.height = 0;
    this.screenW = 0;
    this.screenH = 0;
    this.zoom = 1;
    this.dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.camera = { x: 3000, y: 3000 };
    this._camInit = false;
    // 打击感：震屏、受击红闪、炮管后坐力（纯视觉，零服务端负担）
    this._shake = { mag: 0, until: 0, dur: 1 };
    this._damageFlashUntil = 0;
    this._damageFlashDur = 300;
    this._recoil = Object.create(null);
    // 性能：预渲染光晕精灵。火花/爆炸每帧 createRadialGradient 是最高频的 Canvas 开销，
    // 改为一次性生成两张贴纸，绘制时 drawImage + globalAlpha 控制淡出，视觉一致。
    this._sparkGlow = makeGlowSprite([
      [0, 'rgba(255,245,200,0.95)'], [0.45, 'rgba(255,170,50,0.7)'], [1, 'rgba(229,87,32,0)']
    ]);
    this._boomGlow = makeGlowSprite([
      [0, 'rgba(255,240,180,0.9)'], [0.4, 'rgba(255,140,40,0.55)'], [1, 'rgba(229,57,53,0)']
    ]);
    this.resize();
    var self = this;
    global.addEventListener('resize', function () { self.resize(); });
    global.addEventListener('orientationchange', function () {
      setTimeout(function () { self.resize(); }, 120);
    });
  }

  // 根据视口与设备形态计算地图/坦克缩放比例：
  // 桌面大屏保持 1.0；手机/小屏端按短边自适应缩小，使坦克大小与可视地图范围协调。
  Renderer.prototype._calcZoom = function (sw, sh) {
    var shortSide = Math.min(sw, sh);
    var isMobile = document.body && document.body.classList.contains('is-mobile');
    if (!isMobile && shortSide >= 720) return 1;
    var z = shortSide / 680;
    return Math.max(0.54, Math.min(0.92, z));
  };

  Renderer.prototype.resize = function () {
    this.dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.screenW = global.innerWidth;
    this.screenH = global.innerHeight;
    this.zoom = this._calcZoom(this.screenW, this.screenH);
    // 逻辑视口宽高（世界单位）：所有绘制、边界钳制、视口裁剪自动随 zoom 适配
    this.width = this.screenW / this.zoom;
    this.height = this.screenH / this.zoom;
    this.canvas.width = Math.floor(this.screenW * this.dpr);
    this.canvas.height = Math.floor(this.screenH * this.dpr);
    this.canvas.style.width = this.screenW + 'px';
    this.canvas.style.height = this.screenH + 'px';
    this.ctx.setTransform(this.dpr * this.zoom, 0, 0, this.dpr * this.zoom, 0, 0);
  };

  // 屏幕 CSS 坐标 -> 世界坐标（兼容手机端 zoom 缩放）
  Renderer.prototype.screenToWorld = function (sx, sy) {
    return {
      x: (sx - this.screenW / 2) / this.zoom + this.camera.x,
      y: (sy - this.screenH / 2) / this.zoom + this.camera.y
    };
  };

  Renderer.prototype.triggerShake = function (mag, durMs) {
    var now = performance.now();
    durMs = durMs || 200;
    if (mag >= this._shake.mag || now >= this._shake.until) {
      this._shake.mag = mag;
      this._shake.dur = durMs;
      this._shake.until = now + durMs;
    }
  };

  Renderer.prototype.triggerDamageFlash = function (durMs) {
    this._damageFlashDur = durMs || 280;
    this._damageFlashUntil = performance.now() + this._damageFlashDur;
  };

  Renderer.prototype.triggerRecoil = function (playerId) {
    if (!playerId) return;
    this._recoil[playerId] = performance.now() + 140;
  };

  // 相机跟随自己，并钳制在地图边界内（文档 §6：不显示地图外无效区域）
  Renderer.prototype.updateCamera = function (selfPlayer, snapAll, alpha, frameDt) {
    if (!selfPlayer) return;
    var halfW = this.width / 2;
    var halfH = this.height / 2;
    var mapW = this.mapConfig.map.width;
    var mapH = this.mapConfig.map.height;
    var targetX = selfPlayer.x;
    var targetY = selfPlayer.y;
    // 平滑跟随（轻微，不影响操作手感）
    // V22：系数按帧间隔换算，与刷新率无关（原固定 0.28/帧，在 60/144Hz 屏或掉帧时跟随速度不一致，造成抖动）
    var k = 1 - Math.pow(1 - 0.28, (frameDt || 16.7) / 16.7);
    if (!this._camInit) {
      this.camera.x = targetX;
      this.camera.y = targetY;
      this._camInit = true;
    } else {
      this.camera.x += (targetX - this.camera.x) * k;
      this.camera.y += (targetY - this.camera.y) * k;
    }
    var minX = halfW, maxX = mapW - halfW;
    var minY = halfH, maxY = mapH - halfH;
    this.camera.x = minX > maxX ? mapW / 2 : Math.max(minX, Math.min(maxX, this.camera.x));
    this.camera.y = minY > maxY ? mapH / 2 : Math.max(minY, Math.min(maxY, this.camera.y));
  };

  Renderer.prototype._sx = function (wx) { return wx - this.camera.x + this.width / 2; };
  Renderer.prototype._sy = function (wy) { return wy - this.camera.y + this.height / 2; };

  Renderer.prototype.render = function (state) {
    var ctx = this.ctx;
    var now = state.nowPerf || performance.now();
    ctx.save();
    ctx.fillStyle = COLORS.bg;
    ctx.fillRect(0, 0, this.width, this.height);

    // 轻度震屏（受击 / 高射炮近距离爆炸）
    if (now < this._shake.until && this._shake.mag > 0.1) {
      var sr = (this._shake.until - now) / this._shake.dur;
      var amp = this._shake.mag * sr;
      ctx.translate((Math.random() * 2 - 1) * amp, (Math.random() * 2 - 1) * amp);
    }

    // 掉帧降级：网格是纯装饰，低画质档跳过（玩法元素：墙/机关/道具/子弹/玩家/特效全部保留）
    if (!state.lowQuality) this._drawGrid();
    if (state.iceZones) this._drawIceZones(state.iceZones);
    if (state.mudZones) this._drawMudZones(state.mudZones);
    if (state.frenzyZone) this._drawFrenzyZone(state.frenzyZone, now);
    if (state.boostPads) this._drawBoostPads(state.boostPads, now);
    if (state.portals) this._drawPortals(state.portals, now);
    this._drawWalls(state.brokenWalls, now);
    if (state.laserGates) this._drawLaserGates(state.laserGates, now);
    if (state.crates) this._drawCrates(state.crates);
    if (state.barrels) this._drawBarrels(state.barrels);
    if (state.mines) this._drawMines(state.mines, state.myId, state.players);
    this._drawPickups(state.pickups, now);
    if (state.airdrop) this._drawAirdrop(state.airdrop, now);
    this._drawBullets(state.bullets);
    this._drawPlayers(state.players, state.myId, now, state.bountyMap, state.bushes, state.profiles, state.nemesisId, state.emotes, state.invulnMap, state.statusMap);
    if (state.bushes) this._drawBushes(state.bushes);
    if (state.fx) this._drawFx(state.fx, now);

    ctx.restore();

    // 受击屏幕边缘红光微闪
    if (now < this._damageFlashUntil) {
      var a = ((this._damageFlashUntil - now) / this._damageFlashDur) * 0.34;
      ctx.save();
      var g = ctx.createRadialGradient(
        this.width / 2, this.height / 2, Math.min(this.width, this.height) * 0.25,
        this.width / 2, this.height / 2, Math.max(this.width, this.height) * 0.65
      );
      g.addColorStop(0, 'rgba(229,57,53,0)');
      g.addColorStop(1, 'rgba(229,57,53,' + a.toFixed(3) + ')');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.restore();
    }
  };

  Renderer.prototype._drawGrid = function () {
    var ctx = this.ctx;
    var step = 120;
    var startX = this.camera.x - this.width / 2;
    var startY = this.camera.y - this.height / 2;
    ctx.strokeStyle = COLORS.gridLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    var firstX = Math.floor(startX / step) * step;
    for (var x = firstX; x <= startX + this.width; x += step) {
      var sx = this._sx(x);
      ctx.moveTo(sx, 0); ctx.lineTo(sx, this.height);
    }
    var firstY = Math.floor(startY / step) * step;
    for (var y = firstY; y <= startY + this.height; y += step) {
      var sy = this._sy(y);
      ctx.moveTo(0, sy); ctx.lineTo(this.width, sy);
    }
    ctx.stroke();
  };

  Renderer.prototype._drawWalls = function (brokenWalls, now) {
    var ctx = this.ctx;
    var pad = 80;
    var left = this.camera.x - this.width / 2 - pad;
    var right = this.camera.x + this.width / 2 + pad;
    var top = this.camera.y - this.height / 2 - pad;
    var bottom = this.camera.y + this.height / 2 + pad;
    var walls = this.mapConfig.walls;
    ctx.strokeStyle = COLORS.wall;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    // 性能：按线宽分组批量 stroke。墙厚度只有少数几种（边界 60 / 内墙 10），
    // 把每面墙一次 stroke 降到每个厚度一次 stroke，显著减少 Canvas 状态切换。
    var groups = this._wallGroups;
    if (!groups) {
      groups = this._wallGroups = Object.create(null);
      for (var g = 0; g < walls.length; g++) {
        var t = walls[g].thickness;
        (groups[t] || (groups[t] = [])).push(walls[g]);
      }
    }
    var brokenList = null;
    for (var tw in groups) {
      var list = groups[tw];
      var started = false;
      ctx.lineWidth = +tw;
      ctx.beginPath();
      for (var i = 0; i < list.length; i++) {
        var w = list[i];
        var minX = Math.min(w.startX, w.endX) - w.thickness;
        var maxX = Math.max(w.startX, w.endX) + w.thickness;
        var minY = Math.min(w.startY, w.endY) - w.thickness;
        var maxY = Math.max(w.startY, w.endY) + w.thickness;
        if (maxX < left || minX > right || maxY < top || minY > bottom) continue;
        if (brokenWalls && brokenWalls[w.id] && brokenWalls[w.id] > now) {
          if (!brokenList) brokenList = [];
          brokenList.push(w);
          continue;
        }
        ctx.moveTo(this._sx(w.startX), this._sy(w.startY));
        ctx.lineTo(this._sx(w.endX), this._sy(w.endY));
        started = true;
      }
      if (started) ctx.stroke();
    }
    // 绘制被炸毁的内墙残垣底痕；最后 2.5 秒闪烁虚线提示即将复原
    if (brokenList) {
      ctx.save();
      ctx.lineCap = 'round';
      for (var bi = 0; bi < brokenList.length; bi++) {
        var bw = brokenList[bi];
        var rem = brokenWalls[bw.id] - now;
        ctx.beginPath();
        ctx.moveTo(this._sx(bw.startX), this._sy(bw.startY));
        ctx.lineTo(this._sx(bw.endX), this._sy(bw.endY));
        if (rem <= 2500) {
          var blink = 0.35 + 0.5 * Math.abs(Math.sin(now * 0.015));
          ctx.setLineDash([8, 6]);
          ctx.lineWidth = bw.thickness * 0.85;
          ctx.strokeStyle = 'rgba(200,30,30,' + blink.toFixed(2) + ')';
        } else {
          ctx.setLineDash([4, 8]);
          ctx.lineWidth = bw.thickness * 0.55;
          ctx.strokeStyle = 'rgba(120,115,105,0.22)';
        }
        ctx.stroke();
      }
      ctx.restore();
    }
  };

  /** 冰面漂移区：清透冰蓝光泽地板 */
  Renderer.prototype._drawIceZones = function (zones) {
    var ctx = this.ctx;
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i];
      var x = this._sx(z.x), y = this._sy(z.y);
      if (x < -z.r - 30 || x > this.width + z.r + 30 || y < -z.r - 30 || y > this.height + z.r + 30) continue;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, z.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(186,230,253,0.45)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(14,165,233,0.45)';
      ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(x - z.r * 0.45, y - z.r * 0.25); ctx.lineTo(x + z.r * 0.15, y - z.r * 0.55);
      ctx.moveTo(x - z.r * 0.2, y + z.r * 0.35); ctx.lineTo(x + z.r * 0.42, y + z.r * 0.05);
      ctx.stroke();
      ctx.restore();
    }
  };

  /** 泥沼减速区：深褐纹理泥地 */
  Renderer.prototype._drawMudZones = function (zones) {
    var ctx = this.ctx;
    for (var i = 0; i < zones.length; i++) {
      var z = zones[i];
      var x = this._sx(z.x), y = this._sy(z.y);
      if (x < -z.r - 30 || x > this.width + z.r + 30 || y < -z.r - 30 || y > this.height + z.r + 30) continue;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, z.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(120,85,54,0.28)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = 'rgba(92,64,40,0.45)';
      ctx.stroke();
      ctx.restore();
    }
  };

  /** 定时开合激光门：两端发射柱 + 红灯激光束 / 绿灯通行 */
  Renderer.prototype._drawLaserGates = function (gates, now) {
    var ctx = this.ctx;
    var flick = 0.72 + 0.28 * Math.sin(now * 0.025);
    for (var i = 0; i < gates.length; i++) {
      var g = gates[i];
      var x1 = this._sx(g.startX), y1 = this._sy(g.startY);
      var x2 = this._sx(g.endX), y2 = this._sy(g.endY);
      if (Math.max(x1, x2) < -40 || Math.min(x1, x2) > this.width + 40 ||
          Math.max(y1, y2) < -40 || Math.min(y1, y2) > this.height + 40) continue;
      ctx.save();
      if (g.active) {
        ctx.strokeStyle = 'rgba(239,68,68,' + (0.35 * flick).toFixed(2) + ')';
        ctx.lineWidth = 14;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.strokeStyle = 'rgba(220,38,38,' + flick.toFixed(2) + ')';
        ctx.lineWidth = 4.5;
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
      } else {
        ctx.strokeStyle = 'rgba(34,197,94,0.32)';
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 6]);
        ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
        ctx.setLineDash([]);
      }
      // 两端发射柱
      var col = g.active ? '#dc2626' : '#16a34a';
      ctx.fillStyle = '#1f2937';
      ctx.beginPath(); ctx.arc(x1, y1, 8, 0, Math.PI * 2); ctx.arc(x2, y2, 8, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = col;
      ctx.beginPath(); ctx.arc(x1, y1, 4, 0, Math.PI * 2); ctx.arc(x2, y2, 4, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  };

  /** 连锁爆炸油桶：鲜红危险圆桶 + 黄色警示环 */
  Renderer.prototype._drawBarrels = function (barrels) {
    var ctx = this.ctx;
    for (var i = 0; i < barrels.length; i++) {
      var br = barrels[i];
      var x = this._sx(br.x), y = this._sy(br.y);
      if (x < -40 || x > this.width + 40 || y < -40 || y > this.height + 40) continue;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, br.r, 0, Math.PI * 2);
      ctx.fillStyle = '#dc2626';
      ctx.fill();
      ctx.lineWidth = 2.5;
      ctx.strokeStyle = '#7f1d1d';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, br.r * 0.62, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#fde047';
      ctx.stroke();
      ctx.font = '900 12px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#fff';
      ctx.fillText('爆', x, y + 0.5);
      ctx.restore();
    }
  };

  /** 限时狂暴积分圈：脉动红色能量大圈 + 剩余秒数 */
  Renderer.prototype._drawFrenzyZone = function (fz, now) {
    var ctx = this.ctx;
    var x = this._sx(fz.x), y = this._sy(fz.y);
    if (x < -fz.r - 40 || x > this.width + fz.r + 40 || y < -fz.r - 40 || y > this.height + fz.r + 40) return;
    var pulse = (Math.sin(now * 0.005) + 1) * 0.5;
    var rem = Math.max(0, Math.ceil((fz.endAt - now) / 1000));
    ctx.save();
    ctx.beginPath();
    ctx.arc(x, y, fz.r, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(229,57,53,' + (0.06 + pulse * 0.06).toFixed(3) + ')';
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.setLineDash([12, 8]);
    ctx.strokeStyle = 'rgba(211,47,47,' + (0.55 + pulse * 0.35).toFixed(2) + ')';
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.font = '900 14px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(198,40,40,0.82)';
    ctx.fillText('🔥 狂暴双倍区 · ' + rem + 's', x, y - fz.r + 22);
    ctx.restore();
  };

  /** 成对双向传送门：旋转漩涡光环 */
  Renderer.prototype._drawPortals = function (portals, now) {
    var ctx = this.ctx;
    for (var i = 0; i < portals.length; i++) {
      var pt = portals[i];
      var x = this._sx(pt.x), y = this._sy(pt.y);
      if (x < -60 || x > this.width + 60 || y < -60 || y > this.height + 60) continue;
      ctx.save();
      ctx.translate(x, y);
      ctx.beginPath();
      ctx.arc(0, 0, pt.r, 0, Math.PI * 2);
      ctx.fillStyle = pt.pair === 0 ? 'rgba(41,182,246,0.18)' : 'rgba(171,71,188,0.18)';
      ctx.fill();
      ctx.rotate(now * 0.003 * (pt.pair === 0 ? 1 : -1));
      ctx.lineWidth = 3;
      ctx.setLineDash([10, 6]);
      ctx.strokeStyle = pt.color || '#29b6f6';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(0, 0, pt.r * 0.55, 0, Math.PI * 2);
      ctx.lineWidth = 2;
      ctx.setLineDash([6, 5]);
      ctx.stroke();
      ctx.restore();
    }
  };

  /** 加速带：发光青色圆台 + 脉动快进双箭头 */
  Renderer.prototype._drawBoostPads = function (pads, now) {
    var ctx = this.ctx;
    var pulse = (Math.sin(now * 0.006) + 1) * 0.5;
    for (var i = 0; i < pads.length; i++) {
      var bp = pads[i];
      var x = this._sx(bp.x), y = this._sy(bp.y);
      if (x < -80 || x > this.width + 80 || y < -80 || y > this.height + 80) continue;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, bp.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(0,188,212,' + (0.12 + pulse * 0.1).toFixed(2) + ')';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.setLineDash([7, 5]);
      ctx.strokeStyle = 'rgba(0,151,167,.65)';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '900 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(0,131,143,' + (0.55 + pulse * 0.35).toFixed(2) + ')';
      ctx.fillText('⚡⚡', x, y);
      ctx.restore();
    }
  };

  /** 可破坏木箱：木纹方块 + X 字加固条 + 受损血条 */
  Renderer.prototype._drawCrates = function (crates) {
    var ctx = this.ctx;
    for (var i = 0; i < crates.length; i++) {
      var cr = crates[i];
      if (!cr || cr.hp <= 0) continue;
      var x = this._sx(cr.x), y = this._sy(cr.y);
      if (x < -60 || x > this.width + 60 || y < -60 || y > this.height + 60) continue;
      var sz = cr.r * 1.85;
      ctx.save();
      ctx.fillStyle = '#c98a4b';
      ctx.strokeStyle = '#6d4c2f';
      ctx.lineWidth = 2.5;
      ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
      ctx.strokeRect(x - sz / 2, y - sz / 2, sz, sz);
      ctx.beginPath();
      ctx.moveTo(x - sz / 2 + 4, y - sz / 2 + 4); ctx.lineTo(x + sz / 2 - 4, y + sz / 2 - 4);
      ctx.moveTo(x + sz / 2 - 4, y - sz / 2 + 4); ctx.lineTo(x - sz / 2 + 4, y + sz / 2 - 4);
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#8d623b';
      ctx.stroke();
      if (cr.hp < cr.maxHp) {
        ctx.fillStyle = 'rgba(0,0,0,.22)';
        ctx.fillRect(x - sz / 2, y - sz / 2 - 8, sz, 4);
        ctx.fillStyle = '#ff8f00';
        ctx.fillRect(x - sz / 2, y - sz / 2 - 8, sz * (cr.hp / cr.maxHp), 4);
      }
      ctx.restore();
    }
  };

  /** 草丛隐身区：画在坦克之上，半透明翠绿灌木丛 */
  Renderer.prototype._drawBushes = function (bushes) {
    var ctx = this.ctx;
    for (var i = 0; i < bushes.length; i++) {
      var bs = bushes[i];
      var x = this._sx(bs.x), y = this._sy(bs.y);
      if (x < -bs.r - 30 || x > this.width + bs.r + 30 || y < -bs.r - 30 || y > this.height + bs.r + 30) continue;
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, bs.r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(56,142,60,0.34)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = 'rgba(46,125,50,0.52)';
      ctx.stroke();
      // 内部几朵深浅叶片圆斑，更有草丛立体感
      ctx.fillStyle = 'rgba(76,175,80,0.28)';
      ctx.beginPath(); ctx.arc(x - bs.r * 0.3, y - bs.r * 0.2, bs.r * 0.45, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x + bs.r * 0.28, y + bs.r * 0.22, bs.r * 0.42, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }
  };

  function inWhichBush(px, py, bushes) {
    if (!bushes || !bushes.length) return -1;
    for (var i = 0; i < bushes.length; i++) {
      var b = bushes[i];
      var dx = px - b.x, dy = py - b.y;
      if (dx * dx + dy * dy <= b.r * b.r) return i;
    }
    return -1;
  }

  var SKIN_PALETTE = {
    amber:    { main: '#e8941d', dark: '#c4760e' },
    crimson:  { main: '#e53935', dark: '#9a0007' },
    emerald:  { main: '#2e7d32', dark: '#1b5e20' },
    cobalt:   { main: '#1e88e5', dark: '#0d47a1' },
    violet:   { main: '#8e24aa', dark: '#4a148c' },
    obsidian: { main: '#455a64', dark: '#1c313a' }
  };

  /** 地雷陷阱：施放者半透明清晰可见，敌方仅在靠近 120px 内隐约可见 */
  Renderer.prototype._drawMines = function (mines, myId, players) {
    if (!mines || !mines.length) return;
    var ctx = this.ctx;
    var me = null;
    for (var m = 0; m < players.length; m++) {
      if (players[m].playerId === myId) { me = players[m]; break; }
    }
    for (var i = 0; i < mines.length; i++) {
      var mn = mines[i];
      var isMine = mn.ownerId === myId;
      if (!isMine && me && Math.hypot(mn.x - me.x, mn.y - me.y) > 120) continue;
      var x = this._sx(mn.x), y = this._sy(mn.y);
      if (x < -30 || x > this.width + 30 || y < -30 || y > this.height + 30) continue;
      ctx.save();
      ctx.globalAlpha = isMine ? 0.65 : 0.42;
      ctx.beginPath();
      ctx.arc(x, y, 10, 0, Math.PI * 2);
      ctx.fillStyle = '#263238';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isMine ? '#fbbf24' : '#ef4444';
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(x, y, 3.5, 0, Math.PI * 2);
      ctx.fillStyle = '#ef4444';
      ctx.fill();
      ctx.restore();
    }
  };

  Renderer.prototype._drawPlayers = function (players, myId, now, bountyMap, bushes, profiles, nemesisId, emotes, invulnMap, statusMap) {
    var ctx = this.ctx;
    var radius = this.gameConfig.tank.radius;
    now = now || performance.now();
    var me = null;
    for (var m = 0; m < players.length; m++) {
      if (players[m].playerId === myId) { me = players[m]; break; }
    }
    var myBush = me ? inWhichBush(me.x, me.y, bushes) : -1;
    // 性能：原 players.slice().sort() 每帧建数组+排序，仅为"自己最后画"。
    // 改为两趟遍历（先非自己、再自己），零分配且保持自己置顶的视觉不变。
    for (var pass = 0; pass < 2; pass++) {
      for (var i = 0; i < players.length; i++) {
        var p = players[i];
        var isMe = p.playerId === myId;
        if ((pass === 0 && isMe) || (pass === 1 && !isMe)) continue;
        // 尸体停留时间减半（1.5s）后隐藏已阵亡坦克尸体
        if (!p.alive && p.hideCorpse) continue;
      var x = this._sx(p.x);
      var y = this._sy(p.y);
      if (x < -60 || x > this.width + 60 || y < -60 || y > this.height + 60) continue;
      // 草丛隐身判定：敌人在草丛内且我不在同一片草丛、且距离较远(>175)时隐藏
      var pBush = inWhichBush(p.x, p.y, bushes);
      if (!isMe && p.alive && pBush >= 0 && pBush !== myBush && me) {
        var distToMe = Math.hypot(p.x - me.x, p.y - me.y);
        if (distToMe > 175) continue;
      }
      ctx.save();
      if (isMe && pBush >= 0) ctx.globalAlpha = 0.58; // 自己在草丛内半透明提示已隐身
      var prof = (profiles && profiles[p.playerId]) || null;
      var extraSt = (statusMap && statusMap[p.playerId]) || null;
      var pal = (prof && SKIN_PALETTE[prof.skin]) || null;
      var base = pal ? pal.main : (isMe ? COLORS.self : COLORS.enemy);
      var dark = pal ? pal.dark : (isMe ? COLORS.selfDark : COLORS.enemyDark);
      var miniMult = (extraSt && extraSt.mini) ? 0.7 : 1;
      var drawR = radius * (prof && prof.tankClass === 'heavy' ? 1.12 : (prof && prof.tankClass === 'assault' ? 0.92 : 1)) * miniMult;
      if (!p.alive) base = COLORS.dead;

      // 车体（圆）；重装坦克额外带外圈装甲纹，突击坦克更轻巧
      ctx.beginPath();
      ctx.arc(x, y, drawR, 0, Math.PI * 2);
      ctx.fillStyle = base;
      ctx.fill();
      ctx.lineWidth = isMe ? 3 : 2;
      ctx.strokeStyle = dark;
      ctx.stroke();
      if (prof && prof.tankClass === 'heavy') {
        ctx.beginPath();
        ctx.arc(x, y, drawR - 4.5, 0, Math.PI * 2);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(255,255,255,.55)';
        ctx.stroke();
      }

      // 出生/复活 2 秒无敌保护罩（闪烁白金色外环）
      var invUntil = invulnMap && invulnMap[p.playerId];
      if (p.alive && invUntil && invUntil > now) {
        var blink = 0.45 + 0.45 * Math.sin(now * 0.024);
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, drawR + 7, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,' + (0.22 * blink).toFixed(2) + ')';
        ctx.fill();
        ctx.lineWidth = 2.6;
        ctx.strokeStyle = 'rgba(251,191,36,' + blink.toFixed(2) + ')';
        ctx.stroke();
        ctx.restore();
      }

      // 冰冻减速视觉（冰蓝外圈）/ 吸铁石视觉（青蓝磁力虚线环）
      if (p.alive && extraSt && extraSt.slowed) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, drawR + 4, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(56,189,248,0.28)';
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = '#0284c7';
        ctx.stroke();
        ctx.restore();
      }
      if (p.alive && extraSt && extraSt.magnet) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, drawR + 14, 0, Math.PI * 2);
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = 'rgba(14,165,233,0.55)';
        ctx.stroke();
        ctx.restore();
      }

      // 穿墙术特效：青色虚线光环 + 半透明外晕（状态由服务端快照下发）
      if (p.phased) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, radius + 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(0,172,193,.20)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, radius + 8, 0, Math.PI * 2);
        ctx.setLineDash([5, 4]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = COLORS.phased;
        ctx.stroke();
        ctx.restore();
      }

      // 护盾特效：蓝色实线光环 + 层数小标（状态由服务端快照下发）
      if (p.shield > 0) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(66,165,245,.16)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(x, y, radius + 5, 0, Math.PI * 2);
        ctx.lineWidth = 2.5;
        ctx.strokeStyle = COLORS.shield;
        ctx.stroke();
        if (p.shield > 1) {
          ctx.fillStyle = '#fff';
          ctx.font = 'bold 10px sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('×' + p.shield, x, y - radius - 12);
        }
        ctx.restore();
      }

      // V11 霰弹特效：紫色三角光环（状态由服务端快照下发）
      if (p.spreading) {
        ctx.save();
        ctx.beginPath();
        ctx.arc(x, y, radius + 11, 0, Math.PI * 2);
        ctx.setLineDash([3, 3]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = COLORS.spreading;
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = COLORS.spreading;
        ctx.font = 'bold 10px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('散', x, y - radius - 12);
        ctx.restore();
      }

      // V11 高射炮急速特效：橙色闪电角标
      if (p.rapid) {
        ctx.save();
        ctx.fillStyle = COLORS.rapid;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('⚡速', x + radius + 3, y - radius - 8);
        ctx.restore();
      }

      // V13 连射特效：紫色「连」角标（与霰弹/急速并列）
      if (p.bursting) {
        ctx.save();
        ctx.fillStyle = COLORS.bursting;
        ctx.font = 'bold 11px sans-serif';
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText('连', x - radius - 3, y - radius - 8);
        ctx.restore();
      }

      // 冲刺尾焰：沿运动反方向的拖尾，冲刺时更明显。
      // 性能：改用预建渐变色板 + 纯色，避免每个移动玩家每帧 createLinearGradient。
      var vx = p.velX || 0, vy = p.velY || 0;
      var spd = Math.hypot(vx, vy);
      if (spd > 30) {
        var tailLen = Math.min(38, spd * 0.09) * (p.sprint ? 1.6 : 1);
        var ux = vx / spd, uy = vy / spd;
        ctx.beginPath();
        ctx.moveTo(x - uy * radius * 0.6, y + ux * radius * 0.6);
        ctx.lineTo(x - ux * tailLen, y - uy * tailLen);
        ctx.lineTo(x + uy * radius * 0.6, y - ux * radius * 0.6);
        ctx.closePath();
        ctx.fillStyle = p.sprint ? 'rgba(233,148,29,.42)' : 'rgba(233,148,29,.20)';
        ctx.fill();
      }

      // 炮管（带开火后坐力回弹 + 炮口闪光）
      var a = p.aimAngle || 0;
      var recoilEnd = this._recoil[p.playerId] || 0;
      var recoilT = recoilEnd > now ? (recoilEnd - now) / 140 : 0;
      var barrelLen = radius + 14 - recoilT * 4.5;
      var tipX = x + Math.cos(a) * barrelLen;
      var tipY = y + Math.sin(a) * barrelLen;
      ctx.beginPath();
      ctx.moveTo(x - Math.cos(a) * recoilT * 2.5, y - Math.sin(a) * recoilT * 2.5);
      ctx.lineTo(tipX, tipY);
      ctx.lineWidth = 6;
      ctx.strokeStyle = dark;
      ctx.lineCap = 'round';
      ctx.stroke();
      if (recoilT > 0.55) {
        ctx.beginPath();
        ctx.arc(tipX + Math.cos(a) * 3, tipY + Math.sin(a) * 3, 5.5 * recoilT, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,230,130,' + (0.85 * recoilT).toFixed(2) + ')';
        ctx.fill();
      }

      // 6 阶局内段位 & 赏金光环 & 宿敌准星标记
      var streak = (bountyMap && bountyMap[p.playerId]) || 0;
      var isNemesis = !isMe && nemesisId && p.playerId === nemesisId;
      if (p.alive && (streak >= 1 || isNemesis)) {
        ctx.save();
        if (streak >= 3) {
          ctx.beginPath();
          ctx.arc(x, y, radius + 10, 0, Math.PI * 2);
          ctx.strokeStyle = 'rgba(255,193,7,.85)';
          ctx.lineWidth = 2.5;
          ctx.setLineDash([6, 4]);
          ctx.stroke();
          ctx.setLineDash([]);
        }
        ctx.font = 'bold 12px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        var badge = '';
        if (isNemesis) badge = '[宿敌]';
        else if (streak >= 10) badge = '战神';
        else if (streak >= 7) badge = '统帅';
        else if (streak >= 5) badge = '王牌';
        else if (streak >= 3) badge = '猎手';
        else if (streak >= 2) badge = '精英';
        else if (streak >= 1) badge = '新锐';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,.94)';
        ctx.strokeText(badge, x, y - radius - 14);
        ctx.fillStyle = isNemesis ? '#c81e1e'
          : (streak >= 10 ? '#1b1e23'
            : (streak >= 7 ? '#5b21b6'
              : (streak >= 5 ? '#b45309'
                : (streak >= 3 ? '#b91c1c' : '#334155'))));
        ctx.fillText(badge, x, y - radius - 14);
        ctx.restore();
      }

      // 血条（V13：最大生命用服务端下发的实时值，生命强化后上限提高）
      var maxHp = p.maxHealth || this.gameConfig.tank.maxHealth;
      var hpW = radius * 2;
      ctx.fillStyle = 'rgba(0,0,0,.18)';
      ctx.fillRect(x - radius, y - radius - 12, hpW, 4);
      ctx.fillStyle = p.health > 1 ? '#2e7d32' : '#c62828';
      ctx.fillRect(x - radius, y - radius - 12, hpW * Math.max(0, p.health) / maxHp, 4);

      // 昵称
      ctx.font = '600 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = isMe ? COLORS.selfDark : '#444';
      ctx.fillText(p.nickname + (isMe ? ' (你)' : ''), x, y + radius + 16);

      // 快捷表情气泡（2.2 秒，带弹出缩放与淡出）
      var em = emotes && emotes[p.playerId];
      if (em && em.until > now) {
        var age = now - em.born;
        var left = em.until - now;
        var pop = age < 140 ? (0.5 + 0.6 * (age / 140)) : 1;
        var alphaE = left < 350 ? (left / 350) : 1;
        ctx.save();
        ctx.translate(x, y - radius - 34);
        ctx.scale(pop, pop);
        ctx.globalAlpha = Math.max(0, Math.min(1, alphaE));
        ctx.fillStyle = 'rgba(255,255,255,0.94)';
        ctx.strokeStyle = 'rgba(26,26,26,0.25)';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(0, 0, 15, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        ctx.font = '16px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(em.emote, 0, 1);
        ctx.restore();
      }
      ctx.restore();
      }
    }
  };

  /**
   * 道具绘制：
   *   绿色菱形「↺」= 反弹永久 +1；青色六边形「穿」= 穿墙术 60s（可叠加）；
   *   红色圆形「✚」= 恢复满血；蓝色盾形「盾」= 护盾（抵挡一次伤害，可叠层）；
   *   紫色三角「散」= 霰弹 3 发扇形 60s（可叠加）；橙色星形「速」= 高射炮急速 CD 1s 60s（可叠加）；
   *   深绿方形「命」= 生命强化上限 +1（死亡重置）；深紫三连点「连」= 连射 3 发 60s（可叠加）。
   */
  var PICKUP_STYLE = {
    bounce: { main: COLORS.pickupBounce, glow: COLORS.pickupBounceGlow, stroke: '#a5d6a7', mark: '↺', shape: 'diamond' },
    phase:  { main: COLORS.pickupPhase,  glow: COLORS.pickupPhaseGlow,  stroke: '#80deea', mark: '穿', shape: 'hex' },
    heal:   { main: COLORS.pickupHeal,   glow: COLORS.pickupHealGlow,   stroke: '#ef9a9a', mark: '✚', shape: 'circle' },
    shield: { main: COLORS.pickupShield, glow: COLORS.pickupShieldGlow, stroke: '#90caf9', mark: '盾', shape: 'shield' },
    spread: { main: COLORS.pickupSpread, glow: COLORS.pickupSpreadGlow, stroke: '#e1bee7', mark: '散', shape: 'triangle' },
    rapid:  { main: COLORS.pickupRapid,  glow: COLORS.pickupRapidGlow,  stroke: '#ffcc80', mark: '速', shape: 'star' },
    health: { main: COLORS.pickupHealth, glow: COLORS.pickupHealthGlow, stroke: '#a5d6a7', mark: '命', shape: 'square' },
    burst:  { main: COLORS.pickupBurst,  glow: COLORS.pickupBurstGlow,  stroke: '#d1c4e9', mark: '连', shape: 'square' },
    giant:  { main: COLORS.pickupGiant,  glow: COLORS.pickupGiantGlow,  stroke: '#ffab91', mark: '巨', shape: 'circle' },
    homing: { main: '#be185d', glow: 'rgba(190,24,93,.16)', stroke: '#f9a8d4', mark: '追', shape: 'triangle' },
    frost:  { main: '#0284c7', glow: 'rgba(2,132,199,.16)', stroke: '#7dd3fc', mark: '冰', shape: 'hex' },
    laser:  { main: '#0891b2', glow: 'rgba(8,145,178,.18)', stroke: '#67e8f9', mark: '激', shape: 'diamond' },
    mine:   { main: '#374151', glow: 'rgba(55,65,81,.18)',  stroke: '#fca5a5', mark: '雷', shape: 'circle' },
    magnet: { main: '#2563eb', glow: 'rgba(37,99,235,.16)', stroke: '#93c5fd', mark: '吸', shape: 'shield' },
    mini:   { main: '#65a30d', glow: 'rgba(101,163,13,.16)', stroke: '#bef264', mark: '缩', shape: 'star' }
  };
  Renderer.prototype._drawPickups = function (pickups, now) {
    if (!pickups || !pickups.length) return;
    var ctx = this.ctx;
    var r = (this.gameConfig.pickup && this.gameConfig.pickup.radius) || 18;
    for (var i = 0; i < pickups.length; i++) {
      var p = pickups[i];
      var x = this._sx(p.x), y = this._sy(p.y);
      if (x < -40 || x > this.width + 40 || y < -40 || y > this.height + 40) continue;
      var st = PICKUP_STYLE[p.type] || PICKUP_STYLE.bounce;
      var pulse = 0.85 + 0.15 * Math.sin(now / 260 + i);
      ctx.save();
      ctx.translate(x, y);
      // 呼吸光环
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.5 * pulse, 0, Math.PI * 2);
      ctx.fillStyle = st.glow;
      ctx.fill();
      // 主体形状
      ctx.beginPath();
      if (st.shape === 'hex') {
        for (var k = 0; k < 6; k++) {
          var ang = Math.PI / 6 + k * Math.PI / 3;
          var px = Math.cos(ang) * r, py = Math.sin(ang) * r;
          if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
        }
      } else if (st.shape === 'circle') {
        ctx.arc(0, 0, r, 0, Math.PI * 2);
      } else if (st.shape === 'shield') {
        // 盾形：上宽下尖
        ctx.moveTo(0, -r);
        ctx.lineTo(r * 0.9, -r * 0.6);
        ctx.lineTo(r * 0.9, r * 0.25);
        ctx.lineTo(0, r);
        ctx.lineTo(-r * 0.9, r * 0.25);
        ctx.lineTo(-r * 0.9, -r * 0.6);
      } else if (st.shape === 'triangle') {
        // 霰弹：三角形，象征扇形三发
        ctx.moveTo(0, -r * 1.05);
        ctx.lineTo(r, r * 0.8);
        ctx.lineTo(-r, r * 0.8);
      } else if (st.shape === 'star') {
        // 急速：四角星（闪电感）
        for (var q = 0; q < 8; q++) {
          var qa = -Math.PI / 2 + q * Math.PI / 4;
          var qr = (q % 2 === 0) ? r : r * 0.45;
          var qx = Math.cos(qa) * qr, qy = Math.sin(qa) * qr;
          if (q === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
        }
      } else if (st.shape === 'square') {
        // V13 生命强化 / 连射：圆角方块（以颜色与文字区分）
        var sr = r * 0.86;
        ctx.moveTo(-sr, -sr); ctx.lineTo(sr, -sr); ctx.lineTo(sr, sr); ctx.lineTo(-sr, sr);
      } else {
        ctx.moveTo(0, -r); ctx.lineTo(r, 0); ctx.lineTo(0, r); ctx.lineTo(-r, 0);
      }
      ctx.closePath();
      ctx.fillStyle = st.main;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = st.stroke;
      ctx.stroke();
      // 类型标记
      ctx.fillStyle = '#fff';
      ctx.font = 'bold ' + Math.round(r * 1.05) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(st.mark, 0, 1);
      ctx.restore();
    }
  };

  /** 绘制全图黄金空投（预告脉冲圈 / 落地黄金补给箱）。 */
  Renderer.prototype._drawAirdrop = function (ad, now) {
    var ctx = this.ctx;
    var x = this._sx(ad.x), y = this._sy(ad.y);
    if (x < -120 || x > this.width + 120 || y < -120 || y > this.height + 120) return;
    var pulse = (Math.sin(now * 0.008) + 1) * 0.5;
    ctx.save();
    if (ad.phase === 'incoming') {
      var remain = Math.max(0, Math.ceil((ad.landAt - now) / 1000));
      var r = 34 + pulse * 14;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,193,7,' + (0.10 + pulse * 0.12).toFixed(2) + ')';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = '#ff8f00';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '900 13px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#e65100';
      ctx.fillText('空投 ' + remain + 's', x, y);
    } else if (ad.phase === 'landed') {
      // 金色脉冲外光环
      ctx.beginPath();
      ctx.arc(x, y, 28 + pulse * 8, 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(255,213,79,' + (0.20 + pulse * 0.16).toFixed(2) + ')';
      ctx.fill();
      // 黄金补给箱本体
      var sz = 26;
      ctx.fillStyle = '#ffb300';
      ctx.strokeStyle = '#ff6f00';
      ctx.lineWidth = 2.5;
      ctx.fillRect(x - sz / 2, y - sz / 2, sz, sz);
      ctx.strokeRect(x - sz / 2, y - sz / 2, sz, sz);
      ctx.fillStyle = '#fff8e1';
      ctx.fillRect(x - sz / 2 + 2, y - 3, sz - 4, 6);
      ctx.fillRect(x - 3, y - sz / 2 + 2, 6, sz - 4);
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = '#e65100';
      ctx.fillText('黄金空投', x, y + sz / 2 + 13);
    }
    ctx.restore();
  };

  Renderer.prototype._drawBullets = function (bullets) {
    var ctx = this.ctx;
    var r = this.gameConfig.bullet.radius;
    for (var i = 0; i < bullets.length; i++) {
      var b = bullets[i];
      var x = this._sx(b.x);
      var y = this._sy(b.y);
      var br = b.giant ? r * ((this.gameConfig.pickup && this.gameConfig.pickup.giantRadiusMult) || 2.2) : r;
      if (x < -30 || x > this.width + 30 || y < -30 || y > this.height + 30) continue;
      var bounced = (b.bounceCount || 0) > 0;
      // 子弹流光拖尾（沿速度反方向绘制渐变锥形尾迹，零对象分配）
      var vx = b.velocityX || 0, vy = b.velocityY || 0;
      var spd = Math.hypot(vx, vy);
      if (spd > 10) {
        var ux = vx / spd, uy = vy / spd;
        var tLen = b.laser ? 52 : (b.giant ? 34 : (bounced ? 28 : 20));
        var perpX = -uy * br * (b.laser ? 0.65 : 0.85), perpY = ux * br * (b.laser ? 0.65 : 0.85);
        ctx.beginPath();
        ctx.moveTo(x + perpX, y + perpY);
        ctx.lineTo(x - ux * tLen, y - uy * tLen);
        ctx.lineTo(x - perpX, y - perpY);
        ctx.closePath();
        ctx.fillStyle = b.laser ? 'rgba(6,182,212,0.72)'
          : (b.frost ? 'rgba(56,189,248,0.52)'
            : (b.homing ? 'rgba(236,72,153,0.48)'
              : (bounced ? 'rgba(229,57,53,0.42)'
                : (b.giant ? 'rgba(255,109,0,0.48)' : 'rgba(255,176,46,0.36)'))));
        ctx.fill();
      }
      // 光晕
      ctx.beginPath();
      ctx.arc(x, y, br * 1.7, 0, Math.PI * 2);
      ctx.fillStyle = b.laser ? 'rgba(103,232,249,0.45)'
        : (b.frost ? 'rgba(56,189,248,0.38)'
          : (b.homing ? 'rgba(244,114,182,0.38)'
            : (bounced ? COLORS.bulletBouncedGlow : COLORS.bulletGlow)));
      ctx.fill();
      // 核心
      ctx.beginPath();
      ctx.arc(x, y, br, 0, Math.PI * 2);
      ctx.fillStyle = b.laser ? '#e0f2fe'
        : (b.frost ? '#0284c7'
          : (b.homing ? '#db2777'
            : (bounced ? COLORS.bulletBounced : (b.giant ? '#ff6d00' : COLORS.bullet))));
      ctx.fill();
      if (b.giant) {
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255,248,225,.9)';
        ctx.stroke();
      }
    }
  };

  /**
   * 高射炮特效（V4）：
   *  - launch：炮弹沿抛物线升空飞向落点（"高射"感），落点有预警虚线圈；
   *  - boom：落点冲击波扩散 + 闪光 + 放射碎片。
   * 全部用屏幕坐标绘制，随相机实时跟随。
   */
  Renderer.prototype._drawFx = function (fx, now) {
    var ctx = this.ctx;
    for (var i = 0; i < fx.length; i++) {
      var f = fx[i];
      // 性能：视口裁剪。屏幕外的特效完全跳过（含 createRadialGradient），
      // 以特效中心点 + 最大半径的包围盒判断，避免视口外的高开销绘制。
      var fxWorldX, fxWorldY, fxMargin;
      if (f.kind === 'launch') {
        fxWorldX = (f.fromX + f.toX) * 0.5;
        fxWorldY = (f.fromY + f.toY) * 0.5;
        fxMargin = Math.max(140, Math.hypot(f.toX - f.fromX, f.toY - f.fromY) * 0.5) + 40;
      } else {
        fxWorldX = f.x; fxWorldY = f.y;
        // boom 半径最大（落点范围伤害），其余特效半径都很小
        fxMargin = (f.kind === 'boom' ? (f.radius || 100) : 60) + 30;
      }
      var fsx = this._sx(fxWorldX), fsy = this._sy(fxWorldY);
      if (fsx < -fxMargin || fsx > this.width + fxMargin ||
          fsy < -fxMargin || fsy > this.height + fxMargin) continue;

      var t = Math.max(0, Math.min(1, (now - f.born) / f.duration));
      if (f.kind === 'launch') {
        var sx = this._sx(f.fromX), sy = this._sy(f.fromY);
        var tx = this._sx(f.toX), ty = this._sy(f.toY);
        // 抛物线高度：中段最高（"高射"弧线）
        var arc = Math.sin(Math.PI * t) * Math.min(140, Math.hypot(tx - sx, ty - sy) * 0.28);
        var px = sx + (tx - sx) * t;
        var py = sy + (ty - sy) * t - arc;
        // 真实爆炸范围危险预警圈：淡红危险区 + 外缘虚线 + 向心收缩倒计时环
        var warnR = f.radius || (this.gameConfig.artillery && this.gameConfig.artillery.explodeRadius) || 100;
        ctx.save();
        ctx.beginPath();
        ctx.arc(tx, ty, warnR, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(229,57,53,' + (0.06 + 0.14 * t).toFixed(3) + ')';
        ctx.fill();
        ctx.setLineDash([7, 5]);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(229,57,53,' + (0.35 + 0.55 * t).toFixed(3) + ')';
        ctx.stroke();
        ctx.setLineDash([]);
        // 向心收缩环（落点倒计时可视化）
        ctx.beginPath();
        ctx.arc(tx, ty, Math.max(4, warnR * (1 - t)), 0, Math.PI * 2);
        ctx.lineWidth = 2;
        ctx.strokeStyle = 'rgba(255,87,34,' + (0.45 + 0.45 * t).toFixed(3) + ')';
        ctx.stroke();
        // 飞行弹体：橙色拖尾 + 亮核（V5 弹体半径来自配置，默认 4.5）
        var shellR = (this.gameConfig.artillery && this.gameConfig.artillery.shellRadius) || 4.5;
        ctx.beginPath();
        ctx.arc(px, py, shellR * 2.2, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,176,46,.30)';
        ctx.fill();
        ctx.beginPath();
        ctx.arc(px, py, shellR, 0, Math.PI * 2);
        ctx.fillStyle = '#ff5a2e';
        ctx.fill();
        // 地面投影点（提示真实落点位置）
        ctx.beginPath();
        ctx.arc(sx + (tx - sx) * t, sy + (ty - sy) * t, 3, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(229,57,53,.25)';
        ctx.fill();
        ctx.restore();
      } else if (f.kind === 'boom') {
        var bx = this._sx(f.x), by = this._sy(f.y);
        var radPx = f.radius; // 世界单位≈屏幕像素（缩放 1:1）
        ctx.save();
        // 冲击波外环
        ctx.beginPath();
        ctx.arc(bx, by, radPx * t, 0, Math.PI * 2);
        ctx.lineWidth = 4 * (1 - t) + 1;
        ctx.strokeStyle = 'rgba(229,57,53,' + (0.85 * (1 - t)) + ')';
        ctx.stroke();
        // 内部闪光：复用预渲染精灵（避免每帧 createRadialGradient）
        var flash = 1 - t;
        var bgR = radPx * (0.5 + 0.5 * t);
        ctx.globalAlpha = flash;
        ctx.drawImage(this._boomGlow, bx - bgR, by - bgR, bgR * 2, bgR * 2);
        ctx.globalAlpha = 1;
        // 放射碎片
        ctx.strokeStyle = 'rgba(120,60,20,' + (0.7 * flash) + ')';
        ctx.lineWidth = 2;
        for (var k = 0; k < 10; k++) {
          var a = k * Math.PI / 5 + (f.x % 7) * 0.1;
          var r1 = radPx * (0.35 + 0.4 * t);
          var r2 = r1 + 14 * flash;
          ctx.beginPath();
          ctx.moveTo(bx + Math.cos(a) * r1, by + Math.sin(a) * r1);
          ctx.lineTo(bx + Math.cos(a) * r2, by + Math.sin(a) * r2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (f.kind === 'spark') {
        // 子弹撞墙火花：小范围闪光 + 放射碎屑（区别于高射炮的大爆炸）
        var sx0 = this._sx(f.x), sy0 = this._sy(f.y);
        var fade = 1 - t;
        var R = 22 * (0.4 + 0.6 * t);
        ctx.save();
        // 复用预渲染精灵：drawImage + globalAlpha 替代每帧 createRadialGradient
        ctx.globalAlpha = fade;
        ctx.drawImage(this._sparkGlow, sx0 - R, sy0 - R, R * 2, R * 2);
        ctx.globalAlpha = 1;
        ctx.strokeStyle = 'rgba(255,150,40,' + (0.85 * fade) + ')';
        ctx.lineWidth = 2;
        for (var s = 0; s < 7; s++) {
          var sa = s * (Math.PI * 2 / 7) + (f.x % 9) * 0.07;
          var sr1 = R * 0.25;
          var sr2 = sr1 + 10 * fade;
          ctx.beginPath();
          ctx.moveTo(sx0 + Math.cos(sa) * sr1, sy0 + Math.sin(sa) * sr1);
          ctx.lineTo(sx0 + Math.cos(sa) * sr2, sy0 + Math.sin(sa) * sr2);
          ctx.stroke();
        }
        ctx.restore();
      } else if (f.kind === 'heal') {
        // 恢复道具：绿色扩张波纹 + 中心十字，表示生命回复
        var hx = this._sx(f.x), hy = this._sy(f.y);
        var hfade = 1 - t;
        var HR = 12 + 40 * t;
        ctx.save();
        ctx.beginPath();
        ctx.arc(hx, hy, HR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(76,175,80,' + (0.85 * hfade) + ')';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(hx, hy, HR * 0.6, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(76,175,80,' + (0.18 * hfade) + ')';
        ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,' + hfade + ')';
        ctx.font = 'bold 16px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('+', hx, hy - HR * 0.62 * t);
        ctx.restore();
      } else if (f.kind === 'spread') {
        // 霰弹拾取：紫色三向扇形扩散（三发方向）
        var px0 = this._sx(f.x), py0 = this._sy(f.y);
        var pfade = 1 - t;
        var PR = 14 + 44 * t;
        ctx.save();
        ctx.strokeStyle = 'rgba(206,147,216,' + (0.9 * pfade) + ')';
        ctx.lineWidth = 3;
        var baseAng = f.ang || 0;
        for (var s2 = -1; s2 <= 1; s2++) {
          var sa2 = baseAng + s2 * Math.PI / 6;
          ctx.beginPath();
          ctx.moveTo(px0, py0);
          ctx.lineTo(px0 + Math.cos(sa2) * PR, py0 + Math.sin(sa2) * PR);
          ctx.stroke();
        }
        ctx.beginPath();
        ctx.arc(px0, py0, PR * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(123,31,162,' + (0.2 * pfade) + ')';
        ctx.fill();
        ctx.restore();
      } else if (f.kind === 'rapid') {
        // 急速拾取：橙色急速扩散环 + 闪电符号
        var rx0 = this._sx(f.x), ry0 = this._sy(f.y);
        var rf = 1 - t;
        var RR = 12 + 46 * t;
        ctx.save();
        ctx.beginPath();
        ctx.arc(rx0, ry0, RR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(255,167,38,' + (0.85 * rf) + ')';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = 'rgba(239,108,0,' + rf + ')';
        ctx.font = 'bold 18px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('⚡', rx0, ry0 - 20 * t);
        ctx.restore();
      } else if (f.kind === 'health_up') {
        // V13 生命强化拾取：绿色上升双环 + 心形「命」字
        var ux = this._sx(f.x), uy = this._sy(f.y);
        var uf = 1 - t;
        var UR = 12 + 42 * t;
        ctx.save();
        ctx.beginPath();
        ctx.arc(ux, uy, UR, 0, Math.PI * 2);
        ctx.strokeStyle = 'rgba(56,142,60,' + (0.85 * uf) + ')';
        ctx.lineWidth = 3;
        ctx.stroke();
        ctx.fillStyle = 'rgba(56,142,60,' + (0.9 * uf) + ')';
        ctx.font = 'bold 17px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('命', ux, uy - 18 * t);
        ctx.restore();
      } else if (f.kind === 'burst') {
        // V13 连射拾取：紫色三发点扇形扩散
        var qx0 = this._sx(f.x), qy0 = this._sy(f.y);
        var qfade = 1 - t;
        var QR = 16 + 40 * t;
        ctx.save();
        var qbase = f.ang || 0;
        for (var qk = -1; qk <= 1; qk++) {
          var qa2 = qbase + qk * (8 * Math.PI / 180);
          var cx = qx0 + Math.cos(qa2) * QR, cy = qy0 + Math.sin(qa2) * QR;
          ctx.beginPath();
          ctx.arc(cx, cy, 4, 0, Math.PI * 2);
          ctx.fillStyle = 'rgba(179,157,219,' + (0.9 * qfade) + ')';
          ctx.fill();
        }
        ctx.restore();
      } else if (f.kind === 'shield_block') {
        // 护盾抵挡：蓝色六边形屏障闪现 + 碎裂扩散环
        var bx = this._sx(f.x), by = this._sy(f.y);
        var bfade = 1 - t;
        var BR = ((this.gameConfig.tank && this.gameConfig.tank.radius) || 20) * 1.3 * (0.7 + 0.5 * t);
        ctx.save();
        // 六边形屏障
        ctx.beginPath();
        for (var q = 0; q < 6; q++) {
          var qa = Math.PI / 6 + q * Math.PI / 3;
          var qx = bx + Math.cos(qa) * BR, qy = by + Math.sin(qa) * BR;
          if (q === 0) ctx.moveTo(qx, qy); else ctx.lineTo(qx, qy);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(66,165,245,' + (0.30 * bfade) + ')';
        ctx.fill();
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(144,202,249,' + (0.95 * bfade) + ')';
        ctx.stroke();
        // 碎裂短线
        ctx.strokeStyle = 'rgba(100,181,246,' + (0.8 * bfade) + ')';
        ctx.lineWidth = 2;
        for (var d = 0; d < 6; d++) {
          var da = d * Math.PI / 3 + t * 0.4;
          ctx.beginPath();
          ctx.moveTo(bx + Math.cos(da) * BR * 0.9, by + Math.sin(da) * BR * 0.9);
          ctx.lineTo(bx + Math.cos(da) * (BR + 14 * t), by + Math.sin(da) * (BR + 14 * t));
          ctx.stroke();
        }
        ctx.restore();
      } else if (f.kind === 'tank_shatter') {
        // 坦克被击毁：冲击波 + 12 块装甲碎片飞散
        var sx1 = this._sx(f.x), sy1 = this._sy(f.y);
        var fade1 = 1 - t;
        ctx.save();
        ctx.beginPath();
        ctx.arc(sx1, sy1, 14 + t * 54, 0, Math.PI * 2);
        ctx.lineWidth = 4 * fade1 + 0.5;
        ctx.strokeStyle = 'rgba(255,152,0,' + (0.85 * fade1).toFixed(3) + ')';
        ctx.stroke();
        ctx.fillStyle = 'rgba(255,224,130,' + (0.35 * fade1).toFixed(3) + ')';
        ctx.beginPath();
        ctx.arc(sx1, sy1, 22 * (1 - t * 0.6), 0, Math.PI * 2);
        ctx.fill();
        var seed = f.seed || 1;
        for (var sp = 0; sp < 12; sp++) {
          var ang1 = (sp / 12) * Math.PI * 2 + (seed % 5) * 0.13;
          var dist1 = (18 + (sp % 3) * 14) * t * (1.2 - 0.3 * t);
          var px1 = sx1 + Math.cos(ang1) * dist1;
          var py1 = sy1 + Math.sin(ang1) * dist1;
          var sz1 = (4.5 + (sp % 2) * 2.5) * (1 - t * 0.7);
          ctx.save();
          ctx.translate(px1, py1);
          ctx.rotate(ang1 + t * 4);
          ctx.fillStyle = sp % 2 === 0
            ? (f.color || '#e53935')
            : 'rgba(66,66,66,' + fade1.toFixed(2) + ')';
          ctx.globalAlpha = fade1;
          ctx.fillRect(-sz1 / 2, -sz1 / 2, sz1, sz1);
          ctx.restore();
        }
        ctx.restore();
      } else if (f.kind === 'float_text') {
        var tx0 = this._sx(f.x);
        var ty0 = this._sy(f.y) - 18 - t * 34;
        var alphaT = t < 0.7 ? 1 : (1 - t) / 0.3;
        ctx.save();
        ctx.globalAlpha = Math.max(0, Math.min(1, alphaT));
        ctx.font = '900 ' + (f.size || 15) + 'px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.lineWidth = 3;
        ctx.strokeStyle = 'rgba(255,255,255,.92)';
        ctx.strokeText(f.text, tx0, ty0);
        ctx.fillStyle = f.color || '#e53935';
        ctx.fillText(f.text, tx0, ty0);
        ctx.restore();
      }
    }
  };

  /**
   * 小地图：独立 Canvas，固定画在主画面左下角。
   * 只绘制【障碍物墙】与【玩家自己】，不画其他玩家、子弹，符合需求。
   * 全地图等比缩放填充到方形画布，自己用高亮点 + 朝向短线表示。
   */
  function Minimap(canvas, mapConfig) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.mapConfig = mapConfig;
    this.mapW = mapConfig.map.width;
    this.mapH = mapConfig.map.height;
    this.size = 0;
    this._static = document.createElement('canvas');
    this.setSize(this._desiredSize());
    var self = this;
    var onResize = function () {
      var target = self._desiredSize();
      if (target !== self.size) self.setSize(target);
    };
    global.addEventListener('resize', onResize);
    global.addEventListener('orientationchange', function () { setTimeout(onResize, 120); });
  }

  Minimap.prototype._desiredSize = function () {
    var sw = global.innerWidth, sh = global.innerHeight;
    var shortSide = Math.min(sw, sh);
    var isMobile = document.body && document.body.classList.contains('is-mobile');
    if (isMobile || shortSide < 720) {
      return sh < 460 ? 78 : 92;
    }
    return 168;
  };

  Minimap.prototype.setSize = function (size) {
    this.size = size;
    var dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.canvas.width = Math.floor(this.size * dpr);
    this.canvas.height = Math.floor(this.size * dpr);
    this.canvas.style.width = this.size + 'px';
    this.canvas.style.height = this.size + 'px';
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    // 内边距：让最外圈墙不贴边
    this.pad = size <= 100 ? 5 : 8;
    this.scale = (this.size - this.pad * 2) / Math.max(this.mapW, this.mapH);
    // 性能：墙体/底图是静态的，预渲染到离屏 canvas，之后每帧一次 drawImage，
    // 避免每帧重画 115 面墙（这是固定大开销，叠加多玩家时加剧卡顿）。
    this._static.width = this.canvas.width;
    this._static.height = this.canvas.height;
    this._buildStatic();
  };

  Minimap.prototype.mx = function (wx) { return this.pad + wx * this.scale; };
  Minimap.prototype.my = function (wy) { return this.pad + wy * this.scale; };

  Minimap.prototype._buildStatic = function () {
    var ctx = this._static.getContext('2d');
    var s = this.size;
    var dpr = this.canvas.width / s;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, s, s);
    ctx.fillStyle = 'rgba(247,247,245,.94)';
    ctx.fillRect(0, 0, s, s);
    var walls = this.mapConfig.walls;
    ctx.strokeStyle = '#2a2a2a';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      ctx.lineWidth = Math.max(1, w.thickness * this.scale);
      ctx.beginPath();
      ctx.moveTo(this.mx(w.startX), this.my(w.startY));
      ctx.lineTo(this.mx(w.endX), this.my(w.endY));
      ctx.stroke();
    }
  };

  /** 在小地图上绘制迷你坦克图标（矩形车身 + 履带边 + 炮塔 + 朝向炮管）。 */
  Minimap.prototype._drawMiniTank = function (ctx, x, y, angle, bodyColor, darkColor, scale, highlight) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(angle || 0);
    var w = 8.4 * scale;
    var h = 6.2 * scale;
    // 白色外轮廓，保证在黑墙和米色底图上都清晰可见
    ctx.fillStyle = highlight ? 'rgba(255,255,255,.96)' : 'rgba(255,255,255,.88)';
    ctx.fillRect(-w / 2 - 1.1, -h / 2 - 1.1, w + 2.2, h + 2.2);
    // 左右履带深色边
    ctx.fillStyle = darkColor;
    ctx.fillRect(-w / 2, -h / 2, w, h);
    // 车体主色
    ctx.fillStyle = bodyColor;
    ctx.fillRect(-w / 2 + 0.6, -h / 2 + 1.1 * scale, w - 1.2, h - 2.2 * scale);
    // 炮管（朝 +X 方向，先画白边再画深色炮管）
    var barrelLen = w * 0.72;
    ctx.strokeStyle = 'rgba(255,255,255,.9)';
    ctx.lineWidth = Math.max(2.2, 2.8 * scale);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(barrelLen, 0);
    ctx.stroke();
    ctx.strokeStyle = darkColor;
    ctx.lineWidth = Math.max(1.2, 1.6 * scale);
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(barrelLen, 0);
    ctx.stroke();
    // 圆形炮塔
    ctx.beginPath();
    ctx.arc(0, 0, 2.2 * scale, 0, Math.PI * 2);
    ctx.fillStyle = bodyColor;
    ctx.fill();
    ctx.lineWidth = 0.9;
    ctx.strokeStyle = darkColor;
    ctx.stroke();
    ctx.restore();
  };

  Minimap.prototype.render = function (selfPlayer, pickups, players, myId, bountyMap, airdrop, bushes, nemesisId, portals, frenzyZone, brokenWalls) {
    var ctx = this.ctx;
    var s = this.size;
    // 静态底图（底 + 墙）一次贴图，替代每帧全量重绘
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this._static, 0, 0);
    var dpr = this.canvas.width / s;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 若有高射炮炸毁的内墙，在小地图上同步擦出缺口
    if (brokenWalls) {
      var nowM = performance.now();
      var wallsM = this.mapConfig.walls;
      ctx.strokeStyle = 'rgba(243,241,234,0.98)';
      ctx.lineCap = 'round';
      for (var wi = 0; wi < wallsM.length; wi++) {
        var wm = wallsM[wi];
        if (brokenWalls[wm.id] && brokenWalls[wm.id] > nowM) {
          ctx.lineWidth = Math.max(2, wm.thickness * this.scale + 1.2);
          ctx.beginPath();
          ctx.moveTo(this.mx(wm.startX), this.my(wm.startY));
          ctx.lineTo(this.mx(wm.endX), this.my(wm.endY));
          ctx.stroke();
        }
      }
    }

    var compact = s <= 100;

    // 道具：各色小点
    if (pickups && pickups.length) {
      var pr = compact ? 2.0 : 2.6;
      for (var k = 0; k < pickups.length; k++) {
        var pk = pickups[k];
        ctx.beginPath();
        ctx.arc(this.mx(pk.x), this.my(pk.y), pr, 0, Math.PI * 2);
        ctx.fillStyle = (PICKUP_STYLE[pk.type] || PICKUP_STYLE.bounce).main;
        ctx.fill();
      }
    }

    // 狂暴双倍区 & 传送门标记
    if (frenzyZone) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(this.mx(frenzyZone.x), this.my(frenzyZone.y), Math.max(6, frenzyZone.r * this.scale), 0, Math.PI * 2);
      ctx.fillStyle = 'rgba(229,57,53,0.16)';
      ctx.fill();
      ctx.strokeStyle = '#e53935';
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.restore();
    }
    if (portals && portals.length) {
      for (var ptIdx = 0; ptIdx < portals.length; ptIdx++) {
        var ptm = portals[ptIdx];
        ctx.beginPath();
        ctx.arc(this.mx(ptm.x), this.my(ptm.y), compact ? 2.5 : 3.4, 0, Math.PI * 2);
        ctx.strokeStyle = ptm.color || '#29b6f6';
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }
    }

    // 黄金空投信号：闪烁金色菱形 + 脉冲圈
    if (airdrop && (airdrop.phase === 'incoming' || airdrop.phase === 'landed')) {
      var ax = this.mx(airdrop.x), ay = this.my(airdrop.y);
      var ap = (Math.sin(performance.now() * 0.01) + 1) * 0.5;
      ctx.save();
      ctx.beginPath();
      ctx.arc(ax, ay, (compact ? 6 : 9) + ap * 3, 0, Math.PI * 2);
      ctx.strokeStyle = '#ff8f00';
      ctx.lineWidth = 1.8;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(ax, ay, compact ? 3.2 : 4.2, 0, Math.PI * 2);
      ctx.fillStyle = '#ffd54f';
      ctx.fill();
      ctx.restore();
    }

    // 其他所有存活敌人：红色迷你坦克图标（藏在草丛中且远离自己时小地图也隐身）
    if (players && players.length) {
      var eScale = compact ? 0.72 : 0.95;
      var myBushM = selfPlayer ? inWhichBush(selfPlayer.x, selfPlayer.y, bushes) : -1;
      for (var e = 0; e < players.length; e++) {
        var p = players[e];
        if (!p || p.playerId === myId || p.alive === false) continue;
        var eb = inWhichBush(p.x, p.y, bushes);
        if (eb >= 0 && eb !== myBushM && selfPlayer && Math.hypot(p.x - selfPlayer.x, p.y - selfPlayer.y) > 175) {
          continue;
        }
        var ex = this.mx(p.x), ey = this.my(p.y);
        if (nemesisId && p.playerId === nemesisId) {
          ctx.beginPath();
          ctx.arc(ex, ey, compact ? 7 : 9.5, 0, Math.PI * 2);
          ctx.strokeStyle = '#d32f2f';
          ctx.lineWidth = 2;
          ctx.stroke();
        } else if (bountyMap && bountyMap[p.playerId] >= 3) {
          ctx.beginPath();
          ctx.arc(ex, ey, compact ? 6.5 : 8.5, 0, Math.PI * 2);
          ctx.strokeStyle = '#ffb300';
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        this._drawMiniTank(ctx, ex, ey, p.aimAngle || 0, '#e53935', '#8e0000', eScale, false);
      }
    }

    // 玩家自己：略大一号的橙色迷你坦克（置顶绘制）
    if (selfPlayer) {
      var alive = selfPlayer.alive !== false;
      var sScale = compact ? 0.86 : 1.15;
      this._drawMiniTank(
        ctx,
        this.mx(selfPlayer.x),
        this.my(selfPlayer.y),
        selfPlayer.aimAngle || 0,
        alive ? COLORS.self : COLORS.dead,
        alive ? COLORS.selfDark : '#5f5f5f',
        sScale,
        true
      );
    }
  };

  global.TankRenderer = Renderer;
  global.TankMinimap = Minimap;
})(window);
