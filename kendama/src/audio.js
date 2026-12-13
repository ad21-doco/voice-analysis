// Web Audio API を用いた木製けん玉のプロシージャル効果音エンジン

export class KendamaAudio {
  constructor() {
    this.ctx = null;
    this.noiseBuffer = null;
    this.muted = false;
    this.lastPlayed = new Map();
    this.cooldownMs = 55;
    this.impactCount = 0;
  }

  /**
   * ユーザー操作の同期ハンドラ内から呼び出し、AudioContext を確実にアンロックする
   */
  unlock() {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    if (!this.ctx) {
      this.ctx = new AudioCtx();
      this._createNoiseBuffer();
    }

    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    // iOS Safari 対策：短い無音バッファを再生して出力経路を開く
    try {
      const silent = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
      const src = this.ctx.createBufferSource();
      src.buffer = silent;
      src.connect(this.ctx.destination);
      src.start(0);
    } catch {
      // 無視
    }
    return true;
  }

  setMuted(muted) {
    this.muted = Boolean(muted);
  }

  isMuted() {
    return this.muted;
  }

  _createNoiseBuffer() {
    if (!this.ctx) return;
    const length = Math.floor(this.ctx.sampleRate * 0.12);
    const buffer = this.ctx.createBuffer(1, length, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      // 指数減衰するホワイトノイズ（木の衝突アタック用）
      const env = Math.exp(-i / (this.ctx.sampleRate * 0.014));
      data[i] = (Math.random() * 2 - 1) * env;
    }
    this.noiseBuffer = buffer;
  }

  _canPlay(key, cooldown = this.cooldownMs) {
    const now = performance.now();
    const prev = this.lastPlayed.get(key) ?? -Infinity;
    if (now - prev < cooldown) return false;
    this.lastPlayed.set(key, now);
    return true;
  }

  _vibrate(pattern) {
    if (this.muted) return;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(pattern);
      }
    } catch {
      // iOS 等未対応環境は無視
    }
  }

  /**
   * 部位と衝撃強度 (0.0〜1.0) に応じた木製衝突音を再生
   */
  playImpact(part, intensity = 0.6) {
    const vol = Math.max(0.08, Math.min(1.0, intensity));
    if (!this._canPlay(part)) return;
    this.impactCount += 1;

    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx) return;
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const t = this.ctx.currentTime;
    // 自然な揺らぎ（±4%）
    const jitter = 0.96 + Math.random() * 0.08;

    switch (part) {
      case 'big_cup':
        // 大皿：深みのある木のお椀音「カコンッ」
        this._woodResonance(t, 520 * jitter, 1060 * jitter, 0.11, vol * 0.62, 1300);
        this._vibrate(12);
        break;

      case 'small_cup':
        // 小皿：やや高めのお椀音「コトンッ」
        this._woodResonance(t, 680 * jitter, 1380 * jitter, 0.095, vol * 0.58, 1650);
        this._vibrate(10);
        break;

      case 'base_cup':
        // 中皿：中音域のお椀音
        this._woodResonance(t, 600 * jitter, 1200 * jitter, 0.1, vol * 0.58, 1450);
        this._vibrate(10);
        break;

      case 'spike_catch':
        // とめけん刺さり：鋭く気持ちよい「カチッ！」＋軽い胴鳴り
        this._tonePing(t, 1350 * jitter, 0.065, vol * 0.55, 'triangle');
        this._tonePing(t, 2300 * jitter, 0.045, vol * 0.35, 'sine');
        this._tonePing(t, 320 * jitter, 0.09, vol * 0.35, 'sine');
        this._attackNoise(t, 2400, 4.0, 0.025, vol * 0.45);
        this._vibrate([16, 20, 20]);
        break;

      case 'spike':
        // 剣先への衝突（弾かれ）：乾いた「コツッ」
        this._tonePing(t, 1500 * jitter, 0.05, vol * 0.45, 'triangle');
        this._tonePing(t, 2600 * jitter, 0.035, vol * 0.28, 'sine');
        this._attackNoise(t, 2800, 3.5, 0.02, vol * 0.35);
        this._vibrate(8);
        break;

      case 'rim':
      case 'ken_body':
      default:
        // けん本体・縁：堅木の「コンッ／コツン」
        this._woodResonance(t, 820 * jitter, 1680 * jitter, 0.07, vol * 0.52, 1900);
        this._vibrate(8);
        break;
    }
  }

  /**
   * 糸が勢いよくピンと張ったときの微かな張力音
   */
  playStringSnap(intensity = 0.5) {
    if (intensity < 0.35) return;
    if (!this._canPlay('string_snap', 110)) return;
    if (this.muted || !this.ctx) return;

    const t = this.ctx.currentTime;
    const vol = Math.min(0.18, intensity * 0.18);
    this._attackNoise(t, 1800, 2.2, 0.03, vol);
  }

  /**
   * 技成功時の控えめで上品な和風達成音
   */
  playSuccess(trickType) {
    if (!this._canPlay(`success_${trickType}`, 220)) return;
    if (this.muted) return;
    if (!this.ctx) this.unlock();
    if (!this.ctx) return;

    const t = this.ctx.currentTime;
    // 五音音階（ヨナ抜き）ベースの上品な響き
    const notes =
      trickType === 'spike'
        ? [587.33, 880.0, 1174.66] // D5 - A5 - D6（とめけん）
        : trickType === 'small_cup'
          ? [659.25, 987.77] // E5 - B5（小皿）
          : [523.25, 783.99]; // C5 - G5（大皿）

    notes.forEach((freq, i) => {
      const start = t + i * 0.075;
      this._tonePing(start, freq, 0.24, 0.22, 'sine');
      this._tonePing(start, freq * 2.0, 0.11, 0.06, 'triangle');
    });

    this._vibrate([18, 30, 28]);
  }

  _woodResonance(t, f1, f2, duration, gainLevel, noiseCenter) {
    this._tonePing(t, f1, duration, gainLevel, 'triangle');
    this._tonePing(t, f2, duration * 0.65, gainLevel * 0.5, 'sine');
    this._attackNoise(t, noiseCenter, 3.0, 0.028, gainLevel * 0.55);
  }

  _tonePing(t, freq, duration, gainLevel, type = 'sine') {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, t);
    // 衝突直後にわずかにピッチが落ちる木質ニュアンス
    osc.frequency.exponentialRampToValueAtTime(Math.max(80, freq * 0.91), t + duration);

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(gainLevel, t + 0.0025);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(t);
    osc.stop(t + duration + 0.01);
  }

  _attackNoise(t, centerFreq, q, duration, gainLevel) {
    if (!this.noiseBuffer) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.noiseBuffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(centerFreq, t);
    filter.Q.setValueAtTime(q, t);

    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(gainLevel, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + duration);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    src.start(t);
    src.stop(t + duration + 0.01);
  }
}
