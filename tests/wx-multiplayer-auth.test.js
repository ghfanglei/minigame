'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const Engine = require('../engine.js');
const { createAppServer } = require('../server.js');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');

function createMockContext2D(recordedTexts) {
  return {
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
    fillText(txt) {
      if (recordedTexts) recordedTexts.push(String(txt));
    },
    measureText(txt) {
      return { width: String(txt || '').length * 10 };
    },
    createRadialGradient() {
      return { addColorStop() {} };
    },
    createLinearGradient() {
      return { addColorStop() {} };
    }
  };
}

function createMockCanvas(recordedTexts) {
  const ctx = createMockContext2D(recordedTexts);
  return {
    width: 375,
    height: 812,
    getContext() {
      return ctx;
    }
  };
}

function createRealWsMockWxEnv(opts = {}) {
  const store = new Map();
  let hideCb = null;
  let showCb = null;
  let keyboardConfirmCb = null;
  let keyboardCompleteCb = null;
  const createdButtons = [];
  const activeWsList = [];
  const keyboardCalls = [];
  const vibrateCalls = [];
  const modalCalls = [];
  const audioPlayLog = [];
  const loginDelayMs = opts.loginDelayMs != null ? opts.loginDelayMs : 5;
  const loginCode = opts.loginCode || ('wx_code_' + Math.random().toString(36).slice(2, 8));
  const launchQuery = opts.launchQuery || {};
  const winInfo = opts.windowInfo || {
    windowWidth: 393,
    windowHeight: 851,
    pixelRatio: 2,
    safeArea: { top: 36, bottom: 803, left: 0, right: 393 }
  };
  const platform = opts.platform || 'android';

  return {
    store,
    createdButtons,
    activeWsList,
    keyboardCalls,
    vibrateCalls,
    modalCalls,
    audioPlayLog,
    triggerHide() { if (hideCb) hideCb(); },
    triggerShow(showOpts) { if (showCb) showCb(showOpts || { query: {} }); },
    confirmKeyboard(value) {
      if (keyboardConfirmCb) keyboardConfirmCb({ value });
    },
    forceDropSockets() {
      for (const ws of activeWsList.slice()) {
        try { ws.close(); } catch (_) {}
      }
    },
    getWindowInfo() {
      return Object.assign({}, winInfo);
    },
    getSystemInfoSync() {
      return Object.assign({ platform }, winInfo);
    },
    getMenuButtonBoundingClientRect() {
      return { top: 36, bottom: 68, height: 32, left: 296, width: 87 };
    },
    getStorageSync(k) {
      return store.has(k) ? store.get(k) : '';
    },
    setStorageSync(k, v) {
      store.set(k, String(v));
    },
    removeStorageSync(k) {
      store.delete(k);
    },
    createCanvas() {
      return createMockCanvas();
    },
    createWebAudioContext() {
      return null;
    },
    createInnerAudioContext() {
      const inst = {
        src: '',
        loop: false,
        volume: 1,
        onError() {},
        stop() {},
        pause() {},
        destroy() {},
        play() {
          audioPlayLog.push({ src: this.src, ts: Date.now() });
        }
      };
      return inst;
    },
    vibrateShort(vOpts) { vibrateCalls.push(vOpts || {}); },
    onHide(cb) { hideCb = cb; },
    offHide() { hideCb = null; },
    onShow(cb) { showCb = cb; },
    offShow() { showCb = null; },
    onTouchStart() {},
    onTouchMove() {},
    onTouchEnd() {},
    showShareMenu() {},
    onShareAppMessage() {},
    onShareTimeline() {},
    shareAppMessage() {},
    setUserCloudStorage() {},
    getLaunchOptionsSync() {
      return { query: launchQuery };
    },
    login(loginOpts = {}) {
      setTimeout(() => {
        if (typeof loginOpts.success === 'function') loginOpts.success({ code: loginCode });
      }, loginDelayMs);
    },
    createUserInfoButton(cfg) {
      const btn = {
        cfg,
        shown: false,
        destroyed: false,
        _onTap: null,
        show() { this.shown = true; },
        hide() { this.shown = false; },
        destroy() { this.destroyed = true; this.shown = false; },
        onTap(cb) { this._onTap = cb; },
        simulateTap(res) { if (this._onTap) this._onTap(res); }
      };
      createdButtons.push(btn);
      return btn;
    },
    showKeyboard(cfg) {
      keyboardCalls.push(cfg);
    },
    hideKeyboard() {},
    onKeyboardConfirm(cb) { keyboardConfirmCb = cb; },
    offKeyboardConfirm(cb) { if (keyboardConfirmCb === cb) keyboardConfirmCb = null; },
    onKeyboardComplete(cb) { keyboardCompleteCb = cb; },
    offKeyboardComplete(cb) { if (keyboardCompleteCb === cb) keyboardCompleteCb = null; },
    showToast() {},
    showModal(mOpts = {}) {
      modalCalls.push(mOpts);
    },
    connectSocket({ url }) {
      const ws = new WebSocket(url);
      activeWsList.push(ws);
      const task = {
        _openCbs: [],
        _msgCbs: [],
        _errCbs: [],
        _closeCbs: [],
        onOpen(cb) { this._openCbs.push(cb); },
        onMessage(cb) { this._msgCbs.push(cb); },
        onError(cb) { this._errCbs.push(cb); },
        onClose(cb) { this._closeCbs.push(cb); },
        send({ data }) {
          ws.send(data);
        },
        close() {
          try { ws.close(); } catch (_) {}
        }
      };
      ws.addEventListener('open', () => {
        for (const cb of task._openCbs) cb();
      });
      ws.addEventListener('message', (ev) => {
        for (const cb of task._msgCbs) cb({ data: String(ev.data) });
      });
      ws.addEventListener('error', (err) => {
        for (const cb of task._errCbs) cb(err);
      });
      ws.addEventListener('close', () => {
        const idx = activeWsList.indexOf(ws);
        if (idx >= 0) activeWsList.splice(idx, 1);
        for (const cb of task._closeCbs) cb();
      });
      return task;
    },
    async request(reqOpts = {}) {
      try {
        const res = await fetch(reqOpts.url, {
          method: reqOpts.method || 'GET',
          headers: reqOpts.header,
          body: reqOpts.data ? JSON.stringify(reqOpts.data) : undefined
        });
        const data = await res.json().catch(() => ({}));
        if (typeof reqOpts.success === 'function') {
          reqOpts.success({ statusCode: res.status, data });
        }
      } catch (err) {
        if (typeof reqOpts.fail === 'function') reqOpts.fail(err);
      }
    }
  };
}

async function waitFor(predicate, timeoutMs = 4000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

function tapRegionById(app, regionId) {
  const regs = app.getHitRegions();
  const reg = regs.find((r) => r.id === regionId);
  assert.ok(reg, `Hit region "${regionId}" should exist in active frame`);
  const x = reg.kind === 'circle' ? reg.cx : reg.x + reg.w / 2;
  const y = reg.kind === 'circle' ? reg.cy : reg.y + reg.h / 2;
  app.tapAt(x, y);
}

test('Multiplayer E2E: host + friend join via share card before wx.login, sync real nicknames, play turns, reconnect without unauthorized_client', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-wx-mp-'));
  const tmpLb = path.join(tmpDir, 'daily-lb.json');
  const appSrv = createAppServer({ leaderboardFile: tmpLb });
  await new Promise((res) => appSrv.server.listen(0, '127.0.0.1', res));
  const { port } = appSrv.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const hostTexts = [];
  const friendTexts = [];
  const hostWx = createRealWsMockWxEnv({ loginCode: 'host_code_001', loginDelayMs: 5 });
  const hostApp = createWeChatApp({
    wxEnv: hostWx,
    canvas: createMockCanvas(hostTexts),
    config: { API_BASE_URL: baseUrl, ENABLE_WX_LOGIN: true, getApiBaseUrl: () => baseUrl }
  });

  let friendApp = null;
  let friendWx = null;

  t.after(async () => {
    hostApp.destroy();
    if (friendApp) friendApp.destroy();
    await appSrv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Host boots, sees wx.createUserInfoButton on Home, authorizes real nickname
  await hostApp.boot();
  hostApp.renderFrame(Date.now());
  assert.equal(hostWx.createdButtons.length, 1, 'Home should create transparent wx.createUserInfoButton for unauthorized user');
  assert.equal(hostWx.createdButtons[0].shown, true);

  hostWx.createdButtons[0].simulateTap({ userInfo: { nickName: '林星河' } });
  await waitFor(() => hostApp.getDebugState().nickname === '林星河', 2000, 'host nickname authorized');
  hostApp.renderFrame(Date.now());
  assert.equal(hostWx.createdButtons[0].destroyed, true, 'UserInfoButton must be destroyed after authorization');

  // 2. Host opens room modal and creates a room
  tapRegionById(hostApp, 'home_room');
  await waitFor(() => Boolean(hostApp.getDebugState().roomData && hostApp.getDebugState().roomData.code), 3000, 'host room created');
  const roomCode = hostApp.getDebugState().roomData.code;
  assert.equal(hostApp.getDebugState().roomData.seats[0].name, '林星河');

  // 2b. Verify room waiting state & primary button linkage when playerCount < 2
  hostTexts.length = 0;
  hostApp.renderFrame(Date.now());
  assert.ok(hostTexts.includes('等待好友加入 (1/4)'), 'Primary button should show 等待好友加入 (1/4) when alone');
  tapRegionById(hostApp, 'room_start');
  assert.equal(hostApp.getDebugState().screen, 'home', 'Should not start match with < 2 players');
  assert.equal(hostApp.getDebugState().toast && hostApp.getDebugState().toast.text, '先邀请一位好友加入吧');

  // Click empty seat 2 (index 1) -> marks invitedSeats[1], renders waiting state; click bottom share -> marks seat 3 (index 2)
  tapRegionById(hostApp, 'room_invite_1');
  assert.equal(hostApp.getDebugState().invitedSeats[1], true);
  hostTexts.length = 0;
  hostApp.renderFrame(Date.now());
  assert.ok(hostTexts.includes('已发邀请'), 'Invited empty seat should display 已发邀请');

  tapRegionById(hostApp, 'room_share');
  assert.equal(hostApp.getDebugState().invitedSeats[2], true, 'Bottom share should mark next unmarked empty seat');
  const vibBeforeJoin = hostWx.vibrateCalls.length;

  // 3. Friend cold-launches via share card BEFORE wx.login finishes (delayed login simulates race condition!)
  friendWx = createRealWsMockWxEnv({
    loginCode: 'friend_code_002',
    loginDelayMs: 120,
    launchQuery: { room: roomCode, inviter: '林星河' }
  });
  friendApp = createWeChatApp({
    wxEnv: friendWx,
    canvas: createMockCanvas(friendTexts),
    config: { API_BASE_URL: baseUrl, ENABLE_WX_LOGIN: true, getApiBaseUrl: () => baseUrl }
  });

  const friendBootPromise = friendApp.boot();
  // Wait for Friend to join room BEFORE wx.login finishes
  await waitFor(() => Boolean(friendApp.getDebugState().roomData && friendApp.getDebugState().mySeat === 2), 3000, 'friend joined seat 2');
  const clientIdBeforeLogin = friendApp.getDebugState().roomClientId;

  // Now wait for wx.login to complete (which updates st.userId to wx_dev_...)
  await friendBootPromise;
  assert.match(friendApp.getDebugState().userId, /^wx_dev_/);
  assert.equal(friendApp.getDebugState().roomClientId, clientIdBeforeLogin, 'roomClientId must remain immutable across wx.login');

  // 4. Friend declines wx.createUserInfoButton in room and sets custom nickname via wx.showKeyboard fallback
  friendApp.renderFrame(Date.now());
  const friendAuthBtn = friendWx.createdButtons[friendWx.createdButtons.length - 1];
  assert.ok(friendAuthBtn && friendAuthBtn.shown, 'Friend room seat should show UserInfoButton');
  friendAuthBtn.simulateTap({ userInfo: { nickName: '微信用户' } });
  assert.equal(friendAuthBtn.destroyed, true, 'UserInfoButton must be destroyed after decline');
  assert.equal(friendWx.keyboardCalls.length, 1, 'Declining auth should open wx.showKeyboard fallback');

  friendWx.confirmKeyboard('苏月白');
  await waitFor(() => {
    const hSeats = hostApp.getDebugState().roomData && hostApp.getDebugState().roomData.seats;
    return Boolean(hSeats && hSeats[1] && hSeats[1].name === '苏月白');
  }, 3000, 'friend real nickname synced to host');

  // Verify seat 2 waiting state cleared, medium haptic + Mi->Sol audio + toast + bounce anim triggered ONCE on host, and no duplicate re-trigger on repeat sync!
  assert.equal(Boolean(hostApp.getDebugState().invitedSeats[1]), false, 'Seat 2 waiting state must clear after friend joins');
  assert.ok(hostApp.getDebugState().roomJoinAnims[1] > 0, 'Seat 2 should have join bounce animation timestamp');
  assert.ok(hostWx.vibrateCalls.length > vibBeforeJoin, 'Host should receive medium haptic alert when friend joins');
  assert.equal(hostWx.vibrateCalls[hostWx.vibrateCalls.length - 1].type, 'medium');
  assert.ok(
    hostApp.getDebugState().toast && String(hostApp.getDebugState().toast.text).includes('加入了房间，可以开始对战了'),
    'Host should see friendly join toast'
  );
  await new Promise((r) => setTimeout(r, 130));
  const chimeNotes = hostWx.audioPlayLog.filter((a) => a.src.includes('pentatonic_3') || a.src.includes('pentatonic_4'));
  assert.ok(chimeNotes.some((a) => a.src.includes('pentatonic_3')), 'Should play Mi (pentatonic_3)');
  assert.ok(chimeNotes.some((a) => a.src.includes('pentatonic_4')), 'Should play Sol (pentatonic_4) after 90ms');

  // Repeat room sync should NOT re-trigger vibration or chime
  const vibCountAfterJoin = hostWx.vibrateCalls.length;
  hostApp.roomSocket.ensureConnected(hostApp.getDebugState().nickname);
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(hostWx.vibrateCalls.length, vibCountAfterJoin, 'Repeat sync must not re-trigger haptic alert');

  hostTexts.length = 0;
  hostApp.renderFrame(Date.now());
  assert.ok(hostTexts.includes('开始联机对战 (2/4)'), 'Host primary button should show 开始联机对战 (2/4)');

  friendTexts.length = 0;
  friendApp.renderFrame(Date.now());
  assert.ok(friendTexts.includes('等待房主开始 (2/4)'), 'Friend primary button should show 等待房主开始 (2/4)');

  // 5. Host starts the match -> both enter game with real nicknames and NO removed items
  tapRegionById(hostApp, 'room_start');
  await waitFor(() => (
    hostApp.getDebugState().screen === 'game' &&
    friendApp.getDebugState().screen === 'game' &&
    hostApp.getDebugState().engineState &&
    friendApp.getDebugState().engineState
  ), 3000, 'both players in game');

  hostTexts.length = 0;
  friendTexts.length = 0;
  const hostRegions = new Set(hostApp.getHitRegions().map((r) => r.id));
  const friendRegions = new Set(friendApp.getHitRegions().map((r) => r.id));
  for (const removedId of ['game_reroll', 'game_bank', 'game_rewind', 'game_hint']) {
    assert.equal(hostRegions.has(removedId), false, `Host must not have ${removedId}`);
    assert.equal(friendRegions.has(removedId), false, `Friend must not have ${removedId}`);
  }
  assert.ok(hostTexts.includes('林星河'), 'Host score strip renders host nickname');
  assert.ok(hostTexts.includes('苏月白'), 'Host score strip renders friend nickname');
  assert.ok(friendTexts.includes('林星河'), 'Friend score strip renders host nickname');
  assert.ok(friendTexts.includes('苏月白'), 'Friend score strip renders friend nickname');

  // 6. Host (Seat 1) rolls and completes turn -> turn passes to Friend (Seat 2)
  tapRegionById(hostApp, 'game_orb');
  await waitFor(() => hostApp.getDebugState().engineState.phase === 'draw', 3000, 'host rolled');
  assert.notEqual(hostApp.getDebugState().toast && hostApp.getDebugState().toast.text, 'unauthorized_client');

  let safety = 0;
  while (hostApp.getDebugState().engineState.turn === 1 && hostApp.getDebugState().engineState.phase === 'draw' && safety++ < 10) {
    const es = hostApp.getDebugState().engineState;
    const prevEdges = es.edges.length;
    const mv = Engine.chooseBestMove(es, 0.8);
    assert.ok(mv, 'host has valid move');
    hostApp.tapBoardStar(mv.a);
    hostApp.tapBoardStar(mv.b);
    await waitFor(() => hostApp.getDebugState().engineState.edges.length > prevEdges, 3000, 'host edge synced');
  }

  await waitFor(() => (
    friendApp.getDebugState().engineState.turn === 2 &&
    friendApp.getDebugState().engineState.phase === 'roll'
  ), 3000, 'turn passed to friend seat 2');

  // 7. Friend (Seat 2) rolls WITHOUT unauthorized_client!
  tapRegionById(friendApp, 'game_orb');
  await waitFor(() => (
    friendApp.getDebugState().engineState.phase === 'draw' &&
    hostApp.getDebugState().engineState.phase === 'draw'
  ), 3000, 'friend rolled successfully');
  assert.equal(
    Boolean(friendApp.getDebugState().toast && String(friendApp.getDebugState().toast.text).includes('unauthorized')),
    false,
    'Friend must never hit unauthorized_client'
  );

  // 8. Simulate Friend disconnect + background resume (onShow) mid-turn, then Friend draws an edge!
  friendWx.forceDropSockets();
  await waitFor(() => !friendApp.roomSocket.isConnected(), 2000, 'friend socket dropped');

  friendWx.triggerShow({});
  await waitFor(() => friendApp.roomSocket.isConnected(), 3000, 'friend socket reconnected onShow');

  const esBeforeFriendMove = friendApp.getDebugState().engineState;
  const edgesBefore = esBeforeFriendMove.edges.length;
  const friendMove = Engine.chooseBestMove(esBeforeFriendMove, 0.8);
  assert.ok(friendMove, 'friend has valid move after reconnect');
  friendApp.tapBoardStar(friendMove.a);
  friendApp.tapBoardStar(friendMove.b);

  await waitFor(() => (
    friendApp.getDebugState().engineState.edges.length > edgesBefore &&
    hostApp.getDebugState().engineState.edges.length > edgesBefore
  ), 3000, 'friend move after reconnect synced to both clients');

  assert.equal(
    Boolean(friendApp.getDebugState().toast && String(friendApp.getDebugState().toast.text).includes('unauthorized')),
    false,
    'Friend must never hit unauthorized_client after reconnect'
  );
});

test('Android bottom safe area lifts the central roll orb and label at least 28px above safeArea.bottom', () => {
  // Case 1: Android reporting safeArea.bottom = 803 on 851px tall screen (48px virtual nav bar)
  const wx1 = createRealWsMockWxEnv({
    platform: 'android',
    windowInfo: {
      windowWidth: 393,
      windowHeight: 851,
      pixelRatio: 2,
      safeArea: { top: 36, bottom: 803, left: 0, right: 393 }
    }
  });
  const app1 = createWeChatApp({
    wxEnv: wx1,
    canvas: createMockCanvas(),
    config: { API_BASE_URL: '', ENABLE_WX_LOGIN: false }
  });
  app1.startStageOrChallenge('stage', 12345);
  const layout1 = app1.computeGameLayout();
  assert.equal(layout1.safeBottom, 48);
  assert.ok(
    layout1.orbLabelY + 6 <= 803 - 28,
    `Label bottom (${layout1.orbLabelY + 6}) must be >= 28px above safeArea.bottom (803)`
  );
  const regs1 = app1.getHitRegions();
  const orbReg1 = regs1.find((r) => r.id === 'game_orb');
  const labelReg1 = regs1.find((r) => r.id === 'game_orb_label');
  assert.ok(orbReg1 && labelReg1);
  assert.ok(orbReg1.cy + orbReg1.r <= 803 - 28, 'Orb hit circle must sit cleanly above bottom safe area');
  assert.ok(labelReg1.y + labelReg1.h <= 803 - 20, 'Orb label hit rect must sit cleanly above bottom safe area');
  app1.destroy();

  // Case 2: Android ROM where safeArea.bottom equals windowHeight (851)
  const wx2 = createRealWsMockWxEnv({
    platform: 'android',
    windowInfo: {
      windowWidth: 393,
      windowHeight: 851,
      pixelRatio: 2,
      safeArea: { top: 36, bottom: 851, left: 0, right: 393 }
    }
  });
  const app2 = createWeChatApp({
    wxEnv: wx2,
    canvas: createMockCanvas(),
    config: { API_BASE_URL: '', ENABLE_WX_LOGIN: false }
  });
  app2.startStageOrChallenge('stage', 12345);
  const layout2 = app2.computeGameLayout();
  assert.ok(layout2.safeBottom >= 16, 'Android fallback safeBottom should protect against full-height nav bar overlap');
  assert.ok(layout2.orbLabelY + 6 <= 851 - 44, 'Roll label should still clear Android 3-button nav bar');
  app2.destroy();
});

test('Waiting room keep-alive across onHide/onShow, exit confirm modal after invite, expired room recovery, and 15-min waiting TTL', async (t) => {
  const { RoomManager } = require('../room-core.js');
  // 1. Verify 15-min waiting room TTL in RoomManager (survives host disconnect for 14 min, pruned at 15 min)
  let fakeNow = 1_000_000;
  const rm = new RoomManager({ engine: Engine, nowFn: () => fakeNow });
  const created = rm.createRoom({ clientId: 'host_ttl', name: '房主', maxPlayers: 4 });
  assert.equal(created.ok, true);
  const ttlCode = created.room.code;
  rm.markDisconnected({ clientId: 'host_ttl', now: fakeNow + 1000 });
  fakeNow += 14 * 60 * 1000;
  assert.equal(rm.pruneIdleRooms(fakeNow).length, 0, 'Waiting room must remain alive at 14 minutes');
  assert.ok(rm.rooms.has(ttlCode));
  fakeNow += 2 * 60 * 1000;
  assert.deepEqual(rm.pruneIdleRooms(fakeNow), [ttlCode], 'Waiting room should prune after 15 minutes idle');

  // 2. Real WS server: host backgrounds & reconnects without losing room, exit confirm modal, expired room UI
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-wx-keepalive-'));
  const tmpLb = path.join(tmpDir, 'daily-lb.json');
  const appSrv = createAppServer({ leaderboardFile: tmpLb });
  await new Promise((res) => appSrv.server.listen(0, '127.0.0.1', res));
  const { port } = appSrv.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const hostWx = createRealWsMockWxEnv({ loginCode: 'keepalive_host' });
  const hostTexts = [];
  const hostApp = createWeChatApp({
    wxEnv: hostWx,
    canvas: createMockCanvas(hostTexts),
    config: { API_BASE_URL: baseUrl, ENABLE_WX_LOGIN: true, getApiBaseUrl: () => baseUrl }
  });

  const guestWx = createRealWsMockWxEnv({ loginCode: 'expired_guest' });
  const guestTexts = [];
  const guestApp = createWeChatApp({
    wxEnv: guestWx,
    canvas: createMockCanvas(guestTexts),
    config: { API_BASE_URL: baseUrl, ENABLE_WX_LOGIN: true, getApiBaseUrl: () => baseUrl }
  });

  t.after(async () => {
    hostApp.destroy();
    guestApp.destroy();
    await appSrv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  await hostApp.boot();
  tapRegionById(hostApp, 'home_room');
  await waitFor(() => Boolean(hostApp.getDebugState().roomData && hostApp.getDebugState().roomData.code), 3000, 'host created room');
  const origCode = hostApp.getDebugState().roomData.code;

  // Mark invite on seat 2 -> background (onHide) + drop socket -> foreground (onShow)
  tapRegionById(hostApp, 'room_invite_1');
  assert.equal(hostApp.getDebugState().invitedSeats[1], true);

  hostWx.triggerHide();
  hostWx.forceDropSockets();
  await waitFor(() => !hostApp.roomSocket.isConnected(), 2000, 'socket dropped in background');
  assert.equal(hostApp.getDebugState().roomCode, origCode, 'onHide must NEVER clear or change roomCode');
  assert.equal(hostApp.getDebugState().modal, 'room', 'onHide must NEVER exit room modal');

  hostWx.triggerShow({});
  await waitFor(() => hostApp.roomSocket.isConnected() && hostApp.getDebugState().roomData && hostApp.getDebugState().roomData.code === origCode, 3000, 'reconnected to original room onShow');

  // Tap back button after invite -> must show confirm modal, cancel keeps room, confirm exits
  const prevModals = hostWx.modalCalls.length;
  tapRegionById(hostApp, 'room_close');
  assert.equal(hostWx.modalCalls.length, prevModals + 1, 'Tapping back after invite must trigger confirm modal');
  assert.ok(String(hostWx.modalCalls[hostWx.modalCalls.length - 1].content).includes('邀请会失效'));
  assert.equal(hostApp.getDebugState().modal, 'room', 'Room remains open before confirm');
  hostWx.modalCalls[hostWx.modalCalls.length - 1].success({ confirm: false });
  assert.equal(hostApp.getDebugState().modal, 'room', 'Canceling modal keeps room open');

  tapRegionById(hostApp, 'room_close');
  hostWx.modalCalls[hostWx.modalCalls.length - 1].success({ confirm: true });
  assert.equal(hostApp.getDebugState().modal, null, 'Confirming modal closes room');
  assert.equal(Object.keys(hostApp.getDebugState().invitedSeats).length, 0);

  // Guest opens expired/nonexistent room -> friendly expired card + Create New Room CTA
  await guestApp.boot();
  guestApp.openRoomModal('9999');
  await waitFor(() => Boolean(guestApp.getDebugState().roomExpired), 3000, 'expired room state shown');
  guestTexts.length = 0;
  guestApp.renderFrame(Date.now());
  assert.ok(guestTexts.includes('该星图房间已过期或已关闭'), 'Friendly expired text should be rendered');
  assert.ok(guestTexts.includes('创建新房间'), 'Create new room CTA should be rendered');

  tapRegionById(guestApp, 'room_expired_create');
  await waitFor(() => !guestApp.getDebugState().roomExpired && Boolean(guestApp.getDebugState().roomData && guestApp.getDebugState().roomData.code), 3000, 'guest created fresh room from expired prompt');
});
