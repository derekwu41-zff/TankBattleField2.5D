/* 2.5D 程序化美术资源工厂：零外部模型，纯 Three.js 几何体 + Canvas 纹理构建 Q 版偏写实微缩沙盘风格。 */
(function (global) {
  'use strict';

  var THREE = global.THREE;

  var SKIN_PALETTE = {
    amber:    { main: 0xe59024, dark: 0xb0630c, accent: 0xfde68a },
    crimson:  { main: 0xd9383a, dark: 0x8f191b, accent: 0xfca5a5 },
    emerald:  { main: 0x2f855a, dark: 0x1c5438, accent: 0x86efac },
    cobalt:   { main: 0x2b6cb0, dark: 0x1a4372, accent: 0x93c5fd },
    violet:   { main: 0x805ad5, dark: 0x4c2d91, accent: 0xd8b4fe },
    obsidian: { main: 0x4a5568, dark: 0x232933, accent: 0xcbd5e1 }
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

  // ---- 程序化 Canvas 纹理（零外部图片）----
  function makeGroundTexture() {
    var c = document.createElement('canvas');
    c.width = 256; c.height = 256;
    var g = c.getContext('2d');
    // 暖米色微缩战术沙盘底
    g.fillStyle = '#ebe6d8';
    g.fillRect(0, 0, 256, 256);
    // 细腻沙砾感
    for (var i = 0; i < 420; i++) {
      var x = (i * 73) % 256, y = (i * 137) % 256;
      g.fillStyle = i % 2 === 0 ? 'rgba(160,148,124,0.12)' : 'rgba(255,252,244,0.22)';
      g.fillRect(x, y, 2, 2);
    }
    // 柔和方砖线
    g.strokeStyle = 'rgba(138,128,108,0.22)';
    g.lineWidth = 2;
    g.strokeRect(1, 1, 254, 254);
    g.strokeStyle = 'rgba(138,128,108,0.10)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(128, 0); g.lineTo(128, 256);
    g.moveTo(0, 128); g.lineTo(256, 128);
    g.stroke();
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(32, 32);
    tex.anisotropy = 4;
    return tex;
  }

  function makeWallTexture() {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var g = c.getContext('2d');
    g.fillStyle = '#5a626e';
    g.fillRect(0, 0, 128, 128);
    // 砖石块分缝（微缩堡垒质感）
    g.fillStyle = '#68717e';
    for (var r = 0; r < 4; r++) {
      var off = (r % 2) * 32;
      for (var col = -1; col < 3; col++) {
        g.fillRect(col * 64 + off + 3, r * 32 + 3, 58, 26);
      }
    }
    g.strokeStyle = 'rgba(30,35,42,0.32)';
    g.lineWidth = 2;
    for (var r2 = 0; r2 <= 4; r2++) {
      g.beginPath(); g.moveTo(0, r2 * 32); g.lineTo(128, r2 * 32); g.stroke();
    }
    var tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  function makeCrateTexture() {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var g = c.getContext('2d');
    g.fillStyle = '#c88c4b';
    g.fillRect(0, 0, 128, 128);
    g.fillStyle = '#b4783a';
    for (var i = 0; i < 4; i++) g.fillRect(0, i * 32 + 28, 128, 4);
    g.strokeStyle = '#6d4522';
    g.lineWidth = 10;
    g.strokeRect(5, 5, 118, 118);
    g.lineWidth = 8;
    g.beginPath();
    g.moveTo(12, 12); g.lineTo(116, 116);
    g.moveTo(116, 12); g.lineTo(12, 116);
    g.stroke();
    return new THREE.CanvasTexture(c);
  }

  function makeBarrelTexture() {
    var c = document.createElement('canvas');
    c.width = 128; c.height = 128;
    var g = c.getContext('2d');
    g.fillStyle = '#d62828';
    g.fillRect(0, 0, 128, 128);
    // 醒目黄黑警示中带
    g.fillStyle = '#facc15';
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
    g.fillRect(0, 0, 128, 10);
    g.fillRect(0, 118, 128, 10);
    return new THREE.CanvasTexture(c);
  }

  // ---- 共享几何与材质缓存（降低 GPU Draw / 内存占用）----
  var shared = null;
  function getShared() {
    if (shared) return shared;
    shared = {
      groundTex: makeGroundTexture(),
      wallTex: makeWallTexture(),
      crateTex: makeCrateTexture(),
      barrelTex: makeBarrelTexture(),
      trackMat: new THREE.MeshStandardMaterial({ color: 0x2b303a, roughness: 0.82, metalness: 0.12 }),
      wheelMat: new THREE.MeshStandardMaterial({ color: 0x4b5563, roughness: 0.65, metalness: 0.25 }),
      metalMat: new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.45, metalness: 0.45 }),
      lightMat: new THREE.MeshStandardMaterial({ color: 0xfef08a, emissive: 0xfacc15, emissiveIntensity: 0.6, roughness: 0.3 }),
      flameMat: new THREE.MeshBasicMaterial({ color: 0xff9f1c, transparent: true, opacity: 0.8 }),
      shieldMat: new THREE.MeshStandardMaterial({ color: 0x38bdf8, transparent: true, opacity: 0.26, roughness: 0.2, depthWrite: false }),
      invulnMat: new THREE.MeshBasicMaterial({ color: 0xfef08a, wireframe: true, transparent: true, opacity: 0.65 }),
      frostMat: new THREE.MeshStandardMaterial({ color: 0x7dd3fc, transparent: true, opacity: 0.32, roughness: 0.15, depthWrite: false }),
      phaseMat: new THREE.MeshBasicMaterial({ color: 0x22d3ee, wireframe: true, transparent: true, opacity: 0.55 }),
      crownMat: new THREE.MeshStandardMaterial({ color: 0xfbbf24, emissive: 0xd97706, emissiveIntensity: 0.35, roughness: 0.3, metalness: 0.5 })
    };
    return shared;
  }

  /**
   * 创建 Q 版偏写实可爱 3D 坦克（零外部模型，纯几何体拼装）。
   * 局部坐标系：+X 为车头/炮口朝向，+Y 为上方，±Z 为左右。
   * 返回 { root, hullGroup, turretGroup, barrelGroup, muzzleFlash, flame, shieldMesh, invulnMesh, frostMesh, phaseMesh, crownMesh, setStyle }
   */
  function createTankMesh(skin, tankClass) {
    var sh = getShared();
    var root = new THREE.Group();
    var hullGroup = new THREE.Group();
    var turretGroup = new THREE.Group();
    root.add(hullGroup);
    root.add(turretGroup);

    var bodyMat = new THREE.MeshStandardMaterial({ color: 0xe59024, roughness: 0.46, metalness: 0.14 });
    var darkMat = new THREE.MeshStandardMaterial({ color: 0xb0630c, roughness: 0.52, metalness: 0.18 });
    var accentMat = new THREE.MeshStandardMaterial({ color: 0xfde68a, roughness: 0.4, metalness: 0.1 });

    // 1) 双侧圆润履带 + 负重轮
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

    // 2) 胖乎乎可爱主车体 + 前斜甲 + 车头小圆灯 + 车尾排气管
    var hullBody = new THREE.Mesh(new THREE.BoxGeometry(32, 12, 23), bodyMat);
    hullBody.position.set(0, 11, 0);
    hullBody.castShadow = true; hullBody.receiveShadow = true;
    hullGroup.add(hullBody);

    var noseSlope = new THREE.Mesh(new THREE.BoxGeometry(8, 8, 21), darkMat);
    noseSlope.position.set(15, 9.5, 0);
    noseSlope.rotation.z = -0.35;
    noseSlope.castShadow = true;
    hullGroup.add(noseSlope);

    // 车头两盏萌系小圆灯
    var lampGeo = new THREE.SphereGeometry(2.1, 8, 8);
    [-7.2, 7.2].forEach(function (lz) {
      var lamp = new THREE.Mesh(lampGeo, sh.lightMat);
      lamp.position.set(17.5, 12.2, lz);
      hullGroup.add(lamp);
    });

    // 车尾排气管
    var pipeGeo = new THREE.CylinderGeometry(1.7, 2.0, 7, 8);
    pipeGeo.rotateZ(Math.PI / 2);
    [-6.5, 6.5].forEach(function (pz) {
      var pipe = new THREE.Mesh(pipeGeo, sh.metalMat);
      pipe.position.set(-18, 11.5, pz);
      hullGroup.add(pipe);
    });

    // 重装专属厚装甲护裙 & 突击专属轻尾翼（通过 visible 切换流派外观）
    var heavyArmor = new THREE.Mesh(new THREE.BoxGeometry(35, 6, 27), darkMat);
    heavyArmor.position.set(0, 12, 0);
    heavyArmor.castShadow = true;
    hullGroup.add(heavyArmor);

    var assaultWing = new THREE.Mesh(new THREE.BoxGeometry(5, 4, 24), accentMat);
    assaultWing.position.set(-15, 17, 0);
    assaultWing.rotation.z = 0.25;
    hullGroup.add(assaultWing);

    // 冲刺尾焰锥
    var flameGeo = new THREE.ConeGeometry(5.5, 18, 8);
    flameGeo.rotateZ(Math.PI / 2);
    var flame = new THREE.Mesh(flameGeo, sh.flameMat);
    flame.position.set(-26, 11, 0);
    flame.visible = false;
    hullGroup.add(flame);

    // 3) 独立旋转圆润炮塔 + 舱盖 + 小天线 + 后坐力炮管
    turretGroup.position.set(0, 18.5, 0);
    var dome = new THREE.Mesh(new THREE.CylinderGeometry(10.5, 12.2, 9.5, 14), bodyMat);
    dome.position.set(-1, 3.5, 0);
    dome.castShadow = true; dome.receiveShadow = true;
    turretGroup.add(dome);

    var hatch = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.2, 2.6, 12), darkMat);
    hatch.position.set(-3, 9.2, -2.5);
    turretGroup.add(hatch);

    // 可爱弹性小天线
    var ant = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.6, 11, 6), sh.metalMat);
    ant.position.set(-7, 13, 5.5);
    turretGroup.add(ant);
    var antTip = new THREE.Mesh(new THREE.SphereGeometry(1.5, 8, 8), accentMat);
    antTip.position.set(-7, 18.8, 5.5);
    turretGroup.add(antTip);

    // 炮管组（开火时沿 -X 后坐回弹）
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
      new THREE.SphereGeometry(6, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xfef08a, transparent: true, opacity: 0.9 })
    );
    muzzleFlash.position.set(25, 0, 0);
    muzzleFlash.visible = false;
    barrelGroup.add(muzzleFlash);

    // 4) 状态 3D 光环/保护罩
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

    var curSkin = '';
    var curClass = '';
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
      root: root,
      hullGroup: hullGroup,
      turretGroup: turretGroup,
      barrelGroup: barrelGroup,
      muzzleFlash: muzzleFlash,
      flame: flame,
      shieldMesh: shieldMesh,
      invulnMesh: invulnMesh,
      frostMesh: frostMesh,
      phaseMesh: phaseMesh,
      crownMesh: crownMesh,
      hullYaw: 0,
      setStyle: setStyle
    };
  }

  /** 创建 3D 悬浮旋转道具徽章 */
  function createPickupMesh(type) {
    var meta = PICKUP_META[type] || PICKUP_META.bounce;
    var g = new THREE.Group();
    // 地面发光圆底座
    var base = new THREE.Mesh(
      new THREE.RingGeometry(10, 16, 18),
      new THREE.MeshBasicMaterial({ color: meta.glow, side: THREE.DoubleSide, transparent: true, opacity: 0.6 })
    );
    base.rotation.x = -Math.PI / 2;
    base.position.y = 1;
    g.add(base);

    var mat = new THREE.MeshStandardMaterial({
      color: meta.color, emissive: meta.color, emissiveIntensity: 0.28,
      roughness: 0.32, metalness: 0.22
    });
    var geo;
    if (meta.shape === 'octa') geo = new THREE.OctahedronGeometry(11, 0);
    else if (meta.shape === 'hex') geo = new THREE.CylinderGeometry(10, 10, 12, 6);
    else if (meta.shape === 'sphere') geo = new THREE.SphereGeometry(10.5, 14, 10);
    else if (meta.shape === 'cone') geo = new THREE.ConeGeometry(10.5, 17, 8);
    else if (meta.shape === 'torus') geo = new THREE.TorusGeometry(8.5, 3.2, 8, 16);
    else if (meta.shape === 'cross') geo = new THREE.DodecahedronGeometry(10.5, 0);
    else geo = new THREE.BoxGeometry(15, 15, 15);

    var body = new THREE.Mesh(geo, mat);
    body.position.y = 18;
    body.castShadow = true;
    g.add(body);
    return { group: g, body: body, base: base, mark: meta.mark, color: meta.color };
  }

  /** 创建 3D 卡通蓬松灌木丛 */
  function createBushMesh(r) {
    var g = new THREE.Group();
    var mat1 = new THREE.MeshStandardMaterial({ color: 0x3f8f47, roughness: 0.85, transparent: true, opacity: 0.78 });
    var mat2 = new THREE.MeshStandardMaterial({ color: 0x56ab57, roughness: 0.82, transparent: true, opacity: 0.74 });
    // 地面深绿树影垫
    var disc = new THREE.Mesh(
      new THREE.CircleGeometry(r, 24),
      new THREE.MeshBasicMaterial({ color: 0x2f6b36, transparent: true, opacity: 0.28 })
    );
    disc.rotation.x = -Math.PI / 2;
    disc.position.y = 0.8;
    g.add(disc);
    // 簇拥蓬松圆冠（不遮死视野，保留 2.5D 立体可爱感）
    var blobs = [
      [0, 0, r * 0.42],
      [r * 0.48, r * 0.22, r * 0.34],
      [-r * 0.46, r * 0.28, r * 0.32],
      [r * 0.34, -r * 0.44, r * 0.33],
      [-r * 0.38, -r * 0.40, r * 0.35]
    ];
    for (var i = 0; i < blobs.length; i++) {
      var b = blobs[i];
      var m = new THREE.Mesh(new THREE.SphereGeometry(b[2], 12, 9), i % 2 === 0 ? mat1 : mat2);
      m.scale.set(1, 0.52, 1);
      m.position.set(b[0], b[2] * 0.38, b[1]);
      m.castShadow = true;
      g.add(m);
    }
    return g;
  }

  global.Tank3DAssets = {
    SKIN_PALETTE: SKIN_PALETTE,
    PICKUP_META: PICKUP_META,
    getShared: getShared,
    createTankMesh: createTankMesh,
    createPickupMesh: createPickupMesh,
    createBushMesh: createBushMesh
  };
})(window);
