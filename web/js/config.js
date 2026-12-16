/* 配置与身份存储：依据 tank.txt V1.1 §3（localStorage 匿名身份） */
(function (global) {
  'use strict';

  var STORAGE_KEY = 'tank_battle_player';

  // WebSocket 地址：与页面同源同端口（静态、HTTP、WS 都由服务端 8080 提供）。
  // 页面 https -> wss，http -> ws；可用 URL 参数 ?ws=wss://host:port 覆盖（公网自定义域名时）。
  function resolveWsUrl() {
    var override = new URLSearchParams(location.search).get('ws');
    if (override) return override;
    var proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    return proto + '//' + location.host;
  }

  var Identity = {
    load: function () {
      try {
        var raw = localStorage.getItem(STORAGE_KEY);
        if (!raw) return null;
        var obj = JSON.parse(raw);
        if (!obj || obj.version !== 1 || !obj.playerId || !obj.authToken) return null;
        return obj;
      } catch (e) {
        return null;
      }
    },
    save: function (playerId, authToken, nickname) {
      var obj = { playerId: playerId, authToken: authToken, nickname: nickname, version: 1 };
      try { localStorage.setItem(STORAGE_KEY, JSON.stringify(obj)); } catch (e) {}
      return obj;
    },
    clear: function () {
      try { localStorage.removeItem(STORAGE_KEY); } catch (e) {}
    }
  };

  // 地图与参数配置：从服务端同源静态目录加载，保证绘制与服务端碰撞用同一份数据。
  function loadConfigs() {
    return Promise.all([
      fetch('./data/map_config.json').then(function (r) { return r.json(); }),
      fetch('./data/game_config.json').then(function (r) { return r.json(); })
    ]).then(function (res) {
      return { mapConfig: res[0], gameConfig: res[1] };
    });
  }

  global.TankConfig = {
    WS_URL: resolveWsUrl(),
    STORAGE_KEY: STORAGE_KEY,
    Identity: Identity,
    loadConfigs: loadConfigs
  };
})(window);
