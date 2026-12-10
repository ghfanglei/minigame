'use strict';

const POOL_SIZE = 4;

// 五声音阶：Do -> Re -> Mi -> Sol -> La
const PENTATONIC_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0];
const SCALE_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5]; // C5 D5 E5 G5 A5 C6
const PENTATONIC_SRCS = [
  'assets/audio/pentatonic_1.mp3',
  'assets/audio/pentatonic_2.mp3',
  'assets/audio/pentatonic_3.mp3',
  'assets/audio/pentatonic_4.mp3',
  'assets/audio/pentatonic_5.mp3'
];

// ===== 背景音乐(代码合成):C 大调五声音阶,轻快优雅,留白 =====
const MUSIC_BPM = 96;
const MUSIC_BAR = (60 / MUSIC_BPM) * 4;      // 一小节秒数
const MUSIC_LOOKAHEAD = 1.2;                  // 预排时长(秒)
const MUSIC_BASS_PEAK = 0.026;                // 低音垫音量
const MUSIC_ARP_PEAK = 0.018;                 // 琶音基准音量
const MUSIC_MELODY_PEAK = 0.03;               // 旋律点缀音量
const MUSIC_MELODY_CHANCE = 0.4;              // 每小节出现旋律的概率
const MUSIC_REST_CHANCE = 0.18;               // 琶音留白概率
const MUSIC_DUCK_GAIN = 0.45;                 // 音效出现时背景压低到的倍数
// C - Am - F - G
const MUSIC_CHORDS = [
  { root: 261.63, pool: [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5] },
  { root: 220.0, pool: [440.0, 523.25, 587.33, 659.25, 783.99, 880.0] },
  { root: 174.61, pool: [523.25, 587.33, 698.46, 783.99, 880.0, 1046.5] },
  { root: 196.0, pool: [493.88, 587.33, 659.25, 783.99, 987.77, 1174.66] }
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
  let musicBus = null;
  let musicTimer = null;
  let musicNextBar = 0;
  let musicBarIdx = 0;
  let musicArpIdx = 2;
  let musicMelodyCooldown = 0;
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

  function getMusicBus() {
    const c = api.ctx;
    if (!c || typeof c.createGain !== 'function') return null;
    if (!musicBus) {
      musicBus = c.createGain();
      musicBus.gain.value = 1;
      musicBus.connect(c.destination);
    }
    return musicBus;
  }

  function scheduleMusicBar(t0) {
    const chord = MUSIC_CHORDS[musicBarIdx % MUSIC_CHORDS.length];
    const beat = 60 / MUSIC_BPM;
    const eighth = beat / 2;
    musicBarIdx++;
    api.bell(chord.root, { at: t0, dur: MUSIC_BAR * 0.9, peak: MUSIC_BASS_PEAK, partials: [[1, 1], [2, 0.12]], music: true });
    const pool = chord.pool;
    for (let i = 0; i < 8; i++) {
      if (Math.random() < MUSIC_REST_CHANCE) continue;
      const step = [1, 1, -1, 2, 1, -2][Math.floor(Math.random() * 6)];
      musicArpIdx += step;
      if (musicArpIdx < 0) musicArpIdx = 1;
      if (musicArpIdx >= pool.length) musicArpIdx = pool.length - 2;
      const accent = i % 2 === 0 ? 1 : 0.75;
      api.bell(pool[musicArpIdx], {
        at: t0 + i * eighth, dur: 0.5,
        peak: MUSIC_ARP_PEAK * accent * (0.8 + Math.random() * 0.4), music: true
      });
    }
    if (musicMelodyCooldown > 0) {
      musicMelodyCooldown--;
    } else if (Math.random() < MUSIC_MELODY_CHANCE) {
      const len = 3 + Math.floor(Math.random() * 2);
      let idx = 1 + Math.floor(Math.random() * (pool.length - 2));
      const start = Math.floor(Math.random() * 3) * beat * 0.5 + beat;
      for (let i = 0; i < len; i++) {
        api.bell(pool[idx], { at: t0 + start + i * beat * 0.75, dur: 0.8, peak: MUSIC_MELODY_PEAK, music: true });
        idx = Math.max(0, Math.min(pool.length - 1, idx + [-1, 1, 1, -2, 2][Math.floor(Math.random() * 5)]));
      }
      musicMelodyCooldown = 2;
    }
  }

  function musicTick() {
    const c = api.ctx;
    if (!c || _destroyed) return;
    safeCall(() => {
      const now = c.currentTime || 0;
      if (musicNextBar < now) musicNextBar = now + 0.05;
      while (musicNextBar < now + MUSIC_LOOKAHEAD) {
        scheduleMusicBar(musicNextBar);
        musicNextBar += MUSIC_BAR;
      }
    });
  }

  function stopMusic() {
    if (musicTimer) { clearInterval(musicTimer); musicTimer = null; }
    if (musicBus) {
      safeCall(() => {
        const g = musicBus.gain;
        const now = api.ctx.currentTime || 0;
        if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(now);
        g.setValueAtTime(0, now); // 立即静音已排队的音符
      });
    }
  }

  function startMusic() {
    if (musicTimer) return true;
    if (!api.canSynth()) return false;
    const bus = getMusicBus();
    if (!bus) return false;
    safeCall(() => {
      const now = api.ctx.currentTime || 0;
      if (typeof bus.gain.cancelScheduledValues === 'function') bus.gain.cancelScheduledValues(now);
      bus.gain.setValueAtTime(0.0001, now);
      bus.gain.exponentialRampToValueAtTime(1, now + 1.5); // 1.5 秒淡入
      musicNextBar = now + 0.1;
    });
    musicTimer = setInterval(musicTick, 400);
    musicTick();
    return true;
  }

  function duckMusic() {
    if (!musicTimer || !musicBus) return;
    safeCall(() => {
      const g = musicBus.gain;
      const now = api.ctx.currentTime || 0;
      if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(now);
      g.setTargetAtTime(MUSIC_DUCK_GAIN, now, 0.04);
      g.setTargetAtTime(1, now + 0.6, 0.35);
    });
  }

  function syncAmbientPlayback() {
    if (_destroyed) return;
    if (!_enabled || _backgrounded || !_ambientWanted) {
      stopMusic();
      if (ambientCtx) {
        safeCall(() => {
          if (typeof ambientCtx.pause === 'function') ambientCtx.pause();
        });
      }
      return;
    }
    if (startMusic()) {
      if (ambientCtx) safeCall(() => { if (typeof ambientCtx.pause === 'function') ambientCtx.pause(); });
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
    canSynth() {
      if (!_enabled || _backgrounded || _destroyed) return false;
      this.init();
      const c = this.ctx;
      return Boolean(c && typeof c.createOscillator === 'function' && typeof c.createGain === 'function' && c.destination);
    },
    // 暖音:基频 + 极轻泛音,指数衰减,低通柔化(木琴/卡林巴/水滴)
    bell(freq, opts = {}) {
      if (!this.canSynth()) return false;
      const dur = opts.dur || 0.5;
      const peak = opts.peak || 0.07;
      const delay = opts.delay || 0;
      const glide = opts.glide || 0;
      const partials = opts.partials || [[1, 1], [2, 0.18], [3, 0.06]];
      if (!opts.music) duckMusic();
      return Boolean(safeCall(() => {
        const c = this.ctx;
        const t0 = opts.at !== undefined ? opts.at : (c.currentTime || 0) + delay;
        const dest = opts.music ? (getMusicBus() || c.destination) : c.destination;
        const master = c.createGain();
        let out = master;
        if (typeof c.createBiquadFilter === 'function') {
          const lp = c.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.value = Math.min(5200, freq * 6);
          master.connect(lp);
          lp.connect(dest);
          out = lp;
        } else {
          master.connect(dest);
        }
        master.gain.setValueAtTime(0.0001, t0);
        master.gain.exponentialRampToValueAtTime(peak, t0 + 0.008);
        master.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
        for (const [mul, amp] of partials) {
          const osc = c.createOscillator();
          const g = c.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(freq * mul, t0);
          if (glide) osc.frequency.exponentialRampToValueAtTime(Math.max(40, freq * mul * glide), t0 + dur * 0.6);
          g.gain.value = amp;
          osc.connect(g);
          g.connect(master);
          osc.start(t0);
          osc.stop(t0 + dur + 0.05);
        }
        return out;
      }));
    },
    // 兼容旧接口:作为兜底的简单音
    tone(freq, duration = 0.4, type = 'sine', peak = 0.08, delay = 0) {
      this.bell(freq, { dur: duration, peak, delay });
    },
    select() {
      if (this.bell(1400, { dur: 0.16, peak: 0.05, glide: 0.82, partials: [[1, 1], [2, 0.1]] })) return;
      playPooledSfx(SFX_SRCS.select, 0.55);
    },
    cancel() {
      if (this.bell(659.25, { dur: 0.16, peak: 0.035 }) | this.bell(523.25, { dur: 0.22, peak: 0.03, delay: 0.07 })) return;
      playPooledSfx(SFX_SRCS.cancel, 0.48);
    },
    tick(i) {
      const idx = Math.abs(Math.floor(Number(i) || 0)) % SCALE_FREQS.length;
      if (this.bell(SCALE_FREQS[idx], { dur: 0.3, peak: 0.05 })) return;
      playPooledSfx(PENTATONIC_SRCS[Math.min(idx, PENTATONIC_SRCS.length - 1)], 0.46);
    },
    roll() {
      // 轻木粒滚动:3~4 声渐慢
      const gaps = [0, 0.05, 0.12, 0.215, 0.345];
      const freqs = [880, 784, 740, 659, 622];
      let ok = false;
      const n = 4;
      for (let i = 0; i < n; i++) {
        ok = this.bell(freqs[i], { dur: 0.07, peak: 0.04 - i * 0.004, delay: gaps[i], partials: [[1, 1], [2.4, 0.25]] }) || ok;
      }
      if (!ok) playPooledSfx(SFX_SRCS.select, 0.5);
    },
    roomJoinChime() {
      if (this.bell(SCALE_FREQS[2], { dur: 0.5, peak: 0.06 }) | this.bell(SCALE_FREQS[3], { dur: 0.6, peak: 0.065, delay: 0.09 })) return;
      playPooledSfx(PENTATONIC_SRCS[2], 0.62);
      scheduleTimer(() => playPooledSfx(PENTATONIC_SRCS[3], 0.68), 90);
    },
    line() {
      if (this.bell(SCALE_FREQS[0], { dur: 0.32, peak: 0.055 })) return;
      playPooledSfx(SFX_SRCS.line, 0.52);
    },
    claim(count = 1, special = false) {
      const triCount = Math.max(1, Math.floor(Number(count) || 1));
      const peak = special ? 0.085 : 0.07;
      for (let i = 0; i < triCount; i++) {
        _turnTriCombo = Math.min(SCALE_FREQS.length, _turnTriCombo + 1);
        const stepIdx = _turnTriCombo - 1;
        // 风铃连击:同一笔多个三角形错峰 70ms
        if (this.bell(SCALE_FREQS[stepIdx], { dur: triCount >= 2 ? 0.6 : 0.5, peak, delay: i * 0.07 })) continue;
        const pooled = PENTATONIC_SRCS[Math.min(stepIdx, PENTATONIC_SRCS.length - 1)];
        const play = () => playPooledSfx(pooled, special ? 0.85 : 0.74);
        if (i === 0) play(); else scheduleTimer(play, i * 70);
      }
    },
    firstBloomChord() {
      const notes = [SCALE_FREQS[0], SCALE_FREQS[2], SCALE_FREQS[3], SCALE_FREQS[5]];
      let ok = false;
      notes.forEach((f, i) => {
        ok = this.bell(f, { dur: 0.95, peak: 0.065 - i * 0.008, delay: i * 0.055 }) || ok;
      });
      if (ok) return;
      [0, 2, 3].forEach((idx, i) => {
        const play = () => playPooledSfx(PENTATONIC_SRCS[idx], 0.68 - i * 0.06);
        if (i === 0) play(); else scheduleTimer(play, i * 55);
      });
    },
    assimilate() {
      if (this.bell(493.88, { dur: 0.2, peak: 0.05 }) | this.bell(739.99, { dur: 0.32, peak: 0.055, delay: 0.06, glide: 1.03 })) return;
      playPooledSfx(SFX_SRCS.assimilate, 0.78);
    },
    stamp() {
      if (this.bell(180, { dur: 0.22, peak: 0.1, glide: 0.8, partials: [[1, 1], [2, 0.3], [3.1, 0.08]] })) return;
      playPooledSfx(SFX_SRCS.stamp, 0.82);
    },
    finish(win = true) {
      // 胜:C5-E5-G5 暖和弦上行琶音;负:柔和下行两音
      const notes = win ? [SCALE_FREQS[0], SCALE_FREQS[2], SCALE_FREQS[3]] : [SCALE_FREQS[2], SCALE_FREQS[0]];
      let ok = false;
      notes.forEach((f, i) => {
        ok = this.bell(f, { dur: win ? 1.1 : 0.7, peak: win ? 0.07 : 0.045, delay: i * (win ? 0.09 : 0.14) }) || ok;
      });
      if (!ok) playPooledSfx(win ? SFX_SRCS.finishWin : SFX_SRCS.finishLose, 0.72);
    },
    destroy() {
      stopMusic();
      musicBus = null;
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
  SCALE_FREQS,
  PENTATONIC_SRCS,
  SFX_SRCS
};
