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
      const btn = {
        cfg,
        shown: false,
        destroyed: false,
        _tapCb: null,
        show() { this.shown = true; },
        hide() { this.shown = false; },
        destroy() { this.destroyed = true; },
        onTap(cb) { this._tapCb = cb; },
        triggerTap(res) { if (typeof this._tapCb === 'function') this._tapCb(res); }
      };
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

test('Nickname edit: no auto-popup when valid nickname exists; one-step dimmed preview + native keyboard save/cancel', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_polish_001');
  const wxEnv = createMockWxEnv({ cloudClient, initialNickname: '林星河' });
  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };

  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());

  await app.boot();
  app.renderFrame(Date.now());
  assert.equal(app.getDebugState().nickname, '林星河');

  // 1. Enter Leaderboard: must NOT auto-open keyboard or UserInfoButton
  tapRegionById(app, 'home_lb');
  app.renderFrame(Date.now());
  assert.equal(app.getDebugState().modal, 'leaderboard');
  assert.equal(wxEnv.keyboardCalls.length, 0, 'Leaderboard must not auto-open keyboard when valid nickname exists');
  assert.equal(wxEnv.createdButtons.length, 0, 'Leaderboard must not create UserInfoButton when valid nickname exists');
  assert.equal(app.getDebugState().editingNickname, null);

  // 2. Tap own nickname bar -> opens native keyboard + lightweight top preview only (no white card modal)
  ctx.texts.length = 0;
  tapRegionById(app, 'lb_nick');
  app.renderFrame(Date.now());
  assert.equal(wxEnv.keyboardCalls.length, 1, 'Tapping nickname should call wx.showKeyboard');
  assert.ok(ctx.texts.includes('当前昵称：林星河'), 'Should float lightweight preview text 当前昵称：林星河');
  assert.equal(ctx.texts.includes('设置观星昵称'), false, 'Must not render bulky 设置观星昵称 white modal card');
  assert.equal(app.getHitRegions().some((r) => r.id === 'nick_kbd_card' || r.id === 'nick_kbd_confirm'), false);

  // Live typing updates floating preview
  ctx.texts.length = 0;
  wxEnv.inputKeyboard('星河漫游');
  app.renderFrame(Date.now());
  assert.ok(ctx.texts.includes('当前昵称：星河漫游'), 'Typing should update floating preview text');

  // Tap blank backdrop cancels & hides keyboard without saving
  const hidesBefore = wxEnv.hideKeyboardCalls;
  tapRegionById(app, 'nick_kbd_backdrop');
  assert.equal(app.getDebugState().editingNickname, null);
  assert.ok(wxEnv.hideKeyboardCalls > hidesBefore, 'Tapping backdrop should hide keyboard');
  assert.equal(app.getDebugState().nickname, '林星河', 'Cancel must not overwrite nickname');

  // Re-open and confirm via native keyboard -> saves immediately & hides keyboard
  tapRegionById(app, 'lb_nick');
  wxEnv.confirmKeyboard('晚风观星');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(app.getDebugState().nickname, '晚风观星');
  assert.equal(app.getDebugState().editingNickname, null);

  // 3. Close leaderboard and enter Duo Room: must NOT auto-open keyboard
  tapRegionById(app, 'lb_close');
  tapRegionById(app, 'home_room');
  await new Promise((r) => setTimeout(r, 60));
  app.renderFrame(Date.now());
  assert.equal(app.getDebugState().modal, 'room');
  assert.equal(wxEnv.keyboardCalls.length, 2, 'Entering Duo Room must not auto-open keyboard');
  assert.equal(wxEnv.createdButtons.length, 0, 'Entering Duo Room must not create UserInfoButton when valid nickname exists');
});

test('Watercolor pills and circle use feathered radial washes with zero hard ellipse cut blocks', () => {
  const ctx1 = createInstrumentedContext2D();
  wxUi.drawWatercolorPill(ctx1, 20, 20, 200, 48, '单人观星', { variant: 'gold' });
  assert.equal(ctx1.ops.includes('ellipse'), false, 'drawWatercolorPill must not draw hard solid ellipse blocks');
  assert.ok(ctx1.ops.includes('createRadialGradient'), 'drawWatercolorPill should use soft radial wash');

  const ctx2 = createInstrumentedContext2D();
  wxUi.drawWatercolorBrushPill(ctx2, 20, 20, 220, 50, '双人房间', { palette: 'apricot', seed: 17 });
  assert.equal(ctx2.ops.includes('ellipse'), false, 'drawWatercolorBrushPill must not draw hard solid ellipse blocks');
  assert.ok(ctx2.ops.includes('createRadialGradient'), 'drawWatercolorBrushPill should use soft radial wash');

  const ctx3 = createInstrumentedContext2D();
  wxUi.drawWatercolorCircle(ctx3, 100, 100, 36, { mode: 'solo' });
  assert.equal(ctx3.ops.includes('ellipse'), false, 'drawWatercolorCircle must not draw hard solid ellipse blocks');
  assert.ok(ctx3.ops.includes('createRadialGradient'), 'drawWatercolorCircle should use soft radial wash');
});

test('All secondary pages render minimalist fine-line < back icon with >= 48x48 hit target', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_polish_002');
  const wxEnv = createMockWxEnv({ cloudClient, initialNickname: '清风' });
  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };

  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  // Check leaderboard, collection, room back button hit regions >= 48x48 (radius >= 24)
  const checks = [
    { openId: 'home_lb', closeId: 'lb_close' },
    { openId: 'home_col', closeId: 'col_close' },
    { openId: 'home_room', closeId: 'room_close' }
  ];
  for (const item of checks) {
    app.renderFrame(Date.now());
    tapRegionById(app, item.openId);
    await new Promise((r) => setTimeout(r, 40));
    app.renderFrame(Date.now());
    const reg = app.getHitRegions().find((r) => r.id === item.closeId);
    assert.ok(reg, `Back button hit region ${item.closeId} must exist`);
    if (reg.kind === 'circle') {
      assert.ok(reg.r * 2 >= 48, `${item.closeId} diameter must be >= 48px`);
    } else {
      assert.ok(reg.w >= 48 && reg.h >= 48, `${item.closeId} rect must be >= 48x48`);
    }
    tapRegionById(app, item.closeId);
  }

  // Verify drawFallbackIcon('iconBack') draws a clean vector chevron without drawImage
  const iconCtx = createInstrumentedContext2D();
  wxUi.drawFallbackIcon(iconCtx, 'iconBack', 28, 60, 22, { color: '#2E2A26' });
  assert.equal(iconCtx.ops.includes('drawImage'), false);
  assert.equal(iconCtx.ops.filter((o) => o.startsWith('lineTo:')).length, 2, 'iconBack should be a 2-segment < chevron');
  assert.ok(iconCtx.ops.includes('stroke'));
});

test('Home screen uses bg_home.jpg (<= 85KB), removes big title, renders subtitle and dual buttons above bottom 20% lighthouse', async (t) => {
  const fs = require('node:fs');
  const path = require('node:path');
  const wxAssets = require('../wx-minigame/src/wx-assets.js');

  assert.equal(wxAssets.ASSET_MANIFEST.bgHome, 'assets/wallpapers/bg_home.jpg');
  assert.equal(wxAssets.WALLPAPER_BY_MODE.home, 'bgHome');
  const bgPath = path.join(__dirname, '..', 'wx-minigame', 'assets', 'wallpapers', 'bg_home.jpg');
  assert.ok(fs.existsSync(bgPath), 'bg_home.jpg must exist');
  const stat = fs.statSync(bgPath);
  assert.ok(stat.size > 10_000 && stat.size <= 85 * 1024, `bg_home.jpg size (${stat.size}) must be <= 85KB`);

  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_home_003');
  const wxEnv = createMockWxEnv({ cloudClient, initialNickname: '清风' });
  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };

  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  ctx.texts.length = 0;
  app.renderFrame(Date.now());

  assert.equal(ctx.texts.includes('第三颗星'), false, 'Home must not render big title 第三颗星');
  const DailyCosmos = require('../src/data/daily-cosmos.js');
  const todayCosmos = DailyCosmos.getLocalDailyCosmos();
  assert.ok(
    ctx.texts.some((t) => String(t).includes(todayCosmos.source)),
    'Home must render Daily Cosmos authoritative source attribution'
  );
  assert.ok(
    ctx.texts.some((t) => todayCosmos.headline.startsWith(String(t).replace(/…$/, ''))),
    'Home must render Daily Cosmos headline'
  );
  const cosmosHit = app.getHitRegions().find((r) => r.id === 'home_cosmos');
  assert.ok(cosmosHit, 'Home must expose tappable home_cosmos region to inspect cosmos dispatch');
  assert.ok(ctx.texts.includes('单人模式'), 'Home must render 单人模式 button');
  assert.ok(ctx.texts.includes('双人模式'), 'Home must render 双人模式 button');
  const btnStart = app.getHitRegions().find((r) => r.id === 'home_start');
  const btnRoom = app.getHitRegions().find((r) => r.id === 'home_room');
  assert.ok(btnStart && btnRoom, 'Both home buttons must have hit regions');
  assert.ok(btnRoom.y + btnRoom.h <= 851 * 0.78, 'Bottom button must leave breathing space above bottom 20% lighthouse hill');

  // Tap Daily Cosmos dispatch -> opens 「今夜星讯」 observatory modal with full source citation
  cosmosHit.onTap();
  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.ok(app.getHitRegions().some((r) => r.id === 'cosmos_save_poster'), 'Cosmos modal exposes poster export button');
  assert.ok(
    ctx.texts.some((t) => String(t).includes(`来源 · ${todayCosmos.source}`)),
    'Cosmos modal must display full source citation'
  );
});

test('Collection & Journal: dual tabs, stardust lighting -> 24-star celebration -> set theme -> album export', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cloudClient = hub.createClient('openid_col_004');
  const exported = [];
  const savedAlbum = [];
  const wxEnv = createMockWxEnv({
    cloudClient,
    initialNickname: '观星客',
    onExport: (o) => exported.push(o),
    onSaveAlbum: (o) => savedAlbum.push(o)
  });

  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };
  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  // Seed 23 lit stars + 2 stardust for spring_kite into local profile storage (ts_wx_local_profile_v2)
  const preLit = Array.from({ length: 23 }, (_, i) => i);
  wxEnv.store.set('ts_wx_local_profile_v2', JSON.stringify({
    user: { userId: 'openid_col_004', nickname: '观星客' },
    collection: { stardust: 2, litByTheme: { spring_kite: preLit }, selectedTheme: 'default', skinTrials: {} },
    honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
  }));

  // Open collection modal -> hydrates from storage & defaults to 星空画集
  app.renderFrame(Date.now());
  tapRegionById(app, 'home_col');
  await new Promise((r) => setTimeout(r, 40));

  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.ok(ctx.texts.includes('星空画集'), 'Should render 星空画集 tab');
  assert.ok(ctx.texts.includes('我的手账'), 'Should render 我的手账 tab');
  assert.ok(ctx.texts.includes('消耗星尘点亮一颗星'), 'Unfinished scroll should show 消耗星尘点亮一颗星 primary CTA');
  assert.ok(ctx.texts.includes('保存这张星图'), 'Should show secondary 保存这张星图 link');
  assert.ok(ctx.texts.includes('设为当前主题'), 'Partially lit scroll should show secondary 设为当前主题 link');

  // 1. Tap primary CTA to light the 24th star -> deducts 1 stardust, triggers celebration, switches CTA to 设为当前主题
  tapRegionById(app, 'col_primary_action');
  await new Promise((r) => setTimeout(r, 60));
  const stAfterLight = app.getDebugState();
  assert.equal(stAfterLight.collection.stardust, 1, 'Lighting 1 star must deduct 1 stardust');
  assert.equal(stAfterLight.collection.litByTheme.spring_kite.length, 24, 'spring_kite should now have all 24 stars lit');
  assert.ok(stAfterLight.colCelebrationAt > 0, 'Lighting 24th star must trigger celebration timestamp');

  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.ok(ctx.texts.includes('设为当前主题'), 'Completed 24-star scroll should promote 设为当前主题 to primary CTA');

  // 2. Tap 设为当前主题 -> persists selectedTheme, shows toast, switches CTA to 正在使用中 ✓
  tapRegionById(app, 'col_primary_action');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(app.getDebugState().collection.selectedTheme, 'spring_kite');
  assert.equal(app.getDebugState().toast && app.getDebugState().toast.text, '已切换为《猎户座》星空主题');

  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.ok(ctx.texts.includes('正在使用中 ✓'), 'Active theme CTA should display 正在使用中 ✓');
  assert.ok(ctx.texts.includes('恢复默认夜空'), 'Active theme should expose 恢复默认夜空 reset link');

  // 3. Tap 保存这张星图 in 星空画集 -> exports 750x1334 poster to album
  tapRegionById(app, 'col_save_album');
  assert.equal(exported.length, 1, 'Should export 9:16 gallery poster');
  assert.equal(exported[0].destWidth, 750);
  assert.equal(exported[0].destHeight, 1334);
  assert.equal(savedAlbum.length, 1, 'Should call saveImageToPhotosAlbum');

  // 3b. Tap 恢复默认夜空 -> resets selectedTheme back to default
  tapRegionById(app, 'col_reset_theme');
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(app.getDebugState().collection.selectedTheme, 'default', 'Reset link should restore default theme');

  // 4. Switch to 我的手账 tab -> empty state initially, then populated after saving a journal entry
  ctx.texts.length = 0;
  tapRegionById(app, 'col_tab_journal');
  app.renderFrame(Date.now());
  assert.ok(ctx.texts.includes('还没有夹进手账的星图'), 'Empty journal tab should show friendly empty state');

  // Seed a saved journal postcard and verify rendering + album export + delete
  app.getDebugState().journalEntries = [{
    id: 'j_test_1',
    title: '暮色三角座',
    plaque: '2026 · 12 · 10  静绘于晨曦暖纸',
    mode: 'streak',
    score: 18,
    createdAt: Date.now(),
    artSnapshot: {
      stars: [{ id: 0, x: 100, y: 120 }, { id: 1, x: 220, y: 140 }, { id: 2, x: 160, y: 260 }],
      edges: [{ a: 0, b: 1, owner: 1 }, { a: 1, b: 2, owner: 1 }, { a: 2, b: 0, owner: 1 }],
      triangles: [{ a: 0, b: 1, c: 2, owner: 1, points: 1 }]
    }
  }];
  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.ok(ctx.texts.includes('暮色三角座'), 'Journal tab should display saved postcard title');
  assert.ok(ctx.texts.includes('删除这一页'), 'Journal tab should render 删除这一页 link');
  tapRegionById(app, 'col_journal_save');
  assert.equal(exported.length, 2, 'Journal tab should export 9:16 postcard to album');
  assert.equal(savedAlbum.length, 2);

  // Delete the journal entry via confirmation modal -> list becomes empty
  let modalPrompted = false;
  wxEnv.showModal = (o = {}) => {
    modalPrompted = true;
    if (typeof o.success === 'function') o.success({ confirm: true });
  };
  tapRegionById(app, 'col_journal_delete');
  assert.equal(modalPrompted, true, 'Deleting journal entry should prompt confirmation modal');
  assert.equal(app.getDebugState().journalEntries.length, 0, 'Deleting journal entry should remove it from list');
});

test('WeChat nickname association: unlinked user gets non-blocking UserInfoButton on home leaderboard entry and syncs real WeChat name', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cNew = hub.createClient('openid_new_wx_nick_001');
  const wxEnv = createMockWxEnv({ cloudClient: cNew });
  const ctx = createInstrumentedContext2D();
  const canvas = { width: 393, height: 851, getContext: () => ctx };

  const app = createWeChatApp({
    wxEnv,
    canvas,
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());

  await app.boot();
  // Cloud assigns a distinct placeholder starry name (not generic 星旅人), still treated as unlinked!
  assert.match(app.getDebugState().nickname, /^星旅·/);

  app.renderFrame(Date.now());
  assert.equal(wxEnv.createdButtons.length, 1, 'Unlinked player on home screen should get seamless UserInfoButton over 星光榜');

  // Simulate user tapping 星光榜 and granting WeChat real nickname '苏晚晴'
  wxEnv.createdButtons[0].triggerTap({ userInfo: { nickName: '苏晚晴' } });
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(app.getDebugState().nickname, '苏晚晴', 'Real WeChat nickname should be saved immediately');
  assert.equal(app.getDebugState().modal, 'leaderboard', 'Tapping 星光榜 auth overlay should seamlessly open leaderboard');

  // After real nickname is linked, no further UserInfoButton should be created
  const countAfterSync = wxEnv.createdButtons.length;
  app.renderFrame(Date.now());
  assert.equal(wxEnv.createdButtons.length, countAfterSync, 'Must not recreate UserInfoButton once real WeChat nickname is synced');

  // Also test declining on Home 星光榜: must still open leaderboard without forcing keyboard popup
  const cDecline = hub.createClient('openid_new_wx_nick_002');
  const wxEnv2 = createMockWxEnv({ cloudClient: cDecline });
  const app2 = createWeChatApp({
    wxEnv: wxEnv2,
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app2.destroy());
  await app2.boot();
  app2.renderFrame(Date.now());
  assert.equal(wxEnv2.createdButtons.length, 1);
  wxEnv2.createdButtons[0].triggerTap({ errMsg: 'getUserInfo:fail auth deny' });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(app2.getDebugState().modal, 'leaderboard', 'Declining auth on 星光榜 must still enter leaderboard cleanly');
  assert.equal(wxEnv2.keyboardCalls.length, 0, 'Declining auth on Home 星光榜 must not force keyboard popup');
});

test('Game share routes friends to Home screen (not battle screen), while explicit room invites still open Duo Room', async (t) => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const c1 = hub.createClient('openid_share_home_1');
  let shareMenuCb = null;
  let timelineCb = null;
  let onShowCb = null;

  const wxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '方磊' });
  wxEnv.onShareAppMessage = (cb) => { shareMenuCb = cb; };
  wxEnv.onShareTimeline = (cb) => { timelineCb = cb; };
  wxEnv.onShow = (cb) => { onShowCb = cb; };
  // Cold launch from a legacy share card carrying seed=20261206 -> must still land on Home, not battle!
  wxEnv.getLaunchOptionsSync = () => ({ query: { seed: '20261206', challengeScore: '0', inviter: '方磊' } });

  const app = createWeChatApp({
    wxEnv,
    canvas: { width: 393, height: 851, getContext: () => createInstrumentedContext2D() },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  assert.equal(app.getDebugState().screen, 'home', 'Cold launch from share card must land on Home screen');
  assert.equal(app.getDebugState().modal, null);

  // Check menu share payload: must carry landing=home&from=share and NO seed=
  assert.equal(typeof shareMenuCb, 'function');
  assert.equal(typeof timelineCb, 'function');
  const msg = shareMenuCb();
  const tl = timelineCb();
  assert.ok(msg.query.includes('landing=home'), `Share query should target home (${msg.query})`);
  assert.equal(msg.query.includes('seed='), false, 'General share must not embed battle seed');
  assert.ok(tl.query.includes('landing=home'), `Timeline query should target home (${tl.query})`);

  // Hot launch via onShow from a new share card while user was previously on game screen -> returns cleanly to Home
  app.startStreakMatch({ restart: true });
  assert.equal(app.getDebugState().screen, 'game');
  onShowCb({ query: { landing: 'home', from: 'share', inviter: '方磊' } });
  assert.equal(app.getDebugState().screen, 'home', 'Hot launch from general share card must land on Home screen');
  assert.equal(app.getDebugState().modal, null);

  // Explicit 2P room invite must still open Duo Room modal
  onShowCb({ query: { room: 'STAR88', inviter: '方磊' } });
  assert.equal(app.getDebugState().modal, 'room', 'Explicit room invite must still open Duo Room');
});

test('Stardust & journal star accounting: cloud sync survives return-home/reboot, exact triangle formula, daily/fixed duo rewards, and cloud litByTheme union', async (t) => {
  const { createWxTransport } = require('../wx-minigame/src/wx-transport.js');
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const c1 = hub.createClient('openid_dust_audit_1');
  const wxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '方磊' });

  // 1. Direct transport tests: settleStreak, settleDailyPuzzle, finishStreakLoss, grantStardust all persist to cloud
  const tr = createWxTransport({
    wxEnv,
    cloudFunctionName: 'starGame'
  });
  await tr.wxLogin({ nickname: '方磊' });
  await tr.startStreak({ restart: true });

  // Win streak stage with 2 stardust -> cloud must store 2, and fetchProfile must NOT wipe it back to 0!
  const winRes = await tr.settleStreak({
    userId: 'openid_dust_audit_1',
    stageNum: 1,
    reportedScore: 160,
    earnedStardust: 2,
    nickname: '方磊',
    _localWon: true
  });
  assert.equal(winRes.data.earnedStardust, 2);
  assert.equal(winRes.data.collection.stardust, 2);

  const profAfterWin = await tr.fetchProfile('openid_dust_audit_1');
  assert.equal(profAfterWin.collection.stardust, 2, 'fetchProfile after returning home must preserve cloud-synced stardust (not reset to 0)');

  // Daily puzzle must actually increment stardust (no longer fake display-only)
  const dailyRes = await tr.settleDailyPuzzle({
    reportedScore: 320,
    earnedStardust: 2,
    nickname: '方磊'
  });
  assert.equal(dailyRes.data.earnedStardust, 2);
  assert.equal(dailyRes.data.collection.stardust, 4, 'Daily puzzle must add earnedStardust to actual balance');

  // finishStreakLoss must actually add earnedStardust
  const lossRes = await tr.finishStreakLoss({ earnedStardust: 1, nickname: '方磊' });
  assert.equal(lossRes.data.earnedStardust, 1);
  assert.equal(lossRes.data.collection.stardust, 5, 'finishStreakLoss must add earnedStardust to actual balance');

  // Fixed Duo/Couple grantStardust (+2 win, +1 loss/draw) persists to cloud
  const duoWin = await tr.grantStardust(2, { nickname: '方磊' });
  assert.equal(duoWin.collection.stardust, 7);

  // Cloud litByTheme union & 0..23 dedup protection: lighting star on theme A then syncing stale theme B preserves BOTH
  await tr.collectionAction({ action: 'light_star', themeId: 'spring_kite', starIdx: 0 });
  const dirtyCloudUpdate = await wxEnv.cloud.callFunction({
    name: 'starGame',
    data: {
      action: 'loginOrUpdateProfile',
      collection: {
        stardust: 6,
        litByTheme: { summer_firefly: [3, 3, -1, 24, 5] },
        selectedTheme: 'default'
      }
    }
  });
  assert.equal(dirtyCloudUpdate.result.ok, true);
  assert.deepEqual(
    dirtyCloudUpdate.result.collection.litByTheme.spring_kite,
    [0],
    'Cloud union merge must preserve existing lit stars on other themes'
  );
  assert.deepEqual(
    dirtyCloudUpdate.result.collection.litByTheme.summer_firefly,
    [3, 5],
    'Cloud must dedupe and strip out-of-range star indices (<0 or >=24)'
  );

  // 2. Full client reboot on a fresh wxEnv (empty localStorage) must recover exact cloud stardust (6) & lit stars
  const freshWxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '方磊' });
  const ctx = createInstrumentedContext2D();
  const app = createWeChatApp({
    wxEnv: freshWxEnv,
    canvas: { width: 393, height: 851, getContext: () => ctx },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  assert.equal(app.getDebugState().collection.stardust, 6, 'Fresh boot must hydrate exact stardust from cloud');
  assert.deepEqual(app.getDebugState().collection.litByTheme.spring_kite, [0]);
  assert.deepEqual(app.getDebugState().collection.litByTheme.summer_firefly, [3, 5]);

  // 3. Rapid double-tap on lighting star must be locked so only 1 star is lit per concurrent gesture
  tapRegionById(app, 'home_col');
  await new Promise((r) => setTimeout(r, 30));
  app.renderFrame(Date.now());
  const lightHit = app.getHitRegions().find((r) => r.id === 'col_primary_action');
  assert.ok(lightHit, 'Gallery primary light action should exist');
  lightHit.onTap();
  lightHit.onTap(); // immediate duplicate tap in same tick
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(app.getDebugState().collection.stardust, 5, 'Rapid double-tap must only deduct 1 stardust');
  assert.deepEqual(
    app.getDebugState().collection.litByTheme.spring_kite,
    [0, 1],
    'Rapid double-tap must only light 1 additional star'
  );
});

test('Solo triangle-based stardust (ignoring bonus score inflation) and Duo Versus fixed +2/+1 stardust display', async (t) => {
  const Engine = require('../wx-minigame/shared/engine.js');
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const c1 = hub.createClient('openid_dust_modes_1');
  const wxEnv = createMockWxEnv({ cloudClient: c1, initialNickname: '方磊' });
  const ctx = createInstrumentedContext2D();
  const app = createWeChatApp({
    wxEnv,
    canvas: { width: 393, height: 851, getContext: () => ctx },
    config: { CLOUD_ENV_ID: 'test-env', CLOUD_FUNCTION_NAME: 'starGame', ENABLE_WX_LOGIN: true }
  });
  t.after(() => app.destroy());
  await app.boot();

  // Start solo streak and finish a real final edge while player owns 6 triangles and score is inflated to 15
  app.startStreakMatch({ restart: true });
  await new Promise((r) => setTimeout(r, 40));
  const st = app.getDebugState();
  // Keep 1 legal move left on the board, pre-populate 6 player-owned triangles and inflated score 15
  const legal = Engine.getAllValidMoves(st.engineState).map((m) => Array.isArray(m) ? m : [m.a, m.b]);
  assert.ok(legal.length >= 1, 'Board must have legal moves');
  const lastMove = legal[0];
  while (true) {
    const rem = Engine.getAllValidMoves(st.engineState).map((m) => Array.isArray(m) ? m : [m.a, m.b]);
    const other = rem.find((m) => !((m[0] === lastMove[0] && m[1] === lastMove[1]) || (m[0] === lastMove[1] && m[1] === lastMove[0])));
    if (!other) break;
    st.engineState.edges.push({ a: other[0], b: other[1], owner: 2 });
  }
  // Ensure lastMove does not create extra triangles by marking triangles owned as 6 cleanly
  st.engineState.triangles = [
    { a: 0, b: 1, c: 2, owner: 1, points: 2 },
    { a: 1, b: 2, c: 3, owner: 1, points: 2 },
    { a: 2, b: 3, c: 4, owner: 1, points: 2 },
    { a: 3, b: 4, c: 5, owner: 1, points: 1 },
    { a: 4, b: 5, c: 6, owner: 1, points: 1 },
    { a: 5, b: 6, c: 7, owner: 1, points: 1 },
    { a: 0, b: 2, c: 4, owner: 2, points: 1 }
  ];
  st.engineState.scores = { 1: 15, 2: 1 };
  st.engineState.playerTrisCount = 6;
  st.engineState.turn = 1;
  st.engineState.phase = 'draw';
  st.engineState.stepsLeft = 1;

  // Tap the two endpoints of the final legal edge so the real engine ends the match and runs onMatchEnded()
  app.tapBoardStar(lastMove[0]);
  app.tapBoardStar(lastMove[1]);
  await new Promise((r) => setTimeout(r, 90));

  const ownedTrisAtEnd = st.engineState.triangles.filter((tr) => tr && tr.owner === 1).length;
  const expectedDust = Math.max(1, Math.floor(ownedTrisAtEnd / 3));
  assert.equal(
    app.getDebugState().collection.stardust,
    expectedDust,
    `Solo stardust must derive from owned triangle count (${ownedTrisAtEnd} -> ${expectedDust}), not bonus-inflated score (${st.engineState.scores[1]})`
  );
  assert.ok(
    expectedDust < Math.floor(st.engineState.scores[1] / 3),
    'Test must verify score inflation does not inflate stardust'
  );

  // Wait for finale pause to finish so result modal opens
  const waitDeadline = Date.now() + 2200;
  while (app.getDebugState().modal !== 'result' && Date.now() < waitDeadline) {
    await new Promise((r) => setTimeout(r, 40));
  }
  assert.equal(app.getDebugState().modal, 'result', 'Result modal should open after finale pause');
  ctx.texts.length = 0;
  app.renderFrame(Date.now());
  assert.ok(
    ctx.texts.some((txt) => String(txt).includes(`+${expectedDust} 星尘`)),
    `Solo result modal must display exact +${expectedDust} 星尘`
  );

  tapRegionById(app, 'res_home');
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(app.getDebugState().collection.stardust, expectedDust, 'Returning to Home via refreshProfile must preserve stardust');
});
