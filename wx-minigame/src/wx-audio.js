'use strict';

function createWxAudio(wxEnv) {
  const api = {
    enabled: true,
    ctx: null,
    init() {
      if (this.ctx) {
        try {
          if (this.ctx.state === 'suspended' && typeof this.ctx.resume === 'function') {
            this.ctx.resume();
          }
        } catch (_) {}
        return;
      }
      try {
        if (wxEnv && typeof wxEnv.createWebAudioContext === 'function') {
          this.ctx = wxEnv.createWebAudioContext();
        }
      } catch (_) {}
    },
    tone(freq, duration = 0.4, type = 'sine', peak = 0.08, delay = 0) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx || typeof this.ctx.createOscillator !== 'function') return;
      try {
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
      } catch (_) {}
    },
    select() { this.tone(660, 0.12, 'triangle', 0.05); },
    cancel() {
      this.tone(440, 0.12, 'triangle', 0.03);
      this.tone(392, 0.14, 'sine', 0.025, 0.025);
    },
    tick(i) {
      const notes = [392, 440, 493.88, 587.33, 659.25, 783.99];
      this.tone(notes[i % notes.length], 0.12, 'triangle', 0.045);
    },
    line() {
      this.tone(523.25, 0.22, 'sine', 0.045);
    },
    claim(count = 1, special = false) {
      const notes = special
        ? [523.25, 587.33, 783.99, 1046.5]
        : count >= 2
          ? [523.25, 587.33]
          : [523.25];
      notes.forEach((f, idx) => this.tone(f, count >= 2 ? 0.55 : 0.45, 'sine', 0.075, idx * 0.08));
    },
    assimilate() {
      this.tone(392, 0.15, 'sine', 0.055, 0);
      this.tone(659.25, 0.2, 'sine', 0.06, 0.06);
    },
    stamp() {
      this.tone(150, 0.16, 'sine', 0.08, 0);
    },
    finish(win = true) {
      const notes = win
        ? [392, 493.88, 587.33, 783.99, 987.77]
        : [392, 466.16, 587.33, 698.46];
      notes.forEach((f, idx) => this.tone(f, 0.9, 'sine', 0.07, idx * 0.085));
    }
  };
  return api;
}

module.exports = { createWxAudio };
