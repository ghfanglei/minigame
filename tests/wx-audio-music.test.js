'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createWxAudio } = require('../wx-minigame/src/wx-audio.js');

function createMockWebAudio() {
  const state = { oscStarts: [], busGainZeroed: false, closed: false, time: 0 };
  const param = () => ({
    value: 1,
    setValueAtTime(v) { if (v === 0) state.busGainZeroed = true; },
    exponentialRampToValueAtTime() {},
    cancelScheduledValues() {},
    setTargetAtTime() {}
  });
  const ctx = {
    get currentTime() { return state.time; },
    destination: {},
    createGain() { return { gain: param(), connect() {} }; },
    createBiquadFilter() { return { type: '', frequency: { value: 0 }, connect() {} }; },
    createOscillator() {
      return { type: '', frequency: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {}, start(t) { state.oscStarts.push(t); }, stop() {} };
    },
    suspend() {}, resume() {}, close() { state.closed = true; }
  };
  return { ctx, state };
}

function mkEnv(webaudio) {
  const played = [];
  return {
    played,
    createInnerAudioContext() {
      return { onError() {}, play() { played.push(this.src); }, pause() {}, stop() {}, destroy() {} };
    },
    createWebAudioContext: webaudio ? () => webaudio.ctx : undefined
  };
}

test('synth ambient music schedules notes, mutes instantly and cleans up', async () => {
  const wa = createMockWebAudio();
  const env = mkEnv(wa);
  const audio = createWxAudio(env);
  audio.startAmbient();
  assert.ok(wa.state.oscStarts.length > 8, 'first bar must be scheduled immediately');
  assert.equal(env.played.filter((s) => /ambient/.test(s)).length, 0, 'mp3 must not play when synth works');

  const before = wa.state.oscStarts.length;
  wa.state.time += 2.6;
  await new Promise((r) => setTimeout(r, 450));
  assert.ok(wa.state.oscStarts.length > before, 'sequencer keeps scheduling next bars');

  audio.enabled = false;
  assert.equal(wa.state.busGainZeroed, true, 'mute must silence queued notes');
  const afterMute = wa.state.oscStarts.length;
  wa.state.time += 5;
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(wa.state.oscStarts.length, afterMute, 'no scheduling while muted');

  audio.enabled = true;
  audio.destroy();
  const afterDestroy = wa.state.oscStarts.length;
  await new Promise((r) => setTimeout(r, 450));
  assert.equal(wa.state.oscStarts.length, afterDestroy, 'no timers left after destroy');
});

test('ambient falls back to mp3 when WebAudio is unavailable', () => {
  const env = mkEnv(null);
  const audio = createWxAudio(env);
  audio.startAmbient();
  assert.ok(env.played.some((s) => /ambient\.mp3/.test(s)));
  audio.destroy();
});
