'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createAppServer } = require('../server.js');
const { syncWxMinigame } = require('../scripts/sync-wx-minigame.js');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');
const { parseLaunchQuery } = require('../wx-minigame/src/wx-share.js');
const { initOpenDataContext } = require('../wx-minigame/openDataContext/index.js');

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
    },
    toTempFilePath(opts = {}) {
      setTimeout(() => {
        if (typeof opts.success === 'function') {
          opts.success({ tempFilePath: 'wxfile://tmp/card_5_4.png' });
        }
      }, 5);
    }
  };
}

function createMockWxEnv(baseUrl) {
  const store = new Map();
  let hideCb = null;
  let showCb = null;
  let touchStartCb = null;
  let touchMoveCb = null;
  let touchEndCb = null;
  const openMessages = [];
  const sharedCanvas = createMockCanvas();
  const sharedAd = {
    _onClose: null,
    _onError: null,
    onLoad() {},
    onError(cb) { this._onError = cb; },
    onClose(cb) { this._onClose = cb; },
    load() { return Promise.resolve(); },
    show() {
      setTimeout(() => {
        if (this._onClose) this._onClose({ isEnded: true });
      }, 15);
      return Promise.resolve();
    }
  };

  return {
    openMessages,
    sharedCanvas,
    triggerHide() { if (hideCb) hideCb(); },
    triggerShow(opts) { if (showCb) showCb(opts); },
    getSystemInfoSync() {
      return { windowWidth: 375, windowHeight: 812, pixelRatio: 2 };
    },
    getMenuButtonBoundingClientRect() {
      return { top: 24, height: 32, left: 278, width: 87 };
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
    vibrateShort() {},
    onHide(cb) { hideCb = cb; },
    offHide() { hideCb = null; },
    onShow(cb) { showCb = cb; },
    offShow() { showCb = null; },
    onTouchStart(cb) { touchStartCb = cb; },
    onTouchMove(cb) { touchMoveCb = cb; },
    onTouchEnd(cb) { touchEndCb = cb; },
    showShareMenu() {},
    onShareAppMessage() {},
    onShareTimeline() {},
    shareAppMessage() {},
    setUserCloudStorage() {},
    getLaunchOptionsSync() {
      return { query: {} };
    },
    login(opts = {}) {
      setTimeout(() => {
        if (typeof opts.success === 'function') opts.success({ code: 'mock_wx_code_abc' });
      }, 5);
    },
    showToast() {},
    showModal() {},
    createRewardedVideoAd() {
      return sharedAd;
    },
    getOpenDataContext() {
      return {
        canvas: sharedCanvas,
        postMessage(msg) { openMessages.push(msg); }
      };
    },
    async request(opts = {}) {
      try {
        const res = await fetch(opts.url, {
          method: opts.method || 'GET',
          headers: opts.header,
          body: opts.data ? JSON.stringify(opts.data) : undefined
        });
        const data = await res.json().catch(() => ({}));
        if (typeof opts.success === 'function') {
          opts.success({ statusCode: res.status, data });
        }
      } catch (err) {
        if (typeof opts.fail === 'function') opts.fail(err);
      }
    },
    // Keep unused callbacks referenced cleanly
    _touchFns: () => ({ touchStartCb, touchMoveCb, touchEndCb })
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

test('wx-minigame package sync meets 2.2MB budget and preserves required project structure', () => {
  const report = syncWxMinigame({ quiet: true });
  assert.equal(report.withinBudget, true);
  assert.ok(report.totalBytes > 100000);
  assert.ok(report.totalBytes <= report.limitBytes);

  const wxRoot = path.resolve(__dirname, '../wx-minigame');
  const required = [
    'game.json',
    'project.config.json',
    'game.js',
    'README.md',
    'openDataContext/index.js',
    'src/config.js',
    'src/wx-app.js',
    'src/wx-ui.js',
    'src/wx-audio.js',
    'src/wx-share.js',
    'src/wx-transport.js',
    'shared/engine.js',
    'shared/streak-config.js',
    'shared/collection-catalog.js',
    'shared/adapter.js',
    'shared/ad-manager.js',
    'shared/watercolor-renderer.js',
    'assets/icon-144.png',
    'assets/icon-512.png'
  ];
  for (const rel of required) {
    assert.equal(fs.existsSync(path.join(wxRoot, rel)), true, `Missing required wx file: ${rel}`);
  }
});

test('POST /api/wx/login provides deterministic dev fallback identity and profile payload', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-wx-login-'));
  const tmpLb = path.join(tmpDir, 'daily-lb.json');
  const appSrv = createAppServer({ leaderboardFile: tmpLb });
  await new Promise((res) => appSrv.server.listen(0, '127.0.0.1', res));
  const { port } = appSrv.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await appSrv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const r1 = await fetch(`${baseUrl}/api/wx/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'wx_code_test_1', nickname: '小胖星一号' })
  });
  assert.equal(r1.status, 200);
  const d1 = await r1.json();
  assert.equal(d1.ok, true);
  assert.equal(d1.isDevFallback, true);
  assert.match(d1.userId, /^wx_dev_[0-9a-f]{16}$/);
  assert.equal(d1.user.nickname, '小胖星一号');
  assert.ok(d1.collection && typeof d1.collection.stardust === 'number');

  // Same login code yields identical userId
  const r2 = await fetch(`${baseUrl}/api/wx/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code: 'wx_code_test_1' })
  });
  const d2 = await r2.json();
  assert.equal(d2.userId, d1.userId);
  assert.equal(d2.user.nickname, '小胖星一号');
});

test('Headless wx-minigame runs full tutorial -> streak -> hint/rewind -> onHide snapshot -> leaderboard & openDataContext -> collection -> 5:4 share card', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-wx-e2e-'));
  const tmpLb = path.join(tmpDir, 'daily-lb.json');
  const appSrv = createAppServer({ leaderboardFile: tmpLb });
  await new Promise((res) => appSrv.server.listen(0, '127.0.0.1', res));
  const { port } = appSrv.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const mockWx = createMockWxEnv(baseUrl);
  const mainCanvas = createMockCanvas();
  const app = createWeChatApp({
    wxEnv: mockWx,
    canvas: mainCanvas,
    config: {
      API_BASE_URL: baseUrl,
      AD_UNIT_IDS: { default: 'adunit-test-reward', interstitial: '' },
      ENABLE_WX_LOGIN: true,
      getApiBaseUrl: () => baseUrl
    }
  });

  t.after(async () => {
    app.destroy();
    await appSrv.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  // 1. Silent wx.login + home boot
  await app.boot();
  const st0 = app.getDebugState();
  assert.equal(st0.loggedIn, true);
  assert.match(st0.userId, /^wx_dev_[0-9a-f]{16}$/);
  assert.equal(st0.screen, 'home');

  // 2. Tutorial 3 steps -> automatic transition into Streak Stage 1
  tapRegionById(app, 'tab_tutorial');
  assert.equal(app.getDebugState().homeMode, 'tutorial');
  tapRegionById(app, 'home_start');

  await waitFor(() => app.getDebugState().screen === 'game' && app.getDebugState().mode === 'tutorial' && app.getDebugState().tutorialStep === 1, 2000, 'tutorial step 1');
  app.tapBoardStar(0);
  app.tapBoardStar(2);

  await waitFor(() => app.getDebugState().mode === 'tutorial' && app.getDebugState().tutorialStep === 2, 2000, 'tutorial step 2');
  app.tapBoardStar(1);
  app.tapBoardStar(3);

  await waitFor(() => app.getDebugState().mode === 'tutorial' && app.getDebugState().tutorialStep === 3, 2000, 'tutorial step 3');
  app.tapBoardStar(0);
  app.tapBoardStar(1);

  await waitFor(() => app.getDebugState().mode === 'streak' && app.getDebugState().stageNum === 1 && Boolean(app.getDebugState().runId), 3000, 'streak stage 1 active');

  // 3. Roll die, trigger Hint rewarded ad, draw recommended edge, trigger Rewind rewarded ad, then onHide snapshot
  tapRegionById(app, 'game_orb');
  await waitFor(() => {
    const es = app.getDebugState().engineState;
    return es && es.turn === 1 && es.phase === 'draw' && es.stepsLeft >= 1;
  }, 2000, 'player draw phase');

  tapRegionById(app, 'game_hint');
  await waitFor(() => {
    const d = app.getDebugState();
    return d.hintsLeft === 1 && Boolean(d.hintEdge);
  }, 2000, 'hint rewarded');

  const hint = app.getDebugState().hintEdge;
  app.tapBoardStar(hint.a);
  app.tapBoardStar(hint.b);
  await waitFor(() => app.getDebugState().engineState.edges.length === 1, 2000, 'edge drawn');

  tapRegionById(app, 'game_rewind');
  await waitFor(() => {
    const es = app.getDebugState().engineState;
    return es && es.rewindsUsed === 1 && es.edges.length === 0;
  }, 2000, 'rewind executed');

  // Redraw edge before onHide so snapshot has real actions to persist
  app.tapBoardStar(hint.a);
  app.tapBoardStar(hint.b);
  await waitFor(() => app.getDebugState().engineState.edges.length === 1, 2000, 'edge redrawn');
  mockWx.triggerHide();

  await waitFor(async () => {
    const profRes = await fetch(`${baseUrl}/api/profile?userId=${encodeURIComponent(app.getDebugState().userId)}`);
    const prof = await profRes.json();
    return Boolean(prof.activeRun && prof.activeRun.snapshot && Array.isArray(prof.activeRun.snapshot.actionLog) && prof.activeRun.snapshot.actionLog.length >= 2);
  }, 2500, 'onHide snapshot saved to SQLite');

  // 4. Back home -> Leaderboard modal + Friends tab (openDataContext)
  tapRegionById(app, 'game_back');
  assert.equal(app.getDebugState().screen, 'home');

  tapRegionById(app, 'home_lb');
  tapRegionById(app, 'lb_tab_weekly');
  tapRegionById(app, 'lb_tab_friends');
  assert.equal(mockWx.openMessages.some((m) => m && m.type === 'render_friend_rank'), true);
  tapRegionById(app, 'lb_close');
  assert.equal(app.getDebugState().modal, null);

  // 5. Collection modal -> Switch theme -> Skin try rewarded ad
  tapRegionById(app, 'home_col');
  tapRegionById(app, 'col_tab_summer_firefly');
  assert.equal(app.getDebugState().colThemeId, 'summer_firefly');

  tapRegionById(app, 'col_skin_try');
  await waitFor(() => app.getDebugState().collection.selectedTheme === 'summer_firefly', 2000, 'skin_try applied summer_firefly');
  tapRegionById(app, 'col_close');
  assert.equal(app.getDebugState().modal, null);

  // 6. Share card 5:4 generation & launch query parser
  const parsed = parseLaunchQuery({ query: { seed: '9876', challengeScore: '4200', inviter: '星旅友', stageIdx: '3' } });
  assert.deepEqual(parsed, { seed: 9876, targetScore: 4200, fromName: '星旅友', stageIdx: 3 });

  const cardPath = await app.wxShare.renderChallengeCard(() => createMockCanvas(), {
    seed: 9876,
    score: 4200,
    name: '星旅友',
    stars: app.getDebugState().engineState.stars,
    edges: app.getDebugState().engineState.edges,
    triangles: app.getDebugState().engineState.triangles
  });
  assert.equal(cardPath, 'wxfile://tmp/card_5_4.png');

  // 7. Isolated Open Data Context friend score sorting & rendering
  const openTexts = [];
  const sharedCanvas = createMockCanvas(openTexts);
  sharedCanvas.width = 300;
  sharedCanvas.height = 240;
  let onMsgCb = null;
  initOpenDataContext({
    onMessage(cb) { onMsgCb = cb; },
    getSharedCanvas() { return sharedCanvas; },
    getFriendCloudStorage(opts) {
      opts.success({
        data: [
          { nickname: '星尘甲', KVDataList: [{ key: 'thirdstar_score', value: JSON.stringify({ wxgame: { score: 850 } }) }] },
          { nickname: '银河冠军', KVDataList: [{ key: 'thirdstar_score', value: JSON.stringify({ wxgame: { score: 2600 } }) }] }
        ]
      });
    }
  });
  assert.ok(onMsgCb);
  onMsgCb({ type: 'render_friend_rank', isNight: false });
  assert.ok(openTexts.indexOf('银河冠军') < openTexts.indexOf('星尘甲'), 'Higher score friend must rank ahead');
  assert.equal(openTexts.includes('2600 分'), true);
});
