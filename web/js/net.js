/* 网络层：WebSocket 连接管理、自动重连、消息收发。依据 tank.txt V1.1 §12 */
(function (global) {
  'use strict';

  var C = global.TankConfig;

  function Net() {
    this.ws = null;
    this.connected = false;
    this.onMessage = function () {};
    this.onOpen = function () {};
    this.onClose = function () {};
    this._manualClose = false;
    this._retry = 0;
    this._retryTimer = null;
  }

  Net.prototype.connect = function () {
    if (this.ws && (this.ws.readyState === 0 || this.ws.readyState === 1)) return;
    this._manualClose = false;
    var self = this;
    var ws;
    try {
      ws = new WebSocket(C.WS_URL);
    } catch (e) {
      this.onClose('unsupported');
      return;
    }
    this.ws = ws;
    // V20：二进制帧接收
    try { ws.binaryType = 'arraybuffer'; } catch (e) {}

    ws.onopen = function () {
      self.connected = true;
      self._retry = 0;
      self.onOpen();
    };
    ws.onmessage = function (evt) {
      var msg;
      if (typeof evt.data === 'string') {
        // 兼容旧文本帧
        try { msg = JSON.parse(evt.data); } catch (e) { return; }
      } else if (global.TankCodec) {
        msg = global.TankCodec.decodeFrame(evt.data);
      }
      if (!msg || typeof msg.type !== 'string') return;
      self.onMessage(msg.type, msg.data || {});
    };
    ws.onerror = function () {
      // 错误后通常紧跟 close，统一在 onclose 处理重连
    };
    ws.onclose = function () {
      self.connected = false;
      self.onClose();
      if (!self._manualClose) self._scheduleReconnect();
    };
  };

  Net.prototype._scheduleReconnect = function () {
    var self = this;
    if (this._retryTimer) return;
    this._retry += 1;
    var delay = Math.min(500 * Math.pow(1.6, this._retry - 1), 8000);
    this._retryTimer = setTimeout(function () {
      self._retryTimer = null;
      self.connect();
    }, delay);
  };

  Net.prototype.send = function (type, data) {
    if (this.ws && this.ws.readyState === 1) {
      // V20：所有上行走二进制帧（typeId + JSON payload）
      if (global.TankCodec && global.TankCodec.encodeEvent) {
        var frame = global.TankCodec.encodeEvent(type, data);
        if (frame) { this.ws.send(frame); return true; }
      }
      // 兼容回退
      this.ws.send(JSON.stringify({ type: type, data: data || {} }));
      return true;
    }
    return false;
  };

  Net.prototype.close = function () {
    this._manualClose = true;
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
    if (this.ws) { try { this.ws.close(); } catch (e) {} }
  };

  // 语义化发送
  Net.prototype.register = function (nickname, opts) {
    opts = opts || {};
    return this.send('register', {
      nickname: nickname, skin: opts.skin || 'amber', tankClass: opts.tankClass || 'balanced'
    });
  };
  Net.prototype.authenticate = function (id, token, opts) {
    opts = opts || {};
    return this.send('authenticate', {
      playerId: id, authToken: token, skin: opts.skin || 'amber', tankClass: opts.tankClass || 'balanced'
    });
  };
  Net.prototype.input = function (seq, mx, my, aim, sprint) {
    // V20：input 用紧凑二进制帧（最高频上行），服务端 decodeFrame 按 typeId=3 解析
    if (this.ws && this.ws.readyState === 1 && global.TankCodec && global.TankCodec.encodeInput) {
      this.ws.send(global.TankCodec.encodeInput(seq, mx, my, aim, sprint === true));
      return true;
    }
    return this.send('input', {
      sequence: seq, moveX: mx, moveY: my, aimAngle: aim, sprint: sprint === true
    });
  };
  Net.prototype.shoot = function () { return this.send('shoot', {}); };
  Net.prototype.fireArtillery = function () { return this.send('artillery', {}); };
  Net.prototype.ping = function () { return this.send('ping', { t: Date.now() }); };
  Net.prototype.requestLeaderboard = function () { return this.send('get_leaderboard', {}); };
  Net.prototype.updateProfile = function (nickname, tankClass, skin) {
    return this.send('update_profile', { nickname: nickname, tankClass: tankClass, skin: skin });
  };
  Net.prototype.emote = function (emoji) { return this.send('emote', { emote: emoji }); };
  Net.prototype.respawn = function () { return this.send('respawn', {}); };

  global.TankNet = Net;
})(window);
