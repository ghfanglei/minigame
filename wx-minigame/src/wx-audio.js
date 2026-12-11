'use strict';

const POOL_SIZE = 4;

// 五声音阶：Do -> Re -> Mi -> Sol -> La -> 高音 Do
const PENTATONIC_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0];
const SCALE_FREQS = [523.25, 587.33, 659.25, 783.99, 880.0, 1046.5];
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

// Procedural C-major pentatonic BGM constants
const MUSIC_BASS_PEAK = 0.026;
const MUSIC_ARP_PEAK = 0.018;
const MUSIC_MELODY_PEAK = 0.03;
const MUSIC_DUCK_GAIN = 0.45;
const CHORDS = [
  { bass: 130.81, arp: [261.63, 329.63, 392.0, 523.25], mel: [523.25, 659.25, 783.99, 1046.5] }, // C
  { bass: 110.0,  arp: [220.0, 261.63, 329.63, 440.0],  mel: [523.25, 587.33, 659.25, 880.0] },  // Am
  { bass: 174.61, arp: [261.63, 349.23, 440.0, 523.25], mel: [523.25, 659.25, 783.99, 880.0] },  // F
  { bass: 196.0,  arp: [293.66, 392.0, 493.88, 587.33], mel: [587.33, 659.25, 783.99, 1046.5] }  // G
];

function createWxAudio(wxEnv) {
  let _enabled = true;
  let _backgrounded = false;
  let _ambientWanted = false;
  let _destroyed = false;
  let _turnTriCombo = 0;

  // Dynamic music state (Stage 2)
  let _musicBpm = 96;
  let _musicTense = false;
  let _musicIntense = false;
  let _musicBus = null;
  let _musicTimer = null;
  let _musicNextTime = 0;
  let _musicStepIdx = 0;
  let _melodyCooldown = 2;
  let _musicPausedUntil = 0;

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

  function hasWebAudio() {
    if (api.ctx && typeof api.ctx.createOscillator === 'function') return true;
    return Boolean(wxEnv && typeof wxEnv.createWebAudioContext === 'function');
  }

  function ensureMusicBus() {
    api.init();
    if (!api.ctx || typeof api.ctx.createGain !== 'function') return null;
    if (!_musicBus) {
      safeCall(() => {
        _musicBus = api.ctx.createGain();
        const now = api.ctx.currentTime || 0;
        if (_musicBus.gain && typeof _musicBus.gain.setValueAtTime === 'function') {
          _musicBus.gain.setValueAtTime(0.0001, now);
        }
        _musicBus.connect(api.ctx.destination);
      });
    }
    return _musicBus;
  }

  function duckMusic(holdSec = 0.6) {
    if (!_musicBus || !api.ctx || !_musicBus.gain) return;
    safeCall(() => {
      const now = api.ctx.currentTime || 0;
      const g = _musicBus.gain;
      if (typeof g.cancelScheduledValues === 'function') g.cancelScheduledValues(now);
      if (typeof g.setTargetAtTime === 'function') {
        g.setTargetAtTime(MUSIC_DUCK_GAIN, now, 0.03);
        g.setTargetAtTime(1.0, now + holdSec, 0.18);
      } else if (typeof g.setValueAtTime === 'function') {
        g.setValueAtTime(MUSIC_DUCK_GAIN, now);
        if (typeof g.linearRampToValueAtTime === 'function') {
          g.linearRampToValueAtTime(1.0, now + holdSec + 0.2);
        }
      }
    });
  }

  function synthNote(freq, startTime, duration, peak, opts = {}) {
    if (!api.ctx || typeof api.ctx.createOscillator !== 'function') return;
    safeCall(() => {
      const ctx = api.ctx;
      const dest = opts.destination || ctx.destination;
      const masterGain = ctx.createGain();
      const attack = typeof opts.attack === 'number' ? opts.attack : 0.008;
      const safePeak = Math.max(0.0002, peak);

      masterGain.gain.setValueAtTime(0.0001, startTime);
      masterGain.gain.linearRampToValueAtTime(safePeak, startTime + attack);
      masterGain.gain.exponentialRampToValueAtTime(0.0001, startTime + Math.max(attack + 0.04, duration));

      let targetNode = masterGain;
      if (typeof ctx.createBiquadFilter === 'function') {
        const filter = ctx.createBiquadFilter();
        filter.type = 'lowpass';
        const cutoff = Math.min(5200, Math.max(600, freq * (opts.cutoffMul || 6)));
        if (filter.frequency && typeof filter.frequency.setValueAtTime === 'function') {
          filter.frequency.setValueAtTime(cutoff, startTime);
        }
        filter.connect(masterGain);
        targetNode = filter;
      }
      masterGain.connect(dest);

      const osc1 = ctx.createOscillator();
      osc1.type = opts.type || 'sine';
      osc1.frequency.setValueAtTime(freq, startTime);
      if (typeof opts.glideTo === 'number') {
        osc1.frequency.exponentialRampToValueAtTime(Math.max(40, opts.glideTo), startTime + duration * 0.75);
      }
      osc1.connect(targetNode);
      osc1.start(startTime);
      osc1.stop(startTime + duration + 0.04);

      if (opts.harmonics !== false) {
        // Gentle 2nd (0.18) and 3rd (0.06) harmonics for warm marimba/kalimba timbre
        const h2Gain = ctx.createGain();
        h2Gain.gain.setValueAtTime(0.18, startTime);
        h2Gain.connect(targetNode);
        const osc2 = ctx.createOscillator();
        osc2.type = 'sine';
        osc2.frequency.setValueAtTime(freq * 2, startTime);
        osc2.connect(h2Gain);
        osc2.start(startTime);
        osc2.stop(startTime + Math.min(duration * 0.7, duration) + 0.03);

        const h3Gain = ctx.createGain();
        h3Gain.gain.setValueAtTime(0.06, startTime);
        h3Gain.connect(targetNode);
        const osc3 = ctx.createOscillator();
        osc3.type = 'sine';
        osc3.frequency.setValueAtTime(freq * 3, startTime);
        osc3.connect(h3Gain);
        osc3.start(startTime);
        osc3.stop(startTime + Math.min(duration * 0.45, duration) + 0.03);
      }
    });
  }

  function scheduleProceduralMusic() {
    if (_destroyed || !_enabled || _backgrounded || !_ambientWanted) return;
    const bus = ensureMusicBus();
    if (!bus || !api.ctx) return;

    const now = api.ctx.currentTime || 0;
    if (_musicPausedUntil > now) return;
    if (_musicNextTime < now) _musicNextTime = now + 0.04;

    const eighthDur = 60 / Math.max(72, Math.min(132, _musicBpm)) / 2;
    const horizon = now + 1.2;

    while (_musicNextTime < horizon) {
      const bar = Math.floor(_musicStepIdx / 8) % CHORDS.length;
      const beatInBar = _musicStepIdx % 8;
      const chord = CHORDS[bar];
      const t = _musicNextTime;

      // Layer 1: Warm bass root on bar start (+ heartbeat pulse when tense)
      if (beatInBar === 0) {
        synthNote(chord.bass, t, eighthDur * 5.2, MUSIC_BASS_PEAK, {
          destination: bus,
          harmonics: false,
          attack: 0.025,
          cutoffMul: 3
        });
      } else if (_musicTense && (beatInBar === 3 || beatInBar === 6)) {
        synthNote(chord.bass * 1.0, t, eighthDur * 1.6, MUSIC_BASS_PEAK * 0.85, {
          destination: bus,
          harmonics: false,
          attack: 0.015,
          cutoffMul: 2.5
        });
      }

      // Layer 2: Flowing waterdrop 8th-note arpeggio (18% breathing rest normally, denser when tense/intense)
      const restChance = _musicTense ? 0.05 : (_musicIntense ? 0.1 : 0.18);
      const pseudoRand = Math.abs(Math.sin((_musicStepIdx + 1) * 12.9898) * 43758.5453) % 1;
      if (pseudoRand >= restChance) {
        const arpNote = chord.arp[beatInBar % chord.arp.length];
        synthNote(arpNote, t, eighthDur * 1.45, MUSIC_ARP_PEAK * (_musicIntense ? 1.15 : 1.0), {
          destination: bus,
          attack: 0.01,
          cutoffMul: 4.5
        });
      }

      // Layer 3: Cooldown-gated light high melody sparkle
      if (_melodyCooldown <= 0 && (beatInBar === 0 || beatInBar === 4 || (_musicTense && beatInBar === 2))) {
        const mIdx = (_musicStepIdx + bar) % chord.mel.length;
        synthNote(chord.mel[mIdx], t, eighthDur * 2.2, MUSIC_MELODY_PEAK, {
          destination: bus,
          attack: 0.012,
          cutoffMul: 5.5
        });
        _melodyCooldown = _musicTense ? 2 : 4;
      } else {
        _melodyCooldown = Math.max(0, _melodyCooldown - 1);
      }

      _musicStepIdx++;
      _musicNextTime += eighthDur;
    }
  }

  function startProceduralMusic() {
    const bus = ensureMusicBus();
    if (!bus || !api.ctx) return false;
    safeCall(() => {
      const now = api.ctx.currentTime || 0;
      if (bus.gain && typeof bus.gain.cancelScheduledValues === 'function') {
        bus.gain.cancelScheduledValues(now);
      }
      if (bus.gain && typeof bus.gain.setValueAtTime === 'function') {
        bus.gain.setValueAtTime(0.0001, now);
      }
      if (bus.gain && typeof bus.gain.linearRampToValueAtTime === 'function') {
        bus.gain.linearRampToValueAtTime(1.0, now + 1.5);
      }
    });
    _musicNextTime = (api.ctx.currentTime || 0) + 0.04;
    if (!_musicTimer) {
      scheduleProceduralMusic();
      _musicTimer = setInterval(scheduleProceduralMusic, 400);
      if (_musicTimer && typeof _musicTimer.unref === 'function') _musicTimer.unref();
    }
    return true;
  }

  function stopProceduralMusic() {
    if (_musicTimer) {
      clearInterval(_musicTimer);
      _musicTimer = null;
    }
    if (_musicBus && api.ctx && _musicBus.gain) {
      safeCall(() => {
        const now = api.ctx.currentTime || 0;
        if (typeof _musicBus.gain.cancelScheduledValues === 'function') {
          _musicBus.gain.cancelScheduledValues(now);
        }
        if (typeof _musicBus.gain.setValueAtTime === 'function') {
          _musicBus.gain.setValueAtTime(0.0001, now);
        }
      });
    }
  }

  function syncAmbientPlayback() {
    if (_destroyed) return;
    if (!_enabled || _backgrounded || !_ambientWanted) {
      stopProceduralMusic();
      if (ambientCtx) {
        safeCall(() => {
          if (typeof ambientCtx.pause === 'function') ambientCtx.pause();
        });
      }
      return;
    }
    if (hasWebAudio() && startProceduralMusic()) {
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
        stopProceduralMusic();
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
    setMusicIntensity(opts = {}) {
      if (!opts || typeof opts !== 'object') return;
      if (typeof opts.tense === 'boolean') _musicTense = opts.tense;
      if (typeof opts.intense === 'boolean') _musicIntense = opts.intense;
      if (typeof opts.bpm === 'number' && Number.isFinite(opts.bpm)) {
        _musicBpm = Math.max(72, Math.min(132, opts.bpm));
      } else {
        _musicBpm = (_musicIntense || _musicTense) ? 112 : 96;
      }
    },
    getMusicState() {
      return {
        bpm: _musicBpm,
        tense: _musicTense,
        intense: _musicIntense,
        running: Boolean(_musicTimer)
      };
    },
    pauseMusicBeat(ms = 320) {
      if (!this.ctx) return;
      const now = this.ctx.currentTime || 0;
      _musicPausedUntil = now + Math.max(0.05, ms / 1000);
      duckMusic(ms / 1000);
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
    bell(freq, opts = {}) {
      if (!_enabled || _backgrounded || _destroyed) return false;
      this.init();
      if (!this.ctx || typeof this.ctx.createOscillator !== 'function') return false;
      const delay = typeof opts.delay === 'number' ? opts.delay : 0;
      const duration = typeof opts.duration === 'number' ? opts.duration : 0.36;
      const peak = typeof opts.peak === 'number' ? opts.peak : 0.085;
      const now = (this.ctx.currentTime || 0) + delay;
      if (opts.duck !== false) duckMusic(0.6);
      synthNote(freq, now, duration, peak, opts);
      return true;
    },
    tone(freq, duration = 0.4, type = 'sine', peak = 0.08, delay = 0) {
      this.bell(freq, { duration, type, peak, delay, harmonics: false, duck: false });
    },
    select() {
      if (hasWebAudio() && this.bell(1400, { duration: 0.09, peak: 0.045, glideTo: 1148, harmonics: false, duck: false })) return;
      playPooledSfx(SFX_SRCS.select, 0.55);
    },
    cancel() {
      if (hasWebAudio() && this.bell(659.25, { duration: 0.12, peak: 0.04, duck: false })) {
        this.bell(523.25, { duration: 0.16, peak: 0.035, delay: 0.045, duck: false });
        return;
      }
      playPooledSfx(SFX_SRCS.cancel, 0.48);
    },
    roll() {
      if (hasWebAudio()) {
        const offsets = [0, 0.05, 0.12, 0.215];
        const freqs = [460, 420, 385, 355];
        offsets.forEach((delay, idx) => {
          this.bell(freqs[idx], { duration: 0.07, peak: 0.048, attack: 0.004, delay, cutoffMul: 3, duck: false });
        });
        return;
      }
      playPooledSfx(SFX_SRCS.select, 0.48);
    },
    tick(i) {
      const idx = Math.abs(Math.floor(Number(i) || 0)) % SCALE_FREQS.length;
      if (hasWebAudio() && this.bell(SCALE_FREQS[idx], { duration: 0.14, peak: 0.055, duck: false })) return;
      playPooledSfx(PENTATONIC_SRCS[idx % PENTATONIC_SRCS.length], 0.46);
    },
    vsCountdown(step) {
      const freq = step === 0 ? 783.99 : (step === 1 ? 659.25 : 523.25);
      if (hasWebAudio() && this.bell(freq, { duration: step === 0 ? 0.34 : 0.18, peak: step === 0 ? 0.08 : 0.055, duck: true })) return;
      playPooledSfx(PENTATONIC_SRCS[step === 0 ? 3 : 0], 0.58);
    },
    roomJoinChime() {
      if (hasWebAudio() && this.bell(659.25, { duration: 0.26, peak: 0.07 })) {
        this.bell(783.99, { duration: 0.34, peak: 0.075, delay: 0.09 });
        return;
      }
      playPooledSfx(PENTATONIC_SRCS[2], 0.62);
      scheduleTimer(() => playPooledSfx(PENTATONIC_SRCS[3], 0.68), 90);
    },
    firstBloomChord() {
      if (hasWebAudio()) {
        [523.25, 659.25, 783.99].forEach((f, idx) => {
          this.bell(f, { duration: 0.52, peak: 0.075, delay: idx * 0.075 });
        });
        return;
      }
      playPooledSfx(PENTATONIC_SRCS[0], 0.65);
    },
    line() {
      if (hasWebAudio() && this.bell(SCALE_FREQS[0], { duration: 0.22, peak: 0.06 })) return;
      playPooledSfx(SFX_SRCS.line, 0.52);
    },
    claim(count = 1, special = false) {
      const triCount = Math.max(1, Math.floor(Number(count) || 1));
      const vol = special ? 0.85 : 0.74;
      const useSynth = hasWebAudio();
      const maxSteps = useSynth ? SCALE_FREQS.length : PENTATONIC_SRCS.length;
      for (let i = 0; i < triCount; i++) {
        _turnTriCombo = Math.min(maxSteps, _turnTriCombo + 1);
        const stepIdx = _turnTriCombo - 1;
        if (useSynth) {
          this.bell(SCALE_FREQS[stepIdx], {
            duration: triCount >= 2 || special ? 0.5 : 0.38,
            peak: special ? 0.095 : 0.08,
            delay: i * 0.07
          });
        } else {
          const delayMs = i * 95;
          const playStep = () => playPooledSfx(PENTATONIC_SRCS[stepIdx], vol);
          if (delayMs === 0) playStep();
          else scheduleTimer(playStep, delayMs);
        }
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
      if (hasWebAudio() && this.bell(587.33, { duration: 0.16, peak: 0.07, glideTo: 659.25 })) {
        this.bell(880.0, { duration: 0.28, peak: 0.08, delay: 0.065 });
        return;
      }
      playPooledSfx(SFX_SRCS.assimilate, 0.78);
    },
    stamp() {
      if (hasWebAudio() && this.bell(180, { duration: 0.16, peak: 0.1, glideTo: 110, harmonics: false, cutoffMul: 2.5 })) return;
      playPooledSfx(SFX_SRCS.stamp, 0.82);
    },
    finish(win = true) {
      if (hasWebAudio()) {
        const notes = win ? [523.25, 659.25, 783.99] : [659.25, 523.25];
        notes.forEach((f, idx) => {
          this.bell(f, { duration: 0.65, peak: 0.082, delay: idx * 0.09 });
        });
        return;
      }
      const src = win ? SFX_SRCS.finishWin : SFX_SRCS.finishLose;
      playPooledSfx(src, 0.72);
    },
    destroy() {
      stopMusic();
      musicBus = null;
      _destroyed = true;
      clearScheduledTimers();
      stopProceduralMusic();
      _musicBus = null;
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
  SFX_SRCS,
  MUSIC_BASS_PEAK,
  MUSIC_ARP_PEAK,
  MUSIC_MELODY_PEAK,
  MUSIC_DUCK_GAIN
};
