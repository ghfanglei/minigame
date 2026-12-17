'use strict';

const wxUi = require('./wx-ui.js');
const wxFont = require('./wx-font.js');
const { createWxAssets } = require('./wx-assets.js');
const wxFlavor = require('./wx-flavor.js');

// Stage 2 & 3 Battle Immersion / Tactile Feel Constants
const VS_INTRO_MS = 1800;
const BOARD_SHAKE_MS = 120;
const BOARD_SHAKE_MAX_PX = 3;
const STEAL_VIGNETTE_MS = 520;
const FINALE_SLOWMO_MS = 600;
const STAR_SHAKE_MS = 220;
const VIEW_FADE_MS = 200;

function fallbackParseLaunchQuery(options) {
  const query = options && options.query ? options.query : options;
  if (!query || typeof query !== 'object') return null;
  const seedNum = Number(query.seed) >>> 0;
  if (!(seedNum > 0)) return null;
  let inviter = '好友';
  if (query.inviter) {
    try {
      inviter = decodeURIComponent(String(query.inviter));
    } catch (_) {
      inviter = String(query.inviter);
    }
  }
  return {
    seed: seedNum,
    targetScore: Math.max(0, Math.floor(Number(query.challengeScore) || 0)),
    fromName: inviter.slice(0, 10),
    stageIdx: Math.max(0, Math.floor(Number(query.stageIdx) || 2))
  };
}

function createWeChatApp(options = {}) {
  const wxEnv = options.wxEnv || (typeof wx !== 'undefined' ? wx : null);
  const canvas = options.canvas || (wxEnv && typeof wxEnv.createCanvas === 'function' ? wxEnv.createCanvas() : null);
  const ctx = canvas && typeof canvas.getContext === 'function' ? canvas.getContext('2d') : null;
  const config = options.config || require('./config.js');
  const mods = options.modules || {};

  const StreakConfig = mods.StreakConfig || require('../shared/streak-config.js');
  const Engine = mods.Engine || require('../shared/engine.js');
  const CollectionCatalog = mods.CollectionCatalog || require('../shared/collection-catalog.js');
  const DailyCosmos = mods.DailyCosmos || require('../shared/daily-cosmos.js');
  const Adapter = mods.Adapter || require('../shared/adapter.js');
  const AdManagerModule = mods.AdManagerModule || require('../shared/ad-manager.js');
  const Renderer = mods.Renderer || require('../shared/watercolor-renderer.js');
  const { createWxAudio } = mods.createWxAudio ? mods : require('./wx-audio.js');
  const wxShareMod = (!mods.createWxShare || typeof mods.parseLaunchQuery !== 'function')
    ? require('./wx-share.js')
    : null;
  const createWxShare = mods.createWxShare || (wxShareMod && wxShareMod.createWxShare);
  const parseLaunchQuery = typeof mods.parseLaunchQuery === 'function'
    ? mods.parseLaunchQuery
    : (wxShareMod && typeof wxShareMod.parseLaunchQuery === 'function'
        ? wxShareMod.parseLaunchQuery
        : fallbackParseLaunchQuery);
  const { createWxTransport } = mods.createWxTransport ? mods : require('./wx-transport.js');
  const { createWxRoomSocket } = mods.createWxRoomSocket ? mods : require('./wx-room-socket.js');
  const assets = createWxAssets(wxEnv);
  wxFont.init(wxEnv);

  const winInfo = (wxEnv && typeof wxEnv.getWindowInfo === 'function')
    ? (wxEnv.getWindowInfo() || {})
    : {};
  const sys = (wxEnv && typeof wxEnv.getSystemInfoSync === 'function')
    ? (wxEnv.getSystemInfoSync() || {})
    : {};
  const viewW = Number(winInfo.windowWidth || sys.windowWidth) || 375;
  const viewH = Number(winInfo.windowHeight || sys.windowHeight) || 812;
  const dpr = Math.min(2, Number(winInfo.pixelRatio || sys.pixelRatio) || 2);
  const safeTop = Math.max(14, (Adapter && typeof Adapter.getSafeTopInset === 'function' ? Adapter.getSafeTopInset(wxEnv) : 0) || 14);
  const safeArea = winInfo.safeArea || sys.safeArea || null;
  const rawSafeBottom = (
    safeArea &&
    typeof safeArea.bottom === 'number' &&
    safeArea.bottom > 0 &&
    safeArea.bottom <= viewH
  )
    ? Math.max(0, Math.round(viewH - safeArea.bottom))
    : 0;
  const isAndroid = String(sys.platform || '').toLowerCase() === 'android';
  const safeBottom = rawSafeBottom > 0 ? rawSafeBottom : (isAndroid ? 16 : 0);

  if (canvas) {
    canvas.width = Math.round(viewW * dpr);
    canvas.height = Math.round(viewH * dpr);
  }

  const storage = (wxEnv && typeof wxEnv.getStorageSync === 'function')
    ? {
        getItem: (k) => {
          try {
            const v = wxEnv.getStorageSync(k);
            return v === '' || v == null ? null : String(v);
          } catch (_) {
            return null;
          }
        },
        setItem: (k, v) => {
          try { wxEnv.setStorageSync(k, String(v)); } catch (_) {}
        },
        removeItem: (k) => {
          try { wxEnv.removeStorageSync(k); } catch (_) {}
        }
      }
    : (Adapter ? Adapter.createMemoryStorage() : null);

  const PROGRESS_KEY = 'ts_wx_progress_v2';
  const todayBjtKey = Adapter ? Adapter.getBjtDateKey() : new Date().toISOString().slice(0, 10);

  let savedProgress = {
    unlockedStage: 0,
    cleared: {},
    theme: 'dawn',
    firstDayKey: todayBjtKey,
    totalGamesPlayed: 0,
    tutorialDone: false,
    bestScore: 0,
    achievements: {}
  };
  try {
    const rawProg = storage && storage.getItem(PROGRESS_KEY);
    if (rawProg) {
      savedProgress = Object.assign({}, savedProgress, JSON.parse(rawProg));
      if (!savedProgress.achievements || typeof savedProgress.achievements !== 'object') {
        savedProgress.achievements = {};
      }
    }
  } catch (_) {}

  function saveProgress() {
    try {
      if (storage) storage.setItem(PROGRESS_KEY, JSON.stringify(savedProgress));
    } catch (_) {}
  }

  const localUser = Adapter ? Adapter.getOrCreateUser(storage) : { userId: 'wx_local_guest', nickname: '星旅人' };
  const cloudFunctionName = (config && config.CLOUD_FUNCTION_NAME) || 'starGame';

  const transport = createWxTransport({
    wxEnv,
    cloudFunctionName,
    storage,
    engine: Engine,
    streakConfig: StreakConfig,
    adapter: Adapter
  });

  let roomSyncTimer = null;

  function stopRoomSyncTimer() {
    if (roomSyncTimer) {
      clearInterval(roomSyncTimer);
      roomSyncTimer = null;
    }
  }

  function startRoomSyncTimer() {
    stopRoomSyncTimer();
    roomSyncTimer = setInterval(() => {
      if (st.destroyed || st.modal !== 'room' || st.roomExpired || !st.roomCode) {
        stopRoomSyncTimer();
        return;
      }
      if (!roomSocket.isConnected()) {
        roomSocket.ensureConnected(st.nickname);
      }
    }, 5000);
    if (roomSyncTimer && typeof roomSyncTimer.unref === 'function') {
      roomSyncTimer.unref();
    }
  }

  let matchPollTimer = null;
  let matchPollInFlight = false;

  function stopMatchmakingPoll() {
    if (matchPollTimer) {
      clearInterval(matchPollTimer);
      matchPollTimer = null;
    }
    matchPollInFlight = false;
  }

  function resetMatchmakingState() {
    stopMatchmakingPoll();
    if (!st.matchmaking) {
      st.matchmaking = { active: false, ticketRoomId: null, startedAt: 0, waitSec: 0, maxLevelDiff: 1 };
    } else {
      st.matchmaking.active = false;
      st.matchmaking.ticketRoomId = null;
      st.matchmaking.startedAt = 0;
      st.matchmaking.waitSec = 0;
      st.matchmaking.maxLevelDiff = 1;
    }
  }

  function applyUserLevelMeta(meta) {
    if (!meta || typeof meta !== 'object') return;
    if (Number.isFinite(Number(meta.rating)) && Number(meta.rating) > 0) {
      st.myRating = Math.round(Number(meta.rating));
    }
    if (Number.isFinite(Number(meta.level)) && Number(meta.level) >= 1) {
      st.myLevel = Math.floor(Number(meta.level));
    }
    if (typeof meta.tierName === 'string' && meta.tierName.trim()) {
      st.myTierName = meta.tierName.trim();
    }
  }

  async function startRandomMatchmaking() {
    if (st.destroyed) return null;
    stopRoomSyncTimer();
    stopMatchmakingPoll();
    st.roomExpired = null;
    st.roomKind = 'versus';
    st.roomPresetKey = 'classic';
    const prevId = st.lastRoomId || (roomSocket && typeof roomSocket.getCurrentRoomId === 'function' ? roomSocket.getCurrentRoomId() : null);
    st.roomData = null;
    st.roomCode = null;
    st.lastRoomId = null;
    st.knownRoomSeats = {};
    st.roomJoinAnims = {};
    st.invitedSeats = {};
    st.matchmaking = {
      active: true,
      ticketRoomId: null,
      startedAt: Date.now(),
      waitSec: 0,
      maxLevelDiff: 1
    };

    if (typeof roomSocket.startRandomMatch !== 'function') {
      resetMatchmakingState();
      showToast('当前版本暂不支持随机匹配');
      return null;
    }

    const res = await roomSocket.startRandomMatch(st.nickname, { previousRoomId: prevId });
    if (st.destroyed || !st.matchmaking || !st.matchmaking.active) return res;
    if (!res || !res.ok) {
      resetMatchmakingState();
      showToast(formatRoomError((res && res.error) || 'start_random_match_failed'));
      return res;
    }
    applyUserLevelMeta({ rating: res.myRating, level: res.myLevel, tierName: res.myTierName });
    if (res.matched) {
      resetMatchmakingState();
      showToast('已匹配到相近星阶对手，星河对决开始！', 2400);
      return res;
    }
    st.matchmaking.ticketRoomId = res.ticketRoomId || res.roomId || null;
    st.matchmaking.maxLevelDiff = res.maxLevelDiff != null ? res.maxLevelDiff : 1;

    matchPollTimer = setInterval(async () => {
      if (st.destroyed || !st.matchmaking || !st.matchmaking.active || st.modal !== 'room') {
        stopMatchmakingPoll();
        return;
      }
      if (matchPollInFlight) return;
      matchPollInFlight = true;
      try {
        const pollRes = await roomSocket.pollRandomMatch({
          ticketRoomId: st.matchmaking.ticketRoomId
        });
        if (st.destroyed || !st.matchmaking || !st.matchmaking.active) return;
        if (pollRes && pollRes.ok) {
          applyUserLevelMeta({ rating: pollRes.myRating, level: pollRes.myLevel, tierName: pollRes.myTierName });
          if (pollRes.matched) {
            resetMatchmakingState();
            showToast('已匹配到相近星阶对手，星河对决开始！', 2400);
            return;
          }
          if (pollRes.ticketRoomId) st.matchmaking.ticketRoomId = pollRes.ticketRoomId;
          if (pollRes.waitSec != null) st.matchmaking.waitSec = Number(pollRes.waitSec) || 0;
          if (pollRes.maxLevelDiff != null) st.matchmaking.maxLevelDiff = Number(pollRes.maxLevelDiff);
        } else if (pollRes && pollRes.error === 'match_ticket_expired') {
          resetMatchmakingState();
          showToast(formatRoomError('match_ticket_expired'));
        }
      } catch (_) {
      } finally {
        matchPollInFlight = false;
      }
    }, 2500);
    if (matchPollTimer && typeof matchPollTimer.unref === 'function') {
      matchPollTimer.unref();
    }
    return res;
  }

  async function cancelRandomMatchmaking(opts = {}) {
    const recreatePrivateRoom = opts.recreatePrivateRoom !== false;
    const ticketId = st.matchmaking ? st.matchmaking.ticketRoomId : null;
    const wasActive = Boolean(st.matchmaking && st.matchmaking.active);
    resetMatchmakingState();
    if (wasActive && typeof roomSocket.cancelRandomMatch === 'function') {
      try {
        const res = await roomSocket.cancelRandomMatch(ticketId);
        if (res && res.ok && res.matched) {
          return res;
        }
      } catch (_) {}
    }
    if (recreatePrivateRoom && !st.destroyed && st.modal === 'room' && st.screen !== 'game') {
      st.roomData = null;
      st.roomCode = null;
      st.lastRoomId = null;
      openRoomModal(null, { roomMode: st.roomKind || 'versus', presetKey: st.roomPresetKey || 'classic', maxPlayers: 2 });
    }
    return { ok: true, cancelled: true };
  }

  // Realistic dice roll & human-paced AI timing constants
  const DICE_TIMING = (wxUi && wxUi.DICE_ANIM_TIMING) || { rollMs: 880, settleMs: 380, holdMs: 560 };
  const PLAYER_EDGE_DRAW_MS = 280;
  const AI_EDGE_DRAW_MS = 480;
  const AI_PRE_ROLL_DELAY_MS = 760;
  const AI_POST_ROLL_DELAY_MS = 1520;
  const AI_BETWEEN_EDGES_BASE_MS = 1040;
  const AI_BETWEEN_EDGES_JITTER_MS = 220;
  const AI_AFTER_CLAIM_EXTRA_MS = 200;
  const AI_TRI_BLOOM_DELAY_MS = 250;

  // Authoritative Dice <-> Line <-> Turn synchronization helpers
  function getDieSettleStart(anim) {
    if (!anim) return 0;
    const rollMs = Number(anim.rollMs) > 0 ? Number(anim.rollMs) : DICE_TIMING.rollMs;
    return anim.settledAt != null
      ? Math.max(anim.startedAt + rollMs, anim.settledAt)
      : (anim.startedAt + rollMs);
  }

  function isDieTumblingAt(nowMs = Date.now(), anim = st.dieAnim) {
    if (!anim) return false;
    if (anim.pending) return true;
    return nowMs < getDieSettleStart(anim);
  }

  function isAiReplayActiveAt(nowMs = Date.now()) {
    return Boolean(
      (st.aiReplay && st.aiReplay.until > nowMs) ||
      (st.aiReplayUntil && st.aiReplayUntil > nowMs)
    );
  }

  function promoteQueuedDieIfReady(nowMs = Date.now()) {
    if (st.queuedDieAnim && nowMs >= st.queuedDieAnim.startedAt) {
      st.dieAnim = st.queuedDieAnim;
      st.queuedDieAnim = null;
      if (audio && typeof audio.roll === 'function') audio.roll();
      else if (audio && typeof audio.select === 'function') audio.select();
    }
  }

  function isBoardInputLocked(nowMs = Date.now()) {
    promoteQueuedDieIfReady(nowMs);
    if (st.rollingInFlight) return true;
    if (isAiReplayActiveAt(nowMs)) return true;
    if (st.queuedDieAnim && nowMs < st.queuedDieAnim.startedAt) return true;
    if (st.dieAnim && isDieTumblingAt(nowMs, st.dieAnim)) return true;
    return false;
  }

  function computeVisibleBoardMetrics(es, nowMs) {
    const tris = (es && Array.isArray(es.triangles)) ? es.triangles : [];
    let hasDeferred = false;
    for (const t of tris) {
      const a = st.triAnim[`${t.a}-${t.b}-${t.c}`];
      if (a && (a.createdAt > nowMs || (a.flippedAt && a.flippedAt > nowMs))) {
        hasDeferred = true;
        break;
      }
    }
    if (!hasDeferred) {
      return {
        scores: (es && es.scores) ? es.scores : { 1: 0, 2: 0, 3: 0, 4: 0 },
        litTris: tris.length
      };
    }
    const visScores = { 1: 0, 2: 0, 3: 0, 4: 0 };
    let visLitTris = 0;
    for (const t of tris) {
      const a = st.triAnim[`${t.a}-${t.b}-${t.c}`];
      if (a && a.createdAt > nowMs) continue;
      visLitTris++;
      const effOwner = (a && a.flippedAt && a.flippedAt > nowMs && a.prevOwner) ? a.prevOwner : (t.owner || 1);
      visScores[effOwner] = (visScores[effOwner] || 0) + (t.points || 1);
    }
    return { scores: visScores, litTris: visLitTris };
  }

  // Shake-to-roll accelerometer controller (WeChat wx.onAccelerometerChange / startAccelerometer)
  let shakeListening = false;
  let shakeRegistered = false;
  let shakePrev = null;
  let shakeHistory = [];
  let shakePeaks = [];
  let wristTurnPeaks = [];
  let lastShakeRollAt = 0;
  let lastShakeStartFailAt = 0;

  function canShakeRollNow(nowMs = Date.now()) {
    if (st.destroyed || st.screen !== 'game' || st.modal) return false;
    if (st.editingNickname && st.editingNickname.active) return false;
    if (isBoardInputLocked(nowMs)) return false;
    const es = st.engineState;
    if (!es || es.phase !== 'roll') return false;
    const activeSeat = getActiveHumanSeat(es);
    return es.turn === activeSeat;
  }

  function handleAccelerometerSample(sample, nowOverride) {
    if (!sample || typeof sample !== 'object') return false;
    const x = Number(sample.x);
    const y = Number(sample.y);
    const z = Number(sample.z);
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) return false;

    const nowMs = typeof nowOverride === 'number' ? nowOverride : Date.now();
    const mag = Math.hypot(x, y, z) || 1;
    const nx = x / mag;
    const ny = y / mag;
    const nz = z / mag;
    const netAcc = Math.abs(mag - 1.0);
    if (!shakePrev) {
      shakePrev = { x, y, z, nx, ny, nz, netAcc, t: nowMs };
      shakeHistory = [{ x, y, z, nx, ny, nz, netAcc, t: nowMs }];
      return false;
    }
    const instantDelta = Math.abs(x - shakePrev.x) + Math.abs(y - shakePrev.y) + Math.abs(z - shakePrev.z);
    shakeHistory = shakeHistory.filter((h) => nowMs - h.t <= 360 && nowMs >= h.t);
    let windowSwing = instantDelta;
    let bestFlipDeg = 0;
    let bestFlipSpeed = 0;
    let bestQuickTurnDeg = 0;
    let bestQuickTurnSpeed = 0;
    for (const h of shakeHistory) {
      const dt = nowMs - h.t;
      if (dt <= 220) {
        const d = Math.abs(x - h.x) + Math.abs(y - h.y) + Math.abs(z - h.z);
        if (d > windowSwing) windowSwing = d;
      }
      // Measure true gravity-vector wrist rotation (gravity-dominated so arm-shake artifacts don't falsify rotation)
      if (dt >= 40 && dt <= 360 && netAcc <= 0.48 && h.netAcc <= 0.48) {
        const dot = Math.max(-1, Math.min(1, nx * h.nx + ny * h.ny + nz * h.nz));
        const deg = Math.acos(dot) * (180 / Math.PI);
        const speed = deg / (dt / 1000);
        if (deg > bestFlipDeg && speed >= 125) {
          bestFlipDeg = deg;
          bestFlipSpeed = speed;
        }
        if (dt <= 260 && deg > bestQuickTurnDeg && speed >= 115) {
          bestQuickTurnDeg = deg;
          bestQuickTurnSpeed = speed;
        }
      }
    }
    shakePrev = { x, y, z, nx, ny, nz, netAcc, t: nowMs };
    shakeHistory.push({ x, y, z, nx, ny, nz, netAcc, t: nowMs });
    if (shakeHistory.length > 24) shakeHistory.shift();

    if (!canShakeRollNow(nowMs)) {
      shakePeaks = [];
    wristTurnPeaks = [];
      wristTurnPeaks = [];
      return false;
    }
    if (nowMs - lastShakeRollAt < 1100) {
      return false;
    }

    // 1. Effortless single wrist flip (手腕轻轻翻一下 >= 42° within 360ms at >= 125°/s, zero arm swing needed!)
    const singleWristFlip = bestFlipDeg >= 42 && bestFlipSpeed >= 125;

    // 2. Light wrist twist-and-back (手腕轻转 ~28° 后回正, within 520ms)
    let doubleWristTwist = false;
    if (!singleWristFlip && bestQuickTurnDeg >= 28 && bestQuickTurnSpeed >= 115) {
      wristTurnPeaks = wristTurnPeaks.filter((t) => nowMs - t <= 520 && nowMs >= t);
      const lastTurn = wristTurnPeaks.length ? wristTurnPeaks[wristTurnPeaks.length - 1] : -1e9;
      if (nowMs - lastTurn >= 80) {
        wristTurnPeaks.push(nowMs);
        if (wristTurnPeaks.length >= 2) {
          doubleWristTwist = true;
        }
      }
    }

    // 3. Light wrist shake (calibrated so light shakes still work effortlessly while slow tilts stay ignored)
    const strongShake = (netAcc >= 0.90 && (instantDelta >= 0.90 || windowSwing >= 1.25))
      || (instantDelta >= 1.80 && netAcc >= 0.42);
    const normalPeak = (netAcc >= 0.30 && (instantDelta >= 0.34 || windowSwing >= 0.56))
      || (instantDelta >= 0.85 && netAcc >= 0.22);

    let triggerRoll = singleWristFlip || doubleWristTwist || strongShake;
    if (!triggerRoll && normalPeak) {
      shakePeaks = shakePeaks.filter((t) => nowMs - t <= 620 && nowMs >= t);
      const lastPeak = shakePeaks.length ? shakePeaks[shakePeaks.length - 1] : -1e9;
      if (nowMs - lastPeak >= 45) {
        shakePeaks.push(nowMs);
        if (shakePeaks.length >= 2) {
          triggerRoll = true;
        }
      }
    }
    if (!triggerRoll) return false;

    shakePeaks = [];
    wristTurnPeaks = [];
    shakeHistory = [];
    lastShakeRollAt = nowMs;
    st.lastRollViaShake = true;
    if (st.vsIntro) st.vsIntro = null;
    if (typeof audio.startAmbient === 'function') audio.startAmbient();
    if (Adapter) Adapter.vibrate('medium', wxEnv);
    const es = st.engineState;
    const activeSeat = getActiveHumanSeat(es);
    applyPlayerAction({ type: 'roll', seat: activeSeat });
    return true;
  }

  function onWxAccelerometerChange(res) {
    handleAccelerometerSample(res);
  }

  function startShakeListener() {
    if (st.destroyed || shakeListening || !wxEnv) return;
    if (typeof wxEnv.onAccelerometerChange !== 'function') return;
    const nowMs = Date.now();
    if (lastShakeStartFailAt > 0 && nowMs - lastShakeStartFailAt < 1200) return;
    if (!shakeRegistered) {
      try {
        wxEnv.onAccelerometerChange(onWxAccelerometerChange);
        shakeRegistered = true;
      } catch (_) {}
    }
    shakePrev = null;
    shakeHistory = [];
    shakePeaks = [];
    shakeListening = true;
    if (typeof wxEnv.startAccelerometer === 'function') {
      try {
        wxEnv.startAccelerometer({
          interval: 'game',
          fail: () => {
            try {
              wxEnv.startAccelerometer({
                interval: 'ui',
                fail: () => {
                  shakeListening = false;
                  lastShakeStartFailAt = Date.now();
                }
              });
            } catch (_) {
              shakeListening = false;
              lastShakeStartFailAt = Date.now();
            }
          }
        });
      } catch (_) {
        shakeListening = false;
        lastShakeStartFailAt = nowMs;
      }
    }
  }

  function stopShakeListener(unregister = false) {
    shakePrev = null;
    shakeHistory = [];
    shakePeaks = [];
    if (shakeListening && wxEnv && typeof wxEnv.stopAccelerometer === 'function') {
      try {
        wxEnv.stopAccelerometer();
      } catch (_) {}
    }
    shakeListening = false;
    if (unregister && shakeRegistered && wxEnv && typeof wxEnv.offAccelerometerChange === 'function') {
      try {
        wxEnv.offAccelerometerChange(onWxAccelerometerChange);
      } catch (_) {}
      shakeRegistered = false;
    }
  }

  function syncShakeListener() {
    const shouldRun = Boolean(!st.destroyed && st.screen === 'game' && !st.modal);
    if (shouldRun && !shakeListening) {
      startShakeListener();
    } else if (!shouldRun && shakeListening) {
      stopShakeListener(false);
    }
  }

  function exitRoomModal() {
    stopRoomSyncTimer();
    const activeTicketId = st.matchmaking && st.matchmaking.active ? st.matchmaking.ticketRoomId : null;
    resetMatchmakingState();
    if (activeTicketId && typeof roomSocket.cancelRandomMatch === 'function') {
      roomSocket.cancelRandomMatch(activeTicketId).catch(() => {});
    } else {
      roomSocket.leaveRoom();
    }
    st.roomData = null;
    st.roomCode = null;
    st.lastRoomId = null;
    st.syncedVersion = 0;
    st.localRenderedVersion = 0;
    st.pendingMoves = [];
    st.confirmedRoomMatch = null;
    st.rollingInFlight = false;
    st.invitedSeats = {};
    st.knownRoomSeats = {};
    st.roomJoinAnims = {};
    st.roomExpired = null;
    st.modal = null;
  }

  function hasEdgeInMatch(matchState, edgeKey) {
    if (!matchState || !Array.isArray(matchState.edges) || !edgeKey) return false;
    for (let i = 0; i < matchState.edges.length; i++) {
      const e = matchState.edges[i];
      const k = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
      if (k === edgeKey) return true;
    }
    return false;
  }

  function matchesLocalRenderedBoard(localEs, incomingEs) {
    if (!localEs || !incomingEs) return false;
    if (localEs.seed !== incomingEs.seed) return false;
    if (localEs.turn !== incomingEs.turn || localEs.phase !== incomingEs.phase) return false;
    if ((Number(localEs.stepsLeft) || 0) !== (Number(incomingEs.stepsLeft) || 0)) return false;
    const localEdges = Array.isArray(localEs.edges) ? localEs.edges.length : 0;
    const incomingEdges = Array.isArray(incomingEs.edges) ? incomingEs.edges.length : 0;
    if (localEdges !== incomingEdges) return false;
    const localTris = Array.isArray(localEs.triangles) ? localEs.triangles.length : 0;
    const incomingTris = Array.isArray(incomingEs.triangles) ? incomingEs.triangles.length : 0;
    return localTris === incomingTris;
  }

  function cloneMatchState(es) {
    if (!es || typeof es !== 'object') return null;
    try {
      return JSON.parse(JSON.stringify(es));
    } catch (_) {
      return es;
    }
  }

  function cleanDisplayNickname(raw, fallback = '好友') {
    const base = String(raw || '')
      .trim()
      .replace(/\s*P[1-4]$/i, '')
      .trim();
    const text = base || fallback;
    if (text.length <= 6) return text;
    return `${text.slice(0, 5)}…`;
  }

  const roomSocket = createWxRoomSocket({
    wxEnv,
    cloudFunctionName,
    getPlayerName: () => st.nickname || '星旅人',
    onStatus: (status) => {
      st.roomStatus = status;
    },
    onError: (msg) => {
      if (msg === 'room_not_found' && st.modal === 'room') {
        stopRoomSyncTimer();
        st.roomData = null;
        st.invitedSeats = {};
        st.knownRoomSeats = {};
        st.roomJoinAnims = {};
        st.roomExpired = {
          code: st.roomCode || '',
          message: '该双人星局已过期或已关闭'
        };
        showToast('该双人星局已过期或已关闭', 3000);
        return;
      }
      if (msg) showToast(formatRoomError(msg));
    },
    onRoomState: (msg) => {
      const room = msg.room;
      if (!room) return;
      st.roomExpired = null;
      const incomingRoomId = room.roomId || room._id || null;
      const incomingVersion = Number(msg.version || room.version) || 0;
      const sameRoomId = Boolean(incomingRoomId && st.lastRoomId && incomingRoomId === st.lastRoomId);
      if (sameRoomId && incomingVersion > 0 && incomingVersion < st.syncedVersion) {
        return;
      }
      if (incomingRoomId) st.lastRoomId = incomingRoomId;
      if (incomingVersion > 0) {
        st.syncedVersion = sameRoomId ? Math.max(st.syncedVersion, incomingVersion) : incomingVersion;
      }

      const prevRoom = st.roomData;
      const prevCode = prevRoom && prevRoom.code ? String(prevRoom.code) : null;
      const nextCode = room.code ? String(room.code) : st.roomCode;
      const isSameRoom = Boolean(prevCode && nextCode && prevCode === nextCode);
      if (!isSameRoom) {
        st.invitedSeats = {};
        st.knownRoomSeats = {};
        st.roomJoinAnims = {};
        st.confirmedRoomMatch = null;
        st.pendingMoves = [];
        st.localRenderedVersion = incomingVersion;
        st.rollingInFlight = false;
      }
      const resolvedMySeat = msg.mySeat || room.mySeat;
      if (resolvedMySeat) st.mySeat = resolvedMySeat;

      const newlyJoinedNames = [];
      if (Array.isArray(room.seats)) {
        const nowMs = Date.now();
        for (let i = 0; i < room.seats.length; i++) {
          const s = room.seats[i];
          if (!s) continue;
          const seatNum = s.seat || (i + 1);
          const seatIdx = seatNum - 1;
          const isOcc = s.type === 'human' || s.type === 'ai';
          if (isOcc) {
            if (st.invitedSeats && st.invitedSeats[seatIdx]) {
              delete st.invitedSeats[seatIdx];
            }
            const alreadyKnown = Boolean(st.knownRoomSeats && st.knownRoomSeats[seatNum]);
            if (isSameRoom && !alreadyKnown && seatNum !== (st.mySeat || 1)) {
              st.roomJoinAnims[seatIdx] = nowMs;
              newlyJoinedNames.push(String(s.name || '好友').trim().slice(0, 10) || '好友');
            }
            st.knownRoomSeats[seatNum] = true;
          } else if (st.knownRoomSeats && st.knownRoomSeats[seatNum]) {
            delete st.knownRoomSeats[seatNum];
          }
        }
      }

      st.roomData = room;
      st.roomCode = nextCode;
      if (newlyJoinedNames.length > 0) {
        if (audio && typeof audio.roomJoinChime === 'function') {
          audio.roomJoinChime();
        } else if (audio && typeof audio.select === 'function') {
          audio.select();
        }
        if (wxEnv && typeof wxEnv.vibrateShort === 'function') {
          try { wxEnv.vibrateShort({ type: 'medium' }); } catch (_) {}
        } else if (Adapter) {
          Adapter.vibrate('medium', wxEnv);
        }
        if (!msg.toast) {
          showToast(`「${newlyJoinedNames[0]}」加入了星局，可以开始对战了`, 3000);
        }
      }
      if (msg.toast) showToast(msg.toast);

      const matchState = room.match || room.matchState;
      if (room.roomMode === 'couple' || room.roomMode === 'versus') {
        st.roomKind = room.roomMode;
      } else if (room.presetKey && String(room.presetKey).startsWith('couple_')) {
        st.roomKind = 'couple';
      } else if (room.presetKey) {
        st.roomKind = 'versus';
      }
      if (room.presetKey) {
        st.roomPresetKey = String(room.presetKey);
        if (String(room.presetKey).startsWith('couple_')) {
          st.couplePresetKey = String(room.presetKey);
        }
      }
      if (Array.isArray(room.seats)) {
        const myS = room.seats.find((s) => s && (s.isMe || s.seat === (st.mySeat || 1)) && s.type === 'human');
        if (myS) applyUserLevelMeta(myS);
      }
      if ((room.status === 'playing' || room.status === 'ended') && matchState) {
        stopRoomSyncTimer();
        if (st.matchmaking && st.matchmaking.active) {
          resetMatchmakingState();
        }
        const wasGame = st.screen === 'game' && st.mode === 'room';
        st.mode = 'room';
        st.screen = 'game';
        st.modal = null;
        st.confirmedRoomMatch = cloneMatchState(matchState);

        // Silently confirm any pending optimistic edges now present in the cloud snapshot
        if (Array.isArray(st.pendingMoves) && st.pendingMoves.length > 0) {
          st.pendingMoves = st.pendingMoves.filter((pm) => !hasEdgeInMatch(matchState, pm.edgeKey));
        }
        if (st.rollingInFlight && matchState.phase === 'draw' && matchState.turn === (st.mySeat || 1)) {
          st.rollingInFlight = false;
        }

        const isConflictSync = msg.source === 'conflict_sync';
        const isStaleWatch = Boolean(
          wasGame &&
          !isConflictSync &&
          incomingVersion > 0 &&
          incomingVersion < st.localRenderedVersion &&
          matchState.phase !== 'ended'
        );
        const isExactOptimisticMatch = Boolean(
          wasGame &&
          !isConflictSync &&
          incomingVersion > 0 &&
          incomingVersion === st.localRenderedVersion &&
          matchesLocalRenderedBoard(st.engineState, matchState)
        );

        if (isStaleWatch) {
          // Snapshot is older than our already-rendered optimistic board -> silently ignore
        } else if (isExactOptimisticMatch) {
          // Snapshot matches our just-submitted optimistic move -> silently confirm without flicker
          st.localRenderedVersion = Math.max(st.localRenderedVersion, incomingVersion);
        } else {
          // New opponent move, server-side AI turn, foreground recovery, or conflict reconciliation
          if (incomingVersion > 0) {
            st.localRenderedVersion = isConflictSync
              ? incomingVersion
              : Math.max(st.localRenderedVersion, incomingVersion);
          }
          if (isConflictSync) {
            st.pendingMoves = [];
          }
          syncFromEngineState(matchState, msg.events || [], !wasGame);
        }
        if (matchState.phase === 'ended' && st.modal !== 'result') {
          const isCoupleRoom = Boolean(
            room.roomMode === 'couple' ||
            (matchState.config && matchState.config.isCouple)
          );
          const mySeat = st.mySeat || 1;
          const myScore = (matchState.scores && matchState.scores[mySeat]) || 0;
          const oppSeat = mySeat === 1 ? 2 : 1;
          const oppScore = (matchState.scores && matchState.scores[oppSeat]) || 0;
          const won = matchState.winner === mySeat;
          const isDraw = matchState.winner === 0 || myScore === oppScore;
          const roomEarnedDust = isCoupleRoom ? 2 : (won ? 2 : 1);
          const roomGrantKey = `room_${room.roomId || room.code || 'anon'}_${room.matchNo || matchState.seed || 0}_${(matchState.edges || []).length}`;
          grantMatchStardustOnce(roomGrantKey, roomEarnedDust);
          const rich = buildResultEnrichment(matchState, {
            mode: isCoupleRoom ? 'couple' : 'room',
            won: isCoupleRoom ? true : won,
            stageNum: 1,
            finalScore: myScore,
            earnedStardust: roomEarnedDust
          });
          if (isCoupleRoom) {
            const seatA = (room.seats && room.seats[0] && room.seats[0].name) || st.coupleNames[0] || '我';
            const seatB = (room.seats && room.seats[1] && room.seats[1].name) || st.coupleNames[1] || 'TA';
            const tplKey = (matchState.config && matchState.config.coupleKey) || room.presetKey || st.couplePresetKey;
            const tpl = (Engine.COUPLE_CONSTELLATIONS && Engine.COUPLE_CONSTELLATIONS[tplKey]) || { name: '心动' };
            presentResultModal(Object.assign({}, rich, {
              mode: 'couple',
              isCoupleRemote: true,
              coupleNames: [seatA, seatB],
              coupleConstellationName: tpl.name,
              couplePresetKey: tplKey,
              resonanceCount: st.coupleResonanceCount || 0,
              constellationTitle: `${seatA} & ${seatB} · 共绘《${tpl.name}》`,
              highlightText: `今晚星光共鸣 ${st.coupleResonanceCount || 0} 次`,
              earnedStardust: roomEarnedDust,
              galleryPlaque: formatCoupleDatePlaque(new Date()),
              nextBtnText: '保存双人纪念图'
            }), false, 600);
          } else {
            const myDeltaInfo = room.ratingChanges && (room.ratingChanges[mySeat] || room.ratingChanges[String(mySeat)]);
            if (myDeltaInfo) {
              applyUserLevelMeta({
                rating: myDeltaInfo.after,
                level: myDeltaInfo.levelAfter,
                tierName: myDeltaInfo.tierName
              });
            }
            const deltaSuffix = myDeltaInfo && Number.isFinite(Number(myDeltaInfo.delta))
              ? ` · Lv.${myDeltaInfo.levelAfter || st.myLevel} (${myDeltaInfo.delta >= 0 ? '+' : ''}${myDeltaInfo.delta})`
              : '';
            const isRandom = Boolean(room.isRandomMatch);
            presentResultModal(Object.assign({}, rich, {
              mode: 'room',
              isVersus: true,
              isRandomMatch: isRandom,
              won,
              isDraw,
              myScore,
              oppScore,
              badgeText: isRandom ? `随机匹配 · 星阶 Lv.${st.myLevel}` : `星局 #${room.code}`,
              headline: isDraw ? '势均力敌 · 平分星河' : (won ? '胜局冠冕 · 技高一筹' : '惜败一筹 · 再战星河'),
              sub: `比分 ${myScore} : ${oppScore}${deltaSuffix}`,
              stampScore: myScore,
              stageScore: myScore,
              earnedStardust: roomEarnedDust,
              nextBtnText: isRandom ? '继续匹配' : '再来一局'
            }), false, Math.max(450, (st.aiReplayUntil > Date.now() ? (st.aiReplayUntil - Date.now()) : 0) + 450));
          }
        }
      }
    }
  });

  const audio = createWxAudio(wxEnv);
  const aiChatter = wxFlavor.createAiChatter();
  const meteorScheduler = wxFlavor.createMeteorScheduler();

  const st = {
    screen: 'home',
    homeMode: 'streak',
    selectedStageIdx: Math.min(savedProgress.unlockedStage || 0, Engine.STAGES.length - 1),
    userId: localUser.userId,
    nickname: localUser.nickname || '星旅人',
    wxAuthDeclined: false,
    editingNickname: null,
    loggedIn: false,
    mode: 'streak',
    runId: null,
    stageNum: 1,
    totalScore: 0,
    rerolledInStage: 0,
    revivedInStage: 0,
    activeRun: null,
    honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
    collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
    lightingStarInFlight: false,
    grantedStardustMatchKeys: {},
    dailyCosmos: DailyCosmos.getLocalDailyCosmos(),
    dailyInfo: null,
    dailyAdToken: null,
    tutorialStep: 1,
    challengeInfo: null,

    engineState: null,
    actionLog: [],
    hintsLeft: 2,
    lastHintAt: 0,
    hintEdge: null,
    thinkStartAt: 0,
    nextRival: null,
    shownAds: {},
    pendingNextStage: null,
    pendingDoubleBase: 0,
    pendingInitPromise: null,
    roomData: null,
    lastRoomId: null,
    syncedVersion: 0,
    localRenderedVersion: 0,
    pendingMoves: [],
    confirmedRoomMatch: null,
    rollingInFlight: false,
    roomKind: 'versus',
    roomPresetKey: 'classic',
    couplePresetKey: 'couple_heart',
    coupleNames: ['我', 'TA'],
    coupleResonanceCount: 0,
    resonanceHalos: [],
    endPauseMs: 450,
    invitedSeats: {},
    knownRoomSeats: {},
    roomJoinAnims: {},
    roomExpired: null,
    mySeat: 1,
    myRating: 1000,
    myLevel: 1,
    myTierName: '微光初见',
    matchmaking: { active: false, ticketRoomId: null, startedAt: 0, waitSec: 0, maxLevelDiff: 1 },
    roomStatus: 'idle',
    destroyed: false,

    // Visual animations & pointer
    edgeBorn: {},
    edgeDur: {},
    aiReplay: null,
    aiReplayUntil: 0,
    queuedDieAnim: null,
    lastMyEdgeDoneAt: 0,
    lastOppEdgeScheduledAt: 0,
    lastRollViaShake: false,
    triAnim: {},
    starMoods: {},
    ripples: [],
    sparkles: [],
    popups: [],
    bubbles: [],
    shakeStar: null,
    blockFlash: null,
    selectedStar: null,
    loveMotes: [],
    shockwaves: [],
    vsIntro: null,
    boardShake: null,
    stealVignette: null,
    finaleFocus: null,
    lastViewKey: 'home|none',
    viewFadeAt: 0,
    firstBloomPlayed: false,
    consecutiveWins: 0,
    pointer: { x: 0, y: 0, dragging: false },
    guidePair: null,
    toast: null,

    // Modals: null | 'rescue' | 'result' | 'leaderboard' | 'collection'
    modal: null,
    rescueInfo: null,
    resultInfo: null,
    matchHighlights: { maxComboInMove: 0, maxAssimilateInMove: 0 },
    endPauseAt: 0,
    resultOpenedAt: 0,
    lbType: 'daily',
    lbData: { top: [], me: { rank: -1, bestScore: 0, totalPlayers: 0 }, nextRival: null },
    colTab: 'gallery',
    colThemeId: 'spring_kite',
    colSplash: null,
    colCelebrationAt: 0,
    journalIdx: 0,
    journalEntries: []
  };

  const JOURNAL_STORAGE_KEY = 'third_star_journal_v1';

  function loadJournalEntries() {
    try {
      const raw = storage ? storage.getItem(JOURNAL_STORAGE_KEY) : null;
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.slice(0, 20) : [];
    } catch (_) {
      return [];
    }
  }

  function persistJournalEntries(entries) {
    try {
      if (storage) storage.setItem(JOURNAL_STORAGE_KEY, JSON.stringify((entries || []).slice(0, 20)));
    } catch (_) {}
  }

  st.journalEntries = loadJournalEntries();

  function saveJournalEntry(info) {
    if (!info) return null;
    const art = info.artSnapshot || (st.engineState ? {
      stars: (st.engineState.stars || []).map((s) => ({ id: s.id, x: s.x, y: s.y, gold: Boolean(s.gold), pulsar: Boolean(s.pulsar) })),
      edges: (st.engineState.edges || []).map((e) => ({ a: e.a, b: e.b, owner: e.owner })),
      triangles: (st.engineState.triangles || []).map((t) => ({ a: t.a, b: t.b, c: t.c, owner: t.owner, points: t.points }))
    } : { stars: [], edges: [], triangles: [] });
    const entry = {
      id: `j_${Date.now()}_${Math.floor(Math.random() * 1000)}`,
      title: info.constellationTitle || info.title || '观星明信片',
      plaque: info.galleryPlaque || formatCoupleDatePlaque(new Date()),
      mode: st.mode || 'streak',
      score: Number(info.score) || 0,
      createdAt: Date.now(),
      artSnapshot: art
    };
    const list = Array.isArray(st.journalEntries) ? st.journalEntries.slice() : [];
    const dup = list[0] && list[0].title === entry.title && list[0].score === entry.score &&
      ((list[0].artSnapshot && list[0].artSnapshot.edges) || []).length === (art.edges || []).length;
    if (!dup) {
      list.unshift(entry);
      st.journalEntries = list.slice(0, 20);
      persistJournalEntries(st.journalEntries);
    }
    st.journalIdx = 0;
    return st.journalEntries[0];
  }

  function getActiveCollectionTheme() {
    const sel = st.collection && st.collection.selectedTheme;
    if (!sel || sel === 'default') return null;
    return CollectionCatalog.getThemeById(sel);
  }

  function deleteJournalEntry(entryId) {
    const list = Array.isArray(st.journalEntries) ? st.journalEntries.slice() : [];
    const idx = list.findIndex((item) => item && item.id === entryId);
    if (idx < 0) return false;
    list.splice(idx, 1);
    st.journalEntries = list;
    persistJournalEntries(st.journalEntries);
    if (st.journalIdx >= st.journalEntries.length) {
      st.journalIdx = Math.max(0, st.journalEntries.length - 1);
    }
    audio.cancel();
    showToast('已从观星手账移出');
    return true;
  }

  function exportCanvasToTempFilePath(targetCanvas, opts = {}) {
    if (!targetCanvas) {
      if (typeof opts.fail === 'function') opts.fail(new Error('missing_canvas'));
      return;
    }
    const payload = {
      x: opts.x || 0,
      y: opts.y || 0,
      width: opts.width || targetCanvas.width,
      height: opts.height || targetCanvas.height,
      destWidth: opts.destWidth || targetCanvas.width,
      destHeight: opts.destHeight || targetCanvas.height,
      fileType: opts.fileType || 'jpg',
      quality: opts.quality != null ? opts.quality : 0.92,
      success: opts.success,
      fail: opts.fail
    };
    if (typeof targetCanvas.toTempFilePath === 'function') {
      targetCanvas.toTempFilePath(payload);
      return;
    }
    if (typeof targetCanvas.toTempFilePathSync === 'function') {
      try {
        const tempFilePath = targetCanvas.toTempFilePathSync(payload);
        if (tempFilePath && typeof opts.success === 'function') {
          opts.success({ tempFilePath });
          return;
        }
      } catch (err) {
        if (typeof opts.fail === 'function') opts.fail(err);
        return;
      }
    }
    if (wxEnv && typeof wxEnv.canvasToTempFilePath === 'function') {
      wxEnv.canvasToTempFilePath(Object.assign({ canvas: targetCanvas }, payload));
      return;
    }
    if (typeof opts.fail === 'function') opts.fail(new Error('export_unsupported'));
  }

  function previewPosterFallback(tempFilePath) {
    if (wxEnv && typeof wxEnv.previewImage === 'function' && tempFilePath) {
      wxEnv.previewImage({
        urls: [tempFilePath],
        current: tempFilePath,
        success: () => {
          showToast('长按海报即可保存相册或转发好友', 3000);
        },
        fail: () => {
          showToast('海报已生成，请稍后重试');
        }
      });
      return true;
    }
    return false;
  }

  function saveTempImageToPhotosAlbum(tempFilePath, successMsg = '星图已保存至相册') {
    if (!tempFilePath) {
      showToast('星图导出失败');
      return;
    }
    if (!wxEnv || typeof wxEnv.saveImageToPhotosAlbum !== 'function') {
      if (!previewPosterFallback(tempFilePath)) showToast('星图已生成');
      return;
    }
    wxEnv.saveImageToPhotosAlbum({
      filePath: tempFilePath,
      success: () => {
        audio.stamp();
        showToast(successMsg);
      },
      fail: (err) => {
        const msg = String((err && err.errMsg) || '').toLowerCase();
        if (msg.includes('cancel')) {
          showToast('已取消保存');
          return;
        }
        // If privacy policy doesn't yet declare writePhotosAlbum, open native full-screen preview so user can long-press save/share immediately
        if (msg.includes('privacy')) {
          if (!previewPosterFallback(tempFilePath)) {
            showToast('请在后台隐私指引中补充相册写入权限');
          }
          return;
        }
        // Otherwise fallback to native previewImage (zero permission barrier) so saving never hits a dead end
        if (previewPosterFallback(tempFilePath)) {
          return;
        }
        showToast('请在设置中开启相册权限后重试');
      }
    });
  }

  async function applySelectedTheme(theme) {
    if (!theme || !theme.id) return false;
    if (!st.collection) st.collection = { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
    st.collection.selectedTheme = theme.id;
    try {
      const res = await transport.collectionAction({
        userId: st.userId,
        action: 'select_theme',
        themeId: theme.id
      });
      if (res && res.ok && res.data && res.data.collection) {
        st.collection = res.data.collection;
      }
    } catch (_) {}
    audio.stamp();
    if (Adapter) Adapter.vibrate('light', wxEnv);
    showToast(`已切换为《${theme.title}》星空主题`);
    return true;
  }

  async function resetSelectedTheme() {
    if (!st.collection) st.collection = { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
    st.collection.selectedTheme = 'default';
    try {
      const res = await transport.collectionAction({
        userId: st.userId,
        action: 'select_theme',
        themeId: 'default'
      });
      if (res && res.ok && res.data && res.data.collection) {
        st.collection = res.data.collection;
      }
    } catch (_) {}
    audio.select();
    if (Adapter) Adapter.vibrate('light', wxEnv);
    showToast('已恢复默认深海夜空主题');
    return true;
  }

  function normalizeLitStarList(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    for (const v of arr) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n < 24) seen.add(n);
    }
    return Array.from(seen).sort((a, b) => a - b);
  }

  function countOwnedTriangles(es, seatNum = 1) {
    if (!es) return 0;
    if (Array.isArray(es.triangles) && es.triangles.length > 0) {
      return es.triangles.filter((t) => t && Number(t.owner) === Number(seatNum)).length;
    }
    if (Number(seatNum) === 1 && Number.isFinite(Number(es.playerTrisCount))) {
      return Math.max(0, Math.floor(Number(es.playerTrisCount)));
    }
    return 0;
  }

  function calcSoloStardust(es) {
    const triCount = countOwnedTriangles(es, 1);
    return Math.max(1, CollectionCatalog.calcStardustFromTriangles(triCount, false));
  }

  async function grantMatchStardustOnce(matchKey, amount) {
    const add = Math.max(0, Math.floor(Number(amount) || 0));
    if (add <= 0) return null;
    const key = String(matchKey || `m_${Date.now()}`);
    if (!st.grantedStardustMatchKeys) st.grantedStardustMatchKeys = {};
    if (st.grantedStardustMatchKeys[key]) return st.collection;
    st.grantedStardustMatchKeys[key] = true;
    // Keep map bounded
    const keys = Object.keys(st.grantedStardustMatchKeys);
    if (keys.length > 40) {
      delete st.grantedStardustMatchKeys[keys[0]];
    }
    if (transport && typeof transport.grantStardust === 'function') {
      try {
        const res = await transport.grantStardust(add, { nickname: st.nickname });
        if (res && res.collection) {
          st.collection = res.collection;
          return res.collection;
        }
      } catch (_) {}
    }
    if (!st.collection) st.collection = { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
    st.collection.stardust = Math.max(0, Math.floor(Number(st.collection.stardust) || 0)) + add;
    return st.collection;
  }

  async function lightNextStarInTheme(theme) {
    if (!theme || !theme.id || st.lightingStarInFlight) return false;
    const col = st.collection || { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
    const lit = normalizeLitStarList(col.litByTheme && col.litByTheme[theme.id]);
    const litSet = new Set(lit);
    if (lit.length >= 24) return false;
    if ((col.stardust || 0) < 1) {
      showToast('星尘不足，完成对局即可获得星尘～');
      return false;
    }
    const nextStar = (theme.stars || []).find((sp) => !litSet.has(sp.idx));
    if (!nextStar) return false;
    st.lightingStarInFlight = true;
    try {
      const res = await transport.collectionAction({
        userId: st.userId,
        action: 'light_star',
        themeId: theme.id,
        starIdx: nextStar.idx
      }).catch(() => null);
      if (res && res.ok === false) {
        if (res.data && res.data.collection) st.collection = res.data.collection;
        if (res.error === 'insufficient_stardust') {
          showToast('星尘不足，完成对局即可获得星尘～');
        }
        return false;
      }
      if (res && res.ok && res.data && res.data.collection) {
        st.collection = res.data.collection;
      } else {
        col.stardust = Math.max(0, (col.stardust || 0) - 1);
        if (!col.litByTheme) col.litByTheme = {};
        const nextArr = normalizeLitStarList(lit.concat([nextStar.idx]));
        col.litByTheme[theme.id] = nextArr;
        st.collection = col;
      }
      const updatedLit = normalizeLitStarList(st.collection.litByTheme && st.collection.litByTheme[theme.id]);
      if (updatedLit.length >= 24) {
        st.colCelebrationAt = Date.now();
        audio.finish(true);
        if (Adapter) Adapter.vibrate('medium', wxEnv);
        showToast(`✨《${theme.title}》24 颗星全部点亮，可设为星空主题！`);
      } else {
        audio.claim(2, true);
        if (Adapter) Adapter.vibrate('light', wxEnv);
        showToast(`已点亮《${theme.title}》第 ${updatedLit.length} 颗星`);
      }
      return true;
    } finally {
      st.lightingStarInFlight = false;
    }
  }

  const NO_LINE_START_PUNCT = new Set('，。！？；：、）】》」』”’.,!?;:·'.split(''));

  function wrapTextLines(c, text, maxW, maxLines = 4) {
    const raw = String(text || '').trim();
    if (!raw) return [];
    const lines = [];
    let cur = '';
    for (const ch of raw) {
      if (ch === '\n') {
        lines.push(cur);
        cur = '';
        if (lines.length >= maxLines) break;
        continue;
      }
      const next = cur + ch;
      if (cur && c.measureText(next).width > maxW) {
        if (lines.length === maxLines - 1) {
          let trimmed = cur;
          while (trimmed.length > 1 && c.measureText(trimmed + '…').width > maxW) {
            trimmed = trimmed.slice(0, -1);
          }
          lines.push(trimmed + '…');
          return lines;
        }
        // Chinese Kinsoku (避头点): never push closing punctuation to the start of a new line
        if (NO_LINE_START_PUNCT.has(ch)) {
          if (c.measureText(cur + ch).width <= maxW + 18) {
            lines.push(cur + ch);
            cur = '';
          } else if (cur.length > 1) {
            const carry = cur.slice(-1);
            lines.push(cur.slice(0, -1));
            cur = carry + ch;
          } else {
            lines.push(cur);
            cur = ch;
          }
          continue;
        }
        lines.push(cur);
        cur = ch;
      } else {
        cur = next;
      }
    }
    if (cur && lines.length < maxLines) lines.push(cur);
    return lines;
  }

  function saveCosmosPosterToAlbum(entry) {
    if (!wxEnv || typeof wxEnv.createCanvas !== 'function') {
      showToast('请在微信中保存今日星讯海报');
      return;
    }
    try {
      const item = entry || st.dailyCosmos || DailyCosmos.getLocalDailyCosmos();
      const pw = 750;
      const ph = 1334;
      const poster = wxEnv.createCanvas();
      poster.width = pw;
      poster.height = ph;
      const pctx = poster.getContext('2d');
      if (!pctx) { showToast('海报生成失败，请重试'); return; }

      assets.drawCoverWallpaper(pctx, 'home', pw, ph, 1);

      // Refined midnight observatory vignette keeping lighthouse glow softly visible
      const veil = pctx.createLinearGradient(0, 0, 0, ph);
      veil.addColorStop(0, 'rgba(5, 11, 22, 0.56)');
      veil.addColorStop(0.48, 'rgba(7, 15, 29, 0.62)');
      veil.addColorStop(0.76, 'rgba(6, 13, 25, 0.34)');
      veil.addColorStop(1, 'rgba(5, 10, 20, 0.78)');
      pctx.fillStyle = veil;
      pctx.fillRect(0, 0, pw, ph);

      // Museum double architectural hairline + 4 celestial corner filigree brackets
      const m = 38;
      pctx.save();
      wxUi.roundRectPath(pctx, m, m, pw - m * 2, ph - m * 2, 26);
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.36)';
      pctx.lineWidth = 1.6;
      pctx.stroke();

      wxUi.roundRectPath(pctx, m + 12, m + 12, pw - (m + 12) * 2, ph - (m + 12) * 2, 18);
      pctx.strokeStyle = 'rgba(232, 213, 168, 0.14)';
      pctx.lineWidth = 1;
      pctx.stroke();

      const cm = m + 22;
      const carm = 20;
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.62)';
      pctx.lineWidth = 1.8;
      pctx.lineCap = 'round';
      for (const [bx, by, dx, dy] of [
        [cm, cm, 1, 1],
        [pw - cm, cm, -1, 1],
        [cm, ph - cm, 1, -1],
        [pw - cm, ph - cm, -1, -1]
      ]) {
        pctx.beginPath();
        pctx.moveTo(bx + dx * carm, by);
        pctx.lineTo(bx, by);
        pctx.lineTo(bx, by + dy * carm);
        pctx.stroke();
      }

      // Top Observatory Masthead
      pctx.textAlign = 'center';
      pctx.textBaseline = 'middle';
      pctx.fillStyle = 'rgba(232, 198, 128, 0.56)';
      pctx.font = wxFont.font(16, 400);
      pctx.fillText('✦   THE THIRD STAR  ·  OBSERVATORY ALMANAC   ✦', pw / 2, 118);

      // Editorial Date Badge + Category
      const dateStr = String(item.dateLabel || 'TONIGHT');
      const catStr = String(item.category || '今夜星讯');
      pctx.fillStyle = '#E8C680';
      pctx.font = wxFont.font(26, 400, 'serif');
      pctx.fillText(`${dateStr}   |   ${catStr}`, pw / 2, 176);

      // Subtle hairline rule under masthead
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.22)';
      pctx.lineWidth = 1;
      pctx.beginPath();
      pctx.moveTo(pw / 2 - 170, 214);
      pctx.lineTo(pw / 2 + 170, 214);
      pctx.stroke();

      // Centerpiece Serif Headline (with Chinese Kinsoku wrapping)
      pctx.fillStyle = '#F8EFE0';
      pctx.font = wxFont.font(40, 400, 'serif');
      const headLines = wrapTextLines(pctx, item.headline, pw - 176, 3);
      let hy = headLines.length <= 2 ? 338 : 312;
      for (const ln of headLines) {
        pctx.fillText(ln, pw / 2, hy);
        hy += 66;
      }

      // Celestial 4-point star ornament divider
      const divY = hy + 28;
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.42)';
      pctx.lineWidth = 1.2;
      pctx.beginPath();
      pctx.moveTo(pw / 2 - 132, divY);
      pctx.lineTo(pw / 2 - 22, divY);
      pctx.moveTo(pw / 2 + 22, divY);
      pctx.lineTo(pw / 2 + 132, divY);
      pctx.stroke();
      pctx.fillStyle = '#E8B86D';
      pctx.beginPath();
      pctx.moveTo(pw / 2, divY - 8);
      pctx.lineTo(pw / 2 + 3, divY - 3);
      pctx.lineTo(pw / 2 + 8, divY);
      pctx.lineTo(pw / 2 + 3, divY + 3);
      pctx.lineTo(pw / 2, divY + 8);
      pctx.lineTo(pw / 2 - 3, divY + 3);
      pctx.lineTo(pw / 2 - 8, divY);
      pctx.lineTo(pw / 2 - 3, divY - 3);
      pctx.closePath();
      pctx.fill();

      // Astronomical Dispatch Detail
      if (item.detail) {
        pctx.fillStyle = 'rgba(226, 234, 245, 0.84)';
        pctx.font = wxFont.font(25, 300);
        const detLines = wrapTextLines(pctx, item.detail, pw - 188, 5);
        let dy = divY + 66;
        for (const ln of detLines) {
          pctx.fillText(ln, pw / 2, dy);
          dy += 46;
        }
      }

      // Authoritative Source Attribution
      pctx.fillStyle = 'rgba(232, 198, 128, 0.88)';
      pctx.font = wxFont.font(21, 400);
      pctx.fillText(`观测来源  ·  ${item.source}`, pw / 2, 892);

      // Luxury Frosted Acquisition Dock with Official Circular Sun-Code Medallion
      const dockX = 76;
      const dockY = 1018;
      const dockW = pw - 152;
      const dockH = 212;

      pctx.save();
      wxUi.roundRectPath(pctx, dockX, dockY, dockW, dockH, 24);
      const dockGrad = pctx.createLinearGradient(dockX, dockY, dockX, dockY + dockH);
      dockGrad.addColorStop(0, 'rgba(10, 20, 38, 0.84)');
      dockGrad.addColorStop(1, 'rgba(6, 13, 25, 0.92)');
      pctx.fillStyle = dockGrad;
      pctx.fill();
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.34)';
      pctx.lineWidth = 1.4;
      pctx.stroke();

      // Left Brand Editorial Lockup
      const textX = dockX + 42;
      pctx.textAlign = 'left';
      pctx.textBaseline = 'middle';
      pctx.fillStyle = '#F6ECD7';
      pctx.font = wxFont.font(34, 400, 'serif');
      pctx.fillText('第三颗星绘', textX, dockY + 66);

      pctx.fillStyle = 'rgba(224, 232, 244, 0.78)';
      pctx.font = wxFont.font(21, 300);
      pctx.fillText('拾光连星 · 静绘今夜星图', textX, dockY + 114);

      pctx.fillStyle = 'rgba(232, 198, 128, 0.86)';
      pctx.font = wxFont.font(18, 400);
      pctx.fillText('长按识别太阳码  共赴今晚星空', textX, dockY + 158);

      // Right Official WeChat Sun-Code Circular Medallion
      const qrImg = assets.get('minigameQrCode');
      const qrCx = dockX + dockW - 104;
      const qrCy = dockY + dockH / 2;
      const qrOuterR = 72;
      pctx.beginPath();
      pctx.arc(qrCx, qrCy, qrOuterR, 0, Math.PI * 2);
      pctx.fillStyle = '#FFFFFF';
      pctx.fill();
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.72)';
      pctx.lineWidth = 2.2;
      pctx.stroke();

      if (qrImg) {
        const qrDrawSize = 128;
        pctx.save();
        pctx.beginPath();
        pctx.arc(qrCx, qrCy, qrOuterR - 3, 0, Math.PI * 2);
        pctx.clip();
        pctx.drawImage(qrImg, qrCx - qrDrawSize / 2, qrCy - qrDrawSize / 2, qrDrawSize, qrDrawSize);
        pctx.restore();
      }
      pctx.restore();
      pctx.restore();

      exportCanvasToTempFilePath(poster, {
        x: 0, y: 0, width: pw, height: ph, destWidth: pw, destHeight: ph,
        fileType: 'jpg', quality: 0.92,
        success(res) {
          saveTempImageToPhotosAlbum(res && res.tempFilePath, '今日星讯海报已保存到相册');
        },
        fail() { showToast('海报导出失败，请重试'); }
      });
    } catch (_) {
      showToast('海报生成失败，请重试');
    }
  }

  function saveCollectionPosterToAlbum(opts = {}) {
    if (!wxEnv || typeof wxEnv.createCanvas !== 'function') {
      showToast('请在微信中保存高清星图');
      return;
    }
    try {
      const pw = 750;
      const ph = 1334;
      const poster = wxEnv.createCanvas();
      poster.width = pw;
      poster.height = ph;
      const pctx = poster.getContext('2d');
      if (!pctx) { showToast('星图生成失败，请重试'); return; }

      assets.drawCoverWallpaper(pctx, 'solo', pw, ph, 1);
      const cardX = 56, cardY = 128, cardW = pw - 112, cardH = ph - 256;
      pctx.save();
      wxUi.roundRectPath(pctx, cardX, cardY + 10, cardW, cardH, 28);
      pctx.fillStyle = 'rgba(4, 10, 20, 0.42)';
      pctx.fill();
      wxUi.roundRectPath(pctx, cardX, cardY, cardW, cardH, 28);
      pctx.fillStyle = 'rgba(11, 22, 38, 0.88)';
      pctx.fill();
      pctx.strokeStyle = 'rgba(232, 184, 109, 0.34)';
      pctx.lineWidth = 1.6;
      pctx.stroke();
      pctx.restore();

      const artBox = { x: cardX + 40, y: cardY + 48, w: cardW - 80, h: 740 };
      let titleText = '观星手账';
      let subText = '拾光连星，静绘夜空';

      if (opts.kind === 'journal' && opts.entry) {
        const entry = opts.entry;
        titleText = entry.title || '观星明信片';
        subText = entry.plaque || '第三颗星 · 观星手账';
        const art = entry.artSnapshot || { stars: [], edges: [], triangles: [] };
        pctx.save();
        wxUi.roundRectPath(pctx, artBox.x, artBox.y, artBox.w, artBox.h, 16);
        pctx.fillStyle = '#0D192B';
        pctx.fill();
        pctx.restore();
        if (art.stars && art.stars.length > 0) {
          const vpP = Engine.computeViewportTransform(artBox.w, artBox.h);
          const washImg = assets.get('watercolorWash');
          pctx.save();
          pctx.translate(artBox.x + vpP.offsetX, artBox.y + vpP.offsetY);
          pctx.scale(vpP.scale, vpP.scale);
          for (const t of art.triangles || []) {
            const A = art.stars[t.a], B = art.stars[t.b], C = art.stars[t.c];
            if (!A || !B || !C) continue;
            const col = Renderer.getSeatColorForMode(t.owner || 1, entry.mode === 'couple' ? 'couple' : 'solo').rgb;
            Renderer.drawWatercolorTriangle(pctx, A, B, C, col, 1, true, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
          }
          for (const e of art.edges || []) {
            const A = art.stars[e.a], B = art.stars[e.b];
            if (!A || !B) continue;
            const col = Renderer.getSeatColorForMode(e.owner || 1, entry.mode === 'couple' ? 'couple' : 'solo').rgb;
            Renderer.drawPencilLine(pctx, A, B, `rgba(${col}, 0.90)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 2.8);
          }
          for (const s of art.stars) {
            pctx.fillStyle = '#FFF5DF';
            pctx.beginPath(); pctx.arc(s.x, s.y, 4.6, 0, Math.PI * 2); pctx.fill();
          }
          pctx.restore();
        }
      } else if (opts.theme) {
        const theme = opts.theme;
        const litSet = opts.litSet || new Set();
        titleText = theme.latinName ? `${theme.title} · ${theme.latinName}` : `《${theme.title}》`;
        subText = `已点亮 ${litSet.size} / 24 颗星 · ${theme.subtitle || ''}`;
        drawThemeBackdrop(pctx, artBox, theme, true, { radius: 16, imgAlpha: 0.92, washAlpha: 0.22, border: false });
        for (const [ia, ib] of theme.lines || []) {
          const A = theme.stars[ia], B = theme.stars[ib];
          if (!A || !B) continue;
          const bothLit = litSet.has(ia) && litSet.has(ib);
          pctx.save();
          pctx.strokeStyle = bothLit ? (theme.accentHex || '#E8B86D') : 'rgba(200, 214, 232, 0.22)';
          pctx.lineWidth = bothLit ? 3 : 1.6;
          if (!bothLit) pctx.setLineDash([6, 6]);
          pctx.beginPath();
          pctx.moveTo(artBox.x + A.x * artBox.w, artBox.y + A.y * artBox.h);
          pctx.lineTo(artBox.x + B.x * artBox.w, artBox.y + B.y * artBox.h);
          pctx.stroke();
          pctx.restore();
        }
        for (const starPt of theme.stars || []) {
          const sx = artBox.x + starPt.x * artBox.w;
          const sy = artBox.y + starPt.y * artBox.h;
          pctx.save();
          if (litSet.has(starPt.idx)) {
            if (typeof Renderer.drawCelestialStar === 'function') {
              Renderer.drawCelestialStar(pctx, sx, sy, 9.0, { glowRgb: '232, 184, 109', coreHex: '#FFF6E0', phase: starPt.idx * 0.5, t: 0 });
            } else {
              pctx.fillStyle = theme.accentHex || '#E8B86D';
              pctx.beginPath(); pctx.arc(sx, sy, 8.5, 0, Math.PI * 2); pctx.fill();
            }
          } else {
            pctx.strokeStyle = 'rgba(200, 214, 232, 0.40)';
            pctx.lineWidth = 2;
            pctx.beginPath(); pctx.arc(sx, sy, 7.2, 0, Math.PI * 2); pctx.stroke();
          }
          pctx.restore();
        }
      }

      pctx.save();
      const qrImgCol = assets.get('minigameQrCode');
      if (qrImgCol) {
        const lx = cardX + 44;
        pctx.textAlign = 'left';
        pctx.textBaseline = 'middle';
        pctx.fillStyle = '#F2E7CF';
        pctx.font = '400 32px "Songti SC", "STSong", "PingFang SC", serif';
        pctx.fillText(titleText, lx, cardY + cardH - 166);
        pctx.fillStyle = 'rgba(218, 226, 238, 0.72)';
        pctx.font = '300 20px "PingFang SC", sans-serif';
        pctx.fillText(String(subText || '').slice(0, 24), lx, cardY + cardH - 116);
        pctx.fillStyle = 'rgba(232, 184, 109, 0.82)';
        pctx.font = '300 17px "PingFang SC", sans-serif';
        pctx.fillText('长按识别太阳码 · 微信搜《第三颗星绘》', lx, cardY + cardH - 64);

        const qx = cardX + cardW - 92;
        const qy = cardY + cardH - 116;
        pctx.beginPath();
        pctx.arc(qx, qy, 58, 0, Math.PI * 2);
        pctx.fillStyle = '#FFFFFF';
        pctx.fill();
        pctx.strokeStyle = 'rgba(232, 184, 109, 0.68)';
        pctx.lineWidth = 2;
        pctx.stroke();
        pctx.save();
        pctx.beginPath();
        pctx.arc(qx, qy, 55, 0, Math.PI * 2);
        pctx.clip();
        pctx.drawImage(qrImgCol, qx - 52, qy - 52, 104, 104);
        pctx.restore();
      } else {
        pctx.textAlign = 'center';
        pctx.textBaseline = 'middle';
        pctx.fillStyle = '#F2E7CF';
        pctx.font = '400 34px "Songti SC", "STSong", "PingFang SC", serif';
        pctx.fillText(titleText, pw / 2, cardY + cardH - 170);
        pctx.fillStyle = 'rgba(218, 226, 238, 0.72)';
        pctx.font = '300 22px "PingFang SC", sans-serif';
        pctx.fillText(subText, pw / 2, cardY + cardH - 112);
        pctx.fillStyle = 'rgba(232, 184, 109, 0.76)';
        pctx.font = '300 18px "PingFang SC", sans-serif';
        pctx.fillText('第三颗星绘 · 拾光连星，静绘夜空', pw / 2, cardY + cardH - 54);
      }
      pctx.restore();

      exportCanvasToTempFilePath(poster, {
        x: 0, y: 0, width: pw, height: ph, destWidth: pw, destHeight: ph, fileType: 'jpg', quality: 0.92,
        success: (res) => {
          saveTempImageToPhotosAlbum(res && res.tempFilePath, '星图已保存至相册');
        },
        fail: () => { showToast('星图导出失败，请重试'); }
      });
    } catch (_) {
      showToast('星图保存失败，请重试');
    }
  }

  const eventTracker = Adapter ? Adapter.createEventTracker({
    wxEnv,
    storage,
    apiBaseUrl: '',
    userId: () => st.userId
  }) : null;

  function trackEvent(name, params) {
    if (eventTracker && eventTracker.track(name, params)) {
      eventTracker.flush();
    }
  }

  const adManager = AdManagerModule ? new AdManagerModule.AdManager({
    wxEnv,
    storage,
    adUnitIdMap: (config && config.AD_UNIT_IDS) || {},
    onEventTrack: (name, params) => trackEvent(name, params)
  }) : null;
  if (adManager) adManager.init();

  const wxShare = createWxShare({
    wxEnv,
    renderer: Renderer,
    getShareState: () => {
      const es = st.engineState;
      return {
        seed: (es && es.seed) || 20261206,
        score: (es && (es.commercialScore || (es.scores && es.scores[1]))) || st.totalScore || 0,
        name: st.nickname || '星旅人',
        stageIdx: st.mode === 'daily' ? 3 : st.selectedStageIdx,
        isNight: isNightVisual(),
        stars: es ? es.stars : [],
        edges: es ? es.edges : [],
        triangles: es ? es.triangles : []
      };
    }
  });

  let cachedMenuBottom = safeTop + 34;
  if (wxEnv && typeof wxEnv.getMenuButtonBoundingClientRect === 'function') {
    try {
      const mr = wxEnv.getMenuButtonBoundingClientRect();
      if (mr && typeof mr.bottom === 'number' && mr.bottom > 0) cachedMenuBottom = mr.bottom;
    } catch (_) {}
  }

  let cachedGameLayout = null;
  let cachedBoardVp = null;

  function computeGameLayout() {
    if (cachedGameLayout) return cachedGameLayout;
    const menuBottom = cachedMenuBottom;
    const yTop = Math.max(menuBottom + 4, safeTop + 44);
    const stripY = yTop + 30;
    const toastY = stripY + 52;
    const boardTop = stripY + 56;
    const orbR = 32;
    const extraBottomLift = 30; // strictly >= 28px above safeArea.bottom
    const bottomSafeLimit = viewH - safeBottom;
    const orbCy = bottomSafeLimit - extraBottomLift - orbR;
    const orbLabelY = orbCy + 14;
    const coachY = orbCy - orbR - 14;
    const boardBottom = coachY - 12;
    const boardH = Math.max(240, boardBottom - boardTop);
    const rect = { x: 10, y: boardTop, w: viewW - 20, h: boardH };
    cachedBoardVp = Engine.computeViewportTransform(rect.w, rect.h);
    cachedGameLayout = {
      menuBottom,
      yTop,
      stripY,
      toastY,
      safeBottom,
      bottomSafeLimit,
      coachY,
      orbR,
      orbCy,
      orbLabelY,
      boardRect: rect,
      vp: cachedBoardVp
    };
    return cachedGameLayout;
  }

  const MODE_STAR_COLORS = {
    couple: [{ r: 232, g: 146, b: 154 }, { r: 174, g: 152, b: 208 }, { r: 236, g: 176, b: 152 }, { r: 162, g: 178, b: 214 }],
    versus: [{ r: 240, g: 118, b: 108 }, { r: 90, g: 214, b: 210 }, { r: 238, g: 198, b: 116 }, { r: 178, g: 154, b: 232 }],
    solo: [{ r: 238, g: 206, b: 142 }, { r: 168, g: 198, b: 224 }, { r: 224, g: 196, b: 158 }, { r: 158, g: 188, b: 214 }]
  };

  const hits = new wxUi.HitRegistry();
  let boardRect = computeGameLayout().boardRect;
  let colCanvasBox = { x: 0, y: 0, w: 280, h: 200 };
  const timers = new Set();

  function addTimer(fn, ms) {
    const id = setTimeout(() => {
      timers.delete(id);
      if (!st.destroyed) fn();
    }, ms);
    timers.add(id);
    return id;
  }

  function clearAllTimers() {
    for (const id of timers) clearTimeout(id);
    timers.clear();
  }

  function showToast(msg, durationMs = 2400) {
    const clean = String(msg || '').trim();
    if (!clean) return;
    // Single-channel anti-stacking toast: newest message replaces any active toast immediately
    const now = Date.now();
    st.toast = { text: clean, until: now + durationMs, shownAt: now };
  }

  function setStarMood(starId, mood, durationMs, delayMs = 0) {
    const now = Date.now();
    if (!st.starMoods[starId]) st.starMoods[starId] = [];
    const item = { mood, startAt: now + delayMs, until: now + delayMs + durationMs };
    if (!delayMs) st.starMoods[starId] = [item];
    else st.starMoods[starId].push(item);
  }

  function getStarMood(starId, now) {
    const list = st.starMoods[starId];
    if (!list || !list.length) return null;
    let active = null;
    const keep = [];
    for (const it of list) {
      if (now < it.until) {
        keep.push(it);
        if (now >= it.startAt) active = it;
      }
    }
    if (keep.length) st.starMoods[starId] = keep;
    else delete st.starMoods[starId];
    return active;
  }

  function spawnSparkles(x, y, count = 6, bornOverride = null) {
    const now = bornOverride != null ? bornOverride : Date.now();
    for (let i = 0; i < count; i++) {
      const ang = (Math.PI * 2 * i) / count + 0.3 * i;
      const spd = 12 + (i % 3) * 6;
      st.sparkles.push({
        x,
        y,
        vx: Math.cos(ang) * spd,
        vy: Math.sin(ang) * spd - 6,
        r: 1.8,
        born: now,
        life: 580
      });
    }
  }

  function syncCloudScore(score) {
    const cleanScore = Math.max(0, Math.floor(Number(score) || 0));
    if (!wxEnv || typeof wxEnv.setUserCloudStorage !== 'function' || !(cleanScore > 0)) return;
    try {
      const kvPayload = JSON.stringify({
        wxgame: {
          score: cleanScore,
          update_time: Math.floor(Date.now() / 1000)
        }
      });
      wxEnv.setUserCloudStorage({
        KVDataList: [
          { key: 'score', value: kvPayload },
          { key: 'thirdstar_score', value: kvPayload }
        ]
      });
    } catch (_) {}
  }

  function isCoupleMatch(es = st.engineState) {
    if (st.mode === 'couple') return true;
    if (es && es.config && es.config.isCouple) return true;
    if (st.mode === 'room' && st.roomData && st.roomData.roomMode === 'couple') return true;
    if (st.mode === 'room' && st.roomKind === 'couple') return true;
    return false;
  }

  function getActiveVisualMode() {
    if (st.modal === 'room') {
      if (st.roomData && (st.roomData.roomMode === 'couple' || st.roomData.roomMode === 'versus')) {
        return st.roomData.roomMode;
      }
      return st.roomKind === 'couple' ? 'couple' : 'versus';
    }
    if (st.modal === 'leaderboard' || st.modal === 'collection') {
      return 'solo';
    }
    if (st.screen === 'game') {
      if (isCoupleMatch()) return 'couple';
      if (st.mode === 'room') return 'versus';
      return 'solo';
    }
    return 'solo';
  }

  function isNightVisual() {
    return getActiveVisualMode() !== 'couple';
  }

  function parseWashRgb(rgbStr) {
    const parts = String(rgbStr || '').split(',').map((v) => Number(v.trim()));
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return { r: parts[0], g: parts[1], b: parts[2] };
    }
    return { r: 217, g: 167, b: 90 };
  }

  function getSeatColorForCurrentMode(seat) {
    const vm = getActiveVisualMode();
    if (vm === 'solo' && seat === 1) {
      const activeTheme = getActiveCollectionTheme();
      if (activeTheme && activeTheme.accentHex && activeTheme.washRgb) {
        const base = (Renderer && typeof Renderer.getSeatColorForMode === 'function')
          ? Renderer.getSeatColorForMode(seat, vm)
          : Renderer.getSeatColor(seat, false);
        return Object.assign({}, base, {
          hex: activeTheme.accentHex,
          rgb: activeTheme.washRgb
        });
      }
    }
    if (Renderer && typeof Renderer.getSeatColorForMode === 'function') {
      return Renderer.getSeatColorForMode(seat, vm);
    }
    return Renderer.getSeatColor(seat, vm === 'versus');
  }

  function getActiveHumanSeat(es = st.engineState) {
    if (st.mode === 'couple') return (es && es.turn) || 1;
    if (st.mode === 'room') return st.mySeat || 1;
    return 1;
  }

  function formatCoupleDatePlaque(dateObj) {
    const d = dateObj || new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y} · ${m} · ${day}  共绘于暮粉星夜`;
  }

  function drawAssetIcon(key, cx, cy, size, opts = {}) {
    const isNight = opts.isNight !== undefined ? opts.isNight : isNightVisual();
    if (key === 'iconBack' || isNight) {
      wxUi.drawFallbackIcon(ctx, key, cx, cy, size, Object.assign({ isNight }, opts));
      return;
    }
    assets.drawIcon(ctx, key, cx, cy, size, (c, x, y, s) => {
      wxUi.drawFallbackIcon(c, key, x, y, s, Object.assign({ isNight }, opts));
    });
  }

  function spawnLoveMotes(x, y, count = 4) {
    const now = Date.now();
    const n = Math.max(3, Math.min(5, count));
    for (let i = 0; i < n; i++) {
      st.loveMotes.push({
        x: x + (Math.random() - 0.5) * 26,
        y: y + (Math.random() - 0.5) * 14,
        vx: (Math.random() - 0.5) * 14,
        vy: -(18 + Math.random() * 20),
        r: 2.0 + Math.random() * 1.4,
        born: now,
        life: 860 + Math.random() * 340,
        blush: i % 2 === 0
      });
    }
  }

  function spawnShockwave(x, y, rgb, isBig = false, bornOverride = null) {
    st.shockwaves.push({
      x,
      y,
      color: rgb || '217, 134, 98',
      born: bornOverride != null ? bornOverride : Date.now(),
      dur: isBig ? 540 : 420,
      maxR: isBig ? 74 : 52,
      isBig
    });
  }

  function triggerBoardShake(amp = 2.4, dur = BOARD_SHAKE_MS) {
    st.boardShake = {
      born: Date.now(),
      dur: Math.min(BOARD_SHAKE_MS, dur),
      amp: Math.min(BOARD_SHAKE_MAX_PX, amp)
    };
  }

  function starShakeOffset(starId, now) {
    const sh = st.shakeStar;
    if (!sh || sh.id !== starId) return 0;
    const dt = now - sh.born;
    if (dt < 0 || dt >= (sh.dur || STAR_SHAKE_MS)) {
      st.shakeStar = null;
      return 0;
    }
    const p = dt / (sh.dur || STAR_SHAKE_MS);
    return Math.sin(p * Math.PI * 5) * 4.5 * (1 - p);
  }

  function drawInsightGlow(ctx2, star, now, activeRgb, isNight) {
    if (!star) return;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0075);
    const r = 22 + pulse * 4;
    ctx2.save();
    const grad = ctx2.createRadialGradient(star.x, star.y, 8, star.x, star.y, r + 6);
    const goldRgb = isNight ? '248, 218, 128' : '232, 182, 84';
    grad.addColorStop(0, `rgba(${goldRgb}, ${(0.24 + pulse * 0.18).toFixed(3)})`);
    grad.addColorStop(0.65, `rgba(${activeRgb || goldRgb}, ${(0.14 + pulse * 0.12).toFixed(3)})`);
    grad.addColorStop(1, `rgba(${goldRgb}, 0)`);
    ctx2.fillStyle = grad;
    ctx2.beginPath();
    ctx2.arc(star.x, star.y, r + 6, 0, Math.PI * 2);
    ctx2.fill();
    ctx2.strokeStyle = `rgba(${goldRgb}, ${(0.55 + pulse * 0.3).toFixed(3)})`;
    ctx2.lineWidth = 1.6;
    ctx2.beginPath();
    ctx2.arc(star.x, star.y, 19.5 + pulse * 1.8, 0, Math.PI * 2);
    ctx2.stroke();
    ctx2.restore();
  }

  function triggerVsIntro(es, mode) {
    if (!es || mode === 'tutorial' || mode === 'couple' || isCoupleMatch(es)) {
      st.vsIntro = null;
      return;
    }
    if ((es.edges || []).length > 0) {
      st.vsIntro = null;
      return;
    }
    const isVersus = mode === 'room';
    const seatList = (mode === 'room' && st.roomData && Array.isArray(st.roomData.seats))
      ? st.roomData.seats
      : (Array.isArray(es.seats) ? es.seats : []);
    const getSeatName = (seatNum, fb) => {
      const f = seatList.find((s) => s && s.seat === seatNum && s.name);
      return f ? cleanDisplayNickname(f.name, fb) : fb;
    };
    const rivalNames = ['小猫头鹰', '小狐狸', '小刺猬', '小鹿', '小鲸鱼'];
    const defaultOpp = isVersus ? '好友' : rivalNames[((st.stageNum || 1) - 1) % rivalNames.length];
    const getSeatLevelTag = (seatNum) => {
      const f = seatList.find((s) => s && s.seat === seatNum);
      return f && f.level ? ` Lv.${f.level}` : '';
    };
    const isRandom = Boolean(isVersus && st.roomData && st.roomData.isRandomMatch);
    const p1Name = isVersus ? `${getSeatName(1, '你')}${isRandom ? getSeatLevelTag(1) : ''}` : cleanDisplayNickname(st.nickname, '你');
    const p2Name = isVersus ? `${getSeatName(2, defaultOpp)}${isRandom ? getSeatLevelTag(2) : ''}` : defaultOpp;
    const now = Date.now();
    st.vsIntro = {
      born: now,
      until: now + VS_INTRO_MS,
      p1Name,
      p2Name,
      p1Color: getSeatColorForCurrentMode(1).hex,
      p2Color: getSeatColorForCurrentMode(2).hex,
      title: isRandom ? '随机匹配 · 同阶对决' : (isVersus ? '星河对决' : `第 ${st.stageNum || 1} 局 · 观星启程`),
      isVersus
    };
    if (typeof audio.vsCountdown === 'function') {
      audio.vsCountdown(0);
    }
  }

  function updateDynamicMusic(es) {
    if (!audio || typeof audio.setMusicIntensity !== 'function') return;
    if (!es || st.screen !== 'game' || es.phase === 'ended') {
      audio.setMusicIntensity({ intense: false, tense: false });
      return;
    }
    const litTris = (es.triangles || []).length;
    const targetTris = Math.max(litTris, es.totalTargetTris || 1);
    const remain = Math.max(0, targetTris - litTris);
    const ratio = targetTris > 0 ? litTris / targetTris : 0;
    const s1 = (es.scores && es.scores[1]) || 0;
    const s2 = (es.scores && es.scores[2]) || 0;
    const closeMatch = Math.abs(s1 - s2) <= 2;
    const isVersus = st.mode === 'room' && !isCoupleMatch(es);
    const tense = !isCoupleMatch(es) && ((remain <= 3 && targetTris >= 4) || (ratio >= 0.65 && closeMatch) || (isVersus && ratio >= 0.55));
    audio.setMusicIntensity({ intense: tense, tense });
  }

  function syncFromEngineState(es, events = [], isFresh = false) {
    if (!es) return;
    const prevTurn = st.engineState ? st.engineState.turn : null;
    const prevPhase = st.engineState ? st.engineState.phase : null;
    const prevRolledValue = st.engineState ? (Number(st.engineState.rolledValue) || 0) : 0;
    const turnChanged = prevTurn !== null && prevTurn !== es.turn;
    const phaseChanged = prevPhase !== null && prevPhase !== es.phase;
    const turnOrPhaseChanged = isFresh || turnChanged || phaseChanged;

    // Immediately clear stale local steps/dice whenever entering 'roll' phase
    if (es.phase === 'roll') {
      es.stepsLeft = 0;
      es.rolledValue = 0;
    }

    st.engineState = es;
    const now = Date.now();
    const prevCount = Object.keys(st.edgeBorn).length;
    const coupleActive = isCoupleMatch(es);
    const versusActive = st.mode === 'room' && !coupleActive;
    const mySeat = getActiveHumanSeat(es);

    const rollEvents = Array.isArray(events)
      ? events.filter((ev) => ev && (ev.type === 'rolled' || ev.type === 'rerolled') && ev.rolledValue > 0)
      : [];
    const myRollEv = rollEvents.find((ev) => (ev.seat || es.turn) === mySeat) || null;
    const oppRollEv = rollEvents.find((ev) => (ev.seat || es.turn) !== mySeat) || null;
    const hasRollEvent = rollEvents.length > 0;
    const hasOppRollEvent = Boolean(oppRollEv);

    if (turnOrPhaseChanged) {
      st.selectedStar = null;
      st.pointer.dragging = false;
      st.hintEdge = null;
      st.bubbles = [];
      if (es.phase === 'roll') {
        st.rollingInFlight = false;
        const keepActiveDie = Boolean(
          hasRollEvent ||
          st.queuedDieAnim ||
          (st.dieAnim && (st.dieAnim.pending || st.dieAnim.skipped || now < getDieSettleStart(st.dieAnim)))
        );
        if (!keepActiveDie) st.dieAnim = null;
      }
    }

    if (isFresh || turnChanged) {
      if (typeof audio.resetTurnCombo === 'function') audio.resetTurnCombo();
      if (turnChanged && typeof aiChatter.onTurnAdvance === 'function') aiChatter.onTurnAdvance();
    }

    if (isFresh) {
      st.edgeBorn = {};
      st.edgeDur = {};
      st.aiReplay = null;
      st.aiReplayUntil = 0;
      st.queuedDieAnim = null;
      st.lastMyEdgeDoneAt = 0;
      st.lastOppEdgeScheduledAt = 0;
      st.triAnim = {};
      st.starMoods = {};
      st.sparkles = [];
      st.ripples = [];
      st.resonanceHalos = [];
      st.coupleResonanceCount = 0;
      st.popups = [];
      st.bubbles = [];
      st.shakeStar = null;
      st.dieAnim = null;
      st.selectedStar = null;
      st.hintEdge = null;
      st.matchHighlights = { maxComboInMove: 0, maxAssimilateInMove: 0 };
      st.endPauseAt = 0;
      st.endPauseMs = coupleActive ? 600 : (versusActive ? FINALE_SLOWMO_MS : 450);
      st.loveMotes = [];
      st.shockwaves = [];
      st.boardShake = null;
      st.stealVignette = null;
      st.finaleFocus = null;
      st.firstBloomPlayed = false;
      if (typeof aiChatter.reset === 'function') aiChatter.reset();
      if (typeof meteorScheduler.reset === 'function') meteorScheduler.reset(now);
      if (!versusActive && !coupleActive && st.mode !== 'tutorial' && (es.edges || []).length === 0) {
        aiChatter.trigger('open', now, es.seed || 0);
      }
      triggerVsIntro(es, st.mode);
    }

    function resolveRollerDisplayName(rollSeat) {
      const soloRivals = ['小猫头鹰', '小狐狸', '小刺猬', '小鹿', '小鲸鱼'];
      if (st.mode === 'couple') {
        return (st.coupleNames && st.coupleNames[rollSeat - 1]) || (rollSeat === 1 ? '我' : 'TA');
      }
      if (rollSeat === mySeat) return '你';
      if (st.mode === 'room') {
        const rSeats = (st.roomData && Array.isArray(st.roomData.seats) && st.roomData.seats) || (Array.isArray(es.seats) && es.seats) || [];
        const found = rSeats.find((s) => s && s.seat === rollSeat && s.name);
        if (found) return cleanDisplayNickname(found.name, '好友');
        return '好友';
      }
      return soloRivals[((st.stageNum || 1) - 1) % soloRivals.length];
    }

    // 1. Process roll events FIRST so edge draw timing strictly follows die landing!
    let oppRollStartAt = now;
    let oppDieLandAt = 0;
    if (!isFresh && myRollEv) {
      const rSeat = myRollEv.seat || mySeat;
      const rollerName = resolveRollerDisplayName(rSeat);
      const usedShake = Boolean(st.lastRollViaShake);
      st.lastRollViaShake = false;
      if (st.dieAnim && st.dieAnim.pending && st.dieAnim.seat === rSeat) {
        st.dieAnim.value = myRollEv.rolledValue;
        st.dieAnim.skipped = Boolean(myRollEv.skipped);
        st.dieAnim.pending = false;
        st.dieAnim.rollerName = rollerName;
        st.dieAnim.settledAt = Math.max(now, st.dieAnim.startedAt + (st.dieAnim.rollMs || DICE_TIMING.rollMs));
        st.rollingInFlight = false;
      } else {
        st.dieAnim = {
          seat: rSeat,
          isMe: true,
          rollerName,
          viaShake: usedShake,
          skipped: Boolean(myRollEv.skipped),
          value: myRollEv.rolledValue,
          pending: false,
          startedAt: now,
          rollMs: DICE_TIMING.rollMs,
          settleMs: DICE_TIMING.settleMs,
          holdMs: DICE_TIMING.holdMs,
          settledAt: now + DICE_TIMING.rollMs,
          seed: ((now & 0xff) + myRollEv.rolledValue * 17) & 0xff
        };
        if (audio && typeof audio.roll === 'function') audio.roll();
        else if (audio && typeof audio.select === 'function') audio.select();
      }
      if (myRollEv.skipped) {
        const landWait = Math.max(0, getDieSettleStart(st.dieAnim) - now);
        addTimer(() => {
          if (st.screen === 'game') showToast(`摇出 ${myRollEv.rolledValue} 步超出剩余可连线，本回合跳过`, 2200);
        }, landWait);
      }
    }

    if (!isFresh && oppRollEv) {
      const oppSeatNum = oppRollEv.seat || (mySeat === 1 ? 2 : 1);
      const oppRollerName = resolveRollerDisplayName(oppSeatNum);
      // If my skipped roll just happened in the same batch, queue AI roll right after my die settles.
      // If my last pencil stroke is still drawing, give a brief natural breath after my stroke finishes.
      if (myRollEv && st.dieAnim) {
        oppRollStartAt = Math.max(now, getDieSettleStart(st.dieAnim) + DICE_TIMING.settleMs + 280);
      } else if (st.mode === 'room' && !coupleActive && st.lastMyEdgeDoneAt > now) {
        oppRollStartAt = Math.max(now, st.lastMyEdgeDoneAt + 220);
      } else {
        oppRollStartAt = now;
      }
      const oppDieObj = {
        seat: oppSeatNum,
        isMe: st.mode === 'couple',
        rollerName: oppRollerName,
        viaShake: false,
        skipped: Boolean(oppRollEv.skipped),
        value: oppRollEv.rolledValue,
        pending: false,
        startedAt: oppRollStartAt,
        rollMs: DICE_TIMING.rollMs,
        settleMs: DICE_TIMING.settleMs,
        holdMs: DICE_TIMING.holdMs,
        settledAt: oppRollStartAt + DICE_TIMING.rollMs,
        seed: ((now & 0xff) + oppRollEv.rolledValue * 23 + oppSeatNum * 11) & 0xff
      };
      oppDieLandAt = oppDieObj.settledAt;
      if (oppRollStartAt > now + 40) {
        st.queuedDieAnim = oppDieObj;
        addTimer(() => {
          if (st.screen === 'game') promoteQueuedDieIfReady(Date.now());
        }, oppRollStartAt - now);
      } else {
        st.queuedDieAnim = null;
        st.dieAnim = oppDieObj;
        if (audio && typeof audio.roll === 'function') audio.roll();
        else if (audio && typeof audio.select === 'function') audio.select();
      }
      if (oppRollEv.skipped) {
        const landWait = Math.max(0, oppDieLandAt - now);
        addTimer(() => {
          if (st.screen === 'game') showToast(`${oppRollerName} 摇出 ${oppRollEv.rolledValue} 步超出可连线，跳过本回合`, 2000);
        }, landWait);
      }
    } else if (!isFresh && st.dieAnim && st.dieAnim.seat !== mySeat && isDieTumblingAt(now, st.dieAnim)) {
      // Human-vs-human online room: opponent's edge arrived while their rolling die is still mid-air on our screen
      oppDieLandAt = getDieSettleStart(st.dieAnim);
    }

    // 2. Schedule edges strictly after opponent's die has landed (never draw a line before the die settles!)
    const nextEdgeKeys = new Set();
    const newlyAddedEdges = [];
    for (const e of es.edges || []) {
      const k = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
      nextEdgeKeys.add(k);
      if (st.edgeBorn[k] === undefined) {
        newlyAddedEdges.push({ edge: e, key: k });
      }
    }
    const newlyAddedOppEdges = newlyAddedEdges.filter((item) => !coupleActive && (item.edge.owner || 1) !== mySeat);
    const prevOppFloor = (st.mode === 'room' && !coupleActive && (st.lastOppEdgeScheduledAt || 0) > now - AI_EDGE_DRAW_MS)
      ? (st.lastOppEdgeScheduledAt + AI_EDGE_DRAW_MS + 140)
      : 0;
    const staggerOppBatch = Boolean(
      !isFresh &&
      st.mode === 'room' &&
      !coupleActive &&
      newlyAddedOppEdges.length > 0 &&
      (hasOppRollEvent || newlyAddedOppEdges.length >= 2 || oppDieLandAt > now || prevOppFloor > now)
    );
    let oppBatchIdx = 0;
    let lastOppEdgeStart = now;
    const staggeredEdgeStartList = [];
    const oppEdgeStartList = [];
    for (const item of newlyAddedEdges) {
      const isOppEdge = !coupleActive && (item.edge.owner || 1) !== mySeat;
      if (isFresh) {
        st.edgeBorn[item.key] = 0;
        st.edgeDur[item.key] = PLAYER_EDGE_DRAW_MS;
      } else if (staggerOppBatch && isOppEdge) {
        const baseStart = hasOppRollEvent
          ? (oppRollStartAt + AI_POST_ROLL_DELAY_MS)
          : Math.max(oppDieLandAt > now ? (oppDieLandAt + 240) : (now + 120), prevOppFloor);
        const startAt = baseStart + oppBatchIdx * AI_BETWEEN_EDGES_BASE_MS;
        st.edgeBorn[item.key] = startAt;
        st.edgeDur[item.key] = AI_EDGE_DRAW_MS;
        staggeredEdgeStartList.push(startAt);
        oppEdgeStartList.push(startAt);
        lastOppEdgeStart = startAt;
        st.lastOppEdgeScheduledAt = Math.max(st.lastOppEdgeScheduledAt || 0, startAt);
        oppBatchIdx++;
      } else if (isOppEdge) {
        const startAt = Math.max(oppDieLandAt > now ? (oppDieLandAt + 240) : now, prevOppFloor);
        st.edgeBorn[item.key] = startAt;
        st.edgeDur[item.key] = AI_EDGE_DRAW_MS;
        oppEdgeStartList.push(startAt);
        if (startAt > now) staggeredEdgeStartList.push(startAt);
        lastOppEdgeStart = Math.max(lastOppEdgeStart, startAt);
        st.lastOppEdgeScheduledAt = Math.max(st.lastOppEdgeScheduledAt || 0, startAt);
      } else {
        st.edgeBorn[item.key] = now;
        st.edgeDur[item.key] = PLAYER_EDGE_DRAW_MS;
        st.lastMyEdgeDoneAt = Math.max(st.lastMyEdgeDoneAt || 0, now + PLAYER_EDGE_DRAW_MS);
      }
    }
    for (const k of Object.keys(st.edgeBorn)) {
      if (!nextEdgeKeys.has(k)) {
        delete st.edgeBorn[k];
        if (st.edgeDur) delete st.edgeDur[k];
      }
    }

    let newTriCount = 0;
    let assimilatedCount = 0;
    let playerNewTris = 0;
    let playerAssimilated = 0;
    let hasSpecial = false;
    let lastTriCx = 180;
    let lastTriCy = 220;
    let latestTriRevealAt = now;
    const nextTriKeys = new Set();

    function getTriClosingEdgeBorn(t) {
      const k1 = `${Math.min(t.a, t.b)}-${Math.max(t.a, t.b)}`;
      const k2 = `${Math.min(t.b, t.c)}-${Math.max(t.b, t.c)}`;
      const k3 = `${Math.min(t.a, t.c)}-${Math.max(t.a, t.c)}`;
      return Math.max(st.edgeBorn[k1] || 0, st.edgeBorn[k2] || 0, st.edgeBorn[k3] || 0);
    }

    for (const t of es.triangles || []) {
      const k = `${t.a}-${t.b}-${t.c}`;
      nextTriKeys.add(k);
      const prev = st.triAnim[k];
      if (!prev) {
        const closingBorn = isFresh ? 0 : getTriClosingEdgeBorn(t);
        const isOppTri = !coupleActive && (t.owner || 1) !== mySeat;
        const triStartAt = isFresh
          ? 0
          : (closingBorn > now
            ? (closingBorn + AI_TRI_BLOOM_DELAY_MS)
            : (isOppTri ? (now + AI_TRI_BLOOM_DELAY_MS) : now));
        if (triStartAt > latestTriRevealAt) latestTriRevealAt = triStartAt;
        const triDelayMs = Math.max(0, triStartAt - now);
        st.triAnim[k] = { owner: t.owner, createdAt: triStartAt };
        if (!isFresh) {
          newTriCount++;
          if (t.owner === mySeat) playerNewTris++;
          if (t.hasGold || (t.pulsarIds && t.pulsarIds.length)) hasSpecial = true;
          setStarMood(t.a, 'happy', 320, triDelayMs);
          setStarMood(t.b, 'happy', 320, triDelayMs);
          setStarMood(t.c, 'happy', 320, triDelayMs);
          if (t.cx != null && t.cy != null) {
            lastTriCx = t.cx;
            lastTriCy = t.cy;
            const seatCol = getSeatColorForCurrentMode(t.owner || es.turn);
            spawnSparkles(t.cx, t.cy, coupleActive ? 8 : 6, triStartAt);
            st.ripples.push({ x: t.cx, y: t.cy, color: seatCol.rgb, born: triStartAt });
            if (!coupleActive) {
              st.popups.push({ x: t.cx, y: t.cy, text: `+${t.points || 1}`, color: seatCol.hex, born: triStartAt, life: 900 });
            }
          }
        }
      } else if (prev.owner !== t.owner) {
        const closingBorn = getTriClosingEdgeBorn(t);
        const isOppFlip = !coupleActive && (t.owner || 1) !== mySeat;
        const flipStartAt = closingBorn > now
          ? (closingBorn + AI_TRI_BLOOM_DELAY_MS)
          : (isOppFlip ? (now + AI_TRI_BLOOM_DELAY_MS) : now);
        if (flipStartAt > latestTriRevealAt) latestTriRevealAt = flipStartAt;
        const flipDelayMs = Math.max(0, flipStartAt - now);
        assimilatedCount++;
        if (t.owner === mySeat) playerAssimilated++;
        st.triAnim[k] = {
          owner: t.owner,
          prevOwner: prev.owner,
          createdAt: prev.createdAt,
          flippedAt: flipStartAt
        };
        if (coupleActive) {
          setStarMood(t.a, 'happy', 420, flipDelayMs);
          setStarMood(t.b, 'happy', 420, flipDelayMs);
          setStarMood(t.c, 'happy', 420, flipDelayMs);
          if (t.cx != null && t.cy != null) {
            lastTriCx = t.cx;
            lastTriCy = t.cy;
            st.resonanceHalos.push({ x: t.cx, y: t.cy, born: flipStartAt, life: 1200 });
            spawnSparkles(t.cx, t.cy, 8, flipStartAt);
          }
        } else {
          setStarMood(t.a, 'sad', 200, flipDelayMs); setStarMood(t.a, 'happy', 300, flipDelayMs + 200);
          setStarMood(t.b, 'sad', 200, flipDelayMs); setStarMood(t.b, 'happy', 300, flipDelayMs + 200);
          setStarMood(t.c, 'sad', 200, flipDelayMs); setStarMood(t.c, 'happy', 300, flipDelayMs + 200);
          if (t.cx != null && t.cy != null) {
            lastTriCx = t.cx;
            lastTriCy = t.cy;
            spawnSparkles(t.cx, t.cy, 6, flipStartAt);
          }
        }
      }
    }
    if (!isFresh) {
      if (!st.matchHighlights) st.matchHighlights = { maxComboInMove: 0, maxAssimilateInMove: 0 };
      if (playerNewTris > st.matchHighlights.maxComboInMove) st.matchHighlights.maxComboInMove = playerNewTris;
      if (playerAssimilated > st.matchHighlights.maxAssimilateInMove) st.matchHighlights.maxAssimilateInMove = playerAssimilated;
    }
    for (const k of Object.keys(st.triAnim)) {
      if (!nextTriKeys.has(k)) delete st.triAnim[k];
    }

    if (!isFresh && (nextEdgeKeys.size !== prevCount || es.phase === 'ended' || es.turn !== 1)) {
      st.hintEdge = null;
    }

    st.thinkStartAt = (es.turn === mySeat && es.phase === 'draw' && st.mode !== 'tutorial') ? now : 0;
    st.guidePair = null;

    if (!isFresh) {
      const oppAssimilated = assimilatedCount > playerAssimilated;
      const oppClaimed = newTriCount > playerNewTris;
      const waveCol = getSeatColorForCurrentMode(oppClaimed || oppAssimilated ? (mySeat === 1 ? 2 : 1) : mySeat).rgb;
      const fxBorn = latestTriRevealAt > now ? latestTriRevealAt : now;
      const fxDelayMs = Math.max(0, fxBorn - now);
      const runAtFx = (fn) => {
        if (fxDelayMs > 0) {
          addTimer(() => { if (st.screen === 'game') fn(); }, fxDelayMs);
        } else {
          fn();
        }
      };

      if (staggerOppBatch && staggeredEdgeStartList.length > 0) {
        for (const startTs of staggeredEdgeStartList) {
          const waitMs = Math.max(0, startTs - now);
          addTimer(() => {
            if (st.screen === 'game' && audio && typeof audio.line === 'function') audio.line();
          }, waitMs);
        }
      }

      if (assimilatedCount > 0) {
        spawnShockwave(lastTriCx, lastTriCy, waveCol, true, fxBorn);
        if (coupleActive) {
          st.coupleResonanceCount = (st.coupleResonanceCount || 0) + assimilatedCount;
          runAtFx(() => audio.claim(2, true));
          spawnLoveMotes(lastTriCx, lastTriCy, 4);
          if (Adapter) Adapter.vibrate('light', wxEnv);
          const whispers = ['星轨交汇', '心有灵犀', '星光共鸣'];
          const whisper = whispers[st.coupleResonanceCount % whispers.length];
          st.popups.push({
            x: lastTriCx,
            y: Math.max(46, lastTriCy - 12),
            text: `✦ ${whisper}`,
            color: '#C96E7E',
            born: fxBorn,
            life: 1200
          });
        } else {
          runAtFx(() => {
            audio.assimilate();
            if (oppAssimilated) {
              st.stealVignette = { born: Date.now(), dur: STEAL_VIGNETTE_MS };
            }
            if (versusActive) {
              triggerBoardShake(oppAssimilated ? 2.8 : 2.3, 115);
              if (wxEnv && typeof wxEnv.vibrateShort === 'function') {
                try { wxEnv.vibrateShort({ type: 'medium' }); } catch (_) {}
              } else if (Adapter) {
                Adapter.vibrate('medium', wxEnv);
              }
            } else if (Adapter) {
              Adapter.vibrate('medium', wxEnv);
            }
            showToast(versusActive ? `反同化成功！翻转 ${assimilatedCount} 处星域` : `星域同化！翻转 ${assimilatedCount} 处三角`);
          });
          if (versusActive) {
            st.popups.push({
              x: lastTriCx,
              y: Math.max(46, lastTriCy - 16),
              text: assimilatedCount >= 2 ? `反同化 ×${assimilatedCount}!` : '反同化!',
              color: '#F4E8C1',
              born: fxBorn,
              life: 1150
            });
          }
          if (!versusActive && st.mode !== 'tutorial') {
            aiChatter.trigger(oppAssimilated ? 'tight' : 'steal', now, (es.edges || []).length);
          }
        }
      } else if (newTriCount > 0) {
        const claimSpecial = hasSpecial || (versusActive && newTriCount >= 2);
        runAtFx(() => {
          if (!st.firstBloomPlayed) {
            st.firstBloomPlayed = true;
            if (typeof audio.firstBloomChord === 'function') audio.firstBloomChord();
          }
          audio.claim(newTriCount, claimSpecial);
          if (versusActive && newTriCount >= 2) {
            triggerBoardShake(2.2, 110);
            if (wxEnv && typeof wxEnv.vibrateShort === 'function') {
              try { wxEnv.vibrateShort({ type: 'medium' }); } catch (_) {}
            } else if (Adapter) {
              Adapter.vibrate('medium', wxEnv);
            }
            showToast(`一笔双响！连夺 ${newTriCount} 处星域`);
          } else if (Adapter) {
            Adapter.vibrate('medium', wxEnv);
          }
        });
        spawnShockwave(lastTriCx, lastTriCy, waveCol, newTriCount >= 2, fxBorn);
        if (coupleActive) {
          spawnLoveMotes(lastTriCx, lastTriCy, 3);
        }
        if (versusActive && newTriCount >= 2) {
          st.popups.push({
            x: lastTriCx,
            y: Math.max(46, lastTriCy - 16),
            text: newTriCount >= 3 ? `一笔${newTriCount}响!` : '一笔双响!',
            color: '#F0CA74',
            born: fxBorn,
            life: 1150
          });
        }
        if (!versusActive && !coupleActive && st.mode !== 'tutorial') {
          const lit = (es.triangles || []).length;
          const target = Math.max(lit, es.totalTargetTris || 1);
          const ev = (target - lit <= 3) ? 'tight' : (!oppClaimed && newTriCount >= 2 ? 'steal' : null);
          if (ev) aiChatter.trigger(ev, now, lit);
        }
      } else if (nextEdgeKeys.size > prevCount && !staggerOppBatch) {
        audio.line();
      }
      // Unified visual replay window so opponent/AI roll, lines, triangles & turn handoff stay 100% locked in sync
      if (!coupleActive) {
        const oppTriVisualEnd = (newTriCount > playerNewTris || assimilatedCount > playerAssimilated)
          ? Math.max(latestTriRevealAt + 280, lastOppEdgeStart + AI_EDGE_DRAW_MS + 140)
          : (lastOppEdgeStart + AI_EDGE_DRAW_MS + 140);
        if (staggerOppBatch && oppEdgeStartList.length > 0) {
          const replaySeat = oppRollEv
            ? (oppRollEv.seat || (mySeat === 1 ? 2 : 1))
            : ((newlyAddedOppEdges[0] && newlyAddedOppEdges[0].edge.owner) || (mySeat === 1 ? 2 : 1));
          const untilTs = Math.max(
            oppTriVisualEnd,
            oppDieLandAt > 0 ? (oppDieLandAt + DICE_TIMING.settleMs) : 0
          );
          const mergeExisting = Boolean(
            !oppRollEv &&
            st.aiReplay &&
            st.aiReplay.seat === replaySeat &&
            st.aiReplay.until > now
          );
          const mergedStarts = mergeExisting
            ? (st.aiReplay.edgeStarts || []).concat(oppEdgeStartList)
            : oppEdgeStartList.slice();
          const mergedUntil = mergeExisting ? Math.max(st.aiReplay.until, untilTs) : untilTs;
          st.aiReplay = {
            seat: replaySeat,
            rolledValue: oppRollEv
              ? oppRollEv.rolledValue
              : Math.max(prevRolledValue, mergeExisting ? (st.aiReplay.rolledValue || 0) : 0, mergedStarts.length),
            skipped: Boolean(oppRollEv && oppRollEv.skipped),
            rollStartAt: oppRollEv ? oppRollStartAt : (mergeExisting ? (st.aiReplay.rollStartAt || 0) : 0),
            rollDoneAt: oppDieLandAt || (mergeExisting ? (st.aiReplay.rollDoneAt || 0) : 0),
            edgeStarts: mergedStarts,
            until: mergedUntil
          };
          st.aiReplayUntil = mergedUntil;
        } else if (oppRollEv && oppRollEv.skipped && (es.turn === mySeat || es.phase === 'ended')) {
          const replaySeat = oppRollEv.seat || (mySeat === 1 ? 2 : 1);
          const untilTs = oppDieLandAt + DICE_TIMING.settleMs + 360;
          st.aiReplay = {
            seat: replaySeat,
            rolledValue: oppRollEv.rolledValue,
            skipped: true,
            rollStartAt: oppRollStartAt,
            rollDoneAt: oppDieLandAt,
            edgeStarts: [],
            until: untilTs
          };
          st.aiReplayUntil = untilTs;
        } else if (newlyAddedOppEdges.length > 0 && (es.turn === mySeat || es.phase === 'ended')) {
          // Solo AI or online opponent just drew their FINAL line and engine already handed turn back to me:
          // hold visual turn/input until their final pencil stroke & triangle bloom finish cleanly!
          const replaySeat = (newlyAddedOppEdges[0] && newlyAddedOppEdges[0].edge.owner) || (mySeat === 1 ? 2 : 1);
          const mergeExisting = Boolean(st.aiReplay && st.aiReplay.seat === replaySeat && st.aiReplay.until > now);
          const mergedStarts = mergeExisting
            ? (st.aiReplay.edgeStarts || []).concat(oppEdgeStartList)
            : oppEdgeStartList.slice();
          const mergedUntil = mergeExisting ? Math.max(st.aiReplay.until, oppTriVisualEnd) : oppTriVisualEnd;
          st.aiReplay = {
            seat: replaySeat,
            rolledValue: Math.max(1, prevRolledValue || (mergeExisting ? st.aiReplay.rolledValue : 0) || mergedStarts.length),
            skipped: false,
            rollStartAt: mergeExisting ? (st.aiReplay.rollStartAt || 0) : 0,
            rollDoneAt: mergeExisting ? (st.aiReplay.rollDoneAt || 0) : 0,
            edgeStarts: mergedStarts,
            until: mergedUntil
          };
          st.aiReplayUntil = mergedUntil;
        }
      }

      if (es.phase === 'ended' && !st.endPauseAt) {
        const finaleStartAt = (st.aiReplay && st.aiReplay.until > now) ? st.aiReplay.until : now;
        st.endPauseAt = finaleStartAt;
        st.endPauseMs = coupleActive ? 600 : (versusActive ? FINALE_SLOWMO_MS : 450);
        const finaleWaitMs = Math.max(0, finaleStartAt - now);
        if (finaleWaitMs > 0) {
          addTimer(() => {
            if (st.screen === 'game' && typeof audio.pauseMusicBeat === 'function') audio.pauseMusicBeat(320);
          }, finaleWaitMs);
        } else if (typeof audio.pauseMusicBeat === 'function') {
          audio.pauseMusicBeat(320);
        }
        if (versusActive && !st.finaleFocus) {
          st.finaleFocus = {
            born: finaleStartAt,
            dur: FINALE_SLOWMO_MS,
            x: lastTriCx || 180,
            y: lastTriCy || 220,
            color: getSeatColorForCurrentMode(es.winner || mySeat).rgb
          };
        }
      }

      if (Array.isArray(events)) {
        for (const ev of events) {
          if (ev && ev.type === 'burst_shatter') showToast('破局星爆：震断一条孤立连线！');
          if (ev && ev.type === 'twin_resonance') showToast('双子星共鸣：免费加画一条邻边！');
          if (ev && ev.type === 'void_steal') showToast('噬星漩涡：吸取对手 1 分！');
          if (ev && ev.type === 'tutorial_hint' && ev.message) showToast(ev.message);
        }
      }
    }

    if (st.mode === 'streak' && st.nextRival) {
      const liveTotal = (st.totalScore || 0) + (es.commercialScore || 0);
      if (liveTotal >= st.nextRival.score) {
        const rivalNick = st.nextRival.nickname || '星旅人';
        st.nextRival = null;
        showToast(`已超越「${rivalNick}」！`);
      }
    }
    updateDynamicMusic(es);
    syncShakeListener();
  }

  async function refreshProfile() {
    try {
      const prof = await transport.fetchProfile(st.userId);
      if (!prof) return;
      if (prof.user && prof.user.nickname) st.nickname = prof.user.nickname;
      if (prof.user) applyUserLevelMeta(prof.user);
      st.activeRun = prof.activeRun || null;
      if (prof.collection) st.collection = prof.collection;
      if (prof.honors) st.honors = prof.honors;
    } catch (_) {}
  }

  function startTutorialMatch(step = 1) {
    clearAllTimers();
    st.pendingInitPromise = null;
    st.mode = 'tutorial';
    st.screen = 'game';
    st.modal = null;
    st.tutorialStep = Math.max(1, Math.min(3, step));
    st.actionLog = [];
    st.shownAds = {};
    st.nextRival = null;

    const es = Engine.createMatchState({
      mode: 'tutorial',
      tutorialStep: st.tutorialStep,
      seed: 100 + st.tutorialStep
    });
    syncFromEngineState(es, [], true);
    trackEvent('tutorial_step', { step: st.tutorialStep, status: 'start' });
  }

  function startStreakMatch({ restart = false } = {}) {
    clearAllTimers();
    st.mode = 'streak';
    st.screen = 'game';
    st.modal = null;
    st.shownAds = {};
    st.pendingNextStage = null;

    const opt = (!restart && st.activeRun)
      ? st.activeRun
      : { stageNum: 1, seed: ((Date.now() ^ Math.floor(Math.random() * 0xffffffff)) >>> 0) || 1, totalScore: 0, rerolledInStage: 0, revivedInStage: 0 };

    if (restart) st.runId = null;
    st.stageNum = opt.stageNum || 1;
    st.totalScore = opt.totalScore || 0;
    st.rerolledInStage = opt.rerolledInStage || 0;
    st.revivedInStage = opt.revivedInStage || 0;
    st.hintsLeft = 2;
    st.lastHintAt = 0;
    st.actionLog = [];

    const effectiveWins = Math.max(st.consecutiveWins || 0, savedProgress.totalWins || 0);
    const esOpt = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: opt.seed, consecutiveWins: effectiveWins });
    syncFromEngineState(esOpt, [], true);

    const initPromise = (async () => {
      try {
        if (st.loginPromise) {
          try { await st.loginPromise; } catch (_) {}
        }
        let res = await transport.startStreak({
          userId: st.userId,
          nickname: st.nickname,
          restart,
          resume: !restart
        });
        if (res && res.status === 409) {
          res = await transport.startStreak({
            userId: st.userId,
            nickname: st.nickname,
            restart: false,
            resume: true
          });
        }
        if (res && res.ok && res.data && res.data.seed) {
          const d = res.data;
          st.runId = d.runId;
          st.stageNum = d.stageNum || 1;
          st.totalScore = d.totalScore || 0;
          st.rerolledInStage = d.rerolledInStage || 0;
          st.revivedInStage = d.revivedInStage || 0;
          st.activeRun = d;

          if (st.screen === 'game' && st.mode === 'streak') {
            const snapLog = (d.snapshot && !d.snapshot.pendingLoss && Array.isArray(d.snapshot.actionLog))
              ? d.snapshot.actionLog
              : [];
            const playerAlreadyActed = st.actionLog.length > 0;
            const sameSeed = Boolean(st.engineState && st.engineState.seed === d.seed);

            if (snapLog.length === 0 && playerAlreadyActed) {
              if (!sameSeed && st.actionLog.every((a) => a && a.type === 'roll')) {
                const es = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: d.seed, consecutiveWins: Math.max(st.consecutiveWins || 0, savedProgress.totalWins || 0) });
                const prevActions = st.actionLog.slice();
                st.actionLog = [];
                let lastEvents = [];
                for (const act of prevActions) {
                  const out = Engine.applyAction(es, act);
                  if (out && out.ok) {
                    st.actionLog.push(act);
                    lastEvents = out.events || [];
                  }
                }
                syncFromEngineState(es, lastEvents, false);
              }
            } else {
              const es = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: d.seed, consecutiveWins: Math.max(st.consecutiveWins || 0, savedProgress.totalWins || 0) });
              st.actionLog = [];
              for (const act of snapLog) {
                const out = Engine.applyAction(es, act);
                if (out && out.ok) st.actionLog.push(act);
              }
              syncFromEngineState(es, [], true);
              if (es.phase === 'ended') {
                onMatchEnded();
              } else if (es.turn === 2) {
                scheduleAiTurn();
              }
            }
            trackEvent('run_start', { runId: st.runId, stageNum: st.stageNum, resumed: snapLog.length > 0 });
          }
        }
        const lb = await transport.fetchLeaderboard('daily', st.userId);
        st.nextRival = (lb && lb.nextRival) ? lb.nextRival : null;
      } catch (_) {
      } finally {
        if (st.pendingInitPromise === initPromise) st.pendingInitPromise = null;
      }
    })();
    st.pendingInitPromise = initPromise;
    return initPromise;
  }

  function startDailyMatch({ adToken = null } = {}) {
    clearAllTimers();
    st.mode = 'daily';
    st.screen = 'game';
    st.modal = null;
    st.hintsLeft = 2;
    st.lastHintAt = 0;
    st.actionLog = [];
    st.shownAds = {};
    st.nextRival = null;
    st.dailyAdToken = adToken;

    const fallbackSeed = Engine.hashString(`DAILY-V2-${todayBjtKey}`);
    const esOpt = Engine.createMatchState({ mode: 'daily', seed: fallbackSeed });
    syncFromEngineState(esOpt, [], true);

    const initPromise = (async () => {
      try {
        if (st.loginPromise) {
          try { await st.loginPromise; } catch (_) {}
        }
        const info = await transport.fetchDailyPuzzle(st.userId);
        if (!info || !info.seed) return;
        st.dailyInfo = info;

        if (info.freeUsed >= 1 && !st.dailyAdToken) {
          if (info.extraUsed >= (info.maxExtra || 2)) {
            showToast('今日挑战次数已圆满，明日再来观星吧');
            st.screen = 'home';
            refreshProfile();
            return;
          }
          if (adManager) {
            trackEvent('ad_icon_show', { placement: 'daily_retry' });
            const adRes = await adManager.showRewardAd('daily_retry');
            if (!adRes.success) {
              showToast(adRes.toast || '暂未完成观看，已返回首页');
              st.screen = 'home';
              refreshProfile();
              return;
            }
            st.dailyAdToken = adRes.adToken;
          }
        }

        if (st.screen === 'game' && st.mode === 'daily') {
          const sameSeed = Boolean(st.engineState && st.engineState.seed === info.seed);
          if (!(sameSeed && st.actionLog.length > 0)) {
            const es = Engine.createMatchState({ mode: 'daily', seed: info.seed });
            st.actionLog = [];
            syncFromEngineState(es, [], true);
          }
          trackEvent('daily_start', { dateKey: info.dateKey, seed: info.seed, isExtra: info.freeUsed >= 1 });
        }
      } catch (_) {
      } finally {
        if (st.pendingInitPromise === initPromise) st.pendingInitPromise = null;
      }
    })();
    st.pendingInitPromise = initPromise;
    return initPromise;
  }

  function startStageOrChallenge(mode, customSeed = null) {
    clearAllTimers();
    st.pendingInitPromise = null;
    st.mode = mode === 'challenge' ? 'challenge' : 'stage';
    st.screen = 'game';
    st.modal = null;
    st.actionLog = [];
    st.nextRival = null;
    const seed = customSeed !== null ? (customSeed >>> 0) : ((Math.random() * 0xffffffff) >>> 0 || 1);
    const es = Engine.createMatchState({
      mode: st.mode,
      stageIdx: st.selectedStageIdx,
      seed
    });
    syncFromEngineState(es, [], true);
  }

  function computeHumanAiEdgeDelay(es, scoredThisMove = false) {
    const edgesLen = (es && Array.isArray(es.edges)) ? es.edges.length : 0;
    const seedVal = (es && Number(es.seed)) || 1;
    const jitter = Math.abs((edgesLen * 97 + seedVal * 31) % AI_BETWEEN_EDGES_JITTER_MS);
    return AI_BETWEEN_EDGES_BASE_MS + jitter + (scoredThisMove ? AI_AFTER_CLAIM_EXTRA_MS : 0);
  }

  function scheduleAiTurn(customDelay) {
    if (!st.engineState || st.screen !== 'game' || st.engineState.phase === 'ended' || st.engineState.turn !== 2) {
      return;
    }
    const isRolling = st.engineState.phase === 'roll';
    const delay = typeof customDelay === 'number'
      ? customDelay
      : (isRolling ? AI_PRE_ROLL_DELAY_MS : computeHumanAiEdgeDelay(st.engineState, false));
    addTimer(() => {
      const es = st.engineState;
      if (!es || st.screen !== 'game' || es.phase === 'ended' || es.turn !== 2) return;

      if (es.phase === 'roll') {
        const rollAct = { type: 'roll', seat: 2 };
        const out = Engine.applyAction(es, rollAct);
        if (out && out.ok) {
          st.actionLog.push(rollAct);
          syncFromEngineState(es, out.events, false);
        }
        if (es.phase === 'ended') {
          onMatchEnded();
        } else if (es.turn === 2 && es.phase === 'draw') {
          scheduleAiTurn(AI_POST_ROLL_DELAY_MS);
        }
        return;
      }

      if (es.phase === 'draw') {
        const mv = Engine.chooseBestMove(es);
        if (!mv) {
          Engine.finalizeMatch(es);
          syncFromEngineState(es, [], false);
          onMatchEnded();
          return;
        }
        const prevTrisCount = Array.isArray(es.triangles) ? es.triangles.length : 0;
        const act = Object.assign({ seat: 2 }, mv);
        const out = Engine.applyAction(es, act);
        let scoredThisMove = false;
        if (out && out.ok) {
          st.actionLog.push(act);
          const nextTrisCount = Array.isArray(es.triangles) ? es.triangles.length : 0;
          scoredThisMove = nextTrisCount > prevTrisCount || (Array.isArray(out.events) && out.events.some((ev) => ev && (ev.type === 'claim' || ev.type === 'assimilate')));
          syncFromEngineState(es, out.events, false);
        }
        if (es.phase === 'ended') {
          onMatchEnded();
        } else if (es.turn === 2) {
          scheduleAiTurn(computeHumanAiEdgeDelay(es, scoredThisMove));
        }
      }
    }, delay);
  }

  function formatHighlightLine(es, highlights) {
    const hl = highlights || { maxComboInMove: 0, maxAssimilateInMove: 0 };
    if (hl.maxAssimilateInMove >= 1) {
      return `一笔同化 ${hl.maxAssimilateInMove} 处星域`;
    }
    if (hl.maxComboInMove >= 2) {
      return `一笔连成 ${hl.maxComboInMove} 处星域`;
    }
    const mySeat = st.mode === 'room' ? (st.mySeat || 1) : 1;
    const triCnt = (es && (es.playerTrisCount || (es.scores && es.scores[mySeat]))) || 0;
    if (triCnt > 0) {
      return `亲手点亮 ${triCnt} 处星域`;
    }
    return '静静绘完今夜的星轨';
  }

  function evaluateAchievements({ won, finalScore, stageNum, mode, highlights }) {
    if (!savedProgress.achievements || typeof savedProgress.achievements !== 'object') {
      savedProgress.achievements = {};
    }
    const ach = savedProgress.achievements;
    const hl = highlights || { maxComboInMove: 0, maxAssimilateInMove: 0 };
    const newlyEarned = [];

    if (hl.maxAssimilateInMove >= 1 && won && !ach.first_assimilate_win) {
      ach.first_assimilate_win = true;
      newlyEarned.push({ id: 'first_assimilate_win', label: '同化反杀', color: '#8B6CA8' });
    }
    if (hl.maxComboInMove >= 2 && !ach.first_double_combo) {
      ach.first_double_combo = true;
      newlyEarned.push({ id: 'first_double_combo', label: '一笔双响', color: '#D97D64' });
    }
    if (mode === 'streak' && won) {
      if (stageNum >= 8 && !ach.streak_8) {
        ach.streak_8 = true;
        newlyEarned.push({ id: 'streak_8', label: '八连星云', color: '#B57B2E' });
      } else if (stageNum >= 5 && !ach.streak_5) {
        ach.streak_5 = true;
        newlyEarned.push({ id: 'streak_5', label: '五连星轨', color: '#C48A3A' });
      } else if (stageNum >= 3 && !ach.streak_3) {
        ach.streak_3 = true;
        newlyEarned.push({ id: 'streak_3', label: '三连星辉', color: '#D49B44' });
      }
    }

    const cleanScore = Math.max(0, Math.floor(Number(finalScore) || 0));
    const prevBest = Math.max(0, Math.floor(Number(savedProgress.bestScore) || 0));
    if (cleanScore > prevBest) {
      savedProgress.bestScore = cleanScore;
      if (prevBest > 0 || !ach.new_best_score) {
        ach.new_best_score = true;
        newlyEarned.push({ id: 'new_best_score', label: '个人新高', color: '#5E8C75' });
      }
    }

    saveProgress();
    return newlyEarned;
  }

  function buildResultEnrichment(es, { mode, won, stageNum, finalScore, earnedStardust }) {
    const seed = (es && es.seed) || 1;
    const nowDate = new Date();
    const constellationTitle = typeof StreakConfig.formatConstellationTitle === 'function'
      ? StreakConfig.formatConstellationTitle(seed, nowDate)
      : 'NO.1209 · 折纸船座';
    const isNightPlaque = mode !== 'couple';
    const galleryPlaque = typeof StreakConfig.formatGalleryPlaque === 'function'
      ? StreakConfig.formatGalleryPlaque(nowDate, isNightPlaque)
      : `${nowDate.getFullYear()} · ${String(nowDate.getMonth() + 1).padStart(2, '0')} · ${String(nowDate.getDate()).padStart(2, '0')}  静绘于星夜`;
    const rival = typeof StreakConfig.formatRivalQuote === 'function'
      ? StreakConfig.formatRivalQuote(stageNum || 1, Boolean(won), seed)
      : { name: '爱打盹的小猫头鹰', quote: won ? '你的星图真温柔呀！' : '歇一歇，明天的星星会更温柔。' };
    const highlightText = formatHighlightLine(es, st.matchHighlights);
    const newlyEarned = evaluateAchievements({
      won: Boolean(won),
      finalScore,
      stageNum: stageNum || 1,
      mode,
      highlights: st.matchHighlights
    });
    const artSnapshot = es
      ? {
          stars: (es.stars || []).map((s) => ({
            id: s.id, x: s.x, y: s.y,
            golden: Boolean(s.golden), pulsar: Boolean(s.pulsar),
            void: Boolean(s.void), twin: Boolean(s.twin), burst: Boolean(s.burst)
          })),
          edges: (es.edges || []).map((e) => ({ a: e.a, b: e.b, owner: e.owner })),
          triangles: (es.triangles || []).map((t) => ({ a: t.a, b: t.b, c: t.c, owner: t.owner, points: t.points }))
        }
      : { stars: [], edges: [], triangles: [] };

    const myTrisCount = (es && (es.playerTrisCount || (es.scores && es.scores[1]))) || 0;
    const scoreDiff = es && es.scores ? Math.abs((es.scores[1] || 0) - (es.scores[2] || 0)) : 0;
    const starWhisper = typeof wxFlavor.pickStarWhisper === 'function'
      ? wxFlavor.pickStarWhisper({ mode, myTris: myTrisCount, streak: stageNum || 1, won: Boolean(won), scoreDiff })
      : highlightText;
    const microGoalResult = (es && es.microGoal && typeof Engine.evaluateMicroGoal === 'function')
      ? Engine.evaluateMicroGoal(es)
      : (es && es.microGoalResult ? es.microGoalResult : null);
    const starRating = (es && typeof es.starRating === 'number')
      ? es.starRating
      : (won ? (microGoalResult && microGoalResult.completed ? 3 : 2) : ((es && es.scores && es.scores[1] > 0) ? 1 : 0));

    const mySeatNum = (mode === 'room' && st.mySeat) ? st.mySeat : 1;
    const oppSeatNum = mySeatNum === 1 ? 2 : 1;
    const myScore = (es && es.scores && Number(es.scores[mySeatNum])) || 0;
    const oppScore = (es && es.scores && Number(es.scores[oppSeatNum])) || 0;
    const isDraw = myScore === oppScore && !won;

    return {
      won: Boolean(won),
      isDraw,
      myScore,
      oppScore,
      constellationTitle,
      galleryPlaque,
      highlightText,
      starWhisper,
      microGoalResult,
      starRating,
      rivalName: mode === 'room' ? '好友星旅人' : rival.name,
      rivalQuote: mode === 'room' ? (won ? '这一局连得真漂亮，下次再来一盘！' : '差一点点就翻盘啦，再来一局吧！') : rival.quote,
      achievementStamp: newlyEarned.length ? newlyEarned[0] : null,
      newlyEarned,
      artSnapshot,
      earnedStardust: Math.max(0, Math.floor(Number(earnedStardust) || 0))
    };
  }

  function startCoupleLocalMatch(presetKey) {
    clearAllTimers();
    const key = (presetKey && Engine.COUPLE_CONSTELLATIONS && Engine.COUPLE_CONSTELLATIONS[presetKey])
      ? presetKey
      : (st.couplePresetKey || 'couple_heart');
    st.couplePresetKey = key;
    st.mode = 'couple';
    st.screen = 'game';
    st.modal = null;
    st.actionLog = [];
    st.coupleResonanceCount = 0;
    st.resonanceHalos = [];
    const nameA = (st.coupleNames && st.coupleNames[0]) || '我';
    const nameB = (st.coupleNames && st.coupleNames[1]) || 'TA';
    const seed = ((Math.random() * 0xffffffff) >>> 0) || 1;
    const es = Engine.createMatchState({
      mode: 'couple',
      playerCount: 2,
      presetKey: key,
      seed,
      seats: [
        { seat: 1, name: nameA, type: 'human', aiLevel: 0 },
        { seat: 2, name: nameB, type: 'human', aiLevel: 0 }
      ]
    });
    syncFromEngineState(es, [], true);
  }

  function editCoupleName(slotIdx) {
    const idx = slotIdx === 1 ? 1 : 0;
    const curName = (st.coupleNames && st.coupleNames[idx]) || (idx === 0 ? '我' : 'TA');
    if (wxEnv && typeof wxEnv.showKeyboard === 'function') {
      try {
        const onConfirm = (res) => {
          const val = String((res && res.value) || '').trim().slice(0, 8);
          if (val) {
            if (!Array.isArray(st.coupleNames)) st.coupleNames = ['我', 'TA'];
            st.coupleNames[idx] = val;
            showToast(`已设为「${val}」`);
          }
          if (typeof wxEnv.offKeyboardConfirm === 'function') wxEnv.offKeyboardConfirm(onConfirm);
          if (typeof wxEnv.hideKeyboard === 'function') wxEnv.hideKeyboard();
        };
        if (typeof wxEnv.onKeyboardConfirm === 'function') wxEnv.onKeyboardConfirm(onConfirm);
        wxEnv.showKeyboard({
          defaultValue: curName,
          maxLength: 8,
          multiple: false,
          confirmHold: false,
          confirmType: 'done'
        });
        return;
      } catch (_) {}
    }
    const defaults = idx === 0 ? ['我', '阿星', '小满', '晚风'] : ['TA', '小月', '知夏', '星河'];
    const next = defaults[(defaults.indexOf(curName) + 1) % defaults.length];
    if (!Array.isArray(st.coupleNames)) st.coupleNames = ['我', 'TA'];
    st.coupleNames[idx] = next;
    showToast(`已切换昵称「${next}」`);
  }

  function saveCouplePosterToAlbum(info) {
    if (!wxEnv || typeof wxEnv.createCanvas !== 'function') {
      showToast('请在微信中保存双人纪念图');
      return;
    }
    try {
      const pw = 750;
      const ph = 1334;
      const poster = wxEnv.createCanvas();
      poster.width = pw;
      poster.height = ph;
      const pctx = poster.getContext('2d');
      if (!pctx) { showToast('海报生成失败，请重试'); return; }

      assets.drawCoverWallpaper(pctx, 'couple', pw, ph, 1);
      const cardX = 56, cardY = 128, cardW = pw - 112, cardH = ph - 256;
      wxUi.drawGlowCard(pctx, cardX, cardY, cardW, cardH, {
        mode: 'couple', radius: 28, fill: 'rgba(255, 250, 248, 0.86)'
      });

      const art = (info && info.artSnapshot) || (st.engineState ? {
        stars: st.engineState.stars || [],
        edges: st.engineState.edges || [],
        triangles: st.engineState.triangles || []
      } : { stars: [], edges: [], triangles: [] });
      const artX = cardX + 48, artY = cardY + 72, artW = cardW - 96, artH = 680;
      if (art.stars && art.stars.length > 0) {
        const vpP = Engine.computeViewportTransform(artW, artH);
        const washImg = assets.get('watercolorWash');
        const connected = new Set();
        for (const e of art.edges || []) { connected.add(e.a); connected.add(e.b); }
        pctx.save();
        pctx.translate(artX + vpP.offsetX, artY + vpP.offsetY);
        pctx.scale(vpP.scale, vpP.scale);
        for (const t of art.triangles || []) {
          const A = art.stars[t.a], B = art.stars[t.b], C = art.stars[t.c];
          if (!A || !B || !C) continue;
          const col = Renderer.getSeatColorForMode(t.owner || 1, 'couple').rgb;
          Renderer.drawWatercolorTriangle(pctx, A, B, C, col, 1, false, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
        }
        for (const e of art.edges || []) {
          const A = art.stars[e.a], B = art.stars[e.b];
          if (!A || !B) continue;
          const col = Renderer.getSeatColorForMode(e.owner || 1, 'couple').rgb;
          Renderer.drawPencilLine(pctx, A, B, `rgba(${col}, 0.90)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 3.0);
        }
        for (const s of art.stars) {
          const isConn = connected.size === 0 || connected.has(s.id);
          pctx.save();
          if (!isConn) pctx.globalAlpha = 0.14;
          pctx.fillStyle = s.id % 2 === 0 ? '#E4848B' : '#9F8BC4';
          pctx.beginPath(); pctx.arc(s.x, s.y, isConn ? 5.6 : 3.2, 0, Math.PI * 2); pctx.fill();
          pctx.restore();
        }
        pctx.restore();
      }

      const names = (info && info.coupleNames) || st.coupleNames || ['我', 'TA'];
      const cName = (info && info.coupleConstellationName) || '心动';
      const resCnt = (info && info.resonanceCount) || 0;
      pctx.save();
      pctx.textAlign = 'center';
      pctx.textBaseline = 'middle';
      pctx.fillStyle = '#543D44';
      pctx.font = '600 32px "Songti SC", "STSong", "PingFang SC", serif';
      pctx.fillText(`${names[0]} & ${names[1]} · 共绘《${cName}》`, pw / 2, cardY + cardH - 196);
      pctx.fillStyle = '#C96E7E';
      pctx.font = '500 24px "PingFang SC", sans-serif';
      pctx.fillText(`✦ 今晚星光共鸣 ${resCnt} 次`, pw / 2, cardY + cardH - 134);
      pctx.fillStyle = 'rgba(116, 86, 96, 0.68)';
      pctx.font = '400 21px "PingFang SC", sans-serif';
      pctx.fillText((info && info.galleryPlaque) || formatCoupleDatePlaque(new Date()), pw / 2, cardY + cardH - 64);
      pctx.restore();

      exportCanvasToTempFilePath(poster, {
        x: 0, y: 0, width: pw, height: ph, destWidth: pw, destHeight: ph, fileType: 'jpg', quality: 0.92,
        success: (res) => {
          saveTempImageToPhotosAlbum(res && res.tempFilePath, '双人纪念图已保存至相册');
        },
        fail: () => { showToast('纪念图导出失败，请重试'); }
      });
    } catch (_) {
      showToast('纪念图保存失败，请重试');
    }
  }

  function presentResultModal(info, immediate = false, pauseMs = null) {
    const showNow = () => {
      if (st.screen !== 'game') return;
      st.modal = 'result';
      st.resultInfo = info;
      st.resultOpenedAt = Date.now();
      if (info && info.achievementStamp) {
        addTimer(() => {
          if (st.modal === 'result') {
            audio.stamp();
            if (Adapter) Adapter.vibrate('light', wxEnv);
          }
        }, 180);
      }
    };
    if (immediate) {
      showNow();
      return;
    }
    const nowMs = Date.now();
    const replayRemain = (st.aiReplay && st.aiReplay.until > nowMs) ? (st.aiReplay.until - nowMs + 220) : 0;
    const targetPause = Math.max(pauseMs != null ? pauseMs : (st.endPauseMs || 450), replayRemain);
    const elapsed = st.endPauseAt ? (nowMs - st.endPauseAt) : 0;
    const remainMs = Math.max(0, targetPause - elapsed);
    if (remainMs <= 0) {
      showNow();
    } else {
      addTimer(showNow, remainMs);
    }
  }

  async function onMatchEnded() {
    const es = st.engineState;
    if (!es) return;
    if (!st.endPauseAt) st.endPauseAt = Date.now();

    if (st.mode === 'tutorial') {
      const curStep = st.tutorialStep || 1;
      trackEvent('tutorial_step', { step: curStep, status: 'complete' });
      audio.finish(true);
      if (curStep < 3) {
        showToast(curStep === 1 ? '点亮成功！围出实心三角形就能收集星光' : '太棒啦！包围邻居就能同化它的星光');
        addTimer(() => {
          if (st.screen === 'game' && st.mode === 'tutorial') {
            startTutorialMatch(curStep + 1);
          }
        }, 420);
      } else {
        savedProgress.tutorialDone = true;
        saveProgress();
        showToast('教学圆满完成，开启第 1 局闯星之旅！');
        addTimer(() => {
          if (st.screen === 'game' && st.mode === 'tutorial') {
            startStreakMatch({ restart: false });
          }
        }, 480);
      }
      return;
    }

    if (st.mode === 'couple') {
      audio.finish(true);
      savedProgress.totalGamesPlayed = (savedProgress.totalGamesPlayed || 0) + 1;
      saveProgress();
      const coupleEarnedDust = 2;
      await grantMatchStardustOnce(`couple_local_${es.seed || 0}_${savedProgress.totalGamesPlayed}`, coupleEarnedDust);
      const seatA = (es.seats && es.seats[0] && es.seats[0].name) || (st.coupleNames && st.coupleNames[0]) || '我';
      const seatB = (es.seats && es.seats[1] && es.seats[1].name) || (st.coupleNames && st.coupleNames[1]) || 'TA';
      const tplKey = (es.config && es.config.coupleKey) || st.couplePresetKey || 'couple_heart';
      const tpl = (Engine.COUPLE_CONSTELLATIONS && Engine.COUPLE_CONSTELLATIONS[tplKey]) || { name: '心动' };
      const rich = buildResultEnrichment(es, {
        mode: 'couple', won: true, stageNum: 1, finalScore: (es.triangles || []).length, earnedStardust: coupleEarnedDust
      });
      presentResultModal(Object.assign({}, rich, {
        mode: 'couple',
        isCoupleRemote: false,
        coupleNames: [seatA, seatB],
        coupleConstellationName: tpl.name,
        couplePresetKey: tplKey,
        resonanceCount: st.coupleResonanceCount || 0,
        constellationTitle: `${seatA} & ${seatB} · 共绘《${tpl.name}》`,
        highlightText: `今晚星光共鸣 ${st.coupleResonanceCount || 0} 次`,
        earnedStardust: coupleEarnedDust,
        galleryPlaque: formatCoupleDatePlaque(new Date()),
        nextBtnText: '保存双人纪念图'
      }), false, 600);
      return;
    }

    const won = es.winner === 1;
    audio.finish(won);
    savedProgress.totalGamesPlayed = (savedProgress.totalGamesPlayed || 0) + 1;

    if (st.mode === 'stage' || st.mode === 'challenge') {
      if (st.mode === 'stage' && won) {
        savedProgress.cleared[st.selectedStageIdx] = true;
        if (st.selectedStageIdx + 1 < Engine.STAGES.length) {
          savedProgress.unlockedStage = Math.max(savedProgress.unlockedStage || 0, st.selectedStageIdx + 1);
        }
      }
      saveProgress();
      const stageScore = es.scores[1];
      const stageEarnedDust = calcSoloStardust(es);
      await grantMatchStardustOnce(`${st.mode}_${st.selectedStageIdx}_${es.seed || 0}_${savedProgress.totalGamesPlayed}`, stageEarnedDust);
      const rich = buildResultEnrichment(es, {
        mode: st.mode,
        won,
        stageNum: st.selectedStageIdx + 1,
        finalScore: stageScore,
        earnedStardust: stageEarnedDust
      });
      presentResultModal(Object.assign({
        mode: st.mode,
        badgeText: st.mode === 'challenge' ? '同图挑战结算' : `${es.config.stepLabel} · ${es.config.name}`,
        headline: won ? '顺利点亮这片星图' : '微光已留在掌心',
        sub: `比分 ${es.scores[1]} : ${es.scores[2]}`,
        stampScore: es.scores[1],
        stageScore: es.scores[1],
        earnedStardust: stageEarnedDust,
        nextBtnText: st.mode === 'challenge' ? '再试一次此图' : (won && st.selectedStageIdx + 1 < Engine.STAGES.length ? '进入下一章' : '再玩一局')
      }, rich));
      return;
    }

    saveProgress();
    const usedProps = { rewind: es.rewindsUsed || 0 };
    const p1Tris = countOwnedTriangles(es, 1);
    const baseAutoScore = p1Tris * 10 + (won ? 50 : 10);
    const reportedScore = Math.max(Number(es.commercialScore) || 0, baseAutoScore);
    const fallbackDust = calcSoloStardust(es);

    if (st.mode === 'streak') {
      trackEvent('stage_end', { runId: st.runId, stageNum: st.stageNum, won, score: reportedScore });
      let data = {};
      let canRevive = false;
      if (st.runId) {
        try {
          const res = await transport.settleStreak({
            userId: st.userId,
            runId: st.runId,
            stageNum: st.stageNum,
            actions: st.actionLog,
            usedProps,
            reportedScore,
            earnedStardust: fallbackDust,
            nickname: st.nickname,
            pendingRevive: false,
            _localWon: won
          });
          data = (res && res.data) || {};
          if (data.runId) st.runId = data.runId;
          canRevive = Boolean(res && res.ok && data.canRevive);
        } catch (_) {}
      }

      if (canRevive) {
        const liveTotal = data.totalScore != null ? data.totalScore : ((st.totalScore || 0) + (reportedScore || 0));
        addTimer(() => {
          if (st.screen !== 'game' || st.mode !== 'streak') return;
          st.rescueInfo = { stageNum: st.stageNum, totalScore: liveTotal, stageScore: reportedScore };
          st.modal = 'rescue';
          trackEvent('ad_icon_show', { placement: 'revive', stageNum: st.stageNum });
        }, 400);
        return;
      }

      const verified = data.verifiedScore != null ? data.verifiedScore : reportedScore;
      st.totalScore = data.totalScore != null ? data.totalScore : (st.totalScore + verified);
      if (data.collection) st.collection = data.collection;
      const earnedStardust = data.earnedStardust != null ? data.earnedStardust : fallbackDust;
      syncCloudScore(st.totalScore);

      if (won) {
        st.consecutiveWins = (st.consecutiveWins || 0) + 1;
        savedProgress.totalWins = (savedProgress.totalWins || 0) + 1;
        saveProgress();
        const nextStageNum = data.nextStageNum || (st.stageNum + 1);
        const nextSeed = data.nextSeed || ((Math.random() * 0xffffffff) >>> 0 || 1);
        st.pendingNextStage = { stageNum: nextStageNum, seed: nextSeed };
        st.activeRun = { runId: st.runId, stageNum: nextStageNum, seed: nextSeed, totalScore: st.totalScore, rerolledInStage: 0, revivedInStage: 0 };
        const rich = buildResultEnrichment(es, {
          mode: 'streak',
          won: true,
          stageNum: st.stageNum,
          finalScore: st.totalScore,
          earnedStardust
        });
        presentResultModal(Object.assign({
          mode: 'streak',
          badgeText: `第 ${st.stageNum} 局点亮`,
          headline: '你点亮了这片星域',
          sub: `累计 ${st.totalScore} 分 · 准备前往第 ${nextStageNum} 局`,
          stampScore: st.totalScore,
          stageScore: verified,
          earnedStardust,
          nextBtnText: `继续第 ${nextStageNum} 局`
        }, rich));
      } else {
        st.pendingNextStage = null;
        st.activeRun = null;
        trackEvent('run_end', { runId: st.runId, reachedStage: st.stageNum, totalScore: st.totalScore });
        const rich = buildResultEnrichment(es, {
          mode: 'streak',
          won: false,
          stageNum: st.stageNum,
          finalScore: st.totalScore,
          earnedStardust
        });
        presentResultModal(Object.assign({
          mode: 'streak',
          badgeText: `连胜止步第 ${st.stageNum} 局`,
          headline: StreakConfig.formatGentleEnding(es.seed, es.stars.length),
          sub: `本轮共累计 ${st.totalScore} 分 · 已纳入星光榜`,
          stampScore: st.totalScore,
          stageScore: verified,
          earnedStardust,
          nextBtnText: '开启新一轮闯星'
        }, rich));
      }
      st.pendingDoubleBase = earnedStardust;
      if (adManager) {
        adManager.maybeShowInterstitial({
          totalGamesPlayed: savedProgress.totalGamesPlayed,
          isFirstDay: savedProgress.firstDayKey === todayBjtKey
        });
      }
      return;
    }

    if (st.mode === 'daily') {
      const dateKey = (st.dailyInfo && st.dailyInfo.dateKey) || todayBjtKey;
      let data = {};
      try {
        const res = await transport.settleDailyPuzzle({
          userId: st.userId,
          dateKey,
          actions: st.actionLog,
          usedProps,
          reportedScore,
          earnedStardust: fallbackDust,
          nickname: st.nickname,
          adToken: st.dailyAdToken
        });
        data = (res && res.data) || {};
      } catch (_) {}
      if (data.collection) st.collection = data.collection;
      if (st.dailyInfo) {
        if (data.bestScore != null) st.dailyInfo.bestScore = data.bestScore;
        if (data.freeUsed != null) st.dailyInfo.freeUsed = data.freeUsed;
        if (data.extraUsed != null) st.dailyInfo.extraUsed = data.extraUsed;
      }
      st.dailyAdToken = null;
      const verified = data.verifiedScore != null ? data.verifiedScore : reportedScore;
      const earnedStardust = data.earnedStardust != null ? data.earnedStardust : fallbackDust;
      syncCloudScore(data.bestScore ?? verified);
      trackEvent('daily_end', { dateKey, won, score: verified, bestScore: data.bestScore ?? verified });

      st.pendingDoubleBase = earnedStardust;
      const curFreeUsed = data.freeUsed != null ? data.freeUsed : ((st.dailyInfo && st.dailyInfo.freeUsed) || 0) + 1;
      const curExtraUsed = data.extraUsed != null ? data.extraUsed : ((st.dailyInfo && st.dailyInfo.extraUsed) || 0);
      const maxExtra = (st.dailyInfo && st.dailyInfo.maxExtra) || 2;
      const remainExtra = Math.max(0, maxExtra - curExtraUsed);
      st.dailyInfo = Object.assign({}, st.dailyInfo || { dateKey, maxExtra }, {
        dateKey,
        freeUsed: curFreeUsed,
        extraUsed: curExtraUsed,
        maxExtra,
        bestScore: data.bestScore ?? verified
      });
      const rich = buildResultEnrichment(es, {
        mode: 'daily',
        won,
        stageNum: 4,
        finalScore: data.bestScore ?? verified,
        earnedStardust
      });
      presentResultModal(Object.assign({
        mode: 'daily',
        badgeText: `每日星图 · ${dateKey}`,
        headline: won ? '今日星图点亮成功' : StreakConfig.formatGentleEnding(es.seed, es.stars.length),
        sub: `今日最佳 ${data.bestScore ?? verified} 分 · 超越 ${data.beatPercent ?? 0}% 观星旅人`,
        stampScore: verified,
        stageScore: verified,
        earnedStardust,
        canRetryDaily: remainExtra > 0,
        nextBtnText: remainExtra > 0 ? `再挑战一次（剩 ${remainExtra} 次）` : '返回首页'
      }, rich));
    }
  }

  function executePlayerActionNow(action) {
    const es = st.engineState;
    if (!es || st.screen !== 'game' || es.phase === 'ended') return false;
    if (st.mode === 'room') {
      const mySeat = st.mySeat || 1;
      if (es.turn !== mySeat) return false;
      const roomAct = Object.assign({}, action, { seat: mySeat });

      // 1. Parallel realistic dice roll animation + cloud request
      if (roomAct.type === 'roll') {
        if (es.phase !== 'roll' || st.rollingInFlight) return false;
        const rollStartedAt = Date.now();
        const usedShake = Boolean(st.lastRollViaShake);
        st.lastRollViaShake = false;
        st.rollingInFlight = true;
        st.selectedStar = null;
        st.pointer.dragging = false;
        st.dieAnim = {
          seat: mySeat,
          isMe: true,
          rollerName: '你',
          viaShake: usedShake,
          value: null,
          pending: true,
          startedAt: rollStartedAt,
          rollMs: DICE_TIMING.rollMs,
          settleMs: DICE_TIMING.settleMs,
          holdMs: DICE_TIMING.holdMs,
          seed: (rollStartedAt & 0xff)
        };
        if (audio && typeof audio.roll === 'function') audio.roll();
        else if (audio && typeof audio.select === 'function') audio.select();
        if (Adapter) Adapter.vibrate('light', wxEnv);

        roomSocket.sendAction(roomAct, { silentError: true }).then((res) => {
          st.rollingInFlight = false;
          if (!res || !res.ok) {
            if (st.dieAnim && st.dieAnim.pending && st.dieAnim.startedAt === rollStartedAt) {
              st.dieAnim = null;
            }
            const err = res && res.error;
            if (err && err !== 'version_conflict' && err !== 'not_your_turn') {
              const isNetErr = err === 'cloud_call_failed' || err === 'cloud_call_error' || err === 'cloud_unavailable' || err === 'invalid_cloud_response';
              showToast(isNetErr ? '网络波动，请重试' : formatRoomError(err), 2000);
            }
            return;
          }
          const resVer = Number(res.version || (res.room && res.room.version)) || 0;
          if (resVer > 0) {
            st.syncedVersion = Math.max(st.syncedVersion, resVer);
            st.localRenderedVersion = Math.max(st.localRenderedVersion, resVer);
          }
          if (st.dieAnim && st.dieAnim.pending && st.dieAnim.startedAt === rollStartedAt) {
            const match = res.room && (res.room.match || res.room.matchState);
            const rolledVal = (match && match.rolledValue) || (match && match.stepsLeft) || 1;
            const nowMs = Date.now();
            st.dieAnim.value = rolledVal;
            st.dieAnim.pending = false;
            st.dieAnim.settledAt = Math.max(nowMs, rollStartedAt + (st.dieAnim.rollMs || DICE_TIMING.rollMs));
          }
        }).catch(() => {
          st.rollingInFlight = false;
          if (st.dieAnim && st.dieAnim.pending && st.dieAnim.startedAt === rollStartedAt) {
            st.dieAnim = null;
          }
          showToast('网络波动，请重试', 2000);
        });
        return true;
      }

      // 2. 0ms Optimistic UI for edge drawing + version-aligned silent confirmation
      if (roomAct.type === 'edge') {
        if (es.phase !== 'draw' || es.stepsLeft <= 0) return false;
        if (!Engine.isValidEdge(es, roomAct.a, roomAct.b)) return false;
        if (!st.confirmedRoomMatch) {
          st.confirmedRoomMatch = cloneMatchState(es);
        }
        const out = Engine.applyAction(es, roomAct);
        if (!out || !out.ok) return false;

        const edgeKey = `${Math.min(roomAct.a, roomAct.b)}-${Math.max(roomAct.a, roomAct.b)}`;
        const optimisticVersion = Math.max(st.syncedVersion || 0, st.localRenderedVersion || 0) + 1;
        st.localRenderedVersion = optimisticVersion;
        if (!Array.isArray(st.pendingMoves)) st.pendingMoves = [];
        st.pendingMoves.push({ edgeKey, optimisticVersion });
        st.selectedStar = null;
        st.pointer.dragging = false;
        syncFromEngineState(es, out.events, false);

        roomSocket.sendAction(roomAct, { silentError: true }).then((res) => {
          if (Array.isArray(st.pendingMoves)) {
            st.pendingMoves = st.pendingMoves.filter((pm) => pm.edgeKey !== edgeKey || pm.optimisticVersion !== optimisticVersion);
          }
          if (res && res.ok) {
            // Silently confirm syncedVersion; never roll back or show any sync toast
            const resVer = Number(res.version || (res.room && res.room.version)) || 0;
            if (resVer > 0) {
              st.syncedVersion = Math.max(st.syncedVersion || 0, resVer);
              st.localRenderedVersion = Math.max(st.localRenderedVersion || 0, st.syncedVersion);
            }
            const cloudMatch = res.room && (res.room.match || res.room.matchState);
            if (cloudMatch) {
              st.confirmedRoomMatch = cloneMatchState(cloudMatch);
              if (
                (!st.pendingMoves || st.pendingMoves.length === 0) &&
                st.screen === 'game' &&
                st.mode === 'room' &&
                !matchesLocalRenderedBoard(st.engineState, cloudMatch)
              ) {
                syncFromEngineState(cloudMatch, Array.isArray(res.events) ? res.events : [], false);
              }
            }
            return;
          }

          // Failure or rejection: silently roll back to latest confirmed server snapshot
          st.pendingMoves = [];
          const latestMatch = (res && res.room && (res.room.match || res.room.matchState)) || st.confirmedRoomMatch;
          const latestVer = Number((res && (res.version || res.currentVersion || (res.room && res.room.version))) || st.syncedVersion) || 0;
          if (latestVer > 0) {
            st.syncedVersion = Math.max(st.syncedVersion || 0, latestVer);
            st.localRenderedVersion = st.syncedVersion;
          }
          if (st.screen === 'game' && st.mode === 'room' && latestMatch) {
            st.confirmedRoomMatch = cloneMatchState(latestMatch);
            syncFromEngineState(cloneMatchState(latestMatch), [], true);
          }
          const err = res && res.error;
          if (err === 'version_conflict' || err === 'not_your_turn') {
            if (!res || !res.room) roomSocket.ensureConnected(st.nickname);
            return;
          }
          roomSocket.ensureConnected(st.nickname);
          showToast('网络波动，请重试', 2000);
        }).catch(() => {
          st.pendingMoves = [];
          st.localRenderedVersion = st.syncedVersion || 0;
          if (st.screen === 'game' && st.mode === 'room' && st.confirmedRoomMatch) {
            syncFromEngineState(cloneMatchState(st.confirmedRoomMatch), [], true);
          }
          roomSocket.ensureConnected(st.nickname);
          showToast('网络波动，请重试', 2000);
        });
        return true;
      }

      roomSocket.sendAction(roomAct);
      st.selectedStar = null;
      return true;
    }
    const out = Engine.applyAction(es, action);
    if (!out || !out.ok) return false;
    st.actionLog.push(action);
    st.selectedStar = null;
    syncFromEngineState(es, out.events, false);
    if (es.phase === 'ended') {
      onMatchEnded();
    } else if (es.turn === 2 && st.mode !== 'couple') {
      const wasSkippedRoll = Array.isArray(out.events) && out.events.some(
        (ev) => ev && (ev.type === 'rolled' || ev.type === 'rerolled') && ev.skipped
      );
      scheduleAiTurn(wasSkippedRoll ? (DICE_TIMING.rollMs + DICE_TIMING.settleMs + 420) : undefined);
    }
    return true;
  }

  function applyPlayerAction(action) {
    // Never block player input on background network init when engineState is already ready
    if (st.engineState) {
      return executePlayerActionNow(action);
    }
    if (st.pendingInitPromise) {
      const initP = st.pendingInitPromise;
      return Promise.resolve(initP)
        .catch(() => {})
        .then(() => {
          if (st.pendingInitPromise === initP) st.pendingInitPromise = null;
          return executePlayerActionNow(action);
        });
    }
    return executePlayerActionNow(action);
  }

  async function handleRerollStageTap() {
    const es = st.engineState;
    if (!adManager || adManager.busy || st.mode !== 'streak' || st.stageNum < 3 || st.rerolledInStage >= 1 || st.actionLog.length > 0 || !es) return;
    const adRes = await adManager.showRewardAd('reroll', { stageNum: st.stageNum });
    if (!adRes.success) {
      showToast(adRes.toast || '暂未更换星象');
      return;
    }
    const res = await transport.rerollStreakStage({
      userId: st.userId,
      runId: st.runId,
      adToken: adRes.adToken
    });
    if (res && res.ok && res.data && res.data.seed) {
      st.rerolledInStage = 1;
      st.actionLog = [];
      const nextEs = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: res.data.seed });
      syncFromEngineState(nextEs, [], true);
      showToast('已换上全新星象！');
    }
  }

  async function openLeaderboardModal(type) {
    cleanupKeyboardListeners();
    st.lbType = type === 'friends' ? 'friends' : (type === 'weekly' ? 'weekly' : 'daily');
    st.modal = 'leaderboard';
    if (st.lbType === 'friends') {
      try {
        if (wxEnv && typeof wxEnv.getOpenDataContext === 'function') {
          const openCtx = wxEnv.getOpenDataContext();
          if (openCtx && typeof openCtx.postMessage === 'function') {
            openCtx.postMessage({ type: 'render_friend_rank', isNight: isNightVisual() });
          }
        }
      } catch (_) {}
      return;
    }
    try {
      const board = await transport.fetchLeaderboard(st.lbType, st.userId);
      if (board && Array.isArray(board.top)) st.lbData = board;
    } catch (_) {}
  }

  async function openCollectionModal(tab) {
    st.modal = 'collection';
    if (tab === 'journal' || tab === 'gallery') st.colTab = tab;
    if (!st.colTab) st.colTab = 'gallery';
    if (!st.colThemeId) st.colThemeId = CollectionCatalog.COLLECTION_THEMES[0].id;
    st.journalEntries = loadJournalEntries();
    try {
      const col = await transport.fetchCollection(st.userId);
      if (col) st.collection = col;
    } catch (_) {}
  }

  function openRoomModal(joinCode = null, opts = {}) {
    cleanupKeyboardListeners();
    const roomMode = opts.roomMode || opts.roomKind || (joinCode ? st.roomKind : 'versus') || 'versus';
    const presetKey = opts.presetKey || (roomMode === 'couple' ? 'couple_heart' : 'classic');
    const maxPlayers = 2;
    st.roomKind = roomMode === 'couple' ? 'couple' : 'versus';
    st.roomPresetKey = presetKey;
    st.modal = 'room';
    st.roomExpired = null;
    if (joinCode) {
      const cleanCode = String(joinCode).trim().toUpperCase();
      if (st.roomCode !== cleanCode) {
        st.invitedSeats = {};
        st.knownRoomSeats = {};
        st.roomJoinAnims = {};
      }
      st.roomCode = cleanCode;
      roomSocket.joinRoom(st.roomCode, st.nickname);
    } else {
      const needFresh = !st.roomData || (st.roomData.maxPlayers !== maxPlayers);
      if (needFresh) {
        if (st.roomData) {
          try { roomSocket.leaveRoom(); } catch (_) {}
          st.roomData = null;
        }
        st.invitedSeats = {};
        st.knownRoomSeats = {};
        st.roomJoinAnims = {};
        st.roomCode = String(1000 + Math.floor(Math.random() * 9000));
        roomSocket.createRoom(st.nickname, maxPlayers, presetKey, st.roomKind);
      }
    }
    startRoomSyncTimer();
  }

  const ROOM_ERROR_MESSAGES = {
    invalid_preset: '星局模式配置无效，请重试',
    invalid_client: '玩家身份异常，请重新进入',
    missing_openid: '微信身份获取中，请稍候重试',
    not_in_room: '你当前不在该星局中',
    version_conflict: '',
    cloud_unavailable: '网络波动，请重试',
    unauthorized_client: '联机身份同步中，请稍候重试',
    seat_mismatch: '座位同步中，请重试',
    not_your_turn: '还没轮到你的回合哦',
    invalid_max_players: '星局人数设置无效',
    rooms_full: '当前星局席位已满，请稍后再试',
    room_not_found: '未找到该星局，请检查 4 位局号',
    room_full: '该星局人数已满',
    match_already_started: '对局已开始，无法加入',
    match_in_progress: '对局已在进行中',
    match_not_playing: '当前对局未在进行中',
    room_not_waiting: '对局已开始，无法修改星局设置',
    match_ticket_expired: '匹配已超时，请重新点击匹配',
    start_random_match_failed: '匹配通道繁忙，请稍后重试',
    already_matched: '已匹配成功，正在进入对局',
    not_host: '仅发起人可执行此操作',
    not_enough_players: '至少需要 2 位玩家才能开始',
    cannot_evict_human: '无法减少人数，请先等待玩家离开'
  };

  const THEME_ASSET_KEYS = {
    spring_kite: 'colSpringKite',
    summer_firefly: 'colSummerFirefly',
    autumn_wheat: 'colAutumnWheat',
    winter_hearth: 'colWinterHearth',
    seaside_beacon: 'colLighthouse',
    cloud_cat: 'colCloudCat'
  };

  function drawThemeBackdrop(ctx, box, theme, isNight, opts = {}) {
    if (!theme || !box) return;
    const radius = opts.radius ?? 14;
    const assetKey = THEME_ASSET_KEYS[theme.id];
    const artImg = assetKey ? assets.get(assetKey) : null;
    const washRgb = theme.washRgb || '217, 167, 90';
    const { x, y, w, h } = box;

    ctx.save();
    wxUi.roundRectPath(ctx, x, y, w, h, radius);
    ctx.clip();

    if (artImg) {
      ctx.globalAlpha = opts.imgAlpha ?? (isNight ? 0.55 : 0.88);
      const iw = artImg.naturalWidth || artImg.width || w;
      const ih = artImg.naturalHeight || artImg.height || h;
      const scale = Math.max(w / iw, h / ih);
      const dw = iw * scale;
      const dh = ih * scale;
      ctx.drawImage(artImg, x + (w - dw) / 2, y + (h - dh) / 2, dw, dh);
    } else if (theme.id === 'spring_kite') {
      // 清新水彩风：暖鹅黄到天青渐变 + 青绿远山 + 手工纸鸢与飘带
      ctx.globalAlpha = opts.imgAlpha ?? (isNight ? 0.65 : 0.92);
      const sky = ctx.createLinearGradient(x, y, x, y + h);
      if (isNight) {
        sky.addColorStop(0, '#1B2D38');
        sky.addColorStop(0.55, '#273D3C');
        sky.addColorStop(1, '#3B4A38');
      } else {
        sky.addColorStop(0, '#CFE4EB');
        sky.addColorStop(0.45, '#EBF3E4');
        sky.addColorStop(0.8, '#FBF3D5');
        sky.addColorStop(1, '#DCE8C8');
      }
      ctx.fillStyle = sky;
      ctx.fillRect(x, y, w, h);

      // Soft sunlit watercolor clouds
      ctx.fillStyle = isNight ? 'rgba(220,235,230,0.08)' : 'rgba(255,252,244,0.65)';
      ctx.beginPath();
      ctx.arc(x + w * 0.22, y + h * 0.24, w * 0.16, 0, Math.PI * 2);
      ctx.arc(x + w * 0.34, y + h * 0.22, w * 0.13, 0, Math.PI * 2);
      ctx.arc(x + w * 0.72, y + h * 0.30, w * 0.14, 0, Math.PI * 2);
      ctx.fill();

      // Rolling spring hills
      ctx.fillStyle = isNight ? 'rgba(65,104,78,0.45)' : 'rgba(154,191,134,0.52)';
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.quadraticCurveTo(x + w * 0.32, y + h * 0.74, x + w * 0.68, y + h * 0.86);
      ctx.quadraticCurveTo(x + w * 0.88, y + h * 0.92, x + w, y + h * 0.82);
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fill();

      ctx.fillStyle = isNight ? 'rgba(88,128,92,0.5)' : 'rgba(182,208,144,0.65)';
      ctx.beginPath();
      ctx.moveTo(x, y + h);
      ctx.quadraticCurveTo(x + w * 0.55, y + h * 0.88, x + w, y + h * 0.78);
      ctx.lineTo(x + w, y + h);
      ctx.closePath();
      ctx.fill();

      // Delicate paper kite + ribbon tail
      const kx = x + w * 0.78;
      const ky = y + h * 0.64;
      const ks = Math.min(w, h) * 0.065;
      ctx.strokeStyle = isNight ? 'rgba(244,232,193,0.45)' : 'rgba(166,124,78,0.55)';
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(kx, ky + ks);
      ctx.bezierCurveTo(kx - ks * 1.4, ky + ks * 2.4, kx - ks * 0.4, ky + ks * 3.6, kx - ks * 2.2, ky + ks * 4.6);
      ctx.stroke();

      ctx.fillStyle = '#E58A6C';
      ctx.beginPath();
      ctx.moveTo(kx, ky - ks);
      ctx.lineTo(kx + ks * 0.75, ky);
      ctx.lineTo(kx, ky + ks * 1.1);
      ctx.lineTo(kx - ks * 0.75, ky);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#FFF7E8';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(kx, ky - ks);
      ctx.lineTo(kx, ky + ks * 1.1);
      ctx.moveTo(kx - ks * 0.75, ky);
      ctx.lineTo(kx + ks * 0.75, ky);
      ctx.stroke();
    } else if (theme.id === 'summer_firefly') {
      // 吉卜力静谧夜色水粉风：深林青墨渐变 + 静谧湖面 + 芦苇剪影 + 金色萤火虫
      ctx.globalAlpha = opts.imgAlpha ?? (isNight ? 0.72 : 0.90);
      const sky = ctx.createLinearGradient(x, y, x, y + h);
      sky.addColorStop(0, '#132428');
      sky.addColorStop(0.55, '#1F3B3A');
      sky.addColorStop(0.82, '#2F5246');
      sky.addColorStop(1, '#1A302E');
      ctx.fillStyle = sky;
      ctx.fillRect(x, y, w, h);

      // Misty lake reflection band
      const lake = ctx.createLinearGradient(x, y + h * 0.78, x, y + h);
      lake.addColorStop(0, 'rgba(155,202,180,0.22)');
      lake.addColorStop(1, 'rgba(18,36,38,0.55)');
      ctx.fillStyle = lake;
      ctx.fillRect(x, y + h * 0.78, w, h * 0.22);

      // Reeds along bottom edges
      ctx.strokeStyle = 'rgba(12,26,24,0.72)';
      ctx.lineWidth = 1.6;
      const reedXs = [0.08, 0.12, 0.16, 0.82, 0.87, 0.92];
      reedXs.forEach((rx, idx) => {
        const bx = x + w * rx;
        const bh = h * (0.14 + (idx % 3) * 0.045);
        ctx.beginPath();
        ctx.moveTo(bx, y + h);
        ctx.quadraticCurveTo(bx + (idx % 2 ? 6 : -6), y + h - bh * 0.6, bx + (idx % 2 ? 10 : -8), y + h - bh);
        ctx.stroke();
      });

      // Warm golden firefly glows
      const fireflies = [
        [0.18, 0.72, 9], [0.28, 0.82, 7], [0.46, 0.76, 8],
        [0.68, 0.70, 10], [0.80, 0.80, 8], [0.74, 0.60, 6]
      ];
      fireflies.forEach(([fx, fy, fr]) => {
        const cxF = x + w * fx;
        const cyF = y + h * fy;
        const g = ctx.createRadialGradient(cxF, cyF, 0.5, cxF, cyF, fr);
        g.addColorStop(0, 'rgba(255,244,178,0.95)');
        g.addColorStop(0.4, 'rgba(232,210,118,0.45)');
        g.addColorStop(1, 'rgba(232,210,118,0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cxF, cyF, fr, 0, Math.PI * 2);
        ctx.fill();
      });
    } else if (theme.id === 'cloud_cat') {
      // 梦幻粉紫绘本剪纸风：丁香紫樱粉暮空 + 弯月 + 棉花糖云海 + 云端蜷缩小猫
      ctx.globalAlpha = opts.imgAlpha ?? (isNight ? 0.68 : 0.92);
      const sky = ctx.createLinearGradient(x, y, x, y + h);
      if (isNight) {
        sky.addColorStop(0, '#231E38');
        sky.addColorStop(0.55, '#3B2F52');
        sky.addColorStop(1, '#584468');
      } else {
        sky.addColorStop(0, '#D7CEE8');
        sky.addColorStop(0.5, '#EADCEB');
        sky.addColorStop(0.85, '#F8E7EB');
        sky.addColorStop(1, '#F3E6F2');
      }
      ctx.fillStyle = sky;
      ctx.fillRect(x, y, w, h);

      // Crescent moon (top-left)
      const mx = x + w * 0.18;
      const my = y + h * 0.20;
      const mr = Math.min(w, h) * 0.055;
      ctx.fillStyle = isNight ? '#F8E6B8' : '#FFF8DC';
      ctx.beginPath();
      ctx.arc(mx, my, mr, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isNight ? '#28223E' : '#DFD5EC';
      ctx.beginPath();
      ctx.arc(mx + mr * 0.42, my - mr * 0.18, mr * 0.85, 0, Math.PI * 2);
      ctx.fill();

      // Fluffy layered marshmallow clouds at bottom
      ctx.fillStyle = isNight ? 'rgba(230,218,242,0.22)' : 'rgba(255,250,254,0.88)';
      const clouds = [
        [0.10, 0.92, 0.18], [0.28, 0.90, 0.20], [0.50, 0.93, 0.22],
        [0.72, 0.88, 0.21], [0.90, 0.91, 0.18]
      ];
      ctx.beginPath();
      clouds.forEach(([cxC, cyC, cr]) => {
        ctx.moveTo(x + w * cxC + w * cr, y + h * cyC);
        ctx.arc(x + w * cxC, y + h * cyC, w * cr, 0, Math.PI * 2);
      });
      ctx.fill();

      // Cozy curled-up cat silhouette on lower-right cloud
      const catX = x + w * 0.74;
      const catY = y + h * 0.77;
      const catR = Math.min(w, h) * 0.055;
      ctx.fillStyle = isNight ? '#1C182B' : '#6A5B7B';
      // Body
      ctx.beginPath();
      ctx.ellipse(catX, catY, catR * 1.35, catR * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();
      // Head
      ctx.beginPath();
      ctx.arc(catX - catR * 0.95, catY - catR * 0.35, catR * 0.62, 0, Math.PI * 2);
      ctx.fill();
      // Ears
      ctx.beginPath();
      ctx.moveTo(catX - catR * 1.42, catY - catR * 0.65);
      ctx.lineTo(catX - catR * 1.25, catY - catR * 1.22);
      ctx.lineTo(catX - catR * 0.92, catY - catR * 0.82);
      ctx.moveTo(catX - catR * 0.92, catY - catR * 0.82);
      ctx.lineTo(catX - catR * 0.62, catY - catR * 1.22);
      ctx.lineTo(catX - catR * 0.45, catY - catR * 0.62);
      ctx.fill();
      // Curled tail
      ctx.strokeStyle = isNight ? '#1C182B' : '#6A5B7B';
      ctx.lineWidth = Math.max(2.2, catR * 0.28);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(catX + catR * 1.1, catY + catR * 0.25);
      ctx.quadraticCurveTo(catX + catR * 1.9, catY - catR * 0.1, catX + catR * 1.45, catY - catR * 0.65);
      ctx.stroke();
    } else {
      const grad = ctx.createLinearGradient(x, y, x, y + h);
      const a = opts.washAlpha ?? 0.42;
      if (isNight) {
        grad.addColorStop(0, `rgba(${washRgb}, ${Math.min(0.65, a + 0.14)})`);
        grad.addColorStop(0.6, theme.nightPaperHex || '#1D252E');
        grad.addColorStop(1, `rgba(${washRgb}, ${Math.max(0.18, a - 0.1)})`);
      } else {
        grad.addColorStop(0, `rgba(${washRgb}, ${Math.min(0.55, a + 0.08)})`);
        grad.addColorStop(0.55, theme.boardPaperHex || '#FBF7EA');
        grad.addColorStop(1, `rgba(${washRgb}, ${Math.min(0.45, a)})`);
      }
      ctx.fillStyle = grad;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();

    if (opts.border) {
      ctx.save();
      wxUi.roundRectPath(ctx, x, y, w, h, radius);
      ctx.strokeStyle = `rgba(${washRgb}, ${isNight ? 0.35 : 0.45})`;
      ctx.lineWidth = 1.25;
      ctx.stroke();
      ctx.restore();
    }
  }

  function formatRoomError(code) {
    const key = String(code || '').trim();
    if (Object.prototype.hasOwnProperty.call(ROOM_ERROR_MESSAGES, key)) {
      return ROOM_ERROR_MESSAGES[key];
    }
    return key || '网络波动，请重试';
  }

  function handleJoinRoomByCodeTap() {
    if (!wxEnv || typeof wxEnv.showModal !== 'function') return;
    wxEnv.showModal({
      title: '加入好友星局',
      content: '',
      editable: true,
      placeholderText: '请输入 4 位数字局号',
      success: (res) => {
        if (!res || !res.confirm) return;
        const code = String(res.content || '').replace(/\s+/g, '');
        if (!/^\d{4}$/.test(code)) {
          showToast('请输入 4 位数字局号');
          return;
        }
        openRoomModal(code);
        showToast(`正在加入星局 #${code}…`);
      }
    });
  }

  const CLIENT_BLOCKED_NICKNAME_RE = /(色情|黄片|约炮|裸聊|嫖娼|赌博|博彩|六合彩|时时彩|赌场|网赌|办证|发票|代孕|迷药|冰毒|海洛因|大麻|枪支|炸药|邪教|法轮功|翻墙|梯子|vpn|代考|作弊器|外挂|习近平|共产党|台独|港独|藏独|疆独|反共|六四|天安门)/i;

  function showSecurityRejectAlert(msg) {
    const text = String(msg || '昵称包含敏感或不适当内容，请修改后重试');
    showToast(text, 3000);
    if (wxEnv && typeof wxEnv.showModal === 'function') {
      try {
        wxEnv.showModal({
          title: '昵称未通过审核',
          content: text,
          showCancel: false,
          confirmText: '知道了'
        });
        return;
      } catch (_) {}
    }
    if (wxEnv && typeof wxEnv.showToast === 'function') {
      try {
        wxEnv.showToast({ title: text.slice(0, 20), icon: 'none', duration: 2600 });
      } catch (_) {}
    }
  }

  const DEFAULT_PLACEHOLDER_NICK_RE = /^(微信用户|星旅人\d*|星旅[·•].+)$/;

  function isValidWeChatNickname(name) {
    const clean = String(name || '').trim();
    if (!clean) return false;
    return !DEFAULT_PLACEHOLDER_NICK_RE.test(clean);
  }

  async function applyResolvedNickname(rawName, opts = {}) {
    const clean = String(rawName || '').trim().slice(0, 12);
    if (!clean) return false;
    if (CLIENT_BLOCKED_NICKNAME_RE.test(clean)) {
      if (!opts.silent) showSecurityRejectAlert('昵称包含违规敏感词，请修改后重试');
      return false;
    }
    try {
      const up = await transport.updateNickname(st.userId, clean);
      if (!up || !up.ok) {
        if (!opts.silent) showSecurityRejectAlert((up && up.message) || '昵称包含敏感或不适当内容，请修改后重试');
        return false;
      }
      st.nickname = (up.user && up.user.nickname) ? up.user.nickname : clean;
    } catch (_) {
      if (!opts.silent) showSecurityRejectAlert('内容安全校验未通过，请稍后重试');
      return false;
    }
    if (Adapter) Adapter.setNickname(st.nickname, storage);
    if (st.roomData || st.roomCode) {
      roomSocket.updateName(st.nickname);
    }
    if (!opts.silent) {
      showToast(`已同步昵称：${st.nickname}`);
    }
    if (st.modal === 'leaderboard') {
      openLeaderboardModal(st.lbType);
    }
    return true;
  }

  function trySilentWeChatNickname() {
    if (!wxEnv || typeof wxEnv.getSetting !== 'function' || typeof wxEnv.getUserInfo !== 'function') return;
    try {
      wxEnv.getSetting({
        success: (res) => {
          if (!res || !res.authSetting || !res.authSetting['scope.userInfo']) return;
          wxEnv.getUserInfo({
            lang: 'zh_CN',
            success: (info) => {
              const nick = info && info.userInfo && info.userInfo.nickName;
              if (isValidWeChatNickname(nick) && nick !== st.nickname) {
                applyResolvedNickname(nick, { silent: true });
              }
            }
          });
        }
      });
    } catch (_) {}
  }

  let wxUserInfoBtn = null;
  let wxUserInfoBtnRect = null;
  let wxUserInfoBtnMeta = null;
  let desiredWxAuthRect = null;

  function destroyWxUserInfoButton() {
    if (wxUserInfoBtn) {
      try {
        if (typeof wxUserInfoBtn.hide === 'function') wxUserInfoBtn.hide();
        if (typeof wxUserInfoBtn.destroy === 'function') wxUserInfoBtn.destroy();
      } catch (_) {}
      wxUserInfoBtn = null;
      wxUserInfoBtnRect = null;
      wxUserInfoBtnMeta = null;
    }
  }

  function syncWxUserInfoButton(spec) {
    if (!spec || !wxEnv || typeof wxEnv.createUserInfoButton !== 'function') {
      destroyWxUserInfoButton();
      return;
    }
    const r = {
      left: Math.round(spec.left),
      top: Math.round(spec.top),
      width: Math.round(spec.width),
      height: Math.round(spec.height)
    };
    const meta = {
      tag: spec.tag || 'default',
      fallbackToEdit: spec.fallbackToEdit !== false,
      onAfterTap: typeof spec.onAfterTap === 'function' ? spec.onAfterTap : null
    };
    if (
      wxUserInfoBtn &&
      wxUserInfoBtnRect &&
      wxUserInfoBtnMeta &&
      wxUserInfoBtnMeta.tag === meta.tag &&
      Math.abs(wxUserInfoBtnRect.left - r.left) <= 2 &&
      Math.abs(wxUserInfoBtnRect.top - r.top) <= 2 &&
      Math.abs(wxUserInfoBtnRect.width - r.width) <= 2 &&
      Math.abs(wxUserInfoBtnRect.height - r.height) <= 2
    ) {
      wxUserInfoBtnMeta = meta;
      return;
    }
    destroyWxUserInfoButton();
    try {
      const btn = wxEnv.createUserInfoButton({
        type: 'text',
        text: '',
        withCredentials: false,
        lang: 'zh_CN',
        style: {
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          backgroundColor: 'rgba(0,0,0,0)',
          borderColor: 'rgba(0,0,0,0)',
          borderWidth: 0,
          color: 'rgba(0,0,0,0)',
          fontSize: 12,
          textAlign: 'center',
          lineHeight: r.height
        }
      });
      if (!btn) return;
      wxUserInfoBtn = btn;
      wxUserInfoBtnRect = r;
      wxUserInfoBtnMeta = meta;
      if (typeof btn.onTap === 'function') {
        btn.onTap((res) => {
          const activeMeta = wxUserInfoBtnMeta || meta;
          audio.select();
          const nick = res && res.userInfo && res.userInfo.nickName;
          const gotAnonWx = Boolean(res && res.userInfo && String(nick || '').trim() === '微信用户');
          if (isValidWeChatNickname(nick)) {
            st.wxAuthDeclined = false;
            destroyWxUserInfoButton();
            Promise.resolve(applyResolvedNickname(nick)).finally(() => {
              if (activeMeta && typeof activeMeta.onAfterTap === 'function') activeMeta.onAfterTap(true);
            });
          } else {
            st.wxAuthDeclined = true;
            destroyWxUserInfoButton();
            if (activeMeta && typeof activeMeta.onAfterTap === 'function') {
              activeMeta.onAfterTap(false);
            }
            if (!activeMeta || activeMeta.fallbackToEdit) {
              showToast(gotAnonWx ? '微信未返回昵称，可手动输入观星名～' : '可手动输入你的观星昵称～');
              handleNicknameEditTap();
            }
          }
        });
      }
      if (typeof btn.show === 'function') btn.show();
    } catch (_) {
      destroyWxUserInfoButton();
    }
  }

  let keyboardCleanup = null;

  function cleanupKeyboardListeners() {
    if (typeof keyboardCleanup === 'function') {
      try { keyboardCleanup(); } catch (_) {}
      keyboardCleanup = null;
    }
  }

  async function submitEditedNickname(rawValue) {
    const clean = String(rawValue || '').trim().slice(0, 12);
    if (!clean) return;
    if (CLIENT_BLOCKED_NICKNAME_RE.test(clean)) {
      showSecurityRejectAlert('昵称包含违规敏感词，请修改后重试');
      return;
    }
    const up = await transport.updateNickname(st.userId, clean);
    if (!up || !up.ok) {
      showSecurityRejectAlert((up && up.message) || '昵称包含敏感或不适当内容，请修改后重试');
      return;
    }
    if (up.user && up.user.nickname) {
      st.nickname = up.user.nickname;
    } else {
      st.nickname = clean;
    }
    if (Adapter) Adapter.setNickname(st.nickname, storage);
    if (st.roomData || st.roomCode) {
      roomSocket.updateName(st.nickname);
    }
    showToast('观星昵称已更新');
    if (st.modal === 'leaderboard') openLeaderboardModal(st.lbType);
  }

  function handleNicknameEditTap() {
    if (!wxEnv) return;
    if (typeof wxEnv.showKeyboard === 'function' && typeof wxEnv.onKeyboardConfirm === 'function') {
      cleanupKeyboardListeners();
      let settled = false;
      const initialDraft = isValidWeChatNickname(st.nickname) ? st.nickname : '';
      st.editingNickname = { active: true, draft: initialDraft };
      const finish = (val, shouldSave) => {
        if (settled) return;
        settled = true;
        st.editingNickname = null;
        cleanupKeyboardListeners();
        if (typeof wxEnv.hideKeyboard === 'function') {
          try { wxEnv.hideKeyboard(); } catch (_) {}
        }
        if (shouldSave) {
          submitEditedNickname(val);
        }
      };
      const onInput = (res) => {
        if (st.editingNickname && res && typeof res.value === 'string') {
          st.editingNickname.draft = res.value.slice(0, 12);
        }
      };
      const onConfirm = (res) => finish(res && res.value, true);
      const onComplete = () => finish('', false);
      keyboardCleanup = () => {
        st.editingNickname = null;
        if (typeof wxEnv.offKeyboardInput === 'function') wxEnv.offKeyboardInput(onInput);
        if (typeof wxEnv.offKeyboardConfirm === 'function') wxEnv.offKeyboardConfirm(onConfirm);
        if (typeof wxEnv.offKeyboardComplete === 'function') wxEnv.offKeyboardComplete(onComplete);
      };
      if (typeof wxEnv.onKeyboardInput === 'function') {
        wxEnv.onKeyboardInput(onInput);
      }
      wxEnv.onKeyboardConfirm(onConfirm);
      if (typeof wxEnv.onKeyboardComplete === 'function') {
        wxEnv.onKeyboardComplete(onComplete);
      }
      try {
        wxEnv.showKeyboard({
          defaultValue: initialDraft,
          maxLength: 12,
          multiple: false,
          confirmHold: false,
          confirmType: 'done'
        });
        return;
      } catch (_) {
        cleanupKeyboardListeners();
      }
    }
    if (typeof wxEnv.showModal !== 'function') return;
    wxEnv.showModal({
      title: '修改观星昵称',
      content: isValidWeChatNickname(st.nickname) ? st.nickname : '',
      editable: true,
      placeholderText: '输入 1-12 字观星昵称',
      success: (res) => {
        if (!res || !res.confirm || !res.content) return;
        submitEditedNickname(res.content);
      }
    });
  }

  // Precomputed deterministic ambient dust motes for home screen (zero per-frame allocations)
  const HOME_DUST_MOTES = [
    { x: 0.12, y: 0.18, r: 1.5, ph: 0.4, sx: 6, sy: 5, sp: 0.00042 },
    { x: 0.84, y: 0.16, r: 1.8, ph: 1.7, sx: 7, sy: 6, sp: 0.00038 },
    { x: 0.24, y: 0.36, r: 1.3, ph: 2.9, sx: 5, sy: 7, sp: 0.00046 },
    { x: 0.78, y: 0.32, r: 1.6, ph: 4.1, sx: 6, sy: 5, sp: 0.00036 },
    { x: 0.15, y: 0.52, r: 1.4, ph: 0.9, sx: 7, sy: 6, sp: 0.00044 },
    { x: 0.88, y: 0.48, r: 1.7, ph: 2.3, sx: 6, sy: 7, sp: 0.00040 },
    { x: 0.32, y: 0.14, r: 1.2, ph: 3.5, sx: 5, sy: 4, sp: 0.00050 },
    { x: 0.66, y: 0.22, r: 1.4, ph: 5.0, sx: 6, sy: 5, sp: 0.00037 },
    { x: 0.20, y: 0.68, r: 1.5, ph: 1.2, sx: 7, sy: 6, sp: 0.00043 },
    { x: 0.82, y: 0.64, r: 1.3, ph: 3.8, sx: 5, sy: 6, sp: 0.00045 }
  ];

  function drawLayeredMetric(ctx, runs, x, y, align = 'left') {
    if (!Array.isArray(runs) || !runs.length) return;
    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let totalW = 0;
    const widths = new Array(runs.length);
    for (let i = 0; i < runs.length; i++) {
      ctx.font = runs[i].font;
      const w = typeof ctx.measureText === 'function' ? ctx.measureText(runs[i].text).width : runs[i].text.length * 10;
      widths[i] = w;
      totalW += w + (runs[i].gap || 0);
    }
    let cursorX = align === 'center' ? (x - totalW / 2) : (align === 'right' ? (x - totalW) : x);
    for (let i = 0; i < runs.length; i++) {
      const r = runs[i];
      ctx.font = r.font;
      ctx.fillStyle = r.color;
      ctx.fillText(r.text, cursorX, y + (r.dy || 0));
      cursorX += widths[i] + (r.gap || 0);
    }
    ctx.restore();
  }

  // Serene luminous celestial star (soft aura + razor-fine 4-point flare + bright core, zero cartoon face)
  function drawCelestialStar(ctx, x, y, r, opts = {}) {
    const rgb = opts.rgb || '242, 224, 174';
    const selected = Boolean(opts.selected);
    const dim = Boolean(opts.dim);
    const now = opts.now || Date.now();
    const phase = opts.phase || 0;
    const pulse = 0.5 + 0.5 * Math.sin(now * 0.0024 + phase);
    const alpha = dim ? 0.26 : (selected ? 1.0 : (0.86 + pulse * 0.14));

    ctx.save();
    ctx.globalAlpha = alpha;

    // Soft starlight bloom
    const haloR = r * (selected ? 2.4 : 1.85);
    const halo = ctx.createRadialGradient(x, y, 0.5, x, y, haloR);
    halo.addColorStop(0, `rgba(${rgb}, ${selected ? 0.52 : 0.34})`);
    halo.addColorStop(0.45, `rgba(${rgb}, ${selected ? 0.18 : 0.10})`);
    halo.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(x, y, haloR, 0, Math.PI * 2);
    ctx.fill();

    // Fine 4-point celestial star flare
    const flare = r * (selected ? 1.35 : (0.98 + pulse * 0.12));
    const waist = Math.max(1.4, r * 0.18);
    ctx.fillStyle = `rgba(${rgb}, 0.94)`;
    ctx.beginPath();
    ctx.moveTo(x, y - flare);
    ctx.quadraticCurveTo(x + waist * 0.45, y - waist * 0.45, x + flare * 0.88, y);
    ctx.quadraticCurveTo(x + waist * 0.45, y + waist * 0.45, x, y + flare);
    ctx.quadraticCurveTo(x - waist * 0.45, y + waist * 0.45, x - flare * 0.88, y);
    ctx.quadraticCurveTo(x - waist * 0.45, y - waist * 0.45, x, y - flare);
    ctx.closePath();
    ctx.fill();

    // Crisp luminous white-ivory core
    ctx.fillStyle = '#FFFDF6';
    ctx.beginPath();
    ctx.arc(x, y, Math.max(2.0, r * 0.26), 0, Math.PI * 2);
    ctx.fill();

    if (selected) {
      ctx.strokeStyle = `rgba(${rgb}, 0.78)`;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.48, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawSoftUnlitStar(ctx, x, y, r, colorRgb, opts = {}) {
    const isNight = Boolean(opts.isNight);
    const isSelected = Boolean(opts.selected);
    const isDim = Boolean(opts.dim);
    const now = opts.now || 0;
    const phase = opts.phase || 0;
    const pulse = 1 + 0.035 * Math.sin(now * 0.0024 + phase);
    const rad = Math.max(4, r * (isSelected ? 1.15 : pulse));

    ctx.save();
    if (isDim) ctx.globalAlpha = 0.36;
    ctx.translate(x, y);

    // Soft diffused halo for unlit/special star mote
    const halo = ctx.createRadialGradient(0, 0, rad * 0.15, 0, 0, rad * (isSelected ? 1.75 : 1.35));
    halo.addColorStop(0, `rgba(${colorRgb}, ${isSelected ? 0.36 : (isNight ? 0.24 : 0.18)})`);
    halo.addColorStop(1, `rgba(${colorRgb}, 0)`);
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, rad * (isSelected ? 1.75 : 1.35), 0, Math.PI * 2);
    ctx.fill();

    // Soft translucent hollow 5-petal watercolor star outline
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 === 0 ? rad : rad * 0.52;
      const px = Math.cos(a) * rr;
      const py = Math.sin(a) * rr;
      if (k === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = `rgba(${colorRgb}, ${isSelected ? 0.42 : (isNight ? 0.20 : 0.18)})`;
    ctx.fill();
    ctx.lineWidth = isSelected ? 1.6 : 1.25;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(${colorRgb}, ${isSelected ? 0.92 : (isNight ? 0.72 : 0.62)})`;
    ctx.stroke();

    // Delicate luminous center spark
    ctx.fillStyle = isNight ? 'rgba(255, 246, 218, 0.78)' : `rgba(${colorRgb}, 0.72)`;
    ctx.beginPath();
    ctx.arc(0, 0, Math.max(1.8, rad * 0.16), 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawBoardCelestialWatermark(ctx, isNight, isCouple) {
    const cx = 180;
    const cy = 240;
    const strokeCol = isNight
      ? 'rgba(244, 232, 193, 0.10)'
      : (isCouple ? 'rgba(186, 126, 138, 0.10)' : 'rgba(136, 118, 98, 0.09)');
    const tickCol = isNight
      ? 'rgba(244, 232, 193, 0.12)'
      : (isCouple ? 'rgba(186, 126, 138, 0.11)' : 'rgba(136, 118, 98, 0.10)');

    ctx.save();
    ctx.strokeStyle = strokeCol;
    ctx.lineWidth = 1;
    // Outer faint dashed orbital ring
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.arc(cx, cy, 152, 0, Math.PI * 2);
    ctx.stroke();

    // Inner eccentric tilted star-orbit arc
    ctx.setLineDash([2.5, 5.5]);
    ctx.beginPath();
    ctx.arc(cx + 8, cy - 6, 98, 0, Math.PI * 2);
    ctx.stroke();
    ctx.setLineDash([]);

    // 4 subtle cardinal compass ticks
    ctx.strokeStyle = tickCol;
    ctx.lineWidth = 1;
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * 146, cy + Math.sin(a) * 146);
      ctx.lineTo(cx + Math.cos(a) * 158, cy + Math.sin(a) * 158);
      ctx.stroke();
    }
    ctx.restore();
  }

  function drawTelescopeEmptyIllustration(ctx, cx, cy, now) {
    ctx.save();
    // 3 faint unlit dashed stars above
    const starPts = [
      { x: cx - 34, y: cy - 34, r: 9 },
      { x: cx + 2, y: cy - 48, r: 11 },
      { x: cx + 38, y: cy - 28, r: 8.5 }
    ];
    ctx.strokeStyle = 'rgba(148, 134, 118, 0.34)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(starPts[0].x, starPts[0].y);
    ctx.lineTo(starPts[1].x, starPts[1].y);
    ctx.lineTo(starPts[2].x, starPts[2].y);
    ctx.stroke();
    ctx.setLineDash([]);

    for (let i = 0; i < starPts.length; i++) {
      const sp = starPts[i];
      const bob = Math.sin(now * 0.002 + i * 1.4) * 1.5;
      wxUi.drawDashedStar(ctx, sp.x, sp.y + bob, sp.r, false, '');
    }

    // Minimalist hand-drawn brass/charcoal telescope line-art
    ctx.translate(cx, cy + 12);
    ctx.strokeStyle = 'rgba(116, 104, 92, 0.65)';
    ctx.lineWidth = 1.6;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Tripod legs
    ctx.beginPath();
    ctx.moveTo(0, 4);
    ctx.lineTo(-14, 28);
    ctx.moveTo(0, 4);
    ctx.lineTo(14, 28);
    ctx.moveTo(0, 4);
    ctx.lineTo(0, 26);
    ctx.stroke();

    // Tilted telescope barrel pointing up-right toward the stars
    ctx.save();
    ctx.rotate(-0.46);
    wxUi.roundRectPath(ctx, -18, -5.5, 36, 11, 4);
    ctx.fillStyle = 'rgba(244, 234, 214, 0.85)';
    ctx.fill();
    ctx.stroke();
    // Eyepiece & lens cap rings
    ctx.beginPath();
    ctx.moveTo(11, -5.5);
    ctx.lineTo(11, 5.5);
    ctx.moveTo(-11, -5.5);
    ctx.lineTo(-11, 5.5);
    ctx.stroke();
    ctx.restore();
    ctx.restore();
  }

  function renderHome(now) {
    const menuBottom = cachedMenuBottom;

    // 0. Subtle 60fps ambient layer: quiet lighthouse breath (bottom-left headland) & sparse drifting stardust
    ctx.save();
    const lighthouseCycle = 0.5 + 0.5 * Math.sin(now * 0.0014);
    const lhX = viewW * 0.245;
    const lhY = viewH * 0.768;
    const lhRad = 28 + lighthouseCycle * 12;
    const lhGlow = ctx.createRadialGradient(lhX, lhY, 1, lhX, lhY, lhRad);
    lhGlow.addColorStop(0, `rgba(255, 230, 162, ${(0.28 + lighthouseCycle * 0.20).toFixed(3)})`);
    lhGlow.addColorStop(0.5, `rgba(240, 202, 124, ${(0.10 + lighthouseCycle * 0.08).toFixed(3)})`);
    lhGlow.addColorStop(1, 'rgba(240, 202, 124, 0)');
    ctx.fillStyle = lhGlow;
    ctx.beginPath();
    ctx.arc(lhX, lhY, lhRad, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < HOME_DUST_MOTES.length; i++) {
      const m = HOME_DUST_MOTES[i];
      const mx = viewW * m.x + Math.sin(now * m.sp * 0.7 + m.ph) * (m.sx * 0.6);
      const my = viewH * m.y + Math.cos(now * m.sp * 0.6 + m.ph) * (m.sy * 0.6);
      const ma = 0.12 + 0.20 * (0.5 + 0.5 * Math.sin(now * 0.0012 + m.ph * 1.7));
      ctx.fillStyle = `rgba(236, 224, 192, ${ma.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx, my, Math.min(1.35, m.r * 0.8), 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 1. Top-left whisper-quiet monochrome vector line icons (zero pasted colorful PNGs, >=48px hit targets)
    const rowCenterY = Math.max(safeTop + 22, menuBottom - 16);
    const homeEntries = [
      {
        id: 'home_lb',
        key: 'iconRank',
        label: '星光榜',
        cx: 38,
        color: 'rgba(236, 214, 164, 0.86)',
        onTap: () => { audio.select(); openLeaderboardModal('daily'); }
      },
      {
        id: 'home_col',
        key: 'iconJournal',
        label: '手账',
        cx: 94,
        color: 'rgba(228, 232, 240, 0.76)',
        onTap: () => { audio.select(); openCollectionModal(); }
      },
      {
        id: 'home_sound',
        key: audio.enabled ? 'iconSoundOn' : 'iconSoundOff',
        label: audio.enabled ? '音效' : '静音',
        cx: 146,
        color: 'rgba(228, 232, 240, 0.76)',
        onTap: () => { audio.enabled = !audio.enabled; if (audio.enabled) audio.select(); }
      }
    ];

    for (let i = 0; i < homeEntries.length; i++) {
      const item = homeEntries[i];
      wxUi.drawFallbackIcon(ctx, item.key, item.cx, rowCenterY - 6, 16, { isNight: true, color: item.color });
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(228, 232, 240, 0.68)';
      ctx.font = wxFont.font(11.5, 400);
      ctx.fillText(item.label, item.cx, rowCenterY + 14);
      ctx.restore();
      hits.addRect(item.id, item.cx - 24, rowCenterY - 22, 48, 48, item.onTap);
      if (item.id === 'home_lb' && !st.modal && !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined) {
        desiredWxAuthRect = {
          tag: 'home_lb',
          left: item.cx - 24,
          top: rowCenterY - 22,
          width: 48,
          height: 48,
          fallbackToEdit: false,
          onAfterTap: () => { openLeaderboardModal('daily'); }
        };
      }
    }

    // 2. Sculptural quiet centerpiece in pure deep-blue sky: 3 luminous celestial stars & gossamer gold threads
    const cx = viewW / 2;
    const constCy = Math.round(viewH * 0.242);
    const floatTop = Math.sin(now * 0.0011 + 0.2) * 2.0;
    const floatLeft = Math.sin(now * 0.0011 + 1.8) * 1.7;
    const floatRight = Math.sin(now * 0.0011 + 3.4) * 1.9;
    const sTop = { x: cx + 18, y: constCy - 44 + floatTop };
    const sLeft = { x: cx - 50, y: constCy + 16 + floatLeft };
    const sRight = { x: cx + 46, y: constCy + 34 + floatRight };

    ctx.save();
    // Whisper-thin translucent nebula wash inside the triangle
    const activeHomeTheme = getActiveCollectionTheme();
    const washRgb = (activeHomeTheme && activeHomeTheme.washRgb) ? activeHomeTheme.washRgb : '232, 198, 128';
    const washGrad = ctx.createLinearGradient(sLeft.x, sTop.y, sRight.x, sRight.y);
    washGrad.addColorStop(0, `rgba(${washRgb}, 0.14)`);
    washGrad.addColorStop(0.55, `rgba(${washRgb}, 0.07)`);
    washGrad.addColorStop(1, 'rgba(148, 188, 224, 0.12)');
    ctx.fillStyle = washGrad;
    ctx.beginPath();
    ctx.moveTo(sTop.x, sTop.y);
    ctx.lineTo(sLeft.x, sLeft.y);
    ctx.lineTo(sRight.x, sRight.y);
    ctx.closePath();
    ctx.fill();

    // Gossamer fine starlight threads between the 3 stars
    const drawTrimLine = (aPt, bPt) => {
      const dx = bPt.x - aPt.x;
      const dy = bPt.y - aPt.y;
      const len = Math.hypot(dx, dy) || 1;
      const pad = 13;
      if (len <= pad * 2) return;
      ctx.beginPath();
      ctx.moveTo(aPt.x + (dx / len) * pad, aPt.y + (dy / len) * pad);
      ctx.lineTo(bPt.x - (dx / len) * pad, bPt.y - (dy / len) * pad);
      ctx.stroke();
    };
    ctx.strokeStyle = 'rgba(232, 204, 142, 0.56)';
    ctx.lineWidth = 0.95;
    ctx.lineCap = 'round';
    drawTrimLine(sTop, sLeft);
    drawTrimLine(sTop, sRight);
    drawTrimLine(sLeft, sRight);

    // Three pure luminous celestial stars (zero cartoon faces)
    drawCelestialStar(ctx, sTop.x, sTop.y, 11.5, { rgb: '248, 224, 158', now, phase: 0.2 });
    drawCelestialStar(ctx, sLeft.x, sLeft.y, 10.0, { rgb: '236, 196, 128', now, phase: 1.6 });
    drawCelestialStar(ctx, sRight.x, sRight.y, 10.0, { rgb: '164, 204, 232', now, phase: 3.0 });
    ctx.restore();

    // 3. Daily Global Astronomy Dispatch floating serenely in uncluttered sky (1-2 lines + authoritative source)
    const cosmos = st.dailyCosmos || DailyCosmos.getLocalDailyCosmos();
    const subY = Math.round(viewH * 0.405);
    const maxCosmosW = Math.min(viewW - 64, 304);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = 'rgba(246, 236, 214, 0.90)';
    ctx.font = wxFont.font(14.2, 400, 'serif');
    const cosmosLines = wrapTextLines(ctx, cosmos.headline, maxCosmosW, 2);
    const lineStep = 22;
    const blockStartY = cosmosLines.length > 1 ? subY - lineStep * 0.45 : subY;
    for (let i = 0; i < cosmosLines.length; i++) {
      ctx.fillText(cosmosLines[i], cx, blockStartY + i * lineStep);
    }

    // Subtle champagne-gold source attribution with delicate flanking hairlines
    const attrY = blockStartY + (cosmosLines.length - 1) * lineStep + 22;
    const attrText = `${cosmos.dateLabel} · ${cosmos.source}`;
    ctx.font = wxFont.font(10.5, 400);
    const attrW = ctx.measureText(attrText).width;
    ctx.fillStyle = 'rgba(232, 198, 128, 0.74)';
    ctx.fillText(attrText, cx, attrY);

    ctx.strokeStyle = 'rgba(232, 198, 128, 0.34)';
    ctx.lineWidth = 0.8;
    const tickGap = 8;
    const tickLen = 14;
    ctx.beginPath();
    ctx.moveTo(cx - attrW / 2 - tickGap - tickLen, attrY);
    ctx.lineTo(cx - attrW / 2 - tickGap, attrY);
    ctx.moveTo(cx + attrW / 2 + tickGap, attrY);
    ctx.lineTo(cx + attrW / 2 + tickGap + tickLen, attrY);
    ctx.stroke();
    ctx.restore();

    // Tappable hit area opens full 「今夜星讯」 observatory card
    const cosmosHitH = (cosmosLines.length > 1 ? lineStep : 0) + 46;
    hits.addRect('home_cosmos', cx - maxCosmosW / 2 - 8, blockStartY - 16, maxCosmosW + 16, cosmosHitH, () => {
      audio.select();
      st.modal = 'cosmos';
    }, 6);

    // 4. Diegetic constellation-filament entries suspended cleanly in open sky (well above the bottom 25% lighthouse & sea)
    const btnW = Math.min(220, viewW - 96);
    const btnH = 44;
    const btnX = Math.round((viewW - btnW) / 2);
    const btn1Y = Math.round(viewH * 0.525);
    const btn2Y = Math.round(viewH * 0.615);

    const homeBtns = [
      {
        id: 'home_start',
        y: btn1Y,
        label: '单人模式',
        primary: true,
        onTap: () => { audio.select(); startStreakMatch({ restart: false }); }
      },
      {
        id: 'home_room',
        y: btn2Y,
        label: '双人模式',
        primary: false,
        onTap: () => { audio.select(); openRoomModal(null, { roomMode: 'versus', presetKey: 'classic', maxPlayers: 2 }); }
      }
    ];

    for (const btn of homeBtns) {
      let pressScale = 1;
      if (st.homePress && st.homePress.id === btn.id) {
        const dt = now - st.homePress.at;
        if (dt >= 0 && dt < 140) pressScale = 1 - 0.03 * Math.sin((dt / 140) * Math.PI);
        else if (dt >= 140) st.homePress = null;
      }
      const midY = btn.y + btnH / 2;
      ctx.save();
      ctx.translate(cx, midY);
      ctx.scale(pressScale, pressScale);

      if (btn.primary) {
        // Soft warm starlight aura + gossamer horizontal starlight filaments ending in tiny star-nodes (zero clunky oval box)
        const aura = ctx.createRadialGradient(0, 0, 4, 0, 0, btnW * 0.52);
        aura.addColorStop(0, 'rgba(236, 196, 124, 0.22)');
        aura.addColorStop(0.6, 'rgba(236, 196, 124, 0.06)');
        aura.addColorStop(1, 'rgba(236, 196, 124, 0)');
        ctx.fillStyle = aura;
        ctx.fillRect(-btnW * 0.6, -24, btnW * 1.2, 48);

        // Left & right delicate constellation filaments
        const lineInner = 54;
        const lineOuter = btnW * 0.48;
        ctx.strokeStyle = 'rgba(236, 206, 144, 0.58)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-lineOuter, 0); ctx.lineTo(-lineInner, 0);
        ctx.moveTo(lineInner, 0); ctx.lineTo(lineOuter, 0);
        ctx.stroke();

        // Tiny glowing endpoint star-nodes
        ctx.fillStyle = '#F6DFAA';
        ctx.beginPath();
        ctx.arc(-lineOuter, 0, 2.2, 0, Math.PI * 2);
        ctx.arc(lineOuter, 0, 2.2, 0, Math.PI * 2);
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FAF0D7';
        ctx.font = wxFont.font(17, 500);
        ctx.fillText(btn.label, 0, 0.5);
      } else {
        // Secondary quiet moonlit text flanked by minimal star-dots
        ctx.fillStyle = 'rgba(182, 204, 228, 0.55)';
        ctx.beginPath();
        ctx.arc(-48, 0, 1.5, 0, Math.PI * 2);
        ctx.arc(48, 0, 1.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = 'rgba(226, 234, 246, 0.78)';
        ctx.font = wxFont.font(15, 400);
        ctx.fillText(btn.label, 0, 0.5);
      }
      ctx.restore();

      hits.addRect(btn.id, btnX, btn.y, btnW, btnH, () => {
        st.homePress = { id: btn.id, at: Date.now() };
        btn.onTap();
      });
    }
  }
  function renderGame(now) {
    const es = st.engineState;
    if (!es) return;
    const visualMode = getActiveVisualMode();
    const isCouple = visualMode === 'couple';
    const isVersus = visualMode === 'versus';
    const isNight = !isCouple;
    const modePal = (Renderer.MODE_PALETTES && Renderer.MODE_PALETTES[visualMode]) || (isNight ? Renderer.PALETTE.dark : Renderer.PALETTE.light);
    const hexP1 = getSeatColorForCurrentMode(1).hex;
    const hexP2 = getSeatColorForCurrentMode(2).hex;
    const inkMain = isNight ? '#F2E7CF' : '#3E3236';
    const inkMuted = isNight ? 'rgba(218, 226, 238, 0.68)' : '#7E6B72';

    const layout = computeGameLayout();
    const yTop = layout.yTop;

    // Row 1: Top-left bare '<' back chevron, Top-right bare '||' pause icon (v3-02/03/04)
    const iconY = yTop + 14;
    drawAssetIcon('iconBack', 28, iconY, 22, { isNight, color: isNight ? '#E8D5A8' : inkMain });
    hits.addCircle('game_back', 28, iconY, 26, () => {
      audio.select();
      clearAllTimers();
      if (st.mode === 'streak' && st.runId && es.phase !== 'ended') {
        transport.saveStreakSnapshot({ userId: st.userId, runId: st.runId, snapshot: { seed: es.seed, stageNum: st.stageNum, actionLog: st.actionLog } }).catch(() => {});
      }
      if (st.mode === 'room') {
        exitRoomModal();
      }
      st.screen = 'home'; st.modal = null; refreshProfile();
    });

    drawAssetIcon('iconPause', viewW - 28, iconY, 20, { isNight, color: isNight ? '#E8D5A8' : inkMain });
    hits.addCircle('game_pause', viewW - 28, iconY, 24, () => { audio.select(); st.modal = 'pause'; });

    // Row 1 Center: Clear Stage & Total Score header in solo mode (or Mode label in tutorial)
    if (!isVersus && !isCouple) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (st.mode === 'tutorial') {
        ctx.fillStyle = inkMuted;
        ctx.font = wxFont.font(13, 500);
        ctx.fillText(`新手引导 · 第 ${st.tutorialStep || 1}/3 步`, viewW / 2, iconY);
      } else {
        const p1ScoreTop = (es.scores && es.scores[1]) || 0;
        const totalScoreTop = st.mode === 'streak' ? (st.totalScore + (es.commercialScore || 0)) : p1ScoreTop;
        const headerLabel = st.mode === 'daily'
          ? `每日星图 · ${totalScoreTop} 分`
          : `第 ${st.stageNum || 1} 局 · 累计 ${totalScoreTop} 分`;
        ctx.fillStyle = inkMuted;
        ctx.font = wxFont.font(12.5, 400);
        ctx.fillText(headerLabel, viewW / 2, iconY);
      }
      ctx.restore();
    }

    promoteQueuedDieIfReady(now);
    if (st.aiReplay && now >= st.aiReplay.until) {
      st.aiReplay = null;
      st.aiReplayUntil = 0;
    } else if (st.aiReplayUntil && now >= st.aiReplayUntil) {
      st.aiReplayUntil = 0;
    }
    const aiReplayActive = isAiReplayActiveAt(now);
    const displayTurn = (aiReplayActive && st.aiReplay && st.aiReplay.seat) ? st.aiReplay.seat : es.turn;
    const displayEnded = es.phase === 'ended' && !aiReplayActive;
    const visMetrics = computeVisibleBoardMetrics(es, now);

    // Row 2: Clean 3-column HUD strip with clear Nickname / Score hierarchy & turn focus
    const stripY = layout.stripY;
    const stripMidY = stripY + 22;
    const litTris = visMetrics.litTris;
    const targetTris = Math.max((es.triangles || []).length, es.totalTargetTris || 1);
    const remain = Math.max(0, targetTris - litTris);
    const seatList = (st.mode === 'room' && st.roomData && Array.isArray(st.roomData.seats)) ? st.roomData.seats : (Array.isArray(es.seats) ? es.seats : []);
    const getSeatLabel = (seatNum, fallback) => {
      const found = seatList.find((s) => s && s.seat === seatNum && s.name);
      return found ? String(found.name).trim() : fallback;
    };
    const fitLabel = (raw, maxPx) => {
      const str = String(raw || '').trim();
      if (!str) return '';
      if (typeof ctx.measureText !== 'function') return str.slice(0, 6);
      if (ctx.measureText(str).width <= maxPx) return str;
      let out = str;
      while (out.length > 1 && ctx.measureText(out + '…').width > maxPx) out = out.slice(0, -1);
      return out + '…';
    };

    ctx.save();
    ctx.textBaseline = 'middle';
    if (isVersus || isCouple) {
      const p1Score = (visMetrics.scores && visMetrics.scores[1]) || 0;
      const p2Score = (visMetrics.scores && visMetrics.scores[2]) || 0;
      const p1ColObj = isCouple ? { hex: '#EA9C98', rgb: '234, 156, 152' } : getSeatColorForCurrentMode(1);
      const p2ColObj = isCouple ? { hex: '#C5B0D4', rgb: '197, 176, 212' } : getSeatColorForCurrentMode(2);
      const hudBoxW = Math.min(118, Math.floor((viewW - 124) / 2));
      const hudBoxH = 44;
      const maxNickPx = Math.max(58, hudBoxW - 28);

      ctx.font = wxFont.font(12, 400);
      const p1Label = fitLabel(cleanDisplayNickname(getSeatLabel(1, isCouple ? '我' : '赤陶'), isCouple ? '我' : '赤陶'), maxNickPx);
      const p2Label = fitLabel(cleanDisplayNickname(getSeatLabel(2, isCouple ? 'TA' : '松石'), isCouple ? 'TA' : '松石'), maxNickPx);

      const isEnded = displayEnded;
      const p1Active = !isEnded && displayTurn === 1;
      const p2Active = !isEnded && displayTurn === 2;
      const breath = 0.5 + 0.5 * Math.sin(now * 0.005);
      const nameY = stripY + 12;
      const scoreY = stripY + 32;

      // Left player (Seat 1)
      ctx.save();
      ctx.globalAlpha = isEnded ? 1 : (p1Active ? 1.0 : 0.5);
      if (p1Active) {
        wxUi.roundRectPath(ctx, 14, stripY, hudBoxW, hudBoxH, 14);
        ctx.fillStyle = `rgba(${p1ColObj.rgb}, ${isVersus ? (0.14 + breath * 0.06).toFixed(3) : (0.12 + breath * 0.05).toFixed(3)})`;
        ctx.fill();
        // Breathing dot halo
        const dHalo = ctx.createRadialGradient(26, nameY, 2, 26, nameY, 10 + breath * 3);
        dHalo.addColorStop(0, `rgba(${p1ColObj.rgb}, ${(0.42 + breath * 0.24).toFixed(3)})`);
        dHalo.addColorStop(1, `rgba(${p1ColObj.rgb}, 0)`);
        ctx.fillStyle = dHalo;
        ctx.beginPath(); ctx.arc(26, nameY, 10 + breath * 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = p1ColObj.hex;
      ctx.beginPath(); ctx.arc(26, nameY, 4.8, 0, Math.PI * 2); ctx.fill();
      ctx.textAlign = 'left';
      ctx.fillStyle = inkMuted;
      ctx.font = wxFont.font(12, 400);
      ctx.fillText(p1Label, 36, nameY);
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(18, 700);
      ctx.fillText(String(p1Score), 36, scoreY);
      ctx.restore();

      // Center: layered 剩余 N 格 (larger bold number, softer smaller labels)
      if (remain > 0) {
        drawLayeredMetric(ctx, [
          { text: '剩余', font: wxFont.font(12, 400), color: inkMuted, gap: 4 },
          { text: String(remain), font: wxFont.font(16, 700), color: inkMain, gap: 4 },
          { text: '格', font: wxFont.font(12, 400), color: inkMuted }
        ], viewW / 2, stripMidY, 'center');
      } else {
        ctx.textAlign = 'center';
        ctx.fillStyle = inkMuted;
        ctx.font = wxFont.font(13, 400);
        ctx.fillText('终局已定', viewW / 2, stripMidY);
      }

      // Right player (Seat 2)
      ctx.save();
      ctx.globalAlpha = isEnded ? 1 : (p2Active ? 1.0 : 0.5);
      if (p2Active) {
        wxUi.roundRectPath(ctx, viewW - 14 - hudBoxW, stripY, hudBoxW, hudBoxH, 14);
        ctx.fillStyle = `rgba(${p2ColObj.rgb}, ${isVersus ? (0.14 + breath * 0.06).toFixed(3) : (0.12 + breath * 0.05).toFixed(3)})`;
        ctx.fill();
        const dHalo2 = ctx.createRadialGradient(viewW - 26, nameY, 2, viewW - 26, nameY, 10 + breath * 3);
        dHalo2.addColorStop(0, `rgba(${p2ColObj.rgb}, ${(0.42 + breath * 0.24).toFixed(3)})`);
        dHalo2.addColorStop(1, `rgba(${p2ColObj.rgb}, 0)`);
        ctx.fillStyle = dHalo2;
        ctx.beginPath(); ctx.arc(viewW - 26, nameY, 10 + breath * 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = p2ColObj.hex;
      ctx.beginPath(); ctx.arc(viewW - 26, nameY, 4.8, 0, Math.PI * 2); ctx.fill();
      ctx.textAlign = 'right';
      ctx.fillStyle = inkMuted;
      ctx.font = wxFont.font(12, 400);
      ctx.fillText(p2Label, viewW - 36, nameY);
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(18, 700);
      ctx.fillText(String(p2Score), viewW - 36, scoreY);
      ctx.restore();
    } else {
      // Solo mode: Crystal-clear color-coded match scoreboard (● 你 N  |  剩 X 格  |  M 对手 ●)
      const p1Score = (visMetrics.scores && visMetrics.scores[1]) || 0;
      const p2Score = (visMetrics.scores && visMetrics.scores[2]) || 0;
      const p1ColObj = getSeatColorForCurrentMode(1);
      const p2ColObj = getSeatColorForCurrentMode(2);
      const rivalNames = ['小猫头鹰', '小狐狸', '小刺猬', '小鹿', '小鲸鱼'];
      const rivalName = rivalNames[((st.stageNum || 1) - 1) % rivalNames.length];
      const isEndedSolo = displayEnded;
      const p1Active = !isEndedSolo && displayTurn === 1;
      const p2Active = !isEndedSolo && displayTurn === 2;
      const breath = 0.5 + 0.5 * Math.sin(now * 0.005);
      const lblFont = wxFont.font(12, 400);
      const numFont = wxFont.font(16, 700);
      const rowY = stripY + 15;

      // Left: Player color dot + 你 + current triangles score
      ctx.save();
      ctx.globalAlpha = isEndedSolo ? 1 : (p1Active ? 1.0 : 0.56);
      if (p1Active) {
        const h1 = ctx.createRadialGradient(24, rowY, 2, 24, rowY, 10 + breath * 3);
        h1.addColorStop(0, `rgba(${p1ColObj.rgb}, ${(0.42 + breath * 0.22).toFixed(3)})`);
        h1.addColorStop(1, `rgba(${p1ColObj.rgb}, 0)`);
        ctx.fillStyle = h1;
        ctx.beginPath(); ctx.arc(24, rowY, 10 + breath * 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = p1ColObj.hex;
      ctx.beginPath(); ctx.arc(24, rowY, 5, 0, Math.PI * 2); ctx.fill();
      drawLayeredMetric(ctx, [
        { text: '你', font: wxFont.font(13, 500), color: inkMain, gap: 6 },
        { text: String(p1Score), font: numFont, color: p1ColObj.hex }
      ], 35, rowY, 'left');
      ctx.restore();

      // Center: Remaining triangles
      if (remain > 0) {
        drawLayeredMetric(ctx, [
          { text: '剩', font: lblFont, color: inkMuted, gap: 3 },
          { text: String(remain), font: wxFont.font(15, 700), color: inkMain, gap: 3 },
          { text: '格', font: lblFont, color: inkMuted }
        ], viewW / 2, rowY, 'center');
      } else {
        ctx.textAlign = 'center';
        ctx.fillStyle = inkMuted;
        ctx.font = lblFont;
        ctx.fillText('已绘完', viewW / 2, rowY);
      }

      // Right: AI triangles score + AI name + AI color dot
      ctx.save();
      ctx.globalAlpha = isEndedSolo ? 1 : (p2Active ? 1.0 : 0.56);
      if (p2Active) {
        const h2 = ctx.createRadialGradient(viewW - 24, rowY, 2, viewW - 24, rowY, 10 + breath * 3);
        h2.addColorStop(0, `rgba(${p2ColObj.rgb}, ${(0.42 + breath * 0.22).toFixed(3)})`);
        h2.addColorStop(1, `rgba(${p2ColObj.rgb}, 0)`);
        ctx.fillStyle = h2;
        ctx.beginPath(); ctx.arc(viewW - 24, rowY, 10 + breath * 3, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = p2ColObj.hex;
      ctx.beginPath(); ctx.arc(viewW - 24, rowY, 5, 0, Math.PI * 2); ctx.fill();
      drawLayeredMetric(ctx, [
        { text: String(p2Score), font: numFont, color: p2ColObj.hex, gap: 6 },
        { text: rivalName, font: wxFont.font(13, 500), color: inkMain }
      ], viewW - 35, rowY, 'right');
      ctx.restore();
    }
    ctx.restore();

    // Stage 2: Midnight versus shooting star
    if (isVersus && meteorScheduler && typeof meteorScheduler.update === 'function') {
      const m = meteorScheduler.update(now, viewW, yTop + 46);
      if (m && m.alpha > 0.01) {
        ctx.save();
        const mg = ctx.createLinearGradient(m.x0, m.y0, m.x1, m.y1);
        mg.addColorStop(0, 'rgba(255, 248, 224, 0)');
        mg.addColorStop(1, `rgba(255, 246, 214, ${m.alpha.toFixed(3)})`);
        ctx.strokeStyle = mg;
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(m.x0, m.y0);
        ctx.lineTo(m.x1, m.y1);
        ctx.stroke();
        ctx.restore();
      }
    }

    // Stage 2: Turn edge breathing glow (restrained peripheral indicator)
    if (!displayEnded && !isCouple) {
      const activeColObj = getSeatColorForCurrentMode(displayTurn || 1);
      const eBreath = 0.5 + 0.5 * Math.sin(now * 0.0042);
      const edgeA = (isVersus ? 0.14 : 0.07) + eBreath * (isVersus ? 0.09 : 0.05);
      const edgeW = isVersus ? 14 : 10;
      ctx.save();
      const lgL = ctx.createLinearGradient(0, 0, edgeW, 0);
      lgL.addColorStop(0, `rgba(${activeColObj.rgb}, ${edgeA.toFixed(3)})`);
      lgL.addColorStop(1, `rgba(${activeColObj.rgb}, 0)`);
      ctx.fillStyle = lgL;
      ctx.fillRect(0, 0, edgeW, viewH);
      const lgR = ctx.createLinearGradient(viewW, 0, viewW - edgeW, 0);
      lgR.addColorStop(0, `rgba(${activeColObj.rgb}, ${edgeA.toFixed(3)})`);
      lgR.addColorStop(1, `rgba(${activeColObj.rgb}, 0)`);
      ctx.fillStyle = lgR;
      ctx.fillRect(viewW - edgeW, 0, edgeW, viewH);
      ctx.restore();
    }

    // Stage 2: Top dual-color tug-of-war score bar beneath HUD strip
    if (!isCouple && st.mode !== 'tutorial') {
      const s1 = Math.max(0, Number((visMetrics.scores && visMetrics.scores[1]) || 0));
      const s2 = Math.max(0, Number((visMetrics.scores && visMetrics.scores[2]) || 0));
      const barW = Math.min(260, viewW - 56);
      const barH = 4;
      const barX = Math.round((viewW - barW) / 2);
      const barY = isVersus ? (stripY + 46) : (stripY + 30);
      const total = s1 + s2;
      const ratio = total > 0 ? Math.max(0.08, Math.min(0.92, s1 / total)) : 0.5;
      const p1Rgb = getSeatColorForCurrentMode(1).rgb;
      const p2Rgb = getSeatColorForCurrentMode(2).rgb;
      ctx.save();
      wxUi.roundRectPath(ctx, barX, barY, barW, barH, 2);
      ctx.fillStyle = isVersus ? 'rgba(255, 255, 255, 0.10)' : 'rgba(92, 82, 70, 0.10)';
      ctx.fill();
      ctx.save();
      wxUi.roundRectPath(ctx, barX, barY, barW, barH, 2);
      ctx.clip();
      const splitX = barX + Math.round(barW * ratio);
      ctx.fillStyle = `rgba(${p1Rgb}, ${isVersus ? 0.86 : 0.78})`;
      ctx.fillRect(barX, barY, splitX - barX, barH);
      ctx.fillStyle = `rgba(${p2Rgb}, ${isVersus ? 0.86 : 0.72})`;
      ctx.fillRect(splitX, barY, barX + barW - splitX, barH);
      ctx.fillStyle = isVersus ? '#FAF6EE' : '#FFFFFF';
      ctx.fillRect(splitX - 1, barY, 2, barH);
      ctx.restore();
      ctx.restore();

      // Clear single-line solo bonus goal beneath tug-of-war bar
      if (!isVersus && es.microGoal && es.microGoal.label) {
        const mgDone = typeof Engine.evaluateMicroGoal === 'function'
          ? Boolean(Engine.evaluateMicroGoal(es) && Engine.evaluateMicroGoal(es).completed)
          : false;
        const mgText = mgDone ? `✓ 已达成加星目标：${es.microGoal.label}` : `✦ 本局目标：${es.microGoal.label}`;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = wxFont.font(11, mgDone ? 500 : 400);
        ctx.fillStyle = mgDone ? '#48765C' : '#857A6E';
        ctx.fillText(mgText, viewW / 2, barY + 15);
        ctx.restore();
      }
    }

    // Solo AI micro-bubble tucked below right HUD (avoids top capsule & toast)
    if (!isVersus && !isCouple && st.mode !== 'tutorial' && aiChatter && typeof aiChatter.getRenderState === 'function') {
      const chatSt = aiChatter.getRenderState(now);
      if (chatSt && chatSt.alpha > 0.02) {
        ctx.save();
        ctx.globalAlpha = chatSt.alpha;
        ctx.font = wxFont.font(11, 400);
        const tw = typeof ctx.measureText === 'function' ? ctx.measureText(chatSt.text).width : chatSt.text.length * 11;
        const bw = Math.min(168, Math.max(76, Math.round(tw + 20)));
        const bh = 22;
        const bx = viewW - 18 - bw;
        const by = stripY + 33;
        wxUi.roundRectPath(ctx, bx, by, bw, bh, 11);
        ctx.fillStyle = 'rgba(252, 249, 242, 0.92)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(182, 166, 146, 0.34)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = '#5A524A';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(chatSt.text, bx + bw / 2, by + bh / 2 + 0.5);
        ctx.restore();
      }
    }

    boardRect = layout.boardRect;
    // Apply subtle watercolor atmosphere wash (collection theme or Stage 3 chapter tint) in solo mode
    if (!isVersus && !isCouple) {
      const soloTheme = getActiveCollectionTheme();
      if (soloTheme && soloTheme.washRgb) {
        ctx.save();
        const tg1 = ctx.createRadialGradient(viewW * 0.2, viewH * 0.24, 12, viewW * 0.2, viewH * 0.24, viewW * 0.72);
        tg1.addColorStop(0, `rgba(${soloTheme.washRgb}, 0.14)`);
        tg1.addColorStop(1, `rgba(${soloTheme.washRgb}, 0)`);
        ctx.fillStyle = tg1;
        ctx.fillRect(0, 0, viewW, viewH);
        const tg2 = ctx.createRadialGradient(viewW * 0.82, viewH * 0.76, 12, viewW * 0.82, viewH * 0.76, viewW * 0.62);
        tg2.addColorStop(0, `rgba(${soloTheme.washRgb}, 0.10)`);
        tg2.addColorStop(1, `rgba(${soloTheme.washRgb}, 0)`);
        ctx.fillStyle = tg2;
        ctx.fillRect(0, 0, viewW, viewH);
        ctx.restore();
      } else if (typeof wxFlavor.getChapterTint === 'function') {
        const chTint = wxFlavor.getChapterTint(st.stageNum || 1);
        if (chTint && chTint.rgba) {
          ctx.save();
          const cg = ctx.createRadialGradient(viewW * 0.5, viewH * 0.44, 24, viewW * 0.5, viewH * 0.44, viewW * 0.78);
          cg.addColorStop(0, chTint.rgba);
          cg.addColorStop(1, 'rgba(255, 255, 255, 0)');
          ctx.fillStyle = cg;
          ctx.fillRect(0, 0, viewW, viewH);
          ctx.restore();
        }
      }
    }
    // Stage 2: Online-versus subtle board shake (<= 3px / 120ms)
    let shakeDx = 0;
    let shakeDy = 0;
    if (st.boardShake) {
      const sbDt = now - st.boardShake.born;
      if (sbDt >= 0 && sbDt < st.boardShake.dur) {
        const sp = 1 - sbDt / st.boardShake.dur;
        const amp = st.boardShake.amp * sp;
        shakeDx = Math.sin(sbDt * 0.14) * amp;
        shakeDy = Math.cos(sbDt * 0.19) * amp * 0.7;
      } else {
        st.boardShake = null;
      }
    }
    const vp = layout.vp || Engine.computeViewportTransform(boardRect.w, boardRect.h);
    ctx.save();
    ctx.translate(boardRect.x + vp.offsetX + shakeDx, boardRect.y + vp.offsetY + shakeDy);
    ctx.scale(vp.scale, vp.scale);

    // Subtle 8%~12% celestial star-orbit & ring watermark behind the board
    drawBoardCelestialWatermark(ctx, isNight, isCouple);

    for (const d of es.darkStars || []) {
      const g = ctx.createRadialGradient(d.x, d.y, 2, d.x, d.y, d.r);
      g.addColorStop(0, isNight ? 'rgba(130, 138, 168, 0.24)' : 'rgba(156, 148, 138, 0.18)');
      g.addColorStop(1, 'rgba(130, 138, 168, 0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2); ctx.fill();
    }

    const activeHumanSeatNow = getActiveHumanSeat(es);
    const washImg = assets.get('watercolorWash');
    for (const t of es.triangles || []) {
      const A = es.stars[t.a], B = es.stars[t.b], C = es.stars[t.c];
      if (!A || !B || !C) continue;
      const anim = st.triAnim[`${t.a}-${t.b}-${t.c}`] || { owner: t.owner, createdAt: 0 };
      if (anim.createdAt > now) continue;
      const seed = (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53;
      const awaitingFlip = Boolean(anim.flippedAt && now < anim.flippedAt && anim.prevOwner);
      const tCol = getSeatColorForCurrentMode((awaitingFlip ? anim.prevOwner : t.owner) || 1);
      if (awaitingFlip) {
        Renderer.drawWatercolorTriangle(ctx, A, B, C, tCol.rgb, 1, isNight, seed, washImg);
      } else if (anim.flippedAt && now - anim.flippedAt < 500) {
        const dt = Math.max(0, now - anim.flippedAt);
        const flipP = dt < 200 ? 0.4 : Math.max(0.12, Math.min(1, (dt - 200) / 300));
        Renderer.drawWatercolorTriangle(ctx, A, B, C, tCol.rgb, flipP, isNight, seed, washImg);
      } else {
        const p = anim.createdAt === 0 ? 1 : Math.max(0.12, Math.min(1, (now - anim.createdAt) / 340));
        Renderer.drawWatercolorTriangle(ctx, A, B, C, tCol.rgb, p, isNight, seed, washImg);
      }
      if (t.points === 2 && !isCouple) {
        ctx.fillStyle = tCol.hex; ctx.font = '10.5px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText('II', t.cx, t.cy);
      }
    }

    if (Array.isArray(st.resonanceHalos) && st.resonanceHalos.length > 0) {
      st.resonanceHalos = st.resonanceHalos.filter((h) => now - h.born < (h.life || 1200));
      for (const h of st.resonanceHalos) {
        if (now < h.born) continue;
        const p = Math.min(1, (now - h.born) / (h.life || 1200));
        const rad = 14 + p * 54;
        const alpha = (1 - p) * 0.55;
        ctx.save();
        const rg = ctx.createRadialGradient(h.x, h.y, 4, h.x, h.y, rad);
        rg.addColorStop(0, `rgba(242, 162, 174, ${(alpha * 0.7).toFixed(3)})`);
        rg.addColorStop(0.6, `rgba(255, 224, 212, ${(alpha * 0.45).toFixed(3)})`);
        rg.addColorStop(1, 'rgba(242, 162, 174, 0)');
        ctx.fillStyle = rg;
        ctx.beginPath(); ctx.arc(h.x, h.y, rad, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    for (const e of es.edges || []) {
      const A = es.stars[e.a], B = es.stars[e.b];
      if (!A || !B) continue;
      const col = getSeatColorForCurrentMode(e.owner || 1).rgb;
      const key = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
      const born = st.edgeBorn[key] || 0;
      if (born > now) continue;
      const dur = (st.edgeDur && st.edgeDur[key]) || (!isCouple && (e.owner || 1) !== activeHumanSeatNow ? AI_EDGE_DRAW_MS : PLAYER_EDGE_DRAW_MS);
      const p = born === 0 ? 1 : Math.max(0, Math.min(1, (now - born) / dur));
      Renderer.drawPencilLine(ctx, A, B, `rgba(${col}, ${isVersus ? 0.86 : 0.74})`, p, (e.a + 1) * 31 + (e.b + 1) * 17, isVersus ? 2.0 : 1.7);
    }

    // Stage 2: Expanding watercolor shockwave on claim/assimilate
    if (Array.isArray(st.shockwaves) && st.shockwaves.length > 0) {
      st.shockwaves = st.shockwaves.filter((sw) => now - sw.born < sw.dur);
      for (const sw of st.shockwaves) {
        if (now < sw.born) continue;
        const p = Math.min(1, (now - sw.born) / sw.dur);
        const ease = 1 - Math.pow(1 - p, 2.5);
        const rad = 10 + ease * sw.maxR;
        const alpha = (1 - p) * (sw.isBig ? 0.46 : 0.34);
        ctx.save();
        const sg = ctx.createRadialGradient(sw.x, sw.y, Math.max(2, rad * 0.55), sw.x, sw.y, rad);
        sg.addColorStop(0, `rgba(${sw.color}, 0)`);
        sg.addColorStop(0.7, `rgba(${sw.color}, ${(alpha * 0.65).toFixed(3)})`);
        sg.addColorStop(1, `rgba(${sw.color}, 0)`);
        ctx.fillStyle = sg;
        ctx.beginPath(); ctx.arc(sw.x, sw.y, rad, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = `rgba(${sw.color}, ${(alpha * 0.95).toFixed(3)})`;
        ctx.lineWidth = (sw.isBig ? 2.4 : 1.6) * (1 - p * 0.5);
        ctx.beginPath(); ctx.arc(sw.x, sw.y, rad * 0.92, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    // Couple mode rising blush-gold love motes
    if (Array.isArray(st.loveMotes) && st.loveMotes.length > 0) {
      st.loveMotes = st.loveMotes.filter((lm) => now - lm.born < lm.life);
      for (const lm of st.loveMotes) {
        const dt = (now - lm.born) / 1000;
        const p = Math.min(1, (now - lm.born) / lm.life);
        const lx = lm.x + lm.vx * dt + Math.sin(dt * 4.5) * 4;
        const ly = lm.y + lm.vy * dt;
        ctx.save();
        ctx.fillStyle = lm.blush
          ? `rgba(236, 152, 166, ${((1 - p) * 0.85).toFixed(3)})`
          : `rgba(246, 212, 138, ${((1 - p) * 0.88).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(lx, ly, lm.r * (1 - p * 0.3), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    if (Array.isArray(st.ripples) && st.ripples.length > 0) {
      st.ripples = st.ripples.filter((rp) => now - rp.born < 620);
      for (const rp of st.ripples) {
        if (now < rp.born) continue;
        const p = Math.min(1, (now - rp.born) / 620);
        const rad = 10 + p * 38;
        ctx.save();
        ctx.strokeStyle = `rgba(${rp.color}, ${((1 - p) * 0.42).toFixed(3)})`;
        ctx.lineWidth = 1.8 * (1 - p * 0.5);
        ctx.beginPath(); ctx.arc(rp.x, rp.y, rad, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
    }

    if (Array.isArray(st.sparkles) && st.sparkles.length > 0) {
      st.sparkles = st.sparkles.filter((sp) => now - sp.born < (sp.life || 580));
      for (const sp of st.sparkles) {
        if (now < sp.born) continue;
        const dt = (now - sp.born) / 1000;
        const p = Math.min(1, (now - sp.born) / (sp.life || 580));
        const sx = sp.x + sp.vx * dt;
        const sy = sp.y + sp.vy * dt;
        ctx.save();
        ctx.fillStyle = isNight ? `rgba(248, 224, 146, ${(1 - p).toFixed(3)})` : `rgba(218, 168, 86, ${(1 - p).toFixed(3)})`;
        ctx.beginPath(); ctx.arc(sx, sy, (sp.r || 1.8) * (1 - p * 0.35), 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    const activeSeat = getActiveHumanSeat(es);
    const humanCanAct = !displayEnded && displayTurn === activeSeat && es.phase === 'draw' && !isBoardInputLocked(now);
    const activeRgb = getSeatColorForCurrentMode(activeSeat).rgb;
    let validTargets = null;
    if (humanCanAct && st.selectedStar !== null && es.stars[st.selectedStar]) {
      validTargets = new Set();
      const src = es.stars[st.selectedStar];
      for (let j = 0; j < es.stars.length; j++) {
        if (j !== st.selectedStar && Engine.isValidEdge(es, st.selectedStar, j)) {
          validTargets.add(j);
          const dst = es.stars[j];
          const closesTri = typeof Engine.findNewTriangles === 'function'
            ? (Engine.findNewTriangles(es, st.selectedStar, j) || []).length > 0
            : false;
          if (closesTri) {
            drawInsightGlow(ctx, dst, now, activeRgb, isNight);
          }
          ctx.save(); ctx.setLineDash([2.5, 3]); ctx.strokeStyle = `rgba(${activeRgb}, 0.82)`; ctx.lineWidth = 1.7;
          ctx.beginPath(); ctx.arc(dst.x, dst.y, 20, 0, Math.PI * 2); ctx.stroke(); ctx.restore();
        }
      }
      if (st.pointer.dragging) {
        const hoverHit = starHit(st.pointer.x, st.pointer.y);
        const hoverBlocked = hoverHit !== null && hoverHit !== st.selectedStar && typeof Engine.getEdgeBlockReason === 'function'
          ? Engine.getEdgeBlockReason(es, st.selectedStar, hoverHit)
          : null;
        const isHoverInvalid = Boolean(hoverBlocked && !hoverBlocked.ok && hoverBlocked.reason !== 'exists');
        const endPt = (hoverHit !== null && hoverHit !== st.selectedStar && es.stars[hoverHit]) ? es.stars[hoverHit] : st.pointer;
        ctx.save();
        ctx.setLineDash(isHoverInvalid ? [3, 4] : [4, 4]);
        ctx.lineWidth = isHoverInvalid ? 2.0 : 1.8;
        ctx.strokeStyle = isHoverInvalid ? 'rgba(206, 86, 76, 0.78)' : `rgba(${activeRgb}, 0.62)`;
        ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(endPt.x, endPt.y); ctx.stroke();
        if (isHoverInvalid && hoverBlocked.reason === 'star' && es.stars[hoverBlocked.blockerId]) {
          const blk = es.stars[hoverBlocked.blockerId];
          ctx.setLineDash([]);
          ctx.strokeStyle = 'rgba(206, 86, 76, 0.85)';
          ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.arc(blk.x, blk.y, 17, 0, Math.PI * 2); ctx.stroke();
        } else if (isHoverInvalid && hoverBlocked.reason === 'edge' && hoverBlocked.blockerEdge) {
          const ea = es.stars[hoverBlocked.blockerEdge.a];
          const eb = es.stars[hoverBlocked.blockerEdge.b];
          if (ea && eb) {
            ctx.setLineDash([]);
            ctx.strokeStyle = 'rgba(206, 86, 76, 0.85)';
            ctx.lineWidth = 3.2;
            ctx.beginPath(); ctx.moveTo(ea.x, ea.y); ctx.lineTo(eb.x, eb.y); ctx.stroke();
          }
        }
        ctx.restore();
      }
      if (st.blockFlash && now - st.blockFlash.born < st.blockFlash.dur) {
        const bf = st.blockFlash;
        const bAlpha = Math.max(0, 1 - (now - bf.born) / bf.dur);
        ctx.save();
        ctx.strokeStyle = `rgba(206, 86, 76, ${(0.85 * bAlpha).toFixed(2)})`;
        ctx.lineWidth = 2.6;
        if (bf.reason === 'star' && es.stars[bf.blockerId]) {
          const blk = es.stars[bf.blockerId];
          ctx.beginPath(); ctx.arc(blk.x, blk.y, 18 + (1 - bAlpha) * 4, 0, Math.PI * 2); ctx.stroke();
        } else if (bf.reason === 'edge' && bf.blockerEdge) {
          const ea = es.stars[bf.blockerEdge.a];
          const eb = es.stars[bf.blockerEdge.b];
          if (ea && eb) {
            ctx.lineWidth = 3.6;
            ctx.beginPath(); ctx.moveTo(ea.x, ea.y); ctx.lineTo(eb.x, eb.y); ctx.stroke();
          }
        }
        ctx.restore();
      } else if (st.blockFlash) {
        st.blockFlash = null;
      }
      const cx = Math.min(346, Math.max(14, src.x + 22));
      const cy = Math.min(466, Math.max(14, src.y - 22));
      ctx.fillStyle = isNight ? 'rgba(28, 38, 62, 0.92)' : 'rgba(253, 250, 245, 0.94)';
      ctx.beginPath(); ctx.arc(cx, cy, 12, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = isNight ? '#F4E8C1' : '#8C827A'; ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(cx - 4, cy - 4); ctx.lineTo(cx + 4, cy + 4); ctx.moveTo(cx + 4, cy - 4); ctx.lineTo(cx - 4, cy + 4); ctx.stroke();
    }

    const starCountNow = (es.stars || []).length;
    const starScale = starCountNow >= 17 ? 0.76 : (starCountNow >= 13 ? 0.82 : 0.86);
    const connectedSet = new Set();
    for (const e of es.edges || []) {
      const ek = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
      if ((st.edgeBorn[ek] || 0) > now) continue;
      connectedSet.add(e.a);
      connectedSet.add(e.b);
    }
    let isolatedAlpha = 1;
    const isEndFading = Boolean(displayEnded && st.endPauseAt > 0 && now >= st.endPauseAt);
    if (isEndFading) {
      const fadeDur = st.endPauseMs || (isCouple ? 600 : 450);
      isolatedAlpha = 1 - 0.88 * Math.max(0, Math.min(1, (now - st.endPauseAt) / fadeDur));
    }
    const modeStarColors = isCouple ? MODE_STAR_COLORS.couple : (isVersus ? MODE_STAR_COLORS.versus : MODE_STAR_COLORS.solo);
    for (const s of es.stars || []) {
      const sel = st.selectedStar === s.id;
      const m = getStarMood(s.id, now);
      let mood = sel ? 'awake' : (m ? m.mood : 'idle');
      const isDim = Boolean(validTargets && !sel && !validTargets.has(s.id));
      if (isDim) mood = 'dim';
      const bounceT = (m && m.mood === 'happy' && m.until > m.startAt)
        ? Math.max(0, Math.min(1, (now - m.startAt) / (m.until - m.startAt)))
        : 0.5;
      const sx = s.x + starShakeOffset(s.id, now);
      const isIsolatedFade = Boolean(isEndFading && !connectedSet.has(s.id));
      if (isIsolatedFade) { ctx.save(); ctx.globalAlpha = isolatedAlpha; }
      if (s.golden || s.pulsar || s.void || s.twin || s.burst) {
        const spRgb = s.golden ? '228, 182, 88'
          : s.pulsar ? '106, 152, 186'
          : s.void ? '138, 118, 166'
          : s.twin ? '164, 146, 184'
          : '214, 128, 102';
        drawSoftUnlitStar(ctx, sx, s.y, 13.5 * starScale, spRgb, {
          isNight, selected: sel, dim: isDim, now, phase: s.phase || 0
        });
      } else if (!isVersus && !isCouple && !sel && !connectedSet.has(s.id) && (!m || m.mood !== 'happy')) {
        // Solo unlit star: low-saturation translucent hollow star mote -> blooms into full chubby star once lit!
        const cObj = modeStarColors[s.id % 4];
        drawSoftUnlitStar(ctx, sx, s.y, 13.5 * starScale, `${cObj.r}, ${cObj.g}, ${cObj.b}`, {
          isNight: true, selected: false, dim: isDim, now, phase: s.phase || 0
        });
      } else {
        if (isNight) {
          const cObj = sel ? { r: 248, g: 224, b: 148 } : modeStarColors[s.id % 4];
          drawCelestialStar(ctx, sx, s.y, 12.2 * starScale, {
            rgb: `${cObj.r}, ${cObj.g}, ${cObj.b}`,
            selected: sel,
            dim: isDim,
            now,
            phase: s.phase || 0
          });
        } else {
          ctx.save();
          ctx.fillStyle = 'rgba(250, 246, 238, 0.62)';
          ctx.beginPath();
          ctx.arc(sx, s.y, 18.5 * starScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          Renderer.drawChubbyStar(ctx, sx, s.y, 16.2 * starScale, {
            mood, isNight: false, t: now, phase: s.phase || 0, bounceT,
            color: sel ? { r: 248, g: 222, b: 132 } : modeStarColors[s.id % 4]
          });
        }
      }
      if (isIsolatedFade) ctx.restore();
    }

    st.bubbles = st.bubbles.filter((b) => now - b.born < b.life);
    for (const b of st.bubbles) {
      ctx.fillStyle = isNight ? 'rgba(28, 38, 62, 0.92)' : 'rgba(253, 250, 245, 0.94)';
      wxUi.roundRectPath(ctx, Math.max(8, Math.min(240, b.x - 52)), Math.max(8, b.y - 14), 104, 24, 12);
      ctx.fill();
      ctx.fillStyle = inkMain; ctx.font = '11px sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillText(b.text, Math.max(60, Math.min(292, b.x)), Math.max(20, b.y - 2));
    }

    // Stage 2: Online-versus 0.6s finale slow-mo focus ring
    if (st.finaleFocus) {
      const fDt = now - st.finaleFocus.born;
      if (fDt < 0) {
        // Scheduled after active AI/opponent replay completes
      } else if (fDt < st.finaleFocus.dur) {
        const fp = fDt / st.finaleFocus.dur;
        const ease = 1 - Math.pow(1 - fp, 3);
        const fRad = 22 + ease * 84;
        ctx.save();
        ctx.strokeStyle = `rgba(${st.finaleFocus.color || '240, 202, 116'}, ${((1 - fp) * 0.78).toFixed(3)})`;
        ctx.lineWidth = 3.2 * (1 - fp * 0.5);
        ctx.beginPath(); ctx.arc(st.finaleFocus.x, st.finaleFocus.y, fRad, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = `rgba(255, 244, 206, ${((1 - fp) * 0.55).toFixed(3)})`;
        ctx.lineWidth = 1.4;
        ctx.beginPath(); ctx.arc(st.finaleFocus.x, st.finaleFocus.y, fRad * 0.68, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      } else {
        st.finaleFocus = null;
      }
    }

    st.popups = st.popups.filter((p) => now - p.born < (p.life || 900));
    for (const p of st.popups) {
      if (now < p.born) continue;
      const t = (now - p.born) / (p.life || 900);
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - Math.pow(t, 1.5));
      ctx.fillStyle = p.color;
      ctx.font = isCouple ? '500 13.5px "Songti SC", "PingFang SC", serif' : 'bold 14.5px "PingFang SC", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.text, p.x, p.y - 10 - t * 24);
      ctx.restore();
    }
    ctx.restore();

    // Stage 2: Opponent thinking roving orb
    if (!displayEnded && displayTurn !== activeSeat && !isCouple && st.mode !== 'tutorial') {
      const oppCol = getSeatColorForCurrentMode(displayTurn || 2).rgb;
      const orbCx = viewW / 2 + Math.cos(now * 0.0038) * 26;
      const orbCy = boardRect.y + 16 + Math.sin(now * 0.0076) * 4;
      ctx.save();
      const og = ctx.createRadialGradient(orbCx, orbCy, 1, orbCx, orbCy, 11);
      og.addColorStop(0, `rgba(${oppCol}, 0.72)`);
      og.addColorStop(0.5, `rgba(${oppCol}, 0.25)`);
      og.addColorStop(1, `rgba(${oppCol}, 0)`);
      ctx.fillStyle = og;
      ctx.beginPath(); ctx.arc(orbCx, orbCy, 11, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = `rgba(${oppCol}, 0.92)`;
      ctx.beginPath(); ctx.arc(orbCx, orbCy, 2.8, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    // Stage 2: Opponent steal restrained crimson edge vignette
    if (st.stealVignette) {
      const svDt = now - st.stealVignette.born;
      if (svDt >= 0 && svDt < st.stealVignette.dur) {
        const svP = svDt / st.stealVignette.dur;
        const svA = Math.sin(svP * Math.PI) * 0.26;
        ctx.save();
        const svGrad = ctx.createRadialGradient(viewW * 0.5, viewH * 0.5, Math.min(viewW, viewH) * 0.34, viewW * 0.5, viewH * 0.5, Math.max(viewW, viewH) * 0.74);
        svGrad.addColorStop(0, 'rgba(188, 66, 62, 0)');
        svGrad.addColorStop(1, `rgba(188, 66, 62, ${svA.toFixed(3)})`);
        ctx.fillStyle = svGrad;
        ctx.fillRect(0, 0, viewW, viewH);
        ctx.restore();
      } else {
        st.stealVignette = null;
      }
    }

    // Stage 2: VS Intro ceremony ribbon (~1.8s, non-blocking & tap-to-skip)
    if (st.vsIntro && now < st.vsIntro.until && !st.modal) {
      const vDt = now - st.vsIntro.born;
      const vTotal = Math.max(1, st.vsIntro.until - st.vsIntro.born);
      const fadeIn = Math.min(1, vDt / 220);
      const fadeOut = Math.min(1, Math.max(0, (st.vsIntro.until - now) / 340));
      const vAlpha = Math.min(fadeIn, fadeOut);
      const slide = (1 - fadeIn) * 14;
      const boxW = Math.min(276, viewW - 54);
      const boxH = 82;
      const bx = Math.round((viewW - boxW) / 2);
      const by = Math.round(boardRect.y + boardRect.h * 0.36) + slide;
      ctx.save();
      ctx.globalAlpha = vAlpha;
      wxUi.roundRectPath(ctx, bx, by, boxW, boxH, 20);
      ctx.fillStyle = st.vsIntro.isVersus ? 'rgba(20, 28, 46, 0.88)' : 'rgba(252, 248, 240, 0.92)';
      ctx.fill();
      ctx.strokeStyle = st.vsIntro.isVersus ? 'rgba(232, 213, 168, 0.36)' : 'rgba(186, 168, 146, 0.38)';
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = st.vsIntro.isVersus ? 'rgba(244, 232, 193, 0.78)' : '#8A8075';
      ctx.font = wxFont.font(11, 400);
      ctx.fillText(st.vsIntro.title, viewW / 2, by + 22);

      ctx.font = wxFont.font(15.5, 600);
      ctx.fillStyle = st.vsIntro.p1Color;
      ctx.textAlign = 'right';
      ctx.fillText(st.vsIntro.p1Name, viewW / 2 - 22, by + 54);

      ctx.textAlign = 'center';
      ctx.fillStyle = st.vsIntro.isVersus ? '#F0CA74' : '#B89B72';
      ctx.font = wxFont.font(13, 700);
      ctx.fillText('VS', viewW / 2, by + 54);

      ctx.textAlign = 'left';
      ctx.fillStyle = st.vsIntro.p2Color;
      ctx.font = wxFont.font(15.5, 600);
      ctx.fillText(st.vsIntro.p2Name, viewW / 2 + 22, by + 54);
      ctx.restore();
    } else if (st.vsIntro && now >= st.vsIntro.until) {
      st.vsIntro = null;
    }

    if (st.mode === 'streak' && st.nextRival) {
      const liveTotal = (st.totalScore || 0) + (es.commercialScore || 0);
      const gap = st.nextRival.score - liveTotal;
      if (gap > 0 && gap <= 300) {
        wxUi.drawPill(ctx, viewW / 2 - 115, boardRect.y + 6, 230, 22, `距离超越「${st.nextRival.nickname}」还差 ${gap} 分`, {
          isNight: false, fill: 'rgba(255, 249, 240, 0.88)', textColor: '#B55B43', font: '11px sans-serif'
        });
      }
    }

    // Strict synchronized bottom status & dice button coupling (aligned with die landing & AI replay)
    const isEnded = displayEnded;
    const isAiReplaying = aiReplayActive;
    const isMyTurn = !isEnded && !isAiReplaying && displayTurn === activeSeat;
    const isRollPhase = !isEnded && !isAiReplaying && es.phase === 'roll';
    const isDrawPhase = !isEnded && !isAiReplaying && es.phase === 'draw';
    const safeSteps = isDrawPhase ? Math.max(0, Number(es.stepsLeft) || 0) : 0;
    const safeRolled = isDrawPhase ? Math.max(1, Number(es.rolledValue) || safeSteps || 1) : 0;
    const oppSeatNum = isAiReplaying && st.aiReplay && st.aiReplay.seat
      ? st.aiReplay.seat
      : (displayTurn !== activeSeat ? displayTurn : (activeSeat === 1 ? 2 : 1));
    const oppName = cleanDisplayNickname(
      getSeatLabel(oppSeatNum, st.mode === 'room' ? (isCouple ? 'TA' : '对手') : '对手'),
      isCouple ? 'TA' : '对手'
    );

    const coachY = layout.coachY;
    const soloRivalNames = ['小猫头鹰', '小狐狸', '小刺猬', '小鹿', '小鲸鱼'];
    const displayOppName = (!isVersus && !isCouple && st.mode !== 'room')
      ? soloRivalNames[((st.stageNum || 1) - 1) % soloRivalNames.length]
      : oppName;
    const isDieTumbling = isDieTumblingAt(now, st.dieAnim);
    const hasQueuedDie = Boolean(st.queuedDieAnim && now < st.queuedDieAnim.startedAt);
    const hideStepsWhileRolling = Boolean(isDieTumbling && isMyTurn && isDrawPhase);

    // Derive exact step countdown during staggered opponent/AI replay
    let replayRolling = false;
    let replaySkipped = false;
    let replayRolledVal = 0;
    let replayStepsLeft = 0;
    if (isAiReplaying && st.aiReplay) {
      replayRolling = Boolean(
        (st.aiReplay.rollDoneAt > 0 && now < st.aiReplay.rollDoneAt) ||
        (st.queuedDieAnim && now < st.queuedDieAnim.startedAt) ||
        (st.dieAnim && st.dieAnim.seat === st.aiReplay.seat && isDieTumbling)
      );
      replaySkipped = Boolean(st.aiReplay.skipped);
      replayRolledVal = Math.max(1, Number(st.aiReplay.rolledValue) || (st.aiReplay.edgeStarts || []).length || 1);
      const starts = Array.isArray(st.aiReplay.edgeStarts) ? st.aiReplay.edgeStarts : [];
      const doneEdges = starts.filter((t) => now >= t + AI_EDGE_DRAW_MS).length;
      replayStepsLeft = Math.max(1, starts.length - doneEdges);
    }

    let coachMsg = '';
    if (isEnded) {
      coachMsg = isCouple ? '星图已温柔绘成' : '本局星图已绘成，正在结算…';
    } else if (isAiReplaying) {
      if (replayRolling) {
        coachMsg = `${displayOppName}回合 · 正在摇步数…`;
      } else if (replaySkipped) {
        coachMsg = `${displayOppName}步数超出可连线 · 跳过回合`;
      } else {
        coachMsg = `${displayOppName}连线中 · 剩 ${replayStepsLeft} 步`;
      }
    } else if (hideStepsWhileRolling) {
      coachMsg = st.dieAnim && st.dieAnim.viaShake ? '摇一摇掷骰中…' : '正在摇步数…';
    } else if (isMyTurn && isRollPhase) {
      coachMsg = (st.rollingInFlight || isDieTumbling || hasQueuedDie)
        ? '正在摇步数…'
        : '轻触星环或翻腕摇一摇';
    } else if (isMyTurn && isDrawPhase) {
      coachMsg = st.selectedStar !== null
        ? `再点一颗亮环星星完成连线 · 剩 ${safeSteps} 步`
        : `轮到你 · 连结两颗星（剩 ${safeSteps} 步）`;
    } else if (!isMyTurn && (isRollPhase || isDieTumbling || hasQueuedDie)) {
      coachMsg = `${displayOppName}回合 · 正在摇步数…`;
    } else {
      coachMsg = `${displayOppName}连线中 · 剩 ${safeSteps} 步`;
    }

    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const coachFont = wxFont.font(14, isMyTurn ? 500 : 400);
    ctx.font = coachFont;
    ctx.fillStyle = isMyTurn ? inkMain : inkMuted;
    if (!isEnded) {
      const turnColHex = getSeatColorForCurrentMode(displayTurn || 1).hex;
      const tw = typeof ctx.measureText === 'function' ? ctx.measureText(coachMsg).width : coachMsg.length * 14;
      const dotX = viewW / 2 - tw / 2 - 10;
      ctx.fillStyle = turnColHex;
      ctx.beginPath();
      ctx.arc(dotX, coachY, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = isMyTurn ? inkMain : inkMuted;
      ctx.fillText(coachMsg, viewW / 2 + 4, coachY);
    } else {
      ctx.fillText(coachMsg, viewW / 2, coachY);
    }
    ctx.restore();

    const orbCanTap = isMyTurn && isRollPhase && !isBoardInputLocked(now);
    const orbR = layout.orbR || 32;
    const orbCy = layout.orbCy;
    const orbLabelY = layout.orbLabelY;
    const mySeatCol = getSeatColorForCurrentMode(activeSeat);
    const orbPulse = orbCanTap ? (0.5 + 0.5 * Math.sin(now * 0.005)) : 0;
    const orbBreathScale = orbCanTap ? (1 + 0.025 * Math.sin(now * 0.005)) : 1;

    if (orbCanTap) {
      ctx.save();
      const haloRgb = isNight ? mySeatCol.rgb : '241, 194, 122';
      const halo = ctx.createRadialGradient(viewW / 2, orbCy, orbR * 0.45, viewW / 2, orbCy, orbR + 16 + orbPulse * 6);
      halo.addColorStop(0, `rgba(${haloRgb}, ${(0.26 + orbPulse * 0.18).toFixed(3)})`);
      halo.addColorStop(1, `rgba(${haloRgb}, 0)`);
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(viewW / 2, orbCy, orbR + 16 + orbPulse * 6, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(viewW / 2, orbCy);
    ctx.scale(orbBreathScale, orbBreathScale);
    if (isNight) {
      // Organic celestial astrolabe ring fused into the deep starry sky
      const ringCol = (!isMyTurn || isEnded)
        ? 'rgba(186, 200, 222, 0.34)'
        : (orbCanTap ? `rgba(${mySeatCol.rgb}, 0.88)` : `rgba(${mySeatCol.rgb}, 0.58)`);
      ctx.beginPath();
      ctx.arc(0, 0, orbR, 0, Math.PI * 2);
      ctx.fillStyle = orbCanTap ? `rgba(${mySeatCol.rgb}, 0.14)` : 'rgba(16, 28, 46, 0.52)';
      ctx.fill();
      ctx.strokeStyle = ringCol;
      ctx.lineWidth = orbCanTap ? 1.5 : 1.1;
      ctx.stroke();
      // Subtle inner celestial hairline ring
      ctx.beginPath();
      ctx.arc(0, 0, orbR - 4.5, 0, Math.PI * 2);
      ctx.strokeStyle = orbCanTap ? `rgba(${mySeatCol.rgb}, 0.36)` : 'rgba(218, 226, 238, 0.16)';
      ctx.lineWidth = 0.8;
      ctx.stroke();
      // Glowing miniature star-pips along the top arc when drawing steps (only after die lands!)
      if (isDrawPhase && safeSteps > 0 && !isEnded && !hideStepsWhileRolling && !isDieTumbling) {
        const totalPips = Math.max(safeSteps, safeRolled || safeSteps);
        for (let pi = 0; pi < totalPips; pi++) {
          const ang = -Math.PI * 0.78 + (totalPips === 1 ? 0.28 * Math.PI : (pi / (totalPips - 1)) * Math.PI * 0.56);
          const px = Math.cos(ang) * (orbR + 6);
          const py = Math.sin(ang) * (orbR + 6);
          const litPip = pi < safeSteps;
          ctx.beginPath();
          ctx.arc(px, py, litPip ? 2.4 : 1.6, 0, Math.PI * 2);
          ctx.fillStyle = litPip ? mySeatCol.hex : 'rgba(218, 226, 238, 0.22)';
          ctx.fill();
        }
      }
    } else {
      wxUi.drawWatercolorCircle(ctx, 0, 0, orbR, {
        mode: visualMode,
        accentRgb: (isMyTurn && isCouple) ? mySeatCol.rgb : null,
        lockedNeutral: !isMyTurn || isEnded,
        disabled: !orbCanTap,
        disabledAlpha: isMyTurn && isDrawPhase ? 0.86 : 0.68
      });
    }

    const innerInk = (!isMyTurn || isEnded)
      ? (isNight ? 'rgba(218, 226, 238, 0.62)' : 'rgba(84, 76, 68, 0.68)')
      : (isNight ? '#FAF0D7' : '#3A3530');

    if (isEnded) {
      wxUi.drawDiePips(ctx, 0, -8, 19, 'done', innerInk);
    } else if (isAiReplaying) {
      if (replayRolling) {
        drawAssetIcon('iconDice', 0, -8, 20, { isNight, color: innerInk });
      } else {
        wxUi.drawDiePips(ctx, 0, -8, 19, replayRolledVal, innerInk);
      }
    } else if (hideStepsWhileRolling) {
      drawAssetIcon('iconDice', 0, -8, 22, { isNight, color: innerInk });
    } else if (isMyTurn && isRollPhase) {
      // Subtle periodic wrist-shake wobble cue on the die icon when ready to roll
      const wobblePhase = (now % 3000) / 360;
      const wobbleAng = (orbCanTap && wobblePhase < 1)
        ? Math.sin(wobblePhase * Math.PI * 4) * 0.17 * (1 - wobblePhase)
        : 0;
      ctx.save();
      ctx.translate(0, -8);
      if (wobbleAng) ctx.rotate(wobbleAng);
      drawAssetIcon('iconDice', 0, 0, 22, { isNight, color: innerInk });
      ctx.restore();
    } else if (isMyTurn && isDrawPhase) {
      wxUi.drawDiePips(ctx, 0, -8, 19, safeRolled, innerInk);
    } else if (!isMyTurn && (isRollPhase || isDieTumbling || hasQueuedDie)) {
      drawAssetIcon('iconDice', 0, -8, 20, { isNight, color: innerInk });
    } else {
      wxUi.drawDiePips(ctx, 0, -8, 19, safeRolled, innerInk);
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = innerInk;
    ctx.font = wxFont.font(11, isMyTurn ? 500 : 400);
    let orbLabel = '摇步数';
    if (isEnded) {
      orbLabel = '本局完成';
    } else if (isAiReplaying) {
      orbLabel = replayRolling ? '对手回合' : (replaySkipped ? '跳过回合' : `剩 ${replayStepsLeft} 步`);
    } else if (hideStepsWhileRolling) {
      orbLabel = '摇步中…';
    } else if (isMyTurn && isRollPhase) {
      orbLabel = (st.rollingInFlight || isDieTumbling || hasQueuedDie) ? '摇步中…' : '摇步数';
    } else if (isMyTurn && isDrawPhase) {
      orbLabel = `剩 ${safeSteps} 步`;
    } else if (!isMyTurn && (isRollPhase || isDieTumbling || hasQueuedDie)) {
      orbLabel = '对手回合';
    } else {
      orbLabel = `剩 ${safeSteps} 步`;
    }
    ctx.fillText(orbLabel, 0, orbLabelY - orbCy);
    ctx.restore();

    const onOrbTap = () => {
      if (!orbCanTap || isBoardInputLocked(Date.now())) return;
      applyPlayerAction({ type: 'roll', seat: activeSeat });
    };
    hits.addCircle('game_orb', viewW / 2, orbCy, orbR + 4, onOrbTap);

    if (st.dieAnim) {
      wxUi.drawRollingDieOverlay(ctx, boardRect.x + boardRect.w / 2, boardRect.y + boardRect.h * 0.48, st.dieAnim, now, isNight);
      const rollMs = Number(st.dieAnim.rollMs) || DICE_TIMING.rollMs;
      const settleMs = Number(st.dieAnim.settleMs) || DICE_TIMING.settleMs;
      const holdMs = Number(st.dieAnim.holdMs) || DICE_TIMING.holdMs;
      const settleStart = st.dieAnim.settledAt != null
        ? Math.max(st.dieAnim.startedAt + rollMs, st.dieAnim.settledAt)
        : (st.dieAnim.startedAt + rollMs);
      if (!st.dieAnim.pending && now > settleStart + settleMs + holdMs) {
        st.dieAnim = null;
      } else if (st.dieAnim.pending && now - st.dieAnim.startedAt > 6000) {
        st.dieAnim = null;
        st.rollingInFlight = false;
      }
    }
  }
  function drawStarryFolioCard(ctx, x, y, w, h, opts = {}) {
    const r = opts.radius != null ? opts.radius : 20;
    const fill = opts.fill || 'rgba(11, 22, 38, 0.86)';
    const stroke = opts.stroke || 'rgba(232, 184, 109, 0.24)';
    ctx.save();
    wxUi.roundRectPath(ctx, x, y + 6, w, h, r);
    ctx.fillStyle = 'rgba(4, 10, 20, 0.36)';
    ctx.fill();
    wxUi.roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = opts.lineWidth != null ? opts.lineWidth : 1;
    ctx.stroke();
    ctx.restore();
  }

  function drawStarryActionPill(ctx, x, y, w, h, label, opts = {}) {
    const variant = opts.variant || 'gold';
    const disabled = Boolean(opts.disabled);
    const alpha = disabled ? (opts.disabledAlpha != null ? opts.disabledAlpha : 0.45) : 1;
    const isRose = variant === 'rose';
    const isGold = variant === 'gold';
    const fill = isRose
      ? 'rgba(228, 132, 139, 0.22)'
      : (isGold ? 'rgba(232, 184, 109, 0.14)' : 'rgba(180, 204, 232, 0.08)');
    const stroke = isRose
      ? 'rgba(228, 132, 139, 0.56)'
      : (isGold ? 'rgba(232, 184, 109, 0.54)' : 'rgba(180, 204, 232, 0.26)');
    const textCol = opts.textColor || (isRose ? '#FCEAEF' : (isGold ? '#F6EBCE' : '#D4E0EE'));
    const r = opts.radius != null ? opts.radius : h / 2;

    ctx.save();
    ctx.globalAlpha = alpha;
    wxUi.roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = isGold || isRose ? 1.1 : 0.95;
    ctx.stroke();

    if (opts.starNodes && !disabled) {
      const nodeCol = isRose ? 'rgba(238, 162, 168, 0.85)' : 'rgba(232, 184, 109, 0.82)';
      ctx.fillStyle = nodeCol;
      for (const nx of [x + 18, x + w - 18]) {
        const ny = y + h / 2;
        ctx.beginPath();
        ctx.moveTo(nx, ny - 3.2);
        ctx.lineTo(nx + 1.1, ny - 1.1);
        ctx.lineTo(nx + 3.2, ny);
        ctx.lineTo(nx + 1.1, ny + 1.1);
        ctx.lineTo(nx, ny + 3.2);
        ctx.lineTo(nx - 1.1, ny + 1.1);
        ctx.lineTo(nx - 3.2, ny);
        ctx.lineTo(nx - 1.1, ny - 1.1);
        ctx.closePath();
        ctx.fill();
      }
    }

    if (label) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = textCol;
      ctx.font = opts.font || wxFont.font(15, 400);
      ctx.fillText(label, x + w / 2, y + h / 2 + 0.5);
    }
    ctx.restore();
  }

  function renderModal(now) {
    if (!st.modal) return;
    const isNight = isNightVisual();
    const visualMode = getActiveVisualMode();
    const isFullPage = st.modal === 'leaderboard' || st.modal === 'collection' || st.modal === 'room' || st.modal === 'result';
    ctx.save();
    if (isFullPage) {
      if (st.modal === 'room') {
        assets.drawCoverWallpaper(ctx, visualMode, viewW, viewH, dpr);
      } else if (st.modal === 'result') {
        const info = st.resultInfo || {};
        const resMode = (info.mode === 'couple' || isCoupleMatch()) ? 'couple' : (info.isVersus ? 'versus' : 'solo');
        assets.drawCoverWallpaper(ctx, resMode, viewW, viewH, dpr);
      } else {
        assets.drawCoverWallpaper(ctx, 'solo', viewW, viewH, dpr);
      }
    } else {
      ctx.fillStyle = isNight ? 'rgba(14, 20, 32, 0.56)' : 'rgba(60, 52, 44, 0.34)';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    ctx.restore();

    // Capture background touches while modal is open
    hits.addRect('modal_backdrop', 0, 0, viewW, viewH, () => {}, 10);

    const cardW = Math.min(340, viewW - 32);
    const cx = (viewW - cardW) / 2;

    if (st.modal === 'pause') {
      const pW = Math.min(300, viewW - 56);
      const pH = 296;
      const px = Math.round((viewW - pW) / 2);
      const py = Math.round((viewH - pH) / 2);
      drawStarryFolioCard(ctx, px, py, pW, pH, { radius: 24, fill: 'rgba(11, 22, 38, 0.84)', stroke: 'rgba(232, 184, 109, 0.24)' });

      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#F2E7CF';
      ctx.font = wxFont.font(20, 400, 'serif');
      ctx.fillText('暂停观星', viewW / 2, py + 44);
      // Hairline celestial divider
      ctx.strokeStyle = 'rgba(232, 184, 109, 0.22)';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(px + 42, py + 68);
      ctx.lineTo(viewW / 2 - 10, py + 68);
      ctx.moveTo(viewW / 2 + 10, py + 68);
      ctx.lineTo(px + pW - 42, py + 68);
      ctx.stroke();
      ctx.fillStyle = 'rgba(232, 184, 109, 0.72)';
      ctx.beginPath();
      ctx.arc(viewW / 2, py + 68, 2, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      const btnW = pW - 68, btnX = px + 34;
      drawStarryActionPill(ctx, btnX, py + 96, btnW, 44, '继续观星', {
        variant: 'gold', starNodes: true, font: wxFont.font(15, 400)
      });
      hits.addRect('pause_resume', btnX, py + 96, btnW, 44, () => { audio.select(); st.modal = null; }, 11);

      drawStarryActionPill(ctx, btnX, py + 158, btnW, 42, '重新开局', {
        variant: 'moon', font: wxFont.font(14.5, 400)
      });
      hits.addRect('pause_restart', btnX, py + 158, btnW, 42, () => {
        audio.select(); st.modal = null;
        if (st.mode === 'streak') startStreakMatch({ restart: true });
        else if (st.mode === 'room') roomSocket.rematch(st.roomPresetKey, st.roomKind);
      }, 11);

      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(218, 226, 238, 0.60)';
      ctx.font = wxFont.font(13.5, 300);
      ctx.fillText('返回首页', viewW / 2, py + 242);
      ctx.restore();
      hits.addRect('pause_home', btnX, py + 222, btnW, 40, () => {
        audio.select(); clearAllTimers();
        if (st.mode === 'room') { exitRoomModal(); }
        st.modal = null; st.screen = 'home'; refreshProfile();
      }, 11);
      return;
    }
    if (st.modal === 'rescue') {
      const cardH = 264;
      const cy = (viewH - cardH) / 2;
      // Clean rounded warm-paper card with fine soft gray-brown border & diffused shadow (no blurry tape)
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, {
        isNight: false,
        radius: 24,
        fill: '#FAF7F1',
        border: true,
        stroke: 'rgba(138, 126, 114, 0.24)',
        lineWidth: 1
      });

      const liveHudTotal = (st.totalScore || 0) + ((st.engineState && st.engineState.commercialScore) || 0);
      const ri = st.rescueInfo
        ? { stageNum: st.rescueInfo.stageNum || st.stageNum, totalScore: Math.max(Number(st.rescueInfo.totalScore) || 0, liveHudTotal) }
        : { totalScore: liveHudTotal, stageNum: st.stageNum };

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#C96D54';
      ctx.font = wxFont.font(12, 500);
      ctx.fillText('星光挽留', viewW / 2, cy + 40);
      ctx.fillStyle = '#3A342E';
      ctx.font = wxFont.font(18.5, 500);
      ctx.fillText('今夜的连胜还在微亮中', viewW / 2, cy + 76);
      ctx.fillStyle = '#7A7167';
      ctx.font = wxFont.font(13, 400);
      ctx.fillText(`当前累计 ${ri.totalScore} 分 · 第 ${ri.stageNum} 局`, viewW / 2, cy + 108);
      ctx.restore();

      wxUi.drawPill(ctx, cx + 22, cy + 138, cardW - 44, 46, '保留连胜与总分，重开本局', {
        isNight: false,
        active: true,
        activeFill: '#D97D64',
        textColor: '#FFFDF9',
        shadow: true,
        font: wxFont.font(14, 500)
      });
      hits.addRect('rescue_keep', cx + 22, cy + 138, cardW - 44, 46, async () => {
        if (!adManager || adManager.busy) return;
        const adRes = await adManager.showRewardAd('revive', { stageNum: st.stageNum });
        if (!adRes.success) { showToast(adRes.toast || '暂未完成观看'); return; }
        const res = await transport.reviveStreak({ userId: st.userId, runId: st.runId, adToken: adRes.adToken });
        if (res && res.ok && res.data && res.data.seed) {
          st.modal = null;
          st.revivedInStage = 1;
          st.actionLog = [];
          st.hintsLeft = 2;
          st.lastHintAt = 0;
          syncFromEngineState(Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: res.data.seed }), [], true);
          showToast('星光挽留成功，保留总分再试一局！');
        }
      }, 11);

      wxUi.drawPill(ctx, cx + 22, cy + 196, cardW - 44, 38, '先这样吧，收下今夜星光', { isNight, font: '12.5px sans-serif' });
      hits.addRect('rescue_decline', cx + 22, cy + 196, cardW - 44, 38, async () => {
        st.modal = null;
        const es = st.engineState;
        const lossDust = calcSoloStardust(es);
        let data = {};
        if (st.runId) {
          const res = await transport.finishStreakLoss({
            userId: st.userId,
            runId: st.runId,
            earnedStardust: lossDust,
            nickname: st.nickname
          });
          data = (res && res.data) || {};
        } else {
          await grantMatchStardustOnce(`streak_decline_${Date.now()}`, lossDust);
          data = { earnedStardust: lossDust, collection: st.collection };
        }
        const verified = data.verifiedScore != null ? data.verifiedScore : ((es && es.commercialScore) || 0);
        st.totalScore = data.totalScore != null ? data.totalScore : (st.totalScore + verified);
        if (data.collection) st.collection = data.collection;
        st.activeRun = null;
        st.pendingNextStage = null;
        st.consecutiveWins = 0;
        trackEvent('run_end', { runId: st.runId, reachedStage: st.stageNum, totalScore: st.totalScore });
        const rich = buildResultEnrichment(es, {
          mode: 'streak',
          won: false,
          stageNum: st.stageNum,
          finalScore: st.totalScore,
          earnedStardust: data.earnedStardust || 0
        });
        presentResultModal(Object.assign({
          mode: 'streak',
          badgeText: `连胜止步第 ${st.stageNum} 局`,
          headline: StreakConfig.formatGentleEnding(es ? es.seed : 1, es ? es.stars.length : 8),
          sub: `本轮共累计 ${st.totalScore} 分 · 已纳入星光榜`,
          stampScore: st.totalScore,
          stageScore: verified,
          earnedStardust: data.earnedStardust || 0,
          nextBtnText: '开启新一轮闯星'
        }, rich), true);
      }, 11);
      return;
    }

    if (st.modal === 'result') {
      const info = st.resultInfo || {};
      const isCoupleRes = info.mode === 'couple' || isCoupleMatch();
      const isVersusRes = Boolean(info.isVersus || (info.mode === 'room' && !isCoupleRes));
      const resMode = isCoupleRes ? 'couple' : (isVersusRes ? 'versus' : 'solo');
      const resNight = !isCoupleRes;
      const openedDt = st.resultOpenedAt ? Math.max(0, now - st.resultOpenedAt) : 500;
      const slideT = Math.min(1, openedDt / 300);
      const slideEase = 1 - Math.pow(1 - slideT, 3);
      const slideOffsetY = (1 - slideEase) * 20;

      // Top-left back arrow to return home cleanly
      const backY = Math.max(safeTop + 24, 46);
      drawAssetIcon('iconBack', 28, backY, 22, { isNight: resNight, color: resNight ? '#E8D5A8' : '#3A3530' });
      hits.addCircle('res_home', 28, backY, 26, () => {
        audio.select();
        if (st.mode === 'room') { exitRoomModal(); }
        st.modal = null; st.screen = 'home'; refreshProfile();
      }, 11);

      // Centered crisp cream-white postcard (1:1 v3-06)
      const postW = Math.min(284, viewW - 72);
      const postH = Math.min(392, Math.max(336, viewH - 250));
      const postX = Math.round((viewW - postW) / 2);
      const postY = Math.max(backY + 30, Math.round((viewH - (postH + 124)) / 2)) + slideOffsetY;

      ctx.save();
      ctx.globalAlpha = Math.max(0.12, slideEase);

      // Starry celestial folio card (translucent Prussian blue + matte-gold hairline for night; warm cream for couple)
      ctx.save();
      if (resNight) {
        wxUi.roundRectPath(ctx, postX, postY, postW, postH, 22);
        ctx.fillStyle = 'rgba(13, 24, 41, 0.84)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 198, 128, 0.36)';
        ctx.lineWidth = 1.0;
        ctx.stroke();
        wxUi.roundRectPath(ctx, postX + 9.5, postY + 9.5, postW - 19, postH - 19, 15);
        ctx.strokeStyle = 'rgba(232, 198, 128, 0.16)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
      } else {
        ctx.fillStyle = 'rgba(92, 82, 70, 0.12)';
        ctx.fillRect(postX + 2, postY + 10, postW, postH);
        ctx.fillStyle = '#FAF9F6';
        ctx.fillRect(postX, postY, postW, postH);
        ctx.strokeStyle = 'rgba(196, 182, 162, 0.44)';
        ctx.lineWidth = 1;
        ctx.strokeRect(postX + 10.5, postY + 10.5, postW - 21, postH - 21);
      }
      // Faint watercolor star postmark in top-right corner
      ctx.globalAlpha = Math.max(0.08, slideEase * 0.42);
      wxUi.drawPostmark(ctx, postX + postW - 38, postY + 34, 17, '星绘', {
        isNight: false,
        angle: -0.18,
        waves: false,
        color: isCoupleRes ? 'rgba(206, 128, 138, 0.72)' : 'rgba(186, 134, 96, 0.72)',
        font: wxFont.font(8.5, 500)
      });
      ctx.restore();

      // Miniature constellation artwork inside postcard
      const artPadX = 28;
      const artW = postW - artPadX * 2;
      const artH = Math.round(postH * 0.48);
      const artX = postX + artPadX;
      const artY = postY + 26;
      const art = info.artSnapshot || (st.engineState ? { stars: st.engineState.stars || [], edges: st.engineState.edges || [], triangles: st.engineState.triangles || [] } : { stars: [], edges: [], triangles: [] });

      if (art.stars && art.stars.length > 0) {
        const vpMini = Engine.computeViewportTransform(artW, artH);
        const washImg = assets.get('watercolorWash');
        const connected = new Set();
        for (const e of art.edges || []) { connected.add(e.a); connected.add(e.b); }
        ctx.save();
        ctx.beginPath(); ctx.rect(artX - 4, artY - 4, artW + 8, artH + 8); ctx.clip();
        ctx.translate(artX + vpMini.offsetX, artY + vpMini.offsetY);
        ctx.scale(vpMini.scale, vpMini.scale);
        for (const t of art.triangles || []) {
          const A = art.stars[t.a], B = art.stars[t.b], C = art.stars[t.c];
          if (!A || !B || !C) continue;
          Renderer.drawWatercolorTriangle(ctx, A, B, C, Renderer.getSeatColorForMode(t.owner || 1, isCoupleRes ? 'couple' : 'solo').rgb, 1, resNight, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
        }
        for (const e of art.edges || []) {
          const A = art.stars[e.a], B = art.stars[e.b];
          if (!A || !B) continue;
          const eCol = Renderer.getSeatColorForMode(e.owner || 1, isCoupleRes ? 'couple' : 'solo').rgb;
          Renderer.drawPencilLine(ctx, A, B, `rgba(${eCol}, 0.72)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 2.1);
        }
        for (const s of art.stars) {
          const isConn = connected.size === 0 || connected.has(s.id);
          ctx.save();
          if (!isConn) ctx.globalAlpha = 0.16;
          if (typeof Renderer.drawCelestialStar === 'function') {
            Renderer.drawCelestialStar(ctx, s.x, s.y, isConn ? 8.5 : 5.5, {
              glowRgb: s.id % 2 === 0 ? '232, 184, 109' : '127, 176, 214',
              coreHex: '#FFF6E0',
              phase: s.phase || 0,
              t: now
            });
          } else {
            Renderer.drawChubbyStar(ctx, s.x, s.y, isConn ? 14 : 9, {
              mood: 'idle', isNight: resNight, t: now, phase: s.phase || 0,
              color: { r: 232, g: 184, b: 109 }
            });
          }
          ctx.restore();
        }
        ctx.restore();
      }

      // Postcard Typography (v3-06: NO.1210 · 折纸船座 / highlight / 2026 · 12 · 10 晴夜手绘)
      const titleY = artY + artH + 34;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = resNight ? '#FAF0D7' : '#2E2A26';
      ctx.font = wxFont.font(19, 500);
      const mainTitle = isCoupleRes
        ? `${(info.coupleNames && info.coupleNames[0]) || '我'} & ${(info.coupleNames && info.coupleNames[1]) || 'TA'} · 《${info.coupleConstellationName || '心动'}》`
        : `${info.won ? '胜局' : (info.isDraw ? '平局' : '惜败')} · ${info.myScore != null ? info.myScore : 0} : ${info.oppScore != null ? info.oppScore : 0}`;
      ctx.fillText(mainTitle, viewW / 2, titleY);

      ctx.fillStyle = resNight ? 'rgba(218, 226, 238, 0.80)' : '#5C564F';
      ctx.font = wxFont.font(13.5, 400);
      const subLine = isCoupleRes
        ? `今夜星光共鸣 ${info.resonanceCount != null ? info.resonanceCount : (st.coupleResonanceCount || 0)} 次`
        : (info.starWhisper || info.highlightText || '星轨已落定');
      if (typeof wxFlavor.drawSpacedText === 'function') {
        wxFlavor.drawSpacedText(ctx, subLine, viewW / 2, titleY + 28, 0.8);
      } else {
        ctx.fillText(subLine, viewW / 2, titleY + 28);
      }
      // Reward & progression readout (stardust + cumulative wins)
      const dustAdd = Math.max(0, Math.floor(Number(info.earnedStardust) || 0));
      if (!isCoupleRes && !isVersusRes) {
        const stagePts = Number(info.stageScore || 0);
        const totalW = Math.max(st.consecutiveWins || 0, savedProgress.totalWins || 0);
        const parts = [];
        if (stagePts > 0) parts.push(`本局 +${stagePts} 分`);
        if (dustAdd > 0) parts.push(`+${dustAdd} 星尘`);
        parts.push(`累计 ${totalW} 胜`);
        const rewardLine = parts.join(' · ');
        ctx.fillStyle = '#E8C57B';
        ctx.font = wxFont.font(12.5, 500);
        ctx.fillText(rewardLine, viewW / 2, titleY + 52);
      } else if (dustAdd > 0) {
        const rewardLine = isCoupleRes ? `共绘奖励 +${dustAdd} 星尘` : `对局奖励 +${dustAdd} 星尘`;
        ctx.fillStyle = isCoupleRes ? '#B96F78' : '#E8C57B';
        ctx.font = wxFont.font(12.5, 500);
        ctx.fillText(rewardLine, viewW / 2, titleY + 52);
      }

      ctx.fillStyle = resNight ? 'rgba(186, 200, 222, 0.56)' : '#8A8279';
      ctx.font = wxFont.font(11.5, 400);
      const d = new Date();
      const defaultPlaque = `${d.getFullYear()} · ${String(d.getMonth() + 1).padStart(2, '0')} · ${String(d.getDate()).padStart(2, '0')}  晴夜手绘`;
      ctx.fillText(info.galleryPlaque || defaultPlaque, viewW / 2, postY + postH - 28);

      // Single harmonious gilded hairline CTA: 「下一盘新星图」
      const btnW = Math.min(208, viewW - 110);
      const btnH = 46;
      const btnX = Math.round((viewW - btnW) / 2);
      const btnY = postY + postH + 28;
      if (resNight) {
        ctx.save();
        wxUi.roundRectPath(ctx, btnX, btnY, btnW, btnH, btnH / 2);
        ctx.fillStyle = 'rgba(232, 184, 109, 0.28)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 198, 128, 0.82)';
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#FAF0D7';
        ctx.font = wxFont.font(16, 500);
        const nextCtaLabel = (st.mode === 'room' && info && info.isRandomMatch) ? '继续匹配' : '下一盘新星图';
        ctx.fillText(nextCtaLabel, btnX + btnW / 2, btnY + btnH / 2 + 0.5);
        ctx.restore();
      } else {
        wxUi.drawWatercolorBrushPill(ctx, btnX, btnY, btnW, btnH, '下一盘新星图', {
          palette: 'rose',
          textColor: '#2E2A26',
          font: wxFont.font(16, 400),
          seed: 23
        });
      }
      hits.addRect('res_next', btnX, btnY, btnW, btnH, () => {
        audio.select();
        st.modal = null;
        if (st.mode === 'room') {
          if (info && info.isRandomMatch) {
            roomSocket.leaveRoom();
            st.screen = 'home';
            st.modal = 'room';
            st.roomKind = 'versus';
            st.roomPresetKey = 'classic';
            startRandomMatchmaking();
          } else {
            roomSocket.rematch(st.roomPresetKey, st.roomKind);
          }
        } else if (st.mode === 'streak' && st.pendingNextStage) {
          st.stageNum = st.pendingNextStage.stageNum;
          st.pendingNextStage = null;
          startStreakMatch({ restart: false });
        } else {
          startStreakMatch({ restart: true });
        }
      }, 11);

      // Bottom 2 icon+text links: 「夹进手账」 & 「保存星图」 (v3-06)
      const linkY = btnY + btnH + 28;
      const linkInk = resNight ? '#E8DFCF' : '#3A3530';
      const leftLinkX = viewW / 2 - 58;
      const rightLinkX = viewW / 2 + 58;

      drawAssetIcon('iconJournal', leftLinkX - 32, linkY, 18, { isNight: resNight, color: linkInk });
      ctx.fillStyle = linkInk;
      ctx.font = wxFont.font(13.5, 400);
      ctx.textAlign = 'left';
      ctx.fillText('夹进手账', leftLinkX - 18, linkY + 0.5);
      hits.addRect('res_journal', leftLinkX - 46, linkY - 18, 96, 36, () => {
        audio.select();
        saveJournalEntry(info);
        showToast('已夹进观星手账');
        openCollectionModal('journal');
      }, 11);

      drawAssetIcon('iconSave', rightLinkX - 32, linkY, 18, { isNight: resNight, color: linkInk });
      ctx.fillStyle = linkInk;
      ctx.font = wxFont.font(13.5, 400);
      ctx.textAlign = 'left';
      ctx.fillText('保存星图', rightLinkX - 18, linkY + 0.5);
      hits.addRect('res_share', rightLinkX - 46, linkY - 18, 96, 36, () => {
        audio.select();
        if (typeof saveCouplePosterToAlbum === 'function' && isCoupleRes) {
          saveCouplePosterToAlbum(info);
        } else {
          const art = info.artSnapshot || (st.engineState ? {
            stars: (st.engineState.stars || []).map((s) => ({ id: s.id, x: s.x, y: s.y, gold: Boolean(s.gold), pulsar: Boolean(s.pulsar) })),
            edges: (st.engineState.edges || []).map((e) => ({ a: e.a, b: e.b, owner: e.owner })),
            triangles: (st.engineState.triangles || []).map((t) => ({ a: t.a, b: t.b, c: t.c, owner: t.owner, points: t.points }))
          } : { stars: [], edges: [], triangles: [] });
          saveCollectionPosterToAlbum({
            kind: 'journal',
            entry: {
              title: info.constellationTitle || info.title || '观星明信片',
              plaque: info.galleryPlaque || formatCoupleDatePlaque(new Date()),
              mode: st.mode || 'streak',
              artSnapshot: art
            }
          });
        }
      }, 11);

      if (!isCoupleRes && !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined) {
        const wxPillW = 196;
        const wxPillH = 34;
        const wxPillX = Math.round((viewW - wxPillW) / 2);
        const wxPillY = Math.min(viewH - Math.max(safeBottom, 14) - wxPillH - 6, linkY + 26);
        drawStarryActionPill(ctx, wxPillX, wxPillY, wxPillW, wxPillH, '关联微信昵称 · 同步上榜', {
          variant: 'gold',
          font: wxFont.font(12.5, 400)
        });
        hits.addRect('res_wx_nick', wxPillX, wxPillY, wxPillW, wxPillH, handleNicknameEditTap, 11);
        desiredWxAuthRect = {
          tag: 'res_wx_nick',
          left: wxPillX,
          top: wxPillY,
          width: wxPillW,
          height: wxPillH,
          fallbackToEdit: true
        };
      }

      ctx.restore();
      return;
    }
    if (st.modal === 'leaderboard') {
      const topPad = Math.max(safeTop + 26, 48);
      const botPad = Math.max(safeBottom + 32, 42);
      const inkMain = '#F2E7CF';
      const inkMuted = 'rgba(218, 226, 238, 0.64)';

      // Header: Left bare '<' back arrow, Center '星光榜' + monochrome crown
      drawAssetIcon('iconBack', 28, topPad + 16, 22, { isNight: true, color: '#E8D5A8' });
      hits.addCircle('lb_close', 28, topPad + 16, 26, () => { audio.select(); st.modal = null; }, 11);

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(23, 400, 'serif');
      ctx.fillText('星光榜', viewW / 2 - 12, topPad + 16);
      drawAssetIcon('iconRank', viewW / 2 + 42, topPad + 14, 22, { isNight: true, color: '#E8B86D' });
      ctx.restore();

      // Frameless celestial tab strip with gold underline filament
      const lbTabs = [
        { k: 'daily', l: '今夜榜' },
        { k: 'weekly', l: '银河周榜' },
        { k: 'friends', l: '好友榜' }
      ];
      const tabY = topPad + 62;
      const tabW = 82;
      const tabGap = 10;
      const tabStartX = Math.round((viewW - (tabW * 3 + tabGap * 2)) / 2);
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      lbTabs.forEach((tb, idx) => {
        const bx = tabStartX + idx * (tabW + tabGap);
        const midX = bx + tabW / 2;
        const active = st.lbType === tb.k;
        ctx.fillStyle = active ? '#F5EAD4' : inkMuted;
        ctx.font = wxFont.font(13.5, active ? 500 : 300);
        ctx.fillText(tb.l, midX, tabY + 12);
        if (active) {
          wxUi.roundRectPath(ctx, midX - 14, tabY + 25, 28, 1.8, 0.9);
          ctx.fillStyle = '#E8B86D';
          ctx.fill();
        }
        hits.addRect(`lb_tab_${tb.k}`, bx, tabY - 4, tabW, 38, () => { audio.select(); openLeaderboardModal(tb.k); }, 11);
      });
      ctx.restore();

      const listTop = tabY + 54;
      const rowW = Math.min(316, viewW - 56);
      const rowX = Math.round((viewW - rowW) / 2);
      const rowH = 52;
      const rowGap = 14;
      const listH = Math.max(240, viewH - listTop - botPad - 82);

      if (st.lbType === 'friends' && wxEnv && typeof wxEnv.getOpenDataContext === 'function') {
        try {
          const openCtx = wxEnv.getOpenDataContext();
          if (openCtx && openCtx.canvas && typeof ctx.drawImage === 'function') {
            const targetW = Math.round(rowW * dpr);
            const targetH = Math.round(listH * dpr);
            if (openCtx.canvas.width !== targetW || openCtx.canvas.height !== targetH) {
              openCtx.canvas.width = targetW;
              openCtx.canvas.height = targetH;
              openCtx.postMessage({ type: 'render_friend_rank', width: rowW, height: listH, dpr, isNight: true });
            }
            ctx.drawImage(openCtx.canvas, rowX, listTop, rowW, listH);
          }
        } catch (_) {}
      } else {
        const rows = (st.lbData && Array.isArray(st.lbData.top)) ? st.lbData.top : [];
        if (!rows.length) {
          const emptyCy = listTop + Math.min(136, listH * 0.42);
          if (typeof Renderer.drawCelestialStar === 'function') {
            Renderer.drawCelestialStar(ctx, viewW / 2, emptyCy - 24, 16, { glowRgb: '232, 184, 109', coreHex: '#FFF6E0', phase: 0.4, t: now });
          } else {
            drawTelescopeEmptyIllustration(ctx, viewW / 2, emptyCy - 24, now);
          }
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = inkMuted;
          ctx.font = wxFont.font(13.5, 300);
          ctx.fillText(st.lbType === 'friends' ? '还没有好友上榜，邀请 TA 一起观星吧' : '今夜榜单虚位以待，去点亮第一颗星吧', viewW / 2, emptyCy + 28);
          ctx.restore();

          const goW = 176;
          const goH = 42;
          const goX = Math.round((viewW - goW) / 2);
          const goY = emptyCy + 54;
          drawStarryActionPill(ctx, goX, goY, goW, goH, '去点亮第一颗星', {
            variant: 'gold', starNodes: true, font: wxFont.font(14, 400)
          });
          hits.addRect('lb_go_play', goX - 4, goY - 3, goW + 8, 48, () => {
            audio.select();
            st.modal = null;
            startStreakMatch({ restart: false });
          }, 11);
        } else {
          const medalGlows = ['232, 184, 109', '186, 208, 232', '214, 152, 128'];
          const maxRows = Math.min(6, Math.floor((listH + rowGap) / (rowH + rowGap)));
          rows.slice(0, Math.max(5, maxRows)).forEach((r, idx) => {
            const ry = listTop + idx * (rowH + rowGap);
            const isSelf = r.userId === st.userId;
            drawStarryFolioCard(ctx, rowX, ry, rowW, rowH, {
              radius: 16,
              fill: isSelf ? 'rgba(232, 184, 109, 0.13)' : 'rgba(13, 26, 44, 0.48)',
              stroke: isSelf ? 'rgba(232, 184, 109, 0.42)' : 'rgba(180, 204, 232, 0.13)'
            });
            ctx.save();
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = idx < 3 ? '#E8B86D' : inkMuted;
            ctx.font = wxFont.font(16, 400);
            ctx.fillText(String(r.rank || (idx + 1)), rowX + 20, ry + rowH / 2 + 0.5);

            if (idx < 3 && typeof Renderer.drawCelestialStar === 'function') {
              Renderer.drawCelestialStar(ctx, rowX + 50, ry + rowH / 2, 7.5, {
                glowRgb: medalGlows[idx], coreHex: '#FFF6E0', phase: idx * 1.1, t: now
              });
            }

            ctx.fillStyle = isSelf ? '#F6D395' : inkMain;
            ctx.font = wxFont.font(15.5, 400);
            ctx.fillText(String(r.nickname || '星旅人').slice(0, 10), rowX + 74, ry + rowH / 2 + 0.5);

            ctx.textAlign = 'right';
            ctx.fillStyle = isSelf ? '#F6D395' : '#D8E3F0';
            ctx.font = wxFont.font(16, 400);
            ctx.fillText(String(r.score || 0), rowX + rowW - 20, ry + rowH / 2 + 0.5);
            ctx.restore();
          });
        }
      }

      // Bottom sticky translucent starry-gold bar
      const me = (st.lbData && st.lbData.me) || { rank: -1, bestScore: 0 };
      const needWxNickLb = !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
      const myRankLabel = st.lbType === 'friends'
        ? '邀请好友同榜比拼'
        : (needWxNickLb
          ? '点此同步微信昵称 · 登上星光榜'
          : (me.rank > 0 ? `我的排名 · 第 ${me.rank} 名 · ${me.bestScore} 分` : `观星昵称 · ${st.nickname}（点此修改）`));
      const footW = Math.min(296, viewW - 56);
      const footH = 46;
      const footX = Math.round((viewW - footW) / 2);
      const footY = viewH - botPad - footH;

      drawStarryActionPill(ctx, footX, footY, footW, footH, myRankLabel, {
        variant: 'gold',
        font: wxFont.font(14.5, 400)
      });
      if (st.lbType === 'friends') {
        hits.addRect('lb_share', footX, footY, footW, footH, () => {
          audio.select();
          trackEvent('share_click', { mode: 'friends_lb' });
          wxShare.shareChallenge();
        }, 11);
      } else {
        const useWxNick = !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
        hits.addRect('lb_nick', footX, footY, footW, footH, handleNicknameEditTap, 11);
        if (useWxNick) desiredWxAuthRect = { tag: 'lb_nick', left: footX, top: footY, width: footW, height: footH, fallbackToEdit: true };
      }
      return;
    }

    if (st.modal === 'collection') {
      const topPad = Math.max(safeTop + 26, 48);
      const botPad = Math.max(safeBottom + 28, 36);
      const inkMain = '#F2E7CF';
      const inkMuted = 'rgba(218, 226, 238, 0.64)';
      const activeTab = st.colTab === 'journal' ? 'journal' : 'gallery';

      // Header: Left bare '<', Center '观星手账'
      drawAssetIcon('iconBack', 28, topPad + 16, 22, { isNight: true, color: '#E8D5A8' });
      hits.addCircle('col_close', 28, topPad + 16, 26, () => { audio.select(); st.modal = null; }, 11);

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(23, 400, 'serif');
      ctx.fillText('观星手账', viewW / 2, topPad + 14);
      ctx.restore();

      // Top lightweight borderless dual-tab strip: 「星空画集」 / 「我的手账」
      const tabY = topPad + 60;
      const tabOffset = 58;
      const tabs = [
        { id: 'gallery', label: '星空画集', x: viewW / 2 - tabOffset },
        { id: 'journal', label: '我的手账', x: viewW / 2 + tabOffset }
      ];
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      for (const tb of tabs) {
        const isAct = activeTab === tb.id;
        ctx.fillStyle = isAct ? '#F5EAD4' : inkMuted;
        ctx.font = wxFont.font(14.5, isAct ? 500 : 300);
        ctx.fillText(tb.label, tb.x, tabY);
        if (isAct) {
          wxUi.roundRectPath(ctx, tb.x - 14, tabY + 13, 28, 1.8, 0.9);
          ctx.fillStyle = '#E8B86D';
          ctx.fill();
        }
        hits.addRect(`col_tab_${tb.id}`, tb.x - 44, tabY - 18, 88, 36, () => {
          if (st.colTab !== tb.id) {
            audio.select();
            st.colTab = tb.id;
          }
        }, 11);
      }
      ctx.restore();

      // Shared grand museum celestial folio frame geometry (fills center golden zone)
      const colPriH = 46;
      const colPriY = viewH - botPad - colPriH - 42;
      const cardShowW = Math.min(346, viewW - 40);
      const availCardH = colPriY - tabY - 68;
      const cardShowH = Math.min(432, Math.max(296, availCardH));
      const cardShowX = Math.round((viewW - cardShowW) / 2);
      const cardShowY = Math.round(tabY + 24 + Math.max(0, (availCardH - cardShowH) / 2));

      const drawPostcardBase = () => {
        ctx.save();
        // Ambient floating depth shadow
        ctx.shadowColor = 'rgba(2, 6, 16, 0.58)';
        ctx.shadowBlur = 28;
        ctx.shadowOffsetX = 0;
        ctx.shadowOffsetY = 12;
        const bgGrad = ctx.createLinearGradient(cardShowX, cardShowY, cardShowX, cardShowY + cardShowH);
        bgGrad.addColorStop(0, 'rgba(14, 27, 48, 0.88)');
        bgGrad.addColorStop(1, 'rgba(8, 16, 30, 0.94)');
        wxUi.roundRectPath(ctx, cardShowX, cardShowY, cardShowW, cardShowH, 18);
        ctx.fillStyle = bgGrad;
        ctx.fill();
        ctx.restore();

        // Outer champagne-gold architectural hairline
        ctx.save();
        wxUi.roundRectPath(ctx, cardShowX, cardShowY, cardShowW, cardShowH, 18);
        ctx.strokeStyle = 'rgba(232, 184, 109, 0.36)';
        ctx.lineWidth = 1.05;
        ctx.stroke();

        // Inner recessed museum mat hairline
        wxUi.roundRectPath(ctx, cardShowX + 5.5, cardShowY + 5.5, cardShowW - 11, cardShowH - 11, 13.5);
        ctx.strokeStyle = 'rgba(232, 213, 168, 0.13)';
        ctx.lineWidth = 0.75;
        ctx.stroke();

        // Four delicate celestial corner filigree brackets
        const m = 11;
        const arm = 10;
        const corners = [
          [cardShowX + m, cardShowY + m, 1, 1],
          [cardShowX + cardShowW - m, cardShowY + m, -1, 1],
          [cardShowX + m, cardShowY + cardShowH - m, 1, -1],
          [cardShowX + cardShowW - m, cardShowY + cardShowH - m, -1, -1]
        ];
        ctx.strokeStyle = 'rgba(232, 184, 109, 0.56)';
        ctx.lineWidth = 1.1;
        ctx.lineCap = 'round';
        for (const [cx, cy, dx, dy] of corners) {
          ctx.beginPath();
          ctx.moveTo(cx + dx * arm, cy);
          ctx.lineTo(cx, cy);
          ctx.lineTo(cx, cy + dy * arm);
          ctx.stroke();
        }
        ctx.restore();
      };

      const artRegionH = cardShowH - 112;
      const arrowY = cardShowY + 12 + Math.round(artRegionH / 2);
      const drawChevron = (ax, dir) => {
        ctx.save();
        // Translucent frosted midnight-gold circular gallery button
        ctx.beginPath();
        ctx.arc(ax, arrowY, 15, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(8, 16, 30, 0.56)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 213, 168, 0.32)';
        ctx.lineWidth = 0.9;
        ctx.stroke();

        ctx.strokeStyle = 'rgba(246, 232, 200, 0.88)';
        ctx.lineWidth = 1.5;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(ax - dir * 2.5, arrowY - 5.5);
        ctx.lineTo(ax + dir * 3, arrowY);
        ctx.lineTo(ax - dir * 2.5, arrowY + 5.5);
        ctx.stroke();
        ctx.restore();
      };
      const leftAx = cardShowX + 24;
      const rightAx = cardShowX + cardShowW - 24;

      if (activeTab === 'journal') {
        const entries = Array.isArray(st.journalEntries) ? st.journalEntries : [];
        drawPostcardBase();

        if (entries.length === 0) {
          ctx.save();
          wxUi.drawDashedStar(ctx, viewW / 2, cardShowY + cardShowH * 0.40, 26, true, '');
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = inkMain;
          ctx.font = wxFont.font(15, 400);
          ctx.fillText('还没有夹进手账的星图', viewW / 2, cardShowY + cardShowH * 0.66);
          ctx.fillStyle = inkMuted;
          ctx.font = wxFont.font(12, 300);
          ctx.fillText('对局结算时点「夹进手账」即可收藏', viewW / 2, cardShowY + cardShowH * 0.80);
          ctx.restore();

          const goW = Math.min(208, viewW - 108);
          const goH = 46;
          const goX = Math.round((viewW - goW) / 2);
          const goY = viewH - botPad - goH - 18;
          drawStarryActionPill(ctx, goX, goY, goW, goH, '去星空画集逛逛', {
            variant: 'gold', starNodes: true, font: wxFont.font(15, 400)
          });
          hits.addRect('col_go_gallery', goX, goY, goW, goH, () => {
            audio.select();
            st.colTab = 'gallery';
          }, 11);
          return;
        }

        const jIdx = ((st.journalIdx || 0) % entries.length + entries.length) % entries.length;
        const entry = entries[jIdx];
        const artBox = { x: cardShowX + 12, y: cardShowY + 12, w: cardShowW - 24, h: cardShowH - 96 };

        ctx.save();
        wxUi.roundRectPath(ctx, artBox.x, artBox.y, artBox.w, artBox.h, 10);
        ctx.fillStyle = '#0D192B';
        ctx.fill();
        const art = entry.artSnapshot || { stars: [], edges: [], triangles: [] };
        if (art.stars && art.stars.length > 0) {
          const vpJ = Engine.computeViewportTransform(artBox.w, artBox.h);
          const washImg = assets.get('watercolorWash');
          ctx.save();
          ctx.beginPath();
          ctx.rect(artBox.x, artBox.y, artBox.w, artBox.h);
          ctx.clip();
          ctx.translate(artBox.x + vpJ.offsetX, artBox.y + vpJ.offsetY);
          ctx.scale(vpJ.scale, vpJ.scale);
          for (const t of art.triangles || []) {
            const A = art.stars[t.a], B = art.stars[t.b], C = art.stars[t.c];
            if (!A || !B || !C) continue;
            const colRgb = Renderer.getSeatColorForMode(t.owner || 1, entry.mode === 'couple' ? 'couple' : 'solo').rgb;
            Renderer.drawWatercolorTriangle(ctx, A, B, C, colRgb, 1, true, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
          }
          for (const e of art.edges || []) {
            const A = art.stars[e.a], B = art.stars[e.b];
            if (!A || !B) continue;
            const colRgb = Renderer.getSeatColorForMode(e.owner || 1, entry.mode === 'couple' ? 'couple' : 'solo').rgb;
            Renderer.drawPencilLine(ctx, A, B, `rgba(${colRgb}, 0.90)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 2.2);
          }
          for (const s of art.stars) {
            ctx.fillStyle = '#FFF5DF';
            ctx.beginPath(); ctx.arc(s.x, s.y, 3.0, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = inkMain;
        ctx.font = wxFont.font(18, 400, 'serif');
        ctx.fillText(String(entry.title || '观星明信片').slice(0, 16), viewW / 2, cardShowY + cardShowH - 52);
        ctx.fillStyle = inkMuted;
        ctx.font = wxFont.font(12, 300);
        ctx.fillText(String(entry.plaque || `手账第 ${jIdx + 1} 页`).slice(0, 26), viewW / 2, cardShowY + cardShowH - 24);
        ctx.restore();

        if (entries.length > 1) {
          drawChevron(leftAx, -1);
          drawChevron(rightAx, 1);
          hits.addCircle('col_journal_prev', leftAx, arrowY, 24, () => {
            audio.select();
            st.journalIdx = (jIdx - 1 + entries.length) % entries.length;
          }, 11);
          hits.addCircle('col_journal_next', rightAx, arrowY, 24, () => {
            audio.select();
            st.journalIdx = (jIdx + 1) % entries.length;
          }, 11);

          const dotsY = cardShowY + cardShowH + 22;
          const showDots = Math.min(8, entries.length);
          const dotGap = 14;
          const dotsStartX = viewW / 2 - ((showDots - 1) * dotGap) / 2;
          for (let i = 0; i < showDots; i++) {
            ctx.save();
            ctx.fillStyle = i === (jIdx % showDots) ? '#E8B86D' : 'rgba(218, 226, 238, 0.28)';
            ctx.beginPath();
            ctx.arc(dotsStartX + i * dotGap, dotsY, i === (jIdx % showDots) ? 3.5 : 2.6, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        const saveW = Math.min(212, viewW - 104);
        const saveH = 46;
        const saveX = Math.round((viewW - saveW) / 2);
        const saveY = viewH - botPad - saveH - 42;
        drawStarryActionPill(ctx, saveX, saveY, saveW, saveH, '    保存这张星图', {
          variant: 'gold', font: wxFont.font(15, 400)
        });
        drawAssetIcon('iconSave', saveX + saveW / 2 - 58, saveY + saveH / 2, 18, { isNight: true, color: '#F6EBCE' });
        hits.addRect('col_journal_save', saveX, saveY, saveW, saveH, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'journal', entry });
        }, 11);

        const delY = saveY + saveH + 24;
        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = wxFont.font(13, 300);
        ctx.fillStyle = 'rgba(218, 226, 238, 0.56)';
        ctx.fillText('删除这一页', viewW / 2, delY);
        ctx.restore();
        hits.addRect('col_journal_delete', viewW / 2 - 54, delY - 16, 108, 32, () => {
          audio.select();
          if (wxEnv && typeof wxEnv.showModal === 'function') {
            wxEnv.showModal({
              title: '移出手账',
              content: `确定将《${entry.title || '观星明信片'}》从我的手账中删除吗？`,
              confirmText: '删除',
              cancelText: '取消',
              success: (mRes) => {
                if (mRes && mRes.confirm) deleteJournalEntry(entry.id);
              }
            });
          } else {
            deleteJournalEntry(entry.id);
          }
        }, 11);
        return;
      }

      // Tab 1: 「星空画集」 — 6 constellation themes in dark museum folio
      const themes = CollectionCatalog.COLLECTION_THEMES || [];
      let curIdx = themes.findIndex((t) => t.id === st.colThemeId);
      if (curIdx < 0) curIdx = 0;
      const theme = themes[curIdx] || CollectionCatalog.getThemeById(st.colThemeId);
      const col = st.collection || { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
      const lit = normalizeLitStarList(col.litByTheme && col.litByTheme[theme.id]);
      const litSet = new Set(lit);
      const stardust = Math.max(0, Number(col.stardust) || 0);
      const isFullLit = lit.length >= 24;
      const isSelected = col.selectedTheme === theme.id;

      drawPostcardBase();

      // Grand full-bleed artwork & constellation window inside museum folio
      colCanvasBox = { x: cardShowX + 12, y: cardShowY + 12, w: cardShowW - 24, h: artRegionH };
      drawThemeBackdrop(ctx, colCanvasBox, theme, true, { radius: 12, imgAlpha: 0.98, washAlpha: 0.08, border: false });

      // Seamless bottom atmospheric fade dissolving painting into folio footer
      ctx.save();
      wxUi.roundRectPath(ctx, colCanvasBox.x, colCanvasBox.y, colCanvasBox.w, colCanvasBox.h, 12);
      ctx.clip();
      const fadeH = Math.round(colCanvasBox.h * 0.28);
      const fadeGrad = ctx.createLinearGradient(0, colCanvasBox.y + colCanvasBox.h - fadeH, 0, colCanvasBox.y + colCanvasBox.h);
      fadeGrad.addColorStop(0, 'rgba(9, 18, 34, 0)');
      fadeGrad.addColorStop(1, 'rgba(9, 18, 34, 0.92)');
      ctx.fillStyle = fadeGrad;
      ctx.fillRect(colCanvasBox.x, colCanvasBox.y + colCanvasBox.h - fadeH, colCanvasBox.w, fadeH);
      ctx.restore();

      // Delicate top-left season exhibit badge
      if (theme.seasonTag) {
        ctx.save();
        const tagText = theme.seasonTag;
        ctx.font = wxFont.font(10.5, 400);
        const tagW = Math.ceil(ctx.measureText(tagText).width) + 20;
        const tagH = 22;
        const tagX = colCanvasBox.x + 12;
        const tagY = colCanvasBox.y + 12;
        wxUi.roundRectPath(ctx, tagX, tagY, tagW, tagH, 11);
        ctx.fillStyle = 'rgba(8, 16, 30, 0.58)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(232, 184, 109, 0.34)';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = 'rgba(242, 224, 186, 0.92)';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagText, tagX + tagW / 2, tagY + tagH / 2 + 0.5);
        ctx.restore();
      }

      for (const [ia, ib] of theme.lines || []) {
        const A = theme.stars[ia], B = theme.stars[ib];
        if (!A || !B) continue;
        const bothLit = litSet.has(ia) && litSet.has(ib);
        ctx.save();
        ctx.strokeStyle = bothLit ? (theme.accentHex || '#E8B86D') : 'rgba(200, 214, 232, 0.22)';
        ctx.lineWidth = bothLit ? 1.4 : 0.9;
        if (!bothLit) ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(colCanvasBox.x + A.x * colCanvasBox.w, colCanvasBox.y + A.y * colCanvasBox.h);
        ctx.lineTo(colCanvasBox.x + B.x * colCanvasBox.w, colCanvasBox.y + B.y * colCanvasBox.h);
        ctx.stroke();
        ctx.restore();
      }
      for (const starPt of theme.stars || []) {
        const sx = colCanvasBox.x + starPt.x * colCanvasBox.w;
        const sy = colCanvasBox.y + starPt.y * colCanvasBox.h;
        const isLit = litSet.has(starPt.idx);
        const isMajor = starPt.major !== false;
        ctx.save();
        if (isLit) {
          if (typeof Renderer.drawCelestialStar === 'function') {
            Renderer.drawCelestialStar(ctx, sx, sy, isMajor ? 5.6 : 3.2, {
              glowRgb: theme.washRgb || '232, 184, 109',
              coreHex: '#FFF6E0',
              phase: starPt.idx * 0.5,
              t: now
            });
          } else {
            ctx.fillStyle = theme.accentHex || '#E8B86D';
            ctx.beginPath(); ctx.arc(sx, sy, isMajor ? 4.4 : 2.8, 0, Math.PI * 2); ctx.fill();
          }
        } else {
          ctx.strokeStyle = isMajor ? 'rgba(232, 213, 168, 0.50)' : 'rgba(200, 214, 232, 0.28)';
          ctx.lineWidth = isMajor ? 1.1 : 0.85;
          ctx.beginPath(); ctx.arc(sx, sy, isMajor ? 3.8 : 2.4, 0, Math.PI * 2); ctx.stroke();
        }
        ctx.restore();
      }

      // Gentle celebration glow when all 24 stars are newly lit
      if (st.colCelebrationAt && now - st.colCelebrationAt < 1800) {
        const cp = (now - st.colCelebrationAt) / 1800;
        const cAlpha = Math.sin(cp * Math.PI) * 0.28;
        ctx.save();
        const cg = ctx.createRadialGradient(
          colCanvasBox.x + colCanvasBox.w / 2, colCanvasBox.y + colCanvasBox.h / 2, 10,
          colCanvasBox.x + colCanvasBox.w / 2, colCanvasBox.y + colCanvasBox.h / 2, colCanvasBox.w * 0.65
        );
        cg.addColorStop(0, `rgba(255, 240, 196, ${cAlpha.toFixed(3)})`);
        cg.addColorStop(1, 'rgba(255, 240, 196, 0)');
        ctx.fillStyle = cg;
        ctx.fillRect(colCanvasBox.x, colCanvasBox.y, colCanvasBox.w, colCanvasBox.h);
        ctx.restore();
      }

      // Grand editorial folio footer: title, poetic subtitle, and starlight progress bar
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const latinLabel = theme.latinName ? ` · ${theme.latinName}` : '';
      ctx.fillStyle = '#F6ECD7';
      ctx.font = wxFont.font(19, 400, 'serif');
      ctx.fillText(`${theme.title}${latinLabel}`, viewW / 2, cardShowY + cardShowH - 76);

      if (theme.subtitle) {
        ctx.fillStyle = 'rgba(218, 226, 238, 0.68)';
        ctx.font = wxFont.font(11.5, 300);
        ctx.fillText(theme.subtitle, viewW / 2, cardShowY + cardShowH - 50);
      }

      // Delicate golden starlight progress hairline
      const barW = Math.min(148, cardShowW - 120);
      const barH = 2.5;
      const barX = Math.round(viewW / 2 - barW / 2);
      const barY = cardShowY + cardShowH - 34;
      wxUi.roundRectPath(ctx, barX, barY, barW, barH, 1.25);
      ctx.fillStyle = 'rgba(218, 226, 238, 0.16)';
      ctx.fill();
      if (lit.length > 0) {
        const fillW = Math.max(5, Math.round(barW * Math.min(1, lit.length / 24)));
        wxUi.roundRectPath(ctx, barX, barY, fillW, barH, 1.25);
        ctx.fillStyle = theme.accentHex || '#E8B86D';
        ctx.fill();
      }

      ctx.fillStyle = 'rgba(232, 213, 168, 0.72)';
      ctx.font = wxFont.font(11, 300);
      ctx.fillText(`已点亮 ${lit.length} / 24 颗星 · 星尘 ${stardust}`, viewW / 2, cardShowY + cardShowH - 17);
      ctx.restore();

      // Left '<' & Right '>' swipe chevrons
      drawChevron(leftAx, -1);
      drawChevron(rightAx, 1);
      hits.addCircle('col_prev', leftAx, arrowY, 24, () => {
        audio.select();
        const prevIdx = (curIdx - 1 + themes.length) % themes.length;
        st.colThemeId = themes[prevIdx].id;
      }, 11);
      hits.addCircle('col_next', rightAx, arrowY, 24, () => {
        audio.select();
        const nextIdx = (curIdx + 1) % themes.length;
        st.colThemeId = themes[nextIdx].id;
      }, 11);

      // Pagination dots centered below folio
      const dotsY = cardShowY + cardShowH + 22;
      const dotGap = 14;
      const dotsStartX = viewW / 2 - ((themes.length - 1) * dotGap) / 2;
      for (let i = 0; i < themes.length; i++) {
        ctx.save();
        ctx.fillStyle = i === curIdx ? '#E8B86D' : 'rgba(218, 226, 238, 0.28)';
        ctx.beginPath();
        ctx.arc(dotsStartX + i * dotGap, dotsY, i === curIdx ? 3.5 : 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Smart bottom action area
      const priW = Math.min(236, viewW - 84);
      const priH = 46;
      const priX = Math.round((viewW - priW) / 2);
      const priY = viewH - botPad - priH - 42;

      if (!isFullLit) {
        const hasDust = stardust >= 1;
        drawStarryActionPill(ctx, priX, priY, priW, priH, '消耗星尘点亮一颗星', {
          variant: 'gold',
          starNodes: hasDust,
          disabled: !hasDust,
          disabledAlpha: 0.45,
          font: wxFont.font(15, 400)
        });
        hits.addRect('col_primary_action', priX, priY, priW, priH, () => {
          audio.select();
          lightNextStarInTheme(theme);
        }, 11);
      } else if (isSelected) {
        drawStarryActionPill(ctx, priX, priY, priW, priH, '正在使用中 ✓', {
          variant: 'moon',
          textColor: 'rgba(218, 226, 238, 0.72)',
          font: wxFont.font(15, 400)
        });
        hits.addRect('col_primary_action', priX, priY, priW, priH, () => {
          audio.select();
          showToast(`当前正在使用《${theme.title}》星空主题`);
        }, 11);
      } else {
        drawStarryActionPill(ctx, priX, priY, priW, priH, '设为当前主题', {
          variant: 'gold',
          starNodes: true,
          font: wxFont.font(15, 400)
        });
        hits.addRect('col_primary_action', priX, priY, priW, priH, () => {
          audio.select();
          applySelectedTheme(theme);
        }, 11);
      }

      // Secondary light text links below primary CTA
      const subLinkY = priY + priH + 24;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = wxFont.font(13, 300);

      if (!isFullLit && lit.length > 0 && !isSelected) {
        const leftX = viewW / 2 - 58;
        const rightX = viewW / 2 + 58;
        ctx.fillStyle = inkMuted;
        ctx.fillText('保存这张星图', leftX, subLinkY);
        ctx.fillStyle = 'rgba(218, 226, 238, 0.35)';
        ctx.fillText('·', viewW / 2, subLinkY);
        ctx.fillStyle = '#E8B86D';
        ctx.fillText('设为当前主题', rightX, subLinkY);

        hits.addRect('col_save_album', leftX - 48, subLinkY - 16, 96, 32, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'gallery', theme, litSet });
        }, 11);
        hits.addRect('col_set_theme_sub', rightX - 48, subLinkY - 16, 96, 32, () => {
          audio.select();
          applySelectedTheme(theme);
        }, 11);
      } else if (isSelected) {
        const leftX = viewW / 2 - 58;
        const rightX = viewW / 2 + 58;
        ctx.fillStyle = inkMuted;
        ctx.fillText('保存这张星图', leftX, subLinkY);
        ctx.fillStyle = 'rgba(218, 226, 238, 0.35)';
        ctx.fillText('·', viewW / 2, subLinkY);
        ctx.fillStyle = 'rgba(232, 184, 109, 0.82)';
        ctx.fillText('恢复默认夜空', rightX, subLinkY);

        hits.addRect('col_save_album', leftX - 48, subLinkY - 16, 96, 32, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'gallery', theme, litSet });
        }, 11);
        hits.addRect('col_reset_theme', rightX - 48, subLinkY - 16, 96, 32, () => {
          resetSelectedTheme();
        }, 11);
      } else {
        ctx.fillStyle = inkMuted;
        ctx.fillText('保存这张星图', viewW / 2, subLinkY);
        hits.addRect('col_save_album', viewW / 2 - 58, subLinkY - 16, 116, 32, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'gallery', theme, litSet });
        }, 11);
        if (!isFullLit && lit.length === 0) {
          ctx.fillStyle = 'rgba(218, 226, 238, 0.52)';
          ctx.font = wxFont.font(11, 300);
          ctx.fillText('点亮 1 颗星即可试用，满 24 颗永久激活主题', viewW / 2, subLinkY + 20);
        }
      }
      ctx.restore();
      return;
    }

    if (st.modal === 'cosmos') {
      const item = st.dailyCosmos || DailyCosmos.getLocalDailyCosmos();
      const mW = Math.min(324, viewW - 48);
      const mH = Math.min(432, viewH - 116);
      const mX = Math.round((viewW - mW) / 2);
      const mY = Math.round((viewH - mH) / 2);

      hits.addRect('cosmos_backdrop', 0, 0, viewW, viewH, () => {
        audio.select();
        st.modal = null;
      }, 9);
      hits.addRect('cosmos_card_guard', mX, mY, mW, mH, () => {}, 10);

      ctx.save();
      ctx.shadowColor = 'rgba(2, 6, 16, 0.62)';
      ctx.shadowBlur = 32;
      ctx.shadowOffsetY = 14;
      const g = ctx.createLinearGradient(mX, mY, mX, mY + mH);
      g.addColorStop(0, 'rgba(13, 26, 46, 0.94)');
      g.addColorStop(1, 'rgba(8, 16, 30, 0.97)');
      wxUi.roundRectPath(ctx, mX, mY, mW, mH, 20);
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();

      ctx.save();
      wxUi.roundRectPath(ctx, mX, mY, mW, mH, 20);
      ctx.strokeStyle = 'rgba(232, 184, 109, 0.38)';
      ctx.lineWidth = 1.05;
      ctx.stroke();

      wxUi.roundRectPath(ctx, mX + 6, mY + 6, mW - 12, mH - 12, 15);
      ctx.strokeStyle = 'rgba(232, 213, 168, 0.14)';
      ctx.lineWidth = 0.75;
      ctx.stroke();

      const cm = 12;
      const carm = 9;
      ctx.strokeStyle = 'rgba(232, 184, 109, 0.56)';
      ctx.lineWidth = 1.05;
      ctx.lineCap = 'round';
      for (const [bx, by, dx, dy] of [
        [mX + cm, mY + cm, 1, 1],
        [mX + mW - cm, mY + cm, -1, 1],
        [mX + cm, mY + mH - cm, 1, -1],
        [mX + mW - cm, mY + mH - cm, -1, -1]
      ]) {
        ctx.beginPath();
        ctx.moveTo(bx + dx * carm, by);
        ctx.lineTo(bx, by);
        ctx.lineTo(bx, by + dy * carm);
        ctx.stroke();
      }

      const closeX = mX + mW - 26;
      const closeY = mY + 26;
      ctx.strokeStyle = 'rgba(218, 226, 238, 0.58)';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(closeX - 5, closeY - 5); ctx.lineTo(closeX + 5, closeY + 5);
      ctx.moveTo(closeX + 5, closeY - 5); ctx.lineTo(closeX - 5, closeY + 5);
      ctx.stroke();
      hits.addCircle('cosmos_close', closeX, closeY, 22, () => {
        audio.select();
        st.modal = null;
      }, 11);

      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(232, 198, 128, 0.82)';
      ctx.font = wxFont.font(11.5, 400);
      ctx.fillText(`${item.dateLabel}  ·  ${item.category || '今夜星讯'}`, viewW / 2, mY + 38);

      ctx.fillStyle = '#F6ECD7';
      ctx.font = wxFont.font(17, 400, 'serif');
      const hLines = wrapTextLines(ctx, item.headline, mW - 56, 3);
      let curY = mY + 84;
      for (const ln of hLines) {
        ctx.fillText(ln, viewW / 2, curY);
        curY += 26;
      }

      const dY = curY + 8;
      ctx.strokeStyle = 'rgba(232, 184, 109, 0.34)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(viewW / 2 - 58, dY); ctx.lineTo(viewW / 2 - 10, dY);
      ctx.moveTo(viewW / 2 + 10, dY); ctx.lineTo(viewW / 2 + 58, dY);
      ctx.stroke();
      ctx.fillStyle = '#E8B86D';
      ctx.beginPath();
      ctx.arc(viewW / 2, dY, 2.2, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = 'rgba(218, 226, 238, 0.82)';
      ctx.font = wxFont.font(12.5, 300);
      const dLines = wrapTextLines(ctx, item.detail, mW - 56, 5);
      let detY = dY + 28;
      for (const ln of dLines) {
        ctx.fillText(ln, viewW / 2, detY);
        detY += 21;
      }

      ctx.fillStyle = 'rgba(232, 198, 128, 0.78)';
      ctx.font = wxFont.font(11.5, 400);
      ctx.fillText(`观测来源 · ${item.source}`, viewW / 2, mY + mH - 122);
      ctx.restore();

      const btnW = Math.min(216, mW - 56);
      const btnH = 42;
      const btnX = Math.round(viewW / 2 - btnW / 2);
      const btnY = mY + mH - 94;
      drawStarryActionPill(ctx, btnX, btnY, btnW, btnH, '保存今日星讯海报', {
        variant: 'gold',
        starNodes: true,
        font: wxFont.font(14, 400)
      });
      hits.addRect('cosmos_save_poster', btnX, btnY, btnW, btnH, () => {
        audio.select();
        saveCosmosPosterToAlbum(item);
      }, 11);

      const shareLinkY = btnY + btnH + 24;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(232, 213, 168, 0.76)';
      ctx.font = wxFont.font(12.5, 300);
      ctx.fillText('转发给想一起看星的人', viewW / 2, shareLinkY);
      ctx.restore();
      hits.addRect('cosmos_share_friend', viewW / 2 - 86, shareLinkY - 16, 172, 32, () => {
        audio.select();
        if (wxEnv && typeof wxEnv.shareAppMessage === 'function') {
          try {
            wxEnv.shareAppMessage({
              title: `${item.dateLabel} · ${String(item.headline || '').slice(0, 22)}`,
              query: 'from=daily_cosmos'
            });
            return;
          } catch (_) {}
        }
        wxShare.shareChallenge();
      }, 11);
      return;
    }

    if (st.modal === 'profile') {
      const cardH = Math.min(410, viewH - 96);
      const cy = (viewH - cardH) / 2;
      drawStarryFolioCard(ctx, cx, cy, cardW, cardH, { radius: 22 });

      const col = st.collection || { stardust: 0, litByTheme: {} };
      const catalogThemes = CollectionCatalog.COLLECTION_THEMES || [];
      let totalLit = 0;
      if (col.litByTheme) {
        catalogThemes.forEach((th) => {
          totalLit += normalizeLitStarList(col.litByTheme[th.id]).length;
        });
      }
      const bestScore = Math.max(
        (st.profile && st.profile.bestScore) || 0,
        (st.activeRun && st.activeRun.totalScore) || 0,
        savedProgress.bestScore || 0
      );
      const honorTitle = (st.honors && (st.honors.weeklyTitle || st.honors.dailyBadge)) || '初见星旅人';

      if (typeof Renderer.drawCelestialStar === 'function') {
        Renderer.drawCelestialStar(ctx, viewW / 2, cy + 56, 20, { glowRgb: '232, 184, 109', coreHex: '#FFF6E0', phase: 0.4, t: now });
      } else {
        Renderer.drawChubbyStar(ctx, viewW / 2, cy + 56, 24, { mood: 'happy', isNight, t: now, phase: 0.4, color: { r: 234, g: 192, b: 108 } });
      }

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
      ctx.font = '600 18px serif';
      ctx.fillText(st.nickname || '星旅人', viewW / 2, cy + 102);
      ctx.fillStyle = isNight ? '#D9B66C' : '#A9783B';
      ctx.font = '12px "PingFang SC", sans-serif';
      ctx.fillText(`称号：${honorTitle}`, viewW / 2, cy + 124);
      ctx.restore();

      // 2x2 stats cards
      const statW = Math.floor((cardW - 44) / 2);
      const statH = 62;
      const stats = [
        { label: '历史最高分', value: bestScore.toLocaleString() },
        { label: '累计对局', value: `${savedProgress.totalGamesPlayed || 0} 局` },
        { label: '当前星尘', value: `${col.stardust || 0}` },
        { label: '点亮星空', value: `${totalLit} / 144` }
      ];
      stats.forEach((item, idx) => {
        const colIdx = idx % 2;
        const rowIdx = Math.floor(idx / 2);
        const sx = cx + 18 + colIdx * (statW + 8);
        const sy = cy + 146 + rowIdx * (statH + 10);
        wxUi.drawCard(ctx, sx, sy, statW, statH, {
          isNight,
          radius: 14,
          shadow: false,
          fill: isNight ? 'rgba(255, 250, 238, 0.08)' : 'rgba(92, 76, 58, 0.065)'
        });
        ctx.save();
        ctx.textAlign = 'center';
        ctx.fillStyle = isNight ? '#9AA5B4' : '#85786B';
        ctx.font = '11px "PingFang SC", sans-serif';
        ctx.fillText(item.label, sx + statW / 2, sy + 22);
        ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
        ctx.font = '600 16px "PingFang SC", sans-serif';
        ctx.fillText(item.value, sx + statW / 2, sy + 46);
        ctx.restore();
      });

      const footBtnW = (cardW - 44) / 2;
      const useWxNick = !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
      const profNickRect = { left: cx + 18, top: cy + cardH - 54, width: footBtnW, height: 38 };
      wxUi.drawPill(ctx, profNickRect.left, profNickRect.top, profNickRect.width, profNickRect.height, useWxNick ? '使用微信昵称' : '修改昵称', { isNight, font: '13px sans-serif' });
      hits.addRect('prof_nick', profNickRect.left, profNickRect.top, profNickRect.width, profNickRect.height, handleNicknameEditTap, 11);
      if (useWxNick) desiredWxAuthRect = profNickRect;

      wxUi.drawPill(ctx, cx + 26 + footBtnW, cy + cardH - 54, footBtnW, 38, '关闭', { isNight, font: '13px sans-serif' });
      hits.addRect('prof_close', cx + 26 + footBtnW, cy + cardH - 54, footBtnW, 38, () => { st.modal = null; }, 11);
      return;
    }

    if (st.modal === 'room') {
      const isCoupleRoom = visualMode === 'couple';
      const roomNight = !isCoupleRoom;
      const inkMain = roomNight ? '#F4EFE6' : '#4A363D';
      const inkMuted = roomNight ? 'rgba(244, 232, 193, 0.72)' : '#8D727B';
      const topPad = Math.max(safeTop + 26, 48);
      const botPad = Math.max(safeBottom + 32, 42);

      // Header: Left bare '<', Center '双人房间', Right '房号 6600' (1:1 v3-05)
      drawAssetIcon('iconBack', 28, topPad + 16, 22, { isNight: roomNight, color: roomNight ? '#E8D5A8' : inkMain });
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(22, 400, 'serif');
      ctx.fillText('双人星局', viewW / 2, topPad + 16);
      const isMatchingNow = Boolean(!isCoupleRoom && st.matchmaking && st.matchmaking.active);
      ctx.textAlign = 'right';
      ctx.fillStyle = roomNight ? '#D4C8AE' : '#8D727B';
      ctx.font = wxFont.font(13.5, 400);
      ctx.fillText(isMatchingNow ? `星阶 Lv.${st.myLevel}` : `局号 ${st.roomCode || '----'}`, viewW - 22, topPad + 16);
      ctx.restore();

      if (st.roomExpired) {
        hits.addCircle('room_close', 28, topPad + 16, 26, () => { audio.select(); exitRoomModal(); }, 11);
        const expCardH = 240, expY = Math.round((viewH - expCardH) / 2);
        wxUi.drawGlowCard(ctx, cx + 12, expY, cardW - 24, expCardH, { mode: visualMode, radius: 22 });
        wxUi.drawDashedStar(ctx, viewW / 2, expY + 56, 28, roomNight, '');
        ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = inkMain; ctx.font = wxFont.font(15.5, 500);
        ctx.fillText(st.roomExpired.message || '该双人星局已过期或已关闭', viewW / 2, expY + 112);
        ctx.fillStyle = inkMuted; ctx.font = wxFont.font(12, 400);
        ctx.fillText('可以新建一场双人星局，再邀请好友加入', viewW / 2, expY + 138);
        ctx.restore();
        drawStarryActionPill(ctx, cx + 32, expY + 166, cardW - 64, 44, '创建新星局', {
          variant: isCoupleRoom ? 'rose' : 'gold', starNodes: true, font: wxFont.font(15, 400)
        });
        hits.addRect('room_expired_create', cx + 32, expY + 166, cardW - 64, 44, () => {
          audio.select(); st.roomExpired = null; st.roomData = null; st.roomCode = null;
          openRoomModal(null, { roomMode: st.roomKind, presetKey: st.roomPresetKey || 'classic', maxPlayers: 2 });
        }, 11);
        return;
      }

      const mySeatNum = st.mySeat || 1;
      const isHost = !st.roomData || st.roomData.hostSeat === mySeatNum;
      const activeMode = (st.roomData && st.roomData.roomMode) || st.roomKind || 'versus';
      const rawPreset = (st.roomData && st.roomData.presetKey) || st.roomPresetKey || 'classic';
      const activePreset = (rawPreset === 'couple_heart' || rawPreset === 'couple_moon') ? rawPreset : 'classic';

      const applyRoomSwitch = (nextCfg) => {
        audio.select();
        if (!isHost) {
          showToast('仅发起人可切换模式与星图');
          return;
        }
        if (nextCfg.roomMode) st.roomKind = nextCfg.roomMode;
        if (nextCfg.presetKey) {
          st.roomPresetKey = nextCfg.presetKey;
          if (String(nextCfg.presetKey).startsWith('couple_')) st.couplePresetKey = nextCfg.presetKey;
        }
        if (st.roomData) {
          if (nextCfg.roomMode) st.roomData.roomMode = nextCfg.roomMode;
          if (nextCfg.presetKey) st.roomData.presetKey = nextCfg.presetKey;
        }
        if (typeof roomSocket.updateRoomConfig === 'function') {
          roomSocket.updateRoomConfig(nextCfg);
        }
      };

      // Airy frameless celestial mode switcher (no bulky capsule stack; starfield auto-matched to mode)
      const modeTabY = topPad + 66;
      const modeTabOffset = 62;
      const m1Cx = viewW / 2 - modeTabOffset;
      const m2Cx = viewW / 2 + modeTabOffset;
      const activeTextCol = roomNight ? '#F5EAD4' : '#4A363D';
      const activeUnderline = isCoupleRoom ? '#E28690' : '#E8B86D';

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = activeMode === 'versus' ? activeTextCol : inkMuted;
      ctx.font = wxFont.font(15, activeMode === 'versus' ? 500 : 300);
      ctx.fillText('普通对战', m1Cx, modeTabY);

      ctx.fillStyle = roomNight ? 'rgba(218, 226, 238, 0.28)' : 'rgba(141, 114, 123, 0.34)';
      ctx.font = wxFont.font(12, 300);
      ctx.fillText('·', viewW / 2, modeTabY);

      ctx.fillStyle = activeMode === 'couple' ? activeTextCol : inkMuted;
      ctx.font = wxFont.font(15, activeMode === 'couple' ? 500 : 300);
      ctx.fillText('恋人模式', m2Cx, modeTabY);

      const actCx = activeMode === 'couple' ? m2Cx : m1Cx;
      wxUi.roundRectPath(ctx, actCx - 16, modeTabY + 14, 32, 1.8, 0.9);
      ctx.fillStyle = activeUnderline;
      ctx.fill();

      // Quiet poetic hint explaining star-level matchmaking or couple starfield
      const matchElapsedSec = isMatchingNow
        ? Math.max(st.matchmaking.waitSec || 0, Math.floor((now - (st.matchmaking.startedAt || now)) / 1000))
        : 0;
      const matchDiff = isMatchingNow ? (st.matchmaking.maxLevelDiff != null ? st.matchmaking.maxLevelDiff : 1) : 1;
      const matchMinLv = Math.max(1, (st.myLevel || 1) - (matchDiff > 0 ? matchDiff : 0));
      const matchMaxLv = Math.min(10, (st.myLevel || 1) + (matchDiff > 0 ? matchDiff : 0));
      const versusSubtitle = isMatchingNow
        ? (matchDiff < 0
          ? `全星域扩圈寻星中 · 已等待 ${matchElapsedSec}s`
          : `优先匹配 Lv.${matchMinLv}~Lv.${matchMaxLv} 相近星阶玩家 · ${matchElapsedSec}s`)
        : `我的星阶 Lv.${st.myLevel} ${st.myTierName} · 优先匹配相近等级`;
      ctx.fillStyle = isCoupleRoom ? 'rgba(138, 98, 108, 0.78)' : (isMatchingNow ? 'rgba(244, 224, 168, 0.86)' : 'rgba(218, 226, 238, 0.62)');
      ctx.font = wxFont.font(12, isMatchingNow ? 400 : 300);
      ctx.fillText(
        isCoupleRoom ? '专属心动 · 弯月恋人星图，每局智能浮现' : versusSubtitle,
        viewW / 2,
        modeTabY + 38
      );
      ctx.restore();

      hits.addRect('room_mode_versus', m1Cx - 50, modeTabY - 20, 100, 40, () => {
        if (isMatchingNow) return;
        applyRoomSwitch({ roomMode: 'versus', presetKey: 'classic' });
      }, 11);
      hits.addRect('room_mode_couple', m2Cx - 50, modeTabY - 20, 100, 40, () => {
        const romanticPresets = ['couple_heart', 'couple_moon'];
        const nextRomantic = romanticPresets[Math.random() < 0.5 ? 0 : 1];
        if (isMatchingNow) {
          audio.select();
          st.roomKind = 'couple';
          st.roomPresetKey = nextRomantic;
          st.couplePresetKey = nextRomantic;
          cancelRandomMatchmaking({ recreatePrivateRoom: true });
          return;
        }
        applyRoomSwitch({ roomMode: 'couple', presetKey: nextRomantic });
      }, 11);

      const seatColors = isCoupleRoom
        ? [{ r: 238, g: 146, b: 144 }, { r: 174, g: 152, b: 208 }]
        : [{ r: 232, g: 184, b: 109 }, { r: 127, g: 176, b: 214 }];
      const roomSeats = (st.roomData && Array.isArray(st.roomData.seats)) ? st.roomData.seats : null;
      const slots = [0, 1].map((idx) => {
        if (roomSeats && roomSeats[idx]) {
          const s = roomSeats[idx];
          if (s.type !== 'human' && s.type !== 'ai') return { occupied: false, seat: idx + 1 };
          const isSlotHost = st.roomData.hostSeat === s.seat;
          return {
            occupied: true,
            host: isSlotHost,
            name: String(s.name || (s.type === 'ai' ? 'AI' : `星旅人${s.seat}`)).slice(0, 8),
            level: Number(s.level) || (s.isMe ? st.myLevel : 1),
            tierName: s.tierName || (s.isMe ? st.myTierName : '微光初见'),
            tag: isSlotHost ? '发起人' : '',
            color: seatColors[idx]
          };
        }
        if (idx === 0) {
          return {
            occupied: true,
            host: true,
            name: (st.nickname || '星旅人').slice(0, 8),
            level: st.myLevel || 1,
            tierName: st.myTierName || '微光初见',
            tag: '发起人',
            color: seatColors[0]
          };
        }
        return { occupied: false, seat: 2 };
      });

      const hasInvitedAny = Boolean(st.invitedSeats && Object.keys(st.invitedSeats).some((k) => st.invitedSeats[k]));
      const hasOtherPlayers = slots.some((s, i) => s.occupied && (i + 1) !== mySeatNum);
      hits.addCircle('room_close', 28, topPad + 16, 26, () => {
        audio.select();
        if ((hasInvitedAny || hasOtherPlayers) && wxEnv && typeof wxEnv.showModal === 'function') {
          wxEnv.showModal({
            title: '退出星局', content: '离开后当前星局将关闭，刚才发出的邀请会失效，确定退出吗？',
            confirmText: '确定退出', cancelText: '继续等待',
            success: (res) => { if (res && res.confirm) exitRoomModal(); }
          });
          return;
        }
        exitRoomModal();
      }, 11);

      // Center large whitespace: 2 symmetrical floating star seats + stardust connection line
      const starMidY = Math.round(viewH * 0.470);
      const seatOffsetX = Math.min(90, Math.round(viewW * 0.24));

      // In 恋人模式, subtly breathe a romantic heart-constellation silhouette behind the two seats
      if (isCoupleRoom) {
        const hBreath = 0.5 + 0.5 * Math.sin(now * 0.0018);
        const hScale = Math.min(1.0, viewW / 390) * (1 + 0.015 * hBreath);
        const hPts = [
          { x: 0, y: -56 },
          { x: -58, y: -96 },
          { x: -112, y: -44 },
          { x: -86, y: 26 },
          { x: 0, y: 94 },
          { x: 86, y: 26 },
          { x: 112, y: -44 },
          { x: 58, y: -96 }
        ];
        ctx.save();
        ctx.translate(viewW / 2, starMidY + 4);
        ctx.scale(hScale, hScale);
        ctx.strokeStyle = `rgba(222, 134, 146, ${(0.16 + 0.08 * hBreath).toFixed(3)})`;
        ctx.lineWidth = 1.05;
        ctx.setLineDash([4, 6]);
        ctx.beginPath();
        hPts.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.closePath();
        ctx.stroke();
        ctx.setLineDash([]);
        hPts.forEach((p, idx) => {
          const tw = 0.42 + 0.35 * Math.sin(now * 0.0022 + idx * 0.9);
          ctx.fillStyle = `rgba(232, 146, 158, ${tw.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2);
          ctx.fill();
        });
        ctx.restore();
      }
      const seatCenters = [viewW / 2 - seatOffsetX, viewW / 2 + seatOffsetX];
      const bothOccupied = Boolean(slots[0].occupied && slots[1].occupied);

      // Stardust link between the two star seats (dashed while waiting -> soft glowing solid when friend joins)
      ctx.save();
      const linkStartX = seatCenters[0] + 40;
      const linkEndX = seatCenters[1] - 40;
      const midX = viewW / 2;
      if (linkEndX > linkStartX + 24) {
        const linkStroke = isCoupleRoom
          ? (bothOccupied ? 'rgba(228, 132, 139, 0.72)' : 'rgba(206, 132, 140, 0.42)')
          : (bothOccupied ? 'rgba(238, 210, 146, 0.72)' : 'rgba(232, 212, 168, 0.36)');
        ctx.strokeStyle = linkStroke;
        ctx.lineWidth = bothOccupied ? 1.8 : 1.3;
        ctx.lineCap = 'round';
        if (!bothOccupied) ctx.setLineDash([4, 5]);
        ctx.beginPath();
        ctx.moveTo(linkStartX, starMidY);
        ctx.lineTo(midX - 18, starMidY);
        ctx.moveTo(midX + 18, starMidY);
        ctx.lineTo(linkEndX, starMidY);
        ctx.stroke();
        ctx.setLineDash([]);

        // Midpoint emblem: minimalist VS sparkle (versus) or breathing small heart (couple)
        if (isCoupleRoom) {
          const heartScale = 1 + 0.08 * Math.sin(now * 0.004);
          ctx.save();
          ctx.translate(midX, starMidY);
          ctx.scale(heartScale, heartScale);
          ctx.fillStyle = bothOccupied ? 'rgba(232, 126, 138, 0.90)' : 'rgba(224, 142, 152, 0.65)';
          ctx.beginPath();
          ctx.moveTo(0, 6);
          ctx.bezierCurveTo(-10, -2, -9, -10, 0, -4);
          ctx.bezierCurveTo(9, -10, 10, -2, 0, 6);
          ctx.closePath();
          ctx.fill();
          ctx.restore();
        } else {
          const vsPulse = 0.65 + 0.35 * Math.sin(now * 0.0035);
          ctx.save();
          ctx.translate(midX, starMidY);
          ctx.fillStyle = `rgba(244, 224, 164, ${(bothOccupied ? 0.92 : 0.62 * vsPulse).toFixed(3)})`;
          ctx.font = wxFont.font(11.5, 600);
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('VS', 0, 0.5);
          ctx.restore();
        }
      }
      ctx.restore();

      slots.forEach((slot, idx) => {
        const starCx = seatCenters[idx];
        const starCy = starMidY;
        const joinBorn = st.roomJoinAnims && st.roomJoinAnims[idx];
        let seatScale = 1;
        if (joinBorn) {
          const dt = now - joinBorn;
          if (dt >= 0 && dt < 420) seatScale = 1 + Math.sin((dt / 420) * Math.PI) * 0.11 * (1 - (dt / 420) * 0.35);
          else if (dt >= 420) delete st.roomJoinAnims[idx];
        }
        ctx.save();
        if (seatScale !== 1) {
          ctx.translate(starCx, starCy); ctx.scale(seatScale, seatScale); ctx.translate(-starCx, -starCy);
        }
        if (slot.occupied) {
          const halo = ctx.createRadialGradient(starCx, starCy, 10, starCx, starCy, 56);
          halo.addColorStop(0, `rgba(${slot.color.r}, ${slot.color.g}, ${slot.color.b}, ${roomNight ? 0.34 : 0.26})`);
          halo.addColorStop(1, `rgba(${slot.color.r}, ${slot.color.g}, ${slot.color.b}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath(); ctx.arc(starCx, starCy, 56, 0, Math.PI * 2); ctx.fill();
          if (typeof Renderer.drawCelestialStar === 'function') {
            Renderer.drawCelestialStar(ctx, starCx, starCy, 22, {
              glowRgb: `${slot.color.r}, ${slot.color.g}, ${slot.color.b}`,
              coreHex: '#FFF6E0',
              phase: idx * 1.1,
              t: now
            });
          } else {
            Renderer.drawChubbyStar(ctx, starCx, starCy, 34, { mood: 'happy', isNight: roomNight, t: now, phase: idx * 1.1, color: slot.color });
          }

          if (slot.host) {
            const badgeX = starCx + 14;
            const badgeY = starCy - 44;
            const badgeW = 40;
            const badgeH = 20;
            wxUi.roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 10);
            ctx.fillStyle = roomNight ? 'rgba(232, 184, 109, 0.20)' : 'rgba(228, 132, 139, 0.22)';
            ctx.fill();
            ctx.strokeStyle = roomNight ? 'rgba(232, 184, 109, 0.56)' : 'rgba(214, 128, 136, 0.52)';
            ctx.lineWidth = 0.9;
            ctx.stroke();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = roomNight ? '#F5EAD4' : '#4A363D';
            ctx.font = wxFont.font(10.5, 400);
            ctx.fillText('发起人', badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5);
          }

          const isMySlot = idx === (mySeatNum - 1);
          const needWxNick = isMySlot && !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = inkMain;
          ctx.font = wxFont.font(16.5, 400);
          ctx.fillText(slot.name, starCx, starCy + 58);
          if (needWxNick) {
            ctx.fillStyle = roomNight ? '#E8D5A8' : '#C96E7E';
            ctx.font = wxFont.font(10.5, 400);
            ctx.fillText('轻触关联微信名', starCx, starCy + 78);
          } else if (!isCoupleRoom && slot.level) {
            ctx.fillStyle = 'rgba(232, 213, 168, 0.78)';
            ctx.font = wxFont.font(11, 400);
            ctx.fillText(`Lv.${slot.level} · ${slot.tierName || '微光初见'}`, starCx, starCy + 78);
          }
          if (isMySlot) {
            hits.addRect(`room_my_nick_${idx}`, starCx - 58, starCy - 46, 116, 134, handleNicknameEditTap, 11);
            if (needWxNick) desiredWxAuthRect = { tag: 'room_my_nick', left: starCx - 58, top: starCy - 46, width: 116, height: 134, fallbackToEdit: true };
          }
        } else if (isMatchingNow) {
          const pulse = 0.5 + 0.5 * Math.sin(now * 0.005);
          const dots = ['.', '..', '…'][Math.floor(now / 450) % 3];
          // Animated celestial radar rings scanning for a nearby-level opponent
          const ringR = 36 + pulse * 8;
          ctx.save();
          ctx.strokeStyle = `rgba(232, 198, 128, ${(0.24 + pulse * 0.30).toFixed(3)})`;
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.arc(starCx, starCy, ringR, 0, Math.PI * 2);
          ctx.stroke();
          const orbitAng = (now * 0.0024) % (Math.PI * 2);
          ctx.fillStyle = '#F6DFAA';
          ctx.beginPath();
          ctx.arc(starCx + Math.cos(orbitAng) * 32, starCy + Math.sin(orbitAng) * 32, 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
          wxUi.drawDashedStar(ctx, starCx, starCy, 34 + pulse * 2.5, roomNight, '');
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = '#F4E4BC';
          ctx.font = wxFont.font(15, 400);
          ctx.fillText(`寻星匹配中${dots}`, starCx, starCy + 58);
          ctx.fillStyle = 'rgba(232, 213, 168, 0.72)';
          ctx.font = wxFont.font(11, 400);
          ctx.fillText(
            matchDiff < 0 ? '全星域匹配' : `同阶 Lv.${matchMinLv}~Lv.${matchMaxLv}`,
            starCx,
            starCy + 78
          );
        } else {
          const isInvited = Boolean(st.invitedSeats && st.invitedSeats[idx]);
          const pulse = 0.5 + 0.5 * Math.sin(now * 0.0042);
          const dots = ['.', '..', '…'][Math.floor(now / 520) % 3];
          wxUi.drawDashedStar(ctx, starCx, starCy, 38 + (isInvited ? pulse * 3 : 0), roomNight, '');
          ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
          ctx.fillStyle = isInvited ? (roomNight ? '#E8D5A8' : '#C96E7E') : inkMain;
          ctx.font = wxFont.font(15.5, 400);
          ctx.fillText(isInvited ? `等待加入${dots}` : '邀请好友', starCx, starCy + 58);
          hits.addRect(`room_invite_${idx}`, starCx - 58, starCy - 46, 116, 124, () => {
            audio.select();
            if (!st.invitedSeats) st.invitedSeats = {};
            st.invitedSeats[idx] = true;
            const code = String(st.roomCode || '6600');
            wxShare.shareChallenge({ roomCode: code, seed: Number(code) || 6600, score: 0, name: st.nickname, stageIdx: st.selectedStageIdx });
            showToast(`已生成星局 #${code} 微信邀请`);
          }, 11);
        }
        ctx.restore();
      });

      // Bottom buttons (1:1 v3-05): 「开始对战」 + side-by-side 「输入房号」「微信邀请」
      const btnW = Math.min(248, viewW - 76);
      const btnX = Math.round((viewW - btnW) / 2);
      const subH = 42;
      const subY = viewH - botPad - subH;
      const startH = 48;
      const startY = subY - 22 - startH;

      const playerCount = slots.filter((s) => s.occupied).length;
      const canHostStart = isHost && playerCount >= 2;
      if (isMatchingNow) {
        ctx.save();
        wxUi.roundRectPath(ctx, btnX, startY, btnW, startH, startH / 2);
        ctx.fillStyle = 'rgba(232, 184, 109, 0.14)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(236, 212, 158, 0.62)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#F5EAD4';
        ctx.font = wxFont.font(15.5, 400);
        ctx.fillText(`取消匹配（${matchElapsedSec}s）`, btnX + btnW / 2, startY + startH / 2 + 0.5);
        ctx.restore();
        hits.addRect('room_cancel_match', btnX, startY, btnW, startH, () => {
          audio.select();
          cancelRandomMatchmaking({ recreatePrivateRoom: true });
        }, 11);
      } else if (canHostStart) {
        drawStarryActionPill(ctx, btnX, startY, btnW, startH, '开始对战', {
          variant: isCoupleRoom ? 'rose' : 'gold',
          starNodes: true,
          font: wxFont.font(16.5, 400)
        });
        hits.addRect('room_start', btnX, startY, btnW, startH, () => {
          audio.select();
          if (st.roomData && roomSocket.isConnected()) {
            const launchPreset = activeMode === 'couple'
              ? (activePreset === 'couple_heart' || activePreset === 'couple_moon'
                ? activePreset
                : (Math.random() < 0.5 ? 'couple_heart' : 'couple_moon'))
              : 'classic';
            roomSocket.startMatch(null, launchPreset, activeMode);
          } else {
            showToast('联机通道连接中，请稍候重试');
          }
        }, 11);
      } else if (!isCoupleRoom && playerCount < 2) {
        drawStarryActionPill(ctx, btnX, startY, btnW, startH, '随机匹配对战', {
          variant: 'gold',
          starNodes: true,
          font: wxFont.font(16.5, 400)
        });
        hits.addRect('room_random_match', btnX, startY, btnW, startH, () => {
          audio.select();
          startRandomMatchmaking();
        }, 11);
      } else {
        // Soft translucent outlined waiting capsule (no muddy brown disabled block!)
        const waitLabel = playerCount < 2 ? '等待好友入座…' : '等待发起人开始…';
        ctx.save();
        wxUi.roundRectPath(ctx, btnX, startY, btnW, startH, startH / 2);
        ctx.fillStyle = roomNight ? 'rgba(255, 250, 238, 0.08)' : 'rgba(228, 132, 139, 0.09)';
        ctx.fill();
        ctx.strokeStyle = roomNight ? 'rgba(236, 212, 158, 0.44)' : 'rgba(214, 128, 136, 0.42)';
        ctx.lineWidth = 1.25;
        ctx.stroke();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = roomNight ? 'rgba(244, 232, 193, 0.86)' : '#7E5A62';
        ctx.font = wxFont.font(15.5, 400);
        ctx.fillText(waitLabel, btnX + btnW / 2, startY + startH / 2 + 0.5);
        ctx.restore();
        hits.addRect('room_start', btnX, startY, btnW, startH, () => {
          audio.select();
          if (playerCount < 2) { showToast('等待好友加入星局后再开始'); return; }
          if (!isHost) { showToast('等待发起人点击开始对战'); return; }
        }, 11);
      }

      const halfGap = 14;
      const halfW = (btnW - halfGap) / 2;
      drawStarryActionPill(ctx, btnX, subY, halfW, subH, '输入局号', {
        variant: 'moon',
        textColor: roomNight ? '#DCE6F2' : '#4A363D',
        font: wxFont.font(14, 400)
      });
      hits.addRect('room_join_code', btnX, subY, halfW, subH, () => {
        audio.select();
        if (isMatchingNow) cancelRandomMatchmaking({ recreatePrivateRoom: false });
        handleJoinRoomByCodeTap();
      }, 11);

      const shareX = btnX + halfW + halfGap;
      drawStarryActionPill(ctx, shareX, subY, halfW, subH, '微信邀请', {
        variant: 'moon',
        textColor: roomNight ? '#DCE6F2' : '#4A363D',
        font: wxFont.font(14, 400)
      });
      hits.addRect('room_share', shareX, subY, halfW, subH, () => {
        audio.select();
        if (isMatchingNow) {
          cancelRandomMatchmaking({ recreatePrivateRoom: true }).then(() => {
            showToast('已切回私密星局，请再次点击微信邀请');
          });
          return;
        }
        if (!st.invitedSeats) st.invitedSeats = {};
        if (!slots[1].occupied) st.invitedSeats[1] = true;
        const code = String(st.roomCode || '6600');
        wxShare.shareChallenge({ roomCode: code, seed: Number(code) || 6600, score: 0, name: st.nickname, stageIdx: st.selectedStageIdx });
        showToast(`已拉起星局 #${code} 微信邀请`);
      }, 11);
    }
  }

  function renderFrame(nowTs) {
    if (!ctx || st.destroyed) return;
    const now = (typeof nowTs === 'number' && nowTs > 1e12) ? nowTs : Date.now();
    const visualMode = getActiveVisualMode();
    const isNight = visualMode !== 'couple';
    hits.clear();
    desiredWxAuthRect = null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Full-bleed physical screen cover wallpaper (cached offscreen for zero flash & 60fps)
    const bgMode = st.screen === 'home' ? 'home' : visualMode;
    assets.drawCoverWallpaper(ctx, bgMode, viewW, viewH, dpr);

    if (st.screen === 'home') {
      renderHome(now);
    } else {
      renderGame(now);
    }

    renderModal(now);
    syncShakeListener();

    // 200ms storybook fade transition on screen/modal change (skip pause)
    const curViewKey = `${st.screen}|${st.modal || 'none'}`;
    if (curViewKey !== st.lastViewKey) {
      const involvesPause = st.lastViewKey.endsWith('|pause') || curViewKey.endsWith('|pause');
      st.lastViewKey = curViewKey;
      if (!involvesPause) st.viewFadeAt = now;
    }
    if (st.viewFadeAt > 0) {
      const fDt = now - st.viewFadeAt;
      if (fDt >= 0 && fDt < VIEW_FADE_MS) {
        const fa = (1 - fDt / VIEW_FADE_MS) * 0.24;
        ctx.save();
        ctx.fillStyle = isNight ? `rgba(14, 20, 32, ${fa.toFixed(3)})` : `rgba(250, 246, 238, ${fa.toFixed(3)})`;
        ctx.fillRect(0, 0, viewW, viewH);
        ctx.restore();
      } else {
        st.viewFadeAt = 0;
      }
    }

    if (st.editingNickname && st.editingNickname.active) {
      renderNicknameKeyboardOverlay(isNight);
    }

    if (st.toast && now < st.toast.until) {
      const toastY = (st.screen === 'game' && !st.modal)
        ? computeGameLayout().toastY
        : (safeTop + 44);
      wxUi.drawToast(ctx, viewW, toastY, st.toast.text, isNight);
    } else if (st.toast && now >= st.toast.until) {
      st.toast = null;
    }

    syncWxUserInfoButton(st.editingNickname && st.editingNickname.active ? null : desiredWxAuthRect);
  }
  function renderNicknameKeyboardOverlay(isNight) {
    ctx.save();
    // Gentle translucent dim behind native WeChat keyboard — no bulky white modal card
    ctx.fillStyle = isNight ? 'rgba(12, 18, 30, 0.46)' : 'rgba(46, 40, 34, 0.26)';
    ctx.fillRect(0, 0, viewW, viewH);

    const draft = (st.editingNickname && st.editingNickname.draft) || '';
    const displayNick = draft || (isValidWeChatNickname(st.nickname) ? st.nickname : '未设置');
    const previewText = `当前昵称：${displayNick}`;
    const previewY = Math.max(safeTop + 68, Math.round(viewH * 0.16));

    ctx.font = wxFont.font(15, 400);
    const measuredW = typeof ctx.measureText === 'function'
      ? ctx.measureText(previewText).width
      : previewText.length * 14;
    const pillW = Math.min(viewW - 48, Math.max(176, Math.round(measuredW + 44)));
    const pillH = 38;
    const pillX = Math.round((viewW - pillW) / 2);
    const pillY = Math.round(previewY - pillH / 2);

    wxUi.roundRectPath(ctx, pillX, pillY, pillW, pillH, pillH / 2);
    ctx.fillStyle = isNight ? 'rgba(26, 34, 48, 0.86)' : 'rgba(252, 249, 242, 0.92)';
    ctx.fill();

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isNight ? '#F4E8C1' : '#2E2A26';
    ctx.font = wxFont.font(15, 400);
    ctx.fillText(previewText, viewW / 2, previewY + 0.5);

    ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.72)' : 'rgba(255, 251, 244, 0.88)';
    ctx.font = wxFont.font(11.5, 400);
    ctx.fillText('点键盘「完成」保存 · 轻触空白处取消', viewW / 2, pillY + pillH + 18);
    ctx.restore();

    const closeKbd = () => {
      cleanupKeyboardListeners();
      if (wxEnv && typeof wxEnv.hideKeyboard === 'function') {
        try { wxEnv.hideKeyboard(); } catch (_) {}
      }
    };
    hits.addRect('nick_kbd_backdrop', 0, 0, viewW, viewH, closeKbd, 20);
  }

  function renderBreathingAura(now, isNight) {
    ctx.save();
    // 1. Subtle focused night vignette so glowing elements pop like eyes in the dark
    if (isNight) {
      const vig = ctx.createRadialGradient(
        viewW * 0.5, viewH * 0.45, Math.min(viewW, viewH) * 0.25,
        viewW * 0.5, viewH * 0.5, Math.max(viewW, viewH) * 0.78
      );
      vig.addColorStop(0, 'rgba(8, 13, 22, 0)');
      vig.addColorStop(1, 'rgba(5, 9, 18, 0.36)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, viewW, viewH);
    }

    // 2. Slow "owl-eye" amber/moonlight breathing glows (3.8s cycle with gentle blink pause)
    const cycle = (now % 4200) / 4200;
    const rawBreath = 0.5 - 0.5 * Math.cos(cycle * Math.PI * 2);
    // Occasional soft blink dip around cycle 0.78
    const blink = (cycle > 0.74 && cycle < 0.82)
      ? 1 - 0.65 * Math.sin(((cycle - 0.74) / 0.08) * Math.PI)
      : 1;
    const intensity = rawBreath * blink;

    const eyes = [
      { x: viewW * 0.16, y: viewH * 0.22, r: 58, rgb: isNight ? '245, 198, 92' : '226, 178, 96' },
      { x: viewW * 0.84, y: viewH * 0.28, r: 52, rgb: isNight ? '148, 196, 240' : '160, 194, 222' }
    ];
    for (let i = 0; i < eyes.length; i++) {
      const e = eyes[i];
      const baseAlpha = (isNight ? 0.14 : 0.06) + intensity * (isNight ? 0.18 : 0.07);
      const grad = ctx.createRadialGradient(e.x, e.y, 1, e.x, e.y, e.r);
      grad.addColorStop(0, `rgba(${e.rgb}, ${baseAlpha.toFixed(3)})`);
      grad.addColorStop(0.35, `rgba(${e.rgb}, ${(baseAlpha * 0.45).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${e.rgb}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(e.x, e.y, e.r, 0, Math.PI * 2);
      ctx.fill();

      // Tiny crisp iris pinpoint at peak glow in night mode
      if (isNight && intensity > 0.35) {
        ctx.fillStyle = `rgba(255, 236, 170, ${((intensity - 0.35) * 0.75).toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(e.x, e.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. Sparse slowly drifting firefly motes
    for (let i = 0; i < 6; i++) {
      const px = viewW * (0.12 + ((i * 29) % 76) / 100) + Math.sin(now * 0.0006 + i * 2.1) * 10;
      const py = viewH * (0.15 + ((i * 19) % 68) / 100) + Math.cos(now * 0.0008 + i * 1.7) * 8;
      const a = (isNight ? 0.22 : 0.1) + (isNight ? 0.42 : 0.18) * (0.5 + 0.5 * Math.sin(now * 0.0018 + i * 1.4));
      ctx.fillStyle = `rgba(248, 212, 118, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(px, py, isNight ? 1.8 : 1.4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  function toBoardLogical(px, py) {
    const layout = computeGameLayout();
    boardRect = layout.boardRect;
    const vp = layout.vp || Engine.computeViewportTransform(boardRect.w, boardRect.h);
    return Engine.screenToLogical(px - boardRect.x, py - boardRect.y, vp);
  }

  function starHit(lx, ly) {
    const es = st.engineState;
    if (!es || !Array.isArray(es.stars)) return null;
    const r = es.hitRadius || 24;
    let best = null;
    let bd = r;
    for (const s of es.stars) {
      const d = Math.hypot(s.x - lx, s.y - ly);
      if (d < bd) {
        bd = d;
        best = s.id;
      }
    }
    return best;
  }

  function handleTouchStart(x, y) {
    if (typeof audio.startAmbient === 'function') audio.startAmbient();
    if (st.vsIntro) st.vsIntro = null;
    if (st.modal === 'collection') {
      st.colSwipeStart = { x, y, t: Date.now() };
    } else {
      st.colSwipeStart = null;
    }
    // 1. Always check active top UI/modal hits first
    const hit = hits.hitTest(x, y);
    if (hit) {
      st.colSwipeStart = null;
      if (typeof hit.onTap === 'function') hit.onTap();
      return;
    }

    if (st.modal || st.screen !== 'game' || !st.engineState) return;
    const nowTouch = Date.now();
    if (isBoardInputLocked(nowTouch)) return;
    const es = st.engineState;
    const mySeat = getActiveHumanSeat(es);
    if (es.turn !== mySeat) return;
    boardRect = computeGameLayout().boardRect;
    if (x < boardRect.x || x > boardRect.x + boardRect.w || y < boardRect.y || y > boardRect.y + boardRect.h) {
      return;
    }
    // Tap board during roll phase triggers dice roll first; star selection unlocks once the die lands!
    if (es.phase === 'roll') {
      applyPlayerAction({ type: 'roll', seat: mySeat });
      return;
    }
    if (st.engineState.phase !== 'draw') return;
    // Gently fade out an already-settled die overlay once player starts selecting stars
    if (st.dieAnim && !st.dieAnim.pending && nowTouch >= getDieSettleStart(st.dieAnim)) {
      const settleStart = getDieSettleStart(st.dieAnim);
      const settleMs = Number(st.dieAnim.settleMs) || DICE_TIMING.settleMs;
      const elapsedAfterSettle = Math.max(0, nowTouch - settleStart - settleMs);
      st.dieAnim.holdMs = Math.min(Number(st.dieAnim.holdMs) || DICE_TIMING.holdMs, elapsedAfterSettle + 160);
    }
    const p = toBoardLogical(x, y);
    st.pointer.x = p.x;
    st.pointer.y = p.y;

    // Cancel bubble check
    if (st.selectedStar !== null && es.stars[st.selectedStar]) {
      const src = es.stars[st.selectedStar];
      const cx = Math.min(346, Math.max(14, src.x + 22));
      const cy = Math.min(466, Math.max(14, src.y - 22));
      if (Math.hypot(p.x - cx, p.y - cy) <= 18) {
        st.selectedStar = null;
        st.pointer.dragging = false;
        audio.cancel();
        return;
      }
    }

    const sHit = starHit(p.x, p.y);
    if (sHit !== null) {
      if (st.selectedStar === sHit) {
        st.selectedStar = null;
        st.pointer.dragging = false;
        audio.cancel();
        return;
      }
      if (st.selectedStar !== null) {
        if (Engine.isValidEdge(es, st.selectedStar, sHit)) {
          const fromId = st.selectedStar;
          st.pointer.dragging = false;
          applyPlayerAction({ type: 'edge', seat: mySeat, a: fromId, b: sHit });
          return;
        }
        const info = typeof Engine.getEdgeBlockReason === 'function'
          ? Engine.getEdgeBlockReason(es, st.selectedStar, sHit)
          : { ok: false, reason: 'invalid' };
        const target = es.stars[sHit];
        const reasonMap = {
          star: '被中间星星挡住了',
          edge: '不能与已有连线交叉',
          dark: '被暗星挡住了',
          exists: '这两颗星已经连过了'
        };
        const msg = reasonMap[info.reason] || '这两颗星暂时连不上';
        const nowMs = Date.now();
        if (info.reason === 'star' && info.blockerId != null) {
          st.shakeStar = { id: info.blockerId, born: nowMs, dur: STAR_SHAKE_MS };
          st.blockFlash = { reason: 'star', blockerId: info.blockerId, born: nowMs, dur: 900 };
        } else if (info.reason === 'edge' && info.blockerEdge) {
          st.shakeStar = { id: sHit, born: nowMs, dur: STAR_SHAKE_MS };
          st.blockFlash = { reason: 'edge', blockerEdge: info.blockerEdge, born: nowMs, dur: 900 };
        } else {
          st.shakeStar = { id: sHit, born: nowMs, dur: STAR_SHAKE_MS };
        }
        if (target) {
          st.bubbles = [{ x: target.x, y: target.y - 22, text: msg, born: nowMs, life: 1400 }];
        }
        const curHasValid = es.stars.some((s) => s.id !== st.selectedStar && Engine.isValidEdge(es, st.selectedStar, s.id));
        const targetHasValid = es.stars.some((s) => s.id !== sHit && Engine.isValidEdge(es, sHit, s.id));
        if (!curHasValid && targetHasValid) {
          st.selectedStar = sHit;
        }
        audio.cancel();
        st.pointer.dragging = false;
        return;
      }
      st.selectedStar = sHit;
      st.pointer.dragging = true;
      audio.select();
      if (Adapter) Adapter.vibrate('light', wxEnv);
    } else if (st.selectedStar !== null) {
      st.selectedStar = null;
      st.pointer.dragging = false;
      audio.cancel();
    }
  }

  function handleTouchMove(x, y) {
    if (!st.pointer.dragging || st.screen !== 'game') return;
    const p = toBoardLogical(x, y);
    st.pointer.x = p.x;
    st.pointer.y = p.y;
  }

  function handleTouchEnd(x, y) {
    if (st.modal === 'collection' && st.colSwipeStart) {
      const dx = x - st.colSwipeStart.x;
      const dy = y - st.colSwipeStart.y;
      const dt = Date.now() - st.colSwipeStart.t;
      st.colSwipeStart = null;
      if (Math.abs(dx) >= 44 && Math.abs(dx) > Math.abs(dy) * 1.4 && dt < 650) {
        if (st.colTab === 'journal') {
          const entries = Array.isArray(st.journalEntries) ? st.journalEntries : [];
          if (entries.length > 1) {
            audio.select();
            const cur = ((st.journalIdx || 0) % entries.length + entries.length) % entries.length;
            st.journalIdx = dx < 0 ? (cur + 1) % entries.length : (cur - 1 + entries.length) % entries.length;
          }
        } else {
          const themes = CollectionCatalog.COLLECTION_THEMES || [];
          if (themes.length > 1) {
            audio.select();
            let curIdx = themes.findIndex((t) => t.id === st.colThemeId);
            if (curIdx < 0) curIdx = 0;
            const nextIdx = dx < 0 ? (curIdx + 1) % themes.length : (curIdx - 1 + themes.length) % themes.length;
            st.colThemeId = themes[nextIdx].id;
          }
        }
        return;
      }
    }
    if (!st.pointer.dragging) return;
    st.pointer.dragging = false;
    if (isBoardInputLocked(Date.now())) return;
    const es = st.engineState;
    const mySeat = getActiveHumanSeat(es);
    if (!es || st.selectedStar === null || es.turn !== mySeat || es.phase !== 'draw') return;
    const p = toBoardLogical(x, y);
    const sHit = starHit(p.x, p.y);
    if (sHit !== null && sHit !== st.selectedStar) {
      if (Engine.isValidEdge(es, st.selectedStar, sHit)) {
        const fromId = st.selectedStar;
        applyPlayerAction({ type: 'edge', seat: mySeat, a: fromId, b: sHit });
      } else {
        const info = typeof Engine.getEdgeBlockReason === 'function'
          ? Engine.getEdgeBlockReason(es, st.selectedStar, sHit)
          : { ok: false, reason: 'invalid' };
        const target = es.stars[sHit];
        const reasonMap = {
          star: '被中间星星挡住了',
          edge: '不能与已有连线交叉',
          dark: '被暗星挡住了',
          exists: '这两颗星已经连过了'
        };
        const nowMs = Date.now();
        if (info.reason === 'star' && info.blockerId != null) {
          st.shakeStar = { id: info.blockerId, born: nowMs, dur: STAR_SHAKE_MS };
          st.blockFlash = { reason: 'star', blockerId: info.blockerId, born: nowMs, dur: 900 };
        } else if (info.reason === 'edge' && info.blockerEdge) {
          st.shakeStar = { id: sHit, born: nowMs, dur: STAR_SHAKE_MS };
          st.blockFlash = { reason: 'edge', blockerEdge: info.blockerEdge, born: nowMs, dur: 900 };
        } else {
          st.shakeStar = { id: sHit, born: nowMs, dur: STAR_SHAKE_MS };
        }
        if (target) {
          st.bubbles = [{ x: target.x, y: target.y - 22, text: reasonMap[info.reason] || '这两颗星暂时连不上', born: nowMs, life: 1400 }];
        }
        audio.cancel();
      }
    }
  }

  function extractTouchPoint(ev) {
    const pt = (ev && ev.touches && ev.touches[0]) || (ev && ev.changedTouches && ev.changedTouches[0]) || ev;
    if (!pt) return null;
    const x = pt.clientX != null ? pt.clientX : pt.x;
    const y = pt.clientY != null ? pt.clientY : pt.y;
    return typeof x === 'number' && typeof y === 'number' ? { x, y } : null;
  }

  let unbindHide = null;
  let unbindShow = null;

  function boot() {
    wxShare.initMenus();
    trackEvent('app_launch', {
      platform: 'wx-minigame',
      firstDayKey: savedProgress.firstDayKey,
      totalGamesPlayed: savedProgress.totalGamesPlayed || 0
    });

    if (wxEnv) {
      if (typeof wxEnv.onTouchStart === 'function') {
        wxEnv.onTouchStart((ev) => {
          const p = extractTouchPoint(ev);
          if (p) handleTouchStart(p.x, p.y);
        });
      }
      if (typeof wxEnv.onTouchMove === 'function') {
        wxEnv.onTouchMove((ev) => {
          const p = extractTouchPoint(ev);
          if (p) handleTouchMove(p.x, p.y);
        });
      }
      if (typeof wxEnv.onTouchEnd === 'function') {
        wxEnv.onTouchEnd((ev) => {
          const p = extractTouchPoint(ev);
          if (p) handleTouchEnd(p.x, p.y);
        });
      }
    }

    if (Adapter) {
      unbindHide = Adapter.onHide(() => {
        destroyWxUserInfoButton();
        cleanupKeyboardListeners();
        stopRoomSyncTimer();
        stopShakeListener(false);
        if (st.matchmaking && st.matchmaking.active) {
          cancelRandomMatchmaking({ recreatePrivateRoom: false });
        }
        if (typeof audio.onHide === 'function') audio.onHide();
        if (st.screen === 'game' && st.mode === 'streak' && st.runId && st.engineState && st.engineState.phase !== 'ended') {
          transport.saveStreakSnapshot({
            userId: st.userId,
            runId: st.runId,
            snapshot: { seed: st.engineState.seed, stageNum: st.stageNum, actionLog: st.actionLog }
          }).catch(() => {});
        }
        if (eventTracker) eventTracker.flush();
      }, wxEnv);

      unbindShow = Adapter.onShow((opts) => {
        if (typeof audio.onShow === 'function') audio.onShow();
        syncShakeListener();
        if (!isValidWeChatNickname(st.nickname)) trySilentWeChatNickname();
        const chal = parseLaunchQuery(opts);
        if (chal && chal.roomCode) {
          trackEvent('share_enter', { roomCode: chal.roomCode, inviter: chal.fromName });
          openRoomModal(chal.roomCode);
        } else if (chal) {
          trackEvent('share_enter', { landing: 'home', inviter: chal.fromName });
          if (st.screen !== 'home' || st.modal) {
            clearAllTimers();
            st.screen = 'home';
            st.modal = null;
          }
        } else if (st.roomCode && (st.modal === 'room' || (st.screen === 'game' && st.mode === 'room'))) {
          roomSocket.ensureConnected(st.nickname);
          if (st.modal === 'room' && !st.roomExpired) {
            startRoomSyncTimer();
          }
        } else if (st.modal === 'room' && !st.roomCode && !st.roomExpired && !(st.matchmaking && st.matchmaking.active)) {
          openRoomModal(null, { roomMode: st.roomKind || 'versus', presetKey: st.roomPresetKey || 'classic', maxPlayers: 2 });
        }
      }, wxEnv);
    }

    // Check cold launch query: general share cards always land on Home; only explicit room invites open Duo Room
    if (wxEnv && typeof wxEnv.getLaunchOptionsSync === 'function') {
      const chal = parseLaunchQuery(wxEnv.getLaunchOptionsSync());
      if (chal && chal.roomCode) {
        trackEvent('share_enter', { roomCode: chal.roomCode, inviter: chal.fromName });
        openRoomModal(chal.roomCode);
      } else if (chal) {
        trackEvent('share_enter', { landing: 'home', inviter: chal.fromName });
        st.screen = 'home';
        st.modal = null;
      }
    }

    // Refresh Daily Cosmos Dispatch from cloud once per day (local curated almanac renders immediately on frame 0)
    if (transport && typeof transport.fetchDailyCosmos === 'function') {
      const todayKey = st.dailyCosmos ? st.dailyCosmos.dateKey : DailyCosmos.getBeijingDateParts().dateKey;
      transport.fetchDailyCosmos(todayKey).then((res) => {
        if (res && res.ok && res.entry) {
          st.dailyCosmos = DailyCosmos.normalizeCosmosEntry(res.entry);
        }
      }).catch(() => {});
    }

    // Hydrate persisted local collection immediately so selectedTheme takes effect on first frame
    transport.fetchCollection(st.userId).then((localCol) => {
      if (localCol && (!st.collection || st.collection.selectedTheme === 'default')) {
        st.collection = localCol;
      }
    }).catch(() => {});

    // Silent wx.login
    const finishBootMeta = (async () => {
      if (config && config.ENABLE_WX_LOGIN !== false) {
        let code = '';
        if (wxEnv && typeof wxEnv.login === 'function') {
          code = await new Promise((resolve) => {
            try {
              wxEnv.login({
                success: (res) => resolve((res && res.code) || ''),
                fail: () => resolve('')
              });
            } catch (_) {
              resolve('');
            }
          });
        }
        const loginRes = await transport.wxLogin({
          code,
          nickname: st.nickname,
          fallbackUserId: localUser.userId
        });
        if (loginRes && loginRes.userId) {
          st.userId = loginRes.userId;
          st.loggedIn = true;
          const serverNick = loginRes.user && loginRes.user.nickname;
          if (isValidWeChatNickname(serverNick)) {
            st.nickname = serverNick;
            if (Adapter) Adapter.setNickname(st.nickname, storage);
          } else if (isValidWeChatNickname(st.nickname)) {
            transport.updateNickname(st.userId, st.nickname).catch(() => {});
          } else if (serverNick) {
            st.nickname = serverNick;
          }
          if (loginRes.user) applyUserLevelMeta(loginRes.user);
          if (loginRes.collection) st.collection = loginRes.collection;
          if (loginRes.honors) st.honors = loginRes.honors;
          st.activeRun = loginRes.activeRun || null;
          if (st.roomData || st.roomCode) {
            roomSocket.updateName(st.nickname);
          }
        }
      } else {
        await refreshProfile();
      }
      try {
        const dInfo = await transport.fetchDailyPuzzle(st.userId);
        if (dInfo && dInfo.seed) st.dailyInfo = dInfo;
      } catch (_) {}
      trySilentWeChatNickname();
      trackEvent('first_screen_ready', { homeMode: st.homeMode, loggedIn: st.loggedIn });
      return st;
    })();

    st.loginPromise = finishBootMeta;
    return finishBootMeta;
  }

  function tapAt(x, y) {
    renderFrame(Date.now());
    handleTouchStart(x, y);
    handleTouchEnd(x, y);
    renderFrame(Date.now());
  }

  function tapBoardStar(starIdx) {
    const es = st.engineState;
    if (!es || !es.stars || !es.stars[starIdx]) return false;
    boardRect = computeGameLayout().boardRect;
    const star = es.stars[starIdx];
    const vp = Engine.computeViewportTransform(boardRect.w, boardRect.h);
    const pt = Engine.logicalToScreen(star.x, star.y, vp);
    tapAt(boardRect.x + pt.x, boardRect.y + pt.y);
    return true;
  }

  function getHitRegions() {
    renderFrame(Date.now());
    return hits.regions.slice();
  }

  function destroy() {
    st.destroyed = true;
    stopRoomSyncTimer();
    stopMatchmakingPoll();
    stopShakeListener(true);
    destroyWxUserInfoButton();
    cleanupKeyboardListeners();
    clearAllTimers();
    if (typeof audio.destroy === 'function') audio.destroy();
    if (unbindHide) unbindHide();
    if (unbindShow) unbindShow();
  }

  return {
    boot,
    renderFrame,
    tapAt,
    tapBoardStar,
    getHitRegions,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    startTutorialMatch,
    startStreakMatch,
    startDailyMatch,
    startStageOrChallenge,
    openLeaderboardModal,
    openCollectionModal,
    openRoomModal,
    startRandomMatchmaking,
    cancelRandomMatchmaking,
    handleAccelerometerSample,
    computeGameLayout,
    getDebugState: () => st,
    getBoardRect: () => boardRect,
    getViewSize: () => ({ width: viewW, height: viewH }),
    adManager,
    transport,
    roomSocket,
    wxShare,
    destroy
  };
}

module.exports = { createWeChatApp };