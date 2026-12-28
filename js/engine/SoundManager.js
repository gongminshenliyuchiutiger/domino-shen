/**
 * Domino Shen — 擬真 3D 骨牌物理聲學合成器 (Web Audio API)
 *
 * 模擬真實骨牌倒塌的完整聲學結構：
 * 1. 骨牌撞骨牌（Clack）：極短瞬態木／壓克力叩擊音頭 + 雙共振峰帶通濾波器 + 微彈跳二次輕響
 * 2. 骨牌躺平碰桌（Thud）：中低頻桌面共鳴悶響，與 Clack 形成真實「喀→叩」雙層次 ASMR
 * 3. 立體聲場（StereoPanner）：依據骨牌於 3D 場地的 X 座標自然左右掃描
 * 4. 程式化短空間殘響（Convolver Reverb）：去除電子乾澀感，呈現真實桌面錄音空間感
 * 5. 主匯流排壓縮器（DynamicsCompressor）：數百片骨牌連環倒塌時依舊粒粒分明不爆音
 */

/**
 * 依據舞臺主題自動對應三種經典骨牌材質聲學參數
 */
const MATERIAL_PROFILES = {
  // 霓虹深空：亮透壓克力骨牌（清脆明亮、高頻光澤感）
  acrylic: {
    label: '壓克力清脆音',
    clackFreqs: [1850, 3950],
    clackQs: [5.5, 6.2],
    clackDecay: 0.028,
    clackGain: 0.42,
    bodyFreq: 1320,
    bodyEndFreq: 680,
    bodyGain: 0.14,
    thudFreq: 215,
    thudEndFreq: 88,
    thudNoiseFreq: 680,
    thudGain: 0.18
  },
  // 極簡白棚：經典象牙／樹脂骨牌（溫潤俐落、最經典的骨牌聲）
  ivory: {
    label: '經典象牙音',
    clackFreqs: [1480, 3150],
    clackQs: [4.8, 5.2],
    clackDecay: 0.032,
    clackGain: 0.46,
    bodyFreq: 980,
    bodyEndFreq: 510,
    bodyGain: 0.16,
    thudFreq: 185,
    thudEndFreq: 76,
    thudNoiseFreq: 560,
    thudGain: 0.22
  },
  // 質感木桌：手工實木骨牌（溫厚紮實、自然木頭共鳴）
  wood: {
    label: '溫潤實木音',
    clackFreqs: [960, 2180],
    clackQs: [4.2, 4.6],
    clackDecay: 0.038,
    clackGain: 0.48,
    bodyFreq: 620,
    bodyEndFreq: 310,
    bodyGain: 0.20,
    thudFreq: 145,
    thudEndFreq: 62,
    thudNoiseFreq: 420,
    thudGain: 0.28
  }
};

export class SoundManager {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.reverbNode = null;
    this.reverbGain = null;
    this.enabled = true;
    this.material = 'acrylic';

    this.lastClackTime = 0;
    this.lastThudTime = 0;
    this.clackBurstCount = 0;
    this.impulseNoiseBuffer = null;
    this.softNoiseBuffer = null;
  }

  /**
   * 延遲初始化 AudioContext 與混音管線
   */
  unlock() {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();
      this._buildAudioGraph();
      this._createNoiseBuffers();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  /**
   * 建立專業混音架構：
   * [發聲體 + 立體聲聲像] -> 乾訊號匯流排 -> 壓縮器 -> 主音量 -> 輸出
   *                      -> 短殘響 Convolver -> 殘響音量 -> 壓縮器
   */
  _buildAudioGraph() {
    const ctx = this.ctx;

    this.compressor = ctx.createDynamicsCompressor();
    this.compressor.threshold.setValueAtTime(-16, ctx.currentTime);
    this.compressor.knee.setValueAtTime(18, ctx.currentTime);
    this.compressor.ratio.setValueAtTime(6, ctx.currentTime);
    this.compressor.attack.setValueAtTime(0.002, ctx.currentTime);
    this.compressor.release.setValueAtTime(0.11, ctx.currentTime);

    this.masterGain = ctx.createGain();
    this.masterGain.gain.setValueAtTime(0.88, ctx.currentTime);

    // 乾訊號直通
    this.dryBus = ctx.createGain();
    this.dryBus.gain.setValueAtTime(1.0, ctx.currentTime);
    this.dryBus.connect(this.compressor);

    // 程式化室內桌面短殘響（極短 0.24 秒，讓敲擊聲立體自然不拖泥帶水）
    this.reverbNode = ctx.createConvolver();
    this.reverbNode.buffer = this._createRoomImpulse(0.24, 3.8);

    this.reverbGain = ctx.createGain();
    this.reverbGain.gain.setValueAtTime(0.22, ctx.currentTime);

    // 高切濾波器讓殘響溫暖自然
    const reverbFilter = ctx.createBiquadFilter();
    reverbFilter.type = 'lowpass';
    reverbFilter.frequency.setValueAtTime(3400, ctx.currentTime);

    this.reverbNode.connect(reverbFilter);
    reverbFilter.connect(this.reverbGain);
    this.reverbGain.connect(this.compressor);

    this.compressor.connect(this.masterGain);
    this.masterGain.connect(ctx.destination);

    // 預留錄影用音訊輸出節點，讓螢幕錄影可同步收錄骨牌倒塌音效
    if (typeof ctx.createMediaStreamDestination === 'function') {
      this.recordDest = ctx.createMediaStreamDestination();
      this.masterGain.connect(this.recordDest);
    }
  }

  /**
   * 取得錄影用 Web Audio 音訊軌串流（若未初始化則先喚醒）
   */
  getAudioStream() {
    this.unlock();
    return this.recordDest ? this.recordDest.stream : null;
  }

  /**
   * 產生真實桌面小空間脈衝響應 (IR)
   */
  _createRoomImpulse(durationSec, decayFactor) {
    const ctx = this.ctx;
    const rate = ctx.sampleRate;
    const length = Math.floor(rate * durationSec);
    const buffer = ctx.createBuffer(2, length, rate);

    for (let ch = 0; ch < 2; ch++) {
      const data = buffer.getChannelData(ch);
      for (let i = 0; i < length; i++) {
        const t = i / length;
        // 模擬桌面早期反射微粒感
        const earlyBump = i < rate * 0.018 ? 1.15 : 1.0;
        const env = Math.pow(1 - t, decayFactor) * earlyBump;
        data[i] = (Math.random() * 2 - 1) * env;
      }
    }
    return buffer;
  }

  /**
   * 建立兩種撞擊雜訊緩衝：銳利瞬態（撞牌）與柔和短促（碰桌）
   */
  _createNoiseBuffers() {
    const rate = this.ctx.sampleRate;

    // 1. 銳利短瞬態（18ms），用來打擊共振濾波器模擬真實骨牌碰撞
    const len1 = Math.floor(rate * 0.022);
    const buf1 = this.ctx.createBuffer(1, len1, rate);
    const d1 = buf1.getChannelData(0);
    for (let i = 0; i < len1; i++) {
      const env = Math.exp(-i / (len1 * 0.14));
      // 略微加入極短微彈跳脈衝強化木塊／壓克力敲擊真實度
      const bounce = i > len1 * 0.35 && i < len1 * 0.45 ? 0.35 : 0;
      d1[i] = (Math.random() * 2 - 1) * (env + bounce * 0.25);
    }
    this.impulseNoiseBuffer = buf1;

    // 2. 柔化碰桌雜訊（45ms）
    const len2 = Math.floor(rate * 0.05);
    const buf2 = this.ctx.createBuffer(1, len2, rate);
    const d2 = buf2.getChannelData(0);
    for (let i = 0; i < len2; i++) {
      const env = Math.exp(-i / (len2 * 0.26));
      d2[i] = (Math.random() * 2 - 1) * env;
    }
    this.softNoiseBuffer = buf2;
  }

  /**
   * 依據舞臺主題切換骨牌聲學材質
   */
  setMaterialByTheme(themeName) {
    if (themeName === 'studio') this.material = 'ivory';
    else if (themeName === 'wood') this.material = 'wood';
    else this.material = 'acrylic';
    return MATERIAL_PROFILES[this.material].label;
  }

  setEnabled(flag) {
    this.enabled = Boolean(flag);
  }

  toggle() {
    this.enabled = !this.enabled;
    return this.enabled;
  }

  /**
   * 將單一事件接入立體聲像並分送至乾匯流排與短空間殘響
   */
  _routeVoice(panValue = 0, wetAmount = 0.25) {
    const ctx = this.ctx;
    const output = ctx.createGain();
    output.gain.setValueAtTime(1.0, ctx.currentTime);

    let finalNode = output;
    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, panValue)), ctx.currentTime);
      output.connect(panner);
      finalNode = panner;
    }

    finalNode.connect(this.dryBus);

    if (wetAmount > 0 && this.reverbNode) {
      const send = ctx.createGain();
      send.gain.setValueAtTime(wetAmount, ctx.currentTime);
      finalNode.connect(send);
      send.connect(this.reverbNode);
    }

    return output;
  }

  /**
   * 播放真實「骨牌撞擊骨牌」清脆喀噠聲 (Domino-to-Domino Clack)
   * @param {number} intensity 撞擊力度 (0.2 ~ 1.0)
   * @param {number} panX 立體聲位置 (-0.85 左 ~ +0.85 右)
   */
  playClack(intensity = 0.72, panX = 0) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running' || !this.impulseNoiseBuffer) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;

    // 智慧節流：極快連倒時允許每 14ms 一聲，模擬真實骨牌密如雨下的 ASMR 連響
    const dt = now - this.lastClackTime;
    if (dt < 0.014) return;
    this.lastClackTime = now;

    // 連擊密度越高，音量微收斂但保持粒粒清脆
    if (dt < 0.045) {
      this.clackBurstCount = Math.min(8, this.clackBurstCount + 1);
    } else {
      this.clackBurstCount = Math.max(0, this.clackBurstCount - 2);
    }
    const densityAtten = 1 - this.clackBurstCount * 0.045;

    const profile = MATERIAL_PROFILES[this.material] || MATERIAL_PROFILES.acrylic;
    const gainScale = Math.min(1.0, Math.max(0.22, intensity)) * densityAtten;
    // 每片骨牌有極細微的天然音高差異，避免聽起來像同一顆採樣重複播放
    const pitchJitter = 0.87 + Math.random() * 0.28;

    const voiceOut = this._routeVoice(panX, 0.24);

    // A. 雙共振峰帶通濾波器（模擬實心長方體骨牌被敲響時的兩個固有頻率）
    for (let i = 0; i < 2; i++) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.impulseNoiseBuffer;

      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(profile.clackFreqs[i] * pitchJitter, now);
      filter.Q.setValueAtTime(profile.clackQs[i] * (0.9 + Math.random() * 0.25), now);

      const g = ctx.createGain();
      const peak = profile.clackGain * gainScale * (i === 0 ? 1.0 : 0.72);
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.0012);
      g.gain.exponentialRampToValueAtTime(0.0008, now + profile.clackDecay);

      noise.connect(filter);
      filter.connect(g);
      g.connect(voiceOut);
      noise.start(now);
      noise.stop(now + profile.clackDecay + 0.01);
    }

    // B. 極短物理本體共振芯（讓聲音有「實體厚度」而非純沙沙聲）
    const bodyOsc = ctx.createOscillator();
    const bodyGain = ctx.createGain();
    bodyOsc.type = 'triangle';
    bodyOsc.frequency.setValueAtTime(profile.bodyFreq * pitchJitter, now);
    bodyOsc.frequency.exponentialRampToValueAtTime(profile.bodyEndFreq * pitchJitter, now + 0.022);

    bodyGain.gain.setValueAtTime(0.001, now);
    bodyGain.gain.linearRampToValueAtTime(profile.bodyGain * gainScale, now + 0.001);
    bodyGain.gain.exponentialRampToValueAtTime(0.0006, now + 0.028);

    bodyOsc.connect(bodyGain);
    bodyGain.connect(voiceOut);
    bodyOsc.start(now);
    bodyOsc.stop(now + 0.032);
  }

  /**
   * 播放骨牌躺平碰擊桌面的溫厚悶響 (Domino-to-Table Thud)
   * 與 Clack 搭配形成逼真的「喀（撞前片）→ 叩（倒地）」層次
   */
  playThud(intensity = 0.55, panX = 0) {
    if (!this.enabled) return;
    if (!this.ctx || this.ctx.state !== 'running' || !this.softNoiseBuffer) return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    if (now - this.lastThudTime < 0.028) return;
    this.lastThudTime = now;

    const profile = MATERIAL_PROFILES[this.material] || MATERIAL_PROFILES.acrylic;
    const jitter = 0.88 + Math.random() * 0.24;
    const gainScale = Math.min(1.0, Math.max(0.18, intensity));
    const voiceOut = this._routeVoice(panX, 0.30);

    // 1. 低中頻桌面共振（快速下潛模擬實體重擊）
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(profile.thudFreq * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(profile.thudEndFreq * jitter, now + 0.048);

    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(profile.thudGain * gainScale, now + 0.002);
    oscGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.058);

    osc.connect(oscGain);
    oscGain.connect(voiceOut);
    osc.start(now);
    osc.stop(now + 0.065);

    // 2. 低通短促接觸摩擦聲
    const noise = ctx.createBufferSource();
    noise.buffer = this.softNoiseBuffer;

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(profile.thudNoiseFreq * jitter, now);

    const nGain = ctx.createGain();
    nGain.gain.setValueAtTime(profile.thudGain * 0.65 * gainScale, now);
    nGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.044);

    noise.connect(lpf);
    lpf.connect(nGain);
    nGain.connect(voiceOut);
    noise.start(now);
    noise.stop(now + 0.05);
  }

  /**
   * 放置單片骨牌時的溫潤輕叩聲
   */
  playPlace(panX = 0) {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const profile = MATERIAL_PROFILES[this.material] || MATERIAL_PROFILES.acrylic;
    const jitter = 0.92 + Math.random() * 0.18;
    const voiceOut = this._routeVoice(panX, 0.15);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(profile.thudFreq * 2.1 * jitter, now);
    osc.frequency.exponentialRampToValueAtTime(profile.thudFreq * 1.15 * jitter, now + 0.032);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.11, now + 0.002);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    osc.connect(gain);
    gain.connect(voiceOut);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  /**
   * 復原站立時的俐落整齊收合輕響
   */
  playReset() {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const notes = [440, 554.37, 659.25];
    notes.forEach((freq, i) => {
      const start = now + i * 0.032;
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, start);
      g.gain.setValueAtTime(0.001, start);
      g.gain.linearRampToValueAtTime(0.055, start + 0.008);
      g.gain.exponentialRampToValueAtTime(0.0008, start + 0.14);
      osc.connect(g);
      g.connect(this.dryBus);
      osc.start(start);
      osc.stop(start + 0.16);
    });
  }

  /**
   * 發射實體鋼珠的金屬滾動彈射聲
   */
  playLaunch() {
    if (!this.enabled) return;
    this.unlock();
    if (!this.ctx || this.ctx.state !== 'running') return;

    const ctx = this.ctx;
    const now = ctx.currentTime;
    const voiceOut = this._routeVoice(0, 0.2);

    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(190, now);
    osc.frequency.exponentialRampToValueAtTime(480, now + 0.085);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(760, now);
    filter.Q.setValueAtTime(1.8, now);

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.22, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(voiceOut);
    osc.start(now);
    osc.stop(now + 0.12);
  }
}
