/* Three.js 2.5D 微缩玩具沙盘渲染引擎（零外部模型）。
 * 与原 2D TankRenderer 接口完全兼容，服务端 2D (wx, wy) 映射至 Three.js (X=wx, Y=高度, Z=wy)。
 */
(function (global) {
  'use strict';

  var THREE = global.THREE;
  var A = global.Tank3DAssets;

  function lerpAngle(a, b, t) {
    var d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  function inWhichBush(px, py, bushes) {
    if (!bushes || !bushes.length) return -1;
    for (var i = 0; i < bushes.length; i++) {
      var b = bushes[i];
      var dx = px - b.x, dy = py - b.y;
      if (dx * dx + dy * dy <= b.r * b.r) return i;
    }
    return -1;
  }

  function Renderer3D(canvas, mapConfig, gameConfig) {
    this.canvas = canvas;
    this.mapConfig = mapConfig;
    this.gameConfig = gameConfig;
    this.screenW = global.innerWidth;
    this.screenH = global.innerHeight;
    this.width = this.screenW;
    this.height = this.screenH;
    this.zoom = 1;
    this.dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.camera = { x: mapConfig.map.width / 2, y: mapConfig.map.height / 2 };
    this._camInit = false;

    // 打击感状态
    this._shake = { mag: 0, until: 0, dur: 1 };
    this._damageFlashUntil = 0;
    this._damageFlashDur = 280;
    this._recoil = Object.create(null);
    this._sprintZoom = 1.0;
    this._landmarks = [];

    // 2D 清晰文字/血条/飘字叠加层
    this.overlay = document.getElementById('hud-overlay');
    this.octx = this.overlay ? this.overlay.getContext('2d') : null;

    // Three.js WebGLRenderer（抗锯齿 + 柔阴影）
    this.gl = new THREE.WebGLRenderer({ canvas: canvas, antialias: true, powerPreference: 'high-performance' });
    this.gl.setPixelRatio(this.dpr);
    this.gl.shadowMap.enabled = true;
    this.gl.shadowMap.type = THREE.PCFSoftShadowMap;
    this.gl.outputColorSpace = THREE.SRGBColorSpace;
    this.gl.toneMapping = THREE.ACESFilmicToneMapping;
    this.gl.toneMappingExposure = 1.06;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0xc8e6f5);
    this.scene.fog = new THREE.Fog(0xc8e6f5, 1850, 3600);

    // 2.5D 俯视微透视相机（约 54° 俯角）
    this.cam3d = new THREE.PerspectiveCamera(38, this.screenW / Math.max(1, this.screenH), 60, 4500);
    this._raycaster = new THREE.Raycaster();
    this._groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._tmpVec = new THREE.Vector3();
    this._tmpNdc = new THREE.Vector2();

    // 温暖阳光 + 柔和环境天光
    var hemi = new THREE.HemisphereLight(0xfffaf0, 0x8ea092, 0.92);
    this.scene.add(hemi);

    this.sun = new THREE.DirectionalLight(0xfff1d6, 1.18);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.width = 2048;
    this.sun.shadow.mapSize.height = 2048;
    this.sun.shadow.camera.near = 100;
    this.sun.shadow.camera.far = 2600;
    var sBound = 920;
    this.sun.shadow.camera.left = -sBound;
    this.sun.shadow.camera.right = sBound;
    this.sun.shadow.camera.top = sBound;
    this.sun.shadow.camera.bottom = -sBound;
    this.sun.shadow.bias = -0.0006;
    this.scene.add(this.sun);
    this.scene.add(this.sun.target);

    // 静态世界：沙盘地面 + 立体墙体
    this._wallMeshes = Object.create(null);
    this._buildGroundAndWalls();

    // 动态实体对象池
    this._players = Object.create(null);
    this._pickups = Object.create(null);
    this._bullets = Object.create(null);
    this._crates = Object.create(null);
    this._barrels = Object.create(null);
    this._mines = Object.create(null);
    this._laserGates = Object.create(null);
    this._staticGimmicksBuilt = false;
    this._portals = [];
    this._boostPads = [];
    this._bushes3d = [];
    this._iceZonesData = [];
    this._mudZonesData = [];
    this._prevBrokenSet = Object.create(null);
    this._lastDustAt = Object.create(null);
    this._aimRing = null;
    this._airdropGroup = null;
    this._frenzyMesh = null;

    // 3D 特效池（高射炮抛物线/爆炸/碎裂碎片）+ 共享高频几何体（避免 GC/显存泄漏导致卡顿）
    this._fx3d = [];
    this._seenFx = new WeakSet();
    this._lowQ = false;
    this._sharedGeo = {
      bulletCore: new THREE.SphereGeometry(1, 10, 8),
      bulletTail: new THREE.ConeGeometry(0.9, 8.5, 8),
      bulletShad: new THREE.CircleGeometry(1.15, 10),
      dust: new THREE.SphereGeometry(1, 7, 6)
    };
    this._sharedGeo.bulletTail.rotateZ(Math.PI / 2);
    this._sharedGeo.bulletShad.rotateX(-Math.PI / 2);

    this.resize();
    var self = this;
    global.addEventListener('resize', function () { self.resize(); });
    global.addEventListener('orientationchange', function () {
      setTimeout(function () { self.resize(); }, 120);
    });
  }

  Renderer3D.prototype._buildGroundAndWalls = function () {
    var sh = A.getShared();
    var mapW = this.mapConfig.map.width;
    var mapH = this.mapConfig.map.height;

    // 1) 卡通嫩绿棋盘草坪 + 外围深绿草坪延伸
    var outerGeo = new THREE.PlaneGeometry(mapW + 2400, mapH + 2400);
    outerGeo.rotateX(-Math.PI / 2);
    var outerMesh = new THREE.Mesh(outerGeo, new THREE.MeshStandardMaterial({ color: 0x5ea540, roughness: 0.95 }));
    outerMesh.position.set(mapW / 2, -2, mapH / 2);
    this.scene.add(outerMesh);

    var groundGeo = new THREE.PlaneGeometry(mapW, mapH);
    groundGeo.rotateX(-Math.PI / 2);
    var groundMat = new THREE.MeshStandardMaterial({ map: sh.groundTex, roughness: 0.90, metalness: 0.02 });
    var ground = new THREE.Mesh(groundGeo, groundMat);
    ground.position.set(mapW / 2, 0, mapH / 2);
    ground.receiveShadow = true;
    this.scene.add(ground);

    // 2) 卡通红砖墙体（按每段墙体长度自动适配砖块 UV 比例，绝不拉伸；配暖石顶帽）
    var walls = this.mapConfig.walls;
    var capMat = new THREE.MeshStandardMaterial({ color: 0xe6dccb, roughness: 0.70 });
    var borderCapMat = new THREE.MeshStandardMaterial({ color: 0xd1c4ae, roughness: 0.72 });
    var warnMat = new THREE.MeshBasicMaterial({ color: 0xdc2626, wireframe: true, transparent: true, opacity: 0.65 });

    for (var i = 0; i < walls.length; i++) {
      var w = walls[i];
      var dx = w.endX - w.startX, dy = w.endY - w.startY;
      var len = Math.hypot(dx, dy) + w.thickness;
      var isBorder = w.thickness >= 40;
      var h = isBorder ? 60 : 40;
      var thick = isBorder ? w.thickness : Math.max(18, w.thickness + 8);
      var cx = (w.startX + w.endX) / 2;
      var cz = (w.startY + w.endY) / 2;
      var ang = Math.atan2(dy, dx);

      var bTex = (isBorder ? sh.brickDarkTex : sh.brickTex).clone();
      bTex.needsUpdate = true;
      bTex.repeat.set(Math.max(1, Math.round(len / 110)), isBorder ? 1.5 : 1);
      var wallMat = new THREE.MeshStandardMaterial({ map: bTex, roughness: 0.78 });

      var grp = new THREE.Group();
      grp.position.set(cx, 0, cz);
      grp.rotation.y = -ang;

      var body = new THREE.Mesh(new THREE.BoxGeometry(len, h, thick), wallMat);
      body.position.y = h / 2;
      body.castShadow = true;
      body.receiveShadow = true;
      grp.add(body);

      var cap = new THREE.Mesh(new THREE.BoxGeometry(len + 3, 5, thick + 3), isBorder ? borderCapMat : capMat);
      cap.position.y = h + 1.5;
      cap.castShadow = true;
      cap.receiveShadow = true;
      grp.add(cap);

      var warn = null;
      if (!isBorder) {
        warn = new THREE.Mesh(new THREE.BoxGeometry(len, h, thick), warnMat.clone());
        warn.position.y = h / 2;
        warn.visible = false;
        grp.add(warn);
      }

      this.scene.add(grp);
      this._wallMeshes[w.id] = {
        group: grp, body: body, cap: cap, warn: warn,
        isBorder: isBorder, fullH: h,
        sx: w.startX, sy: w.startY, ex: w.endX, ey: w.endY
      };
    }

    // 地面柔和瞄准准星（2.5D 透视下大幅提升指哪打哪手感）
    var aimGrp = new THREE.Group();
    var aimOuter = new THREE.Mesh(
      new THREE.RingGeometry(12, 16, 20),
      new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
    );
    aimOuter.rotation.x = -Math.PI / 2;
    var aimDot = new THREE.Mesh(
      new THREE.CircleGeometry(3.2, 12),
      new THREE.MeshBasicMaterial({ color: 0xf59e0b, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    aimDot.rotation.x = -Math.PI / 2;
    aimGrp.add(aimOuter); aimGrp.add(aimDot);
    aimGrp.position.y = 2.5;
    aimGrp.visible = false;
    this.scene.add(aimGrp);
    this._aimRing = aimGrp;

    // 3) 四大象限外围纯装饰 2.5D 卡通地标（风车/古井/路牌/营地帐篷，无碰撞，提升方位感与沙盘趣味）
    var landmarkSpecs = [
      { kind: 'windmill', x: -85, z: -85, rotY: 0.6 },
      { kind: 'well',     x: mapW + 85, z: -85, rotY: -0.5 },
      { kind: 'signpost', x: -85, z: mapH + 85, rotY: 0.8 },
      { kind: 'camp',     x: mapW + 85, z: mapH + 85, rotY: -0.7 },
      { kind: 'windmill', x: mapW * 0.5, z: -95, rotY: 0.1 },
      { kind: 'camp',     x: -95, z: mapH * 0.5, rotY: 1.4 }
    ];
    for (var li = 0; li < landmarkSpecs.length; li++) {
      var ls = landmarkSpecs[li];
      var lm = A.createLandmarkMesh(ls.kind);
      lm.group.position.set(ls.x, 0, ls.z);
      lm.group.rotation.y = ls.rotY;
      this.scene.add(lm.group);
      this._landmarks.push(lm);
    }
  };

  Renderer3D.prototype._camDistScale = function () {
    var shortSide = Math.min(this.screenW, this.screenH);
    var isMobile = document.body && document.body.classList.contains('is-mobile');
    if (!isMobile && shortSide >= 740) return 1.0;
    // 移动端横屏（宽>高）：进一步拉低镜头，坦克与子弹更清晰饱满
    if (isMobile && this.screenW > this.screenH) {
      return Math.max(0.74, Math.min(0.96, 390 / Math.max(300, shortSide)));
    }
    var base = Math.max(1.0, Math.min(1.55, 720 / Math.max(300, shortSide)));
    return isMobile ? base * 1.14 : base;
  };

  Renderer3D.prototype.resize = function () {
    this.dpr = Math.min(global.devicePixelRatio || 1, 2);
    this.screenW = global.innerWidth;
    this.screenH = global.innerHeight;
    this.width = this.screenW;
    this.height = this.screenH;
    this.zoom = 1 / this._camDistScale();
    this.gl.setPixelRatio(this.dpr);
    this.gl.setSize(this.screenW, this.screenH, false);
    this.canvas.style.width = this.screenW + 'px';
    this.canvas.style.height = this.screenH + 'px';
    this.cam3d.aspect = this.screenW / Math.max(1, this.screenH);
    this.cam3d.updateProjectionMatrix();

    if (this.overlay && this.octx) {
      this.overlay.width = Math.floor(this.screenW * this.dpr);
      this.overlay.height = Math.floor(this.screenH * this.dpr);
      this.overlay.style.width = this.screenW + 'px';
      this.overlay.style.height = this.screenH + 'px';
      this.octx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    }
  };

  Renderer3D.prototype.updateCamera = function (selfPlayer, snapAll, alpha, frameDt) {
    if (!selfPlayer) return;
    var k = 1 - Math.pow(1 - 0.25, (frameDt || 16.7) / 16.7);
    if (!this._camInit) {
      this.camera.x = selfPlayer.x;
      this.camera.y = selfPlayer.y;
      this._camInit = true;
    } else {
      this.camera.x += (selfPlayer.x - this.camera.x) * k;
      this.camera.y += (selfPlayer.y - this.camera.y) * k;
    }
    var pad = 260;
    this.camera.x = Math.max(pad, Math.min(this.mapConfig.map.width - pad, this.camera.x));
    this.camera.y = Math.max(pad, Math.min(this.mapConfig.map.height - pad, this.camera.y));
  };

  /** 屏幕 CSS 坐标 -> 地面 Y=0 平面精确世界坐标 (x, y) */
  Renderer3D.prototype.screenToWorld = function (sx, sy) {
    this._tmpNdc.set((sx / Math.max(1, this.screenW)) * 2 - 1, -(sy / Math.max(1, this.screenH)) * 2 + 1);
    this._raycaster.setFromCamera(this._tmpNdc, this.cam3d);
    if (this._raycaster.ray.intersectPlane(this._groundPlane, this._tmpVec)) {
      return { x: this._tmpVec.x, y: this._tmpVec.z };
    }
    return { x: this.camera.x, y: this.camera.y };
  };

  Renderer3D.prototype.projectToScreen = function (wx, wy, wz) {
    this._tmpVec.set(wx, wy, wz).project(this.cam3d);
    return {
      x: (this._tmpVec.x * 0.5 + 0.5) * this.screenW,
      y: (-this._tmpVec.y * 0.5 + 0.5) * this.screenH,
      visible: this._tmpVec.z < 1
    };
  };

  Renderer3D.prototype.triggerShake = function (mag, durMs) {
    var now = performance.now();
    durMs = durMs || 200;
    if (mag >= this._shake.mag || now >= this._shake.until) {
      this._shake.mag = mag;
      this._shake.dur = durMs;
      this._shake.until = now + durMs;
    }
  };

  Renderer3D.prototype.triggerDamageFlash = function (durMs) {
    this._damageFlashDur = durMs || 280;
    this._damageFlashUntil = performance.now() + this._damageFlashDur;
  };

  Renderer3D.prototype.triggerRecoil = function (playerId) {
    if (playerId) this._recoil[playerId] = performance.now() + 150;
  };

  Renderer3D.prototype.triggerHitFlash = function (playerId) {
    if (playerId && this._players[playerId]) {
      this._players[playerId].hitFlashUntil = performance.now() + 95;
    }
  };

  // ---- 一次性构建精细 3D 静态机关（反光冰面/泥沼/草丛/发光箭头加速带/传送门）----
  Renderer3D.prototype._ensureStaticGimmicks = function (state) {
    if (this._staticGimmicksBuilt) return;
    if (!state.boostPads || !state.boostPads.length) return;
    this._staticGimmicksBuilt = true;
    var sh = A.getShared();
    var i, item;

    // 精细反光冰面漂移区
    if (state.iceZones) {
      this._iceZonesData = state.iceZones;
      for (i = 0; i < state.iceZones.length; i++) {
        item = state.iceZones[i];
        var im = A.createIceZoneMesh(item.r);
        im.position.set(item.x, 0, item.y);
        this.scene.add(im);
      }
    }
    // 精细泥沼减速区
    if (state.mudZones) {
      this._mudZonesData = state.mudZones;
      for (i = 0; i < state.mudZones.length; i++) {
        item = state.mudZones[i];
        var mm = A.createMudZoneMesh(item.r);
        mm.position.set(item.x, 0, item.y);
        this.scene.add(mm);
      }
    }
    // 发光箭头加速带
    for (i = 0; i < state.boostPads.length; i++) {
      item = state.boostPads[i];
      var bpGrp = new THREE.Group();
      bpGrp.position.set(item.x, 1.5, item.y);
      var pad = new THREE.Mesh(
        new THREE.CylinderGeometry(item.r, item.r + 2, 2.5, 28),
        new THREE.MeshStandardMaterial({ map: sh.boostTex, emissive: 0x06b6d4, emissiveIntensity: 0.28, roughness: 0.3 })
      );
      var ring = new THREE.Mesh(
        new THREE.TorusGeometry(item.r, 3, 6, 28),
        new THREE.MeshBasicMaterial({ color: 0x67e8f9, transparent: true, opacity: 0.85 })
      );
      ring.rotation.x = Math.PI / 2; ring.position.y = 1.6;
      bpGrp.add(pad); bpGrp.add(ring);
      this.scene.add(bpGrp);
      this._boostPads.push(ring);
    }
    // 双向魔法漩涡传送门
    if (state.portals) {
      for (i = 0; i < state.portals.length; i++) {
        item = state.portals[i];
        var pm3 = A.createPortalMesh(item.r, item.pair);
        pm3.group.position.set(item.x, 0, item.y);
        this.scene.add(pm3.group);
        this._portals.push(pm3);
      }
    }
    // 精细卡通立体灌木丛（支持轻微随风摇曳）
    if (state.bushes) {
      for (i = 0; i < state.bushes.length; i++) {
        item = state.bushes[i];
        var bm = A.createBushMesh(item.r);
        bm.position.set(item.x, 0, item.y);
        this.scene.add(bm);
        this._bushes3d.push({ mesh: bm, phase: i * 1.1 });
      }
    }
  };

  /** 木箱受击 / 破碎 3D 迷你爆炸 + 木屑木板飞溅 + 拟物木头音效 */
  Renderer3D.prototype._spawnCrateHit = function (x, y, r, now, destroyed) {
    if (global.TankAudio && Math.hypot(x - this.camera.x, y - this.camera.y) < 880) {
      if (destroyed && global.TankAudio.crateBreak) global.TankAudio.crateBreak();
      else if (!destroyed && global.TankAudio.crateHit) global.TankAudio.crateHit();
    }
    // 1) 表面可见的亮橙爆炸火球 + 扩散环
    var flash = new THREE.Mesh(
      new THREE.SphereGeometry(destroyed ? 18 : 12, 10, 8),
      new THREE.MeshBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: 0.92 })
    );
    flash.position.set(x, destroyed ? 20 : 28, y);
    var ring = new THREE.Mesh(
      new THREE.RingGeometry(0.75, 1, 20),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(x, destroyed ? 4 : 22, y);
    this.scene.add(flash); this.scene.add(ring);
    this._fx3d.push({
      kind: 'mini_boom',
      f: { born: now, duration: destroyed ? 380 : 240 },
      meshes: [flash, ring],
      rad: destroyed ? 46 : 28
    });

    // 2) 木屑 / 木板碎片抛物线飞溅（从木箱外缘向外炸飞，不被箱体遮挡）
    var count = destroyed ? 10 : 6;
    var parts = [];
    var woodGeo = new THREE.BoxGeometry(destroyed ? 11 : 6.5, destroyed ? 4 : 3, destroyed ? 5 : 3.5);
    var woodCols = [0xd4954e, 0x92400e, 0xfef08a];
    for (var i = 0; i < count; i++) {
      var ang = (i / count) * Math.PI * 2 + Math.random() * 0.4;
      var sx = x + Math.cos(ang) * (r * 0.85);
      var sz = y + Math.sin(ang) * (r * 0.85);
      var m = new THREE.Mesh(
        woodGeo,
        new THREE.MeshStandardMaterial({ color: woodCols[i % 3], roughness: 0.82 })
      );
      m.position.set(sx, 22, sz);
      var spd = (destroyed ? 95 : 70) + Math.random() * 85;
      m.userData = { sx: sx, sz: sz, vx: Math.cos(ang) * spd, vy: (destroyed ? 125 : 85) + Math.random() * 55, vz: Math.sin(ang) * spd };
      this.scene.add(m);
      parts.push(m);
    }
    this._fx3d.push({
      kind: 'wall_debris',
      f: { born: now, duration: destroyed ? 620 : 380 },
      meshes: parts
    });
  };

  /** 墙体被炸毁时生成 10 块红砖碎块 3D 抛物线飞溅 + 拟物砖石崩塌音效 */
  Renderer3D.prototype._spawnWallDebris = function (wm, now) {
    var wx = (wm.sx + wm.ex) / 2, wy = (wm.sy + wm.ey) / 2;
    if (global.TankAudio && global.TankAudio.wallBreak && Math.hypot(wx - this.camera.x, wy - this.camera.y) < 920) {
      global.TankAudio.wallBreak();
    }
    var parts = [];
    var brickGeo = new THREE.BoxGeometry(10, 6, 7);
    var brickCols = [0xcf583e, 0xb84732, 0xe6dccb];
    for (var i = 0; i < 10; i++) {
      var u = (i + 0.5) / 10;
      var bx = wm.sx + (wm.ex - wm.sx) * u;
      var bz = wm.sy + (wm.ey - wm.sy) * u;
      var m = new THREE.Mesh(
        brickGeo,
        new THREE.MeshStandardMaterial({ color: brickCols[i % 3], roughness: 0.8 })
      );
      m.position.set(bx, 20, bz);
      var ang = Math.random() * Math.PI * 2;
      var spd = 70 + Math.random() * 110;
      m.userData = { sx: bx, sz: bz, vx: Math.cos(ang) * spd, vy: 110 + Math.random() * 80, vz: Math.sin(ang) * spd };
      this.scene.add(m);
      parts.push(m);
    }
    this._fx3d.push({
      kind: 'wall_debris',
      f: { born: now, duration: 720 },
      meshes: parts
    });
  };

  Renderer3D.prototype._syncWalls = function (brokenWalls, now) {
    for (var id in this._wallMeshes) {
      var wm = this._wallMeshes[id];
      if (wm.isBorder) continue;
      var until = brokenWalls && brokenWalls[id];
      var broken = !!(until && until > now);
      if (broken && !this._prevBrokenSet[id]) {
        this._spawnWallDebris(wm, now);
      }
      this._prevBrokenSet[id] = broken;
      if (broken) {
        var rem = until - now;
        if (rem <= 2500) {
          // 复原最后 2.5 秒：红砖墙从地面缓缓升起 + 红色警示框加速闪烁
          var riseT = Math.max(0.06, Math.min(1, 1 - rem / 2500));
          wm.body.visible = true;
          wm.cap.visible = true;
          wm.body.scale.y = riseT;
          wm.body.position.y = (wm.fullH * riseT) / 2;
          wm.cap.position.y = wm.fullH * riseT + 1.5;
          if (wm.warn) {
            wm.warn.visible = true;
            wm.warn.material.color.setHex(0xdc2626);
            wm.warn.material.opacity = 0.28 + 0.54 * Math.abs(Math.sin(now * 0.018));
          }
        } else {
          wm.body.visible = false;
          wm.cap.visible = false;
          if (wm.warn) {
            wm.warn.visible = true;
            wm.warn.material.color.setHex(0xd6d3d1);
            wm.warn.material.opacity = 0.22;
          }
        }
      } else {
        wm.body.visible = true;
        wm.cap.visible = true;
        wm.body.scale.y = 1;
        wm.body.position.y = wm.fullH / 2;
        wm.cap.position.y = wm.fullH + 1.5;
        if (wm.warn) wm.warn.visible = false;
      }
    }
  };

  Renderer3D.prototype._syncDynamicObjects = function (state, now) {
    var sh = A.getShared();
    var i, k, id, seen;

    // 1) 木箱（带受击白闪抖动 + 表面受击爆炸/木屑飞溅 + 破碎木板爆炸）
    seen = Object.create(null);
    var crates = state.crates || [];
    for (i = 0; i < crates.length; i++) {
      var cr = crates[i];
      if (!cr || cr.hp <= 0) continue;
      seen[cr.id] = true;
      var ce = this._crates[cr.id];
      if (!ce) {
        var sz = cr.r * 1.85;
        var cMesh = new THREE.Mesh(
          new THREE.BoxGeometry(sz, sz * 0.85, sz),
          new THREE.MeshStandardMaterial({ map: sh.crateTex, roughness: 0.78 })
        );
        cMesh.castShadow = true; cMesh.receiveShadow = true;
        this.scene.add(cMesh);
        ce = this._crates[cr.id] = {
          mesh: cMesh, lastHp: cr.hp, x: cr.x, y: cr.y, r: cr.r, hitUntil: 0
        };
      }
      if (cr.hp < ce.lastHp) {
        ce.hitUntil = now + 110;
        this._spawnCrateHit(cr.x, cr.y, cr.r, now, false);
      }
      ce.lastHp = cr.hp;
      ce.x = cr.x; ce.y = cr.y; ce.r = cr.r;
      var cHit = ce.hitUntil > now;
      ce.mesh.material.emissive.setHex(cHit ? 0xffffff : 0x000000);
      ce.mesh.material.emissiveIntensity = cHit ? 0.65 : 0;
      var cJolt = cHit ? Math.sin(((ce.hitUntil - now) / 110) * Math.PI) * 0.14 : 0;
      ce.mesh.rotation.set(cJolt, 0, cJolt);
      ce.mesh.position.set(cr.x, cr.r * 0.78, cr.y);
      ce.mesh.visible = true;
    }
    for (k in this._crates) {
      if (!seen[k]) {
        var deadC = this._crates[k];
        this._spawnCrateHit(deadC.x, deadC.y, deadC.r, now, true);
        this.scene.remove(deadC.mesh);
        this._disposeMesh(deadC.mesh);
        delete this._crates[k];
      }
    }

    // 2) 连锁爆炸油桶
    seen = Object.create(null);
    var barrels = state.barrels || [];
    for (i = 0; i < barrels.length; i++) {
      var br = barrels[i];
      seen[br.id] = true;
      var bm = this._barrels[br.id];
      if (!bm) {
        bm = new THREE.Mesh(
          new THREE.CylinderGeometry(br.r * 0.82, br.r * 0.86, 36, 16),
          new THREE.MeshStandardMaterial({ map: sh.barrelTex, roughness: 0.45, metalness: 0.25 })
        );
        bm.castShadow = true; bm.receiveShadow = true;
        this.scene.add(bm);
        this._barrels[br.id] = bm;
      }
      bm.position.set(br.x, 18, br.y);
    }
    for (k in this._barrels) if (!seen[k]) { this.scene.remove(this._barrels[k]); this._disposeMesh(this._barrels[k]); delete this._barrels[k]; }

    // 3) 定时开合激光门
    var gates = state.laserGates || [];
    for (i = 0; i < gates.length; i++) {
      var g = gates[i];
      var gm = this._laserGates[g.id];
      if (!gm) {
        var gdx = g.endX - g.startX, gdy = g.endY - g.startY;
        var glen = Math.hypot(gdx, gdy);
        var grp = new THREE.Group();
        grp.position.set((g.startX + g.endX) / 2, 0, (g.startY + g.endY) / 2);
        grp.rotation.y = -Math.atan2(gdy, gdx);
        var postGeo = new THREE.CylinderGeometry(8, 10, 34, 10);
        var postMat = new THREE.MeshStandardMaterial({ color: 0x1f2937, roughness: 0.4, metalness: 0.5 });
        var p1 = new THREE.Mesh(postGeo, postMat); p1.position.set(-glen / 2, 17, 0); p1.castShadow = true;
        var p2 = new THREE.Mesh(postGeo, postMat); p2.position.set(glen / 2, 17, 0); p2.castShadow = true;
        var beam = new THREE.Mesh(
          new THREE.CylinderGeometry(4, 4, glen, 8),
          new THREE.MeshBasicMaterial({ color: 0xef4444, transparent: true, opacity: 0.85 })
        );
        beam.rotation.z = Math.PI / 2; beam.position.y = 18;
        var ledMat = new THREE.MeshBasicMaterial({ color: 0xef4444 });
        var l1 = new THREE.Mesh(new THREE.SphereGeometry(4.5, 8, 8), ledMat); l1.position.set(-glen / 2, 36, 0);
        var l2 = new THREE.Mesh(new THREE.SphereGeometry(4.5, 8, 8), ledMat); l2.position.set(glen / 2, 36, 0);
        grp.add(p1); grp.add(p2); grp.add(beam); grp.add(l1); grp.add(l2);
        this.scene.add(grp);
        gm = this._laserGates[g.id] = { beam: beam, ledMat: ledMat };
      }
      gm.beam.visible = !!g.active;
      gm.beam.material.opacity = 0.65 + 0.3 * Math.sin(now * 0.025);
      gm.ledMat.color.setHex(g.active ? 0xef4444 : 0x22c55e);
    }

    // 4) 地雷陷阱
    seen = Object.create(null);
    var mines = state.mines || [];
    var me = null;
    for (i = 0; i < state.players.length; i++) if (state.players[i].playerId === state.myId) { me = state.players[i]; break; }
    for (i = 0; i < mines.length; i++) {
      var mn = mines[i];
      var isMine = mn.ownerId === state.myId;
      if (!isMine && me && Math.hypot(mn.x - me.x, mn.y - me.y) > 130) continue;
      seen[mn.id] = true;
      var mm = this._mines[mn.id];
      if (!mm) {
        mm = new THREE.Mesh(
          new THREE.CylinderGeometry(10, 12, 4, 12),
          new THREE.MeshStandardMaterial({ color: 0x263238, emissive: 0xef4444, emissiveIntensity: 0.5, transparent: true, opacity: 0.72 })
        );
        this.scene.add(mm);
        this._mines[mn.id] = mm;
      }
      mm.position.set(mn.x, 2, mn.y);
      mm.material.opacity = isMine ? 0.78 : 0.45;
    }
    for (k in this._mines) if (!seen[k]) { this.scene.remove(this._mines[k]); this._disposeMesh(this._mines[k]); delete this._mines[k]; }

    // 5) 15 种悬浮旋转 3D 道具
    seen = Object.create(null);
    var pickups = state.pickups || [];
    for (i = 0; i < pickups.length; i++) {
      var pk = pickups[i];
      seen[pk.pickupId] = true;
      var pm = this._pickups[pk.pickupId];
      if (!pm) {
        pm = A.createPickupMesh(pk.type);
        this.scene.add(pm.group);
        this._pickups[pk.pickupId] = pm;
      }
      pm.group.position.set(pk.x, 0, pk.y);
      pm.body.position.y = 18 + Math.sin(now * 0.004 + i) * 4;
      pm.body.rotation.y = now * 0.0022 + i;
      pm.body.rotation.x = Math.sin(now * 0.002 + i) * 0.3;
    }
    for (k in this._pickups) if (!seen[k]) { this.scene.remove(this._pickups[k].group); delete this._pickups[k]; }

    // 6) 精细 3D 黄金空投（高空红白降落伞摇曳空降 -> 落地黄金装甲补给箱 + 悬浮星徽）
    if (state.airdrop && (state.airdrop.phase === 'incoming' || state.airdrop.phase === 'landed')) {
      if (!this._airdropGroup) {
        this._airdropGroup = A.createAirdropMesh();
        this.scene.add(this._airdropGroup.group);
      }
      var ad = this._airdropGroup;
      ad.group.visible = true;
      ad.group.position.set(state.airdrop.x, 0, state.airdrop.y);
      ad.targetRing.scale.setScalar(1 + Math.sin(now * 0.008) * 0.12);
      if (state.airdrop.phase === 'incoming') {
        var remAd = Math.max(0, (state.airdrop.landAt || now) - now);
        var prog = Math.max(0, Math.min(1, 1 - remAd / 5000));
        ad.dropBody.position.y = 14 + (1 - prog) * 260;
        ad.dropBody.rotation.z = Math.sin(now * 0.0055) * 0.14 * (1 - prog);
        ad.dropBody.rotation.y = now * 0.0008;
        ad.chuteGrp.visible = true;
        ad.starCrest.visible = false;
        ad.beam.material.opacity = 0.16 + 0.16 * Math.sin(now * 0.01);
      } else {
        ad.dropBody.position.y = 14;
        ad.dropBody.rotation.z = 0;
        ad.dropBody.rotation.y = now * 0.0014;
        ad.chuteGrp.visible = false;
        ad.starCrest.visible = true;
        ad.starCrest.rotation.y = now * 0.004;
        ad.starCrest.position.y = 28 + Math.sin(now * 0.005) * 3;
        ad.beam.material.opacity = 0.14;
      }
    } else if (this._airdropGroup) {
      this._airdropGroup.group.visible = false;
    }

    // 7) 限时狂暴积分圈
    if (state.frenzyZone) {
      if (!this._frenzyMesh) {
        var fz = new THREE.Mesh(
          new THREE.RingGeometry(0.88, 1, 48),
          new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.55 })
        );
        fz.rotation.x = -Math.PI / 2;
        this.scene.add(fz);
        this._frenzyMesh = fz;
      }
      this._frenzyMesh.visible = true;
      this._frenzyMesh.position.set(state.frenzyZone.x, 2, state.frenzyZone.y);
      this._frenzyMesh.scale.setScalar(state.frenzyZone.r);
    } else if (this._frenzyMesh) {
      this._frenzyMesh.visible = false;
    }

    // 8) 3D 子弹（带发光流光拖尾 + 贴地柔和投影阴影，提升 2.5D 高度感）
    seen = Object.create(null);
    var bullets = state.bullets || [];
    var baseBr = this.gameConfig.bullet.radius || 4.5;
    for (i = 0; i < bullets.length; i++) {
      var b = bullets[i];
      seen[b.bulletId] = true;
      var bm3 = this._bullets[b.bulletId];
      if (!bm3) {
        var bGrp = new THREE.Group();
        var core = new THREE.Mesh(
          this._sharedGeo.bulletCore,
          new THREE.MeshStandardMaterial({ color: 0xffb02e, emissive: 0xff8f00, emissiveIntensity: 0.75, roughness: 0.2 })
        );
        var tail = new THREE.Mesh(
          this._sharedGeo.bulletTail,
          new THREE.MeshBasicMaterial({ color: 0xffb02e, transparent: true, opacity: 0.58 })
        );
        tail.position.x = -4.5;
        var bShad = new THREE.Mesh(
          this._sharedGeo.bulletShad,
          new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.24 })
        );
        bGrp.add(core); bGrp.add(tail); bGrp.add(bShad);
        this.scene.add(bGrp);
        bm3 = this._bullets[b.bulletId] = { group: bGrp, core: core, tail: tail, shad: bShad };
      }
      var br = b.giant ? baseBr * 2.2 : baseBr;
      var bounced = (b.bounceCount || 0) > 0;
      var colHex = b.laser ? 0x22d3ee : (b.frost ? 0x38bdf8 : (b.homing ? 0xec4899 : (bounced ? 0xef4444 : (b.giant ? 0xff6d00 : 0xffb02e))));
      bm3.core.material.color.setHex(colHex);
      bm3.core.material.emissive.setHex(colHex);
      bm3.tail.material.color.setHex(colHex);
      bm3.group.position.set(b.x, 18, b.y);
      var bAng = Math.atan2(b.velocityY || 0, b.velocityX || 1);
      bm3.group.rotation.y = -bAng;
      bm3.group.scale.set(b.laser ? br * 2.2 : br, br, br);
      bm3.shad.position.y = -16.4 / br;
    }
    for (k in this._bullets) if (!seen[k]) {
      var deadB = this._bullets[k];
      this.scene.remove(deadB.group);
      deadB.core.material.dispose();
      deadB.tail.material.dispose();
      deadB.shad.material.dispose();
      delete this._bullets[k];
    }
  };

  Renderer3D.prototype._syncPlayers = function (state, now) {
    var players = state.players || [];
    var myId = state.myId;
    var bushes = state.bushes || [];
    var profiles = state.profiles || {};
    var bountyMap = state.bountyMap || {};
    var invulnMap = state.invulnMap || {};
    var statusMap = state.statusMap || {};

    var me = null, i;
    for (i = 0; i < players.length; i++) if (players[i].playerId === myId) { me = players[i]; break; }
    var myBush = me ? inWhichBush(me.x, me.y, bushes) : -1;

    var seen = Object.create(null);
    var visibleLabels = [];

    for (i = 0; i < players.length; i++) {
      var p = players[i];
      var isMe = p.playerId === myId;
      seen[p.playerId] = true;
      var tm = this._players[p.playerId];
      if (!tm) {
        var pf0 = profiles[p.playerId] || {};
        tm = A.createTankMesh(pf0.skin || (isMe ? 'amber' : 'cobalt'), pf0.tankClass || 'balanced');
        this.scene.add(tm.root);
        this._players[p.playerId] = tm;
      }

      // 尸体 1.5s 后隐藏，或草丛远程敌方隐身
      var pBush = inWhichBush(p.x, p.y, bushes);
      var hiddenInBush = !isMe && p.alive && pBush >= 0 && pBush !== myBush && me && Math.hypot(p.x - me.x, p.y - me.y) > 175;
      if ((!p.alive && p.hideCorpse) || hiddenInBush) {
        tm.root.visible = false;
        continue;
      }
      tm.root.visible = true;

      var pf = profiles[p.playerId] || {};
      var extraSt = statusMap[p.playerId] || {};
      tm.setStyle(pf.skin || (isMe ? 'amber' : 'cobalt'), pf.tankClass || 'balanced', p.alive);

      // 位置与迷你化缩放 + 拾取道具 Q 弹放大回弹动效
      tm.root.position.set(p.x, 0, p.y);
      var bounceBoost = (tm.bounceUntil > now) ? (1 + 0.24 * Math.sin(((tm.bounceUntil - now) / 260) * Math.PI)) : 1;
      var targetScale = (extraSt.mini ? 0.7 : 1.0) * bounceBoost;
      tm.root.scale.setScalar(tm.root.scale.x + (targetScale - tm.root.scale.x) * 0.28);

      // 车身沿移动方向平滑转向 + 冲刺微微抬头 + 行驶履带尘土/冰花粒子
      var spd = Math.hypot(p.velX || 0, p.velY || 0);
      if (spd > 20 && p.alive) {
        var moveAng = Math.atan2(p.velY, p.velX);
        tm.hullYaw = lerpAngle(tm.hullYaw, -moveAng, 0.22);
        var lastD = this._lastDustAt[p.playerId] || 0;
        var dustGap = p.sprint ? 75 : 135;
        if (spd > 95 && now - lastD >= dustGap && this._fx3d.length < 70) {
          this._lastDustAt[p.playerId] = now;
          var onIceD = inWhichBush(p.x, p.y, this._iceZonesData) >= 0;
          var inMudD = inWhichBush(p.x, p.y, this._mudZonesData) >= 0;
          var dCol = onIceD ? 0xe0f2fe : (inMudD ? 0x6b472b : 0xd6d3c4);
          var puff = new THREE.Mesh(
            this._sharedGeo.dust,
            new THREE.MeshBasicMaterial({ color: dCol, transparent: true, opacity: 0.65 })
          );
          var dustR = p.sprint ? 4.8 : 3.6;
          puff.scale.setScalar(dustR);
          puff.userData.baseR = dustR;
          var bx = p.x - Math.cos(moveAng) * 18 + (Math.random() - 0.5) * 10;
          var bz = p.y - Math.sin(moveAng) * 18 + (Math.random() - 0.5) * 10;
          puff.position.set(bx, 5, bz);
          this.scene.add(puff);
          this._fx3d.push({ kind: 'dust', f: { born: now, duration: 360 }, meshes: [puff] });
        }
      }
      // 更新自己坦克前方 2.5D 地面瞄准准星
      if (isMe && this._aimRing) {
        this._aimRing.visible = !!p.alive;
        if (p.alive) {
          var aimA = p.aimAngle || 0;
          this._aimRing.position.set(p.x + Math.cos(aimA) * 160, 2.5, p.y + Math.sin(aimA) * 160);
          this._aimRing.rotation.y = now * 0.002;
        }
      }
      tm.hullGroup.rotation.y = tm.hullYaw;
      tm.hullGroup.rotation.z = p.alive ? (p.sprint && spd > 40 ? 0.08 : 0) : 0.28; // 阵亡歪倒

      // 受击 95ms 瞬时白闪 + 车身轻微后仰抖动
      var isHitFlashing = tm.hitFlashUntil > now && p.alive;
      if (tm.setHitFlash) tm.setHitFlash(isHitFlashing);
      tm.hullGroup.rotation.x = isHitFlashing ? Math.sin(((tm.hitFlashUntil - now) / 95) * Math.PI) * 0.18 : 0;

      // 炮塔独立瞄准 + 开火后坐力回弹与炮口火光
      tm.turretGroup.rotation.y = -(p.aimAngle || 0);
      var recEnd = this._recoil[p.playerId] || 0;
      var recT = recEnd > now ? (recEnd - now) / 150 : 0;
      tm.barrelGroup.position.x = 8 - recT * 7.5;
      tm.muzzleFlash.visible = recT > 0.55;
      tm.flame.visible = !!(p.alive && p.sprint && spd > 40);
      if (tm.flame.visible) tm.flame.scale.setScalar(0.85 + Math.random() * 0.35);

      // 3D 状态光环
      tm.shieldMesh.visible = !!(p.alive && p.shield > 0);
      tm.invulnMesh.visible = !!(p.alive && invulnMap[p.playerId] && invulnMap[p.playerId] > now);
      if (tm.invulnMesh.visible) tm.invulnMesh.rotation.y = now * 0.005;
      tm.frostMesh.visible = !!(p.alive && extraSt.slowed);
      tm.phaseMesh.visible = !!(p.alive && p.phased);
      tm.crownMesh.visible = !!(p.alive && (bountyMap[p.playerId] || 0) >= 3);
      if (tm.crownMesh.visible) tm.crownMesh.rotation.z = now * 0.003;

      visibleLabels.push({ p: p, isMe: isMe, inBush: isMe && pBush >= 0 });
    }

    for (var pid in this._players) {
      if (!seen[pid]) {
        this.scene.remove(this._players[pid].root);
        delete this._players[pid];
      }
    }
    return visibleLabels;
  };

  // ---- 3D 高射炮抛物线 + 爆炸冲击波 + 碎裂粒子 ----
  Renderer3D.prototype._syncFx3D = function (fxList, now) {
    if (fxList) {
      for (var i = 0; i < fxList.length; i++) {
        var f = fxList[i];
        if (this._seenFx.has(f)) continue;
        this._seenFx.add(f);
        if (f.kind === 'launch') {
          var shell = new THREE.Mesh(
            new THREE.SphereGeometry(7, 10, 8),
            new THREE.MeshStandardMaterial({ color: 0xff5a2e, emissive: 0xff5a2e, emissiveIntensity: 0.7 })
          );
          var shellShad = new THREE.Mesh(
            new THREE.CircleGeometry(10, 12),
            new THREE.MeshBasicMaterial({ color: 0x0f172a, transparent: true, opacity: 0.3 })
          );
          shellShad.rotation.x = -Math.PI / 2;
          shellShad.position.set(f.fromX, 1.8, f.fromY);
          var warnR = f.radius || (this.gameConfig.artillery && this.gameConfig.artillery.explodeRadius) || 100;
          var warnRing = new THREE.Mesh(
            new THREE.RingGeometry(warnR * 0.9, warnR, 32),
            new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.65 })
          );
          warnRing.rotation.x = -Math.PI / 2;
          warnRing.position.set(f.toX, 2, f.toY);
          var innerRing = new THREE.Mesh(
            new THREE.RingGeometry(0.85, 1, 28),
            new THREE.MeshBasicMaterial({ color: 0xff5722, side: THREE.DoubleSide, transparent: true, opacity: 0.75 })
          );
          innerRing.rotation.x = -Math.PI / 2;
          innerRing.position.set(f.toX, 2.5, f.toY);
          this.scene.add(shell); this.scene.add(warnRing); this.scene.add(innerRing); this.scene.add(shellShad);
          this._fx3d.push({ kind: 'launch', f: f, meshes: [shell, warnRing, innerRing, shellShad], warnR: warnR });
        } else if (f.kind === 'boom') {
          // 精细复合高射炮/油桶爆炸：白热核 + 橙红火球 + 5 团卡通蘑菇烟云 + 双层冲击波 + 短暂焦黑弹坑
          var meshesB = [];
          var coreB = new THREE.Mesh(
            new THREE.SphereGeometry(1, 12, 10),
            new THREE.MeshBasicMaterial({ color: 0xfffbeb, transparent: true, opacity: 0.95 })
          );
          coreB.position.set(f.x, 14, f.y);
          var fireB = new THREE.Mesh(
            new THREE.SphereGeometry(1, 14, 10),
            new THREE.MeshBasicMaterial({ color: 0xff6d00, transparent: true, opacity: 0.8 })
          );
          fireB.position.set(f.x, 16, f.y);
          var wave1 = new THREE.Mesh(
            new THREE.RingGeometry(0.84, 1, 32),
            new THREE.MeshBasicMaterial({ color: 0xef4444, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
          );
          wave1.rotation.x = -Math.PI / 2; wave1.position.set(f.x, 3, f.y);
          var crater = new THREE.Mesh(
            new THREE.CircleGeometry((f.radius || 100) * 0.55, 20),
            new THREE.MeshBasicMaterial({ color: 0x262626, transparent: true, opacity: 0.45 })
          );
          crater.rotation.x = -Math.PI / 2; crater.position.set(f.x, 1.8, f.y);
          meshesB.push(coreB, fireB, wave1, crater);
          this.scene.add(coreB); this.scene.add(fireB); this.scene.add(wave1); this.scene.add(crater);
          for (var sm = 0; sm < 5; sm++) {
            var sa = (sm / 5) * Math.PI * 2 + 0.4;
            var smoke = new THREE.Mesh(
              new THREE.SphereGeometry(12 + (sm % 2) * 5, 9, 8),
              new THREE.MeshStandardMaterial({ color: sm % 2 === 0 ? 0x6b7280 : 0x9ca3af, roughness: 0.95, transparent: true, opacity: 0.72 })
            );
            smoke.position.set(f.x + Math.cos(sa) * 16, 18, f.y + Math.sin(sa) * 16);
            smoke.userData = { ox: Math.cos(sa) * 42, oz: Math.sin(sa) * 42, rise: 58 + (sm % 3) * 18 };
            this.scene.add(smoke);
            meshesB.push(smoke);
          }
          this._fx3d.push({ kind: 'boom', f: f, meshes: meshesB, rad: f.radius || 100 });
        } else if (f.kind === 'spark') {
          // 子弹撞墙/木箱 3D 迷你爆炸闪光 + 火星四溅
          var sFlash = new THREE.Mesh(
            new THREE.SphereGeometry(9, 8, 8),
            new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.92 })
          );
          sFlash.position.set(f.x, 22, f.y);
          var sRing = new THREE.Mesh(
            new THREE.RingGeometry(0.7, 1, 16),
            new THREE.MeshBasicMaterial({ color: 0xf97316, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
          );
          sRing.rotation.x = -Math.PI / 2;
          sRing.position.set(f.x, 20, f.y);
          this.scene.add(sFlash); this.scene.add(sRing);
          this._fx3d.push({ kind: 'mini_boom', f: { born: now, duration: 220 }, meshes: [sFlash, sRing], rad: 24 });

          var spList = [];
          var spGeo = new THREE.SphereGeometry(2.8, 6, 6);
          for (var sk = 0; sk < 6; sk++) {
            var sm2 = new THREE.Mesh(spGeo, new THREE.MeshBasicMaterial({ color: sk % 2 === 0 ? 0xfef08a : 0xf97316, transparent: true, opacity: 0.95 }));
            sm2.position.set(f.x, 22, f.y);
            var ska = (sk / 6) * Math.PI * 2 + Math.random() * 0.5;
            sm2.userData = { sx: f.x, sz: f.y, vx: Math.cos(ska) * 105, vy: 75 + Math.random() * 45, vz: Math.sin(ska) * 105 };
            this.scene.add(sm2);
            spList.push(sm2);
          }
          this._fx3d.push({ kind: 'wall_debris', f: f, meshes: spList });
        } else if (f.kind === 'pickup_burst') {
          // 道具拾取 3D 彩色光柱 + 扩散环 + 螺旋上升星尘 + 坦克 Q 弹
          var pkMeta = A.PICKUP_META[f.pickupType] || A.PICKUP_META.bounce;
          var pCol = pkMeta.color;
          if (f.playerId && this._players[f.playerId]) {
            this._players[f.playerId].bounceUntil = now + 260;
          }
          var pMeshes = [];
          var pillar = new THREE.Mesh(
            new THREE.CylinderGeometry(10, 18, 95, 14, 1, true),
            new THREE.MeshBasicMaterial({ color: pCol, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
          );
          pillar.position.set(f.x, 48, f.y);
          var pring = new THREE.Mesh(
            new THREE.RingGeometry(12, 18, 22),
            new THREE.MeshBasicMaterial({ color: pkMeta.glow, side: THREE.DoubleSide, transparent: true, opacity: 0.9 })
          );
          pring.rotation.x = -Math.PI / 2; pring.position.set(f.x, 3, f.y);
          pMeshes.push(pillar, pring);
          this.scene.add(pillar); this.scene.add(pring);
          for (var st = 0; st < 6; st++) {
            var star = new THREE.Mesh(
              new THREE.OctahedronGeometry(4, 0),
              new THREE.MeshBasicMaterial({ color: pkMeta.glow, transparent: true, opacity: 0.95 })
            );
            star.userData = { ang: (st / 6) * Math.PI * 2 };
            star.position.set(f.x, 12, f.y);
            this.scene.add(star);
            pMeshes.push(star);
          }
          this._fx3d.push({ kind: 'pickup_burst', f: f, meshes: pMeshes });
        } else if (f.kind === 'tank_shatter') {
          var parts = [];
          var pGeo = new THREE.BoxGeometry(6, 6, 6);
          for (var sp = 0; sp < 10; sp++) {
            var pm = new THREE.Mesh(pGeo, new THREE.MeshStandardMaterial({ color: sp % 2 === 0 ? 0xe59024 : 0x374151, roughness: 0.5 }));
            pm.position.set(f.x, 16, f.y);
            var ang = (sp / 10) * Math.PI * 2;
            pm.userData = { vx: Math.cos(ang) * (90 + (sp % 3) * 45), vy: 120 + (sp % 3) * 40, vz: Math.sin(ang) * (90 + (sp % 3) * 45) };
            this.scene.add(pm);
            parts.push(pm);
          }
          this._fx3d.push({ kind: 'shatter', f: f, meshes: parts });
        }
      }
    }

    var keep = [];
    for (var j = 0; j < this._fx3d.length; j++) {
      var item = this._fx3d[j];
      var t = (now - item.f.born) / item.f.duration;
      if (t >= 1) {
        for (var m = 0; m < item.meshes.length; m++) {
          this.scene.remove(item.meshes[m]);
          this._disposeMesh(item.meshes[m]);
        }
        continue;
      }
      if (item.kind === 'launch') {
        var arcY = 18 + Math.sin(Math.PI * t) * 240;
        var lx = item.f.fromX + (item.f.toX - item.f.fromX) * t;
        var lz = item.f.fromY + (item.f.toY - item.f.fromY) * t;
        item.meshes[0].position.set(lx, arcY, lz);
        item.meshes[2].scale.setScalar(Math.max(4, item.warnR * (1 - t)));
        if (item.meshes[3]) {
          item.meshes[3].position.set(lx, 1.8, lz);
          item.meshes[3].scale.setScalar(0.65 + 0.65 * (1 - Math.sin(Math.PI * t)));
        }
      } else if (item.kind === 'boom') {
        var coreM = item.meshes[0], fireM = item.meshes[1], waveM = item.meshes[2], craterM = item.meshes[3];
        coreM.scale.setScalar(item.rad * (0.28 + 0.35 * t));
        coreM.material.opacity = Math.max(0, 1 - t * 2.2);
        fireM.scale.setScalar(item.rad * (0.22 + 0.65 * t));
        fireM.material.opacity = 0.78 * (1 - t);
        waveM.scale.setScalar(item.rad * (0.18 + 0.95 * t));
        waveM.material.opacity = 0.88 * (1 - t);
        craterM.material.opacity = 0.48 * (1 - t);
        for (var si = 4; si < item.meshes.length; si++) {
          var smk = item.meshes[si], sud = smk.userData;
          smk.position.set(item.f.x + sud.ox * t, 18 + sud.rise * t, item.f.y + sud.oz * t);
          smk.scale.setScalar(0.8 + t * 1.15);
          smk.material.opacity = 0.72 * (1 - t);
        }
      } else if (item.kind === 'wall_debris') {
        var dSec = (now - item.f.born) / 1000;
        for (var di = 0; di < item.meshes.length; di++) {
          var dm = item.meshes[di], dud = dm.userData;
          dm.position.set(dud.sx + dud.vx * dSec, Math.max(3, 20 + dud.vy * dSec - 380 * dSec * dSec), dud.sz + dud.vz * dSec);
          dm.rotation.x += 0.22; dm.rotation.y += 0.16;
          dm.scale.setScalar(Math.max(0.1, 1 - t * 0.8));
        }
      } else if (item.kind === 'pickup_burst') {
        var pil = item.meshes[0], prg = item.meshes[1];
        pil.scale.set(1 + t * 0.6, 1 + t * 0.4, 1 + t * 0.6);
        pil.material.opacity = 0.55 * (1 - t);
        prg.scale.setScalar(1 + t * 2.2);
        prg.material.opacity = 0.9 * (1 - t);
        for (var sti = 2; sti < item.meshes.length; sti++) {
          var stm = item.meshes[sti], stAng = stm.userData.ang + t * 4.5;
          var stR = 14 + t * 22;
          stm.position.set(item.f.x + Math.cos(stAng) * stR, 12 + t * 65, item.f.y + Math.sin(stAng) * stR);
          stm.rotation.y += 0.2;
          stm.material.opacity = 1 - t;
        }
      } else if (item.kind === 'mini_boom') {
        var mf = item.meshes[0], mr = item.meshes[1];
        mf.scale.setScalar(0.7 + t * 1.1);
        mf.material.opacity = 0.92 * (1 - t);
        mr.scale.setScalar(Math.max(4, item.rad * (0.25 + 0.95 * t)));
        mr.material.opacity = 0.88 * (1 - t);
      } else if (item.kind === 'dust') {
        var dp = item.meshes[0];
        dp.position.y += 0.45;
        dp.scale.setScalar((dp.userData.baseR || 4) * (1 + t * 0.9));
        dp.material.opacity = 0.6 * (1 - t);
      } else if (item.kind === 'shatter') {
        var sec = (now - item.f.born) / 1000;
        for (var p = 0; p < item.meshes.length; p++) {
          var pm3 = item.meshes[p], ud = pm3.userData;
          pm3.position.set(item.f.x + ud.vx * sec, Math.max(3, 16 + ud.vy * sec - 340 * sec * sec), item.f.y + ud.vz * sec);
          pm3.rotation.x += 0.18; pm3.rotation.y += 0.14;
          pm3.scale.setScalar(1 - t * 0.75);
        }
      }
      keep.push(item);
    }
    this._fx3d = keep;
  };

  // ---- 2D 清晰叠加层（血条 / 昵称 / 段位 / 宿敌 / 飘字 / 表情气泡 / 受击红闪）----
  Renderer3D.prototype._drawOverlay = function (state, visibleLabels, now) {
    var ctx = this.octx;
    if (!ctx) return;
    ctx.clearRect(0, 0, this.screenW, this.screenH);

    var bountyMap = state.bountyMap || {};
    var nemesisId = state.nemesisId;
    var emotes = state.emotes || {};
    var i, sc;

    // 1) 坦克头顶：玩家 ID 在血条上方（紧凑不遮挡坦克）+ 格数血条
    var isMobOv = !!(document.body && document.body.classList.contains('is-mobile'));
    for (i = 0; i < visibleLabels.length; i++) {
      var item = visibleLabels[i], p = item.p, isMe = item.isMe;
      sc = this.projectToScreen(p.x, 42, p.y);
      if (!sc.visible || sc.x < -80 || sc.x > this.screenW + 80 || sc.y < -60 || sc.y > this.screenH + 60) continue;

      // 格数血条（每个格代表 1 点生命）
      var maxHp = Math.max(1, p.maxHealth || this.gameConfig.tank.maxHealth);
      var curHp = Math.max(0, Math.min(maxHp, p.health));
      var hpW = isMobOv ? 44 : 52;
      var hpH = isMobOv ? 5.5 : 6.5;
      var hpX = sc.x - hpW / 2, hpY = sc.y - 8;
      ctx.fillStyle = 'rgba(30,22,16,0.82)';
      ctx.fillRect(hpX - 1.5, hpY - 1.5, hpW + 3, hpH + 3);
      ctx.fillStyle = 'rgba(255,255,255,0.16)';
      ctx.fillRect(hpX, hpY, hpW, hpH);
      ctx.fillStyle = curHp > 1 ? '#22c55e' : '#ef4444';
      ctx.fillRect(hpX, hpY, hpW * (curHp / maxHp), hpH);
      // 绘制清晰生命格分割线（<=20 格每格一档，一眼看清剩余几滴血）
      if (maxHp > 1 && maxHp <= 20) {
        ctx.fillStyle = 'rgba(30,22,16,0.72)';
        for (var gIdx = 1; gIdx < maxHp; gIdx++) {
          var gx = Math.round(hpX + (hpW * gIdx) / maxHp);
          ctx.fillRect(gx, hpY, 1, hpH);
        }
      }

      // 玩家 ID 置于血条上方，字体紧凑不挡坦克
      var streak = bountyMap[p.playerId] || 0;
      var isNem = !isMe && nemesisId && p.playerId === nemesisId;
      var badge = '';
      if (p.alive && (streak >= 1 || isNem)) {
        badge = isNem ? '[宿敌]'
          : (streak >= 10 ? '[战神]' : (streak >= 7 ? '[统帅]' : (streak >= 5 ? '[王牌]' : (streak >= 3 ? '[猎手]' : (streak >= 2 ? '[精英]' : '[新锐]')))));
      }
      ctx.font = isMobOv ? '700 10px sans-serif' : '700 11.5px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = isMobOv ? 2.4 : 2.8;
      ctx.strokeStyle = 'rgba(255,255,255,0.95)';
      var label = (badge ? badge + ' ' : '') + p.nickname + (isMe ? '(你)' : '') + (item.inBush ? '[隐]' : '');
      var nameY = hpY - 4;
      ctx.strokeText(label, sc.x, nameY);
      ctx.fillStyle = isNem ? '#dc2626' : (isMe ? '#b45309' : '#1b1e23');
      ctx.fillText(label, sc.x, nameY);

      // 快捷表情气泡
      var em = emotes[p.playerId];
      if (em && em.until > now) {
        var left = em.until - now;
        ctx.save();
        ctx.globalAlpha = left < 350 ? Math.max(0, left / 350) : 1;
        ctx.beginPath();
        ctx.arc(sc.x, nameY - 22, 14, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(255,255,255,0.95)';
        ctx.fill();
        ctx.lineWidth = 1.5;
        ctx.strokeStyle = 'rgba(27,30,35,0.28)';
        ctx.stroke();
        ctx.font = '15px sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(em.emote, sc.x, nameY - 21);
        ctx.restore();
      }
    }

    // 1b) 受损木箱头顶血条（与 2.5D 风格一致的清晰描边分段血条）
    var cratesList = state.crates || [];
    for (i = 0; i < cratesList.length; i++) {
      var cr = cratesList[i];
      if (!cr || cr.hp <= 0 || cr.hp >= cr.maxHp) continue;
      sc = this.projectToScreen(cr.x, cr.r * 1.6 + 10, cr.y);
      if (!sc.visible || sc.x < -50 || sc.x > this.screenW + 50 || sc.y < -40 || sc.y > this.screenH + 40) continue;
      var cw = 36, ch = 6;
      var cx0 = sc.x - cw / 2, cy0 = sc.y - 6;
      ctx.fillStyle = 'rgba(42,31,20,0.78)';
      ctx.fillRect(cx0 - 1.5, cy0 - 1.5, cw + 3, ch + 3);
      ctx.fillStyle = '#ff9800';
      ctx.fillRect(cx0, cy0, cw * Math.max(0, cr.hp) / Math.max(1, cr.maxHp), ch);
      if (cr.maxHp > 1 && cr.maxHp <= 6) {
        ctx.fillStyle = 'rgba(42,31,20,0.55)';
        for (var seg = 1; seg < cr.maxHp; seg++) {
          ctx.fillRect(cx0 + (cw * seg) / cr.maxHp - 0.5, cy0, 1, ch);
        }
      }
    }

    // 2) 道具简短文字标（悬浮在 3D 道具上方，清晰辨认 15 种道具）
    var pickups = state.pickups || [];
    for (i = 0; i < pickups.length; i++) {
      var pk = pickups[i];
      var meta = A.PICKUP_META[pk.type];
      if (!meta) continue;
      sc = this.projectToScreen(pk.x, 34, pk.y);
      if (!sc.visible || sc.x < -20 || sc.x > this.screenW + 20 || sc.y < -20 || sc.y > this.screenH + 20) continue;
      ctx.font = '900 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeText(meta.mark, sc.x, sc.y);
      ctx.fillStyle = '#' + meta.color.toString(16).padStart(6, '0');
      ctx.fillText(meta.mark, sc.x, sc.y);
    }

    // 3) 伤害 / 护盾 / 拾取 / 连续增益飘字（支持 born 延迟错峰依次飘出）
    var fx = state.fx || [];
    for (i = 0; i < fx.length; i++) {
      var f = fx[i];
      if (f.kind !== 'float_text') continue;
      if (now < f.born) continue;
      var t = Math.max(0, Math.min(1, (now - f.born) / f.duration));
      sc = this.projectToScreen(f.x, 32 + t * 44, f.y);
      if (!sc.visible) continue;
      ctx.save();
      ctx.globalAlpha = t < 0.7 ? 1 : (1 - t) / 0.3;
      ctx.font = '900 ' + (f.size || 15) + 'px sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255,255,255,0.92)';
      ctx.strokeText(f.text, sc.x, sc.y);
      ctx.fillStyle = f.color || '#dc2626';
      ctx.fillText(f.text, sc.x, sc.y);
      ctx.restore();
    }

    // 4) 受击边缘红闪
    if (now < this._damageFlashUntil) {
      var a = ((this._damageFlashUntil - now) / this._damageFlashDur) * 0.32;
      var g = ctx.createRadialGradient(
        this.screenW / 2, this.screenH / 2, Math.min(this.screenW, this.screenH) * 0.25,
        this.screenW / 2, this.screenH / 2, Math.max(this.screenW, this.screenH) * 0.65
      );
      g.addColorStop(0, 'rgba(220,38,38,0)');
      g.addColorStop(1, 'rgba(220,38,38,' + a.toFixed(3) + ')');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, this.screenW, this.screenH);
    }
  };

  Renderer3D.prototype._disposeMesh = function (obj) {
    if (!obj) return;
    var sg = this._sharedGeo;
    if (obj.geometry && obj.geometry !== sg.bulletCore && obj.geometry !== sg.bulletTail && obj.geometry !== sg.bulletShad && obj.geometry !== sg.dust) {
      obj.geometry.dispose();
    }
    if (obj.material) {
      if (Array.isArray(obj.material)) {
        for (var i = 0; i < obj.material.length; i++) obj.material[i].dispose();
      } else {
        obj.material.dispose();
      }
    }
  };

  Renderer3D.prototype.render = function (state) {
    var now = state.nowPerf || performance.now();
    // 掉帧自适应：低画质档动态降像素比至 1.0，保持高帧率流畅
    var wantLow = !!state.lowQuality;
    if (wantLow !== this._lowQ) {
      this._lowQ = wantLow;
      this.gl.setPixelRatio(wantLow ? 1 : this.dpr);
    }
    this._ensureStaticGimmicks(state);

    // 旋转魔法漩涡传送阵 + 灌木丛随风摇曳 + 风车地标缓转
    for (var p = 0; p < this._portals.length; p++) {
      var pt = this._portals[p];
      if (pt.vortexDisc) pt.vortexDisc.rotation.z = -now * 0.0042 * pt.dir;
      if (pt.innerRing) pt.innerRing.rotation.z = now * 0.0026 * pt.dir;
      if (pt.orbsGrp) {
        pt.orbsGrp.rotation.y = now * 0.0022 * pt.dir;
        pt.orbsGrp.position.y = 13 + Math.sin(now * 0.004 + p) * 3;
      }
    }
    for (var bIdx = 0; bIdx < this._bushes3d.length; bIdx++) {
      var bb = this._bushes3d[bIdx];
      bb.mesh.rotation.z = Math.sin(now * 0.0018 + bb.phase) * 0.025;
    }
    for (var lIdx = 0; lIdx < this._landmarks.length; lIdx++) {
      if (this._landmarks[lIdx].bladePivot) {
        this._landmarks[lIdx].bladePivot.rotation.z = -now * 0.0018;
      }
    }

    // 冲刺/高速时镜头平滑拉远 7% 营造速度呼吸感
    var meSelf = null;
    if (state.players && state.myId) {
      for (var mi = 0; mi < state.players.length; mi++) {
        if (state.players[mi].playerId === state.myId) { meSelf = state.players[mi]; break; }
      }
    }
    var meSpd = meSelf ? Math.hypot(meSelf.velX || 0, meSelf.velY || 0) : 0;
    var targetZoom = (meSelf && meSelf.alive && (meSelf.sprint || meSpd > 290)) ? 1.075 : 1.0;
    this._sprintZoom += (targetZoom - this._sprintZoom) * 0.08;

    // 同步 3D 相机位置（2.5D 俯视 + 轻度震屏 + 移动端避开底部摇杆偏移）与跟随阳光阴影
    var distScale = this._camDistScale() * this._sprintZoom;
    var isMobCam = document.body && document.body.classList.contains('is-mobile');
    var mobZOffset = isMobCam ? 42 : 0;
    var shX = 0, shZ = 0;
    if (now < this._shake.until && this._shake.mag > 0.1) {
      var sr = (this._shake.until - now) / this._shake.dur;
      shX = (Math.random() * 2 - 1) * this._shake.mag * sr * 1.4;
      shZ = (Math.random() * 2 - 1) * this._shake.mag * sr * 1.4;
    }
    var cx = this.camera.x + shX;
    var cz = this.camera.y + shZ + mobZOffset;
    this.cam3d.position.set(cx, 780 * distScale, cz + 560 * distScale);
    this.cam3d.lookAt(cx, 0, cz);
    this.cam3d.updateMatrixWorld();

    this.sun.position.set(cx + 420, 760, cz + 360);
    this.sun.target.position.set(cx, 0, cz);
    this.sun.target.updateMatrixWorld();

    this._syncWalls(state.brokenWalls, now);
    this._syncDynamicObjects(state, now);
    var visibleLabels = this._syncPlayers(state, now);
    this._syncFx3D(state.fx, now);

    this.gl.render(this.scene, this.cam3d);
    this._drawOverlay(state, visibleLabels, now);
  };

  global.TankRenderer = Renderer3D;
})(window);
