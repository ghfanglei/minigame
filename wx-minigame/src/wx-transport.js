'use strict';

function createWxTransport(opts = {}) {
  const wxEnv = opts.wxEnv || null;
  const cloudFunctionName = String(opts.cloudFunctionName || 'starGame').trim() || 'starGame';
  const storage = opts.storage || null;
  const Engine = opts.engine || null;
  const StreakConfig = opts.streakConfig || null;
  const Adapter = opts.adapter || null;

  const LOCAL_PROFILE_KEY = 'ts_wx_local_profile_v2';
  const LOCAL_STREAK_KEY = 'ts_wx_local_streak_v2';
  const LOCAL_DAILY_KEY = 'ts_wx_local_daily_v2';

  function loadLocal(key, fallback) {
    try {
      if (storage && typeof storage.getItem === 'function') {
        const raw = storage.getItem(key);
        if (raw) return JSON.parse(raw);
      } else if (wxEnv && typeof wxEnv.getStorageSync === 'function') {
        const raw = wxEnv.getStorageSync(key);
        if (raw) return typeof raw === 'string' ? JSON.parse(raw) : raw;
      }
    } catch (_) {}
    return fallback;
  }

  function saveLocal(key, val) {
    try {
      const json = JSON.stringify(val);
      if (storage && typeof storage.setItem === 'function') {
        storage.setItem(key, json);
      } else if (wxEnv && typeof wxEnv.setStorageSync === 'function') {
        wxEnv.setStorageSync(key, json);
      }
    } catch (_) {}
  }

  function hasCloud() {
    return Boolean(wxEnv && wxEnv.cloud && typeof wxEnv.cloud.callFunction === 'function');
  }

  function normalizeLitList(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    for (const v of arr) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n < 24) seen.add(n);
    }
    return Array.from(seen).sort((a, b) => a - b);
  }

  function normalizeCollection(raw) {
    const c = (raw && typeof raw === 'object') ? raw : {};
    const litByTheme = {};
    if (c.litByTheme && typeof c.litByTheme === 'object') {
      for (const k of Object.keys(c.litByTheme)) {
        const clean = normalizeLitList(c.litByTheme[k]);
        if (clean.length > 0) litByTheme[k] = clean;
      }
    }
    const skinTrials = {};
    if (c.skinTrials && typeof c.skinTrials === 'object') {
      for (const k of Object.keys(c.skinTrials)) {
        const ts = Number(c.skinTrials[k]);
        if (Number.isFinite(ts) && ts > 0) skinTrials[k] = ts;
      }
    }
    return {
      stardust: Math.max(0, Math.floor(Number(c.stardust) || 0)),
      litByTheme,
      selectedTheme: typeof c.selectedTheme === 'string' && c.selectedTheme.trim() ? c.selectedTheme.trim() : 'default',
      skinTrials
    };
  }

  function unionLitByTheme(a, b) {
    const out = {};
    const keys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
    for (const k of keys) {
      const merged = normalizeLitList([...((a && a[k]) || []), ...((b && b[k]) || [])]);
      if (merged.length > 0) out[k] = merged;
    }
    return out;
  }

  let localCollectionWriteSeq = 0;

  async function reconcileCloudCollection(cloudRaw, fallbackUser, fallbackHonors) {
    const cloudCol = normalizeCollection(cloudRaw);
    const localProf = loadLocal(LOCAL_PROFILE_KEY, null);
    if (localProf && localProf._collectionDirty && localProf.collection) {
      const localCol = normalizeCollection(localProf.collection);
      const mergedCol = {
        stardust: Math.max(localCol.stardust, cloudCol.stardust),
        litByTheme: unionLitByTheme(cloudCol.litByTheme, localCol.litByTheme),
        selectedTheme: localCol.selectedTheme !== 'default' ? localCol.selectedTheme : cloudCol.selectedTheme,
        skinTrials: Object.assign({}, cloudCol.skinTrials, localCol.skinTrials)
      };
      const writeSeq = ++localCollectionWriteSeq;
      const nextProf = {
        user: fallbackUser || localProf.user || { userId: 'wx_local_guest', nickname: '星旅人' },
        collection: mergedCol,
        honors: fallbackHonors || localProf.honors || { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
        _collectionDirty: true
      };
      saveLocal(LOCAL_PROFILE_KEY, nextProf);
      if (hasCloud()) {
        const pushRes = await callCloud('loginOrUpdateProfile', { collection: mergedCol });
        if (pushRes.networkOk && pushRes.ok && pushRes.data && pushRes.data.collection && writeSeq === localCollectionWriteSeq) {
          nextProf.collection = normalizeCollection(pushRes.data.collection);
          nextProf._collectionDirty = false;
          saveLocal(LOCAL_PROFILE_KEY, nextProf);
          return nextProf.collection;
        }
      }
      return mergedCol;
    }
    const nextProf = {
      user: fallbackUser || (localProf && localProf.user) || { userId: 'wx_local_guest', nickname: '星旅人' },
      collection: cloudCol,
      honors: fallbackHonors || (localProf && localProf.honors) || { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
      _collectionDirty: false
    };
    saveLocal(LOCAL_PROFILE_KEY, nextProf);
    return cloudCol;
  }

  async function addStardustAndSync(delta, nick = '') {
    const add = Math.max(0, Math.floor(Number(delta) || 0));
    const prof = loadLocal(LOCAL_PROFILE_KEY, {
      user: { userId: 'wx_local_guest', nickname: nick || '星旅人' },
      collection: normalizeCollection(null),
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    const col = normalizeCollection(prof.collection);
    if (add > 0) {
      col.stardust += add;
    }
    const writeSeq = ++localCollectionWriteSeq;
    prof.collection = col;
    if (add > 0) {
      prof._collectionDirty = true;
    }
    saveLocal(LOCAL_PROFILE_KEY, prof);

    if (add > 0 && hasCloud()) {
      const r = await callCloud('loginOrUpdateProfile', { collection: col });
      if (r.networkOk && r.ok && r.data && r.data.collection) {
        const cloudCol = normalizeCollection(r.data.collection);
        if (writeSeq === localCollectionWriteSeq) {
          prof.collection = cloudCol;
          prof._collectionDirty = false;
          saveLocal(LOCAL_PROFILE_KEY, prof);
          return cloudCol;
        }
        // Another local collection write happened while awaiting: preserve newer local stardust & union litByTheme
        const latestProf = loadLocal(LOCAL_PROFILE_KEY, prof);
        const latestCol = normalizeCollection(latestProf.collection);
        latestCol.litByTheme = unionLitByTheme(cloudCol.litByTheme, latestCol.litByTheme);
        latestProf.collection = latestCol;
        saveLocal(LOCAL_PROFILE_KEY, latestProf);
        return latestCol;
      }
    }
    return col;
  }

  function callCloud(action, payload = {}) {
    if (!hasCloud()) {
      return Promise.resolve({ networkOk: false, ok: false, data: null, error: 'cloud_unavailable' });
    }
    const data = Object.assign({}, payload, { action });
    return new Promise((resolve) => {
      let settled = false;
      const done = (out) => {
        if (settled) return;
        settled = true;
        resolve(out);
      };
      try {
        const maybePromise = wxEnv.cloud.callFunction({
          name: cloudFunctionName,
          data,
          success: (res) => {
            const result = (res && res.result && typeof res.result === 'object') ? res.result : {};
            done({ networkOk: true, ok: Boolean(result.ok), data: result, error: result.error || null });
          },
          fail: (err) => {
            done({ networkOk: false, ok: false, data: null, error: (err && err.errMsg) || 'cloud_call_failed' });
          }
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            (res) => {
              const result = (res && res.result && typeof res.result === 'object') ? res.result : {};
              done({ networkOk: true, ok: Boolean(result.ok), data: result, error: result.error || null });
            },
            (err) => {
              done({ networkOk: false, ok: false, data: null, error: (err && (err.errMsg || err.message)) || 'cloud_call_failed' });
            }
          );
        }
      } catch (err) {
        done({ networkOk: false, ok: false, data: null, error: (err && err.message) || 'cloud_call_error' });
      }
    });
  }

  async function wxLogin(payload = {}) {
    const r = await callCloud('loginOrUpdateProfile', {
      nickname: payload.nickname || ''
    });
    const localRun = loadLocal(LOCAL_STREAK_KEY, null);
    if (r.networkOk && r.ok && r.data) {
      const userObj = r.data.user || { userId: r.data.openid, openid: r.data.openid, nickname: payload.nickname || '星旅人' };
      const honorsObj = r.data.honors || { dailyBadge: null, weeklyTitle: null, weeklyFrame: null };
      const syncedCol = await reconcileCloudCollection(r.data.collection, userObj, honorsObj);
      return Object.assign({}, r.data, {
        user: userObj,
        collection: syncedCol,
        honors: honorsObj,
        activeRun: localRun && localRun.isActive ? localRun : null
      });
    }

    const localProf = loadLocal(LOCAL_PROFILE_KEY, {
      user: { userId: payload.fallbackUserId || 'wx_local_guest', nickname: payload.nickname || '星旅人' },
      collection: normalizeCollection(null),
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    return {
      ok: true,
      userId: localProf.user.userId,
      isLocalFallback: true,
      user: localProf.user,
      collection: normalizeCollection(localProf.collection),
      activeRun: localRun && localRun.isActive ? localRun : null,
      honors: localProf.honors
    };
  }

  async function fetchProfile(userId) {
    const r = await callCloud('loginOrUpdateProfile', {});
    const localRun = loadLocal(LOCAL_STREAK_KEY, null);
    if (r.networkOk && r.ok && r.data) {
      const userObj = r.data.user || { userId, nickname: '星旅人' };
      const honorsObj = r.data.honors || { dailyBadge: null, weeklyTitle: null, weeklyFrame: null };
      const syncedCol = await reconcileCloudCollection(r.data.collection, userObj, honorsObj);
      return Object.assign({}, r.data, {
        user: userObj,
        collection: syncedCol,
        honors: honorsObj,
        activeRun: localRun && localRun.isActive ? localRun : null
      });
    }
    const localProf = loadLocal(LOCAL_PROFILE_KEY, {
      user: { userId, nickname: '星旅人' },
      collection: normalizeCollection(null),
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    return Object.assign({}, localProf, {
      collection: normalizeCollection(localProf.collection),
      activeRun: localRun && localRun.isActive ? localRun : null
    });
  }

  async function updateNickname(userId, nickname) {
    const clean = String(nickname || '').trim().slice(0, 12);
    if (!clean) {
      return { ok: false, error: 'invalid_nickname', message: '昵称不能为空' };
    }
    const r = await callCloud('loginOrUpdateProfile', { nickname: clean });
    if (r.networkOk && r.ok && r.data && r.data.user) {
      const prof = loadLocal(LOCAL_PROFILE_KEY, {
        user: { userId, nickname: r.data.user.nickname || clean },
        collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
        honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
      });
      prof.user = r.data.user;
      saveLocal(LOCAL_PROFILE_KEY, prof);
      return { ok: true, user: r.data.user };
    }
    // Strictly reject unsafe or unverified nicknames — never bypass content security check locally
    return {
      ok: false,
      error: (r && (r.error || (r.data && r.data.error))) || 'sec_check_failed',
      message: (r && r.data && r.data.message) || '昵称包含敏感或不适当内容，请修改后重试'
    };
  }

  async function submitScore(payload = {}) {
    const r = await callCloud('submitScore', {
      score: Number(payload.score) || 0,
      type: payload.type === 'weekly' ? 'weekly' : 'daily',
      periodKey: payload.periodKey || '',
      nickname: payload.nickname || '',
      stageNum: Number(payload.stageNum) || 1
    });
    if (r.networkOk && r.ok && r.data) {
      return { ok: true, data: r.data };
    }
    return {
      ok: false,
      data: {
        score: Number(payload.score) || 0,
        bestScore: Number(payload.score) || 0,
        beatPercent: 86.4
      }
    };
  }

  async function fetchLeaderboard(type, _userId, periodKey) {
    const lbType = type === 'weekly' ? 'weekly' : 'daily';
    const r = await callCloud('getLeaderboard', { type: lbType, periodKey: periodKey || '' });
    if (r.networkOk && r.ok && r.data) {
      return r.data;
    }
    return {
      periodKey: 'local',
      type: lbType,
      top: [],
      me: { rank: -1, bestScore: 0, totalPlayers: 0 },
      nextRival: null
    };
  }

  async function startStreak(payload = {}) {
    const prev = loadLocal(LOCAL_STREAK_KEY, null);
    if (prev && prev.isActive && !payload.restart && payload.resume) {
      return { ok: true, status: 200, data: prev };
    }
    const seed = (Math.random() * 0xffffffff) >>> 0 || 1;
    const run = {
      runId: 'wxlocal_' + Date.now().toString(36),
      stageNum: 1,
      seed,
      totalScore: 0,
      revivedInStage: 0,
      rerolledInStage: 0,
      isActive: true,
      snapshot: null
    };
    saveLocal(LOCAL_STREAK_KEY, run);
    return { ok: true, status: 200, data: run };
  }

  async function saveStreakSnapshot(payload) {
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    if (run && payload && run.runId === payload.runId) {
      run.snapshot = payload.snapshot;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true };
  }

  async function rerollStreakStage() {
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    const newSeed = StreakConfig
      ? StreakConfig.rollReplacementSeed(run ? run.seed : 1, run ? run.stageNum : 3)
      : ((Date.now() >>> 0) || 1);
    if (run) {
      run.seed = newSeed;
      run.rerolledInStage = 1;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true, data: { ok: true, seed: newSeed } };
  }

  async function reviveStreak() {
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    const newSeed = (Math.random() * 0xffffffff) >>> 0 || 1;
    if (run) {
      run.seed = newSeed;
      run.revivedInStage = 1;
      run.snapshot = null;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return {
      ok: true,
      data: {
        ok: true,
        seed: newSeed,
        stageNum: run ? run.stageNum : 1,
        totalScore: run ? run.totalScore : 0
      }
    };
  }

  async function settleStreak(payload = {}) {
    const run = loadLocal(LOCAL_STREAK_KEY, null) || {
      runId: 'wxlocal_' + Date.now().toString(36),
      stageNum: Number(payload.stageNum) || 1,
      seed: (Math.random() * 0xffffffff) >>> 0 || 1,
      totalScore: 0,
      revivedInStage: 0,
      rerolledInStage: 0,
      isActive: true,
      snapshot: null
    };
    const won = Boolean(payload._localWon);
    const verifiedScore = Number(payload.reportedScore) || 0;
    const nextTotal = (run ? run.totalScore : 0) + verifiedScore;
    const todayBjtKey = Adapter ? Adapter.getBjtDateKey() : new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const nick = payload.nickname || '';
    const addLocalStardust = (delta) => addStardustAndSync(delta, nick);
    const submitToLeaderboards = async (scoreVal, stageVal) => {
      if (!(scoreVal > 0) || !hasCloud()) return;
      await Promise.all([
        submitScore({ score: scoreVal, type: 'daily', periodKey: todayBjtKey, stageNum: stageVal, nickname: nick }).catch(() => {}),
        submitScore({ score: scoreVal, type: 'weekly', stageNum: stageVal, nickname: nick }).catch(() => {})
      ]);
    };

    if (won && run) {
      run.stageNum += 1;
      run.seed = (Math.random() * 0xffffffff) >>> 0 || 1;
      run.totalScore = nextTotal;
      run.revivedInStage = 0;
      run.rerolledInStage = 0;
      run.pendingLossScore = 0;
      run.snapshot = null;
      saveLocal(LOCAL_STREAK_KEY, run);
      const earnedDustWin = Math.max(1, Math.floor(Number(payload.earnedStardust) || 1));
      const updatedColWin = await addLocalStardust(earnedDustWin);
      await submitToLeaderboards(nextTotal, run.stageNum - 1);
      return {
        ok: true,
        data: {
          valid: true,
          won: true,
          runId: run.runId,
          verifiedScore,
          totalScore: nextTotal,
          nextStageNum: run.stageNum,
          nextSeed: run.seed,
          earnedStardust: earnedDustWin,
          collection: updatedColWin
        }
      };
    }

    if (!won && payload.pendingRevive && run && run.revivedInStage < 1) {
      run.pendingLossScore = verifiedScore;
      saveLocal(LOCAL_STREAK_KEY, run);
      return {
        ok: true,
        data: {
          valid: true,
          won: false,
          canRevive: true,
          verifiedScore,
          totalScore: nextTotal
        }
      };
    }

    if (run) {
      run.isActive = false;
      run.totalScore = nextTotal;
      run.pendingLossScore = 0;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    const earnedDustLoss = Math.max(1, Math.floor(Number(payload.earnedStardust) || 1));
    const updatedColLoss = await addLocalStardust(earnedDustLoss);
    await submitToLeaderboards(nextTotal, run ? run.stageNum : 1);
    return {
      ok: true,
      data: {
        valid: true,
        won: false,
        canRevive: false,
        verifiedScore,
        totalScore: nextTotal,
        earnedStardust: earnedDustLoss,
        collection: updatedColLoss
      }
    };
  }

  async function finishStreakLoss(payload = {}) {
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    const pendingStageScore = run ? (Number(run.pendingLossScore) || 0) : 0;
    const totalScore = run ? ((Number(run.totalScore) || 0) + pendingStageScore) : 0;
    if (run) {
      run.isActive = false;
      run.totalScore = totalScore;
      run.pendingLossScore = 0;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    const earnedDust = Math.max(1, Math.floor(Number(payload.earnedStardust) || 1));
    const updatedCol = await addStardustAndSync(earnedDust, payload.nickname || '');
    if (totalScore > 0 && hasCloud()) {
      const todayBjtKey = Adapter ? Adapter.getBjtDateKey() : new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
      const stg = run ? run.stageNum : 1;
      submitScore({ score: totalScore, type: 'daily', periodKey: todayBjtKey, stageNum: stg, nickname: payload.nickname || '' }).catch(() => {});
      submitScore({ score: totalScore, type: 'weekly', stageNum: stg, nickname: payload.nickname || '' }).catch(() => {});
    }
    return {
      ok: true,
      data: {
        valid: true,
        won: false,
        verifiedScore: pendingStageScore,
        totalScore,
        earnedStardust: earnedDust,
        collection: updatedCol
      }
    };
  }

  async function fetchDailyPuzzle() {
    const dateKey = Adapter ? Adapter.getBjtDateKey() : new Date().toISOString().slice(0, 10);
    const saved = loadLocal(LOCAL_DAILY_KEY, null);
    const sameDay = saved && saved.dateKey === dateKey ? saved : null;
    return {
      dateKey,
      seed: Engine ? Engine.hashString(`DAILY-V2-${dateKey}`) : 20261206,
      freeUsed: sameDay ? Number(sameDay.freeUsed) || 0 : 0,
      extraUsed: sameDay ? Number(sameDay.extraUsed) || 0 : 0,
      maxExtra: 2,
      bestScore: sameDay ? Number(sameDay.bestScore) || 0 : 0
    };
  }

  async function settleDailyPuzzle(payload = {}) {
    const dateKey = payload.dateKey || (Adapter ? Adapter.getBjtDateKey() : new Date().toISOString().slice(0, 10));
    const score = Number(payload.reportedScore) || 0;
    const prev = loadLocal(LOCAL_DAILY_KEY, null);
    const cur = (prev && prev.dateKey === dateKey)
      ? prev
      : { dateKey, freeUsed: 0, extraUsed: 0, bestScore: 0 };

    if (cur.freeUsed < 1) {
      cur.freeUsed = 1;
    } else {
      cur.extraUsed = Math.min(2, (cur.extraUsed || 0) + 1);
    }
    cur.bestScore = Math.max(Number(cur.bestScore) || 0, score);
    saveLocal(LOCAL_DAILY_KEY, cur);

    let beatPercent = 86.4;
    if (hasCloud()) {
      const sub = await submitScore({
        score: cur.bestScore,
        type: 'daily',
        periodKey: dateKey,
        stageNum: 4
      });
      if (sub && sub.ok && sub.data && typeof sub.data.beatPercent === 'number') {
        beatPercent = sub.data.beatPercent;
      }
    }

    const earnedDailyDust = Math.max(1, Math.floor(Number(payload.earnedStardust) || 1));
    const updatedDailyCol = await addStardustAndSync(earnedDailyDust, payload.nickname || '');

    return {
      ok: true,
      data: {
        valid: true,
        verifiedScore: score,
        bestScore: cur.bestScore,
        freeUsed: cur.freeUsed,
        extraUsed: cur.extraUsed,
        beatPercent,
        earnedStardust: earnedDailyDust,
        collection: updatedDailyCol
      }
    };
  }

  async function fetchCollection() {
    const prof = loadLocal(LOCAL_PROFILE_KEY, {
      collection: normalizeCollection(null)
    });
    return normalizeCollection(prof.collection);
  }

  async function grantStardust(amount, opts = {}) {
    const add = Math.max(0, Math.floor(Number(amount) || 0));
    if (add <= 0) {
      const curCol = await fetchCollection();
      return { ok: true, earnedStardust: 0, collection: curCol };
    }
    const updatedCol = await addStardustAndSync(add, opts.nickname || '');
    return { ok: true, earnedStardust: add, collection: updatedCol };
  }

  async function collectionAction(payload = {}) {
    const prof = loadLocal(LOCAL_PROFILE_KEY, {
      user: { userId: 'wx_local_guest', nickname: '星旅人' },
      collection: normalizeCollection(null),
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    const col = normalizeCollection(prof.collection);

    if (payload.action === 'select_theme' && payload.themeId) {
      col.selectedTheme = String(payload.themeId);
    } else if (payload.action === 'skin_try' && payload.themeId) {
      col.selectedTheme = String(payload.themeId);
      col.skinTrials[payload.themeId] = Date.now() + 24 * 3600 * 1000;
    } else if (payload.action === 'light_star' && payload.themeId && Number.isInteger(payload.starIdx)) {
      if (payload.starIdx < 0 || payload.starIdx >= 24) {
        return { ok: false, error: 'invalid_star_idx', data: { ok: false, collection: col } };
      }
      const lit = normalizeLitList(col.litByTheme[payload.themeId]);
      if (lit.includes(payload.starIdx)) {
        return { ok: false, error: 'already_lit', data: { ok: false, collection: col } };
      }
      if (col.stardust < 1) {
        return { ok: false, error: 'insufficient_stardust', data: { ok: false, collection: col } };
      }
      col.stardust = Math.max(0, col.stardust - 1);
      lit.push(payload.starIdx);
      lit.sort((a, b) => a - b);
      col.litByTheme[payload.themeId] = lit;
    } else if (payload.action === 'double_stardust' || payload.action === 'grant_stardust') {
      col.stardust += Math.max(0, Math.floor(Number(payload.amount) || 0));
    } else if (payload.collection && typeof payload.collection === 'object') {
      const merged = normalizeCollection(Object.assign({}, col, payload.collection));
      merged.litByTheme = unionLitByTheme(col.litByTheme, merged.litByTheme);
      Object.assign(col, merged);
    }

    const writeSeq = ++localCollectionWriteSeq;
    prof.collection = col;
    prof._collectionDirty = true;
    saveLocal(LOCAL_PROFILE_KEY, prof);
    if (hasCloud()) {
      const r = await callCloud('loginOrUpdateProfile', { collection: col });
      if (r.networkOk && r.ok && r.data && r.data.collection && writeSeq === localCollectionWriteSeq) {
        const synced = normalizeCollection(r.data.collection);
        prof.collection = synced;
        prof._collectionDirty = false;
        saveLocal(LOCAL_PROFILE_KEY, prof);
        return { ok: true, data: { ok: true, collection: synced } };
      }
    }
    return { ok: true, data: { ok: true, collection: col } };
  }

  async function fetchDailyCosmos(dateKey) {
    const cacheKey = 'third_star_daily_cosmos_v1';
    try {
      const cached = typeof storageGet === 'function' ? storageGet(cacheKey) : null;
      if (cached && cached.dateKey === dateKey && cached.entry && cached.entry.headline) {
        return { ok: true, entry: cached.entry };
      }
    } catch (_) {}
    const r = await callCloud('getDailyCosmos', { dateKey: dateKey || '' });
    if (r && r.ok && r.entry && r.entry.headline) {
      try {
        if (typeof storageSet === 'function') {
          storageSet(cacheKey, { dateKey: dateKey || r.entry.dateKey || '', entry: r.entry });
        }
      } catch (_) {}
      return { ok: true, entry: r.entry };
    }
    return { ok: false, entry: null };
  }

  async function sendEvents() {
    return { ok: true };
  }

  return {
    callCloud,
    wxLogin,
    fetchProfile,
    updateNickname,
    submitScore,
    startStreak,
    saveStreakSnapshot,
    rerollStreakStage,
    reviveStreak,
    settleStreak,
    finishStreakLoss,
    fetchDailyPuzzle,
    settleDailyPuzzle,
    fetchLeaderboard,
    fetchCollection,
    grantStardust,
    collectionAction,
    sendEvents
  };
}

module.exports = { createWxTransport };
