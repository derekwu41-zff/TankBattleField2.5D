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
    magnet:     { color: 0x2563eb, glow: 0x93c5fd, shape: 'torus',  mark: '吸' },
    mini:       { color: 0x65a30d, glow: 0xbef264, shape: 'octa',   mark: '缩' },
    art_spread: { color: 0xe11d48, glow: 0xfda4af, shape: 'cone',   mark: '炮散' }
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

  // ---- 3) 晶莹卡通冰面纹理（柔和冰蓝渐变 + 清晰斜向白色反光带 + 霜白边缘 + 冰星闪光）----
  function makeIceTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    var grd = g.createRadialGradient(108, 102, 18, 128, 128, 126);
    grd.addColorStop(0, '#eefbff');
    grd.addColorStop(0.55, '#b6ebff');
    grd.addColorStop(0.88, '#7cd5fb');
    grd.addColorStop(1, '#e6f7ff');
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);

    // 清晰柔和的斜向白色镜面高光带（任天堂卡通冰面质感）
    g.save();
    g.translate(128, 128);
    g.rotate(-0.58);
    g.fillStyle = 'rgba(255,255,255,0.62)';
    g.fillRect(-150, -64, 300, 20);
    g.fillStyle = 'rgba(255,255,255,0.34)';
    g.fillRect(-150, -34, 300, 8);
    g.fillStyle = 'rgba(255,255,255,0.48)';
    g.fillRect(-150, 26, 300, 14);
    g.fillStyle = 'rgba(255,255,255,0.28)';
    g.fillRect(-150, 52, 300, 6);
    g.restore();

    // 柔和霜白内缘环
    g.strokeStyle = 'rgba(255,255,255,0.72)';
    g.lineWidth = 8;
    g.beginPath();
    g.arc(128, 128, 118, 0, Math.PI * 2);
    g.stroke();

    // 细腻晶面折射短纹
    g.strokeStyle = 'rgba(255,255,255,0.65)';
    g.lineWidth = 1.6;
    g.lineCap = 'round';
    g.beginPath();
    g.moveTo(64, 78); g.lineTo(90, 100); g.lineTo(118, 92);
    g.moveTo(90, 100); g.lineTo(80, 128);
    g.moveTo(162, 152); g.lineTo(186, 138); g.lineTo(198, 162);
    g.stroke();

    // 四角星冰面闪光点
    g.fillStyle = '#ffffff';
    [[78, 66, 5], [178, 90, 4.5], [116, 182, 5], [190, 174, 3.8]].forEach(function (pt) {
      var sx = pt[0], sy = pt[1], sr = pt[2];
      g.beginPath();
      g.moveTo(sx, sy - sr * 1.6); g.lineTo(sx + sr * 0.45, sy - sr * 0.45);
      g.lineTo(sx + sr * 1.6, sy); g.lineTo(sx + sr * 0.45, sy + sr * 0.45);
      g.lineTo(sx, sy + sr * 1.6); g.lineTo(sx - sr * 0.45, sy + sr * 0.45);
      g.lineTo(sx - sr * 1.6, sy); g.lineTo(sx - sr * 0.45, sy - sr * 0.45);
      g.closePath();
      g.fill();
    });

    var tex = new THREE.CanvasTexture(c);
    tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  // ---- 3b) 魔法传送阵漩涡纹理（双色系多臂旋转能量漩涡 + 星尘光点）----
  function makePortalVortexTexture(pair) {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    var isCyan = pair === 0;

    // 深邃能量底盘
    var bg = g.createRadialGradient(128, 128, 8, 128, 128, 126);
    bg.addColorStop(0, '#ffffff');
    bg.addColorStop(0.18, isCyan ? '#7dd3fc' : '#f0abfc');
    bg.addColorStop(0.52, isCyan ? '#0284c7' : '#7e22ce');
    bg.addColorStop(0.88, isCyan ? '#0c4a6e' : '#3b0764');
    bg.addColorStop(1, 'rgba(15,23,42,0)');
    g.fillStyle = bg;
    g.beginPath(); g.arc(128, 128, 126, 0, Math.PI * 2); g.fill();

    // 5 条对数螺旋能量旋臂
    g.save();
    g.translate(128, 128);
    var arms = 5;
    for (var a = 0; a < arms; a++) {
      var baseAng = (a / arms) * Math.PI * 2;
      g.beginPath();
      for (var step = 0; step <= 44; step++) {
        var u = step / 44;
        var rad = 10 + u * 106;
        var ang = baseAng + u * 3.15;
        var px = Math.cos(ang) * rad;
        var py = Math.sin(ang) * rad;
        if (step === 0) g.moveTo(px, py); else g.lineTo(px, py);
      }
      g.strokeStyle = isCyan ? 'rgba(224,242,254,0.88)' : 'rgba(250,232,255,0.88)';
      g.lineWidth = 7;
      g.lineCap = 'round';
      g.stroke();

      g.strokeStyle = isCyan ? 'rgba(56,189,248,0.55)' : 'rgba(217,70,239,0.55)';
      g.lineWidth = 14;
      g.stroke();
    }

    // 漩涡星尘微粒
    g.fillStyle = '#ffffff';
    for (var s = 0; s < 26; s++) {
      var su = (s + 1) / 27;
      var sa = s * 1.45;
      var sr = 18 + su * 96;
      g.beginPath();
      g.arc(Math.cos(sa) * sr, Math.sin(sa) * sr, 1.8 + (s % 3) * 0.9, 0, Math.PI * 2);
      g.fill();
    }

    // 中心亮核
    var core = g.createRadialGradient(0, 0, 2, 0, 0, 32);
    core.addColorStop(0, 'rgba(255,255,255,1)');
    core.addColorStop(0.55, isCyan ? 'rgba(186,230,253,0.75)' : 'rgba(245,208,254,0.75)');
    core.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = core;
    g.beginPath(); g.arc(0, 0, 32, 0, Math.PI * 2); g.fill();
    g.restore();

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
      portalTex0: makePortalVortexTexture(0),
      portalTex1: makePortalVortexTexture(1),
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

    function setHitFlash(flashing) {
      if (flashing) {
        bodyMat.emissive.setHex(0xffffff);
        bodyMat.emissiveIntensity = 0.85;
        darkMat.emissive.setHex(0xffffff);
        darkMat.emissiveIntensity = 0.7;
      } else {
        bodyMat.emissive.setHex(0x000000);
        bodyMat.emissiveIntensity = 0;
        darkMat.emissive.setHex(0x000000);
        darkMat.emissiveIntensity = 0;
      }
    }

    setStyle(skin, tankClass, true);
    return {
      root: root, hullGroup: hullGroup, turretGroup: turretGroup,
      barrelGroup: barrelGroup, muzzleFlash: muzzleFlash, flame: flame,
      shieldMesh: shieldMesh, invulnMesh: invulnMesh, frostMesh: frostMesh,
      phaseMesh: phaseMesh, crownMesh: crownMesh,
      hullYaw: 0, bounceUntil: 0, hitFlashUntil: 0,
      setStyle: setStyle, setHitFlash: setHitFlash
    };
  }

  /** 创建 15 种精细专属 3D 悬浮道具模型（各具辨识度 + 发光底座环） */
  function createPickupMesh(type) {
    var meta = PICKUP_META[type] || PICKUP_META.bounce;
    var g = new THREE.Group();

    // 发光双层底座环
    var base = new THREE.Mesh(
      new THREE.RingGeometry(12, 18, 24),
      new THREE.MeshBasicMaterial({ color: meta.glow, side: THREE.DoubleSide, transparent: true, opacity: 0.78 })
    );
    base.rotation.x = -Math.PI / 2;
    base.position.y = 1.4;
    g.add(base);

    var innerBase = new THREE.Mesh(
      new THREE.CircleGeometry(11.5, 20),
      new THREE.MeshBasicMaterial({ color: meta.color, side: THREE.DoubleSide, transparent: true, opacity: 0.22 })
    );
    innerBase.rotation.x = -Math.PI / 2;
    innerBase.position.y = 1.1;
    g.add(innerBase);

    var body = new THREE.Group();
    body.position.y = 19;

    var mainMat = new THREE.MeshStandardMaterial({
      color: meta.color, emissive: meta.color, emissiveIntensity: 0.28,
      roughness: 0.28, metalness: 0.24
    });
    var glowMat = new THREE.MeshStandardMaterial({
      color: meta.glow, emissive: meta.glow, emissiveIntensity: 0.42,
      roughness: 0.22, metalness: 0.15
    });
    var whiteMat = new THREE.MeshStandardMaterial({ color: 0xfefefe, roughness: 0.32, metalness: 0.08 });
    var darkMetal = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.4, metalness: 0.55 });
    var goldMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xd97706, emissiveIntensity: 0.25, roughness: 0.25, metalness: 0.5 });

    var m1, m2, m3, i;
    if (type === 'heal') {
      // 精致白底红十字医疗箱 + 顶部提手
      m1 = new THREE.Mesh(new THREE.BoxGeometry(17, 13, 12), whiteMat);
      m1.castShadow = true; body.add(m1);
      var crossMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.3, roughness: 0.3 });
      var cH = new THREE.Mesh(new THREE.BoxGeometry(9.5, 3.2, 13.2), crossMat);
      var cV = new THREE.Mesh(new THREE.BoxGeometry(3.2, 9.5, 13.2), crossMat);
      var cTopH = new THREE.Mesh(new THREE.BoxGeometry(8, 13.8, 3), crossMat);
      var cTopV = new THREE.Mesh(new THREE.BoxGeometry(3, 13.8, 8), crossMat);
      var handle = new THREE.Mesh(new THREE.TorusGeometry(3.6, 1.1, 6, 12, Math.PI), darkMetal);
      handle.position.y = 6.5;
      body.add(cH, cV, cTopH, cTopV, handle);
    } else if (type === 'health') {
      // 立体饱满 3D 生命之心 + 金色光环
      var heartMat = new THREE.MeshStandardMaterial({ color: 0x16a34a, emissive: 0x22c55e, emissiveIntensity: 0.35, roughness: 0.25 });
      var l1 = new THREE.Mesh(new THREE.SphereGeometry(6.2, 10, 10), heartMat); l1.position.set(-4.2, 3.2, 0);
      var l2 = new THREE.Mesh(new THREE.SphereGeometry(6.2, 10, 10), heartMat); l2.position.set(4.2, 3.2, 0);
      var bot = new THREE.Mesh(new THREE.ConeGeometry(9.6, 12.5, 10), heartMat); bot.rotation.x = Math.PI; bot.position.set(0, -3.5, 0);
      var halo = new THREE.Mesh(new THREE.TorusGeometry(11.5, 1.2, 6, 18), goldMat); halo.rotation.x = Math.PI / 2;
      body.add(l1, l2, bot, halo);
    } else if (type === 'shield') {
      // 蓝金 3D 盾牌徽章 + 半透明能量球壳
      var shieldPlate = new THREE.Mesh(new THREE.CylinderGeometry(10, 7, 4.5, 6), mainMat);
      shieldPlate.rotation.x = Math.PI / 2;
      var shieldRim = new THREE.Mesh(new THREE.TorusGeometry(9.2, 1.6, 6, 6), goldMat);
      var shieldCore = new THREE.Mesh(new THREE.OctahedronGeometry(4.5, 0), glowMat);
      shieldCore.position.z = 2.6;
      var dome = new THREE.Mesh(new THREE.SphereGeometry(12.5, 12, 10), new THREE.MeshBasicMaterial({ color: 0x60a5fa, transparent: true, opacity: 0.22 }));
      body.add(shieldPlate, shieldRim, shieldCore, dome);
    } else if (type === 'bounce') {
      // 绿宝石弹射球 + 双交叉反弹轨道环
      m1 = new THREE.Mesh(new THREE.SphereGeometry(7.5, 12, 10), mainMat);
      m2 = new THREE.Mesh(new THREE.TorusGeometry(11.5, 1.5, 6, 18), glowMat); m2.rotation.x = 0.7;
      m3 = new THREE.Mesh(new THREE.TorusGeometry(11.5, 1.5, 6, 18), goldMat); m3.rotation.x = -0.7; m3.rotation.y = 0.9;
      body.add(m1, m2, m3);
    } else if (type === 'phase') {
      // 幽灵穿墙菱晶 + 双悬浮相位环
      m1 = new THREE.Mesh(new THREE.OctahedronGeometry(9.5, 0), new THREE.MeshStandardMaterial({
        color: 0x06b6d4, emissive: 0x22d3ee, emissiveIntensity: 0.5, transparent: true, opacity: 0.82, roughness: 0.15
      }));
      m2 = new THREE.Mesh(new THREE.TorusGeometry(12.5, 1.2, 6, 18), glowMat); m2.rotation.x = Math.PI / 2; m2.position.y = -4;
      m3 = new THREE.Mesh(new THREE.TorusGeometry(10, 1.1, 6, 18), whiteMat); m3.rotation.x = Math.PI / 2; m3.position.y = 4.5;
      body.add(m1, m2, m3);
    } else if (type === 'spread') {
      // 三发扇形散射炮弹组
      [-0.42, 0, 0.42].forEach(function (ang) {
        var sg = new THREE.Group();
        sg.rotation.z = ang;
        var sh = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.8, 10, 8), mainMat);
        var tip = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5.2, 8), goldMat);
        tip.position.y = 7.6;
        sg.add(sh, tip);
        sg.position.set(-Math.sin(ang) * 5, 0, 0);
        body.add(sg);
      });
      var clamp = new THREE.Mesh(new THREE.BoxGeometry(15, 3.6, 6), darkMetal);
      clamp.position.y = -4;
      body.add(clamp);
    } else if (type === 'rapid') {
      // 3D 橙金闪电徽章
      var boltMat = new THREE.MeshStandardMaterial({ color: 0xf97316, emissive: 0xfb923c, emissiveIntensity: 0.45, roughness: 0.25 });
      var b1 = new THREE.Mesh(new THREE.BoxGeometry(5.2, 10, 3.6), boltMat); b1.position.set(2, 5.2, 0); b1.rotation.z = -0.45;
      var b2 = new THREE.Mesh(new THREE.BoxGeometry(9.5, 3.6, 3.6), goldMat); b2.position.set(0, 0.2, 0);
      var b3 = new THREE.Mesh(new THREE.BoxGeometry(5.2, 10, 3.6), boltMat); b3.position.set(-2, -5.2, 0); b3.rotation.z = -0.45;
      body.add(b1, b2, b3);
    } else if (type === 'burst') {
      // 紫色三连发弹匣（3 颗并列金头弹药）
      var mag = new THREE.Mesh(new THREE.BoxGeometry(15, 7, 7), mainMat); mag.position.y = -4.5;
      body.add(mag);
      [-4.6, 0, 4.6].forEach(function (ox) {
        var c = new THREE.Mesh(new THREE.CylinderGeometry(2.1, 2.1, 8, 8), goldMat); c.position.set(ox, 2.5, 0);
        var t = new THREE.Mesh(new THREE.ConeGeometry(2.1, 4, 8), glowMat); t.position.set(ox, 8.5, 0);
        body.add(c, t);
      });
    } else if (type === 'giant') {
      // 巨型炮弹头（黑铁重弹 + 橙色警示环 + 金色弹尖）
      var ball = new THREE.Mesh(new THREE.SphereGeometry(10.5, 14, 12), darkMetal);
      var band = new THREE.Mesh(new THREE.TorusGeometry(10.4, 2.1, 8, 18), mainMat);
      band.rotation.x = Math.PI / 2;
      var cap = new THREE.Mesh(new THREE.ConeGeometry(5.2, 6, 10), goldMat);
      cap.position.y = 11.5;
      body.add(ball, band, cap);
    } else if (type === 'homing') {
      // 迷你追踪导弹（粉红弹头 + 白色弹身 + 4 片尾翼）
      var mBody = new THREE.Mesh(new THREE.CylinderGeometry(3.8, 3.8, 13, 10), whiteMat);
      var mNose = new THREE.Mesh(new THREE.ConeGeometry(3.8, 6.5, 10), mainMat); mNose.position.y = 9.7;
      var mGrp = new THREE.Group();
      mGrp.add(mBody, mNose);
      for (i = 0; i < 4; i++) {
        var fin = new THREE.Mesh(new THREE.BoxGeometry(6.5, 4.5, 1.4), mainMat);
        fin.position.y = -4.5;
        fin.rotation.y = (i * Math.PI) / 2;
        mGrp.add(fin);
      }
      mGrp.rotation.z = -0.45;
      body.add(mGrp);
    } else if (type === 'frost') {
      // 3D 六角雪花冰晶
      var fMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x7dd3fc, emissiveIntensity: 0.48, roughness: 0.12 });
      for (i = 0; i < 3; i++) {
        var bar = new THREE.Mesh(new THREE.BoxGeometry(20, 3.2, 3.2), fMat);
        bar.rotation.z = (i * Math.PI) / 3;
        body.add(bar);
      }
      var gem = new THREE.Mesh(new THREE.OctahedronGeometry(5.5, 0), whiteMat);
      body.add(gem);
    } else if (type === 'laser') {
      // 科幻激光能量核心电池
      var tube = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.2, 14, 12), glowMat);
      var topC = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 6.6, 3.2, 12), darkMetal); topC.position.y = 7.5;
      var botC = new THREE.Mesh(new THREE.CylinderGeometry(6.6, 6.6, 3.2, 12), darkMetal); botC.position.y = -7.5;
      var midR = new THREE.Mesh(new THREE.TorusGeometry(6.8, 1.2, 6, 16), mainMat); midR.rotation.x = Math.PI / 2;
      body.add(tube, topC, botC, midR);
    } else if (type === 'mine') {
      // 经典 3D 刺球地雷 + 红色闪烁引信灯
      var mineBody = new THREE.Mesh(new THREE.SphereGeometry(8.5, 12, 10), darkMetal);
      var beacon = new THREE.Mesh(new THREE.SphereGeometry(3.2, 8, 8), new THREE.MeshBasicMaterial({ color: 0xef4444 }));
      beacon.position.y = 8.8;
      body.add(mineBody, beacon);
      for (i = 0; i < 6; i++) {
        var sa = (i / 6) * Math.PI * 2;
        var spk = new THREE.Mesh(new THREE.ConeGeometry(2.2, 5.5, 6), darkMetal);
        spk.position.set(Math.cos(sa) * 9.5, 0, Math.sin(sa) * 9.5);
        spk.rotation.z = -Math.PI / 2;
        spk.rotation.y = -sa;
        body.add(spk);
      }
    } else if (type === 'magnet') {
      // 经典红银 U 形马蹄磁铁
      var redMat = new THREE.MeshStandardMaterial({ color: 0xef4444, emissive: 0xdc2626, emissiveIntensity: 0.25, roughness: 0.3 });
      var arc = new THREE.Mesh(new THREE.TorusGeometry(7, 2.8, 8, 16, Math.PI), redMat);
      arc.position.y = 1.5;
      var legL = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 7, 8), redMat); legL.position.set(-7, -2, 0);
      var legR = new THREE.Mesh(new THREE.CylinderGeometry(2.8, 2.8, 7, 8), redMat); legR.position.set(7, -2, 0);
      var tipL = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 3.2, 8), whiteMat); tipL.position.set(-7, -6.5, 0);
      var tipR = new THREE.Mesh(new THREE.CylinderGeometry(2.9, 2.9, 3.2, 8), whiteMat); tipR.position.set(7, -6.5, 0);
      body.add(arc, legL, legR, tipL, tipR);
    } else if (type === 'art_spread') {
      // 高射炮霰弹：三枚扇形红金重型迫击炮弹 + 黑色发射底座
      [-0.36, 0, 0.36].forEach(function (ang) {
        var mg = new THREE.Group();
        mg.rotation.z = ang;
        var shellB = new THREE.Mesh(new THREE.CylinderGeometry(3.2, 3.6, 10.5, 10), mainMat);
        var shellTip = new THREE.Mesh(new THREE.SphereGeometry(3.2, 10, 8), goldMat);
        shellTip.position.y = 5.4;
        var ringB = new THREE.Mesh(new THREE.TorusGeometry(3.5, 0.7, 6, 12), glowMat);
        ringB.rotation.x = Math.PI / 2;
        mg.add(shellB, shellTip, ringB);
        mg.position.set(-Math.sin(ang) * 6.5, 1, 0);
        body.add(mg);
      });
      var rack = new THREE.Mesh(new THREE.BoxGeometry(17, 4.2, 7.5), darkMetal);
      rack.position.y = -5.5;
      body.add(rack);
    } else {
      // mini 缩小道具：翠绿菱晶核心 + 两颗环绕微缩方晶
      m1 = new THREE.Mesh(new THREE.OctahedronGeometry(7.8, 0), mainMat);
      m2 = new THREE.Mesh(new THREE.BoxGeometry(4.5, 4.5, 4.5), glowMat); m2.position.set(10, 3, 0);
      m3 = new THREE.Mesh(new THREE.BoxGeometry(4.5, 4.5, 4.5), glowMat); m3.position.set(-10, -3, 0);
      body.add(m1, m2, m3);
    }

    body.traverse(function (ch) { if (ch.isMesh) ch.castShadow = true; });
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

  /** 创建精致卡通冰面区（多层雪白底边 + 晶莹反光冰板 + 自然雪堆镶边 + 2~3 簇低矮切面冰晶） */
  function createIceZoneMesh(r) {
    var sh = getShared();
    var g = new THREE.Group();

    // 1) 外围柔和积雪过渡底座（让冰面自然融入草地，不再突兀）
    var snowBed = new THREE.Mesh(
      new THREE.CylinderGeometry(r + 3, r + 9, 2.2, 32),
      new THREE.MeshStandardMaterial({ color: 0xf0f9ff, roughness: 0.82 })
    );
    snowBed.position.y = 1.1;
    snowBed.receiveShadow = true;
    g.add(snowBed);

    // 2) 主体晶莹反光冰面（斜向高光纹理 + 低粗糙镜面感）
    var disc = new THREE.Mesh(
      new THREE.CylinderGeometry(r - 2, r + 1.5, 3.6, 32),
      new THREE.MeshStandardMaterial({
        map: sh.iceTex, roughness: 0.08, metalness: 0.16, transparent: true, opacity: 0.94
      })
    );
    disc.position.y = 2.0;
    disc.receiveShadow = true;
    g.add(disc);

    // 3) 边缘不规则柔和积雪小丘（替代死板圆环，显得手绘蓬松）
    var snowMat = new THREE.MeshStandardMaterial({ color: 0xf8fcff, roughness: 0.78 });
    var puffCount = 12;
    for (var p = 0; p < puffCount; p++) {
      var pa = (p / puffCount) * Math.PI * 2 + (p % 2) * 0.14;
      var pr = r - 1 + (p % 3) * 2.5;
      var rad = 8 + (p % 3) * 4;
      var puff = new THREE.Mesh(new THREE.SphereGeometry(rad, 9, 7), snowMat);
      puff.scale.set(1.25, 0.34, 1.05);
      puff.position.set(Math.cos(pa) * pr, 2.6, Math.sin(pa) * pr);
      puff.receiveShadow = true;
      g.add(puff);
    }

    // 4) 边缘 3 簇低矮通透六棱冰晶簇（错落高低，不挡坦克视线）
    var crystalMat = new THREE.MeshStandardMaterial({
      color: 0xbae6fd, emissive: 0x38bdf8, emissiveIntensity: 0.2,
      roughness: 0.1, metalness: 0.12, transparent: true, opacity: 0.86
    });
    var clusterAngles = [0.65, 2.75, 4.85];
    for (var c = 0; c < clusterAngles.length; c++) {
      var ca = clusterAngles[c];
      var cx = Math.cos(ca) * (r - 5);
      var cz = Math.sin(ca) * (r - 5);
      var cl = new THREE.Group();
      cl.position.set(cx, 2.5, cz);
      var specs = [[0, 0, 5.2, 16, 0.12, -0.08], [5.5, 2, 3.8, 11, -0.25, 0.18], [-4.5, -2.5, 3.4, 9.5, 0.28, 0.22]];
      for (var s = 0; s < specs.length; s++) {
        var sp = specs[s];
        var cr = new THREE.Mesh(new THREE.CylinderGeometry(0.6, sp[2], sp[3], 6), crystalMat);
        cr.position.set(sp[0], sp[3] * 0.48, sp[1]);
        cr.rotation.set(sp[4], s * 1.1, sp[5]);
        cr.castShadow = true;
        cl.add(cr);
      }
      g.add(cl);
    }
    return g;
  }

  /** 创建魔法漩涡传送阵（石雕底座 + 发光符文边 + 旋转能量漩涡 + 反向内环 + 环绕悬浮魔力珠） */
  function createPortalMesh(r, pair) {
    var sh = getShared();
    var isCyan = pair === 0;
    var mainCol = isCyan ? 0x38bdf8 : 0xc084fc;
    var glowCol = isCyan ? 0xe0f2fe : 0xf5d0fe;
    var g = new THREE.Group();

    // 1) 深色石雕魔法基座环 + 内侧亮色能量边
    var stoneRing = new THREE.Mesh(
      new THREE.TorusGeometry(r, 5.2, 10, 32),
      new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.65, metalness: 0.35 })
    );
    stoneRing.rotation.x = Math.PI / 2;
    stoneRing.position.y = 3.2;
    stoneRing.castShadow = true;
    g.add(stoneRing);

    var energyRim = new THREE.Mesh(
      new THREE.TorusGeometry(r - 4.2, 2.0, 8, 32),
      new THREE.MeshStandardMaterial({ color: mainCol, emissive: mainCol, emissiveIntensity: 0.75, roughness: 0.2 })
    );
    energyRim.rotation.x = Math.PI / 2;
    energyRim.position.y = 5.4;
    g.add(energyRim);

    // 2) 6 颗镶嵌在石环上的发光符文柱
    var runeMat = new THREE.MeshStandardMaterial({ color: glowCol, emissive: mainCol, emissiveIntensity: 0.85, roughness: 0.2 });
    for (var i = 0; i < 6; i++) {
      var ra = (i / 6) * Math.PI * 2;
      var pillar = new THREE.Mesh(new THREE.OctahedronGeometry(3.8, 0), runeMat);
      pillar.position.set(Math.cos(ra) * r, 8.5, Math.sin(ra) * r);
      g.add(pillar);
    }

    // 3) 主旋转魔法漩涡圆盘（带程序化螺旋纹理）
    var vortexDisc = new THREE.Mesh(
      new THREE.CircleGeometry(r * 0.94, 32),
      new THREE.MeshBasicMaterial({
        map: isCyan ? sh.portalTex0 : sh.portalTex1,
        transparent: true, opacity: 0.94, side: THREE.DoubleSide
      })
    );
    vortexDisc.rotation.x = -Math.PI / 2;
    vortexDisc.position.y = 2.6;
    g.add(vortexDisc);

    // 4) 反向旋转的内层能量光环
    var innerRing = new THREE.Mesh(
      new THREE.RingGeometry(r * 0.42, r * 0.52, 24),
      new THREE.MeshBasicMaterial({ color: glowCol, transparent: true, opacity: 0.62, side: THREE.DoubleSide })
    );
    innerRing.rotation.x = -Math.PI / 2;
    innerRing.position.y = 3.8;
    g.add(innerRing);

    // 5) 4 颗在漩涡上方缓缓盘旋的发光魔力珠
    var orbsGrp = new THREE.Group();
    orbsGrp.position.y = 14;
    var orbMat = new THREE.MeshBasicMaterial({ color: glowCol });
    for (var o = 0; o < 4; o++) {
      var oa = (o / 4) * Math.PI * 2;
      var orb = new THREE.Mesh(new THREE.SphereGeometry(2.6, 8, 8), orbMat);
      orb.position.set(Math.cos(oa) * (r * 0.56), (o % 2) * 5, Math.sin(oa) * (r * 0.56));
      orbsGrp.add(orb);
    }
    g.add(orbsGrp);

    return {
      group: g,
      vortexDisc: vortexDisc,
      innerRing: innerRing,
      orbsGrp: orbsGrp,
      dir: isCyan ? 1 : -1
    };
  }

  /** 创建四大象限纯装饰 2.5D 卡通地标（无碰撞，仅用于视觉方位辨认与场景趣味） */
  function createLandmarkMesh(kind) {
    var g = new THREE.Group();
    var creamMat = new THREE.MeshStandardMaterial({ color: 0xfef3c7, roughness: 0.72 });
    var woodMat = new THREE.MeshStandardMaterial({ color: 0x92400e, roughness: 0.82 });
    var roofMat = new THREE.MeshStandardMaterial({ color: 0xdc4c3e, roughness: 0.65 });
    var stoneMat = new THREE.MeshStandardMaterial({ color: 0x9ca3af, roughness: 0.85 });
    var bladePivot = null;

    if (kind === 'windmill') {
      var tower = new THREE.Mesh(new THREE.CylinderGeometry(11, 17, 44, 10), creamMat);
      tower.position.y = 22; tower.castShadow = true; tower.receiveShadow = true;
      var roof = new THREE.Mesh(new THREE.ConeGeometry(14.5, 16, 10), roofMat);
      roof.position.y = 51; roof.castShadow = true;
      var door = new THREE.Mesh(new THREE.BoxGeometry(7, 12, 3), woodMat);
      door.position.set(0, 6, 15);
      bladePivot = new THREE.Group();
      bladePivot.position.set(0, 38, 12.5);
      var sailMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, roughness: 0.6 });
      for (var i = 0; i < 4; i++) {
        var arm = new THREE.Group();
        arm.rotation.z = (i * Math.PI) / 2;
        var spar = new THREE.Mesh(new THREE.BoxGeometry(2.4, 24, 1.8), woodMat); spar.position.y = 12;
        var sail = new THREE.Mesh(new THREE.BoxGeometry(7.5, 17, 0.9), sailMat); sail.position.set(3.2, 14, 0.4);
        arm.add(spar, sail);
        bladePivot.add(arm);
      }
      g.add(tower, roof, door, bladePivot);
    } else if (kind === 'well') {
      var rim = new THREE.Mesh(new THREE.CylinderGeometry(16, 18, 13, 12), stoneMat);
      rim.position.y = 6.5; rim.castShadow = true; rim.receiveShadow = true;
      var water = new THREE.Mesh(new THREE.CircleGeometry(13, 12), new THREE.MeshStandardMaterial({ color: 0x38bdf8, roughness: 0.15 }));
      water.rotation.x = -Math.PI / 2; water.position.y = 12.2;
      var p1 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 24, 6), woodMat); p1.position.set(-13, 22, 0);
      var p2 = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 24, 6), woodMat); p2.position.set(13, 22, 0);
      var wRoof = new THREE.Mesh(new THREE.ConeGeometry(22, 14, 4), roofMat);
      wRoof.position.y = 38; wRoof.rotation.y = Math.PI / 4; wRoof.castShadow = true;
      g.add(rim, water, p1, p2, wRoof);
    } else if (kind === 'signpost') {
      var post = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 3.2, 34, 8), woodMat);
      post.position.y = 17; post.castShadow = true;
      var b1 = new THREE.Mesh(new THREE.BoxGeometry(24, 6.5, 2.2), creamMat);
      b1.position.set(4, 28, 0); b1.rotation.y = 0.25; b1.castShadow = true;
      var b2 = new THREE.Mesh(new THREE.BoxGeometry(20, 6.2, 2.2), new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.7 }));
      b2.position.set(-3, 20, 0); b2.rotation.y = -0.35; b2.castShadow = true;
      var rock = new THREE.Mesh(new THREE.DodecahedronGeometry(6.5, 0), stoneMat);
      rock.scale.set(1.2, 0.6, 1); rock.position.set(7, 3, 5);
      g.add(post, b1, b2, rock);
    } else {
      // 卡通红白帐篷/补给小营地
      var tent = new THREE.Mesh(new THREE.ConeGeometry(22, 26, 6), roofMat);
      tent.position.y = 13; tent.castShadow = true; tent.receiveShadow = true;
      var stripe = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 16.5, 10, 6), creamMat);
      stripe.position.y = 11;
      var flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1, 14, 6), woodMat); flagPole.position.y = 30;
      var flag = new THREE.Mesh(new THREE.BoxGeometry(10, 5.5, 0.8), new THREE.MeshBasicMaterial({ color: 0xfacc15 }));
      flag.position.set(5, 34, 0);
      g.add(tent, stripe, flagPole, flag);
    }
    return { group: g, bladePivot: bladePivot };
  }

  /** 创建精细 3D 黄金空投补给箱（高空红白条纹降落伞 + 铁角加固黄金装甲箱 + 发光锁扣 + 悬浮星徽 + 地面信标环） */
  function createAirdropMesh() {
    var root = new THREE.Group();

    // 1) 冲天金色信号光柱 + 地面脉冲落点环
    var beam = new THREE.Mesh(
      new THREE.CylinderGeometry(18, 28, 340, 16, 1, true),
      new THREE.MeshBasicMaterial({ color: 0xfbbf24, transparent: true, opacity: 0.22, side: THREE.DoubleSide, depthWrite: false })
    );
    beam.position.y = 170;
    root.add(beam);

    var targetRing = new THREE.Mesh(
      new THREE.RingGeometry(24, 33, 28),
      new THREE.MeshBasicMaterial({ color: 0xfde047, side: THREE.DoubleSide, transparent: true, opacity: 0.85 })
    );
    targetRing.rotation.x = -Math.PI / 2;
    targetRing.position.y = 2.2;
    root.add(targetRing);

    // 2) 空投本体组（降落期从高空摇曳降落，落地后原地缓慢旋转）
    var dropBody = new THREE.Group();
    dropBody.position.y = 14;
    root.add(dropBody);

    var goldMat = new THREE.MeshStandardMaterial({ color: 0xf59e0b, emissive: 0xb45309, emissiveIntensity: 0.24, roughness: 0.32, metalness: 0.45 });
    var lidMat = new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xd97706, emissiveIntensity: 0.28, roughness: 0.28, metalness: 0.5 });
    var ironMat = new THREE.MeshStandardMaterial({ color: 0x334155, roughness: 0.45, metalness: 0.55 });
    var lockMat = new THREE.MeshStandardMaterial({ color: 0x38bdf8, emissive: 0x38bdf8, emissiveIntensity: 0.85, roughness: 0.15 });

    // 主黄金补给箱体 + 阶梯顶盖 + 四角黑铁护柱 + 加固绑带 + 发光锁扣
    var box = new THREE.Mesh(new THREE.BoxGeometry(32, 22, 28), goldMat);
    box.castShadow = true; box.receiveShadow = true;
    var lid = new THREE.Mesh(new THREE.BoxGeometry(35, 5.5, 31), lidMat);
    lid.position.y = 12.5; lid.castShadow = true;
    var strap1 = new THREE.Mesh(new THREE.BoxGeometry(33.6, 24, 4.5), ironMat);
    var strap2 = new THREE.Mesh(new THREE.BoxGeometry(4.5, 24, 29.6), ironMat);
    var lockF = new THREE.Mesh(new THREE.BoxGeometry(8, 7, 3), lockMat);
    lockF.position.set(0, 6, 14.8);
    var lockB = new THREE.Mesh(new THREE.BoxGeometry(8, 7, 3), lockMat);
    lockB.position.set(0, 6, -14.8);
    dropBody.add(box, lid, strap1, strap2, lockF, lockB);

    // 四角黑铁加固包角
    var cornerGeo = new THREE.BoxGeometry(4.2, 24, 4.2);
    [[-15, -13], [15, -13], [-15, 13], [15, 13]].forEach(function (c) {
      var cr = new THREE.Mesh(cornerGeo, ironMat);
      cr.position.set(c[0], 0, c[1]);
      dropBody.add(cr);
    });

    // 落地后箱顶悬浮旋转金色星徽
    var starCrest = new THREE.Mesh(
      new THREE.OctahedronGeometry(7.5, 0),
      new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.75, roughness: 0.18 })
    );
    starCrest.position.y = 28;
    starCrest.visible = false;
    dropBody.add(starCrest);

    // 3) 高空降落期专用：卡通红白条纹半球降落伞 + 4 根斜拉伞绳
    var chuteGrp = new THREE.Group();
    chuteGrp.position.y = 14;
    var canopyRed = new THREE.Mesh(
      new THREE.SphereGeometry(28, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52),
      new THREE.MeshStandardMaterial({ color: 0xef4444, roughness: 0.65, side: THREE.DoubleSide })
    );
    canopyRed.position.y = 32;
    canopyRed.castShadow = true;
    chuteGrp.add(canopyRed);

    // 4 道奶油白条纹装饰弧片 + 顶部小伞帽
    var creamStripeMat = new THREE.MeshStandardMaterial({ color: 0xfffbeb, roughness: 0.6 });
    for (var s = 0; s < 4; s++) {
      var stripe = new THREE.Mesh(
        new THREE.SphereGeometry(28.4, 8, 8, (s * Math.PI) / 2, Math.PI / 4, 0, Math.PI * 0.51),
        creamStripeMat
      );
      stripe.position.y = 32;
      chuteGrp.add(stripe);
    }
    var ropeMat = new THREE.MeshBasicMaterial({ color: 0xfef3c7 });
    var ropeGeo = new THREE.CylinderGeometry(0.65, 0.65, 36, 5);
    [[-12, -10], [12, -10], [-12, 10], [12, 10]].forEach(function (rp) {
      var rope = new THREE.Mesh(ropeGeo, ropeMat);
      rope.position.set(rp[0] * 1.45, 17, rp[1] * 1.45);
      rope.rotation.z = rp[0] > 0 ? -0.32 : 0.32;
      rope.rotation.x = rp[1] > 0 ? 0.28 : -0.28;
      chuteGrp.add(rope);
    });
    dropBody.add(chuteGrp);

    return {
      group: root,
      beam: beam,
      targetRing: targetRing,
      dropBody: dropBody,
      chuteGrp: chuteGrp,
      starCrest: starCrest
    };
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
    createPortalMesh: createPortalMesh,
    createLandmarkMesh: createLandmarkMesh,
    createAirdropMesh: createAirdropMesh,
    createMudZoneMesh: createMudZoneMesh
  };
})(window);
