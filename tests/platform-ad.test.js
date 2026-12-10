'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('Adapter supports UMD, user identity, storage fallback, and 14-event analytics tracker with batch flush', async () => {
  const Adapter = require('../src/platform/adapter.js');
  assert.equal(globalThis.ThirdStarAdapter, Adapter);

  // Browser VM check
  const code = fs.readFileSync(path.join(__dirname, '..', 'src/platform/adapter.js'), 'utf8');
  const sandbox = { Math, Number, String, Array, Object, Set, Map, Date, JSON, Boolean };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  assert.equal(typeof sandbox.ThirdStarAdapter.createEventTracker, 'function');

  assert.equal(Adapter.isWeChatMiniGame(), false);
  assert.equal(Adapter.getSafeTopInset(), 0);

  const memStore = new Map();
  const storageAdapter = Adapter.createMemoryStorage(memStore);
  const u1 = Adapter.getOrCreateUser(storageAdapter);
  assert.ok(u1.userId.startsWith('u_'));
  const u2 = Adapter.getOrCreateUser(storageAdapter);
  assert.equal(u1.userId, u2.userId);
  Adapter.setNickname('摘星人', storageAdapter);
  assert.equal(Adapter.getOrCreateUser(storageAdapter).nickname, '摘星人');

  // 14 analytics events dictionary
  assert.equal(Adapter.EVENT_NAMES.length, 14);
  const flushedBatches = [];
  const tracker = Adapter.createEventTracker({
    storage: storageAdapter,
    userId: u1.userId,
    sender: async (batch) => {
      flushedBatches.push(batch);
      return { ok: true };
    }
  });

  for (const evName of Adapter.EVENT_NAMES) {
    assert.equal(tracker.track(evName, { test: true }), true);
  }
  assert.equal(tracker.track('unknown_illegal_event', {}), false);
  assert.equal(tracker.getPendingCount(), 14);

  const flushRes = await tracker.flush();
  assert.equal(flushRes.sent, 14);
  assert.equal(tracker.getPendingCount(), 0);
  assert.equal(flushedBatches[0].length, 14);

  // Batch cap (max 50 per flush chunk)
  for (let i = 0; i < 65; i++) {
    tracker.track('ad_icon_show', { i });
  }
  const flush2 = await tracker.flush();
  assert.equal(flush2.sent, 65);
  assert.equal(flushedBatches[1].length, 50);
  assert.equal(flushedBatches[2].length, 15);
});

test('AdManager enforces Web mock, concurrent BUSY lock, WeChat 1004 daily-once fallback, skip handling, and interstitial cooldown', async () => {
  const Adapter = require('../src/platform/adapter.js');
  const { AdManager, AD_PLACEMENTS } = require('../src/platform/ad-manager.js');

  assert.deepEqual(Object.values(AD_PLACEMENTS), [
    'rewind',
    'revive',
    'hint',
    'reroll',
    'daily_retry',
    'double_star',
    'skin_try'
  ]);

  // 1. Web Mock mode + BUSY lock
  const events = [];
  const webStore = Adapter.createMemoryStorage();
  const webAd = new AdManager({
    storage: webStore,
    mockDelayMs: 25,
    onEventTrack: (name, params) => events.push({ name, params })
  });

  const p1 = webAd.showRewardAd(AD_PLACEMENTS.REWIND, { stage_num: 3 });
  const p2 = webAd.showRewardAd(AD_PLACEMENTS.HINT, { stage_num: 3 });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.equal(r1.success, true);
  assert.equal(r1.rewarded, true);
  assert.equal(r1.reason, 'OK_MOCK');
  assert.ok(typeof r1.adToken === 'string' && r1.adToken.length >= 8);
  assert.equal(r2.success, false);
  assert.equal(r2.reason, 'BUSY');
  assert.ok(events.some(e => e.name === 'ad_click' && e.params.placement === 'rewind'));
  assert.ok(events.some(e => e.name === 'ad_complete' && e.params.placement === 'rewind'));

  // 2. Simulated WeChat environment: skip (isEnded: false), watch complete, and 1004 no-fill warm fallback once/day
  let onCloseCb = null;
  let onErrorCb = null;
  let nextBehavior = 'complete';
  const fakeWx = {
    getSystemInfoSync: () => ({ platform: 'ios' }),
    createRewardedVideoAd: () => ({
      onError: (cb) => { onErrorCb = cb; },
      onClose: (cb) => { onCloseCb = cb; },
      load: () => {
        if (nextBehavior === 'err_1004') {
          return Promise.reject({ errCode: 1004, errMsg: 'no fill' });
        }
        return Promise.resolve();
      },
      show: () => {
        setTimeout(() => {
          if (nextBehavior === 'skip') onCloseCb({ isEnded: false });
          else if (nextBehavior === 'complete') onCloseCb({ isEnded: true });
        }, 5);
        return Promise.resolve();
      }
    })
  };

  const wxStore = Adapter.createMemoryStorage();
  const wxEvents = [];
  const wxAd = new AdManager({
    wxEnv: fakeWx,
    adUnitIdMap: { default: 'adunit-test-real-reward' },
    storage: wxStore,
    timeoutMs: 80,
    nowFn: () => Date.UTC(2026, 11, 6, 4, 0, 0), // 12:00 BJT
    onEventTrack: (name, params) => wxEvents.push({ name, params })
  });
  wxAd.init();

  // Mid-ad close -> NOT rewarded, skipped reason + gentle toast
  nextBehavior = 'skip';
  const skipRes = await wxAd.showRewardAd(AD_PLACEMENTS.REVIVE, { stage_num: 5 });
  assert.equal(skipRes.success, false);
  assert.equal(skipRes.rewarded, false);
  assert.equal(skipRes.reason, 'SKIPPED_BY_USER');
  assert.match(skipRes.toast, /星图指引/);

  // Complete -> rewarded
  nextBehavior = 'complete';
  const okRes = await wxAd.showRewardAd(AD_PLACEMENTS.REVIVE, { stage_num: 5 });
  assert.equal(okRes.success, true);
  assert.equal(okRes.rewarded, true);
  assert.equal(okRes.reason, 'WATCH_COMPLETE');

  // No-fill 1004 (1st today) -> warm fallback granted + ad_load_fail tracked
  nextBehavior = 'err_1004';
  const fb1 = await wxAd.showRewardAd(AD_PLACEMENTS.HINT, { stage_num: 5 });
  assert.equal(fb1.success, true);
  assert.equal(fb1.rewarded, true);
  assert.equal(fb1.reason, 'FALLBACK_WARM_HEARTED');
  assert.match(fb1.toast, /浮云/);
  assert.ok(wxEvents.some(e => e.name === 'ad_load_fail' && e.params.error_code === 1004));

  // No-fill 1004 (2nd today) -> denied gently
  const fb2 = await wxAd.showRewardAd(AD_PLACEMENTS.HINT, { stage_num: 5 });
  assert.equal(fb2.success, false);
  assert.equal(fb2.rewarded, false);
  assert.equal(fb2.reason, 'NO_FILL_EXHAUSTED');

  // 3. Interstitial protection & cooldown (new user / <3 games blocked, >=180s cooldown, max 5/day)
  let now = 1_000_000;
  const intAd = new AdManager({ storage: Adapter.createMemoryStorage(), nowFn: () => now });
  assert.equal(intAd.maybeShowInterstitial({ totalGamesPlayed: 2, isFirstDay: false }).shown, false);
  assert.equal(intAd.maybeShowInterstitial({ totalGamesPlayed: 5, isFirstDay: true }).shown, false);
  assert.equal(intAd.maybeShowInterstitial({ totalGamesPlayed: 3, isFirstDay: false }).shown, true);
  assert.equal(intAd.maybeShowInterstitial({ totalGamesPlayed: 4, isFirstDay: false }).shown, false); // cooldown < 180s
  now += 181_000;
  assert.equal(intAd.maybeShowInterstitial({ totalGamesPlayed: 4, isFirstDay: false }).shown, true);
});

test('collection-catalog defines 6 watercolor themes with 24 stars each and stardust helper', () => {
  const Catalog = require('../src/data/collection-catalog.js');
  assert.equal(globalThis.ThirdStarCollection, Catalog);
  assert.equal(Catalog.COLLECTION_THEMES.length, 6);
  for (const theme of Catalog.COLLECTION_THEMES) {
    assert.equal(theme.stars.length, 24);
    assert.ok(theme.title && theme.subtitle && theme.boardPaperHex);
  }
  assert.equal(Catalog.calcStardustFromTriangles(2), 0);
  assert.equal(Catalog.calcStardustFromTriangles(6), 2);
  assert.equal(Catalog.calcStardustFromTriangles(7, true), 4);
});

test('Adapter time-awareness helpers resolve auto theme and restrained time greetings accurately', () => {
  const Adapter = require('../src/platform/adapter.js');
  const at = (h, m) => new Date(2026, 11, 9, h, m, 0);

  // Auto theme: 22:00 - next day 05:30 -> night, else dawn
  assert.equal(Adapter.getAutoThemeForTime(at(21, 59)), 'dawn');
  assert.equal(Adapter.getAutoThemeForTime(at(22, 0)), 'night');
  assert.equal(Adapter.getAutoThemeForTime(at(23, 45)), 'night');
  assert.equal(Adapter.getAutoThemeForTime(at(0, 0)), 'night');
  assert.equal(Adapter.getAutoThemeForTime(at(5, 29)), 'night');
  assert.equal(Adapter.getAutoThemeForTime(at(5, 30)), 'dawn');
  assert.equal(Adapter.getAutoThemeForTime(at(14, 0)), 'dawn');

  // Time greetings for the 4 configured slots, empty outside
  assert.equal(Adapter.getTimeGreeting(at(5, 30)), '早安，连几颗晨星醒醒神吧');
  assert.equal(Adapter.getTimeGreeting(at(8, 59)), '早安，连几颗晨星醒醒神吧');
  assert.equal(Adapter.getTimeGreeting(at(9, 0)), '');
  assert.equal(Adapter.getTimeGreeting(at(12, 0)), '午后阳光正好，慢慢画一局');
  assert.equal(Adapter.getTimeGreeting(at(15, 59)), '午后阳光正好，慢慢画一局');
  assert.equal(Adapter.getTimeGreeting(at(16, 0)), '');
  assert.equal(Adapter.getTimeGreeting(at(17, 0)), '日落时分，收下今日的星光');
  assert.equal(Adapter.getTimeGreeting(at(19, 29)), '日落时分，收下今日的星光');
  assert.equal(Adapter.getTimeGreeting(at(19, 30)), '');
  assert.equal(Adapter.getTimeGreeting(at(21, 59)), '');
  assert.equal(Adapter.getTimeGreeting(at(22, 0)), '夜深了，连几颗星再睡吧');
  assert.equal(Adapter.getTimeGreeting(at(2, 15)), '夜深了，连几颗星再睡吧');
  assert.equal(Adapter.getTimeGreeting(at(5, 29)), '夜深了，连几颗星再睡吧');
});
