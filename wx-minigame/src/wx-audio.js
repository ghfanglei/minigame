'use strict';

const POOL_SIZE = 4;

// 五声音阶：Do -> Re -> Mi -> Sol -> La
const PENTATONIC_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0];
const PENTATONIC_SRCS = [
  'assets/audio/pentatonic_1.mp3',
  'assets/audio/pentatonic_2.mp3',
  'assets/audio/pentatonic_3.mp3',
  'assets/audio/pentatonic_4.mp3',
  'assets/audio/pentatonic_5.mp3'
];

const SFX_SRCS = {
  select: 'assets/audio/select.mp3',
  cancel: 'assets/audio/cancel.mp3',
  line: 'assets/audio/line.mp3',
  assimilate: 'assets/audio/assimilate.mp3',
  stamp: 'assets/audio/stamp.mp3',
  finishWin: 'assets/audio/finish_win.mp3',
  finishLose: 'assets/audio/finish_lose.mp3',
  ambient: 'assets/audio/ambient.mp3'
};

function createWxAudio(wxEnv) {
  let _enabled = true;
  let _backgrounded = false;
  let _ambientWanted = false;
  let _destroyed = false;
  let _turnTriCombo = 0;

  const sfxPool = [];
  let poolCursor = 0;
  let ambientCtx = null;
  const scheduledTimers = new Set();

  function safeCall(fn) {
    try {
      return fn();
    } catch (_) {
      return undefined;
    }
  }

  function scheduleTimer(fn, delayMs) {
    const id = setTimeout(() => {
      scheduledTimers.delete(id);
      if (!_destroyed) safeCall(fn);
    }, delayMs);
    scheduledTimers.add(id);
    return id;
  }

  function clearScheduledTimers() {
    for (const id of scheduledTimers) clearTimeout(id);
    scheduledTimers.clear();
  }

  function createManagedInnerAudio(opts = {}) {
    if (!wxEnv || typeof wxEnv.createInnerAudioContext !== 'function') return null;
    return safeCall(() => {
      const inst = wxEnv.createInnerAudioContext();
      if (!inst) return null;
      if (typeof inst.onError === 'function') {
        inst.onError(() => {});
      }
      if (typeof opts.loop === 'boolean') inst.loop = opts.loop;
      if (typeof opts.volume === 'number') inst.volume = opts.volume;
      return inst;
    }) || null;
  }

  function ensurePool() {
    if (_destroyed || !wxEnv || typeof wxEnv.createInnerAudioContext !== 'function') return false;
    while (sfxPool.length < POOL_SIZE) {
      const inst = createManagedInnerAudio({ loop: false, volume: 0.72 });
      if (!inst) break;
      sfxPool.push(inst);
    }
    return sfxPool.length > 0;
  }

  function ensureAmbient() {
    if (_destroyed) return null;
    if (ambientCtx) return ambientCtx;
    ambientCtx = createManagedInnerAudio({ loop: true, volume: 0.22 });
    if (ambientCtx) {
      safeCall(() => { ambientCtx.src = SFX_SRCS.ambient; });
    }
    return ambientCtx;
  }

  function playPooledSfx(src, volume = 0.72) {
    if (!_enabled || _backgrounded || _destroyed) return false;
    if (!ensurePool()) return false;
    const inst = sfxPool[poolCursor % sfxPool.length];
    poolCursor = (poolCursor + 1) % sfxPool.length;
    if (!inst) return false;
    safeCall(() => {
      if (typeof inst.stop === 'function') inst.stop();
      inst.volume = volume;
      inst.src = src;
      if (typeof inst.play === 'function') inst.play();
    });
    return true;
  }

  function syncAmbientPlayback() {
    if (_destroyed) return;
    if (!_enabled || _backgrounded || !_ambientWanted) {
      if (ambientCtx) {
        safeCall(() => {
          if (typeof ambientCtx.pause === 'function') ambientCtx.pause();
        });
      }
      return;
    }
    const amb = ensureAmbient();
    if (amb) {
      safeCall(() => {
        amb.loop = true;
        amb.volume = 0.22;
        if (!amb.src) amb.src = SFX_SRCS.ambient;
        if (typeof amb.play === 'function') amb.play();
      });
    }
  }

  const api = {
    ctx: null,
    get enabled() {
      return _enabled;
    },
    set enabled(val) {
      _enabled = Boolean(val);
      if (!_enabled) {
        clearScheduledTimers();
        for (const inst of sfxPool) {
          safeCall(() => {
            if (typeof inst.stop === 'function') inst.stop();
          });
        }
      }
      syncAmbientPlayback();
    },
    setEnabled(val) {
      this.enabled = val;
    },
    init() {
      if (_destroyed) return;
      ensurePool();
      if (this.ctx) {
        safeCall(() => {
          if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
            this.ctx.resume();
          }
        });
        return;
      }
      safeCall(() => {
        if (wxEnv && typeof wxEnv.createWebAudioContext === 'function') {
          this.ctx = wxEnv.createWebAudioContext();
        }
      });
    },
    startAmbient() {
      if (_destroyed) return;
      _ambientWanted = true;
      syncAmbientPlayback();
    },
    stopAmbient() {
      _ambientWanted = false;
      syncAmbientPlayback();
    },
    onHide() {
      _backgrounded = true;
      clearScheduledTimers();
      syncAmbientPlayback();
      for (const inst of sfxPool) {
        safeCall(() => {
          if (typeof inst.stop === 'function') inst.stop();
        });
      }
      if (this.ctx && typeof this.ctx.suspend === 'function') {
        safeCall(() => this.ctx.suspend());
      }
    },
    onShow() {
      _backgrounded = false;
      if (this.ctx && this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
        safeCall(() => this.ctx.resume());
      }
      syncAmbientPlayback();
    },
    resetTurnCombo() {
      _turnTriCombo = 0;
    },
    getTurnCombo() {
      return _turnTriCombo;
    },
    getPoolSize() {
      return sfxPool.length;
    },
    tone(freq, duration = 0.4, type = 'sine', peak = 0.08, delay = 0) {
      if (!_enabled || _backgrounded || _destroyed) return;
      this.init();
      if (!this.ctx || typeof this.ctx.createOscillator !== 'function') return;
      safeCall(() => {
        const now = (this.ctx.currentTime || 0) + delay;
        const osc = this.ctx.createOscillator();
        const gain = this.ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, now);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(peak, now + 0.015);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
        osc.connect(gain);
        gain.connect(this.ctx.destination);
        osc.start(now);
        osc.stop(now + duration + 0.04);
      });
    },
    select() {
      if (!playPooledSfx(SFX_SRCS.select, 0.55)) {
        this.tone(660, 0.12, 'triangle', 0.05);
      }
    },
    cancel() {
      if (!playPooledSfx(SFX_SRCS.cancel, 0.48)) {
        this.tone(440, 0.12, 'triangle', 0.03);
        this.tone(392, 0.14, 'sine', 0.025, 0.025);
      }
    },
    tick(i) {
      const idx = Math.abs(Math.floor(Number(i) || 0)) % PENTATONIC_SRCS.length;
      if (!playPooledSfx(PENTATONIC_SRCS[idx], 0.46)) {
        this.tone(PENTATONIC_FREQS[idx], 0.12, 'triangle', 0.045);
      }
    },
    roomJoinChime() {
      // Reuse existing pentatonic assets: Mi (index 2) -> 90ms -> Sol (index 3)
      const playNote = (idx, vol) => {
        if (!playPooledSfx(PENTATONIC_SRCS[idx], vol)) {
          this.tone(PENTATONIC_FREQS[idx], 0.24, 'sine', 0.065, 0);
        }
      };
      playNote(2, 0.62);
      scheduleTimer(() => playNote(3, 0.68), 90);
    },
    line() {
      if (!playPooledSfx(SFX_SRCS.line, 0.52)) {
        this.tone(523.25, 0.22, 'sine', 0.045);
      }
    },
    claim(count = 1, special = false) {
      const triCount = Math.max(1, Math.floor(Number(count) || 1));
      const vol = special ? 0.85 : 0.74;
      for (let i = 0; i < triCount; i++) {
        _turnTriCombo = Math.min(PENTATONIC_SRCS.length, _turnTriCombo + 1);
        const stepIdx = _turnTriCombo - 1;
        const delayMs = i * 95;
        const playStep = () => {
          if (!playPooledSfx(PENTATONIC_SRCS[stepIdx], vol)) {
            this.tone(PENTATONIC_FREQS[stepIdx], triCount >= 2 ? 0.5 : 0.42, 'sine', 0.075, 0);
          }
        };
        if (delayMs === 0) playStep();
        else scheduleTimer(playStep, delayMs);
      }
    },
    assimilate() {
      if (!playPooledSfx(SFX_SRCS.assimilate, 0.78)) {
        this.tone(360, 0.12, 'sine', 0.055, 0);
        this.tone(660, 0.18, 'sine', 0.06, 0.055);
      }
    },
    stamp() {
      if (!playPooledSfx(SFX_SRCS.stamp, 0.82)) {
        this.tone(150, 0.16, 'sine', 0.08, 0);
      }
    },
    finish(win = true) {
      const src = win ? SFX_SRCS.finishWin : SFX_SRCS.finishLose;
      if (!playPooledSfx(src, 0.72)) {
        const notes = win ? PENTATONIC_FREQS : [392, 440, 523.25, 587.33];
        notes.forEach((f, idx) => this.tone(f, 0.75, 'sine', 0.07, idx * 0.085));
      }
    },
    destroy() {
      _destroyed = true;
      clearScheduledTimers();
      for (const inst of sfxPool) {
        safeCall(() => {
          if (typeof inst.stop === 'function') inst.stop();
          if (typeof inst.destroy === 'function') inst.destroy();
        });
      }
      sfxPool.length = 0;
      if (ambientCtx) {
        safeCall(() => {
          if (typeof ambientCtx.stop === 'function') ambientCtx.stop();
          if (typeof ambientCtx.destroy === 'function') ambientCtx.destroy();
        });
        ambientCtx = null;
      }
      if (this.ctx && typeof this.ctx.close === 'function') {
        safeCall(() => this.ctx.close());
      }
      this.ctx = null;
    }
  };
  return api;
}

module.exports = {
  createWxAudio,
  POOL_SIZE,
  PENTATONIC_FREQS,
  PENTATONIC_SRCS,
  SFX_SRCS
};
