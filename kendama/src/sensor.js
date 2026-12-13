// スマホ加速度・傾きセンサー＆PC/タッチドラッグ入力コントローラー

export class SensorController {
  constructor(canvas) {
    this.canvas = canvas;
    this.mode = 'auto'; // 'auto' | 'touch'
    this.status = 'waiting'; // 'waiting' | 'active' | 'denied' | 'unsupported' | 'touch'
    this.sensitivity = 1.2;
    this.invertY = false;

    // センサーから得た最新値（正規化済み：ax 右正、ay 上正）
    this.sensorAx = 0;
    this.sensorAy = 0;
    this.sensorTilt = 0; // ラジアン（右傾きが正）

    // 重力推定（ローパスフィルタ）
    this.gravity = { x: 0, y: -9.8, z: 0 };
    this.gravityInitialized = false;
    this.ySign = 1; // 自動検出した軸符号（静止時 gy < 0 → 1, gy > 0 → -1）
    this.lastMotionTime = 0;
    this.hasLinearAccel = false;

    // ポインタードラッグ入力
    this.pointer = {
      active: false,
      id: null,
      startX: 0,
      startY: 0,
      x: 0,
      y: 0,
      vx: 0,
      vy: 0,
      lastTime: 0,
      offsetX: 0,
      offsetY: 0,
    };

    // キーボード・ボタンからの瞬間インパルス
    this.keys = new Set();
    this.pulseAx = 0;
    this.pulseAy = 0;

    // 出力用合成状態
    this.output = {
      ax: 0,
      ay: 0,
      tilt: 0,
      directOffsetX: 0,
      directOffsetY: 0,
      usingPointer: false,
    };

    this._onDeviceMotion = this._onDeviceMotion.bind(this);
    this._onPointerDown = this._onPointerDown.bind(this);
    this._onPointerMove = this._onPointerMove.bind(this);
    this._onPointerUp = this._onPointerUp.bind(this);
    this._onKeyDown = this._onKeyDown.bind(this);
    this._onKeyUp = this._onKeyUp.bind(this);

    this._listeningMotion = false;
    this._bindFallbackEvents();
  }

  /**
   * iOS 13+ の仕様に準拠し、必ずユーザー click ハンドラ内の最初の同期処理として呼ぶ
   */
  requestPermissions() {
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) {
      this.status = 'unsupported';
      return Promise.resolve({ granted: false, status: 'unsupported' });
    }

    const needMotionPerm = typeof DeviceMotionEvent.requestPermission === 'function';
    const needOrientPerm =
      typeof DeviceOrientationEvent !== 'undefined' &&
      typeof DeviceOrientationEvent.requestPermission === 'function';

    if (!needMotionPerm) {
      this.startMotionListener();
      return Promise.resolve({ granted: true, status: this.status });
    }

    // 同期コールスタック内で直接 requestPermission() を開始する
    let motionPromise;
    try {
      motionPromise = DeviceMotionEvent.requestPermission();
    } catch {
      this.status = 'denied';
      return Promise.resolve({ granted: false, status: 'denied' });
    }

    let orientPromise = Promise.resolve('granted');
    if (needOrientPerm) {
      try {
        orientPromise = DeviceOrientationEvent.requestPermission().catch(() => 'denied');
      } catch {
        orientPromise = Promise.resolve('denied');
      }
    }

    return Promise.all([motionPromise, orientPromise])
      .then(([mRes]) => {
        if (mRes === 'granted') {
          this.startMotionListener();
          return { granted: true, status: this.status };
        }
        this.status = 'denied';
        return { granted: false, status: 'denied' };
      })
      .catch(() => {
        this.status = 'denied';
        return { granted: false, status: 'denied' };
      });
  }

  startMotionListener() {
    if (this._listeningMotion) return;
    if (typeof window !== 'undefined' && 'DeviceMotionEvent' in window) {
      window.addEventListener('devicemotion', this._onDeviceMotion, { passive: true });
      this._listeningMotion = true;
      this.status = 'active';
    } else {
      this.status = 'unsupported';
    }
  }

  setMode(mode) {
    this.mode = mode === 'touch' ? 'touch' : 'auto';
    if (this.mode === 'touch') {
      this.status = 'touch';
    } else if (this._listeningMotion) {
      this.status = 'active';
    }
  }

  setSensitivity(value) {
    this.sensitivity = Math.max(0.5, Math.min(2.5, Number(value) || 1.2));
  }

  setInvertY(invert) {
    this.invertY = Boolean(invert);
  }

  /**
   * テスト・ワンタップ用の「ポンッと上に振る」パルスを発生させる
   */
  triggerSnap(strength = 1.0, horizontal = 0) {
    this.pulseAy += 18.5 * strength;
    this.pulseAx += horizontal * 8.0;
  }

  _onDeviceMotion(e) {
    const ag = e.accelerationIncludingGravity;
    const acc = e.acceleration;
    const now = performance.now();

    if (ag && ag.x != null && ag.y != null) {
      const gx = ag.x || 0;
      const gy = ag.y || 0;
      const gz = ag.z || 0;

      if (!this.gravityInitialized) {
        this.gravity.x = gx;
        this.gravity.y = gy;
        this.gravity.z = gz;
        this.gravityInitialized = true;
        // 縦持ち静止時の重力方向から軸符号を自動判定
        if (Math.abs(gy) > 2.5) {
          this.ySign = gy < 0 ? 1 : -1;
        }
      } else {
        const alpha = 0.86;
        this.gravity.x = alpha * this.gravity.x + (1 - alpha) * gx;
        this.gravity.y = alpha * this.gravity.y + (1 - alpha) * gy;
        this.gravity.z = alpha * this.gravity.z + (1 - alpha) * gz;
      }

      // 重力ベクトルから左右の傾き角を安定算出（最大 ±0.65 rad ≒ ±37°）
      const downX = this.gravity.x * this.ySign;
      const downY = -this.gravity.y * this.ySign;
      const planarMag = Math.hypot(downX, downY);
      if (planarMag > 2.0) {
        const rawTilt = Math.atan2(downX, Math.max(1.5, downY));
        const clamped = Math.max(-0.65, Math.min(0.65, rawTilt));
        this.sensorTilt = this.sensorTilt * 0.78 + clamped * 0.22;
      }
    }

    // 線形加速度の取得（acceleration が使えない端末は ag - gravity で代替）
    let lx = 0;
    let ly = 0;
    const hasAcc =
      acc &&
      acc.x != null &&
      acc.y != null &&
      (Math.abs(acc.x) > 0.001 || Math.abs(acc.y) > 0.001 || this.hasLinearAccel);

    if (hasAcc) {
      this.hasLinearAccel = true;
      lx = acc.x || 0;
      ly = acc.y || 0;
    } else if (ag && ag.x != null && ag.y != null) {
      lx = (ag.x || 0) - this.gravity.x;
      ly = (ag.y || 0) - this.gravity.y;
    } else {
      return;
    }

    const sign = this.ySign * (this.invertY ? -1 : 1);
    const deadzone = 0.25;
    const cleanX = Math.abs(lx) < deadzone ? 0 : lx * this.ySign;
    const cleanY = Math.abs(ly) < deadzone ? 0 : ly * sign;

    // 軽い平滑化でノイズを抑えつつキレを維持
    this.sensorAx = this.sensorAx * 0.35 + cleanX * 0.65;
    this.sensorAy = this.sensorAy * 0.35 + cleanY * 0.65;
    this.lastMotionTime = now;
  }

  _bindFallbackEvents() {
    if (!this.canvas) return;
    this.canvas.addEventListener('pointerdown', this._onPointerDown);
    window.addEventListener('pointermove', this._onPointerMove);
    window.addEventListener('pointerup', this._onPointerUp);
    window.addEventListener('pointercancel', this._onPointerUp);
    window.addEventListener('keydown', this._onKeyDown);
    window.addEventListener('keyup', this._onKeyUp);
  }

  _onPointerDown(e) {
    if (this.pointer.active) return;
    this.pointer.active = true;
    this.pointer.id = e.pointerId;
    this.pointer.startX = e.clientX;
    this.pointer.startY = e.clientY;
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.vx = 0;
    this.pointer.vy = 0;
    this.pointer.offsetX = 0;
    this.pointer.offsetY = 0;
    this.pointer.lastTime = performance.now();
  }

  _onPointerMove(e) {
    if (!this.pointer.active || e.pointerId !== this.pointer.id) return;
    const now = performance.now();
    const dt = Math.max(0.008, (now - this.pointer.lastTime) / 1000);
    const dx = e.clientX - this.pointer.x;
    const dy = e.clientY - this.pointer.y;

    this.pointer.vx = this.pointer.vx * 0.3 + (dx / dt) * 0.7;
    this.pointer.vy = this.pointer.vy * 0.3 + (dy / dt) * 0.7;
    this.pointer.x = e.clientX;
    this.pointer.y = e.clientY;
    this.pointer.offsetX = Math.max(-110, Math.min(110, e.clientX - this.pointer.startX));
    this.pointer.offsetY = Math.max(-110, Math.min(110, e.clientY - this.pointer.startY));
    this.pointer.lastTime = now;
  }

  _onPointerUp(e) {
    if (!this.pointer.active || e.pointerId !== this.pointer.id) return;
    this.pointer.active = false;
    this.pointer.id = null;
    this.pointer.vx = 0;
    this.pointer.vy = 0;
    this.pointer.offsetX = 0;
    this.pointer.offsetY = 0;
  }

  _onKeyDown(e) {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    this.keys.add(e.code);
    if ((e.code === 'Space' || e.code === 'ArrowUp' || e.code === 'KeyW') && !e.repeat) {
      e.preventDefault();
      this.triggerSnap(1.0);
    }
  }

  _onKeyUp(e) {
    this.keys.delete(e.code);
  }

  /**
   * 毎フレーム呼び出して物理エンジン向けの合成入力を更新・返却する
   */
  update(dt) {
    const now = performance.now();
    const sensorFresh = this.mode !== 'touch' && now - this.lastMotionTime < 600;

    let ax = sensorFresh ? this.sensorAx * this.sensitivity : 0;
    let ay = sensorFresh ? this.sensorAy * this.sensitivity : 0;
    let tilt = sensorFresh ? this.sensorTilt : 0;

    // キーボード左右移動・傾き
    if (this.keys.has('ArrowLeft') || this.keys.has('KeyA')) {
      ax -= 10.0;
      tilt = Math.max(-0.55, tilt - 0.32);
    }
    if (this.keys.has('ArrowRight') || this.keys.has('KeyD')) {
      ax += 10.0;
      tilt = Math.min(0.55, tilt + 0.32);
    }

    // パルス減衰（ポンッと上げる・Space キー）
    ax += this.pulseAx;
    ay += this.pulseAy;
    const decay = Math.exp(-14 * dt);
    this.pulseAx *= decay;
    this.pulseAy *= decay;
    if (Math.abs(this.pulseAx) < 0.05) this.pulseAx = 0;
    if (Math.abs(this.pulseAy) < 0.05) this.pulseAy = 0;

    // ポインタードラッグ中は直接オフセットとスワイプ速度を反映
    let directOffsetX = 0;
    let directOffsetY = 0;
    let usingPointer = false;
    if (this.pointer.active) {
      usingPointer = true;
      directOffsetX = this.pointer.offsetX * 0.95;
      directOffsetY = this.pointer.offsetY * 0.95;
      // ドラッグ速度を加速度として補助反映（画面上がマイナスなので反転）
      ax += (this.pointer.vx / 48) * this.sensitivity;
      ay += (-this.pointer.vy / 42) * this.sensitivity;
      tilt = Math.max(-0.55, Math.min(0.55, (this.pointer.offsetX / 150) * 0.45));
      // ドラッグ停止時の残留速度を減衰
      this.pointer.vx *= Math.exp(-18 * dt);
      this.pointer.vy *= Math.exp(-18 * dt);
    }

    this.output.ax = Math.max(-35, Math.min(35, ax));
    this.output.ay = Math.max(-35, Math.min(35, ay));
    this.output.tilt = tilt;
    this.output.directOffsetX = directOffsetX;
    this.output.directOffsetY = directOffsetY;
    this.output.usingPointer = usingPointer;

    return this.output;
  }

  getDebugInfo() {
    return {
      status: this.status,
      mode: this.mode,
      ax: this.output.ax,
      ay: this.output.ay,
      tiltDeg: (this.output.tilt * 180) / Math.PI,
      sensitivity: this.sensitivity,
      invertY: this.invertY,
    };
  }
}
