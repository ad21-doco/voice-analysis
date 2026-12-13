// けん玉 PWA メインコントローラー
import { KendamaAudio } from './audio.js';
import { KendamaPhysics } from './physics.js';
import { KendamaRenderer } from './renderer.js';
import { SensorController } from './sensor.js';

const STORAGE_KEY = 'kendama-pwa-state-v1';

function loadSavedState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveState(patch) {
  try {
    const current = loadSavedState();
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...current, ...patch }));
  } catch {
    // プライベートモード等では無視
  }
}

// DOM 要素取得
const canvas = document.getElementById('kendama-canvas');
const comboEl = document.getElementById('combo-value');
const bestEl = document.getElementById('best-value');
const muteBtn = document.getElementById('btn-mute');
const muteIcon = document.getElementById('mute-icon');
const resetBtn = document.getElementById('btn-reset');
const settingsBtn = document.getElementById('btn-settings');
const snapBtn = document.getElementById('btn-snap');
const hintText = document.getElementById('hint-text');

const startOverlay = document.getElementById('start-overlay');
const startSensorBtn = document.getElementById('btn-start-sensor');
const startTouchBtn = document.getElementById('btn-start-touch');
const sensorNotice = document.getElementById('sensor-notice');

const settingsModal = document.getElementById('settings-modal');
const closeSettingsBtn = document.getElementById('btn-close-settings');
const sensitivityInput = document.getElementById('input-sensitivity');
const sensitivityValue = document.getElementById('sensitivity-value');
const invertYInput = document.getElementById('input-invert-y');
const debugInput = document.getElementById('input-debug');
const modeButtons = document.querySelectorAll('.seg-btn');
const colorChips = document.querySelectorAll('.color-chip');
const installBtn = document.getElementById('btn-install');

const debugPanel = document.getElementById('debug-panel');
const dbgStatus = document.getElementById('dbg-status');
const dbgAx = document.getElementById('dbg-ax');
const dbgAy = document.getElementById('dbg-ay');
const dbgTilt = document.getElementById('dbg-tilt');
const dbgHits = document.getElementById('dbg-hits');

// モジュール初期化
const saved = loadSavedState();
const audio = new KendamaAudio();
const renderer = new KendamaRenderer(canvas);
const sensor = new SensorController(canvas);

const physics = new KendamaPhysics({
  onImpact: (event) => {
    audio.playImpact(event.part, event.intensity);
    renderer.addImpactEffect(event);
  },
  onStringSnap: (intensity) => {
    audio.playStringSnap(intensity);
  },
  onTrick: (event) => {
    audio.playSuccess(event.trick);
    renderer.addTrickEffect(event);
    updateScoreUI();
    saveState({ bestCombo: physics.bestCombo });
  },
});

// 保存済み設定の復元
if (saved.bestCombo) physics.setBestCombo(saved.bestCombo);
if (saved.sensitivity) {
  sensor.setSensitivity(saved.sensitivity);
  sensitivityInput.value = String(saved.sensitivity);
  sensitivityValue.textContent = `${Number(saved.sensitivity).toFixed(1)}x`;
}
if (saved.invertY) {
  sensor.setInvertY(true);
  invertYInput.checked = true;
}
if (saved.tamaColor) {
  renderer.setTamaColor(saved.tamaColor);
  updateColorChips(saved.tamaColor);
}
if (saved.muted) {
  audio.setMuted(true);
  muteIcon.textContent = '🔇';
}

function updateScoreUI() {
  comboEl.textContent = String(physics.combo);
  bestEl.textContent = String(physics.bestCombo);
}

function updateColorChips(activeKey) {
  colorChips.forEach((chip) => {
    chip.classList.toggle('active', chip.dataset.color === activeKey);
  });
}

function updateModeUI(mode) {
  modeButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  hintText.textContent =
    mode === 'touch'
      ? '画面をドラッグするか「ポンッと上げる」・Spaceキーで操作'
      : 'スマホを軽く上下に振るか、画面をドラッグして遊べます';
}

updateScoreUI();
updateModeUI('auto');

// --- スタートオーバーレイ操作 ---
// iOS Safari 対策：click ハンドラ内の最初の同期処理で requestPermission と audio.unlock を呼ぶ
startSensorBtn.addEventListener('click', () => {
  const permPromise = sensor.requestPermissions();
  audio.unlock();

  permPromise.then(({ granted, status }) => {
    if (granted) {
      sensor.setMode('auto');
      updateModeUI('auto');
      startOverlay.classList.add('hidden');
      audio.playImpact('big_cup', 0.45);
    } else {
      sensorNotice.classList.remove('hidden');
      sensorNotice.textContent =
        status === 'denied'
          ? 'センサーの許可が得られませんでした。画面タッチモードで遊べます。'
          : 'この端末は加速度センサーに未対応です。画面タッチモードで開始します。';
      sensor.setMode('touch');
      updateModeUI('touch');
      setTimeout(() => {
        startOverlay.classList.add('hidden');
      }, 900);
    }
  });
});

startTouchBtn.addEventListener('click', () => {
  audio.unlock();
  sensor.setMode('touch');
  updateModeUI('touch');
  startOverlay.classList.add('hidden');
  audio.playImpact('big_cup', 0.4);
});

// --- HUD ボタン ---
muteBtn.addEventListener('click', () => {
  audio.unlock();
  const next = !audio.isMuted();
  audio.setMuted(next);
  muteIcon.textContent = next ? '🔇' : '🔊';
  saveState({ muted: next });
});

resetBtn.addEventListener('click', () => {
  audio.unlock();
  physics.combo = 0;
  physics.resetTama();
  updateScoreUI();
});

snapBtn.addEventListener('click', () => {
  audio.unlock();
  sensor.triggerSnap(1.05, (Math.random() - 0.5) * 0.25);
});

window.addEventListener('keydown', (e) => {
  if (e.code === 'KeyR' && !e.repeat) {
    physics.combo = 0;
    physics.resetTama();
    updateScoreUI();
  }
});

// --- 設定モーダル ---
settingsBtn.addEventListener('click', () => {
  settingsModal.classList.remove('hidden');
});

closeSettingsBtn.addEventListener('click', () => {
  settingsModal.classList.add('hidden');
});

settingsModal.addEventListener('click', (e) => {
  if (e.target === settingsModal) {
    settingsModal.classList.add('hidden');
  }
});

sensitivityInput.addEventListener('input', () => {
  const val = Number(sensitivityInput.value);
  sensor.setSensitivity(val);
  sensitivityValue.textContent = `${val.toFixed(1)}x`;
  saveState({ sensitivity: val });
});

invertYInput.addEventListener('change', () => {
  sensor.setInvertY(invertYInput.checked);
  saveState({ invertY: invertYInput.checked });
});

debugInput.addEventListener('change', () => {
  debugPanel.classList.toggle('hidden', !debugInput.checked);
});

modeButtons.forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.mode;
    if (mode === 'auto') {
      sensor.requestPermissions().then(({ granted }) => {
        sensor.setMode(granted ? 'auto' : 'touch');
        updateModeUI(granted ? 'auto' : 'touch');
      });
    } else {
      sensor.setMode('touch');
      updateModeUI('touch');
    }
  });
});

colorChips.forEach((chip) => {
  chip.addEventListener('click', () => {
    const key = chip.dataset.color;
    renderer.setTamaColor(key);
    updateColorChips(key);
    saveState({ tamaColor: key });
  });
});

// --- PWA インストールプロンプト ---
let deferredPrompt = null;
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredPrompt = e;
  installBtn.classList.remove('hidden');
});

installBtn.addEventListener('click', async () => {
  if (!deferredPrompt) return;
  deferredPrompt.prompt();
  await deferredPrompt.userChoice;
  deferredPrompt = null;
  installBtn.classList.add('hidden');
});

// --- Service Worker 登録 ---
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {
      // ローカル非HTTPS等で失敗してもアプリ動作は継続
    });
  });
}

// --- リサイズ＆メインループ ---
window.addEventListener('resize', () => renderer.resize());

let lastTime = performance.now();
function loop(now) {
  const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
  lastTime = now;

  const input = sensor.update(dt);
  physics.step(dt, input);
  renderer.updateEffects(dt);
  renderer.render(physics);

  if (!debugPanel.classList.contains('hidden')) {
    const dbg = sensor.getDebugInfo();
    dbgStatus.textContent = dbg.status;
    dbgAx.textContent = dbg.ax.toFixed(2);
    dbgAy.textContent = dbg.ay.toFixed(2);
    dbgTilt.textContent = `${dbg.tiltDeg.toFixed(1)}°`;
    dbgHits.textContent = String(audio.impactCount);
  }

  requestAnimationFrame(loop);
}

requestAnimationFrame(loop);

// デバッグ・検証用の軽量参照
window.__kendamaDebug = { physics, audio, sensor, renderer };
