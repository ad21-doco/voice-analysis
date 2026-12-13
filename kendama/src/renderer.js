// 2D イラスト調 けん玉 Canvas レンダラー（和モダンテイスト・高DPI対応）
import { KEN_GEOMETRY, WORLD_H, WORLD_W } from './physics.js';

export const TAMA_PALETTES = {
  red: {
    name: '朱赤',
    light: '#f56a54',
    mid: '#d93829',
    dark: '#961c12',
    band: '#fff7ea',
  },
  indigo: {
    name: '藍',
    light: '#5685bf',
    mid: '#28558a',
    dark: '#163154',
    band: '#f4f7fb',
  },
  sakura: {
    name: '桜',
    light: '#f7a8b8',
    mid: '#e57a90',
    dark: '#b44962',
    band: '#fff8fa',
  },
  natural: {
    name: '木地',
    light: '#f2cf9a',
    mid: '#d8a566',
    dark: '#a57138',
    band: '#5c361c',
  },
};

const TRICK_LABELS = {
  big_cup: '大皿！',
  small_cup: '小皿！',
  spike: 'とめけん！',
};

const OUTLINE_COLOR = '#4a2c18';

export class KendamaRenderer {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.tamaColorKey = 'red';

    // ビューポート変換情報
    this.dpr = 1;
    this.viewW = WORLD_W;
    this.viewH = WORLD_H;
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;

    // エフェクト管理
    this.impacts = [];
    this.confetti = [];
    this.popups = [];
    this.shakeTime = 0;
    this.shakeMag = 0;

    this.resize();
  }

  setTamaColor(key) {
    if (TAMA_PALETTES[key]) {
      this.tamaColorKey = key;
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    const w = Math.max(300, rect.width || window.innerWidth);
    const h = Math.max(400, rect.height || window.innerHeight);
    this.dpr = Math.min(2.5, window.devicePixelRatio || 1);

    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.viewW = w;
    this.viewH = h;

    // 論理ワールド (420x740) をアスペクト比維持で中央フィット
    this.scale = Math.min(w / WORLD_W, h / WORLD_H);
    this.offsetX = (w - WORLD_W * this.scale) * 0.5;
    this.offsetY = (h - WORLD_H * this.scale) * 0.5;
  }

  /**
   * 衝突時のイラスト調ヒットエフェクトを追加
   */
  addImpactEffect({ part, intensity, x, y }) {
    const color =
      part === 'spike' || part === 'spike_catch'
        ? '#f59e0b'
        : part === 'big_cup' || part === 'small_cup' || part === 'base_cup'
          ? '#e07a2f'
          : '#8d5b34';

    const rayCount = part === 'spike_catch' ? 8 : 5;
    const rays = [];
    const baseAngle = Math.random() * Math.PI * 2;
    for (let i = 0; i < rayCount; i++) {
      rays.push(baseAngle + (i / rayCount) * Math.PI * 2 + (Math.random() - 0.5) * 0.3);
    }

    this.impacts.push({
      x,
      y,
      color,
      intensity: Math.max(0.25, intensity),
      age: 0,
      duration: part === 'spike_catch' ? 0.38 : 0.26,
      rays,
    });

    // ごく軽い画面シェイク（iOSでも手応えを感じやすくする）
    if (intensity > 0.35) {
      this.shakeMag = Math.min(4.2, intensity * 4.2);
      this.shakeTime = 0.11;
    }
  }

  /**
   * 技成功時の紙吹雪＆技名ポップアップを追加
   */
  addTrickEffect({ trick, combo, x, y }) {
    const label = TRICK_LABELS[trick] || '成功！';
    this.popups.push({
      text: label,
      sub: combo >= 2 ? `${combo} 連続！` : '',
      x: WORLD_W * 0.5,
      y: 168,
      age: 0,
      duration: 1.35,
      isSpike: trick === 'spike',
    });

    const colors = ['#d93829', '#eab308', '#28558a', '#f472b6', '#ffffff'];
    const count = trick === 'spike' ? 28 : 18;
    for (let i = 0; i < count; i++) {
      const ang = -Math.PI * 0.5 + (Math.random() - 0.5) * Math.PI * 1.4;
      const spd = 110 + Math.random() * 210;
      this.confetti.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 40,
        size: 5 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vrot: (Math.random() - 0.5) * 10,
        color: colors[i % colors.length],
        age: 0,
        duration: 0.95 + Math.random() * 0.45,
      });
    }
  }

  updateEffects(dt) {
    for (let i = this.impacts.length - 1; i >= 0; i--) {
      this.impacts[i].age += dt;
      if (this.impacts[i].age >= this.impacts[i].duration) {
        this.impacts.splice(i, 1);
      }
    }
    for (let i = this.confetti.length - 1; i >= 0; i--) {
      const p = this.confetti[i];
      p.age += dt;
      p.vy += 460 * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      p.rot += p.vrot * dt;
      if (p.age >= p.duration) {
        this.confetti.splice(i, 1);
      }
    }
    for (let i = this.popups.length - 1; i >= 0; i--) {
      this.popups[i].age += dt;
      if (this.popups[i].age >= this.popups[i].duration) {
        this.popups.splice(i, 1);
      }
    }
    if (this.shakeTime > 0) {
      this.shakeTime = Math.max(0, this.shakeTime - dt);
    }
  }

  render(physics) {
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);

    // 1. 和紙風背景をフルスクリーン描画
    this._drawBackground(ctx);

    // 2. 論理ワールド変換（＋画面シェイク）
    let sx = 0;
    let sy = 0;
    if (this.shakeTime > 0) {
      const k = this.shakeTime / 0.11;
      sx = (Math.random() * 2 - 1) * this.shakeMag * k;
      sy = (Math.random() * 2 - 1) * this.shakeMag * k;
    }

    ctx.translate(this.offsetX + sx, this.offsetY + sy);
    ctx.scale(this.scale, this.scale);

    // 3. 床のソフトな影（けんの位置に連動）
    this._drawSoftShadow(ctx, physics.ken);

    // 4. 糸（けんより手前／奥で自然に見えるようまず描画）
    this._drawString(ctx, physics);

    // 5. けん本体（木製イラスト調）
    this._drawKen(ctx, physics.ken);

    // 6. 玉（剣先に刺さっている場合は穴がフィットして見える）
    this._drawTama(ctx, physics);

    // 7. 衝突ヒットエフェクト・紙吹雪・技名ポップアップ
    this._drawImpacts(ctx);
    this._drawConfetti(ctx);
    this._drawPopups(ctx);

    ctx.restore();
  }

  _drawBackground(ctx) {
    const w = this.viewW;
    const h = this.viewH;

    // 温かみのある生成り・和紙グラデーション
    const bgGrad = ctx.createLinearGradient(0, 0, 0, h);
    bgGrad.addColorStop(0, '#fcf7ec');
    bgGrad.addColorStop(0.55, '#f6ebd6');
    bgGrad.addColorStop(1, '#ead8b8');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, w, h);

    // さりげない青海波（せいがいは）風の淡い和柄
    ctx.save();
    ctx.strokeStyle = 'rgba(182, 146, 98, 0.13)';
    ctx.lineWidth = 1.2;
    const r = 34;
    const stepX = r * 2;
    const stepY = r * 0.85;
    for (let row = -1; row * stepY < h + r; row++) {
      const shift = (row % 2) * r;
      for (let col = -1; col * stepX < w + stepX; col++) {
        const cx = col * stepX + shift;
        const cy = row * stepY;
        ctx.beginPath();
        ctx.arc(cx, cy, r, Math.PI, 0);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(cx, cy, r * 0.62, Math.PI, 0);
        ctx.stroke();
      }
    }
    ctx.restore();

    // 周囲のやわらかい光のビネット
    const vig = ctx.createRadialGradient(
      w * 0.5,
      h * 0.42,
      Math.min(w, h) * 0.2,
      w * 0.5,
      h * 0.5,
      Math.max(w, h) * 0.72
    );
    vig.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
    vig.addColorStop(1, 'rgba(138, 96, 52, 0.12)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, w, h);
  }

  _drawSoftShadow(ctx, ken) {
    ctx.save();
    ctx.fillStyle = 'rgba(92, 60, 28, 0.10)';
    ctx.beginPath();
    ctx.ellipse(ken.x, WORLD_H - 72, 74, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawString(ctx, physics) {
    const anchor = physics.getStringAnchorWorld();
    const tama = physics.tama;
    const dx = tama.x - anchor.x;
    const dy = tama.y - anchor.y;
    const dist = Math.hypot(dx, dy);
    const slack = Math.max(0, KEN_GEOMETRY.stringLength - dist);

    // たるんでいるときは重力方向へふわりと垂れ下がる二次ベジェ曲線
    const midX = (anchor.x + tama.x) * 0.5;
    const midY = (anchor.y + tama.y) * 0.5 + slack * 0.55;

    ctx.save();
    ctx.lineCap = 'round';
    // 影ライン
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.18)';
    ctx.lineWidth = 4.2;
    ctx.beginPath();
    ctx.moveTo(anchor.x + 1.5, anchor.y + 2);
    ctx.quadraticCurveTo(midX + 1.5, midY + 2, tama.x + 1.5, tama.y + 2);
    ctx.stroke();

    // 糸本体（生成り×こげ茶のより糸風）
    ctx.strokeStyle = '#5a3b26';
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.quadraticCurveTo(midX, midY, tama.x, tama.y);
    ctx.stroke();

    // 付け根の小さな結び目
    ctx.fillStyle = '#5a3b26';
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  _drawKen(ctx, ken) {
    const g = KEN_GEOMETRY;
    const bc = g.bigCup;
    const sc = g.smallCup;

    ctx.save();
    ctx.translate(ken.x, ken.y);
    ctx.rotate(ken.angle);
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';

    // 木目グラデーション
    const woodGrad = ctx.createLinearGradient(-26, 0, 26, 0);
    woodGrad.addColorStop(0, '#f0cb92');
    woodGrad.addColorStop(0.5, '#dfb06f');
    woodGrad.addColorStop(1, '#c58f4c');

    // --- 1. 剣先〜ハンドル本体 ---
    ctx.beginPath();
    ctx.moveTo(0, g.spikeTip.y); // 剣先頂点
    ctx.lineTo(g.spikeBaseHalfW, g.spikeBaseY);
    ctx.lineTo(13, 18);
    // すべり止め手前のくびれ
    ctx.quadraticCurveTo(18, 52, 23, 66);
    ctx.lineTo(16, 72);
    ctx.lineTo(22, 98);
    // 中皿の底カーブ
    ctx.quadraticCurveTo(0, g.baseCup.y + 8, -22, 98);
    ctx.lineTo(-16, 72);
    ctx.lineTo(-23, 66);
    ctx.quadraticCurveTo(-18, 52, -13, 18);
    ctx.lineTo(-g.spikeBaseHalfW, g.spikeBaseY);
    ctx.closePath();

    ctx.fillStyle = woodGrad;
    ctx.fill();

    // 細い木目ライン（イラスト調アクセント）
    ctx.save();
    ctx.clip();
    ctx.strokeStyle = 'rgba(130, 80, 34, 0.22)';
    ctx.lineWidth = 1.6;
    for (const gx of [-11, -3, 6, 13]) {
      ctx.beginPath();
      ctx.moveTo(gx, g.spikeTip.y);
      ctx.quadraticCurveTo(gx + 3, 0, gx - 2, g.baseCup.y + 8);
      ctx.stroke();
    }
    // グリップすべり止めの影帯
    ctx.fillStyle = 'rgba(128, 76, 30, 0.16)';
    ctx.fillRect(-26, 62, 52, 10);
    ctx.restore();

    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 3.6;
    ctx.stroke();

    // 中皿の縁ライン
    ctx.beginPath();
    ctx.moveTo(-21, 97);
    ctx.quadraticCurveTo(0, 104, 21, 97);
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.45)';
    ctx.lineWidth = 2.2;
    ctx.stroke();

    // --- 2. 皿胴（中央の横ブロック） ---
    const saradoGrad = ctx.createLinearGradient(0, -44, 0, -10);
    saradoGrad.addColorStop(0, '#f1cf99');
    saradoGrad.addColorStop(1, '#c7904c');

    ctx.beginPath();
    ctx.roundRect(-34, -42, 68, 30, 9);
    ctx.fillStyle = saradoGrad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // --- 3. 大皿（左側・物理ジオメトリと完全一致） ---
    this._drawCup(ctx, bc, true);

    // --- 4. 小皿（右側・物理ジオメトリと完全一致） ---
    this._drawCup(ctx, sc, false);

    // 糸穴の小さなドット
    ctx.fillStyle = OUTLINE_COLOR;
    ctx.beginPath();
    ctx.arc(g.stringAnchor.x, g.stringAnchor.y, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // 剣先のハイライト
    ctx.strokeStyle = 'rgba(255, 248, 232, 0.55)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-2, g.spikeTip.y + 10);
    ctx.lineTo(-6, g.spikeBaseY - 4);
    ctx.stroke();

    ctx.restore();
  }

  _drawCup(ctx, cup, isBig) {
    const leftX = cup.cx - cup.halfW;
    const rightX = cup.cx + cup.halfW;
    const innerLeftX = cup.cx - cup.bottomHalfW;
    const innerRightX = cup.cx + cup.bottomHalfW;

    const grad = ctx.createLinearGradient(leftX, cup.rimY, rightX, cup.bottomY + 18);
    grad.addColorStop(0, '#f3d39f');
    grad.addColorStop(0.55, '#dca864');
    grad.addColorStop(1, '#bc8340');

    // お椀の外形
    ctx.beginPath();
    ctx.moveTo(leftX, cup.rimY);
    ctx.quadraticCurveTo(leftX + 2, cup.bottomY + 14, innerLeftX, cup.bottomY + 15);
    ctx.lineTo(innerRightX, cup.bottomY + 15);
    ctx.quadraticCurveTo(rightX - 2, cup.bottomY + 14, rightX, cup.rimY);
    // 受け口（凹みカーブ）
    ctx.quadraticCurveTo(cup.cx, cup.bottomY + 4, leftX, cup.rimY);
    ctx.closePath();

    ctx.fillStyle = grad;
    ctx.fill();
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 3.5;
    ctx.stroke();

    // お椀の内側のくぼみ陰影（玉が乗る位置を視覚的に分かりやすく）
    ctx.beginPath();
    ctx.ellipse(cup.cx, cup.rimY + 2, cup.halfW - 4, isBig ? 6.5 : 5.5, 0, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(130, 80, 32, 0.25)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(74, 44, 24, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();
  }

  _drawTama(ctx, physics) {
    const tama = physics.tama;
    const r = KEN_GEOMETRY.tamaRadius;
    const pal = TAMA_PALETTES[this.tamaColorKey] || TAMA_PALETTES.red;

    ctx.save();
    ctx.translate(tama.x, tama.y);
    ctx.rotate(tama.rot);

    // 玉の本体グラデーション
    const grad = ctx.createRadialGradient(-r * 0.32, -r * 0.34, r * 0.12, 0, 0, r);
    grad.addColorStop(0, pal.light);
    grad.addColorStop(0.58, pal.mid);
    grad.addColorStop(1, pal.dark);

    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // 白いガイド帯（回転と穴の位置が直感的に見える）
    ctx.save();
    ctx.beginPath();
    ctx.arc(0, 0, r - 1.5, 0, Math.PI * 2);
    ctx.clip();

    ctx.strokeStyle = pal.band;
    ctx.lineWidth = 5.5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.86, Math.PI * 0.25, Math.PI * 0.75);
    ctx.stroke();

    // 玉の穴（rot === 0 のとき真下）
    ctx.fillStyle = '#2d180c';
    ctx.beginPath();
    ctx.ellipse(0, r * 0.82, 8.2, 4.6, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 輪郭線
    ctx.beginPath();
    ctx.arc(0, 0, r, 0, Math.PI * 2);
    ctx.strokeStyle = OUTLINE_COLOR;
    ctx.lineWidth = 3.6;
    ctx.stroke();

    // ツヤのハイライト（回転に影響されすぎない位置に見せるため軽く逆回転）
    ctx.rotate(-tama.rot * 0.75);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.34, -r * 0.34, r * 0.26, r * 0.15, -0.55, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  _drawImpacts(ctx) {
    for (const fx of this.impacts) {
      const t = fx.age / fx.duration;
      const alpha = 1 - t;
      const radius = 10 + t * (28 + fx.intensity * 18);

      ctx.save();
      ctx.globalAlpha = alpha * 0.9;
      ctx.strokeStyle = fx.color;
      ctx.lineWidth = 2.6 * (1 - t * 0.5);

      // 波紋リング
      ctx.beginPath();
      ctx.arc(fx.x, fx.y, radius * 0.72, 0, Math.PI * 2);
      ctx.stroke();

      // イラスト調の放射ヒット線
      ctx.lineCap = 'round';
      for (const ang of fx.rays) {
        const r1 = radius * 0.6;
        const r2 = radius * (1.05 + fx.intensity * 0.35);
        ctx.beginPath();
        ctx.moveTo(fx.x + Math.cos(ang) * r1, fx.y + Math.sin(ang) * r1);
        ctx.lineTo(fx.x + Math.cos(ang) * r2, fx.y + Math.sin(ang) * r2);
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  _drawConfetti(ctx) {
    for (const p of this.confetti) {
      const t = p.age / p.duration;
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - t * t);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size * 0.5, -p.size * 0.3, p.size, p.size * 0.6);
      ctx.restore();
    }
  }

  _drawPopups(ctx) {
    for (const pop of this.popups) {
      const t = pop.age / pop.duration;
      const rise = Math.sin(Math.min(1, t * 2.5) * Math.PI * 0.5) * 26;
      const alpha = t < 0.72 ? 1 : Math.max(0, 1 - (t - 0.72) / 0.28);
      const scale = t < 0.16 ? 0.6 + (t / 0.16) * 0.52 : 1.0 + Math.sin(t * Math.PI) * 0.05;

      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pop.x, pop.y - rise);
      ctx.scale(scale, scale);

      // 和風リボン背景
      ctx.fillStyle = pop.isSpike ? '#c83e2b' : '#4a2c18';
      ctx.beginPath();
      ctx.roundRect(-84, -28, 168, 52, 26);
      ctx.fill();
      ctx.strokeStyle = '#f5d07a';
      ctx.lineWidth = 3;
      ctx.stroke();

      // 技名テキスト
      ctx.fillStyle = '#fffaf0';
      ctx.font = '800 26px "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(pop.text, 0, -1);

      if (pop.sub) {
        ctx.fillStyle = '#c83e2b';
        ctx.font = '800 16px "Hiragino Kaku Gothic ProN", "Yu Gothic", sans-serif';
        ctx.fillText(pop.sub, 0, 38);
      }

      ctx.restore();
    }
  }
}
