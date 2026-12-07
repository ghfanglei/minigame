'use strict';

function createWxTransport(opts = {}) {
  const wxEnv = opts.wxEnv || null;
  const apiBaseUrl = String(opts.apiBaseUrl || '').replace(/\/+$/, '');
  const storage = opts.storage || null;
  const Engine = opts.engine || null;
  const StreakConfig = opts.streakConfig || null;
  const Adapter = opts.adapter || null;

  const LOCAL_PROFILE_KEY = 'ts_wx_local_profile_v2';
  const LOCAL_STREAK_KEY = 'ts_wx_local_streak_v2';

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

  function apiRequest(pathname, method = 'GET', body = null) {
    if (!wxEnv || typeof wxEnv.request !== 'function' || !apiBaseUrl) {
      return Promise.resolve({ networkOk: false, ok: false, status: 0, data: null });
    }
    return new Promise((resolve) => {
      try {
        wxEnv.request({
          url: `${apiBaseUrl}${pathname}`,
          method,
          header: body ? { 'Content-Type': 'application/json' } : undefined,
          data: body || undefined,
          timeout: 8000,
          success: (res) => {
            const status = Number(res && res.statusCode) || 200;
            const data = (res && res.data && typeof res.data === 'object') ? res.data : {};
            resolve({ networkOk: true, ok: status >= 200 && status < 300, status, data });
          },
          fail: () => {
            resolve({ networkOk: false, ok: false, status: 0, data: null });
          }
        });
      } catch (_) {
        resolve({ networkOk: false, ok: false, status: 0, data: null });
      }
    });
  }

  async function wxLogin(payload = {}) {
    const r = await apiRequest('/api/wx/login', 'POST', payload);
    if (r.networkOk && r.ok) return r.data;
    const localProf = loadLocal(LOCAL_PROFILE_KEY, {
      user: { userId: payload.fallbackUserId || 'wx_local_guest', nickname: payload.nickname || '星旅人' },
      collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    const localRun = loadLocal(LOCAL_STREAK_KEY, null);
    return {
      ok: true,
      userId: localProf.user.userId,
      isDevFallback: true,
      user: localProf.user,
      collection: localProf.collection,
      activeRun: localRun && localRun.isActive ? localRun : null,
      honors: localProf.honors
    };
  }

  async function fetchProfile(userId) {
    const r = await apiRequest(`/api/profile?userId=${encodeURIComponent(userId)}`, 'GET');
    if (r.networkOk && r.ok) return r.data;
    const localRun = loadLocal(LOCAL_STREAK_KEY, null);
    const localProf = loadLocal(LOCAL_PROFILE_KEY, {
      user: { userId, nickname: '星旅人' },
      collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    return Object.assign({}, localProf, { activeRun: localRun && localRun.isActive ? localRun : null });
  }

  async function updateNickname(userId, nickname) {
    const r = await apiRequest('/api/profile', 'POST', { userId, nickname });
    if (r.networkOk) return r.ok ? { ok: true, user: r.data.user } : Object.assign({ ok: false }, r.data);
    const prof = loadLocal(LOCAL_PROFILE_KEY, { user: { userId, nickname: '星旅人' }, collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} } });
    prof.user.nickname = String(nickname || '').trim().slice(0, 12) || '星旅人';
    saveLocal(LOCAL_PROFILE_KEY, prof);
    return { ok: true, user: prof.user };
  }

  async function startStreak(payload = {}) {
    const r = await apiRequest('/api/streak/start', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, status: r.status, data: r.data };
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
    const r = await apiRequest('/api/streak/snapshot', 'POST', payload);
    if (r.networkOk) return r.data;
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    if (run && run.runId === payload.runId) {
      run.snapshot = payload.snapshot;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true };
  }

  async function rerollStreakStage(payload) {
    const r = await apiRequest('/api/streak/reroll-stage', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    const newSeed = StreakConfig ? StreakConfig.rollReplacementSeed(run ? run.seed : 1, run ? run.stageNum : 3) : ((Date.now() >>> 0) || 1);
    if (run) {
      run.seed = newSeed;
      run.rerolledInStage = 1;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true, data: { ok: true, seed: newSeed } };
  }

  async function reviveStreak(payload) {
    const r = await apiRequest('/api/streak/revive', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    const newSeed = (Math.random() * 0xffffffff) >>> 0 || 1;
    if (run) {
      run.seed = newSeed;
      run.revivedInStage = 1;
      run.snapshot = null;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true, data: { ok: true, seed: newSeed, stageNum: run ? run.stageNum : 1, totalScore: run ? run.totalScore : 0 } };
  }

  async function settleStreak(payload) {
    const isLocalRun = !payload || !payload.runId || String(payload.runId).startsWith('wxlocal_');
    if (!isLocalRun) {
      const r = await apiRequest('/api/streak/settle', 'POST', payload);
      if (r.networkOk && !(r.status === 404 && r.data && r.data.error === 'RUN_NOT_FOUND')) {
        return { ok: r.ok, data: r.data };
      }
    }
    const run = loadLocal(LOCAL_STREAK_KEY, null) || {
      runId: 'wxlocal_' + Date.now().toString(36),
      stageNum: Number(payload && payload.stageNum) || 1,
      seed: (Math.random() * 0xffffffff) >>> 0 || 1,
      totalScore: 0,
      revivedInStage: 0,
      rerolledInStage: 0,
      isActive: true,
      snapshot: null
    };
    if (!String(run.runId || '').startsWith('wxlocal_')) {
      run.runId = 'wxlocal_' + Date.now().toString(36);
    }
    const won = Boolean(payload._localWon);
    const verifiedScore = Number(payload.reportedScore) || 0;
    const nextTotal = (run ? run.totalScore : 0) + verifiedScore;
    if (won && run) {
      run.stageNum += 1;
      run.seed = (Math.random() * 0xffffffff) >>> 0 || 1;
      run.totalScore = nextTotal;
      run.revivedInStage = 0;
      run.rerolledInStage = 0;
      run.snapshot = null;
      saveLocal(LOCAL_STREAK_KEY, run);
      return { ok: true, data: { valid: true, won: true, runId: run.runId, verifiedScore, totalScore: nextTotal, nextStageNum: run.stageNum, nextSeed: run.seed, earnedStardust: 1 } };
    }
    if (!won && payload.pendingRevive && run && run.revivedInStage < 1) {
      return { ok: true, data: { valid: true, won: false, canRevive: true, verifiedScore, totalScore: run.totalScore } };
    }
    if (run) {
      run.isActive = false;
      run.totalScore = nextTotal;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true, data: { valid: true, won: false, canRevive: false, verifiedScore, totalScore: nextTotal, earnedStardust: 1 } };
  }

  async function finishStreakLoss(payload) {
    const r = await apiRequest('/api/streak/finish', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocal(LOCAL_STREAK_KEY, null);
    const totalScore = run ? run.totalScore : 0;
    if (run) {
      run.isActive = false;
      saveLocal(LOCAL_STREAK_KEY, run);
    }
    return { ok: true, data: { valid: true, won: false, totalScore, earnedStardust: 0 } };
  }

  async function fetchDailyPuzzle(userId) {
    const r = await apiRequest(`/api/daily-puzzle?userId=${encodeURIComponent(userId)}`, 'GET');
    if (r.networkOk && r.ok) return r.data;
    const dateKey = Adapter ? Adapter.getBjtDateKey() : new Date().toISOString().slice(0, 10);
    return {
      dateKey,
      seed: Engine ? Engine.hashString(`DAILY-V2-${dateKey}`) : 20261206,
      freeUsed: 0,
      extraUsed: 0,
      maxExtra: 2,
      bestScore: 0
    };
  }

  async function settleDailyPuzzle(payload) {
    const r = await apiRequest('/api/daily-puzzle/settle', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    return { ok: true, data: { valid: true, verifiedScore: payload.reportedScore || 0, bestScore: payload.reportedScore || 0, beatPercent: 86.4, earnedStardust: 1 } };
  }

  async function fetchLeaderboard(type, userId) {
    const r = await apiRequest(`/api/leaderboard?type=${encodeURIComponent(type || 'daily')}&userId=${encodeURIComponent(userId || '')}`, 'GET');
    if (r.networkOk && r.ok) return r.data;
    return { periodKey: 'local', type: type || 'daily', top: [], me: { rank: -1, bestScore: 0, totalPlayers: 0 }, nextRival: null };
  }

  async function fetchCollection(userId) {
    const r = await apiRequest(`/api/collection?userId=${encodeURIComponent(userId)}`, 'GET');
    if (r.networkOk && r.ok) return r.data.collection;
    const prof = loadLocal(LOCAL_PROFILE_KEY, { collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} } });
    return prof.collection;
  }

  async function collectionAction(payload) {
    const r = await apiRequest('/api/collection/action', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    return { ok: true, data: { ok: true } };
  }

  async function sendEvents(userId, events) {
    const r = await apiRequest('/api/events', 'POST', { userId, events });
    return r.networkOk ? { ok: r.ok, data: r.data } : { ok: false };
  }

  return {
    wxLogin,
    fetchProfile,
    updateNickname,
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
    collectionAction,
    sendEvents
  };
}

module.exports = { createWxTransport };
