/* 音效模块：WebAudio 程序化合成，零外部资源。
 * - 引擎音：锯齿波 + 低通噪声，频率/音量随坦克速度变化；冲刺时音调升高。
 * - 射击音：短促下扫频 "pew"，带轻微噪声爆破。
 * - 浏览器策略：AudioContext 必须在用户手势中 resume，故由进入游戏按钮触发 unlock()。
 */
(function (global) {
  'use strict';

  function AudioEngine() {
    this.ctx = null;
    this.enabled = true;
    this.unlocked = false;
    this.master = null;
    // 真实坦克行进音多轨节点
    this.engineGain = null;     // 柴油机主音量
    this.engineOsc = null;      // 主缸低频振荡器
    this.engineSub = null;      // 副缸微失谐振荡器
    this.engineLp = null;       // 柴油机动态低通滤波
    this.chugLfo = null;        // 缸体脉冲 LFO（突突突）
    this.trackGain = null;      // 金属履带节拍声
    this.trackBp = null;        // 金属共振带通
    this.trackLfo = null;       // 履带板滚动节拍 LFO
    this.noiseGain = null;      // 重型车体碾地低频隆隆声
    this.rumbleLp = null;       // 地面隆隆低通
    this.turboOsc = null;       // 冲刺涡轮/传动轻啸
    this.turboGain = null;
  }

  // 生成软饱和失真曲线，让柴油机低频更厚重饱满
  function makeDriveCurve(amount) {
    var n = 256, curve = new Float32Array(n);
    for (var i = 0; i < n; i++) {
      var x = (i * 2) / n - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  AudioEngine.prototype.unlock = function () {
    if (this.unlocked) {
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
      return;
    }
    var AC = global.AudioContext || global.webkitAudioContext;
    if (!AC) { this.enabled = false; return; }
    try {
      this.ctx = new AC();
      var ctx = this.ctx;
      this.master = ctx.createGain();
      this.master.gain.value = 0.5;
      this.master.connect(ctx.destination);

      // ---- 1) 重型柴油机低频轰鸣（双微失谐锯齿 + 软饱和 + 动态低通 + 缸体脉冲 LFO）----
      var engSum = ctx.createGain();
      engSum.gain.value = 1;

      this.engineOsc = ctx.createOscillator();
      this.engineOsc.type = 'sawtooth';
      this.engineOsc.frequency.value = 34;
      this.engineOsc.connect(engSum);
      this.engineOsc.start();

      this.engineSub = ctx.createOscillator();
      this.engineSub.type = 'sawtooth';
      this.engineSub.frequency.value = 17.3; // 次谐波微失谐，营造厚重缸体拍频
      var subGain = ctx.createGain();
      subGain.gain.value = 0.65;
      this.engineSub.connect(subGain);
      subGain.connect(engSum);
      this.engineSub.start();

      var shaper = ctx.createWaveShaper();
      shaper.curve = makeDriveCurve(18);
      shaper.oversample = '2x';

      this.engineLp = ctx.createBiquadFilter();
      this.engineLp.type = 'lowpass';
      this.engineLp.frequency.value = 140;
      this.engineLp.Q.value = 2.4;

      // 缸体脉冲调制：让低频呈现柴油机 "突突突" 的质感
      var chugGate = ctx.createGain();
      chugGate.gain.value = 0.72;
      this.chugLfo = ctx.createOscillator();
      this.chugLfo.type = 'sine';
      this.chugLfo.frequency.value = 12;
      var chugDepth = ctx.createGain();
      chugDepth.gain.value = 0.28;
      this.chugLfo.connect(chugDepth);
      chugDepth.connect(chugGate.gain);
      this.chugLfo.start();

      this.engineGain = ctx.createGain();
      this.engineGain.gain.value = 0;

      engSum.connect(shaper);
      shaper.connect(this.engineLp);
      this.engineLp.connect(chugGate);
      chugGate.connect(this.engineGain);
      this.engineGain.connect(this.master);

      // ---- 共享 2 秒噪声缓冲（白噪声 + 温暖布朗噪声）----
      var bufLen = ctx.sampleRate * 2;
      var whiteBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      var wd = whiteBuf.getChannelData(0);
      var brownBuf = ctx.createBuffer(1, bufLen, ctx.sampleRate);
      var bd = brownBuf.getChannelData(0);
      var lastOut = 0;
      for (var i = 0; i < bufLen; i++) {
        var w = Math.random() * 2 - 1;
        wd[i] = w * 0.5;
        lastOut = (lastOut + 0.04 * w) / 1.04;
        bd[i] = Math.max(-1, Math.min(1, lastOut * 3.2));
      }

      // ---- 2) 金属履带节拍声（白噪声 -> 金属共振带通 -> 履带节拍脉冲调制）----
      var trackSrc = ctx.createBufferSource();
      trackSrc.buffer = whiteBuf;
      trackSrc.loop = true;

      this.trackBp = ctx.createBiquadFilter();
      this.trackBp.type = 'bandpass';
      this.trackBp.frequency.value = 780;
      this.trackBp.Q.value = 3.0;

      // 用锯齿 LFO 模拟履带板逐节咬合敲击的周期性金属声
      var trackPulse = ctx.createGain();
      trackPulse.gain.value = 0.55;
      this.trackLfo = ctx.createOscillator();
      this.trackLfo.type = 'sawtooth';
      this.trackLfo.frequency.value = 6;
      var trackDepth = ctx.createGain();
      trackDepth.gain.value = 0.45;
      this.trackLfo.connect(trackDepth);
      trackDepth.connect(trackPulse.gain);
      this.trackLfo.start();

      this.trackGain = ctx.createGain();
      this.trackGain.gain.value = 0;

      trackSrc.connect(this.trackBp);
      this.trackBp.connect(trackPulse);
      trackPulse.connect(this.trackGain);
      this.trackGain.connect(this.master);
      trackSrc.start();

      // ---- 3) 车体碾压地面隆隆声（布朗噪声 + 低通）----
      var rumbleSrc = ctx.createBufferSource();
      rumbleSrc.buffer = brownBuf;
      rumbleSrc.loop = true;
      this.rumbleLp = ctx.createBiquadFilter();
      this.rumbleLp.type = 'lowpass';
      this.rumbleLp.frequency.value = 210;
      this.noiseGain = ctx.createGain();
      this.noiseGain.gain.value = 0;
      rumbleSrc.connect(this.rumbleLp);
      this.rumbleLp.connect(this.noiseGain);
      this.noiseGain.connect(this.master);
      rumbleSrc.start();

      // ---- 4) 冲刺加速涡轮/传动轻啸 ----
      this.turboOsc = ctx.createOscillator();
      this.turboOsc.type = 'triangle';
      this.turboOsc.frequency.value = 340;
      var turboBp = ctx.createBiquadFilter();
      turboBp.type = 'bandpass';
      turboBp.frequency.value = 460;
      turboBp.Q.value = 2.0;
      this.turboGain = ctx.createGain();
      this.turboGain.gain.value = 0;
      this.turboOsc.connect(turboBp);
      turboBp.connect(this.turboGain);
      this.turboGain.connect(this.master);
      this.turboOsc.start();

      this.unlocked = true;
      if (ctx.state === 'suspended') ctx.resume();
    } catch (e) {
      this.enabled = false;
    }
  };

  /** 根据当前速度比例(0~1)与冲刺状态更新真实坦克行进音。 */
  AudioEngine.prototype.updateEngine = function (speedRatio, sprint) {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var t = this.ctx.currentTime;
    var r = Math.max(0, Math.min(1, speedRatio));
    if (r < 0.02) {
      this.engineGain.gain.setTargetAtTime(0, t, 0.06);
      this.trackGain.gain.setTargetAtTime(0, t, 0.05);
      this.noiseGain.gain.setTargetAtTime(0, t, 0.07);
      this.turboGain.gain.setTargetAtTime(0, t, 0.06);
      return;
    }
    var boost = sprint ? 1.28 : 1.0;
    // 1) 重型柴油机：低沉厚重，转速随速度平稳攀升
    var baseFreq = (30 + r * (sprint ? 30 : 20));
    this.engineOsc.frequency.setTargetAtTime(baseFreq, t, 0.09);
    this.engineSub.frequency.setTargetAtTime(baseFreq * 0.506, t, 0.09);
    this.engineLp.frequency.setTargetAtTime(125 + r * (sprint ? 210 : 135), t, 0.09);
    this.chugLfo.frequency.setTargetAtTime(10 + r * (sprint ? 18 : 11), t, 0.09);
    this.engineGain.gain.setTargetAtTime((0.055 + r * 0.085) * boost, t, 0.08);

    // 2) 金属履带节拍：速度越快，节拍频率与金属摩擦感越清晰
    this.trackLfo.frequency.setTargetAtTime(4.5 + r * (sprint ? 14 : 9.5), t, 0.07);
    this.trackBp.frequency.setTargetAtTime(640 + r * (sprint ? 420 : 260), t, 0.08);
    this.trackGain.gain.setTargetAtTime(r * (sprint ? 0.095 : 0.068), t, 0.07);

    // 3) 碾压地面低频震动
    this.rumbleLp.frequency.setTargetAtTime(160 + r * (sprint ? 180 : 110), t, 0.1);
    this.noiseGain.gain.setTargetAtTime(r * (sprint ? 0.16 : 0.115), t, 0.09);

    // 4) 冲刺时混入轻微涡轮传动呼啸
    this.turboOsc.frequency.setTargetAtTime(320 + r * 240, t, 0.1);
    this.turboGain.gain.setTargetAtTime(sprint ? r * 0.018 : 0, t, 0.1);
  };

  /** 射击音：短促下扫频 + 噪声爆破。 */
  AudioEngine.prototype.shoot = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;

    var osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.exponentialRampToValueAtTime(180, t + 0.12);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.15);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.16);

    // 爆破噪声
    var len = Math.floor(ctx.sampleRate * 0.06);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 1200;
    var ng = ctx.createGain();
    ng.gain.value = 0.12;
    src.connect(hp);
    hp.connect(ng);
    ng.connect(this.master);
    src.start(t);
  };

  /** 高射炮发射音：低沉上扬的"咻——轰"预兆音。 */
  AudioEngine.prototype.artillery = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(140, t);
    osc.frequency.exponentialRampToValueAtTime(620, t + 0.42);
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(700, t);
    lp.frequency.exponentialRampToValueAtTime(1800, t + 0.42);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.22, t + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.5);
    osc.connect(lp); lp.connect(g); g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.52);
  };

  /** 道具拾取音：短促上行三连音，带轻微金属亮度。 */
  AudioEngine.prototype.pickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var notes = [523.25, 659.25, 783.99]; // C5 E5 G5
    for (var i = 0; i < notes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = notes[i];
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t + i * 0.06);
      g.gain.exponentialRampToValueAtTime(0.16, t + i * 0.06 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.06 + 0.16);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t + i * 0.06);
      osc.stop(t + i * 0.06 + 0.18);
    }
  };

  /** 穿墙术拾取音：空灵上行滑音（区别于反弹的三连音）。 */
  AudioEngine.prototype.phasePickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(420, t);
    osc.frequency.exponentialRampToValueAtTime(1180, t + 0.34);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.16, t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.4);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.42);
  };

  /** 恢复道具拾取音：温暖的上行大三和弦（区别于反弹三连音与穿墙滑音）。 */
  AudioEngine.prototype.healPickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var notes = [392, 523.25, 659.25, 783.99]; // G4 C5 E5 G5
    for (var i = 0; i < notes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = notes[i];
      var g = ctx.createGain();
      var at = t + i * 0.045;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.15, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
      osc.connect(g);
      g.connect(this.master);
      osc.start(at);
      osc.stop(at + 0.3);
    }
  };

  /** 护盾拾取音：稳健的上行五度（区别于其它道具）。 */
  AudioEngine.prototype.shieldPickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var notes = [349.23, 523.25]; // F4 C5 五度
    for (var i = 0; i < notes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.value = notes[i];
      var g = ctx.createGain();
      var at = t + i * 0.07;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.15, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
      osc.connect(g);
      g.connect(this.master);
      osc.start(at);
      osc.stop(at + 0.32);
    }
  };

  /** 霰弹拾取音：三连爆破"哒哒哒"（象征三发），区别于反弹的三连音。 */
  AudioEngine.prototype.spreadPickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    for (var i = 0; i < 3; i++) {
      var at = t + i * 0.085;
      var osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(300 + i * 80, at);
      osc.frequency.exponentialRampToValueAtTime(120, at + 0.07);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.2, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.09);
      osc.connect(g); g.connect(this.master);
      osc.start(at); osc.stop(at + 0.1);
    }
  };

  /** 高射炮急速拾取音：急促上行"滴滴滴"（象征冷却加速）。 */
  AudioEngine.prototype.rapidPickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var notes = [659.25, 880, 1174.66]; // E5 A5 D6
    for (var i = 0; i < notes.length; i++) {
      var at = t + i * 0.055;
      var osc = ctx.createOscillator();
      osc.type = 'square';
      osc.frequency.value = notes[i];
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.12, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.07);
      osc.connect(g); g.connect(this.master);
      osc.start(at); osc.stop(at + 0.08);
    }
  };

  /** 生命强化拾取音：稳健的上行大三度双音（象征生命提升）。 */
  AudioEngine.prototype.healthPickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var notes = [261.63, 329.63, 392]; // C4 E4 G4
    for (var i = 0; i < notes.length; i++) {
      var osc = ctx.createOscillator();
      osc.type = 'sine';
      osc.frequency.value = notes[i];
      var g = ctx.createGain();
      var at = t + i * 0.05;
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.17, at + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.32);
      osc.connect(g); g.connect(this.master);
      osc.start(at); osc.stop(at + 0.34);
    }
  };

  /** 连射拾取音：急促三连点（象征三发齐射）。 */
  AudioEngine.prototype.burstPickup = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    for (var i = 0; i < 3; i++) {
      var at = t + i * 0.07;
      var osc = ctx.createOscillator();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(440 + i * 110, at);
      osc.frequency.exponentialRampToValueAtTime(880 + i * 110, at + 0.05);
      var g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, at);
      g.gain.exponentialRampToValueAtTime(0.14, at + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, at + 0.08);
      osc.connect(g); g.connect(this.master);
      osc.start(at); osc.stop(at + 0.09);
    }
  };

  /** 护盾抵挡音：金属"铛"——高频方波短促下滑 + 轻微余韵。 */
  AudioEngine.prototype.shieldBlock = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(880, t);
    osc.frequency.exponentialRampToValueAtTime(420, t + 0.18);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.13, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
    osc.connect(g);
    g.connect(this.master);
    osc.start(t);
    osc.stop(t + 0.26);
  };

  /** 命中敌人音：短促清脆的金属"哒"，致命时音调略高。 */
  AudioEngine.prototype.hit = function (fatal) {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'square';
    osc.frequency.setValueAtTime(fatal ? 1320 : 980, t);
    osc.frequency.exponentialRampToValueAtTime(fatal ? 660 : 520, t + 0.09);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.2, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.12);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.13);
    // 撞击噪声
    var len = Math.floor(ctx.sampleRate * 0.045);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var hp = ctx.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 1800;
    var ng = ctx.createGain(); ng.gain.value = 0.09;
    src.connect(hp); hp.connect(ng); ng.connect(this.master);
    src.start(t);
  };

  /** 高射炮爆炸音：低频下扫 + 噪声轰鸣。 */
  AudioEngine.prototype.boom = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(180, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.42);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.34, t + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.48);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.5);

    var len = Math.floor(ctx.sampleRate * 0.4);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.6);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var lp = ctx.createBiquadFilter();
    lp.type = 'lowpass'; lp.frequency.value = 900;
    var ng = ctx.createGain(); ng.gain.value = 0.22;
    src.connect(lp); lp.connect(ng); ng.connect(this.master);
    src.start(t);
  };

  /** 拟物音效：红砖墙崩塌碎裂（重低闷震 + 多段错落砖石滚落脆响）。 */
  AudioEngine.prototype.wallBreak = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    // 1) 墙体倒塌低频闷响
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(118, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 0.24);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28, t + 0.012);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.26);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.28);

    // 2) 4 段错落红砖崩裂与碎石滚落噪声
    var offsets = [0, 0.05, 0.12, 0.21];
    var freqs = [950, 1350, 760, 1150];
    for (var k = 0; k < offsets.length; k++) {
      var st = t + offsets[k];
      var dur = 0.08 + (k % 2) * 0.04;
      var len = Math.floor(ctx.sampleRate * dur);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.5);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = freqs[k]; bp.Q.value = 1.6;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.18 - k * 0.03, st);
      ng.gain.exponentialRampToValueAtTime(0.0001, st + dur);
      src.connect(bp); bp.connect(ng); ng.connect(this.master);
      src.start(st);
    }
  };

  /** 拟物音效：木箱受击空心闷敲声。 */
  AudioEngine.prototype.crateHit = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(290, t);
    osc.frequency.exponentialRampToValueAtTime(115, t + 0.075);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.24, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.085);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.09);

    var len = Math.floor(ctx.sampleRate * 0.035);
    var buf = ctx.createBuffer(1, len, ctx.sampleRate);
    var d = buf.getChannelData(0);
    for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    var src = ctx.createBufferSource();
    src.buffer = buf;
    var bp = ctx.createBiquadFilter();
    bp.type = 'bandpass'; bp.frequency.value = 1100; bp.Q.value = 2.0;
    var ng = ctx.createGain(); ng.gain.value = 0.14;
    src.connect(bp); bp.connect(ng); ng.connect(this.master);
    src.start(t);
  };

  /** 拟物音效：木箱彻底碎裂散架（木板劈裂脆响 + 空心木腔共振）。 */
  AudioEngine.prototype.crateBreak = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var ctx = this.ctx;
    var t = ctx.currentTime;
    // 空心木箱崩塌闷响
    var osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(250, t);
    osc.frequency.exponentialRampToValueAtTime(72, t + 0.16);
    var g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.28, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(g); g.connect(this.master);
    osc.start(t); osc.stop(t + 0.19);

    // 3 声清脆木板劈裂声
    var snaps = [[0, 1550, 0.055], [0.045, 2100, 0.05], [0.105, 1300, 0.075]];
    for (var s = 0; s < snaps.length; s++) {
      var st = t + snaps[s][0];
      var dur = snaps[s][2];
      var len = Math.floor(ctx.sampleRate * dur);
      var buf = ctx.createBuffer(1, len, ctx.sampleRate);
      var d = buf.getChannelData(0);
      for (var i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 1.3);
      var src = ctx.createBufferSource();
      src.buffer = buf;
      var bp = ctx.createBiquadFilter();
      bp.type = 'bandpass'; bp.frequency.value = snaps[s][1]; bp.Q.value = 2.4;
      var ng = ctx.createGain();
      ng.gain.setValueAtTime(0.22 - s * 0.04, st);
      ng.gain.exponentialRampToValueAtTime(0.0001, st + dur);
      src.connect(bp); bp.connect(ng); ng.connect(this.master);
      src.start(st);
    }
  };

  /** 连杀史诗号角和弦 + 热血解说风格中文语音播报（Web Speech API，优先自然神经语音，零服务端带宽）。 */
  AudioEngine.prototype.multiKill = function (count) {
    if (!this.enabled) return;
    // 1) WebAudio 渐强升调史诗和弦（随连杀数升高音阶）
    if (this.unlocked && this.ctx) {
      var ctx = this.ctx;
      var t = ctx.currentTime;
      var chords = {
        2: [523.25, 659.25],                   // C5 -> E5
        3: [523.25, 659.25, 783.99],           // C5 -> E5 -> G5
        4: [587.33, 739.99, 880.00, 1174.66],  // D5 亮和大三+高八度
        5: [659.25, 830.61, 987.77, 1318.51]   // E5 史诗大三+高八度
      };
      var notes = chords[count] || [659.25, 830.61, 987.77, 1318.51, 1567.98];
      for (var i = 0; i < notes.length; i++) {
        var osc = ctx.createOscillator();
        osc.type = i === notes.length - 1 ? 'triangle' : 'sawtooth';
        var nt = t + i * 0.065;
        osc.frequency.setValueAtTime(notes[i], nt);
        var lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.value = 2400;
        var g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, nt);
        g.gain.exponentialRampToValueAtTime(0.16, nt + 0.018);
        g.gain.exponentialRampToValueAtTime(0.0001, nt + 0.42);
        osc.connect(lp); lp.connect(g); g.connect(this.master);
        osc.start(nt); osc.stop(nt + 0.44);
      }
    }
    // 2) 带情绪起伏的热血中文解说语音（多句随机 + 优先挑选自然神经语音）
    try {
      var synth = global.speechSynthesis;
      if (synth && typeof global.SpeechSynthesisUtterance === 'function') {
        var pools = {
          2: ['漂亮！二连击破！', '好样的！二连击破！', '势不可挡，二连击破！'],
          3: ['太秀了！三连决胜！', '火力全开！三连决胜！', '哇哦！三连决胜，全场沸腾！'],
          4: ['天哪！四连超凡，谁能拦得住你！', '不可思议！四连超凡！', '杀疯啦！四连超凡！'],
          5: ['震撼全场！五连绝世，太强啦！', '封神之战！五连绝世！', '简直无敌！五连绝世！']
        };
        var godPool = ['已经超神啦！全场为你颤抖！', '无人能挡！你就是战场之神！', '彻底杀疯了，超神降临！'];
        var list = pools[count] || godPool;
        var slogan = list[Math.floor(Math.random() * list.length)];
        synth.cancel();
        var u = new global.SpeechSynthesisUtterance(slogan);
        u.lang = 'zh-CN';
        // 略微加快节奏与抬高尾音，营造游戏解说的激动情绪
        u.rate = count >= 5 ? 1.24 : 1.18;
        u.pitch = count >= 5 ? 1.22 : (count >= 3 ? 1.16 : 1.12);
        u.volume = 1.0;
        var voices = synth.getVoices ? synth.getVoices() : [];
        var preferred = ['Xiaoxiao', 'Yunxi', 'Yunjian', 'Yunyang', 'Xiaoyi', 'Google 普通话', 'Tingting'];
        var chosen = null;
        for (var p = 0; p < preferred.length && !chosen; p++) {
          for (var v = 0; v < voices.length; v++) {
            if (voices[v].name && voices[v].name.indexOf(preferred[p]) >= 0) { chosen = voices[v]; break; }
          }
        }
        if (!chosen) {
          for (var v2 = 0; v2 < voices.length; v2++) {
            if (voices[v2].lang && voices[v2].lang.toLowerCase().indexOf('zh') === 0) { chosen = voices[v2]; break; }
          }
        }
        if (chosen) u.voice = chosen;
        synth.speak(u);
      }
    } catch (e) { /* 浏览器不支持 TTS 时静默回退至上方 WebAudio 音效 */ }
  };

  /** 静音（例如失焦或死亡时）。 */
  AudioEngine.prototype.silence = function () {
    if (!this.enabled || !this.unlocked || !this.ctx) return;
    var t = this.ctx.currentTime;
    this.engineGain.gain.setTargetAtTime(0, t, 0.05);
    this.trackGain.gain.setTargetAtTime(0, t, 0.05);
    this.noiseGain.gain.setTargetAtTime(0, t, 0.05);
    this.turboGain.gain.setTargetAtTime(0, t, 0.05);
  };

  global.TankAudio = new AudioEngine();
})(window);
