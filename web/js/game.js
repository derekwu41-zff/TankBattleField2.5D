/* 主逻辑：身份流程、输入上报、快照插值、死亡复活、排行榜。依据 tank.txt V1.1 §3/§7/§11/§12 */
(function (global) {
  'use strict';

  var C = global.TankConfig;

  // ---- DOM ----
  var el = {
    lobby: document.getElementById('lobby'),
    form: document.getElementById('join-form'),
    nickname: document.getElementById('nickname'),
    joinBtn: document.getElementById('join-btn'),
    connStatus: document.getElementById('conn-status'),
    errorMsg: document.getElementById('error-msg'),
    hud: document.getElementById('hud'),
    tip: document.getElementById('tip'),
    stats: document.getElementById('stats'),
    stHp: document.getElementById('st-hp'),
    stKill: document.getElementById('st-kill'),
    stDeath: document.getElementById('st-death'),
    stSurvive: document.getElementById('st-survive'),
    stOnline: document.getElementById('st-online'),
    lbLive: document.getElementById('lb-live'),
    dead: document.getElementById('dead'),
    deadKiller: document.getElementById('dead-killer'),
    deadSurv: document.getElementById('dead-surv'),
    deadStreak: document.getElementById('dead-streak'),
    deadTotal: document.getElementById('dead-total'),
    btnRespawn: document.getElementById('btn-respawn'),
    btnDeadMenu: document.getElementById('btn-dead-menu'),
    hudRight: document.getElementById('hud-right'),
    btnLbToggle: document.getElementById('btn-lb-toggle'),
    btnPerm: document.getElementById('btn-perm'),
    btnHelp: document.getElementById('btn-help'),
    helpPanel: document.getElementById('help-panel'),
    btnCloseHelp: document.getElementById('btn-close-help'),
    permPanel: document.getElementById('perm-panel'),
    btnClosePerm: document.getElementById('btn-close-perm'),
    lbPerm: document.getElementById('lb-perm'),
    selfRank: document.getElementById('self-rank'),
    minimapBox: document.getElementById('minimap-box'),
    combatPanel: document.getElementById('combat-panel'),
    hpValue: document.getElementById('hp-value'),
    bulletCdFill: document.getElementById('bullet-cd-fill'),
    bulletCdText: document.getElementById('bullet-cd-text'),
    artCdFill: document.getElementById('artillery-cd-fill'),
    artCdText: document.getElementById('artillery-cd-text'),
    bounceBuff: document.getElementById('bounce-buff'),
    phaseBuff: document.getElementById('phase-buff'),
    shieldBuff: document.getElementById('shield-buff'),
    spreadBuff: document.getElementById('spread-buff'),
    rapidBuff: document.getElementById('rapid-buff'),
    healthBuff: document.getElementById('health-buff'),
    burstBuff: document.getElementById('burst-buff'),
    giantBuff: document.getElementById('giant-buff'),
    artSpreadBuff: document.getElementById('art-spread-buff'),
    tabKill: document.getElementById('tab-kill'),
    tabSurvival: document.getElementById('tab-survival'),
    lbMetricHead: document.getElementById('lb-metric-head'),
    mobileControls: document.getElementById('mobile-controls'),
    joyZone: document.getElementById('joy-zone'),
    joyKnob: document.getElementById('joy-knob'),
    btnFire: document.getElementById('btn-fire'),
    fireKnob: document.getElementById('fire-knob'),
    btnFireCd: document.getElementById('btn-fire-cd'),
    btnArtillery: document.getElementById('btn-artillery'),
    artKnob: document.getElementById('art-knob'),
    btnArtCd: document.getElementById('btn-art-cd'),
    eventBanner: document.getElementById('event-banner'),
    killFeed: document.getElementById('kill-feed'),
    classPicker: document.getElementById('class-picker'),
    skinPicker: document.getElementById('skin-picker'),
    escForm: document.getElementById('esc-profile-form'),
    escNickname: document.getElementById('esc-nickname'),
    escClassPicker: document.getElementById('esc-class-picker'),
    escSkinPicker: document.getElementById('esc-skin-picker'),
    escMsg: document.getElementById('esc-msg'),
    btnEmoteToggle: document.getElementById('btn-emote-toggle'),
    emoteBar: document.getElementById('emote-bar'),
    btnFullscreen: document.getElementById('btn-fullscreen')
  };

  // ---- 状态 ----
  var S = {
    config: null,
    renderer: null,
    minimap: null,
    net: new global.TankNet(),
    myId: null,
    nickname: '',
    authed: false,
    joined: false,
    // 快照插值：保存相邻两帧，按到达时间线性插值
    prevSnap: null,
    currSnap: null,
    prevAt: 0,
    currAt: 0,
    // 输入
    keys: {},
    mouseX: 0,
    mouseY: 0,
    hasMouse: false,
    aimAngle: 0,
    sequence: 0,
    lastShootAt: 0,
    lastArtilleryAt: 0,
    giantUntilLocal: 0,
    artSpreadUntilLocal: 0,
    // 手机端触控状态
    isMobile: false,
    touchMoveX: 0,
    touchMoveY: 0,
    touchSprint: false,
    touchFire: false,
    touchArtillery: false,
    touchAimDragging: false,
    lastTouchAt: 0,
    // 高射炮特效（飞行弹道 + 爆炸）
    fx: [],
    // 死亡（手动复活控制，先展示 2s 战场死亡画面再弹结算面板）
    isDead: false,
    deadUntil: 0,
    deadModalTimer: null,
    // 连杀军衔表 (playerId -> streak) & 宿敌 ID & 击杀播报队列 & 黄金空投
    bountyMap: Object.create(null),
    nemesisId: null,
    killFeed: [],
    bannerTimer: null,
    airdrop: null,
    // 地图互动机关（由服务端 WORLD_STATE 下发）
    boostPads: [],
    bushes: [],
    crates: [],
    portals: [],
    frenzyZone: null,
    mines: [],
    barrels: [],
    iceZones: [],
    mudZones: [],
    laserGates: [],
    brokenWalls: Object.create(null),
    weather: null,
    statusMap: Object.create(null),
    // 坦克涂装与职业流派（持久化在本地，同步给服务端）
    skin: localStorage.getItem('tb_skin') || 'amber',
    tankClass: localStorage.getItem('tb_class') || 'balanced',
    escDraftClass: localStorage.getItem('tb_class') || 'balanced',
    escDraftSkin: localStorage.getItem('tb_skin') || 'amber',
    profiles: Object.create(null),
    emotes: Object.create(null),
    invulnMap: Object.create(null),
    // 排行榜
    leaderboard: [],
    permLeaderboard: [],
    survivalLeaderboard: [],
    permTab: 'kill',          // 历史总榜当前页：kill / survival
    selfSurvivalRank: null,
    // 调试
    lastSnapshotTick: 0,
    snapshotCount: 0
  };

  // 暴露只读调试句柄，便于联机自测脚本检查状态
  global.__tankDebug = {
    get state() { return S; },
    get self() {
      if (!S.currSnap || !S.myId) return null;
      return S.currSnap.players.find(function (p) { return p.playerId === S.myId; }) || null;
    }
  };

  // ---------- 手机端检测 ----------
  function detectMobile() {
    if (/(?:^|[?&])mobile=1(?:&|$)/.test(global.location && global.location.search || '')) return true;
    var ua = navigator.userAgent || '';
    var mobileUa = /Android|iPhone|iPad|iPod|Mobile|HarmonyOS/i.test(ua);
    var hasTouch = ('ontouchstart' in global) || (navigator.maxTouchPoints > 0);
    var coarse = !!(global.matchMedia && global.matchMedia('(pointer: coarse)').matches);
    var shortSide = Math.min(global.innerWidth || 0, global.innerHeight || 0);
    return mobileUa || coarse || (hasTouch && shortSide <= 900);
  }

  function updateMobileMode() {
    var m = detectMobile();
    var changed = m !== S.isMobile;
    S.isMobile = m;
    if (document.body) document.body.classList.toggle('is-mobile', m);
    if (el.mobileControls) {
      el.mobileControls.classList.toggle('hidden', !(m && S.joined));
    }
    if (el.btnFullscreen) {
      el.btnFullscreen.textContent = (document.fullscreenElement || document.webkitFullscreenElement) ? '退出' : '全屏';
    }
    if (changed) {
      renderLiveLeaderboard();
      if (S.renderer) S.renderer.resize();
      if (S.minimap && S.minimap._desiredSize) {
        S.minimap.setSize(S.minimap._desiredSize());
      }
    }
  }

  function resetTouchState() {
    S.touchMoveX = 0;
    S.touchMoveY = 0;
    S.touchSprint = false;
    S.touchFire = false;
    S.touchArtillery = false;
    S.touchAimDragging = false;
    if (el.joyZone) {
      el.joyZone.classList.remove('active');
      el.joyZone.classList.remove('sprinting');
    }
    if (el.joyKnob) el.joyKnob.style.transform = 'translate3d(0,0,0)';
    if (el.btnFire) el.btnFire.classList.remove('active');
    if (el.fireKnob) el.fireKnob.style.transform = 'translate3d(0,0,0)';
    if (el.btnArtillery) el.btnArtillery.classList.remove('active');
    if (el.artKnob) el.artKnob.style.transform = 'translate3d(0,0,0)';
  }

  // ---------- 启动 ----------
  function boot() {
    updateMobileMode();
    global.addEventListener('resize', updateMobileMode);
    global.addEventListener('orientationchange', function () {
      setTimeout(updateMobileMode, 120);
    });
    C.loadConfigs().then(function (cfg) {
      S.config = cfg;
      S.renderer = new global.TankRenderer(
        document.getElementById('game'), cfg.mapConfig, cfg.gameConfig
      );
      S.minimap = new global.TankMinimap(document.getElementById('minimap'), cfg.mapConfig);
      bindInput();
      S.net.onOpen = onConnected;
      S.net.onMessage = onMessage;
      S.net.onClose = onDisconnected;
      S.net.connect();

      // 若本地已有身份，预填昵称提示
      var saved = C.Identity.load();
      if (saved && saved.nickname) {
        el.nickname.placeholder = saved.nickname + '（本机身份，自动恢复）';
        el.connStatus.textContent = '正在验证本机身份…';
      }
      requestAnimationFrame(loop);
    }).catch(function (err) {
      el.connStatus.textContent = '配置加载失败：' + err.message;
      el.connStatus.style.color = '#c62828';
    });
  }

  // ---------- 连接生命周期 ----------
  function setConnBanner(text, state) {
    if (!el.connStatus) return;
    el.connStatus.textContent = text;
    el.connStatus.classList.remove('connecting', 'ready', 'err');
    if (state) el.connStatus.classList.add(state);
  }

  function onConnected() {
    // 每次进入都先停留在大厅，回显上次昵称与坦克配置，由用户确认或修改后点击进入战场
    var saved = C.Identity.load();
    el.errorMsg.textContent = '';
    el.joinBtn.disabled = false;
    el.joinBtn.textContent = '进入战场';
    el.lobby.classList.remove('hidden');
    if (saved && saved.nickname) {
      if (!(el.nickname.value || '').trim()) {
        el.nickname.value = saved.nickname;
      }
      S.nickname = el.nickname.value.trim();
      setConnBanner('● 已连接服务器 · 确认昵称与坦克后进入战场', 'ready');
    } else {
      S.nickname = (el.nickname.value || '').trim() || ('Player' + Math.floor(1000 + Math.random() * 9000));
      setConnBanner('● 已连接服务器 · 请输入昵称并选择坦克', 'ready');
    }
  }

  function onDisconnected() {
    global.TankAudio.silence();
    S.authed = false;
    S.joined = false;
    if (S.deadModalTimer) { clearTimeout(S.deadModalTimer); S.deadModalTimer = null; }
    S.isDead = false;
    S.myId = null;
    el.hud.classList.add('hidden');
    el.tip.classList.add('hidden');
    el.dead.classList.add('hidden');
    el.minimapBox.classList.add('hidden');
    el.combatPanel.classList.add('hidden');
    if (el.killFeed) el.killFeed.classList.add('hidden');
    if (el.eventBanner) el.eventBanner.classList.add('hidden');
    S.bountyMap = Object.create(null);
    S.nemesisId = null;
    S.killFeed = [];
    S.airdrop = null;
    if (el.mobileControls) el.mobileControls.classList.add('hidden');
    resetTouchState();
    if (el.helpPanel) el.helpPanel.classList.add('hidden');
    el.lobby.classList.remove('hidden');
    setConnBanner('● 连接已断开，正在重连服务器…', 'connecting');
    el.joinBtn.disabled = true;
    el.joinBtn.textContent = '连接中…';
  }

  function onMessage(type, data) {
    switch (type) {
      case 'auth_success':
        handleAuthSuccess(data);
        break;
      case 'auth_failed':
        C.Identity.clear();
        S.authed = false;
        S.myId = null;
        el.errorMsg.textContent = '身份已失效，请重新输入昵称';
        el.lobby.classList.remove('hidden');
    el.hud.classList.add('hidden');
    el.minimapBox.classList.add('hidden');
    el.combatPanel.classList.add('hidden');
    if (el.killFeed) el.killFeed.classList.add('hidden');
    if (el.eventBanner) el.eventBanner.classList.add('hidden');
    S.bountyMap = Object.create(null);
    S.nemesisId = null;
    S.killFeed = [];
    S.airdrop = null;
    if (el.mobileControls) el.mobileControls.classList.add('hidden');
    resetTouchState();
    if (el.helpPanel) el.helpPanel.classList.add('hidden');
    el.connStatus.textContent = '请输入昵称重新进入';
        break;
      case 'game_snapshot':
        handleSnapshot(data);
        break;
      case 'player_killed':
        if (data.victimId) delete S.bountyMap[data.victimId];
        if (data.killerId && !data.suicide && data.streak >= 1) {
          S.bountyMap[data.killerId] = data.streak;
        }
        // 宿敌追踪 + 6 阶晋升飘字
        if (data.victimId === S.myId && !data.suicide && data.killerId && data.killerId !== S.myId) {
          S.nemesisId = data.killerId;
        }
        if (data.killerId === S.myId && data.revenge) {
          S.nemesisId = null;
        }
        if (data.killerId === S.myId && !data.suicide) {
          var rankMsg = data.streak === 2 ? '晋升 精英 (移速+5%)'
            : (data.streak === 3 ? '晋升 猎手 (赏金目标)'
              : (data.streak === 5 ? '晋升 王牌 (移速/射速+8%)'
                : (data.streak === 7 ? '晋升 统帅 (生命上限+1)'
                  : (data.streak === 10 ? '晋升 战神 (全属性巅峰)' : ''))));
          var selfNow = global.__tankDebug.self;
          if (rankMsg && selfNow) {
            S.fx.push({
              kind: 'float_text', x: selfNow.x, y: selfNow.y - 10,
              text: rankMsg, color: '#b45309', size: 15,
              born: performance.now(), duration: 1400
            });
          }
        }
        // 连杀全服广播 + 己方语音播报 + 坦克上方连续增益文字提示 + 清高射炮本地冷却
        if (!data.suicide && data.multiKill >= 2) {
          var mk = data.multiKill;
          var mkTitle = mk === 2 ? '二连击破'
            : (mk === 3 ? '三连决胜'
              : (mk === 4 ? '四连超凡'
                : (mk === 5 ? '五连绝世' : ('超神 ×' + mk))));
          var mkCls = mk === 2 ? 'mk-2' : (mk === 3 ? 'mk-3' : (mk === 4 ? 'mk-4' : (mk === 5 ? 'mk-5' : 'mk-god')));
          showBanner('🔥 ' + (data.killerName || '玩家') + ' · ' + mkTitle + '！', mkCls, mk >= 5 ? 4500 : 3600);
          if (data.killerId === S.myId) {
            if (data.artilleryReset) S.lastArtilleryAt = 0;
            if (global.TankAudio.multiKill) global.TankAudio.multiKill(mk);
            if (S.renderer && S.renderer.triggerShake) S.renderer.triggerShake(mk >= 4 ? 7.5 : 5.5, 220);
            var mkLines = mk === 2
              ? [{ t: '二连击破!', c: '#f59e0b', s: 18 }, { t: '生命 +1', c: '#22c55e', s: 15 }, { t: '高射炮冷却清零!', c: '#ef4444', s: 15 }]
              : (mk === 3
                ? [{ t: '三连决胜!', c: '#f97316', s: 18 }, { t: '护盾 +1', c: '#3b82f6', s: 15 }, { t: '高射炮急速 8s', c: '#ea580c', s: 15 }]
                : (mk === 4
                  ? [{ t: '四连超凡!', c: '#c026d3', s: 19 }, { t: '生命回满 + 护盾', c: '#22c55e', s: 15 }, { t: '巨型炮弹 10s', c: '#ea580c', s: 15 }]
                  : (mk === 5
                    ? [{ t: '五连绝世!', c: '#dc2626', s: 20 }, { t: '生命上限 +2 回满', c: '#16a34a', s: 15 }, { t: '护盾 + 散射连发 12s', c: '#7e22ce', s: 15 }]
                    : [{ t: '超神 ×' + mk + '!', c: '#dc2626', s: 20 }, { t: '生命上限 +1 · 回血 +2', c: '#16a34a', s: 15 }, { t: '高射炮冷却清零!', c: '#f59e0b', s: 15 }])));
            var meMk = global.__tankDebug.self;
            if (meMk) {
              var nowMk = performance.now();
              for (var ml = 0; ml < mkLines.length; ml++) {
                S.fx.push({
                  kind: 'float_text', x: meMk.x, y: meMk.y - 18,
                  text: mkLines[ml].t, color: mkLines[ml].c, size: mkLines[ml].s,
                  born: nowMk + ml * 240, duration: 1500
                });
              }
            }
          }
        }
        pushKillFeed(data);
        if (data.victimId === S.myId) showDead(data);
        break;
      case 'player_joined':
        if (data.playerId && data.invulnMs) {
          S.invulnMap[data.playerId] = performance.now() + data.invulnMs;
        }
        if (!data.isBot && data.nickname && data.playerId !== S.myId) {
          showBanner('⚡ 玩家 ' + data.nickname + ' 加入了战场！', 'join', 3400);
        }
        break;
      case 'player_respawned':
        if (data.playerId) {
          delete S.bountyMap[data.playerId];
          S.invulnMap[data.playerId] = performance.now() + (data.invulnMs || 2000);
        }
        if (data.playerId === S.myId) hideDead();
        break;
      case 'player_left':
        if (data.playerId) delete S.bountyMap[data.playerId];
        if (data.playerId === S.nemesisId) S.nemesisId = null;
        if (!data.isBot && data.nickname && data.playerId !== S.myId) {
          showBanner('💨 玩家 ' + data.nickname + ' 离开了战场', 'leave', 3000);
        }
        break;
      case 'airdrop_event':
        if (data.phase === 'incoming') {
          S.airdrop = {
            id: data.id, x: data.x, y: data.y, phase: 'incoming',
            landAt: performance.now() + (data.remainMs || 5000)
          };
          showBanner('黄金空投即将降落 · 小地图已标记落点', 'airdrop', 4000);
        } else if (data.phase === 'landed') {
          S.airdrop = { id: data.id, x: data.x, y: data.y, phase: 'landed', landAt: 0 };
          showBanner('黄金空投已落地 · 先到先得强力补给', 'airdrop', 3200);
        } else if (data.phase === 'claimed') {
          S.airdrop = null;
          showBanner((data.nickname || '玩家') + ' 夺得了黄金空投', 'airdrop', 3500);
          if (data.x != null && data.y != null) {
            var nowAd = performance.now();
            var adLines = [
              { t: '黄金空投!', c: '#f59e0b', s: 19 },
              { t: '生命回满!', c: '#22c55e', s: 15 },
              { t: '护盾 +2', c: '#2563eb', s: 15 },
              { t: '急速 + 连射 25s', c: '#7e22ce', s: 15 }
            ];
            for (var al = 0; al < adLines.length; al++) {
              S.fx.push({
                kind: 'float_text', x: data.x, y: data.y,
                text: adLines[al].t, color: adLines[al].c, size: adLines[al].s,
                born: nowAd + al * 230, duration: 1450
              });
            }
          }
          if (data.playerId === S.myId && global.TankAudio.pickup) global.TankAudio.pickup();
        } else if (data.phase === 'expired') {
          S.airdrop = null;
        }
        break;
      case 'world_state':
        if (data.boostPads) S.boostPads = data.boostPads;
        if (data.bushes) S.bushes = data.bushes;
        if (data.crates) S.crates = data.crates;
        if (data.portals) S.portals = data.portals;
        if (data.mines) S.mines = data.mines;
        if (data.barrels) S.barrels = data.barrels;
        if (data.iceZones) S.iceZones = data.iceZones;
        if (data.mudZones) S.mudZones = data.mudZones;
        if (data.laserGates) S.laserGates = data.laserGates;
        if (data.brokenWalls) {
          var bwMap = Object.create(null);
          var nowBw = performance.now();
          for (var bi = 0; bi < data.brokenWalls.length; bi++) {
            var item = data.brokenWalls[bi];
            if (item && item.id) bwMap[item.id] = nowBw + (item.remainMs || 10000);
          }
          S.brokenWalls = bwMap;
        }
        if (Object.prototype.hasOwnProperty.call(data, 'weather')) {
          if (data.weather) {
            S.weather = {
              type: data.weather.type, label: data.weather.label,
              endAt: performance.now() + (data.weather.remainMs || 20000)
            };
            showBanner('全图事件 · ' + data.weather.label + '（20s）', 'airdrop', 4500);
          } else {
            S.weather = null;
          }
        }
        if (data.statusMap) S.statusMap = data.statusMap;
        if (Object.prototype.hasOwnProperty.call(data, 'frenzyZone')) {
          if (data.frenzyZone) {
            S.frenzyZone = {
              x: data.frenzyZone.x, y: data.frenzyZone.y, r: data.frenzyZone.r,
              endAt: performance.now() + (data.frenzyZone.remainMs || 25000)
            };
            showBanner('狂暴双倍区开启 · 圈内射速提升 / 击杀加分', '', 3800);
          } else {
            S.frenzyZone = null;
          }
        }
        if (data.profiles) S.profiles = data.profiles;
        break;
      case 'profile_updated':
        handleProfileUpdated(data);
        break;
      case 'emote_broadcast':
        if (data.playerId && data.emote) {
          var nowEm = performance.now();
          S.emotes[data.playerId] = { emote: data.emote, born: nowEm, until: nowEm + 2200 };
        }
        break;
      case 'artillery_launched':
        S.fx.push({
          kind: 'launch', fromX: data.fromX, fromY: data.fromY,
          toX: data.toX, toY: data.toY,
          born: performance.now(), duration: data.flightMs || 600
        });
        break;
      case 'artillery_exploded':
        S.fx.push({
          kind: 'boom', x: data.x, y: data.y,
          radius: data.radius || S.config.gameConfig.artillery.explodeRadius,
          born: performance.now(), duration: 620
        });
        if (S.renderer) {
          var meBoom = global.__tankDebug.self;
          if (meBoom) {
            var bd = Math.hypot((data.x || 0) - meBoom.x, (data.y || 0) - meBoom.y);
            if (bd < 820) S.renderer.triggerShake(Math.max(1.8, (1 - bd / 820) * 8.5), 260);
          }
        }
        if (global.TankAudio.boom) global.TankAudio.boom();
        break;
      case 'bullet_wall_impact':
        // 子弹撞墙且不再反弹：服务端权威事件，渲染小型火花
        S.fx.push({
          kind: 'spark', x: data.x, y: data.y,
          born: performance.now(), duration: 300
        });
        break;
      case 'hit':
        // 命中反馈：飘字 + 受击红闪/轻震 + 击中音
        if (data.x != null && data.y != null) {
          S.fx.push({
            kind: 'float_text', x: data.x, y: data.y,
            text: data.fatal ? '击杀!' : ('-' + (data.damage || 1)),
            color: data.fatal ? '#d84315' : '#e53935',
            size: data.fatal ? 18 : 15,
            born: performance.now(), duration: 750
          });
          if (data.fatal) {
            S.fx.push({
              kind: 'tank_shatter', x: data.x, y: data.y,
              color: data.victimId === S.myId ? '#e8941d' : '#e53935',
              seed: Math.floor(data.x + data.y),
              born: performance.now(), duration: 560
            });
          }
        }
        if (S.renderer && S.renderer.triggerHitFlash && data.victimId) {
          S.renderer.triggerHitFlash(data.victimId);
        }
        if (data.victimId === S.myId && S.renderer) {
          S.renderer.triggerDamageFlash(280);
          S.renderer.triggerShake(4.2, 160);
        }
        if (data.killerId === S.myId && data.fatal && S.renderer) {
          S.renderer.triggerShake(5.5, 190);
        }
        if (data.killerId === S.myId && global.TankAudio.hit) {
          global.TankAudio.hit(!!data.fatal);
        }
        break;
      case 'shield_block':
        // 护盾抵挡：所有客户端可见屏障破碎特效 + 飘字；被抵挡者额外播反馈音
        S.fx.push({
          kind: 'shield_block', x: data.x, y: data.y,
          born: performance.now(), duration: 520
        });
        S.fx.push({
          kind: 'float_text', x: data.x, y: data.y,
          text: '护盾抵挡', color: '#1565c0', size: 13,
          born: performance.now(), duration: 680
        });
        if (data.playerId === S.myId && global.TankAudio.shieldBlock) {
          global.TankAudio.shieldBlock();
        }
        break;
      case 'pickup_collected':
        // 所有玩家拾取道具时在 2.5D 世界触发 3D 彩色光柱 + 螺旋星尘 + 坦克 Q 弹动效
        if (!data.spawned && data.x != null && data.y != null) {
          S.fx.push({
            kind: 'pickup_burst', x: data.x, y: data.y,
            pickupType: data.type, playerId: data.playerId,
            born: performance.now(), duration: 680
          });
        }
        // 服务端权威事件：仅播放自己的拾取音效与文字反馈（生成事件 spawned=true 忽略）
        if (!data.spawned && data.playerId === S.myId) {
          if (data.type === 'phase' && global.TankAudio.phasePickup) {
            global.TankAudio.phasePickup();
          } else if (data.type === 'heal' && global.TankAudio.healPickup) {
            global.TankAudio.healPickup();
          } else if (data.type === 'shield' && global.TankAudio.shieldPickup) {
            global.TankAudio.shieldPickup();
          } else if (data.type === 'spread' && global.TankAudio.spreadPickup) {
            global.TankAudio.spreadPickup();
          } else if (data.type === 'rapid' && global.TankAudio.rapidPickup) {
            global.TankAudio.rapidPickup();
          } else if (data.type === 'health' && global.TankAudio.healthPickup) {
            global.TankAudio.healthPickup();
          } else if (data.type === 'burst' && global.TankAudio.burstPickup) {
            global.TankAudio.burstPickup();
          } else if (global.TankAudio.pickup) {
            global.TankAudio.pickup();
          }
          // 回血视觉反馈：绿色治疗波纹（仅自己）
          if (data.type === 'heal') {
            S.fx.push({
              kind: 'heal', x: data.x, y: data.y,
              born: performance.now(), duration: 700
            });
          }
          // 护盾拾取视觉反馈：蓝色屏障波纹（仅自己）
          if (data.type === 'shield') {
            S.fx.push({
              kind: 'shield_block', x: data.x, y: data.y,
              born: performance.now(), duration: 560
            });
          }
          // 霰弹拾取视觉反馈：紫色三向扇形（仅自己）
          if (data.type === 'spread') {
            var selfP = global.__tankDebug.self;
            S.fx.push({
              kind: 'spread', x: data.x, y: data.y, ang: selfP ? selfP.aimAngle : 0,
              born: performance.now(), duration: 620
            });
          }
          // 急速拾取视觉反馈：橙色急速扩散环（仅自己）
          if (data.type === 'rapid') {
            S.fx.push({
              kind: 'rapid', x: data.x, y: data.y,
              born: performance.now(), duration: 600
            });
          }
          // 生命强化拾取视觉反馈：绿色上升环（仅自己）
          if (data.type === 'health') {
            S.fx.push({
              kind: 'health_up', x: data.x, y: data.y,
              born: performance.now(), duration: 680
            });
          }
          if (data.type === 'giant') {
            var dur = (S.config && S.config.gameConfig.pickup && S.config.gameConfig.pickup.giantDurationMs) || 30000;
            S.giantUntilLocal = Math.max(Date.now(), S.giantUntilLocal) + dur;
          }
          if (data.type === 'art_spread') {
            var durAs = (S.config && S.config.gameConfig.pickup && S.config.gameConfig.pickup.artSpreadDurationMs) || 30000;
            S.artSpreadUntilLocal = Math.max(Date.now(), S.artSpreadUntilLocal) + durAs;
          }
          // 拾取飘字提示
          var pkLabels = {
            bounce: ['反弹 +1', '#2e7d32'], phase: ['穿墙术', '#00838f'],
            heal: ['生命回满', '#c62828'], shield: ['护盾 +1', '#1565c0'],
            spread: ['霰弹!', '#7b1fa2'], rapid: ['高射炮急速', '#ef6c00'],
            health: ['生命上限 +1', '#1b5e20'], burst: ['三连射!', '#4527a0'],
            giant: ['巨型炮弹!', '#d84315'], homing: ['追踪导弹!', '#be185d'],
            frost: ['冰冻弹!', '#0284c7'], laser: ['激光穿甲!', '#0891b2'],
            mine: ['已埋设地雷', '#374151'], magnet: ['电磁吸铁石', '#2563eb'],
            mini: ['迷你加速!', '#65a30d'], art_spread: ['高射炮霰弹!', '#e11d48']
          };
          var pkInfo = pkLabels[data.type];
          if (pkInfo && data.x != null && data.y != null) {
            S.fx.push({
              kind: 'float_text', x: data.x, y: data.y,
              text: pkInfo[0], color: pkInfo[1], size: 14,
              born: performance.now(), duration: 850
            });
          }
          // 连射拾取视觉反馈：紫色三发扇形（仅自己）
          if (data.type === 'burst') {
            var burstSelf = global.__tankDebug.self;
            S.fx.push({
              kind: 'burst', x: data.x, y: data.y, ang: burstSelf ? burstSelf.aimAngle : 0,
              born: performance.now(), duration: 600
            });
          }
        }
        break;
      case 'leaderboard':
        S.leaderboard = data.players || [];
        renderLiveLeaderboard();
        break;
      case 'room_full':
        el.errorMsg.textContent = '房间已满（最多 64 人），请稍后再试';
        el.joinBtn.disabled = false;
        break;
      case 'error':
        // 单会话踢出等：服务端会关闭连接，交由 onDisconnected 处理
        if (data.reason === 'session_replaced') {
          el.errorMsg.textContent = '该身份已在其它窗口登录';
        } else if (data.reason === 'nickname_taken') {
          showNicknameTaken(data.nickname);
        }
        break;
      default:
        break;
    }
  }

  /** 昵称被在线玩家占用：停留大厅，提示并让用户重新输入 */
  function showNicknameTaken(nick) {
    S.authed = false;
    S.joined = false;
    el.lobby.classList.remove('hidden');
    el.joinBtn.disabled = false;
    el.connStatus.textContent = '请输入新的昵称进入战场';
    el.connStatus.style.color = '';
    el.errorMsg.textContent = '昵称「' + (nick || '') + '」已有玩家在线使用，请换一个昵称';
    el.nickname.placeholder = '输入昵称';
    el.nickname.focus();
    el.nickname.select();
  }

  function handleAuthSuccess(data) {
    S.myId = data.playerId;
    S.nickname = data.nickname;
    // register 返回 authToken；authenticate 不返回，保留本地原值即可
    var token = data.authToken || (C.Identity.load() || {}).authToken || '';
    C.Identity.save(data.playerId, token, data.nickname);
    S.authed = true;
    S.joined = true;
    if (S.myId) S.invulnMap[S.myId] = performance.now() + 2000;
    el.lobby.classList.add('hidden');
    el.permPanel.classList.add('hidden');
    el.hud.classList.remove('hidden');
    el.tip.classList.remove('hidden');
    el.minimapBox.classList.remove('hidden');
    el.combatPanel.classList.remove('hidden');
    if (el.killFeed) el.killFeed.classList.remove('hidden');
    updateMobileMode();
    el.connStatus.textContent = '';
  }

  // ---------- V22 快照缓冲 + 服务端时间轴插值 ----------
  // 旧实现按"到达时间"在最近两帧间插值：网络抖动 / 广播间隔不均时 alpha 很快涨到 1 后卡住，
  // 下一帧到达又跳一下，快照频率越低越明显。现改为标准做法：
  //  1) 每帧快照用 serverTick * tickMs 作为精确的服务端仿真时间，放入缓冲区；
  //  2) 估算本地时钟与服务端时间轴的偏移，渲染时刻 = 服务端当前时间 - 自适应延迟；
  //  3) 在缓冲区中找到包含渲染时刻的两帧插值，抖动被延迟吸收，运动匀速平滑。
  //  自己的坦克不走延迟插值，而是用最新快照 + 速度外推，保证操作响应不变慢。
  var SYNC = {
    snaps: [],          // [{ t: 服务端ms, at: 本地到达时间, data }]
    offset: 0,          // 服务端时间 ≈ performance.now() + offset
    inited: false,
    jitter: 8,          // 到达时间抖动 EMA（ms）
    gapMax: 67,         // 快照间隔上沿 EMA（ms）
    delay: 100,         // 当前插值延迟（ms，平滑变化）
    MAX_BUF: 40
  };
  function tickMs() {
    var hz = (S.config && S.config.gameConfig.server && S.config.gameConfig.server.tickRate) || 30;
    return 1000 / hz;
  }

  function handleSnapshot(data) {
    var now = performance.now();
    var t = data.serverTick * tickMs();
    var buf = SYNC.snaps;
    var last = buf.length ? buf[buf.length - 1] : null;
    if (last && t <= last.t) {
      if (t < last.t - 2000) { buf.length = 0; SYNC.inited = false; last = null; } // 服务端重启
      else return; // 重复/乱序帧
    }
    buf.push({ t: t, at: now, data: data });
    if (buf.length > SYNC.MAX_BUF) buf.splice(0, buf.length - SYNC.MAX_BUF);

    // 时钟偏移 + 抖动估计
    var sample = t - now;
    if (!SYNC.inited) {
      SYNC.offset = sample; SYNC.inited = true;
    } else {
      var d = sample - SYNC.offset;
      if (Math.abs(d) > 500) { SYNC.offset = sample; }
      else {
        SYNC.offset += d * 0.05;
        SYNC.jitter = SYNC.jitter * 0.9 + Math.abs(d) * 0.1;
      }
    }
    if (last) {
      var gap = t - last.t;
      if (gap > SYNC.gapMax) SYNC.gapMax = gap;
      else SYNC.gapMax += (gap - SYNC.gapMax) * 0.02;
    }

    S.prevSnap = S.currSnap;
    S.prevAt = S.currAt;
    S.currSnap = data;
    S.currAt = now;
    S.lastSnapshotTick = data.serverTick;
    S.snapshotCount++;

    // 真实子弹同步音效：仅当服务端快照中新出现己方子弹时才播放开火音效与后坐力（80ms 去重，霰弹多发只响一声）
    if (S.myId && data.bullets) {
      var prevIds = S._seenMyBullets || (S._seenMyBullets = Object.create(null));
      var nextIds = Object.create(null);
      var firedNew = false;
      for (var bi = 0; bi < data.bullets.length; bi++) {
        var bl = data.bullets[bi];
        if (bl.ownerId === S.myId) {
          nextIds[bl.bulletId] = true;
          if (!prevIds[bl.bulletId]) firedNew = true;
        }
      }
      S._seenMyBullets = nextIds;
      if (firedNew && now - (S._lastShootSfxAt || 0) >= 70) {
        S._lastShootSfxAt = now;
        if (S.renderer) {
          S.renderer.triggerRecoil(S.myId);
          S.renderer.triggerShake(1.6, 80);
        }
        global.TankAudio.shoot();
      }
    }
  }

  // ---------- 输入 ----------
  function bindInput() {
    // 职业与涂装选择器初始化及绑定
    if (el.classPicker) {
      var clsBtns = el.classPicker.querySelectorAll('.cls-btn');
      for (var ci = 0; ci < clsBtns.length; ci++) {
        clsBtns[ci].classList.toggle('active', clsBtns[ci].getAttribute('data-class') === S.tankClass);
        clsBtns[ci].addEventListener('click', function () {
          S.tankClass = this.getAttribute('data-class') || 'balanced';
          try { localStorage.setItem('tb_class', S.tankClass); } catch (e) {}
          for (var j = 0; j < clsBtns.length; j++) clsBtns[j].classList.toggle('active', clsBtns[j] === this);
        });
      }
    }
    if (el.skinPicker) {
      var skinBtns = el.skinPicker.querySelectorAll('.skin-dot');
      for (var si = 0; si < skinBtns.length; si++) {
        skinBtns[si].classList.toggle('active', skinBtns[si].getAttribute('data-skin') === S.skin);
        skinBtns[si].addEventListener('click', function () {
          S.skin = this.getAttribute('data-skin') || 'amber';
          try { localStorage.setItem('tb_skin', S.skin); } catch (e) {}
          for (var j = 0; j < skinBtns.length; j++) skinBtns[j].classList.toggle('active', skinBtns[j] === this);
        });
      }
    }

    // ESC 菜单内：修改昵称 / 切换流派 / 切换涂装
    if (el.escClassPicker) {
      var eClsBtns = el.escClassPicker.querySelectorAll('.cls-btn');
      for (var eci = 0; eci < eClsBtns.length; eci++) {
        eClsBtns[eci].addEventListener('click', function () {
          S.escDraftClass = this.getAttribute('data-class') || 'balanced';
          syncEscPickers();
        });
      }
    }
    if (el.escSkinPicker) {
      var eSkinBtns = el.escSkinPicker.querySelectorAll('.skin-dot');
      for (var esi = 0; esi < eSkinBtns.length; esi++) {
        eSkinBtns[esi].addEventListener('click', function () {
          S.escDraftSkin = this.getAttribute('data-skin') || 'amber';
          syncEscPickers();
        });
      }
    }
    if (el.escForm) {
      el.escForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var nick = (el.escNickname ? el.escNickname.value : S.nickname).trim().slice(0, 20);
        if (!nick) {
          if (el.escMsg) { el.escMsg.textContent = '昵称不能为空'; el.escMsg.classList.add('err'); }
          return;
        }
        if (el.escMsg) { el.escMsg.textContent = '正在保存…'; el.escMsg.classList.remove('err'); }
        S.net.updateProfile(nick, S.escDraftClass, S.escDraftSkin);
      });
    }

    el.form.addEventListener('submit', function (e) {
      e.preventDefault();
      var nick = (el.nickname.value || '').trim().slice(0, 20);
      if (!nick) { el.errorMsg.textContent = '请输入昵称'; return; }
      global.TankAudio.unlock(); // 用户手势中激活音频上下文
      S.nickname = nick;
      el.joinBtn.disabled = true;
      el.errorMsg.textContent = '';
      var saved = C.Identity.load();
      if (saved && saved.playerId && saved.authToken && saved.nickname === nick) {
        // 沿用上次昵称：复用已有身份保留战绩，同时应用本次选择的坦克流派与涂装
        S.net.authenticate(saved.playerId, saved.authToken, { skin: S.skin, tankClass: S.tankClass });
      } else {
        C.Identity.clear(); // 新昵称 => 创建新身份
        S.net.register(nick, { skin: S.skin, tankClass: S.tankClass });
      }
    });

    global.addEventListener('keydown', function (e) {
      // ESC：切换道具图鉴（仅进入游戏后）
      if (e.code === 'Escape') {
        if (S.authed && S.joined) {
          e.preventDefault();
          toggleHelp();
        }
        return;
      }
      // 图鉴打开时屏蔽射击/移动，避免边看边误操作
      if (isHelpOpen()) return;
      S.keys[e.code] = true;
      if (!global.TankAudio.unlocked) global.TankAudio.unlock(); // 自动恢复身份时借按键手势解锁
      if (e.code === 'Space' || e.code === 'Enter') {
        if (S.isDead) {
          e.preventDefault();
          tryRespawn();
          return;
        }
        if (e.code === 'Space') {
          e.preventDefault();
          tryShoot();
        }
      }
      if (e.code === 'KeyE') {
        e.preventDefault();
        tryArtillery();
      }
      if (e.code === 'Digit1') S.net.emote('😎');
      if (e.code === 'Digit2') S.net.emote('😂');
      if (e.code === 'Digit3') S.net.emote('🔥');
      if (e.code === 'Digit4') S.net.emote('😱');
    });
    global.addEventListener('keyup', function (e) { S.keys[e.code] = false; });
    global.addEventListener('blur', function () { S.keys = {}; resetTouchState(); });

    global.addEventListener('mousemove', function (e) {
      if (performance.now() - S.lastTouchAt < 600) return;
      S.mouseX = e.clientX;
      S.mouseY = e.clientY;
      S.hasMouse = true;
    });
    document.getElementById('game').addEventListener('mousedown', function (e) {
      if (performance.now() - S.lastTouchAt < 600) return;
      if (!global.TankAudio.unlocked) global.TankAudio.unlock();
      if (e.button === 0) tryShoot();
      if (e.button === 2) tryArtillery(); // 右键高射炮
    });
    document.getElementById('game').addEventListener('contextmenu', function (e) {
      e.preventDefault(); // 禁用右键菜单，右键专用于高射炮
    });

    // 移动端右上角全屏切换按钮
    if (el.btnFullscreen) {
      var syncFsLabel = function () {
        el.btnFullscreen.textContent = (document.fullscreenElement || document.webkitFullscreenElement) ? '退出' : '全屏';
      };
      document.addEventListener('fullscreenchange', syncFsLabel);
      document.addEventListener('webkitfullscreenchange', syncFsLabel);
      el.btnFullscreen.addEventListener('click', function () {
        var docEl = document.documentElement;
        var isFs = !!(document.fullscreenElement || document.webkitFullscreenElement);
        if (isFs) {
          var exitFn = document.exitFullscreen || document.webkitExitFullscreen;
          if (exitFn) { try { exitFn.call(document); } catch (e) {} }
        } else {
          var reqFn = docEl && (docEl.requestFullscreen || docEl.webkitRequestFullscreen);
          if (reqFn) {
            try {
              var p = reqFn.call(docEl);
              if (p && typeof p.catch === 'function') {
                p.catch(function () { showBanner('当前浏览器不支持网页全屏', '', 2200); });
              }
            } catch (e) { showBanner('当前浏览器不支持网页全屏', '', 2200); }
          } else {
            showBanner('当前浏览器不支持网页全屏', '', 2200);
          }
        }
      });
    }

    bindTouchControls();

    // 手机端快捷表情按钮：使用 touchstart 支持边滑动摇杆边多点触控点击，同时保留 click 兼容鼠标
    if (el.btnEmoteToggle && el.emoteBar) {
      var lastEmoteTouch = 0;
      var onToggleEmote = function (e) {
        if (e.type === 'touchstart') {
          e.preventDefault();
          e.stopPropagation();
          lastEmoteTouch = performance.now();
          S.lastTouchAt = lastEmoteTouch;
        } else if (performance.now() - lastEmoteTouch < 500) {
          return;
        }
        el.emoteBar.classList.toggle('hidden');
      };
      el.btnEmoteToggle.addEventListener('touchstart', onToggleEmote, { passive: false });
      el.btnEmoteToggle.addEventListener('click', onToggleEmote);

      var emBtns = el.emoteBar.querySelectorAll('.em-btn');
      for (var ei = 0; ei < emBtns.length; ei++) {
        (function (btn) {
          var onPickEmote = function (e) {
            if (e.type === 'touchstart') {
              e.preventDefault();
              e.stopPropagation();
              lastEmoteTouch = performance.now();
              S.lastTouchAt = lastEmoteTouch;
            } else if (performance.now() - lastEmoteTouch < 500) {
              return;
            }
            var em = btn.getAttribute('data-em');
            if (em) S.net.emote(em);
            el.emoteBar.classList.add('hidden');
          };
          btn.addEventListener('touchstart', onPickEmote, { passive: false });
          btn.addEventListener('click', onPickEmote);
        })(emBtns[ei]);
      }
    }

    if (el.btnRespawn) el.btnRespawn.addEventListener('click', tryRespawn);
    if (el.btnDeadMenu) el.btnDeadMenu.addEventListener('click', function () { toggleHelp(); });
    if (el.btnLbToggle && el.hudRight) {
      el.btnLbToggle.addEventListener('click', function () {
        el.hudRight.classList.toggle('lb-collapsed');
      });
    }

    el.btnPerm.addEventListener('click', openPermanent);
    el.btnClosePerm.addEventListener('click', function () { el.permPanel.classList.add('hidden'); });
    if (el.tabKill) el.tabKill.addEventListener('click', function () { switchPermTab('kill'); });
    if (el.tabSurvival) el.tabSurvival.addEventListener('click', function () { switchPermTab('survival'); });
    if (el.btnHelp) el.btnHelp.addEventListener('click', toggleHelp);
    if (el.btnCloseHelp) el.btnCloseHelp.addEventListener('click', function () {
      el.helpPanel.classList.add('hidden');
    });
    // 点击图鉴面板外的遮罩区域也可关闭
    if (el.helpPanel) el.helpPanel.addEventListener('click', function (e) {
      if (e.target === el.helpPanel) el.helpPanel.classList.add('hidden');
    });
  }

  function isHelpOpen() {
    return !!(el.helpPanel && !el.helpPanel.classList.contains('hidden'));
  }

  function syncEscPickers() {
    if (el.escClassPicker) {
      var btns = el.escClassPicker.querySelectorAll('.cls-btn');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-class') === S.escDraftClass);
      }
    }
    if (el.escSkinPicker) {
      var dots = el.escSkinPicker.querySelectorAll('.skin-dot');
      for (var j = 0; j < dots.length; j++) {
        dots[j].classList.toggle('active', dots[j].getAttribute('data-skin') === S.escDraftSkin);
      }
    }
  }

  function handleProfileUpdated(data) {
    if (!data) return;
    if (!data.ok) {
      if (el.escMsg) {
        el.escMsg.classList.add('err');
        el.escMsg.textContent = data.reason === 'nickname_taken'
          ? ('昵称「' + (data.nickname || '') + '」已有玩家在线使用，请换一个')
          : '修改失败，请检查输入';
      }
      return;
    }
    S.nickname = data.nickname || S.nickname;
    S.tankClass = data.tankClass || S.tankClass;
    S.skin = data.skin || S.skin;
    S.escDraftClass = S.tankClass;
    S.escDraftSkin = S.skin;
    try {
      localStorage.setItem('tb_class', S.tankClass);
      localStorage.setItem('tb_skin', S.skin);
    } catch (e) {}
    var saved = C.Identity.load();
    if (saved && saved.playerId) {
      C.Identity.save(saved.playerId, saved.authToken || '', S.nickname);
    }
    syncEscPickers();
    if (el.escMsg) {
      el.escMsg.classList.remove('err');
      el.escMsg.textContent = '';
    }
    // 保存成功后直接关闭菜单返回游戏界面
    if (el.helpPanel) el.helpPanel.classList.add('hidden');
  }

  function toggleHelp() {
    if (!el.helpPanel) return;
    var opening = el.helpPanel.classList.contains('hidden');
    el.helpPanel.classList.toggle('hidden');
    // 打开时清空按键、同步当前角色设置并关闭总榜，避免残留移动输入与面板叠加
    if (opening) {
      S.keys = {};
      resetTouchState();
      S.escDraftClass = S.tankClass;
      S.escDraftSkin = S.skin;
      if (el.escNickname) el.escNickname.value = S.nickname || '';
      if (el.escMsg) { el.escMsg.textContent = ''; el.escMsg.classList.remove('err'); }
      syncEscPickers();
      if (el.permPanel) el.permPanel.classList.add('hidden');
    }
  }

  // ---------- 手机端多点触控（摇杆 + 按钮 + 画布划屏瞄准） ----------
  function bindTouchControls() {
    var joyTouchId = null;
    var aimTouchId = null;
    var fireTouchId = null;
    var joyCx = 0, joyCy = 0, joyMaxR = 38;

    function findTouch(list, id) {
      for (var i = 0; i < list.length; i++) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    }

    function updateAimFromScreen(sx, sy) {
      if (!S.renderer) return;
      var self = global.__tankDebug.self;
      if (self && selfDisp.has) self = { x: selfDisp.x, y: selfDisp.y };
      if (!self) return;
      var w = S.renderer.screenToWorld(sx, sy);
      var dx = w.x - self.x;
      var dy = w.y - self.y;
      if (dx * dx + dy * dy > 16) S.aimAngle = Math.atan2(dy, dx);
    }

    function haptic(ms) {
      try { if (S.isMobile && navigator.vibrate) navigator.vibrate(ms); } catch (e) {}
    }

    function updateJoy(clientX, clientY) {
      var dx = clientX - joyCx;
      var dy = clientY - joyCy;
      var dist = Math.hypot(dx, dy);
      var clamped = Math.min(dist, joyMaxR);
      var kx = dist > 0.01 ? (dx / dist) * clamped : 0;
      var ky = dist > 0.01 ? (dy / dist) * clamped : 0;
      if (el.joyKnob) el.joyKnob.style.transform = 'translate3d(' + kx.toFixed(1) + 'px,' + ky.toFixed(1) + 'px,0)';
      // 14% 柔和死区 + 360° 丝滑连续模拟摇杆（彻底告别生硬 8 方向卡顿）
      var dead = joyMaxR * 0.14;
      if (dist < dead) {
        S.touchMoveX = 0; S.touchMoveY = 0; S.touchSprint = false;
        if (el.joyZone) el.joyZone.classList.remove('sprinting');
        return;
      }
      var nx = dx / dist, ny = dy / dist;
      var mag = Math.min(1, (dist - dead) / Math.max(1, joyMaxR - dead));
      S.touchMoveX = nx * mag;
      S.touchMoveY = ny * mag;
      // 推到摇杆边界自动触发加速，拉回边界内自动取消
      var sprinting = dist >= joyMaxR * 0.88;
      if (sprinting && !S.touchSprint) haptic(10);
      S.touchSprint = sprinting;
      if (el.joyZone) el.joyZone.classList.toggle('sprinting', sprinting);
      // 仅当右手未划屏瞄准且发射/高射炮摇杆未拖动时，炮塔跟随左手移动方向
      if (aimTouchId === null && !S.touchAimDragging) {
        S.aimAngle = Math.atan2(ny, nx);
      }
    }

    if (el.joyZone) {
      el.joyZone.addEventListener('touchstart', function (e) {
        e.preventDefault();
        S.lastTouchAt = performance.now();
        if (!global.TankAudio.unlocked) global.TankAudio.unlock();
        if (isHelpOpen() || joyTouchId !== null) return;
        var t = e.changedTouches[0];
        if (!t) return;
        joyTouchId = t.identifier;
        var rect = el.joyZone.getBoundingClientRect();
        // 浮动摇杆原点：以拇指落点微调为中心，避免手指一碰坦克就突然乱窜
        var rCx = rect.left + rect.width / 2;
        var rCy = rect.top + rect.height / 2;
        joyCx = Math.max(rCx - 18, Math.min(rCx + 18, t.clientX));
        joyCy = Math.max(rCy - 18, Math.min(rCy + 18, t.clientY));
        joyMaxR = Math.max(30, rect.width * 0.30);
        el.joyZone.classList.add('active');
        updateJoy(t.clientX, t.clientY);
      }, { passive: false });

      el.joyZone.addEventListener('touchmove', function (e) {
        if (joyTouchId === null) return;
        var t = findTouch(e.changedTouches, joyTouchId);
        if (!t) return;
        e.preventDefault();
        S.lastTouchAt = performance.now();
        updateJoy(t.clientX, t.clientY);
      }, { passive: false });

      var endJoy = function (e) {
        if (joyTouchId === null) return;
        if (!findTouch(e.changedTouches, joyTouchId)) return;
        e.preventDefault();
        joyTouchId = null;
        S.touchMoveX = 0; S.touchMoveY = 0; S.touchSprint = false;
        el.joyZone.classList.remove('active');
        el.joyZone.classList.remove('sprinting');
        if (el.joyKnob) el.joyKnob.style.transform = 'translate3d(0,0,0)';
      };
      el.joyZone.addEventListener('touchend', endJoy, { passive: false });
      el.joyZone.addEventListener('touchcancel', endJoy, { passive: false });
    }

    // 通用右手瞄准发射虚拟摇杆：按下即发射，拖动实时控制炮塔方向，按住持续连发
    function bindAimActionStick(btnEl, knobEl, setHold, fireOnce) {
      if (!btnEl) return;
      var touchId = null;
      var cx = 0, cy = 0;
      var MAX_R = 26;
      var DEAD_R = 8;
      var isDraggingThis = false;

      function applyDrag(t) {
        var dx = t.clientX - cx;
        var dy = t.clientY - cy;
        var dist = Math.hypot(dx, dy);
        var cl = dist > MAX_R ? MAX_R : dist;
        var nx = dist > 0 ? dx / dist : 0;
        var ny = dist > 0 ? dy / dist : 0;
        if (knobEl) {
          knobEl.style.transform = 'translate3d(' + (nx * cl).toFixed(1) + 'px,' + (ny * cl).toFixed(1) + 'px,0)';
        }
        if (dist >= DEAD_R) {
          isDraggingThis = true;
          S.touchAimDragging = true;
          S.aimAngle = Math.atan2(dy, dx);
        }
      }

      btnEl.addEventListener('touchstart', function (e) {
        e.preventDefault();
        S.lastTouchAt = performance.now();
        if (!global.TankAudio.unlocked) global.TankAudio.unlock();
        if (isHelpOpen()) return;
        if (touchId !== null) return;
        var t = e.changedTouches[0];
        if (!t) return;
        touchId = t.identifier;
        isDraggingThis = false;
        // 以手指实际按下点为中心，直接按住不滑动时 dist=0，不会误触发手动瞄准
        cx = t.clientX;
        cy = t.clientY;
        setHold(true);
        btnEl.classList.add('active');
        if (knobEl) knobEl.style.transform = 'translate3d(0,0,0)';
        fireOnce();
      }, { passive: false });

      btnEl.addEventListener('touchmove', function (e) {
        if (touchId === null) return;
        var t = findTouch(e.changedTouches, touchId);
        if (!t) return;
        e.preventDefault();
        S.lastTouchAt = performance.now();
        applyDrag(t);
      }, { passive: false });

      var endStick = function (e) {
        if (touchId === null) return;
        if (!findTouch(e.changedTouches, touchId)) return;
        e.preventDefault();
        touchId = null;
        if (isDraggingThis) {
          isDraggingThis = false;
          S.touchAimDragging = false;
        }
        setHold(false);
        btnEl.classList.remove('active');
        if (knobEl) knobEl.style.transform = 'translate3d(0,0,0)';
      };
      btnEl.addEventListener('touchend', endStick, { passive: false });
      btnEl.addEventListener('touchcancel', endStick, { passive: false });
    }

    // 开火与高射炮均升级为瞄准发射双摇杆（长按持续发射 + 拖动实时转向炮塔）
    bindAimActionStick(el.btnFire, el.fireKnob, function (v) { S.touchFire = v; }, tryShoot);
    bindAimActionStick(el.btnArtillery, el.artKnob, function (v) { S.touchArtillery = v; }, tryArtillery);

    // 画布空白区域划屏瞄准（与左手摇杆、右手按钮互不冲突）
    var canvasEl = document.getElementById('game');
    if (canvasEl) {
      canvasEl.addEventListener('touchstart', function (e) {
        if (!S.joined || isHelpOpen()) return;
        e.preventDefault();
        S.lastTouchAt = performance.now();
        if (!global.TankAudio.unlocked) global.TankAudio.unlock();
        if (aimTouchId !== null) return;
        var t = e.changedTouches[0];
        if (!t) return;
        aimTouchId = t.identifier;
        updateAimFromScreen(t.clientX, t.clientY);
      }, { passive: false });

      canvasEl.addEventListener('touchmove', function (e) {
        if (aimTouchId === null) return;
        var t = findTouch(e.changedTouches, aimTouchId);
        if (!t) return;
        e.preventDefault();
        S.lastTouchAt = performance.now();
        updateAimFromScreen(t.clientX, t.clientY);
      }, { passive: false });

      var endAim = function (e) {
        if (aimTouchId === null) return;
        if (!findTouch(e.changedTouches, aimTouchId)) return;
        aimTouchId = null;
      };
      canvasEl.addEventListener('touchend', endAim, { passive: false });
      canvasEl.addEventListener('touchcancel', endAim, { passive: false });
    }
  }

  function myShootInterval() {
    var base = S.config.gameConfig.tank.shootIntervalMs;
    var mult = S.tankClass === 'assault' ? 0.72 : (S.tankClass === 'heavy' ? 1.15 : 1);
    return base * mult;
  }

  function tryShoot() {
    if (!S.authed || !S.joined) return;
    var me = global.__tankDebug.self;
    if (!me || !me.alive) return;
    var now = Date.now();
    var interval = myShootInterval();
    if (now - S.lastShootAt < interval) return; // 与服务端 CD 对齐，不提前空发
    // 场上己方存活子弹已达上限时不再无意义请求
    if (S.currSnap && S.currSnap.bullets && S.config) {
      var aliveMine = 0;
      for (var i = 0; i < S.currSnap.bullets.length; i++) {
        if (S.currSnap.bullets[i].ownerId === S.myId) aliveMine++;
      }
      var maxB = S.config.gameConfig.tank.maxAliveBulletsPerPlayer || 5;
      if (aliveMine >= maxB && !me.spreading && !me.bursting) return;
    }
    S.lastShootAt = now;
    S.net.shoot();
  }

  function tryArtillery() {
    if (!S.authed || !S.joined || !S.config) return;
    var me = global.__tankDebug.self;
    if (!me || !me.alive) return;
    var now = Date.now();
    var blitz = S.weather && S.weather.type === 'artillery_blitz' && performance.now() < S.weather.endAt;
    var rapid = me && me.rapid && me.rapidUntil > now;
    var cd = blitz ? 800
      : (rapid ? (S.config.gameConfig.pickup.rapidCooldownMs || 1000) : S.config.gameConfig.artillery.cooldownMs);
    if (now - S.lastArtilleryAt < cd) return; // 精确校验冷却，避免冷却未完空播音效
    S.lastArtilleryAt = now;
    if (global.TankAudio.artillery) global.TankAudio.artillery();
    S.net.fireArtillery();
  }

  var lastSentInput = { mx: 0, my: 0, aim: 0, sprint: false, init: false };
  function sendInput(paused, nowInput) {
    if (!S.authed || !S.joined || !S.renderer) return false;
    var mx = 0, my = 0;
    if (!paused) {
      if (S.keys['KeyW'] || S.keys['ArrowUp']) my -= 1;
      if (S.keys['KeyS'] || S.keys['ArrowDown']) my += 1;
      if (S.keys['KeyA'] || S.keys['ArrowLeft']) mx -= 1;
      if (S.keys['KeyD'] || S.keys['ArrowRight']) mx += 1;
      if (mx === 0 && my === 0) {
        mx = S.touchMoveX;
        my = S.touchMoveY;
      }
    }
    var sprint = !paused && !!(S.keys['ShiftLeft'] || S.keys['ShiftRight'] || S.touchSprint);

    // 鼠标屏幕坐标 -> 世界坐标 -> 相对自己坦克的角度（仅在收到过真实鼠标移动时更新，避免覆盖触屏瞄准）
    var self = global.__tankDebug.self;
    // V22：瞄准角以"屏幕上看到的自己"为原点（外推平滑后的位置），与渲染一致
    if (self && selfDisp.has) self = { x: selfDisp.x, y: selfDisp.y };
    if (self && S.renderer && S.hasMouse && (nowInput - S.lastTouchAt >= 600)) {
      var world = S.renderer.screenToWorld(S.mouseX, S.mouseY);
      var dx = world.x - self.x;
      var dy = world.y - self.y;
      if (dx * dx + dy * dy > 4) S.aimAngle = Math.atan2(dy, dx);
    }

    // 差分智能节流：方向/冲刺突变立即上报（>=16ms），常规操作 20Hz（50ms），完全静止时降频至 4Hz（250ms）心跳
    var dirChanged = !lastSentInput.init
      || Math.abs(mx - lastSentInput.mx) > 0.05
      || Math.abs(my - lastSentInput.my) > 0.05
      || sprint !== lastSentInput.sprint;
    var aimChanged = Math.abs(S.aimAngle - lastSentInput.aim) > 0.015;
    var elapsed = nowInput - lastInputSendAt;
    if (dirChanged) {
      if (elapsed < 16) return false;
    } else if (aimChanged || mx !== 0 || my !== 0) {
      if (elapsed < INPUT_INTERVAL_MS) return false;
    } else {
      if (elapsed < 250) return false;
    }

    lastSentInput.mx = mx;
    lastSentInput.my = my;
    lastSentInput.aim = S.aimAngle;
    lastSentInput.sprint = sprint;
    lastSentInput.init = true;
    lastInputSendAt = nowInput;
    S.sequence += 1;
    S.net.input(S.sequence, mx, my, S.aimAngle, sprint);
    return true;
  }

  // ---------- 主循环 ----------
  // V20：同步频率 20Hz（50ms），搭配差分智能节流，静止时 4Hz 省流量，变向瞬间 0 等待。
  var INPUT_INTERVAL_MS = 50;
  var lastInputSendAt = 0;
  // 掉帧自适应：平滑测量帧间隔，持续掉帧时进入"省电"档（减少装饰性绘制），恢复后自动升回。
  // 只在真实掉帧时触发，正常设备恒为 1 档，完全无感。
  var fpsMonitor = { last: 0, ema: 16.7, level: 1, badFrames: 0, goodFrames: 0 };
  function updateQuality(now) {
    if (fpsMonitor.last) {
      var dt = now - fpsMonitor.last;
      if (dt > 0 && dt < 500) { // 忽略切后台等超大间隔
        fpsMonitor.ema = fpsMonitor.ema * 0.92 + dt * 0.08;
        if (fpsMonitor.ema > 26) { fpsMonitor.badFrames++; fpsMonitor.goodFrames = 0; }
        else if (fpsMonitor.ema < 19) { fpsMonitor.goodFrames++; fpsMonitor.badFrames = 0; }
        if (fpsMonitor.badFrames > 45 && fpsMonitor.level > 0) { // 持续约 1s 掉帧 -> 降级
          fpsMonitor.level = 0; fpsMonitor.badFrames = 0;
        } else if (fpsMonitor.goodFrames > 180 && fpsMonitor.level < 1) { // 持续约 3s 流畅 -> 升级
          fpsMonitor.level = 1; fpsMonitor.goodFrames = 0;
        }
      }
    }
    fpsMonitor.last = now;
  }
  function loop() {
    var nowLoop = performance.now();
    updateQuality(nowLoop);
    // 输入差分智能上报（图鉴打开时上报零输入，让坦克停下）
    if (S.authed) {
      if (S.touchFire && !isHelpOpen()) tryShoot();
      if (S.touchArtillery && !isHelpOpen()) tryArtillery();
      sendInput(isHelpOpen(), nowLoop);
    }

    if (S.renderer && S.currSnap) {
      var self = global.__tankDebug.self;
      var nowFrame = performance.now();
      var frameDt = lastFrameAt ? Math.min(100, nowFrame - lastFrameAt) : 16.7;
      lastFrameAt = nowFrame;
      var view = sampleView(nowFrame, frameDt);
      view.myId = S.myId; // 让主渲染正确高亮"自己"
      view.pickups = (S.currSnap && S.currSnap.pickups) || []; // V6 道具位置（服务端权威）
      // 相机/小地图跟随渲染用的"自己"，与坦克主渲染使用同一个位置。
      var selfView = null;
      for (var si = 0; si < view.players.length; si++) {
        if (view.players[si].playerId === S.myId) { selfView = view.players[si]; break; }
      }
      S.renderer.updateCamera(selfView || self, S.currSnap, 0, frameDt);
      // 清理过期特效并挂到渲染状态（高射炮弹道 + 落点爆炸）
      // 性能：一帧内撞墙火花事件可能成百上千，封顶只保留最近 MAX 个，避免特效数组无限膨胀。
      var nowPerf = performance.now();
      S.fx = S.fx.filter(function (f) { return nowPerf - f.born < f.duration; });
      // 掉帧降级时进一步压缩特效数量（120 -> 40）
      var MAX_FX = fpsMonitor.level === 0 ? 40 : 120;
      if (S.fx.length > MAX_FX) S.fx.splice(0, S.fx.length - MAX_FX);
      view.fx = S.fx;
      view.nowPerf = nowPerf;
      view.lowQuality = fpsMonitor.level === 0; // 渲染层据此跳过网格等非关键绘制
      view.bountyMap = S.bountyMap;
      view.nemesisId = S.nemesisId;
      view.airdrop = S.airdrop;
      view.boostPads = S.boostPads;
      view.bushes = S.bushes;
      view.crates = S.crates;
      view.portals = S.portals;
      view.frenzyZone = S.frenzyZone;
      view.mines = S.mines;
      view.barrels = S.barrels;
      view.iceZones = S.iceZones;
      view.mudZones = S.mudZones;
      view.laserGates = S.laserGates;
      view.brokenWalls = S.brokenWalls;
      view.statusMap = S.statusMap;
      view.profiles = S.profiles;
      view.emotes = S.emotes;
      view.invulnMap = S.invulnMap;
      S.renderer.render(view);
      if (S.minimap) S.minimap.render(selfView || self, view.pickups, view.players, S.myId, S.bountyMap, S.airdrop, S.bushes, S.nemesisId, S.portals, S.frenzyZone, S.brokenWalls);
      updateHud(self);
      // 引擎音随本车速度变化；死亡时静音
      if (self) {
        var speed = Math.hypot(self.velX || 0, self.velY || 0);
        var maxSpeed = S.config.gameConfig.tank.speed * S.config.gameConfig.tank.sprintMultiplier;
        global.TankAudio.updateEngine(self.alive ? speed / maxSpeed : 0, !!self.sprint);
      }
    }
    if (S.isDead && el.btnRespawn) {
      var leftMs = S.deadUntil - Date.now();
      if (leftMs > 0) {
        var sec = Math.ceil(leftMs / 1000);
        el.btnRespawn.disabled = true;
        _setText(el.btnRespawn, sec + ' 秒后可重新部署');
      } else {
        el.btnRespawn.disabled = false;
        _setText(el.btnRespawn, '立即重返战场');
      }
    }
    requestAnimationFrame(loop);
  }

  var lastFrameAt = 0;

  // 按当前渲染时刻从缓冲区取样：其他玩家/子弹延迟插值，自己外推 + 误差平滑
  var selfDisp = { x: 0, y: 0, has: false, snapT: -1, errX: 0, errY: 0 };
  function sampleView(now, frameDt) {
    var buf = SYNC.snaps;
    var n = buf.length;
    if (n === 0) return interpolate(null, S.currSnap, 1, 0, 0);

    // 自适应延迟：覆盖最大快照间隔 + 2 倍抖动，平滑变化避免时间轴跳动
    var want = Math.max(50, Math.min(250, SYNC.gapMax + SYNC.jitter * 2 + 10));
    SYNC.delay += (want - SYNC.delay) * Math.min(1, frameDt / 1000);
    var rt = now + SYNC.offset - SYNC.delay;

    var a, b;
    if (rt <= buf[0].t) { a = b = buf[0]; }
    else if (rt >= buf[n - 1].t) { a = b = buf[n - 1]; }
    else {
      for (var i = n - 2; i >= 0; i--) {
        if (buf[i].t <= rt) { a = buf[i]; b = buf[i + 1]; break; }
      }
    }
    // 丢弃渲染时刻之前的旧帧（保留 a）
    var keepFrom = buf.indexOf(a);
    if (keepFrom > 2) buf.splice(0, keepFrom - 1);

    var alpha, extraMs = 0;
    if (a === b) {
      alpha = 1;
      // 渲染时刻超过最新快照（丢包/大抖动）：短时按速度外推，封顶 120ms
      if (rt > b.t) extraMs = Math.min(120, rt - b.t);
    } else {
      alpha = (rt - a.t) / (b.t - a.t);
    }
    var view = interpolate(a === b ? null : a.data, b.data, alpha, extraMs, b.t - rt);

    // 自己：最新快照 + 速度外推（低延迟），新快照到达时的修正量指数衰减，不跳变
    var newest = buf[buf.length - 1];
    var me = null, k;
    for (k = 0; k < newest.data.players.length; k++) {
      if (newest.data.players[k].playerId === S.myId) { me = newest.data.players[k]; break; }
    }
    if (me) {
      var ex = Math.min(150, now - newest.at) / 1000;
      var tx = me.x + (me.alive ? (me.velX || 0) * ex : 0);
      var ty = me.y + (me.alive ? (me.velY || 0) * ex : 0);
      if (selfDisp.snapT !== newest.t) {
        if (selfDisp.has && me.alive) {
          selfDisp.errX = selfDisp.x - tx;
          selfDisp.errY = selfDisp.y - ty;
          if (selfDisp.errX * selfDisp.errX + selfDisp.errY * selfDisp.errY > 150 * 150) {
            selfDisp.errX = selfDisp.errY = 0; // 复活/瞬移：直接对齐
          }
        } else { selfDisp.errX = selfDisp.errY = 0; }
        selfDisp.snapT = newest.t;
      }
      var decay = Math.exp(-frameDt / 70);
      selfDisp.errX *= decay; selfDisp.errY *= decay;
      selfDisp.x = tx + selfDisp.errX;
      selfDisp.y = ty + selfDisp.errY;
      selfDisp.has = true;
      var players = view.players;
      for (k = 0; k < players.length; k++) {
        if (players[k].playerId === S.myId) {
          var slot = selfSlot;
          copyFields(slot, me);
          slot.x = selfDisp.x; slot.y = selfDisp.y;
          if (me.alive) slot.aimAngle = S.aimAngle; // 炮管用本地瞬时瞄准，零延迟
          players[k] = slot;
          break;
        }
      }
    } else { selfDisp.has = false; }
    return view;
  }

  function lerpAngle(a, b, t) {
    var d = b - a;
    while (d > Math.PI) d -= Math.PI * 2;
    while (d < -Math.PI) d += Math.PI * 2;
    return a + d * t;
  }

  // 按 id 键值插值玩家/子弹位置
  // 性能：复用的插值结果与对象池。原实现每帧对每个玩家/子弹 Object.assign 出新对象、
  // 新建两个查找 Map 和临时数组，60fps 下每秒产生上万短命对象触发频繁 GC，表现为周期性卡顿。
  // 这里改为原地复用：输出数组、插值槽对象、查找表都长期持有，逐帧覆盖字段，不再分配。
  var interpView = { players: [], bullets: [] };
  var lerpPlayers = interpView.players;
  var lerpBullets = interpView.bullets;
  var playerSlots = [];
  var bulletSlots = [];
  var lookup = Object.create(null);
  var hasOwn = Object.prototype.hasOwnProperty;
  var selfSlot = {};

  function clearLookup() {
    for (var k in lookup) { if (hasOwn.call(lookup, k)) delete lookup[k]; }
  }

  function copyFields(dst, src) {
    for (var k in src) { if (hasOwn.call(src, k)) dst[k] = src[k]; }
    return dst;
  }

  function interpolate(prev, curr, alpha, extraMs, behindMs) {
    if (!curr) { lerpPlayers.length = 0; lerpBullets.length = 0; return interpView; }
    var cp = curr.players || [];
    var cb = curr.bullets || [];
    var i, n;

    extraMs = extraMs || 0;
    behindMs = Math.max(0, behindMs || 0);

    // 无需插值也无需外推：直接复用引用填入输出数组，零分配
    if (!prev && extraMs <= 0) {
      lerpPlayers.length = cp.length;
      for (i = 0; i < cp.length; i++) lerpPlayers[i] = cp[i];
      lerpBullets.length = cb.length;
      for (i = 0; i < cb.length; i++) lerpBullets[i] = cb[i];
      return interpView;
    }

    // 复用查找表 + 对象槽，逐帧覆盖字段
    var ex = extraMs / 1000;
    if (prev) {
      clearLookup();
      var pp = prev.players || [];
      for (i = 0; i < pp.length; i++) lookup[pp[i].playerId] = pp[i];
    }
    lerpPlayers.length = cp.length;
    for (i = 0; i < cp.length; i++) {
      var cur = cp[i];
      var slot = playerSlots[i] || (playerSlots[i] = {});
      copyFields(slot, cur);
      var old = prev ? lookup[cur.playerId] : null;
      if (old) {
        var jdx = cur.x - old.x, jdy = cur.y - old.y;
        // 复活/死亡切换或大位移（瞬移）不插值，避免坦克横穿地图
        if (old.alive === cur.alive && jdx * jdx + jdy * jdy < 200 * 200) {
          slot.x = old.x + jdx * alpha;
          slot.y = old.y + jdy * alpha;
          slot.aimAngle = lerpAngle(old.aimAngle || 0, cur.aimAngle || 0, alpha);
        }
      } else if (ex > 0 && cur.alive) {
        slot.x = cur.x + (cur.velX || 0) * ex;
        slot.y = cur.y + (cur.velY || 0) * ex;
      }
      lerpPlayers[i] = slot;
    }

    if (prev) {
      clearLookup();
      var pb = prev.bullets || [];
      for (i = 0; i < pb.length; i++) lookup[pb[i].bulletId] = pb[i];
    }
    var back = Math.min(behindMs, 120) / 1000;
    lerpBullets.length = cb.length;
    for (i = 0; i < cb.length; i++) {
      var curB = cb[i];
      var slotB = bulletSlots[i] || (bulletSlots[i] = {});
      copyFields(slotB, curB);
      var oldB = prev ? lookup[curB.bulletId] : null;
      if (oldB) {
        slotB.x = oldB.x + (curB.x - oldB.x) * alpha;
        slotB.y = oldB.y + (curB.y - oldB.y) * alpha;
      } else if (prev) {
        // 新生子弹：沿速度反推到渲染时刻，避免凭空\"冒\"在前方
        slotB.x = curB.x - (curB.velocityX || 0) * back;
        slotB.y = curB.y - (curB.velocityY || 0) * back;
      } else if (ex > 0) {
        slotB.x = curB.x + (curB.velocityX || 0) * ex;
        slotB.y = curB.y + (curB.velocityY || 0) * ex;
      }
      lerpBullets[i] = slotB;
    }
    return interpView;
  }

  // ---------- HUD / 排行榜 ----------
  // 性能：HUD 原本每帧无条件写 ~16 处 textContent + 7 处 classList + 2 处 style.width，
  // 实测 3 玩家时 838 次写入/秒，每次都让浏览器标记样式失效并触发强制同步布局
  // （LayoutCount 每帧 +1）。低端设备 / 同机多标签时这是持续的主线程负担。
  // 统一改为"写前比较"：值与 DOM 当前状态相同就跳过，视觉完全一致，但绝大多数帧零写入。
  function _setText(node, val) {
    if (!node) return;
    val = String(val);
    if (node.textContent === val) return;
    node.textContent = val;
  }
  function _setHidden(node, hidden) {
    if (!node) return;
    if (node.classList.contains('hidden') === hidden) return;
    node.classList.toggle('hidden', hidden);
  }
  function _setWidth(node, pct) {
    if (!node) return;
    var v = pct.toFixed(1) + '%';
    if (node.style.width === v) return;
    node.style.width = v;
  }

  function updateHud(self) {
    if (!self) return;
    var hp = Math.max(0, self.health);
    var maxHp = self.maxHealth || S.config.gameConfig.tank.maxHealth;
    var onlineCount = (S.currSnap && S.currSnap.players.length) || 0;
    var aliveMs = self.alive ? (self.survivalMs || 0) : 0;
    var aliveSec = Math.floor(aliveMs / 1000);
    _setText(el.stHp, hp);
    _setText(el.stKill, self.kills);
    _setText(el.stDeath, self.deaths);
    _setText(el.stSurvive, aliveSec + 's');
    _setText(el.stOnline, onlineCount);
    // 右下角：生命值具体数值（含生命强化上限）
    _setText(el.hpValue, hp + ' / ' + maxHp);
    // 冷却进度：客户端节流时间戳与服务端权威时间戳取较晚者，避免显示比实际更快就绪
    var now = Date.now();
    var shootInterval = myShootInterval();
    // V11 高射炮急速：客户端冷却条按 1s 显示，与服务端权威判定一致
    var blitzHud = S.weather && S.weather.type === 'artillery_blitz' && performance.now() < S.weather.endAt;
    var artCd = blitzHud ? 800
      : (self.rapid && self.rapidUntil > now
        ? (S.config.gameConfig.pickup.rapidCooldownMs || 1000)
        : S.config.gameConfig.artillery.cooldownMs);
    var shootRemaining = Math.max(0, shootInterval - (now - S.lastShootAt));
    var artRemaining = Math.max(0, artCd - (now - S.lastArtilleryAt));
    setCooldown(el.bulletCdFill, el.bulletCdText, shootRemaining, shootInterval);
    setCooldown(el.artCdFill, el.artCdText, artRemaining, artCd);
    // 同步手机端开火与高射炮摇杆按钮倒计时
    if (el.btnFire) {
      var fireCooling = shootRemaining > 0;
      if (el.btnFire.classList.contains('cooling') !== fireCooling) {
        el.btnFire.classList.toggle('cooling', fireCooling);
      }
      _setText(el.btnFireCd, fireCooling ? (shootRemaining / 1000).toFixed(1) + 's' : '');
    }
    if (el.btnArtillery) {
      var cooling = artRemaining > 0;
      if (el.btnArtillery.classList.contains('cooling') !== cooling) {
        el.btnArtillery.classList.toggle('cooling', cooling);
      }
      _setText(el.btnArtCd, cooling ? (artRemaining / 1000).toFixed(1) + 's' : '');
    }
    // 精简增益效果文字（移动端直接以小字标签展示在小地图下方）
    var bonus = self.bonusBounces || 0;
    _setHidden(el.bounceBuff, !(bonus > 0));
    if (bonus > 0) _setText(el.bounceBuff, '反弹 ×' + (self.maxBounces || bonus));
    var phaseRemain = Math.max(0, (self.phaseUntil || 0) - now);
    var phasedOn = !!(self.phased && phaseRemain > 0);
    _setHidden(el.phaseBuff, !phasedOn);
    if (phasedOn) _setText(el.phaseBuff, '穿墙 ' + Math.ceil(phaseRemain / 1000) + 's');
    var shield = self.shield || 0;
    _setHidden(el.shieldBuff, !(shield > 0));
    if (shield > 0) _setText(el.shieldBuff, '护盾 ×' + shield);
    var spreadRemain = Math.max(0, (self.spreadUntil || 0) - now);
    var spreadOn = !!(self.spreading && spreadRemain > 0);
    _setHidden(el.spreadBuff, !spreadOn);
    if (spreadOn) _setText(el.spreadBuff, '散射 ' + Math.ceil(spreadRemain / 1000) + 's');
    var rapidRemain = Math.max(0, (self.rapidUntil || 0) - now);
    var rapidOn = !!(self.rapid && rapidRemain > 0);
    _setHidden(el.rapidBuff, !rapidOn);
    if (rapidOn) _setText(el.rapidBuff, '急速 ' + Math.ceil(rapidRemain / 1000) + 's');
    var bonusHp = Math.max(0, maxHp - S.config.gameConfig.tank.maxHealth);
    _setHidden(el.healthBuff, !(bonusHp > 0));
    if (bonusHp > 0) _setText(el.healthBuff, '血上限 +' + bonusHp);
    var burstRemain = Math.max(0, (self.burstUntil || 0) - now);
    var burstOn = !!(self.bursting && burstRemain > 0);
    _setHidden(el.burstBuff, !burstOn);
    if (burstOn) _setText(el.burstBuff, '连射 ' + Math.ceil(burstRemain / 1000) + 's');
    if (!self.alive || !self.giant) S.giantUntilLocal = 0;
    var giantRemain = Math.max(0, S.giantUntilLocal - now);
    var giantOn = !!(self.giant && self.alive);
    _setHidden(el.giantBuff, !giantOn);
    if (giantOn) {
      _setText(el.giantBuff, giantRemain > 0 ? ('巨弹 ' + Math.ceil(giantRemain / 1000) + 's') : '巨弹');
    }
    if (!self.alive) S.artSpreadUntilLocal = 0;
    var artSpreadRemain = Math.max(0, S.artSpreadUntilLocal - now);
    var artSpreadOn = !!(self.alive && artSpreadRemain > 0);
    _setHidden(el.artSpreadBuff, !artSpreadOn);
    if (artSpreadOn) {
      _setText(el.artSpreadBuff, '炮散 ' + Math.ceil(artSpreadRemain / 1000) + 's');
    }
  }

  function setCooldown(fill, text, remainingMs, totalMs) {
    var progress = totalMs > 0 ? Math.max(0, Math.min(1, 1 - remainingMs / totalMs)) : 1;
    _setWidth(fill, progress * 100);
    _setText(text, remainingMs > 0 ? (remainingMs / 1000).toFixed(1) + 's' : '就绪');
  }

  function rankTagHtml(streak) {
    if (streak >= 10) return '<span class="rk rk-god">战神</span>';
    if (streak >= 7) return '<span class="rk rk-cmd">统帅</span>';
    if (streak >= 5) return '<span class="rk rk-ace">王牌</span>';
    if (streak >= 3) return '<span class="rk rk-hunter">猎手</span>';
    if (streak >= 2) return '<span class="rk rk-elite">精英</span>';
    if (streak >= 1) return '<span class="rk rk-rookie">新锐</span>';
    return '';
  }

  function renderLiveLeaderboard() {
    var limit = S.isMobile ? 5 : 10;
    var html = S.leaderboard.slice(0, limit).map(function (p, i) {
      var me = p.playerId === S.myId;
      var st = p.streak || S.bountyMap[p.playerId] || 0;
      return '<li class="' + (me ? 'me ' : '') + (p.alive ? '' : 'dead') + '">' +
        '<span class="lb-rank">' + (i + 1) + '</span>' +
        '<span class="lb-name">' + rankTagHtml(st) + escapeHtml(p.nickname) + (me ? ' (你)' : '') + '</span>' +
        '<span class="lb-kill">' + (p.kills || 0) + '</span></li>';
    }).join('');
    el.lbLive.innerHTML = html || '<li class="lb-empty">暂无玩家</li>';
  }

  function openPermanent() {
    if (el.helpPanel) el.helpPanel.classList.add('hidden');
    el.permPanel.classList.remove('hidden');
    el.lbPerm.innerHTML = '<li class="lb-empty">加载中…</li>';
    fetch('./api/leaderboard?limit=20&playerId=' + encodeURIComponent(S.myId || ''))
      .then(function (r) { return r.json(); })
      .then(function (res) {
        S.permLeaderboard = res.players || [];
        S.survivalLeaderboard = res.survival || [];
        S.selfSurvivalRank = res.selfSurvivalRank || null;
        S.permSelfKill = res.selfRank || null;
        renderPermLeaderboard();
      })
      .catch(function () { el.lbPerm.innerHTML = '<li class="lb-empty">加载失败</li>'; });
  }

  /** 切换历史总榜页签（击杀榜 / 存活榜），两榜相互独立。 */
  function switchPermTab(tab) {
    S.permTab = tab;
    if (el.tabKill) el.tabKill.classList.toggle('active', tab === 'kill');
    if (el.tabSurvival) el.tabSurvival.classList.toggle('active', tab === 'survival');
    renderPermLeaderboard();
  }

  /** 渲染当前页签对应的榜单（各前 20）。 */
  function renderPermLeaderboard() {
    var survival = S.permTab === 'survival';
    if (el.lbMetricHead) el.lbMetricHead.textContent = survival ? '最长存活' : '击杀 / 阵亡';
    if (survival) {
      el.lbPerm.innerHTML = S.survivalLeaderboard.slice(0, 20).map(function (p) {
        var me = p.playerId === S.myId;
        return '<li class="' + (me ? 'me' : '') + '">' +
          '<span class="lb-rank">' + p.rank + '</span>' +
          '<span class="lb-name">' + escapeHtml(p.nickname) + (me ? ' (你)' : '') + '</span>' +
          '<span class="lb-kill">' + formatSurvival(p.survivalMs) + '</span></li>';
      }).join('') || '<li class="lb-empty">暂无历史数据</li>';
      if (S.selfSurvivalRank) {
        el.selfRank.textContent = '你的存活榜排名：第 ' + S.selfSurvivalRank.rank + ' 名 · ' +
          formatSurvival(S.selfSurvivalRank.survivalMs || 0);
      } else {
        el.selfRank.textContent = '';
      }
    } else {
      el.lbPerm.innerHTML = S.permLeaderboard.slice(0, 20).map(function (p) {
        var me = p.playerId === S.myId;
        return '<li class="' + (me ? 'me' : '') + '">' +
          '<span class="lb-rank">' + p.rank + '</span>' +
          '<span class="lb-name">' + escapeHtml(p.nickname) + (me ? ' (你)' : '') + '</span>' +
          '<span class="lb-kill">' + p.totalKills + ' 杀 / ' + p.totalDeaths + ' 死</span></li>';
      }).join('') || '<li class="lb-empty">暂无历史数据</li>';
      if (S.permSelfKill) {
        el.selfRank.textContent = '你的击杀榜排名：第 ' + S.permSelfKill.rank + ' 名 · ' +
          S.permSelfKill.totalKills + ' 杀 / ' + S.permSelfKill.totalDeaths + ' 死';
      } else {
        el.selfRank.textContent = '';
      }
    }
  }

  /** 存活时间格式化：ms -> mm:ss（超过 1 小时显示 h:mm:ss）。 */
  function formatSurvival(ms) {
    var s = Math.max(0, Math.floor((ms || 0) / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    return h > 0 ? h + ':' + pad(m) + ':' + pad(sec) : pad(m) + ':' + pad(sec);
  }

  function showBanner(text, cls, durationMs) {
    if (!el.eventBanner) return;
    el.eventBanner.textContent = text;
    el.eventBanner.className = 'event-banner' + (cls ? ' ' + cls : '');
    if (S.bannerTimer) clearTimeout(S.bannerTimer);
    S.bannerTimer = setTimeout(function () {
      if (el.eventBanner) el.eventBanner.classList.add('hidden');
    }, durationMs || 3200);
  }

  function pushKillFeed(data) {
    if (!el.killFeed) return;
    var k = escapeHtml(data.killerName || '未知');
    var v = escapeHtml(data.victimName || '未知');
    var html;
    if (data.hazard || data.weapon === 'laser_gate') {
      html = '<span class="kf-v">' + v + '</span> 触碰激光门被摧毁';
    } else if (data.suicide) {
      var selfCause = data.weapon === 'barrel' ? ' 被油桶爆炸波及摧毁'
        : (data.weapon === 'mine' ? ' 被地雷爆炸波及摧毁'
          : (data.weapon === 'artillery' ? ' 被自己的高射炮误伤' : ' 被自己的反弹炮弹击毁'));
      html = '<span class="kf-v">' + v + '</span>' + selfCause;
    } else {
      var act = data.weapon === 'artillery' ? ' 高射炮轰飞了 '
        : (data.weapon === 'barrel' ? ' 引爆油桶炸飞了 '
          : (data.weapon === 'mine' ? ' 用地雷炸毁了 ' : ' 击毁了 '));
      var tail = data.revenge ? '（⚔️ 复仇成功!）'
        : (data.bountyClaimed ? '（终结赏金 +2分）' : (data.streak >= 3 ? '（' + data.streak + '连杀!）' : ''));
      html = '<span class="kf-k">' + k + '</span>' + act + '<span class="kf-v">' + v + '</span>' + tail;
    }
    var item = { html: html, bounty: !!(data.bountyClaimed || data.revenge || data.streak >= 3), exp: Date.now() + 5000 };
    S.killFeed.push(item);
    if (S.killFeed.length > 4) S.killFeed.shift();
    renderKillFeed();
    setTimeout(renderKillFeed, 5100);

    // 复仇 / 连杀 / 赏金全图横幅
    if (!data.suicide) {
      if (data.revenge) {
        showBanner('复仇成功 · ' + (data.killerName || '') + ' 反杀了 ' + (data.victimName || ''), '', 3500);
      } else if (data.bountyClaimed) {
        showBanner('赏金终结 · ' + (data.killerName || '') + ' 击毁了 ' + (data.victimName || ''), '', 3500);
      } else if (data.streak === 3 || data.streak === 5 || data.streak === 7 || data.streak === 10) {
        var title = data.streak === 10 ? '晋升战神' : (data.streak === 7 ? '晋升统帅' : (data.streak === 5 ? '晋升王牌' : '晋升猎手 · 列入赏金'));
        showBanner((data.killerName || '') + ' 达成 ' + data.streak + ' 连杀 · ' + title, '', 3500);
      }
    }
  }

  function renderKillFeed() {
    if (!el.killFeed) return;
    var now = Date.now();
    S.killFeed = S.killFeed.filter(function (x) { return x.exp > now; });
    el.killFeed.innerHTML = S.killFeed.map(function (x) {
      return '<div class="kf-item' + (x.bounty ? ' bounty' : '') + '">' + x.html + '</div>';
    }).join('');
  }

  function tryRespawn() {
    if (!S.isDead || !S.authed) return;
    if (Date.now() < S.deadUntil) return;
    if (el.btnRespawn) {
      el.btnRespawn.disabled = true;
      _setText(el.btnRespawn, '正在部署…');
    }
    S.net.respawn();
  }

  function showDead(killData) {
    var respawnMs = S.config.gameConfig.tank.respawnMs;
    S.isDead = true;
    S.deadUntil = Date.now() + respawnMs;
    resetTouchState();
    var selfNow = global.__tankDebug.self;
    if (el.deadSurv) el.deadSurv.textContent = formatSurvival((killData && killData.victimSurvivedMs) || 0);
    if (el.deadStreak) el.deadStreak.textContent = String((killData && killData.victimStreak) || 0);
    if (el.deadTotal) el.deadTotal.textContent = String((selfNow && selfNow.kills) || 0);
    if (el.deadKiller) {
      if (killData && (killData.hazard || killData.weapon === 'laser_gate')) {
        el.deadKiller.textContent = '触碰红色激光门被摧毁';
      } else if (killData && killData.suicide) {
        el.deadKiller.textContent = killData.weapon === 'barrel' ? '被油桶爆炸波及摧毁'
          : (killData.weapon === 'mine' ? '被地雷爆炸波及摧毁'
            : (killData.weapon === 'artillery' ? '被自己的高射炮误伤' : '被自己的反弹炮弹误伤'));
      } else if (killData && killData.killerName) {
        var wp = killData.weapon === 'artillery' ? '高射炮'
          : (killData.weapon === 'barrel' ? '引爆油桶'
            : (killData.weapon === 'mine' ? '地雷陷阱' : '主炮'));
        el.deadKiller.textContent = '被 ' + killData.killerName + ' 以' + wp + '击毁 · 已标记为宿敌';
      } else {
        el.deadKiller.textContent = '已阵亡，准备重新部署';
      }
    }
    if (el.btnRespawn) {
      el.btnRespawn.disabled = true;
      el.btnRespawn.textContent = Math.ceil(respawnMs / 1000) + ' 秒后可重新部署';
    }
    // 阵亡后先保留 2 秒战场死亡状态（坦克歪倒/碎裂），再弹出结算面板
    if (S.deadModalTimer) { clearTimeout(S.deadModalTimer); S.deadModalTimer = null; }
    el.dead.classList.add('hidden');
    S.deadModalTimer = setTimeout(function () {
      S.deadModalTimer = null;
      if (S.isDead && S.joined) el.dead.classList.remove('hidden');
    }, 2000);
  }
  function hideDead() {
    if (S.deadModalTimer) { clearTimeout(S.deadModalTimer); S.deadModalTimer = null; }
    S.isDead = false;
    S.deadUntil = 0;
    el.dead.classList.add('hidden');
  }

  function escapeHtml(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  // 定时心跳，维持连接活跃
  setInterval(function () { if (S.authed) S.net.ping(); }, 15000);

  boot();
})(window);
