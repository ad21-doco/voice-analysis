// 2D けん玉物理シミュレーションエンジン（固定サブステップ + 糸制約 + パーツ別衝突判定）

export const WORLD_W = 420;
export const WORLD_H = 740;

/**
 * けん玉の形状定数（物理当たり判定と 2D レンダラーで完全共有）
 * けんローカル座標：原点 (0, 0) は皿胴の付け根付近、上向きが -Y
 */
export const KEN_GEOMETRY = {
  tamaRadius: 27,
  stringLength: 186,
  stringAnchor: { x: 0, y: -24 },
  homeX: WORLD_W * 0.5,
  homeY: 468,

  // 剣先（Spike）
  spikeTip: { x: 0, y: -124 },
  spikeBaseY: -46,
  spikeBaseHalfW: 11,
  spikeTipRadius: 4,

  // ハンドル軸・中皿
  shaftBottomY: 102,
  shaftTopHalfW: 11,
  shaftBottomHalfW: 21,
  baseCup: { cx: 0, y: 104, halfW: 23, depth: 8 },

  // 皿胴（横バー）
  sarado: { y: -28, halfW: 36, halfH: 15 },

  // 大皿（左側・受け口が上向き）
  bigCup: {
    cx: -58,
    rimY: -42,
    bottomY: -27,
    halfW: 31,
    bottomHalfW: 17,
    neckX: -32,
  },

  // 小皿（右側・受け口が上向き）
  smallCup: {
    cx: 56,
    rimY: -40,
    bottomY: -28,
    halfW: 25,
    bottomHalfW: 13,
    neckX: 32,
  },
};

const FIXED_DT = 1 / 120;
const GRAVITY = 1040; // 心地よい滞空時間になる重力加速度 (world units / s^2)

function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/**
 * 点 (px, py) と線分 (ax, ay)-(bx, by) の最近接点と距離を求める
 */
function closestPointOnSegment(px, py, ax, ay, bx, by) {
  const vx = bx - ax;
  const vy = by - ay;
  const wx = px - ax;
  const wy = py - ay;
  const lenSq = vx * vx + vy * vy;
  let t = 0;
  if (lenSq > 1e-6) {
    t = clamp((wx * vx + wy * vy) / lenSq, 0, 1);
  }
  const cx = ax + t * vx;
  const cy = ay + t * vy;
  const dx = px - cx;
  const dy = py - cy;
  const dist = Math.hypot(dx, dy);
  return { cx, cy, dx, dy, dist, t };
}

export class KendamaPhysics {
  constructor({ onImpact, onTrick, onStringSnap } = {}) {
    this.onImpact = onImpact || (() => {});
    this.onTrick = onTrick || (() => {});
    this.onStringSnap = onStringSnap || (() => {});

    // けんの状態
    this.ken = {
      x: KEN_GEOMETRY.homeX,
      y: KEN_GEOMETRY.homeY,
      vx: 0,
      vy: 0,
      ax: 0,
      ay: 0,
      angle: 0,
      angularVel: 0,
    };

    // 玉の状態
    this.tama = {
      x: KEN_GEOMETRY.homeX + 18,
      y: KEN_GEOMETRY.homeY + 140,
      vx: 0,
      vy: 0,
      rot: 0, // 0 のとき穴が真下を向く
      omega: 0,
    };

    // キャッチ・技判定状態
    this.spikeCaught = false;
    this.spikeDepth = 0; // 0..1 刺さり具合アニメーション
    this.spikeReleaseCooldown = 0;

    this.activeSupport = null; // 'big_cup' | 'small_cup' | 'spike' | null
    this.holdTimer = 0;
    this.lastAwardedSupport = null;
    this.leftSinceLastAward = true;

    // 記録
    this.combo = 0;
    this.bestCombo = 0;
    this.counts = { big_cup: 0, small_cup: 0, spike: 0 };

    // 固定ステップ蓄積器
    this._acc = 0;

    // 衝突セグメントをローカル座標で事前構築
    this._segments = this._buildLocalSegments();
    this.resetTama();
  }

  _buildLocalSegments() {
    const g = KEN_GEOMETRY;
    const bc = g.bigCup;
    const sc = g.smallCup;

    return [
      // 大皿のお椀（左斜め壁・底面・右斜め壁）
      {
        part: 'big_cup',
        ax: bc.cx - bc.halfW,
        ay: bc.rimY,
        bx: bc.cx - bc.bottomHalfW,
        by: bc.bottomY,
        radius: 4,
        restitution: 0.24,
        friction: 0.86,
      },
      {
        part: 'big_cup',
        ax: bc.cx - bc.bottomHalfW,
        ay: bc.bottomY,
        bx: bc.cx + bc.bottomHalfW,
        by: bc.bottomY,
        radius: 4,
        restitution: 0.2,
        friction: 0.82,
      },
      {
        part: 'big_cup',
        ax: bc.cx + bc.bottomHalfW,
        ay: bc.bottomY,
        bx: bc.cx + bc.halfW,
        by: bc.rimY,
        radius: 4,
        restitution: 0.24,
        friction: 0.86,
      },

      // 小皿のお椀（左斜め壁・底面・右斜め壁）
      {
        part: 'small_cup',
        ax: sc.cx - sc.halfW,
        ay: sc.rimY,
        bx: sc.cx - sc.bottomHalfW,
        by: sc.bottomY,
        radius: 4,
        restitution: 0.24,
        friction: 0.86,
      },
      {
        part: 'small_cup',
        ax: sc.cx - sc.bottomHalfW,
        ay: sc.bottomY,
        bx: sc.cx + sc.bottomHalfW,
        by: sc.bottomY,
        radius: 4,
        restitution: 0.2,
        friction: 0.82,
      },
      {
        part: 'small_cup',
        ax: sc.cx + sc.bottomHalfW,
        ay: sc.bottomY,
        bx: sc.cx + sc.halfW,
        by: sc.rimY,
        radius: 4,
        restitution: 0.24,
        friction: 0.86,
      },

      // 剣先（先端から皿胴上部まで）
      {
        part: 'spike',
        ax: g.spikeTip.x,
        ay: g.spikeTip.y,
        bx: 0,
        by: g.spikeBaseY,
        radius: 7,
        restitution: 0.42,
        friction: 0.94,
      },

      // 皿胴の下面・側面（大皿下面〜中央〜小皿下面）
      {
        part: 'ken_body',
        ax: bc.cx - 18,
        ay: -14,
        bx: sc.cx + 14,
        by: -14,
        radius: 11,
        restitution: 0.4,
        friction: 0.92,
      },

      // ハンドル軸
      {
        part: 'ken_body',
        ax: 0,
        ay: -12,
        bx: 0,
        by: g.shaftBottomY - 6,
        radius: 15,
        restitution: 0.42,
        friction: 0.92,
      },

      // 中皿（底面）
      {
        part: 'base_cup',
        ax: -g.baseCup.halfW + 4,
        ay: g.baseCup.y - 2,
        bx: g.baseCup.halfW - 4,
        by: g.baseCup.y - 2,
        radius: 7,
        restitution: 0.35,
        friction: 0.9,
      },
    ];
  }

  /**
   * 玉を糸でぶら下がった初期状態へリセットする
   */
  resetTama() {
    const anchor = this.getStringAnchorWorld();
    this.spikeCaught = false;
    this.spikeDepth = 0;
    this.spikeReleaseCooldown = 0;
    this.activeSupport = null;
    this.holdTimer = 0;
    this.lastAwardedSupport = null;
    this.leftSinceLastAward = true;

    this.tama.x = anchor.x + 14;
    this.tama.y = anchor.y + KEN_GEOMETRY.stringLength - 6;
    this.tama.vx = 18;
    this.tama.vy = 0;
    this.tama.rot = 0.1;
    this.tama.omega = 0;
  }

  setBestCombo(best) {
    this.bestCombo = Math.max(0, Number(best) || 0);
  }

  /**
   * けんローカル座標 -> ワールド座標
   */
  localToWorld(lx, ly) {
    const c = Math.cos(this.ken.angle);
    const s = Math.sin(this.ken.angle);
    return {
      x: this.ken.x + lx * c - ly * s,
      y: this.ken.y + lx * s + ly * c,
    };
  }

  /**
   * ワールド座標 -> けんローカル座標
   */
  worldToLocal(wx, wy) {
    const dx = wx - this.ken.x;
    const dy = wy - this.ken.y;
    const c = Math.cos(-this.ken.angle);
    const s = Math.sin(-this.ken.angle);
    return {
      x: dx * c - dy * s,
      y: dx * s + dy * c,
    };
  }

  getStringAnchorWorld() {
    return this.localToWorld(KEN_GEOMETRY.stringAnchor.x, KEN_GEOMETRY.stringAnchor.y);
  }

  /**
   * 1フレーム分の物理更新
   */
  step(frameDt, input) {
    const clampedDt = Math.min(0.05, Math.max(0, frameDt));
    this._acc += clampedDt;
    let subSteps = 0;
    const maxSubSteps = 5;

    while (this._acc >= FIXED_DT && subSteps < maxSubSteps) {
      this._substep(FIXED_DT, input);
      this._acc -= FIXED_DT;
      subSteps += 1;
    }
    if (subSteps >= maxSubSteps) {
      this._acc = 0;
    }
  }

  _substep(dt, input) {
    if (this.spikeReleaseCooldown > 0) {
      this.spikeReleaseCooldown = Math.max(0, this.spikeReleaseCooldown - dt);
    }

    // 1. けん本体を入力（センサー加速度／ドラッグ）に応じて動かす
    const prevKenVx = this.ken.vx;
    const prevKenVy = this.ken.vy;

    // 目標オフセット（センサー加速度＋ポインター直接オフセット）
    // input.ay は上が正なので、Canvas の上向き（-Y）へ変換
    const targetOffsetX = clamp(
      input.ax * 7.5 + (input.usingPointer ? input.directOffsetX : 0),
      -105,
      105
    );
    const targetOffsetY = clamp(
      -input.ay * 8.2 + (input.usingPointer ? input.directOffsetY : 0),
      -125,
      105
    );

    const targetX = KEN_GEOMETRY.homeX + targetOffsetX;
    const targetY = KEN_GEOMETRY.homeY + targetOffsetY;

    // キレのあるバネ・ダンパーでけんを追従させる
    const stiffness = input.usingPointer ? 220 : 185;
    const damping = input.usingPointer ? 24 : 21;
    const fx = (targetX - this.ken.x) * stiffness - this.ken.vx * damping;
    const fy = (targetY - this.ken.y) * stiffness - this.ken.vy * damping;

    this.ken.vx += fx * dt;
    this.ken.vy += fy * dt;
    this.ken.x += this.ken.vx * dt;
    this.ken.y += this.ken.vy * dt;

    // 画面端クランプ
    this.ken.x = clamp(this.ken.x, 95, WORLD_W - 95);
    this.ken.y = clamp(this.ken.y, 310, WORLD_H - 135);

    this.ken.ax = (this.ken.vx - prevKenVx) / dt;
    this.ken.ay = (this.ken.vy - prevKenVy) / dt;

    // 傾きのスムーズ追従
    const targetAngle = clamp(input.tilt, -0.65, 0.65);
    const angleForce = (targetAngle - this.ken.angle) * 95 - this.ken.angularVel * 14;
    this.ken.angularVel += angleForce * dt;
    this.ken.angle += this.ken.angularVel * dt;

    // 2. 剣先に刺さっている状態の処理
    if (this.spikeCaught) {
      this.spikeDepth = Math.min(1, this.spikeDepth + dt * 10);
      const seatLocalY = KEN_GEOMETRY.spikeTip.y - KEN_GEOMETRY.tamaRadius * 0.42;
      const seat = this.localToWorld(0, seatLocalY);
      this.tama.x = seat.x;
      this.tama.y = seat.y;
      this.tama.vx = this.ken.vx;
      this.tama.vy = this.ken.vy;
      // 玉の穴が剣先に揃うよう回転補間
      const diffRot = this.ken.angle - this.tama.rot;
      this.tama.rot += diffRot * Math.min(1, dt * 18);
      this.tama.omega = 0;

      // 強い上向き振り・強い加速度・大きな傾きで剣先から抜ける
      const pullOff = input.ay > 9.5 || this.ken.vy < -260 || Math.abs(this.ken.angle) > 0.58;
      if (pullOff) {
        this.spikeCaught = false;
        this.spikeReleaseCooldown = 0.28;
        this.leftSinceLastAward = true;
        this.activeSupport = null;
        this.holdTimer = 0;
        // 上へ気持ちよく飛び出す
        const launchVy = Math.min(-340, this.ken.vy * 1.4 - input.ay * 22);
        const launchVx = this.ken.vx * 0.9 + Math.sin(this.ken.angle) * 140;
        this.tama.vx = launchVx;
        this.tama.vy = launchVy;
        this.tama.omega = (Math.random() - 0.5) * 4;
      } else {
        this._updateTrickTimer(dt, 'spike');
      }
      return;
    }

    // 3. 自由運動中の玉の更新
    this.tama.vy += GRAVITY * dt;

    // 軽い空気抵抗
    const airDrag = Math.exp(-0.22 * dt);
    this.tama.vx *= airDrag;
    this.tama.vy *= airDrag;
    this.tama.omega *= Math.exp(-0.8 * dt);

    this.tama.x += this.tama.vx * dt;
    this.tama.y += this.tama.vy * dt;
    this.tama.rot += this.tama.omega * dt;

    // 4. 糸の長さ制約（PBD + 引っ張りインパルス）
    const anchor = this.getStringAnchorWorld();
    const sdx = this.tama.x - anchor.x;
    const sdy = this.tama.y - anchor.y;
    const dist = Math.hypot(sdx, sdy);
    const maxLen = KEN_GEOMETRY.stringLength;

    if (dist > maxLen && dist > 1e-4) {
      const nx = sdx / dist;
      const ny = sdy / dist;
      // 位置を糸の長さへ引き戻す
      this.tama.x = anchor.x + nx * maxLen;
      this.tama.y = anchor.y + ny * maxLen;

      // 糸の付け根に対する玉の相対速度
      const rvx = this.tama.vx - this.ken.vx;
      const rvy = this.tama.vy - this.ken.vy;
      const radialVel = rvx * nx + rvy * ny;

      if (radialVel > 0) {
        // 糸がピンと張ったときの跳ね上げ（スマホを上に振ると玉が力強く舞い上がる！）
        const tensionBounce = 0.22;
        const impulse = (1 + tensionBounce) * radialVel;
        this.tama.vx -= impulse * nx;
        this.tama.vy -= impulse * ny;

        // 上向きスナップ時はさらに自然な引き上げアシストを加える
        if (this.ken.vy < -90 && ny > 0.25) {
          const boost = Math.min(260, -this.ken.vy * 0.42);
          this.tama.vy -= boost * ny;
          this.tama.vx -= boost * nx * 0.35;
        }

        // 接線方向の回転を少し与える
        const tangentVel = -rvx * ny + rvy * nx;
        this.tama.omega += (tangentVel / KEN_GEOMETRY.tamaRadius) * 0.04;

        // 強く張ったときは微かな糸音イベント
        if (radialVel > 320) {
          this.onStringSnap(clamp((radialVel - 250) / 500, 0, 1));
        }
      }
    }

    // 5. 画面左右・上端のソフトバウンド（画面外へ消えすぎない配慮）
    const r = KEN_GEOMETRY.tamaRadius;
    if (this.tama.x < r + 4) {
      this.tama.x = r + 4;
      this.tama.vx = Math.abs(this.tama.vx) * 0.55;
    } else if (this.tama.x > WORLD_W - r - 4) {
      this.tama.x = WORLD_W - r - 4;
      this.tama.vx = -Math.abs(this.tama.vx) * 0.55;
    }
    if (this.tama.y < r + 14) {
      this.tama.y = r + 14;
      if (this.tama.vy < 0) this.tama.vy *= -0.35;
    }

    // 6. けん玉各パーツとの衝突判定（ローカル座標系で計算）
    const supportHit = this._resolveKenCollisions(dt);

    // 7. 技の保持タイマー更新
    this._updateTrickTimer(dt, supportHit);
  }

  _resolveKenCollisions(dt) {
    const localPos = this.worldToLocal(this.tama.x, this.tama.y);
    const cosA = Math.cos(this.ken.angle);
    const sinA = Math.sin(this.ken.angle);

    // けんに対する玉の相対速度（ローカル座標系）
    const rvxW = this.tama.vx - this.ken.vx;
    const rvyW = this.tama.vy - this.ken.vy;
    let rvxL = rvxW * cosA + rvyW * sinA;
    let rvyL = -rvxW * sinA + rvyW * cosA;

    const tamaR = KEN_GEOMETRY.tamaRadius;

    // まず「とめけん（剣先キャッチ）」チェック
    if (this.spikeReleaseCooldown <= 0) {
      const tip = KEN_GEOMETRY.spikeTip;
      const dxTip = localPos.x - tip.x;
      const dyTip = localPos.y - tip.y;
      const horizErr = Math.abs(dxTip);

      // 玉が剣先の上側から降りてきて、中心が合っている場合
      if (
        horizErr < 15 &&
        dyTip > -tamaR - 8 &&
        dyTip < 6 &&
        rvyL > -35 &&
        rvyL < 580
      ) {
        // 穴の向きチェック（遊びやすさ重視で ±115° 以内なら吸い込みアシスト）
        const relAngle = Math.atan2(
          Math.sin(this.tama.rot - this.ken.angle),
          Math.cos(this.tama.rot - this.ken.angle)
        );
        if (Math.abs(relAngle) < 2.0) {
          this.spikeCaught = true;
          this.spikeDepth = 0.2;
          const speed = Math.hypot(rvxL, rvyL);
          const worldTip = this.localToWorld(tip.x, tip.y);
          this.onImpact({
            part: 'spike_catch',
            speed,
            intensity: clamp(speed / 360, 0.35, 1.0),
            x: worldTip.x,
            y: worldTip.y,
            isCatch: true,
          });
          return 'spike';
        }
      }
    }

    let supportPart = null;

    // 各セグメントとの衝突解決
    for (const seg of this._segments) {
      const cp = closestPointOnSegment(localPos.x, localPos.y, seg.ax, seg.ay, seg.bx, seg.by);
      const minDist = tamaR + seg.radius;

      if (cp.dist < minDist && cp.dist > 1e-5) {
        const nx = cp.dx / cp.dist;
        const ny = cp.dy / cp.dist;
        const overlap = minDist - cp.dist;

        // 押し出し（ローカル）
        localPos.x += nx * overlap;
        localPos.y += ny * overlap;

        const vn = rvxL * nx + rvyL * ny;
        if (vn < 0) {
          const impactSpeed = -vn;
          // 低速衝突時は反発をゼロにして皿の上での微振動（カタカタ音）を防ぐ
          const restitution = impactSpeed < 85 ? 0 : seg.restitution;

          rvxL -= (1 + restitution) * vn * nx;
          rvyL -= (1 + restitution) * vn * ny;

          // 接線方向の摩擦と玉の転がり回転
          const tx = -ny;
          const ty = nx;
          const vt = rvxL * tx + rvyL * ty;
          rvxL -= vt * (1 - seg.friction) * tx;
          rvyL -= vt * (1 - seg.friction) * ty;
          this.tama.omega = this.tama.omega * 0.7 + (vt / tamaR) * 0.3;

          // 衝突イベント（しきい値以上で効果音＋ヒットエフェクト）
          if (impactSpeed > 45) {
            const worldHit = this.localToWorld(cp.cx, cp.cy);
            const isRim =
              (seg.part === 'big_cup' || seg.part === 'small_cup') &&
              (cp.t <= 0.05 || cp.t >= 0.95) &&
              ny > -0.45;
            this.onImpact({
              part: isRim ? 'rim' : seg.part,
              speed: impactSpeed,
              intensity: clamp((impactSpeed - 30) / 460, 0.12, 1.0),
              x: worldHit.x,
              y: worldHit.y,
              isCatch: false,
            });
          }
        }

        // 大皿・小皿の上面に乗っているか判定＋お椀中央への穏やかな座りアシスト
        if ((seg.part === 'big_cup' || seg.part === 'small_cup') && ny < -0.45) {
          const cup = seg.part === 'big_cup' ? KEN_GEOMETRY.bigCup : KEN_GEOMETRY.smallCup;
          const dxCup = localPos.x - cup.cx;
          if (Math.abs(dxCup) < cup.halfW * 0.88) {
            supportPart = seg.part;
            // 傾きが穏やかなときだけお椀の中央へ軽く収束させる
            if (Math.abs(this.ken.angle) < 0.35 && Math.hypot(rvxL, rvyL) < 160) {
              rvxL -= dxCup * 10 * dt;
              rvxL *= Math.exp(-6.5 * dt);
              // 穴が下向きに近いときは自然に落ち着く
              this.tama.omega *= Math.exp(-5 * dt);
            }
          }
        }
      }
    }

    // ローカル -> ワールドへ反映
    const updatedWorld = this.localToWorld(localPos.x, localPos.y);
    this.tama.x = updatedWorld.x;
    this.tama.y = updatedWorld.y;

    this.tama.vx = this.ken.vx + rvxL * cosA - rvyL * sinA;
    this.tama.vy = this.ken.vy + rvxL * sinA + rvyL * cosA;

    return supportPart;
  }

  _updateTrickTimer(dt, supportPart) {
    const relSpeed = Math.hypot(this.tama.vx - this.ken.vx, this.tama.vy - this.ken.vy);

    if (!supportPart) {
      this.activeSupport = null;
      this.holdTimer = 0;
      // 玉が皿から十分離れたら次の成功判定を有効化
      const anchor = this.getStringAnchorWorld();
      const distKen = Math.hypot(this.tama.x - anchor.x, this.tama.y - anchor.y);
      if (distKen > 90 || relSpeed > 180) {
        this.leftSinceLastAward = true;
      }
      return;
    }

    if (supportPart !== this.activeSupport) {
      this.activeSupport = supportPart;
      this.holdTimer = 0;
    }

    const stable = supportPart === 'spike' || relSpeed < 65;
    if (stable) {
      this.holdTimer += dt;
    } else {
      this.holdTimer = Math.max(0, this.holdTimer - dt * 1.5);
    }

    const requiredHold = supportPart === 'spike' ? 0.25 : 0.35;
    if (
      this.holdTimer >= requiredHold &&
      (this.leftSinceLastAward || this.lastAwardedSupport !== supportPart)
    ) {
      this.leftSinceLastAward = false;
      this.lastAwardedSupport = supportPart;
      this.combo += 1;
      if (this.combo > this.bestCombo) {
        this.bestCombo = this.combo;
      }
      if (this.counts[supportPart] != null) {
        this.counts[supportPart] += 1;
      }
      this.onTrick({
        trick: supportPart,
        combo: this.combo,
        bestCombo: this.bestCombo,
        x: this.tama.x,
        y: this.tama.y,
      });
    }
  }
}
