/**
 * 第三颗星 · The Third Star — Dual-Mode Transport Layer
 * Prefers same-origin WebSocket (/ws, 800ms timeout) and falls back to BroadcastChannel('third_star_room_v1')
 * with an in-memory RoomManager host authority for pure static hosting.
 */
(function (root) {
  'use strict';

  const CLIENT_ID_KEY = 'third_star_client_id_v1';
  const DAILY_LB_KEY = 'third_star_daily_lb_v1';
  const CHANNEL_NAME = 'third_star_room_v1';
  const WS_TIMEOUT_MS = 800;

  function generateClientId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return 'c_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    }
    return 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function getClientId() {
    try {
      if (typeof localStorage !== 'undefined') {
        let id = localStorage.getItem(CLIENT_ID_KEY);
        if (!id) {
          id = generateClientId();
          localStorage.setItem(CLIENT_ID_KEY, id);
        }
        return id;
      }
    } catch (_) {}
    return generateClientId();
  }

  function loadLocalLeaderboard() {
    const RoomCore = root.ThirdStarRoomCore;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DAILY_LB_KEY) : null;
      const data = raw ? JSON.parse(raw) : undefined;
      return new RoomCore.DailyLeaderboard(data);
    } catch (_) {
      return new RoomCore.DailyLeaderboard();
    }
  }

  function saveLocalLeaderboard(lb) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(DAILY_LB_KEY, JSON.stringify(lb.toJSON()));
      }
    } catch (_) {}
  }

  async function fetchDailyTop(dateKey) {
    try {
      const res = await fetch(`/api/daily-leaderboard?dateKey=${encodeURIComponent(dateKey || '')}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.top10)) return data.top10;
      }
    } catch (_) {}
    const lb = loadLocalLeaderboard();
    return lb.getTop(dateKey);
  }

  async function submitDailyScore(entry) {
    try {
      const res = await fetch('/api/daily-leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (_) {}
    const lb = loadLocalLeaderboard();
    const result = lb.submit(entry);
    saveLocalLeaderboard(lb);
    return result;
  }

  function createRoomClient(opts = {}) {
    const onRoomState = typeof opts.onRoomState === 'function' ? opts.onRoomState : () => {};
    const onError = typeof opts.onError === 'function' ? opts.onError : () => {};
    const onModeChange = typeof opts.onModeChange === 'function' ? opts.onModeChange : () => {};

    let mode = 'ws';
    let ws = null;
    let bc = null;
    let closed = false;
    let hostManager = null;
    let hostCode = null;
    let hostTickTimer = null;
    let currentCode = null;
    const myClientId = getClientId();

    function stopHost() {
      if (hostTickTimer) {
        clearInterval(hostTickTimer);
        hostTickTimer = null;
      }
      hostManager = null;
      hostCode = null;
    }

    function deliverStateToLocal(room, clientId, extra = {}) {
      if (!room) return;
      const seatObj = room.seats.find((s) => s.clientId === clientId);
      const mySeat = seatObj ? seatObj.seat : null;
      onRoomState({
        type: 'room_state',
        room,
        mySeat,
        events: extra.events,
        toast: extra.toast
      });
    }

    function broadcastFromHost(code, extra = {}) {
      if (!hostManager || !bc) return;
      const room = hostManager.getPublicRoom(code);
      if (!room) return;
      deliverStateToLocal(room, myClientId, extra);
      bc.postMessage({
        type: 'bc_room_state',
        room,
        events: extra.events,
        toast: extra.toast
      });
    }

    function handleHostCommand(msg) {
      if (!hostManager) return;
      const clientId = msg.clientId;
      let res;
      let code = msg.code || hostCode;

      switch (msg.type) {
        case 'join_room':
          res = hostManager.joinRoom({ code: msg.code, clientId, name: msg.name });
          break;
        case 'configure_room':
          res = hostManager.configureRoom({ code, clientId, maxPlayers: msg.maxPlayers, presetKey: msg.presetKey });
          break;
        case 'set_seat_ai':
          res = hostManager.setSeatAI({ code, clientId, seat: msg.seat, enabled: msg.enabled });
          break;
        case 'start_match':
          res = hostManager.startMatch({ code, clientId, seed: msg.seed });
          break;
        case 'match_action':
          res = hostManager.submitAction({ code, clientId, action: msg.action });
          break;
        case 'leave_room':
          res = hostManager.leaveRoom({ code, clientId });
          break;
        default:
          return;
      }

      if (res && res.error) {
        if (clientId === myClientId) {
          onError(res.error);
        } else if (bc) {
          bc.postMessage({ type: 'bc_error', targetClientId: clientId, message: res.error });
        }
        return;
      }

      if (code) {
        broadcastFromHost(code, { events: res && res.events, toast: res && res.toast });
      }
    }

    function startBroadcastMode() {
      mode = 'broadcast';
      onModeChange(mode);
      if (typeof BroadcastChannel === 'undefined') {
        onError('当前浏览器不支持 BroadcastChannel');
        return;
      }
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (ev) => {
        const data = ev.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'bc_room_state') {
          if (currentCode && data.room && data.room.code !== currentCode) return;
          deliverStateToLocal(data.room, myClientId, { events: data.events, toast: data.toast });
        } else if (data.type === 'bc_error') {
          if (data.targetClientId === myClientId) {
            onError(data.message);
          }
        } else if (data.type === 'bc_cmd') {
          if (hostManager && (!data.msg.code || data.msg.code === hostCode)) {
            handleHostCommand(data.msg);
          }
        }
      };
    }

    function connect() {
      closed = false;
      return new Promise((resolve) => {
        if (typeof WebSocket === 'undefined' || typeof location === 'undefined' || location.protocol === 'file:') {
          startBroadcastMode();
          resolve('broadcast');
          return;
        }

        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${proto}//${location.host}/ws`;
        let settled = false;

        try {
          ws = new WebSocket(url);
        } catch (_) {
          startBroadcastMode();
          resolve('broadcast');
          return;
        }

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch (_) {}
          ws = null;
          startBroadcastMode();
          resolve('broadcast');
        }, WS_TIMEOUT_MS);

        ws.addEventListener('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          mode = 'ws';
          onModeChange('ws');
          resolve('ws');
        });

        ws.addEventListener('message', (ev) => {
          try {
            const data = JSON.parse(ev.data);
            if (data.type === 'room_state') {
              if (data.room && data.room.code) currentCode = data.room.code;
              onRoomState(data);
            } else if (data.type === 'error') {
              onError(data.message || '请求失败');
            }
          } catch (_) {}
        });

        ws.addEventListener('error', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          ws = null;
          startBroadcastMode();
          resolve('broadcast');
        });

        ws.addEventListener('close', () => {
          if (!closed && settled && mode === 'ws') {
            onError('与服务器连接已断开');
          }
        });
      });
    }

    function send(msg) {
      const payload = Object.assign({}, msg, { clientId: msg.clientId || myClientId });
      if (mode === 'ws') {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        } else {
          onError('WebSocket 尚未连接');
        }
        return;
      }

      // BroadcastChannel mode
      if (payload.type === 'create_room') {
        stopHost();
        const RoomCore = root.ThirdStarRoomCore;
        hostManager = new RoomCore.RoomManager();
        const res = hostManager.createRoom({
          clientId: payload.clientId,
          name: payload.name,
          maxPlayers: payload.maxPlayers,
          presetKey: payload.presetKey
        });
        if (res.error) {
          onError(res.error);
          return;
        }
        hostCode = res.room.code;
        currentCode = hostCode;
        hostTickTimer = setInterval(() => {
          if (!hostManager || !hostCode) return;
          const updates = hostManager.tick(Date.now());
          if (Array.isArray(updates)) {
            for (const u of updates) {
              if (u && u.code === hostCode) {
                broadcastFromHost(hostCode, { events: u.events, toast: u.toast });
              }
            }
          }
        }, 200);
        broadcastFromHost(hostCode, { events: res.events, toast: res.toast });
        return;
      }

      if (payload.type === 'join_room' && payload.code) {
        currentCode = payload.code;
      }

      if (hostManager && (!payload.code || payload.code === hostCode)) {
        handleHostCommand(payload);
      } else if (bc) {
        bc.postMessage({ type: 'bc_cmd', msg: payload });
      }
    }

    function getMode() {
      return mode;
    }

    function close() {
      closed = true;
      stopHost();
      if (ws) {
        try { ws.close(); } catch (_) {}
        ws = null;
      }
      if (bc) {
        try { bc.close(); } catch (_) {}
        bc = null;
      }
    }

    return { connect, send, getMode, close };
  }

  // --- Stage B Commercial Loop API Client (with static offline fallback) ---
  const LOCAL_PROFILE_KEY = 'third_star_local_profile_v2';
  const LOCAL_STREAK_KEY = 'third_star_local_streak_v2';

  function loadLocalState(key, fallback) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(key);
        if (raw) return JSON.parse(raw);
      }
    } catch (_) {}
    return fallback;
  }

  function saveLocalState(key, val) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(key, JSON.stringify(val));
      }
    } catch (_) {}
  }

  async function apiRequest(url, method = 'GET', body = null) {
    try {
      const res = await fetch(url, {
        method,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined
      });
      const data = await res.json().catch(() => ({}));
      return { networkOk: true, ok: res.ok, status: res.status, data };
    } catch (_) {
      return { networkOk: false, ok: false, status: 0, data: null };
    }
  }

  async function fetchProfile(userId) {
    const r = await apiRequest(`/api/profile?userId=${encodeURIComponent(userId)}`);
    if (r.networkOk && r.ok) return r.data;
    const localRun = loadLocalState(LOCAL_STREAK_KEY, null);
    const localProf = loadLocalState(LOCAL_PROFILE_KEY, {
      user: { userId, nickname: '星旅人' },
      collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
      honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null }
    });
    return Object.assign({}, localProf, { activeRun: localRun && localRun.isActive ? localRun : null });
  }

  async function updateNickname(userId, nickname) {
    const r = await apiRequest('/api/profile', 'POST', { userId, nickname });
    if (r.networkOk) return r.ok ? { ok: true, user: r.data.user } : Object.assign({ ok: false }, r.data);
    const prof = loadLocalState(LOCAL_PROFILE_KEY, { user: { userId, nickname: '星旅人' }, collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} } });
    prof.user.nickname = String(nickname || '').trim().slice(0, 12) || '星旅人';
    saveLocalState(LOCAL_PROFILE_KEY, prof);
    return { ok: true, user: prof.user };
  }

  async function startStreak(opts = {}) {
    const r = await apiRequest('/api/streak/start', 'POST', opts);
    if (r.networkOk) return { ok: r.ok, status: r.status, data: r.data };
    const prev = loadLocalState(LOCAL_STREAK_KEY, null);
    if (prev && prev.isActive && !opts.restart && opts.resume) {
      return { ok: true, status: 200, data: prev };
    }
    const seed = (Math.random() * 0xffffffff) >>> 0 || 1;
    const run = {
      runId: 'local_' + Date.now().toString(36),
      stageNum: 1,
      seed,
      totalScore: 0,
      revivedInStage: 0,
      rerolledInStage: 0,
      isActive: true,
      snapshot: null
    };
    saveLocalState(LOCAL_STREAK_KEY, run);
    return { ok: true, status: 200, data: run };
  }

  async function saveStreakSnapshot(payload) {
    const r = await apiRequest('/api/streak/snapshot', 'POST', payload);
    if (r.networkOk) return r.data;
    const run = loadLocalState(LOCAL_STREAK_KEY, null);
    if (run && run.runId === payload.runId) {
      run.snapshot = payload.snapshot;
      saveLocalState(LOCAL_STREAK_KEY, run);
    }
    return { ok: true };
  }

  async function rerollStreakStage(payload) {
    const r = await apiRequest('/api/streak/reroll-stage', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocalState(LOCAL_STREAK_KEY, null);
    const SC = root.ThirdStarStreakConfig;
    const newSeed = SC ? SC.rollReplacementSeed(run ? run.seed : 1, run ? run.stageNum : 3) : ((Date.now() >>> 0) || 1);
    if (run) { run.seed = newSeed; run.rerolledInStage = 1; saveLocalState(LOCAL_STREAK_KEY, run); }
    return { ok: true, data: { ok: true, seed: newSeed } };
  }

  async function reviveStreak(payload) {
    const r = await apiRequest('/api/streak/revive', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocalState(LOCAL_STREAK_KEY, null);
    const newSeed = (Math.random() * 0xffffffff) >>> 0 || 1;
    if (run) { run.seed = newSeed; run.revivedInStage = 1; run.snapshot = null; saveLocalState(LOCAL_STREAK_KEY, run); }
    return { ok: true, data: { ok: true, seed: newSeed, stageNum: run ? run.stageNum : 1, totalScore: run ? run.totalScore : 0 } };
  }

  async function settleStreak(payload) {
    const r = await apiRequest('/api/streak/settle', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocalState(LOCAL_STREAK_KEY, null);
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
      saveLocalState(LOCAL_STREAK_KEY, run);
      return { ok: true, data: { valid: true, won: true, verifiedScore, totalScore: nextTotal, nextStageNum: run.stageNum, nextSeed: run.seed, earnedStardust: 1 } };
    }
    if (!won && payload.pendingRevive && run && run.revivedInStage < 1) {
      return { ok: true, data: { valid: true, won: false, canRevive: true, verifiedScore, totalScore: run.totalScore } };
    }
    if (run) { run.isActive = false; run.totalScore = nextTotal; saveLocalState(LOCAL_STREAK_KEY, run); }
    return { ok: true, data: { valid: true, won: false, canRevive: false, verifiedScore, totalScore: nextTotal, earnedStardust: 1 } };
  }

  async function finishStreakLoss(payload) {
    const r = await apiRequest('/api/streak/finish', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    const run = loadLocalState(LOCAL_STREAK_KEY, null);
    const totalScore = run ? run.totalScore : 0;
    if (run) { run.isActive = false; saveLocalState(LOCAL_STREAK_KEY, run); }
    return { ok: true, data: { valid: true, won: false, totalScore, earnedStardust: 0 } };
  }

  async function fetchDailyPuzzle(userId) {
    const r = await apiRequest(`/api/daily-puzzle?userId=${encodeURIComponent(userId)}`);
    if (r.networkOk && r.ok) return r.data;
    const Adp = root.ThirdStarAdapter;
    const dateKey = Adp ? Adp.getBjtDateKey() : new Date().toISOString().slice(0, 10);
    const Eng = root.ThirdStarEngine;
    return {
      dateKey,
      seed: Eng ? Eng.hashString(`DAILY-V2-${dateKey}`) : 20261206,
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
    const r = await apiRequest(`/api/leaderboard?type=${encodeURIComponent(type || 'daily')}&userId=${encodeURIComponent(userId || '')}`);
    if (r.networkOk && r.ok) return r.data;
    return { periodKey: 'local', type: type || 'daily', top: [], me: { rank: -1, bestScore: 0, totalPlayers: 0 }, nextRival: null };
  }

  async function fetchCollection(userId) {
    const r = await apiRequest(`/api/collection?userId=${encodeURIComponent(userId)}`);
    if (r.networkOk && r.ok) return r.data.collection;
    const prof = loadLocalState(LOCAL_PROFILE_KEY, { collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} } });
    return prof.collection;
  }

  async function collectionAction(payload) {
    const r = await apiRequest('/api/collection/action', 'POST', payload);
    if (r.networkOk) return { ok: r.ok, data: r.data };
    return { ok: true, data: { ok: true } };
  }

  const api = {
    getClientId,
    createRoomClient,
    fetchDailyTop,
    submitDailyScore,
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
    collectionAction
  };

  root.ThirdStarTransport = api;
})(typeof window !== 'undefined' ? window : globalThis);
