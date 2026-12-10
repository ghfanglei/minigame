'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const wxUi = require('../wx-minigame/src/wx-ui.js');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');
const { createMockCloudHub } = require('./helpers/mock-cloud-env.js');

function createInstrumentedContext2D() {
  const texts = [];
  const ops = [];
  const ctx = {
    texts,
    ops,
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    beginPath() { ops.push('beginPath'); },
    closePath() {},
    moveTo(x, y) { ops.push(`moveTo:${x.toFixed(1)},${y.toFixed(1)}`); },
    lineTo(x, y) { ops.push(`lineTo:${x.toFixed(1)},${y.toFixed(1)}`); },
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() { ops.push('arc'); },
    ellipse() { ops.push('ellipse'); },
    rect() {},
    roundRect() {},
    clip() {},
    fill() { ops.push('fill'); },
    stroke() { ops.push('stroke'); },
    fillRect() { ops.push('fillRect'); },
    strokeRect() {},
    clearRect() {},
    drawImage() { ops.push('drawImage'); },
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    setLineDash() {},
    fillText(txt) { texts.push(String(txt)); },
    measureText(txt) { return { width: String(txt || '').length * 10 }; },
    createRadialGradient() {
      ops.push('createRadialGradient');
      return { addColorStop() {} };
    },
    createLinearGradient() {
      ops.push('createLinearGradient');
      return { addColorStop() {} };
    }
  };
  return ctx;
}

function createMockWxEnv(opts = {}) {
  const store = new Map();
  if (opts.initialNickname) {
    store.set('third_star_nickname_v2', opts.initialNickname);
  }
  let keyboardInputCb = null;
  let keyboardConfirmCb = null;
  let keyboardCompleteCb = null;
  const keyboardCalls = [];
  let hideKeyboardCalls = 0;
  const createdButtons = [];

  return {
    cloud: opts.cloudClient ? opts.cloudClient.clientCloud : undefined,
    store,
    keyboardCalls,
    createdButtons,
    get hideKeyboardCalls() { return hideKeyboardCalls; },
    inputKeyboard(value) { if (keyboardInputCb) keyboardInputCb({ value }); },
    confirmKeyboard(value) { if (keyboardConfirmCb) keyboardConfirmCb({ value }); },
    completeKeyboard() { if (keyboardCompleteCb) keyboardCompleteCb({}); },
    getWindowInfo() {
      return { windowWidth: 393, windowHeight: 851, pixelRatio: 2, safeArea: { top: 44, bottom: 817, left: 0, right: 393 } };
    },
    getSystemInfoSync() {
      return { platform: 'ios', windowWidth: 393, windowHeight: 851, pixelRatio: 2, safeArea: { top: 44, bottom: 817, left: 0, right: 393 } };
    },
    getMenuButtonBoundingClientRect() {
      return { top: 44, bottom: 76, height: 32, left: 296, width: 87 };
    },
    getStorageSync(k) { return store.has(k) ? store.get(k) : ''; },
    setStorageSync(k, v) { store.set(k, String(v)); },
    removeStorageSync(k) { store.delete(k); },
    createCanvas() {
      const c = createInstrumentedContext2D();
      return { width: 393, height: 851, getContext: () => c };
    },
    createWebAudioContext() { return null; },
    createInnerAudioContext() {
      return { src: '', loop: false, volume: 1, onError() {}, stop() {}, pause() {}, destroy() {}, play() {} };
    },
    vibrateShort() {},
    onHide() {},
    offHide() {},
    onShow() {},
    offShow() {},
    onTouchStart() {},
    onTouchMove() {},
    onTouchEnd() {},
    showShareMenu() {},
    onShareAppMessage() {},
    onShareTimeline() {},
    shareAppMessage() {},
    setUserCloudStorage() {},
    getLaunchOptionsSync() { return { query: {} }; },
    login(o = {}) { if (typeof o.success === 'function') o.success({ code: 'test_code' }); },
    createUserInfoButton(cfg) {
      const btn = { cfg, shown: false, destroyed: false, show() { this.shown = true; }, hide() { this.shown = false; }, destroy() { this.destroyed = true; }, onTap() {} };
      createdButtons.push(btn);
      return btn;
    },
    showKeyboard(cfg) { keyboardCalls.push(cfg); },
    hideKeyboard() { hideKeyboardCalls++; },
    onKeyboardInput(cb) { keyboardInputCb = cb; },
    offKeyboardInput(cb) { if (keyboardInputCb === cb) keyboardInputCb = null; },
    onKeyboardConfirm(cb) { keyboardConfirmCb = cb; },
    offKeyboardConfirm(cb) { if (keyboardConfirmCb === cb) keyboardConfirmCb = null; },
    onKeyboardComplete(cb) { keyboardCompleteCb = cb; },
    offKeyboardComplete(cb) { if (keyboardCompleteCb === cb) keyboardCompleteCb = null; },
    showToast() {},
    showModal() {},
    canvasToTempFilePath(o = {}) {
      if (opts.onExport) opts.onExport(o);
      if (typeof o.success === 'function') o.success({ tempFilePath: '/tmp/poster_test.jpg' });
    },
    saveImageToPhotosAlbum(o = {}) {
      if (opts.onSaveAlbum) opts.onSaveAlbum(o);
      if (typeof o.success === 'function') o.success({});
    }
  };
}

function tapRegionById(app, id) {
  const reg = app.getHitRegions().find((r) => r.id === id);
  assert.ok(reg, `Expected hit region "${id}"`);
  const x = reg.kind === 'circle' ? reg.cx : reg.x + reg.w / 2;
  const y = reg.kind === 'circle' ? reg.cy : reg.y + reg.h / 2;
  app.tapAt(x, y);
}

test('Emotional polish: solo AI bubble, star whisper on result postcard, export to album for all modes', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_smoke_001');
  const wxEnv = createMockWxEnv({ cloudClient, initialNickname: 'smoke' });
  const saved = [];
  wxEnv.createCanvas = () => ({ width: 0, height: 0, getContext: () => createInstrumentedContext2D() });
  wxEnv.canvasToTempFilePath = (o) => { saved.push('tmp'); o.success({ tempFilePath: 'x.jpg' }); };
  wxEnv.saveImageToPhotosAlbum = (o) => { saved.push('album'); o.success(); };
  const ctx = createInstrumentedContext2D();
  const app = createWeChatApp({ wxEnv, canvas: { width: 393, height: 851, getContext: () => ctx }, config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true } });
  t.after(() => app.destroy());
  await app.boot();
  app.renderFrame(Date.now());
  app.startStreakMatch({ restart: false });
  await new Promise((r) => setTimeout(r, 300));
  const base = Date.now();
  for (let i = 0; i < 3; i++) app.renderFrame(base + i * 100);
  ctx.texts.length = 0;
  app.renderFrame(base + 1100);
  const st = app.getDebugState();
  assert.ok(ctx.texts.some((x) => require('../wx-minigame/src/wx-flavor.js').AI_LINES.open.includes(x)), 'solo opening AI bubble should appear under rival name');
  // result postcard for each mode
  const art = { stars: [{ id: 0, x: 40, y: 40 }, { id: 1, x: 120, y: 40 }, { id: 2, x: 80, y: 110 }], edges: [{ a: 0, b: 1, owner: 1 }, { a: 1, b: 2, owner: 1 }, { a: 0, b: 2, owner: 1 }], triangles: [{ a: 0, b: 1, c: 2, owner: 1 }] };
  for (const info of [
    { mode: 'streak', stageNum: 3, artSnapshot: art, constellationTitle: 'NO.1 · 测试', expect: '静心连星，已连续点亮3场星夜' },
    { mode: 'couple', coupleNames: ['我', 'TA'], artSnapshot: art, constellationTitle: 'a', expect: '温柔交汇' },
    { mode: 'room', isVersus: true, won: true, myScore: 5, oppScore: 4, artSnapshot: art, constellationTitle: 'b', expect: '险胜一线，星光仍照亮彼此' }
  ]) {
    st.modal = 'result'; st.resultInfo = info; st.resultOpenedAt = Date.now() - 1000;
    ctx.texts.length = 0;
    app.renderFrame(Date.now());
    const joined = ctx.texts.join('').replace(/\s/g, '');
    assert.ok(joined.includes(info.expect), `whisper for ${info.mode} missing: ${info.expect}`);
    saved.length = 0;
    tapRegionById(app, 'res_share');
    assert.deepEqual(saved, ['tmp', 'album'], `save postcard must export & save to album for ${info.mode}`);
  }
});