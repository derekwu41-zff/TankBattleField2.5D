/* 2.5D 程序化卡通偏写实美术资源工厂（零外部模型）：
 * - 卡通嫩绿棋盘草坪 + 小草簇/小花纹理
 * - 卡通红砖墙错缝砖块纹理 + 暖石压顶
 * - 晶莹反光冰面纹理 + 装饰冰晶
 * - 冒泡泥沼纹理 + 流动箭头加速带纹理
 * - Q 版偏写实可爱 3D 坦克、精细灌木丛、木箱、油桶、悬浮道具
 */
(function (global) {
  'use strict';

  var THREE = global.THREE;

  var SKIN_PALETTE = {
    amber:    { main: 0xf09a24, dark: 0xb8650b, accent: 0xfef08a },
    crimson:  { main: 0xe23d3d, dark: 0x991b1b, accent: 0xfecaca },
    emerald:  { main: 0x2f9e5b, dark: 0x1b6438, accent: 0xbbf7d0 },
    cobalt:   { main: 0x2b7de9, dark: 0x1a4f96, accent: 0xbfdbfe },
    violet:   { main: 0x8b5cf6, dark: 0x5529b8, accent: 0xddd6fe },
    obsidian: { main: 0x4b5563, dark: 0x1f2937, accent: 0xe2e8f0 }
  };

  var PICKUP_META = {
    bounce: { color: 0x2e7d32, glow: 0x86efac, shape: 'octa',   mark: '↺' },
    phase:  { color: 0x0e7490, glow: 0x67e8f9, shape: 'hex',    mark: '穿' },
    heal:   { color: 0xdc2626, glow: 0xfca5a5, shape: 'cross',  mark: '✚' },
    shield: { color: 0x1d4ed8, glow: 0x93c5fd, shape: 'sphere', mark: '盾' },
    spread: { color: 0x7e22ce, glow: 0xd8b4fe, shape: 'cone',   mark: '散' },
    rapid:  { color: 0xea580c, glow: 0xfdba74, shape: 'torus',  mark: '速' },
    health: { color: 0x15803d, glow: 0x86efac, shape: 'box',    mark: '命' },
    burst:  { color: 0x5b21b6, glow: 0xc4b5fd, shape: 'box',    mark: '连' },
    giant:  { color: 0xc2410c, glow: 0xfed7aa, shape: 'sphere', mark: '巨' },
    homing: { color: 0xbe185d, glow: 0xf9a8d4, shape: 'cone',   mark: '追' },
    frost:  { color: 0x0284c7, glow: 0x7dd3fc, shape: 'octa',   mark: '冰' },
    laser:  { color: 0x0891b2, glow: 0xa5f3fc, shape: 'hex',    mark: '激' },
    mine:   { color: 0x374151, glow: 0xfca5a5, shape: 'torus',  mark: '雷' },
    magnet: { color: 0x2563eb, glow: 0x93c5fd, shape: 'torus',  mark: '吸' },
    mini:   { color: 0x65a30d, glow: 0xbef264, shape: 'octa',   mark: '缩' }
  };

  // ---- 1) 卡通草坪纹理（明亮棋盘嫩绿草地 + 手绘小草簇 + 零星小花）----
  function makeCartoonGrassTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    // 2x2 柔和棋盘草格
    g.fillStyle = '#8fd46a';
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = '#84cb60';
    g.fillRect(0, 0, 128, 128);
    g.fillRect(128, 128, 128, 128);

    // 柔和草地斑点
    for (var i = 0; i < 90; i++) {
      var bx = (i * 67 + 19) % 256;
      var by = (i * 113 + 31) % 256;
      g.fillStyle = i % 2 === 0 ? 'rgba(110,178,74,0.34)' : 'rgba(176,232,128,0.28)';
      g.beginPath();
      g.arc(bx, by, 3 + (i % 4), 0, Math.PI * 2);
      g.fill();
    }
    // 手绘卡通小草叶簇
    g.strokeStyle = '#5ea540';
    g.lineWidth = 2;
    g.lineCap = 'round';
    var tufts = [[24,36],[96,88],[164,42],[218,108],[48,184],[144,212],[212,172],[88,232]];
    for (var t = 0; t < tufts.length; t++) {
      var tx = tufts[t][0], ty = tufts[t][1];
      g.beginPath();
      g.moveTo(tx, ty); g.lineTo(tx - 4, ty - 7);
      g.moveTo(tx, ty); g.lineTo(tx + 1, ty - 9);
      g.moveTo(tx, ty); g.lineTo(tx + 5, ty - 6);
      g.stroke();
    }
    // 几朵点缀小白花/小黄花
    var flowers = [[62, 54, '#fffbeb'], [196, 72, '#fef08a'], [172, 228, '#fffbeb']];
    for (var f = 0; f < flowers.length; f++) {
      var fx = flowers[f][0], fy = flowers[f][1];
      g.fillStyle = flowers[f][2];
      g.beginPath();
      g.arc(fx - 2.5, fy, 2.2, 0, Math.PI * 2);
      g.arc(fx + 2.5, fy, 2.2, 0, Math.PI * 2);
      g.arc(fx, fy - 2.5, 2.2, 0, Math.PI * 2);
      g.arc(fx, fy + 2.5, 2.2, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = '#f59e0b';
      g.beginPath(); g.arc(fx, fy, 1.8, 0, Math.PI * 2); g.fill();
    }

    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(22, 22);
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---- 2) 卡通红砖墙纹理（错缝红砖 + 暖白灰浆缝 + 顶部高光/底部暗边）----
  function makeRedBrickTexture(dark) {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 128;
    var g = c.getContext('2d');
    // 暖米白灰浆底缝
    g.fillStyle = dark ? '#cfc3b0' : '#e6dccb';
    g.fillRect(0, 0, 256, 128);

    var palette = dark
      ? ['#9e3b2d', '#8e3226', '#ad4536', '#96372a']
      : ['#cf583e', '#c04b33', '#db664b', '#c65239'];
    var rows = 4, cols = 4;
    var bh = 128 / rows, bw = 256 / cols;
    var mortar = 4;
    for (var r = 0; r < rows; r++) {
      var offset = (r % 2) * (bw * 0.5);
      for (var col = -1; col <= cols; col++) {
        var x = col * bw + offset + mortar / 2;
        var y = r * bh + mortar / 2;
        var w = bw - mortar;
        var h = bh - mortar;
        var colHex = palette[(r * 3 + col + 8) % palette.length];
        g.fillStyle = colHex;
        g.fillRect(x, y, w, h);
        // 卡通砖块顶部亮边 + 底部暗影，立体砖块感极强
        g.fillStyle = 'rgba(255,235,215,0.28)';
        g.fillRect(x, y, w, 4);
        g.fillStyle = 'rgba(60,18,10,0.24)';
        g.fillRect(x, y + h - 4, w, 4);
      }
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.anisotropy = 4;
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---- 3) 晶莹冰面纹理（冰蓝渐变 + 清晰白色斜向反光条纹 + 细冰裂纹）----
  function makeIceTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(110, 100, 16, 128, 128, 128);
    grd.addColorStop(0, '#e0f7ff');
    grd.addColorStop(0.6, '#93dbff');
    grd.addColorStop(1, '#5ec2f5');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);

    // 醒目白色反光斜带（冰面镜面高光质感）
    g.save();
    g.translate(128, 128);
    g.rotate(-0.55);
    g.fillStyle = 'rgba(255,255,255,0.68)';
    g.fillRect(-140, -56, 280, 22);
    g.fillStyle = 'rgba(255,255,255,0.42)';
    g.fillRect(-140, -22, 280, 9);
    g.fillStyle = 'rgba(255,255,255,0.52)';
    g.fillRect(-140, 32, 280, 14);
    g.restore();

    // 细腻白色冰晶裂纹
    g.strokeStyle = 'rgba(255,255,255,0.72)';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(54, 72); g.lineTo(86, 102); g.lineTo(122, 92);
    g.moveTo(86, 102); g.lineTo(74, 140);
    g.moveTo(164, 154); g.lineTo(192, 134); g.lineTo(210, 166);
    g.stroke();

    // 闪光小冰星
    g.fillStyle = '#ffffff';
    [[78, 62], [176, 94], [116, 184], [198, 178]].forEach(function (pt) {
      g.beginPath(); g.arc(pt[0], pt[1], 3.5, 0, Math.PI * 2); g.fill();
    });

    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---- 4) 泥沼纹理（深褐泥浆 + 水洼波纹 + 小泥泡）----
  function makeMudTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(128, 128, 20, 128, 128, 128);
    grd.addColorStop(0, '#6b472b');
    grd.addColorStop(0.7, '#7d5636');
    grd.addColorStop(1, '#5d3e24');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);

    // 泥浆波纹环
    g.strokeStyle = 'rgba(166,124,82,0.38)';
    g.lineWidth = 4;
    [[90, 96, 28], [166, 152, 34], [112, 178, 18]].forEach(function (r) {
      g.beginPath(); g.arc(r[0], r[1], r[2], 0, Math.PI * 2); g.stroke();
    });
    // 反光小泥泡
    [[84, 88, 7], [170, 144, 9], [140, 74, 5], [108, 182, 6]].forEach(function (b) {
      g.fillStyle = '#53351e';
      g.beginPath(); g.arc(b[0], b[1], b[2], 0, Math.PI * 2); g.fill();
      g.fillStyle = 'rgba(255,235,205,0.45)';
      g.beginPath(); g.arc(b[0] - b[2] * 0.3, b[1] - b[2] * 0.3, b[2] * 0.35, 0, Math.PI * 2); g.fill();
    });
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---- 5) 加速带箭头纹（青白发光三箭头）----
  function makeBoostTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(128, 128, 14, 128, 128, 124);
    grd.addColorStop(0, '#67e8f9');
    grd.addColorStop(0.7, '#06b6d4');
    grd.addColorStop(1, '#0e7490');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = '#ffffff';
    g.lineWidth = 14;
    g.lineCap = 'round';
    g.lineJoin = 'round';
    [88, 134, 180].forEach(function (y) {
      g.beginPath();
      g.moveTo(76, y + 18); g.lineTo(128, y - 20); g.lineTo(180, y + 18);
      g.stroke();
    });
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeCrateTexture() {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var g = c.getContext('2d');
    g.fillStyle = '#d4954e';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#bd7f3b';
    for (var i = 0; i < 4; i++) g.fillRect(0, i * 32 + 27, 128, 5);
    g.strokeStyle = '#6f431d';
    g.lineWidth = 11;
    g.strokeRect(5, 5, 118, 118);
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(12, 12); g.lineTo(116, 116);
    g.moveTo(116, 12); g.lineTo(12, 116);
    g.stroke();
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  function makeBarrelTexture() {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var g = c.getContext('2d');
    g.fillStyle = '#e02d2d';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#fde047';
    g.fillRect(0, 44, 128, 40);
    g.fillStyle = '#1f2937';
    for (var x = -32; x < 160; x += 24) {
      g.beginPath();
      g.moveTo(x, 44); g.lineTo(x + 12, 44);
      g.lineTo(x - 4, 84); g.lineTo(x - 16, 84);
      g.closePath();
      g.fill();
    }
    g.fillStyle = '#991b1b';
    g.fillRect(0, 0, 128, 11);
    g.fillRect(0, 117, 128, 11);
    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  var shared = null;
  function getShared() {
    if (shared) return shared;
    shared = {
      groundTex: makeCartoonGrassTexture(),
      brickTex: makeRedBrickTexture(false),
      brickDarkTex: makeRedBrickTexture(true),
      iceTex: makeIceTexture(),
      mudTex: makeMudTexture(),
      boostTex: makeBoostTexture(),
      crateTex: makeCrateTexture(),
      barrelTex: makeBarrelTexture(),
      trackMat: new THREE.MeshStandardMaterial({ color: 0x2b303a, roughness: 0.82, metalness: 0.12 }),
      wheelMat: new THREE.MeshStandardMaterial({ color: 0x525b68, roughness: 0.62, metalness: 0.25 }),
      metalMat: new THREE.MeshStandardMaterial({ color: 0x3b4252, roughness: 0.42, metalness: 0.45 }),
      lightMat: new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.7, roughness: 0.25 }),
      flameMat: new THREE.MeshBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: 0.85 }),
      shieldMat: new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.26, roughness: 0.2, depthWrite: false }),
      invulnMat: new THREE.MeshBasicMaterial({ color: 0xfef08a, wireframe: true, transparent: true, opacity: 0.7 }),
      frostMat: new THREE.MeshStandardMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.34, roughness: 0.12, depthWrite: false }),
      phaseMat: new THREE.MeshBasicMaterial({ color: 0x22d3ee, wireframe: true, transparent: true, opacity: 0.58 }),
      crownMat: new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xd97706, emissiveIntensity: 0.4, roughness: 0.28, metalness: 0.5 })
    };
    return shared;
  }

  /** 创建 Q 版偏写实可爱 3D 坦克（+X 为车头/炮口方向） */
  function createTankMesh(skin, tankClass) {
    var sh = getShared();
    var root = new THREE.Group();
    var hullGroup = new THREE.Group();
    var turretGroup = new THREE.Group();
    root.add(hullGroup);
    root.add(turretGroup);

    var bodyMat = new THREE.MeshStandardMaterial({ color: 0xf09a24, roughness: 0.42, metalness: 0.14 });
    var darkMat = new THREE.MeshStandardMaterial({ color: 0xb8650b, roughness: 0.50, metalness: 0.18 });
    var accentMat = new THREE.MeshStandardMaterial({ color: 0xfef08a, roughness: 0.38, metalness: 0.1 });

    // 双侧圆润履带 + 负重轮
    var trackGeo = new THREE.BoxGeometry(36, 10, 7.5);
    var wheelGeo = new THREE.CylinderGeometry(4.8, 4.8, 8.2, 10);
    wheelGeo.rotateX(Math.PI / 2);
    [-14.5, 14.5].forEach(function (zOff) {
      var tr = new THREE.Mesh(trackGeo, sh.trackMat);
      tr.position.set(0, 5.5, zOff);
      tr.castShadow = true; tr.receiveShadow = true;
      hullGroup.add(tr);
      [-12, 0, 12].forEach(function (xOff) {
        var wh = new THREE.Mesh(wheelGeo, sh.wheelMat);
        wh.position.set(xOff, 5.2, zOff);
        hullGroup.add(wh);
      });
    });

    // 胖乎乎主车体 + 前斜甲 + 萌系前灯 + 双排气管
    var hullBody = new THREE.Mesh(new THREE.BoxGeometry(32, 12, 23), bodyMat);
    hullBody.position.set(0, 11, 0);
    hullBody.castShadow = true; hullBody.receiveShadow = true;
    hullGroup.add(hullBody);

    var noseSlope = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 21), darkMat);
    noseSlope.position.set(15, 9.5, 0);
    noseSlope.rotation.z = -0.35;
    noseSlope.castShadow = true;
    hullGroup.add(noseSlope);

    var lampGeo = new THREE.SphereGeometry(2.2, 8, 8);
    [-7.2, 7.2].forEach(function (lz) {
      var lamp = new THREE.Mesh(lampGeo, sh.lightMat);
      lamp.position.set(17.5, 12.2, lz);
      hullGroup.add(lamp);
    });

    var pipeGeo = new THREE.CylinderGeometry(1.7, 2.0, 7, 8);
    pipeGeo.rotateZ(Math.PI / 2);
    [-6.5, 6.5].forEach(function (pz) {
      var pipe = new THREE.Mesh(pipeGeo, sh.metalMat);
      pipe.position.set(-18, 11.5, pz);
      hullGroup.add(pipe);
    });

    var heavyArmor = new THREE.Mesh(new THREE.BoxGeometry(35, 6, 27), darkMat);
    heavyArmor.position.set(0, 12, 0);
    heavyArmor.castShadow = true;
    hullGroup.add(heavyArmor);

    var assaultWing = new THREE.Mesh(new THREE.BoxGeometry(5, 4, 24), accentMat);
    assaultWing.position.set(-15, 17, 0);
    assaultWing.rotation.z = 0.25;
    hullGroup.add(assaultWing);

    var flameGeo = new THREE.ConeGeometry(5.5, 18, 8);
    flameGeo.rotateZ(Math.PI / 2);
    var flame = new THREE.Mesh(flameGeo, sh.flameMat);
    flame.position.set(-26, 11, 0);
    flame.visible = false;
    hullGroup.add(flame);

    // 独立炮塔 + 舱盖 + 天线 + 后坐力炮管
    turretGroup.position.set(0, 18.5, 0);
    var dome = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 12.2, 9.5, 14), bodyMat);
    dome.position.set(-1, 3.5, 0);
    dome.castShadow = true; dome.receiveShadow = true;
    turretGroup.add(dome);

    var hatch = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 2.6, 12), darkMat);
    hatch.position.set(-3, 9.2, -2.5);
    turretGroup.add(hatch);

    var ant = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 11, 6), sh.metalMat);
    ant.position.set(-7, 13, 5.5);
    turretGroup.add(ant);
    var antTip = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 8), accentMat);
    antTip.position.set(-7, 18.8, 5.5);
    turretGroup.add(antTip);

    var barrelGroup = new THREE.Group();
    barrelGroup.position.set(8, 4.2, 0);
    turretGroup.add(barrelGroup);

    var barrel = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 21, 10), darkMat);
    barrel.rotation.z = -Math.PI / 2;
    barrel.position.set(10, 0, 0);
    barrel.castShadow = true;
    barrelGroup.add(barrel);

    var muzzleRing = new THREE.Mesh(new THREE.CylinderGeometry(3.7, 3.5, 3.6, 10), sh.metalMat);
    muzzleRing.rotation.z = -Math.PI / 2;
    muzzleRing.position.set(20.5, 0, 0);
    barrelGroup.add(muzzleRing);

    var muzzleFlash = new THREE.Mesh(
      new THREE.SphereGeometry(6.5, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.92 })
    );
    muzzleFlash.position.set(25, 0, 0);
    muzzleFlash.visible = false;
    barrelGroup.add(muzzleFlash);

    var shieldMesh = new THREE.Mesh(new THREE.SphereGeometry(26, 14, 10), sh.shieldMat);
    shieldMesh.position.set(0, 14, 0);
    shieldMesh.visible = false;
    root.add(shieldMesh);

    var invulnMesh = new THREE.Mesh(new THREE.SphereGeometry(28, 12, 8), sh.invulnMat);
    invulnMesh.position.set(0, 14, 0);
    invulnMesh.visible = false;
    root.add(invulnMesh);

    var frostMesh = new THREE.Mesh(new THREE.CylinderGeometry(23, 25, 18, 8), sh.frostMat);
    frostMesh.position.set(0, 10, 0);
    frostMesh.visible = false;
    root.add(frostMesh);

    var phaseMesh = new THREE.Mesh(new THREE.TorusGeometry(24, 1.4, 6, 20), sh.phaseMat);
    phaseMesh.rotation.x = Math.PI / 2;
    phaseMesh.position.set(0, 6, 0);
    phaseMesh.visible = false;
    root.add(phaseMesh);

    var crownMesh = new THREE.Mesh(new THREE.TorusGeometry(7, 1.8, 8, 12), sh.crownMat);
    crownMesh.rotation.x = Math.PI / 2;
    crownMesh.position.set(0, 34, 0);
    crownMesh.visible = false;
    root.add(crownMesh);

    var curSkin = '', curClass = '';
    function setStyle(nextSkin, nextClass, alive) {
      var sKey = nextSkin || 'amber';
      var cKey = nextClass || 'balanced';
      if (alive === false) {
        bodyMat.color.setHex(0x8c929a);
        darkMat.color.setHex(0x525860);
        curSkin = '__dead__';
      } else if (curSkin !== sKey) {
        var pal = SKIN_PALETTE[sKey] || SKIN_PALETTE.amber;
        bodyMat.color.setHex(pal.main);
        darkMat.color.setHex(pal.dark);
        accentMat.color.setHex(pal.accent);
        curSkin = sKey;
      }
      if (curClass !== cKey) {
        curClass = cKey;
        heavyArmor.visible = cKey === 'heavy';
        assaultWing.visible = cKey === 'assault';
        if (cKey === 'heavy') {
          hullGroup.scale.set(1.12, 1.12, 1.15);
          turretGroup.scale.set(1.14, 1.12, 1.14);
        } else if (cKey === 'assault') {
          hullGroup.scale.set(1.04, 0.88, 0.90);
          turretGroup.scale.set(0.92, 0.92, 0.92);
        } else {
          hullGroup.scale.set(1, 1, 1);
          turretGroup.scale.set(1, 1, 1);
        }
      }
    }

    setStyle(skin, tankClass, true);
    return {
      root: root, hullGroup: hullGroup, turretGroup: turretGroup,
      barrelGroup: barrelGroup, muzzleFlash: muzzleFlash, flame: flame,
      shieldMesh: shieldMesh, invulnMesh: invulnMesh, frostMesh: frostMesh,
      phaseMesh: phaseMesh, crownMesh: crownMesh,
      hullYaw: 0, bounceUntil: 0, setStyle: setStyle
    };
  }

  /** 创建精细 3D 悬浮旋转道具徽章 */
  function createPickupMesh(type) {
    var meta = PICKUP_META[type] || PICKUP_META.bounce;
    var g = new THREE.Group();
    var base = new THREE.Mesh(
      new THREE.RingGeometry(11, 17, 20),
      new THREE.MeshBasicMaterial({ color: meta.glow, side: THREE.DoubleSide, transparent: true, opacity: 0.72 })
    );
    base.rotation.x = -Math.PI / 2;
    base.position.y = 1.2;
    g.add(base);

    var mat = new THREE.MeshStandardMaterial({
      color: meta.color, emissive: meta.color, emissiveIntensity: 0.32,
      roughness: 0.28, metalness: 0.22
    });
    var geo;
    if (meta.shape === 'octa') geo = new THREE.OctahedronGeometry(11.5, 0);
    else if (meta.shape === 'hex') geo = new THREE.CylinderGeometry(10.5, 10.5, 12, 6);
    else if (meta.shape === 'sphere') geo = new THREE.SphereGeometry(11, 14, 10);
    else if (meta.shape === 'cone') geo = new THREE.ConeGeometry(11, 18, 8);
    else if (meta.shape === 'torus') geo = new THREE.TorusGeometry(9, 3.3, 8, 16);
    else if (meta.shape === 'cross') geo = new THREE.DodecahedronGeometry(11, 0);
    else geo = new THREE.BoxGeometry(15.5, 15.5, 15.5);

    var body = new THREE.Mesh(geo, mat);
    body.position.y = 19;
    body.castShadow = true;
    g.add(body);
    return { group: g, body: body, base: base, mark: meta.mark, color: meta.color };
  }

  /** 创建精细卡通立体灌木丛（多层深浅叶冠 + 点缀小花 + 柔和影垫） */
  function createBushMesh(r) {
    var g = new THREE.Group();
    var matDeep = new THREE.MeshStandardMaterial({ color: 0x2d7a36, roughness: 0.85, transparent: true, opacity: 0.84 });
    var matMid  = new THREE.MeshStandardMaterial({ color: 0x43a047, roughness: 0.80, transparent: true, opacity: 0.80 });
    var matTop  = new THREE.MeshStandardMaterial({ color: 0x66bb6a, roughness: 0.76, transparent: true, opacity: 0.78 });
    var disc = new THREE.Mesh(
      new THREE.CircleGeometry(r, 28),
      new THREE.MeshBasicMaterial({ color: 0x1e5c26, transparent: true, opacity: 0.30 })
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.8;
    g.add(disc);

    var blobs = [
      [0, 0, r * 0.44, matTop],
      [r * 0.50, r * 0.18, r * 0.36, matMid],
      [-r * 0.48, r * 0.24, r * 0.34, matDeep],
      [r * 0.30, -r * 0.46, r * 0.35, matMid],
      [-r * 0.36, -r * 0.42, r * 0.37, matDeep],
      [r * 0.08, r * 0.50, r * 0.30, matTop],
      [-r * 0.52, -r * 0.08, r * 0.28, matMid]
    ];
    for (var i = 0; i < blobs.length; i++) {
      var b = blobs[i];
      var m = new THREE.Mesh(new THREE.SphereGeometry(b[2], 12, 9), b[3]);
      m.scale.set(1, 0.56, 1);
      m.position.set(b[0], b[2] * 0.38, b[1]);
      m.castShadow = true;
      g.add(m);
    }
    // 点缀几朵可爱小花
    var flowerCols = [0xfef08a, 0xfbcfe8, 0xffffff];
    for (var f = 0; f < 5; f++) {
      var ang = f * 1.25 + 0.4;
      var dist = r * (0.22 + (f % 3) * 0.18);
      var fl = new THREE.Mesh(
        new THREE.SphereGeometry(3.8, 7, 7),
        new THREE.MeshStandardMaterial({ color: flowerCols[f % 3], roughness: 0.5 })
      );
      fl.position.set(Math.cos(ang) * dist, r * 0.28, Math.sin(ang) * dist);
      g.add(fl);
    }
    return g;
  }

  /** 创建精细冰面区（反光冰盘 + 立体白雪冰棱边 + 装饰小冰晶柱） */
  function createIceZoneMesh(r) {
    var sh = getShared();
    var g = new THREE.Group();
    // 主冰面（白色反光纹理 + 低粗糙度镜面感）
    var disc = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r + 4, 3, 32),
      new THREE.MeshStandardMaterial({ map: sh.iceTex, roughness: 0.12, metalness: 0.22, transparent: true, opacity: 0.92 })
    );
    disc.position.y = 1.5;
    disc.receiveShadow = true;
    g.add(disc);
    // 边缘白霜环
    var rim = new THREE.Mesh(
      new THREE.TorusGeometry(r, 4.2, 6, 32),
      new THREE.MeshStandardMaterial({ color: 0xf0f9ff, roughness: 0.35 })
    );
    rim.rotation.x = Math.PI / 2;
    rim.position.y = 2.6;
    g.add(rim);
    // 边缘 4 簇透明小冰晶装饰（不影响通行，增加立体层次）
    var crystalMat = new THREE.MeshStandardMaterial({ color: 0xbae6fd, emissive: 0x7dd3fc, emissiveIntensity: 0.22, roughness: 0.12, transparent: true, opacity: 0.85 });
    for (var i = 0; i < 4; i++) {
      var ang = i * (Math.PI / 2) + 0.5;
      var cr = new THREE.Mesh(new THREE.ConeGeometry(7, 22, 5), crystalMat);
      cr.position.set(Math.cos(ang) * (r - 6), 11, Math.sin(ang) * (r - 6));
      cr.rotation.z = (i % 2 === 0 ? 0.18 : -0.18);
      cr.castShadow = true;
      g.add(cr);
    }
    return g;
  }

  /** 创建精细泥沼区（纹理泥地 + 边缘鹅卵石 + 泥泡） */
  function createMudZoneMesh(r) {
    var sh = getShared();
    var g = new THREE.Group();
    var disc = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r + 3, 2.4, 28),
      new THREE.MeshStandardMaterial({ map: sh.mudTex, roughness: 0.92 })
    );
    disc.position.y = 1.2;
    disc.receiveShadow = true;
    g.add(disc);
    // 边缘散落小鹅卵石
    var rockMat = new THREE.MeshStandardMaterial({ color: 0x78716c, roughness: 0.85 });
    for (var i = 0; i < 6; i++) {
      var a = i * 1.05 + 0.2;
      var rock = new THREE.Mesh(new THREE.DodecahedronGeometry(5 + (i % 3) * 2.5, 0), rockMat);
      rock.scale.set(1.2, 0.55, 1);
      rock.position.set(Math.cos(a) * (r - 2), 3, Math.sin(a) * (r - 2));
      g.add(rock);
    }
    return g;
  }

  global.Tank3DAssets = {
    SKIN_PALETTE: SKIN_PALETTE,
    PICKUP_META: PICKUP_META,
    getShared: getShared,
    createTankMesh: createTankMesh,
    createPickupMesh: createPickupMesh,
    createBushMesh: createBushMesh,
    createIceZoneMesh: createIceZoneMesh,
    createMudZoneMesh: createMudZoneMesh
  };
})(window);
