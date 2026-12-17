'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Engine = require('../wx-minigame/cloudfunctions/starGame/shared/engine.js');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');
const { createMockCloudHub } = require('./helpers/mock-cloud-env.js');

async function waitFor(predicate, timeoutMs = 3000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function createInstrumentedContext2D() {
  const texts = [];
  return {
    texts,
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
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    roundRect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    drawImage() {},
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    setLineDash() {},
    fillText(txt) { texts.push(String(txt)); },
    measureText(txt) { return { width: String(txt || '').length * 10 }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; }
  };
}

function createMockWxEnv(opts = {}) {
  const store = new Map();
  if (opts.initialNickname) {
    store.set('third_star_nickname_v2', opts.initialNickname);
  }
  let accelCb = null;
  let hideCb = null;
  let showCb = null;
  const accelCalls = { start: 0, stop: 0, off: 0, intervals: [] };
  const vibrates = [];

  return {
    cloud: opts.cloudClient ? opts.cloudClient.clientCloud : undefined,
    store,
    accelCalls,
    vibrates,
    emitAccel(sample) {
      if (accelCb) accelCb(sample);
    },
    emitHide() {
      if (hideCb) hideCb();
    },
    emitShow(o = {}) {
      if (showCb) showCb(o);
    },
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
    vibrateShort(o = {}) { vibrates.push(o.type || 'light'); },
    onAccelerometerChange(cb) { accelCb = cb; },
    offAccelerometerChange(cb) { accelCalls.off++; if (!cb || accelCb === cb) accelCb = null; },
    startAccelerometer(o = {}) { accelCalls.start++; accelCalls.intervals.push(o && o.interval ? o.interval : 'default'); },
    stopAccelerometer() { accelCalls.stop++; },
    onHide(cb) { hideCb = cb; },
    offHide(cb) { if (hideCb === cb) hideCb = null; },
    onShow(cb) { showCb = cb; },
    offShow(cb) { if (showCb === cb) showCb = null; },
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
    showToast() {},
    showModal() {}
  };
}

function tapRegionById(app, id) {
  const reg = app.getHitRegions().find((r) => r.id === id);
  assert.ok(reg, `Expected hit region "${id}"`);
  const x = reg.kind === 'circle' ? reg.cx : reg.x + reg.w / 2;
  const y = reg.kind === 'circle' ? reg.cy : reg.y + reg.h / 2;
  app.tapAt(x, y);
}

async function seedUserRating(hub, openid, nickname, rating) {
  await hub.db.collection('users').doc(openid).set({
    data: {
      openid,
      nickname,
      wins: 0,
      totalGames: 0,
      bestScore: 0,
      rating,
      collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
      createdAt: hub.getNow(),
      updatedAt: hub.getNow()
    }
  });
}

test('Cloud matchmaking: prioritizes nearby star levels, widens over time, and blocks private code hijack', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  await seedUserRating(hub, 'u_lv1', '微光甲', 1000); // Lv.1
  await seedUserRating(hub, 'u_lv2', '浅星乙', 1090); // Lv.2
  await seedUserRating(hub, 'u_lv4', '织星丙', 1320); // Lv.4
  await seedUserRating(hub, 'u_lv6', '恒星丁', 1580); // Lv.6

  const c1 = hub.createClient('u_lv1');
  const c2 = hub.createClient('u_lv2');
  const c4 = hub.createClient('u_lv4');
  const c6 = hub.createClient('u_lv6');

  // 1. Lv.1 and Lv.6 enter at t=0 -> level gap is 5 (> 1), must NOT match immediately
  const m1 = await c1.call({ action: 'startRandomMatch', nickname: '微光甲' });
  assert.equal(m1.ok, true);
  assert.equal(m1.matched, false);
  assert.equal(m1.myLevel, 1);

  // Private joinRoom by code must NOT hijack a matching ticket
  const hijack = await c2.call({ action: 'joinRoom', code: m1.room.code, nickname: '浅星乙' });
  assert.equal(hijack.ok, false);
  assert.equal(hijack.error, 'room_not_found');

  const m6 = await c6.call({ action: 'startRandomMatch', nickname: '恒星丁' });
  assert.equal(m6.ok, true);
  assert.equal(m6.matched, false);
  assert.equal(m6.myLevel, 6);

  // 2. Lv.2 enters at t=2s -> matches Lv.1 (diff=1), NOT Lv.6 (diff=4)
  hub.advanceTime(2000);
  const m2 = await c2.call({ action: 'startRandomMatch', nickname: '浅星乙', seed: 20261217 });
  assert.equal(m2.ok, true);
  assert.equal(m2.matched, true);
  assert.equal(m2.roomId, m1.ticketRoomId);
  assert.equal(m2.room.status, 'playing');
  assert.equal(m2.room.isRandomMatch, true);
  assert.equal(m2.room.seats[0].openid, 'u_lv1');
  assert.equal(m2.room.seats[1].openid, 'u_lv2');
  assert.equal(m2.room.seats[0].level, 1);
  assert.equal(m2.room.seats[1].level, 2);

  // 3. Lv.4 enters while Lv.6 has waited 2s (diff=2 > 1) -> does NOT match at t=2s
  const m4 = await c4.call({ action: 'startRandomMatch', nickname: '织星丙' });
  assert.equal(m4.ok, true);
  assert.equal(m4.matched, false);
  assert.equal(m4.myLevel, 4);

  // Advance 7s -> Lv.6 has now waited 9s (>= 8s, tolerance widens to ±2) -> poll matches Lv.4 & Lv.6!
  hub.advanceTime(7000);
  const p4 = await c4.call({ action: 'pollRandomMatch', ticketRoomId: m4.ticketRoomId, allowAiFallback: false });
  assert.equal(p4.ok, true);
  assert.equal(p4.matched, true);
  assert.equal(p4.roomId, m6.ticketRoomId);
  assert.equal(p4.room.status, 'playing');
  assert.equal(p4.room.seats[0].openid, 'u_lv6');
  assert.equal(p4.room.seats[1].openid, 'u_lv4');
});

test('Cloud matchmaking: concurrent race safety, cancel cleanup, AI fallback after 15s, and Elo rating updates', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  await seedUserRating(hub, 'u_a', '星甲', 1100); // Lv.2
  await seedUserRating(hub, 'u_b', '星乙', 1120); // Lv.2
  await seedUserRating(hub, 'u_c', '星丙', 1110); // Lv.2

  const ca = hub.createClient('u_a');
  const cb = hub.createClient('u_b');
  const cc = hub.createClient('u_c');

  // Player A waits
  const ma = await ca.call({ action: 'startRandomMatch', nickname: '星甲' });
  assert.equal(ma.matched, false);

  // Players B and C enter concurrently -> strictly 1 matches A, the other creates a new ticket
  const [mb, mc] = await Promise.all([
    cb.call({ action: 'startRandomMatch', nickname: '星乙' }),
    cc.call({ action: 'startRandomMatch', nickname: '星丙' })
  ]);
  const matchedList = [mb, mc].filter((r) => r.matched);
  const waitingList = [mb, mc].filter((r) => !r.matched);
  assert.equal(matchedList.length, 1, 'Exactly one concurrent player should claim A');
  assert.equal(waitingList.length, 1, 'Second concurrent player should enter waiting queue cleanly');

  const waiterClient = waitingList[0] === mb ? cb : cc;
  const waiterTicket = waitingList[0].ticketRoomId;

  // Cancel cleans up ticket completely
  const cancelRes = await waiterClient.call({ action: 'cancelRandomMatch', ticketRoomId: waiterTicket });
  assert.equal(cancelRes.ok, true);
  assert.equal(cancelRes.cancelled, true);

  // Solo waiter Lv.3 after 16s gets level-calibrated star-traveler fallback & Elo update after match finishes
  await seedUserRating(hub, 'u_solo', '孤星旅人', 1210); // Lv.3
  const cSolo = hub.createClient('u_solo');
  const ms = await cSolo.call({ action: 'startRandomMatch', nickname: '孤星旅人' });
  assert.equal(ms.matched, false);
  assert.equal(ms.myLevel, 3);

  hub.advanceTime(16000);
  const pollFallback = await cSolo.call({
    action: 'pollRandomMatch',
    ticketRoomId: ms.ticketRoomId,
    allowAiFallback: true,
    seed: 20261217
  });
  assert.equal(pollFallback.ok, true);
  assert.equal(pollFallback.matched, true);
  assert.equal(pollFallback.matchedFallback, true);
  assert.equal(pollFallback.room.status, 'playing');
  assert.equal(pollFallback.room.seats[1].type, 'ai');
  assert.equal(pollFallback.room.seats[1].isMatchedBot, true);
  assert.ok(Math.abs(pollFallback.room.seats[1].level - 3) <= 1, 'Fallback opponent should be near player level');

  // Play the full match to completion and verify Elo rating changes are persisted
  let curRoom = pollFallback.room;
  let safety = 0;
  while (curRoom.status === 'playing' && curRoom.match && curRoom.match.phase !== 'ended' && safety++ < 80) {
    if (curRoom.match.phase === 'roll') {
      const rr = await cSolo.call({ action: 'roll', roomId: curRoom.roomId, expectedVersion: curRoom.version });
      assert.equal(rr.ok, true);
      curRoom = rr.room;
    } else if (curRoom.match.phase === 'draw') {
      const mv = Engine.chooseBestMove(curRoom.match, 0.9);
      assert.ok(mv);
      const mr = await cSolo.call({
        action: 'move',
        roomId: curRoom.roomId,
        a: mv.a,
        b: mv.b,
        expectedVersion: curRoom.version
      });
      assert.equal(mr.ok, true);
      curRoom = mr.room;
    }
  }
  assert.equal(curRoom.status, 'ended', 'Fallback random match should finish cleanly');
  assert.ok(curRoom.ratingChanges && curRoom.ratingChanges[1], 'Versus match end should record Elo ratingChanges');
  const profAfter = await cSolo.call({ action: 'loginOrUpdateProfile' });
  assert.equal(profAfter.user.rating, curRoom.ratingChanges[1].after);
});

test('Client shake-to-roll: accelerometer lifecycle, tilt immunity, shake trigger, cooldown, and coach prompt', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_shake_001');
  const wxEnv = createMockWxEnv({ cloudClient, initialNickname: '摇星者' });
  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };

  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  // On Home screen -> accelerometer must NOT start
  app.renderFrame(Date.now());
  assert.equal(wxEnv.accelCalls.start, 0, 'Home screen should not start accelerometer');

  // Start solo game -> accelerometer starts and coach prompt mentions shake-to-roll
  app.startStreakMatch({ restart: true });
  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.equal(wxEnv.accelCalls.start, 1, 'Entering game screen should start accelerometer');
  assert.ok(
    ctx.texts.some((txt) => String(txt).includes('摇一摇')),
    'Roll-phase prompt should tell player they can shake to roll'
  );
  assert.equal(app.getDebugState().engineState.phase, 'roll');

  // Gentle tilts / resting gravity -> must NOT trigger roll
  const baseT = 10_000;
  app.handleAccelerometerSample({ x: 0.0, y: 0.0, z: -1.0 }, baseT);
  app.handleAccelerometerSample({ x: 0.15, y: 0.12, z: -0.98 }, baseT + 60);
  app.handleAccelerometerSample({ x: 0.35, y: 0.18, z: -0.91 }, baseT + 120);
  assert.equal(app.getDebugState().engineState.phase, 'roll', 'Gentle phone tilts must not falsely trigger dice roll');

  // Deliberate wrist shake (2 rapid peaks within 480ms) -> triggers medium vibration & rolls dice!
  const fired1 = app.handleAccelerometerSample({ x: 1.45, y: -0.2, z: -0.9 }, baseT + 180);
  assert.equal(fired1, false, 'First moderate peak waits for second shake peak');
  const fired2 = app.handleAccelerometerSample({ x: -1.35, y: 0.3, z: -0.9 }, baseT + 260);
  assert.equal(fired2, true, 'Second shake peak within 480ms should trigger roll');
  assert.equal(app.getDebugState().engineState.phase, 'draw', 'Shake should transition match from roll to draw');
  assert.ok(wxEnv.vibrates.includes('medium'), 'Shake roll should trigger medium haptic feedback');

  // Shaking again during draw phase -> ignored
  const firedDuringDraw = app.handleAccelerometerSample({ x: 2.5, y: -2.0, z: 1.5 }, baseT + 340);
  assert.equal(firedDuringDraw, false, 'Shake during draw phase must be ignored');

  // App backgrounding stops accelerometer; destroy unregisters listener
  wxEnv.emitHide();
  assert.equal(wxEnv.accelCalls.stop, 1, 'onHide should stop accelerometer');
  app.destroy();
  assert.equal(wxEnv.accelCalls.off, 1, 'destroy should unregister accelerometer listener');
});

test('Client E2E: two players tap 随机匹配对战 in 双人星局, enter game via watch, and shake-to-roll online', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  await seedUserRating(hub, 'openid_e2e_1', '星河甲', 1020); // Lv.1
  await seedUserRating(hub, 'openid_e2e_2', '星河乙', 1070); // Lv.2

  const c1 = hub.createClient('openid_e2e_1');
  const c2 = hub.createClient('openid_e2e_2');
  const wx1 = createMockWxEnv({ cloudClient: c1, initialNickname: '星河甲' });
  const wx2 = createMockWxEnv({ cloudClient: c2, initialNickname: '星河乙' });
  const ctx1 = createInstrumentedContext2D();
  const ctx2 = createInstrumentedContext2D();

  const app1 = createWeChatApp({
    wxEnv: wx1,
    canvas: { width: 393, height: 851, getContext: () => ctx1 },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  const app2 = createWeChatApp({
    wxEnv: wx2,
    canvas: { width: 393, height: 851, getContext: () => ctx2 },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => { app1.destroy(); app2.destroy(); });

  await Promise.all([app1.boot(), app2.boot()]);
  assert.equal(app1.getDebugState().myLevel, 1);
  assert.equal(app2.getDebugState().myLevel, 2);

  // Player 1 opens 双人星局 and taps 随机匹配对战
  app1.renderFrame(Date.now());
  tapRegionById(app1, 'home_room');
  await new Promise((r) => setTimeout(r, 40));
  ctx1.texts.length = 0;
  app1.renderFrame(Date.now());
  assert.ok(ctx1.texts.includes('随机匹配对战'), 'Versus lobby should render 随机匹配对战 CTA');
  tapRegionById(app1, 'room_random_match');
  await waitFor(() => app1.getDebugState().matchmaking.active && app1.getDebugState().matchmaking.ticketRoomId, 2000, 'P1 enters queue');

  // Player 2 opens 双人星局 and taps 随机匹配对战 -> matches Player 1 immediately!
  app2.renderFrame(Date.now());
  tapRegionById(app2, 'home_room');
  await new Promise((r) => setTimeout(r, 40));
  app2.renderFrame(Date.now());
  tapRegionById(app2, 'room_random_match');

  // Both clients enter live game via realtime rooms.watch
  await waitFor(
    () => app1.getDebugState().screen === 'game' && app2.getDebugState().screen === 'game',
    3000,
    'both players enter matched game'
  );
  assert.equal(app1.getDebugState().mode, 'room');
  assert.equal(app2.getDebugState().mode, 'room');
  assert.equal(app1.getDebugState().roomData.isRandomMatch, true);
  assert.equal(app1.getDebugState().matchmaking.active, false);

  // Player 1 (Seat 1) shakes phone via wx.onAccelerometerChange to roll in online match!
  app1.renderFrame(Date.now());
  assert.equal(app1.getDebugState().engineState.turn, 1);
  assert.equal(app1.getDebugState().engineState.phase, 'roll');
  wx1.emitAccel({ x: 0, y: 0, z: -1 });
  wx1.emitAccel({ x: 2.6, y: 0.4, z: -1.1 }); // strong single shake flick

  await waitFor(
    () => app1.getDebugState().engineState.phase === 'draw' && app2.getDebugState().engineState.phase === 'draw',
    3000,
    'shake-to-roll syncs to both players'
  );
  assert.ok(app1.getDebugState().engineState.stepsLeft >= 1);
});

test('Solo shake-to-roll calibration, realistic slower dice timing, and non-spoiling mid-air UI', async (t) => {
  const wxUi = require('../wx-minigame/src/wx-ui.js');
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_solo_pace_001');
  const wxEnv = createMockWxEnv({ cloudClient, initialNickname: '慢摇旅人' });
  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };

  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  // Entering solo streak immediately starts accelerometer with 'game' interval (20ms)
  app.startStreakMatch({ restart: true });
  assert.equal(wxEnv.accelCalls.start, 1, 'startStreakMatch should activate accelerometer immediately');
  assert.equal(wxEnv.accelCalls.intervals[0], 'game', 'Accelerometer should use 20ms game interval for crisp shake capture');

  // Natural comfortable one-handed wrist shake at 20ms sampling (moderate ~0.55g netAcc)
  const t0 = 50_000;
  app.handleAccelerometerSample({ x: 0.0, y: 0.0, z: -1.0 }, t0);
  app.handleAccelerometerSample({ x: 0.45, y: 0.05, z: -1.12 }, t0 + 20);
  const p1 = app.handleAccelerometerSample({ x: 0.88, y: 0.12, z: -1.25 }, t0 + 40);
  assert.equal(p1, false, 'First moderate wrist swing records peak 1 and waits for return swing');
  // Swing back 120ms later -> triggers roll!
  app.handleAccelerometerSample({ x: 0.10, y: 0.0, z: -1.02 }, t0 + 100);
  const p2 = app.handleAccelerometerSample({ x: -0.78, y: -0.08, z: -1.32 }, t0 + 160);
  assert.equal(p2, true, 'Comfortable natural two-beat wrist shake should trigger solo roll');

  const st = app.getDebugState();
  assert.equal(st.engineState.phase, 'draw');
  assert.ok(st.dieAnim, 'Rolling die animation should start immediately');
  assert.equal(st.dieAnim.viaShake, true, 'Die anim should record shake trigger');
  assert.equal(st.dieAnim.rollMs, wxUi.DICE_ANIM_TIMING.rollMs);
  assert.ok(st.dieAnim.rollMs >= 800, `Dice rollMs (${st.dieAnim.rollMs}) should be realistic & unhurried`);
  assert.ok(st.dieAnim.settleMs >= 320, `Dice settleMs (${st.dieAnim.settleMs}) should give damped landing`);
  assert.ok(st.dieAnim.holdMs >= 500, `Dice holdMs (${st.dieAnim.holdMs}) should remain readable`);

  // Mid-air tumble: bottom UI should show rolling cue instead of spoiling step count early
  ctx.texts.length = 0;
  app.renderFrame(st.dieAnim.startedAt + 260);
  assert.ok(
    ctx.texts.some((txt) => String(txt).includes('摇一摇掷骰中')),
    'Mid-air shake roll should display 摇一摇掷骰中… without spoiling steps early'
  );

  // After landing (settle phase): displays final rolled result cleanly
  ctx.texts.length = 0;
  app.renderFrame(st.dieAnim.startedAt + st.dieAnim.rollMs + 120);
  assert.ok(
    ctx.texts.some((txt) => String(txt).includes(`你摇出 ${st.dieAnim.value} 步`)),
    'Settled die should reveal exact rolled step count'
  );
});

test('Human-paced AI line drawing: staggered playback for online AI-fallback turns and 480ms AI stroke duration', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  await seedUserRating(hub, 'openid_ai_pace', '观星客', 1100);
  const c1 = hub.createClient('openid_ai_pace');
  const wxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '观星客' });
  const ctx = createInstrumentedContext2D();

  const app = createWeChatApp({
    wxEnv,
    canvas: { width: 393, height: 851, getContext: () => ctx },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  // Start random match & trigger 15s AI fallback
  const startRes = await app.startRandomMatchmaking();
  assert.equal(startRes.ok, true);
  hub.advanceTime(16_000);
  const pollRes = await app.roomSocket.pollRandomMatch(startRes.ticketRoomId, { allowAiFallback: true });
  assert.equal(pollRes.ok, true);
  assert.equal(pollRes.matched, true);

  await waitFor(() => app.getDebugState().screen === 'game' && app.getDebugState().mode === 'room', 2000, 'enter AI fallback room');

  // Play human turn 1 to completion so cloud stepAiTurns executes an entire AI turn
  app.renderFrame(Date.now());
  tapRegionById(app, 'game_orb');
  await waitFor(() => app.getDebugState().engineState.phase === 'draw', 2000, 'human rolled');

  // Strict sync guard: while rolling die is still tumbling mid-air, tapping stars must be blocked!
  const midAirSt = app.getDebugState();
  assert.ok(midAirSt.dieAnim && midAirSt.dieAnim.settledAt > Date.now(), 'Die should still be tumbling right after roll');
  const blockedMv = Engine.chooseBestMove(midAirSt.engineState, 0.8);
  assert.ok(blockedMv);
  app.tapBoardStar(blockedMv.a);
  app.tapBoardStar(blockedMv.b);
  assert.equal((app.getDebugState().engineState.edges || []).length, 0, 'Drawing must be blocked until die lands');
  assert.equal(app.getDebugState().selectedStar, null, 'Star selection must be blocked while die is tumbling');

  // Advance die animation past landing so drawing unlocks
  midAirSt.dieAnim.startedAt = Date.now() - 1200;
  midAirSt.dieAnim.settledAt = Date.now() - 200;

  let safety = 0;
  while (app.getDebugState().engineState.phase === 'draw' && app.getDebugState().engineState.turn === 1 && safety++ < 8) {
    const es = app.getDebugState().engineState;
    const mv = Engine.chooseBestMove(es, 0.8);
    assert.ok(mv);
    app.tapBoardStar(mv.a);
    app.tapBoardStar(mv.b);
    await new Promise((r) => setTimeout(r, 35));
  }

  // Wait until cloud snapshot brings back AI edges
  await waitFor(
    () => (app.getDebugState().engineState.edges || []).some((e) => e.owner === 2),
    3000,
    'AI fallback opponent edges arrive'
  );

  const afterSt = app.getDebugState();
  const aiEdges = (afterSt.engineState.edges || []).filter((e) => e.owner === 2);
  const myEdges = (afterSt.engineState.edges || []).filter((e) => e.owner === 1);
  assert.ok(aiEdges.length >= 1, 'AI fallback opponent should have drawn at least 1 edge');
  assert.ok(afterSt.aiReplay && afterSt.aiReplay.seat === 2, 'aiReplay should lock display turn to AI seat 2');
  assert.ok(afterSt.aiReplayUntil > Date.now(), 'aiReplayUntil should cover full AI roll + staggered line playback');

  for (const e of aiEdges) {
    const k = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
    assert.equal(afterSt.edgeDur[k], 480, 'AI stroke draw duration should be human-paced 480ms');
    assert.ok(
      afterSt.edgeBorn[k] >= afterSt.aiReplay.rollDoneAt,
      `AI edge start (${afterSt.edgeBorn[k]}) must be strictly after AI die lands (${afterSt.aiReplay.rollDoneAt})`
    );
  }
  for (const e of myEdges) {
    const k = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
    assert.equal(afterSt.edgeDur[k], 280, 'Player stroke draw duration should be crisp 280ms');
  }
  if (aiEdges.length >= 2) {
    const borns = aiEdges.map((e) => afterSt.edgeBorn[`${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`]);
    for (let i = 1; i < borns.length; i++) {
      assert.ok(
        borns[i] - borns[i - 1] >= 900,
        `Staggered AI edges should have human-paced gap (${borns[i] - borns[i - 1]}ms)`
      );
    }
  }

  // Mid-replay UI check: must NEVER display player's own nickname as opponent and must block orb tap & shake!
  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.equal(
    ctx.texts.some((txt) => String(txt).includes('观星客连线中') || String(txt).includes('观星客回合')),
    false,
    'During AI replay, HUD must display opponent seat name, never player own nickname'
  );
  tapRegionById(app, 'game_orb');
  assert.equal(afterSt.rollingInFlight, false, 'Player cannot roll dice while AI fallback turn is still replaying');
  const tShake = Date.now() + 50;
  app.handleAccelerometerSample({ x: 0.0, y: 0.0, z: -1.0 }, tShake);
  app.handleAccelerometerSample({ x: 1.5, y: 0.5, z: -1.6 }, tShake + 40);
  const shakeDuringReplay = app.handleAccelerometerSample({ x: -1.4, y: -0.4, z: -1.5 }, tShake + 140);
  assert.equal(shakeDuringReplay, false, 'Shake-to-roll must stay locked during active AI replay');
});

test('Sync lockstep: solo AI mode prevents rolling-phase star bleed, waits for die landing, and holds turn through AI final stroke', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const c1 = hub.createClient('openid_solo_sync_001');
  const wxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '同步旅人' });
  const ctx = createInstrumentedContext2D();

  const app = createWeChatApp({
    wxEnv,
    canvas: { width: 393, height: 851, getContext: () => ctx },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  app.startStreakMatch({ restart: true });
  app.renderFrame(Date.now());
  const st = app.getDebugState();
  assert.equal(st.engineState.phase, 'roll');

  // Tapping a star on the board during 'roll' phase triggers dice roll ONLY — must NOT select the star!
  app.tapBoardStar(0);
  assert.equal(st.engineState.phase, 'draw', 'Tapping board in roll phase should trigger roll');
  assert.equal(st.selectedStar, null, 'Roll tap must not fall through to select a star');
  assert.ok(st.dieAnim && st.dieAnim.settledAt > Date.now(), 'Die animation should be tumbling');

  // Trying to draw immediately while die is still mid-air must be blocked
  const mv1 = Engine.chooseBestMove(st.engineState, 0.8);
  assert.ok(mv1);
  app.tapBoardStar(mv1.a);
  app.tapBoardStar(mv1.b);
  assert.equal(st.engineState.edges.length, 0, 'Cannot draw lines while solo die is still tumbling');

  // Once die lands, drawing unlocks immediately
  st.dieAnim.startedAt = Date.now() - 1100;
  st.dieAnim.settledAt = Date.now() - 100;
  app.tapBoardStar(mv1.a);
  app.tapBoardStar(mv1.b);
  assert.equal(st.engineState.edges.length, 1, 'Drawing should succeed cleanly after die lands');

  // Simulate AI drawing its final edge in solo mode (engine hands turn back to seat 1 immediately)
  st.engineState.turn = 2;
  st.engineState.phase = 'draw';
  st.engineState.stepsLeft = 1;
  st.engineState.rolledValue = 1;
  const aiMv = Engine.chooseBestMove(st.engineState, 0.8);
  assert.ok(aiMv);
  const aiOut = Engine.applyAction(st.engineState, Object.assign({ seat: 2 }, aiMv));
  assert.equal(aiOut.ok, true);
  assert.equal(st.engineState.turn, 1, 'Engine hands turn back to seat 1 after AI final step');

  // Verify client holds visual turn during AI's final 480ms stroke via scheduleAiTurn/sync
  // Trigger fresh solo AI turn cleanly via scheduleAiTurn? Let's test via a 1-step AI state & scheduleAiTurn:
  const app2 = createWeChatApp({
    wxEnv: createMockWxEnv({ cloudClient: hub.createClient('openid_solo_sync_002'), initialNickname: '同步旅人2' }),
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app2.destroy());
  await app2.boot();
  app2.startStreakMatch({ restart: true });
  const st2 = app2.getDebugState();
  // Finish player's 1-step draw to hand off to AI naturally
  app2.renderFrame(Date.now());
  tapRegionById(app2, 'game_orb');
  st2.dieAnim.startedAt = Date.now() - 1100;
  st2.dieAnim.settledAt = Date.now() - 100;
  st2.engineState.stepsLeft = 1;
  const pMv = Engine.chooseBestMove(st2.engineState, 0.8);
  app2.tapBoardStar(pMv.a);
  app2.tapBoardStar(pMv.b);
  assert.equal(st2.engineState.turn, 2, 'Turn should pass to solo AI');

  // Wait for solo AI to roll (AI_PRE_ROLL_DELAY_MS = 760ms)
  await waitFor(() => st2.engineState.phase === 'draw' || st2.engineState.turn === 1, 2000, 'solo AI rolls');
  assert.ok(st2.dieAnim && st2.dieAnim.seat === 2, 'Solo AI roll should play seat 2 die animation');
  if (st2.engineState.turn === 2 && st2.engineState.phase === 'draw') {
    // Force 1 remaining step so AI finishes right on its next scheduled stroke (AI_POST_ROLL_DELAY_MS = 1520ms)
    st2.engineState.stepsLeft = 1;
    await waitFor(() => st2.engineState.turn === 1, 2600, 'solo AI draws final edge');
    assert.ok(st2.aiReplay && st2.aiReplay.seat === 2, 'Solo AI final edge must activate aiReplay holding visual turn on seat 2');
    assert.ok(st2.aiReplay.until > Date.now() + 250, 'aiReplay must hold player roll lock until AI 480ms stroke completes');
    app2.renderFrame(Date.now());
    tapRegionById(app2, 'game_orb');
    assert.equal(st2.engineState.phase, 'roll', 'Player cannot roll during AI final stroke replay');
  }
});

test('Sync lockstep: human-vs-human online room delays opponent edges until opponent die lands and preserves sequential order', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const c1 = hub.createClient('openid_hvh_sync_1');
  const c2 = hub.createClient('openid_hvh_sync_2');
  const wx1 = createMockWxEnv({ cloudClient: c1, initialNickname: '北极星' });
  const wx2 = createMockWxEnv({ cloudClient: c2, initialNickname: '织女星' });

  const app1 = createWeChatApp({
    wxEnv: wx1,
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  const app2 = createWeChatApp({
    wxEnv: wx2,
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => { app1.destroy(); app2.destroy(); });
  await Promise.all([app1.boot(), app2.boot()]);

  // Create & join private room, start match
  const cr = await app1.roomSocket.createRoom('北极星', 2, 'classic', 'versus');
  assert.equal(cr.ok, true);
  const jr = await app2.roomSocket.joinRoom(cr.room.code, '织女星');
  assert.equal(jr.ok, true);
  const sr = await app1.roomSocket.startMatch();
  assert.equal(sr.ok, true);
  await waitFor(
    () => app1.getDebugState().screen === 'game' && app2.getDebugState().screen === 'game',
    2000,
    'both enter versus game'
  );

  // Seat 1 rolls and draws to pass turn to Seat 2
  const st1 = app1.getDebugState();
  app1.renderFrame(Date.now());
  tapRegionById(app1, 'game_orb');
  await waitFor(() => app1.getDebugState().engineState.phase === 'draw', 2000, 'seat 1 rolled');
  st1.dieAnim.startedAt = Date.now() - 1200;
  st1.dieAnim.settledAt = Date.now() - 200;
  let guard = 0;
  while (app1.getDebugState().engineState.turn === 1 && app1.getDebugState().engineState.phase === 'draw' && guard++ < 8) {
    const mv = Engine.chooseBestMove(app1.getDebugState().engineState, 0.8);
    app1.tapBoardStar(mv.a);
    app1.tapBoardStar(mv.b);
    await new Promise((r) => setTimeout(r, 40));
  }
  await waitFor(() => app2.getDebugState().engineState.turn === 2 && app2.getDebugState().engineState.phase === 'roll', 2500, 'turn reaches seat 2');

  // Right after Seat 1's final stroke arrives on Seat 2, Seat 2 must hold visual replay until Seat 1's stroke finishes
  const st2Before = app2.getDebugState();
  assert.ok(st2Before.aiReplay && st2Before.aiReplay.seat === 1, 'Seat 2 must finish rendering Seat 1 last stroke before unlocking');
  app2.renderFrame(Date.now());
  tapRegionById(app2, 'game_orb');
  assert.equal(st2Before.rollingInFlight, false, 'Seat 2 cannot roll over Seat 1 finishing stroke');

  // Complete Seat 1's die + visual replay on Seat 2 and also finish Seat 1's own last stroke timer
  if (st2Before.dieAnim) {
    st2Before.dieAnim.startedAt = Date.now() - 2000;
    st2Before.dieAnim.settledAt = Date.now() - 1100;
  }
  st2Before.aiReplay.until = Date.now() - 10;
  st2Before.aiReplayUntil = 0;
  st1.lastMyEdgeDoneAt = Date.now() - 500;
  app2.renderFrame(Date.now());

  // Now Seat 2 rolls -> Seat 1 starts Seat 2's rolling die animation
  tapRegionById(app2, 'game_orb');
  await waitFor(
    () => app2.getDebugState().engineState.phase === 'draw' && app1.getDebugState().dieAnim && app1.getDebugState().dieAnim.seat === 2,
    2500,
    'seat 1 receives seat 2 roll'
  );

  const oppDieLandAtOnApp1 = app1.getDebugState().dieAnim.settledAt;
  assert.ok(oppDieLandAtOnApp1 > Date.now() + 200, 'Seat 2 die should still be tumbling on Seat 1 screen');

  // Simulate Seat 2 finishing their die early / network jitter and drawing edge 1 (and edge 2 if >=2 steps) immediately
  const st2 = app2.getDebugState();
  st2.dieAnim.startedAt = Date.now() - 1200;
  st2.dieAnim.settledAt = Date.now() - 200;
  const mv2a = Engine.chooseBestMove(st2.engineState, 0.8);
  assert.ok(mv2a);
  const key2a = `${Math.min(mv2a.a, mv2a.b)}-${Math.max(mv2a.a, mv2a.b)}`;
  app2.tapBoardStar(mv2a.a);
  app2.tapBoardStar(mv2a.b);
  await waitFor(() => app1.getDebugState().edgeBorn[key2a] != null, 2000, 'seat 1 receives seat 2 first edge');

  const born1OnApp1 = app1.getDebugState().edgeBorn[key2a];
  assert.ok(
    born1OnApp1 >= oppDieLandAtOnApp1 + 200,
    `Seat 1 must delay Seat 2 edge (${born1OnApp1}) until after Seat 2 die lands (${oppDieLandAtOnApp1})`
  );

  // If Seat 2 has another step, draw edge 2 immediately and assert strictly sequential non-overlapping playback on Seat 1
  if (app2.getDebugState().engineState.turn === 2 && app2.getDebugState().engineState.phase === 'draw') {
    const mv2b = Engine.chooseBestMove(app2.getDebugState().engineState, 0.8);
    assert.ok(mv2b);
    const key2b = `${Math.min(mv2b.a, mv2b.b)}-${Math.max(mv2b.a, mv2b.b)}`;
    app2.tapBoardStar(mv2b.a);
    app2.tapBoardStar(mv2b.b);
    await waitFor(() => app1.getDebugState().edgeBorn[key2b] != null, 2000, 'seat 1 receives seat 2 second edge');
    const born2OnApp1 = app1.getDebugState().edgeBorn[key2b];
    assert.ok(
      born2OnApp1 >= born1OnApp1 + 580,
      `Seat 2 second edge (${born2OnApp1}) must wait for first edge stroke to complete (${born1OnApp1} + 480ms)`
    );
  }
});

test('Effortless wrist-flip rolling: single 50-deg wrist flip and light twist-and-back roll immediately while slow posture tilt stays ignored', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const c1 = hub.createClient('openid_wrist_flip_1');
  const wxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '翻腕旅人' });
  const app = createWeChatApp({
    wxEnv,
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  app.startStreakMatch({ restart: true });
  assert.equal(app.getDebugState().engineState.phase, 'roll');

  // 1. Slow posture shift (rotating 65 deg slowly over 1.0s = 65 deg/s) -> must NOT falsely trigger
  let tMs = 80_000;
  for (let i = 0; i <= 20; i++) {
    const rad = (i / 20) * (65 * Math.PI / 180);
    const fired = app.handleAccelerometerSample({ x: Math.sin(rad), y: 0.1, z: -Math.cos(rad) }, tMs + i * 50);
    assert.equal(fired, false, `Slow posture tilt step ${i} must not trigger roll`);
  }
  assert.equal(app.getDebugState().engineState.phase, 'roll');

  // 2. Single effortless wrist flip (turning wrist ~55 deg in 180ms with near-zero arm acceleration, |g| == 1.0) -> triggers immediately!
  tMs = 85_000;
  app.handleAccelerometerSample({ x: 0.0, y: 0.30, z: -0.954 }, tMs);
  app.handleAccelerometerSample({ x: 0.42, y: 0.29, z: -0.860 }, tMs + 80);
  const flipFired = app.handleAccelerometerSample({ x: 0.80, y: 0.25, z: -0.545 }, tMs + 180);
  assert.equal(flipFired, true, 'Single casual ~55-deg wrist flip should roll dice immediately without swinging arm');
  assert.equal(app.getDebugState().engineState.phase, 'draw');
  assert.equal(app.getDebugState().dieAnim.viaShake, true);

  // 3. Light wrist twist-and-back (~32 deg out + ~32 deg back in 240ms) on a fresh match -> triggers cleanly!
  const app2 = createWeChatApp({
    wxEnv: createMockWxEnv({ cloudClient: hub.createClient('openid_wrist_flip_2'), initialNickname: '轻翻旅人' }),
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app2.destroy());
  await app2.boot();
  app2.startStreakMatch({ restart: true });

  const t2 = 90_000;
  app2.handleAccelerometerSample({ x: 0.0, y: 0.25, z: -0.968 }, t2);
  const half1 = app2.handleAccelerometerSample({ x: 0.52, y: 0.24, z: -0.820 }, t2 + 110);
  assert.equal(half1, false, 'Small 31-deg half twist waits for return twist');
  const half2 = app2.handleAccelerometerSample({ x: -0.02, y: 0.25, z: -0.968 }, t2 + 230);
  assert.equal(half2, true, 'Returning from a light 31-deg wrist twist should roll dice effortlessly');
  assert.equal(app2.getDebugState().engineState.phase, 'draw');
});
