'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createWxAudio } = require('../wx-minigame/src/wx-audio.js');

function createMockWebAudioEnv() {
  const oscLog = [];
  const fakeCtx = {
    state: 'running',
    currentTime: 0,
    destination: {},
    resume() { this.state = 'running'; },
    suspend() { this.state = 'suspended'; },
    close() { this.state = 'closed'; },
    createGain() {
      return {
        gain: {
          value: 1,
          setValueAtTime(v) { this.value = v; },
          exponentialRampToValueAtTime(v) { this.value = v; },
          linearRampToValueAtTime(v) { this.value = v; },
          setTargetAtTime(v) { this.value = v; },
          cancelScheduledValues() {}
        },
        connect() {}
      };
    },
    createOscillator() {
      return {
        type: 'sine',
        frequency: {
          value: 440,
          setValueAtTime(v) { this.value = v; oscLog.push(v); },
          exponentialRampToValueAtTime(v) { this.value = v; oscLog.push(v); }
        },
        connect() {},
        start() {},
        stop() {}
      };
    }
  };
  return {
    oscLog,
    wxEnv: {
      createWebAudioContext() { return fakeCtx; },
      createInnerAudioContext() {
        return {
          src: '', loop: false, volume: 1,
          play() {}, pause() {}, stop() {}, seek() {}, destroy() {}, onError() {}
        };
      }
    }
  };
}

test('wx-audio procedural BGM starts, shifts BPM on tension (96 -> 112), pauses cleanly, and cleans up', () => {
  const { wxEnv, oscLog } = createMockWebAudioEnv();
  const audio = createWxAudio(wxEnv);

  audio.startAmbient();
  const s0 = audio.getMusicState();
  assert.equal(s0.running, true);
  assert.equal(s0.bpm, 96);
  assert.equal(s0.tense, false);

  audio.setMusicIntensity({ intense: true, tense: true });
  const s1 = audio.getMusicState();
  assert.equal(s1.tense, true);
  assert.equal(s1.intense, true);
  assert.equal(s1.bpm, 112);

  assert.doesNotThrow(() => audio.pauseMusicBeat(250));

  // Exercise all warm harmonic & Stage 2 cues
  audio.roll();
  audio.vsCountdown(0);
  audio.firstBloomChord();
  audio.line();
  audio.claim(2, true);
  audio.assimilate();
  audio.finish(true);
  assert.ok(oscLog.length > 10, 'harmonic bell/roll/chord cues should synthesize frequencies');

  audio.setEnabled(false);
  assert.equal(audio.getMusicState().running, false);

  audio.destroy();
  assert.equal(audio.getMusicState().running, false);
});
