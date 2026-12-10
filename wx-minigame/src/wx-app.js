'use strict';

const wxUi = require('./wx-ui.js');
const { createWxAssets } = require('./wx-assets.js');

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
  const ROOM_CLIENT_ID_KEY = 'ts_wx_room_client_id_v1';
  let roomClientId = storage && storage.getItem(ROOM_CLIENT_ID_KEY);
  if (!roomClientId || !String(roomClientId).trim()) {
    roomClientId = (localUser && localUser.userId)
      || ('wx_c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36));
    if (storage) storage.setItem(ROOM_CLIENT_ID_KEY, roomClientId);
  }
  roomClientId = String(roomClientId).trim();

  const apiBaseUrl = (config && typeof config.getApiBaseUrl === 'function')
    ? config.getApiBaseUrl(wxEnv)
    : ((config && config.API_BASE_URL) || '');

  const transport = createWxTransport({
    wxEnv,
    apiBaseUrl,
    storage,
    engine: Engine,
    streakConfig: StreakConfig,
    adapter: Adapter
  });

  let lastAuthRecoverAt = 0;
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
      roomSocket.ensureConnected(st.nickname);
    }, 2500);
    if (roomSyncTimer && typeof roomSyncTimer.unref === 'function') {
      roomSyncTimer.unref();
    }
  }

  function exitRoomModal() {
    stopRoomSyncTimer();
    roomSocket.leaveRoom();
    st.roomData = null;
    st.roomCode = null;
    st.invitedSeats = {};
    st.knownRoomSeats = {};
    st.roomJoinAnims = {};
    st.roomExpired = null;
    st.modal = null;
  }

  const roomSocket = createWxRoomSocket({
    wxEnv,
    apiBaseUrl,
    getClientId: () => roomClientId,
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
          message: '该星图房间已过期或已关闭'
        };
        showToast('该星图房间已过期或已关闭', 3000);
        return;
      }
      if (msg === 'unauthorized_client' && st.roomCode) {
        const nowTs = Date.now();
        if (nowTs - lastAuthRecoverAt > 1500) {
          lastAuthRecoverAt = nowTs;
          roomSocket.ensureConnected(st.nickname);
        }
      }
      if (msg) showToast(formatRoomError(msg));
    },
    onRoomState: (msg) => {
      const room = msg.room;
      if (!room) return;
      st.roomExpired = null;
      const prevRoom = st.roomData;
      const prevCode = prevRoom && prevRoom.code ? String(prevRoom.code) : null;
      const nextCode = room.code ? String(room.code) : st.roomCode;
      const isSameRoom = Boolean(prevCode && nextCode && prevCode === nextCode);
      if (!isSameRoom) {
        st.invitedSeats = {};
        st.knownRoomSeats = {};
        st.roomJoinAnims = {};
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
          showToast(`「${newlyJoinedNames[0]}」加入了房间，可以开始对战了`, 3000);
        }
      }
      if (msg.toast) showToast(msg.toast);

      const matchState = room.match || room.matchState;
      if ((room.status === 'playing' || room.status === 'ended') && matchState) {
        stopRoomSyncTimer();
        const wasGame = st.screen === 'game' && st.mode === 'room';
        st.mode = 'room';
        st.screen = 'game';
        st.modal = null;
        syncFromEngineState(matchState, msg.events || [], !wasGame);
        if (matchState.phase === 'ended' && st.modal !== 'result') {
          const mySeat = st.mySeat || 1;
          const myScore = (matchState.scores && matchState.scores[mySeat]) || 0;
          const won = matchState.winner === mySeat;
          const isHost = room.hostSeat === mySeat;
          const rich = buildResultEnrichment(matchState, {
            mode: 'room',
            won,
            stageNum: 1,
            finalScore: myScore,
            earnedStardust: 0
          });
          presentResultModal(Object.assign({
            mode: 'room',
            badgeText: `好友房 #${room.code}`,
            headline: won ? '你在好友对战中夺冠！' : '一局愉快的联机观星',
            sub: `你的得分 ${myScore} 分`,
            stampScore: myScore,
            stageScore: myScore,
            earnedStardust: 0,
            nextBtnText: isHost ? '再来一局' : '返回房间'
          }, rich));
        }
      }
    }
  });

  const audio = createWxAudio(wxEnv);

  const st = {
    screen: 'home',
    homeMode: 'streak',
    selectedStageIdx: Math.min(savedProgress.unlockedStage || 0, Engine.STAGES.length - 1),
    userId: localUser.userId,
    roomClientId,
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
    invitedSeats: {},
    knownRoomSeats: {},
    roomJoinAnims: {},
    roomExpired: null,
    mySeat: 1,
    roomStatus: 'idle',
    destroyed: false,

    // Visual animations & pointer
    edgeBorn: {},
    triAnim: {},
    starMoods: {},
    ripples: [],
    sparkles: [],
    popups: [],
    bubbles: [],
    shakeStar: null,
    selectedStar: null,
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
    colThemeId: 'spring_kite',
    colSplash: null
  };

  const eventTracker = Adapter ? Adapter.createEventTracker({
    wxEnv,
    storage,
    apiBaseUrl,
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
        isNight: savedProgress.theme === 'night',
        stars: es ? es.stars : [],
        edges: es ? es.edges : [],
        triangles: es ? es.triangles : []
      };
    }
  });

  function computeGameLayout() {
    let menuBottom = safeTop + 34;
    if (wxEnv && typeof wxEnv.getMenuButtonBoundingClientRect === 'function') {
      try {
        const mr = wxEnv.getMenuButtonBoundingClientRect();
        if (mr && typeof mr.bottom === 'number' && mr.bottom > 0) menuBottom = mr.bottom;
      } catch (_) {}
    }
    const yTop = Math.max(menuBottom + 14, safeTop + 56);
    const stripY = yTop + 42;
    const boardTop = stripY + 42;
    const extraBottomLift = 34;
    const bottomSafeLimit = viewH - safeBottom;
    const orbLabelY = bottomSafeLimit - extraBottomLift - 8;
    const orbCy = orbLabelY - 40;
    const coachY = orbCy - 46;
    const boardBottom = coachY - 16;
    const boardH = Math.max(220, boardBottom - boardTop);
    return {
      menuBottom,
      yTop,
      stripY,
      safeBottom,
      bottomSafeLimit,
      coachY,
      orbCy,
      orbLabelY,
      boardRect: { x: 14, y: boardTop, w: viewW - 28, h: boardH }
    };
  }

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
    st.toast = { text: String(msg || ''), until: Date.now() + durationMs };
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

  function spawnSparkles(x, y, count = 6) {
    const now = Date.now();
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
      wxEnv.setUserCloudStorage({
        KVDataList: [{
          key: 'thirdstar_score',
          value: JSON.stringify({
            wxgame: {
              score: cleanScore,
              update_time: Math.floor(Date.now() / 1000)
            }
          })
        }]
      });
    } catch (_) {}
  }

  function syncFromEngineState(es, events = [], isFresh = false) {
    if (!es) return;
    const prevTurn = st.engineState ? st.engineState.turn : null;
    st.engineState = es;
    const now = Date.now();
    const prevCount = Object.keys(st.edgeBorn).length;
    const isNight = savedProgress.theme === 'night';

    if (isFresh || (prevTurn !== null && prevTurn !== es.turn)) {
      if (typeof audio.resetTurnCombo === 'function') audio.resetTurnCombo();
    }

    if (isFresh) {
      st.edgeBorn = {};
      st.triAnim = {};
      st.starMoods = {};
      st.sparkles = [];
      st.ripples = [];
      st.popups = [];
      st.bubbles = [];
      st.shakeStar = null;
      st.dieAnim = null;
      st.selectedStar = null;
      st.hintEdge = null;
      st.matchHighlights = { maxComboInMove: 0, maxAssimilateInMove: 0 };
      st.endPauseAt = 0;
    }

    const nextEdgeKeys = new Set();
    for (const e of es.edges || []) {
      const k = `${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`;
      nextEdgeKeys.add(k);
      if (st.edgeBorn[k] === undefined) {
        st.edgeBorn[k] = isFresh ? 0 : now;
      }
    }
    for (const k of Object.keys(st.edgeBorn)) {
      if (!nextEdgeKeys.has(k)) delete st.edgeBorn[k];
    }

    let newTriCount = 0;
    let assimilatedCount = 0;
    let playerNewTris = 0;
    let playerAssimilated = 0;
    let hasSpecial = false;
    const mySeat = st.mode === 'room' ? (st.mySeat || 1) : 1;
    const nextTriKeys = new Set();

    for (const t of es.triangles || []) {
      const k = `${t.a}-${t.b}-${t.c}`;
      nextTriKeys.add(k);
      const prev = st.triAnim[k];
      if (!prev) {
        st.triAnim[k] = { owner: t.owner, createdAt: isFresh ? 0 : now };
        if (!isFresh) {
          newTriCount++;
          if (t.owner === mySeat) playerNewTris++;
          if (t.hasGold || (t.pulsarIds && t.pulsarIds.length)) hasSpecial = true;
          setStarMood(t.a, 'happy', 320, 0);
          setStarMood(t.b, 'happy', 320, 0);
          setStarMood(t.c, 'happy', 320, 0);
          if (t.cx != null && t.cy != null) {
            const seatCol = Renderer.getSeatColor(t.owner || es.turn, isNight);
            spawnSparkles(t.cx, t.cy, 6);
            st.ripples.push({ x: t.cx, y: t.cy, color: seatCol.rgb, born: now });
            st.popups.push({ x: t.cx, y: t.cy, text: `+${t.points || 1}`, color: seatCol.hex, born: now });
          }
        }
      } else if (prev.owner !== t.owner) {
        assimilatedCount++;
        if (t.owner === mySeat) playerAssimilated++;
        st.triAnim[k] = {
          owner: t.owner,
          prevOwner: prev.owner,
          createdAt: prev.createdAt,
          flippedAt: now
        };
        setStarMood(t.a, 'sad', 200, 0); setStarMood(t.a, 'happy', 300, 200);
        setStarMood(t.b, 'sad', 200, 0); setStarMood(t.b, 'happy', 300, 200);
        setStarMood(t.c, 'sad', 200, 0); setStarMood(t.c, 'happy', 300, 200);
        if (t.cx != null && t.cy != null) spawnSparkles(t.cx, t.cy, 6);
      }
    }
    if (!isFresh) {
      if (!st.matchHighlights) st.matchHighlights = { maxComboInMove: 0, maxAssimilateInMove: 0 };
      if (playerNewTris > st.matchHighlights.maxComboInMove) {
        st.matchHighlights.maxComboInMove = playerNewTris;
      }
      if (playerAssimilated > st.matchHighlights.maxAssimilateInMove) {
        st.matchHighlights.maxAssimilateInMove = playerAssimilated;
      }
      if (es.phase === 'ended' && !st.endPauseAt) {
        st.endPauseAt = now;
      }
    }
    for (const k of Object.keys(st.triAnim)) {
      if (!nextTriKeys.has(k)) delete st.triAnim[k];
    }

    if (!isFresh && (nextEdgeKeys.size !== prevCount || es.phase === 'ended' || es.turn !== 1)) {
      st.hintEdge = null;
    }

    st.thinkStartAt = (es.turn === 1 && es.phase === 'draw' && st.mode !== 'tutorial') ? now : 0;

    if (st.mode === 'tutorial') {
      st.guidePair = st.tutorialStep === 1 ? [0, 2] : st.tutorialStep === 2 ? [1, 3] : [0, 1];
    } else if (st.mode === 'stage' && st.selectedStageIdx === 0 && (es.triangles || []).length === 0 && es.turn === 1 && es.phase === 'draw') {
      const mvs = Engine.getAllValidMoves(es);
      st.guidePair = mvs.length ? mvs[0] : null;
    } else {
      st.guidePair = null;
    }

    if (!isFresh) {
      if (assimilatedCount > 0) {
        audio.assimilate();
        if (Adapter) Adapter.vibrate(newTriCount >= 2 ? 'medium' : 'light', wxEnv);
        showToast(`星域同化！翻转 ${assimilatedCount} 处三角`);
      } else if (newTriCount > 0) {
        audio.claim(newTriCount, hasSpecial);
        if (Adapter) Adapter.vibrate(newTriCount >= 2 ? 'medium' : 'light', wxEnv);
      } else if (nextEdgeKeys.size > prevCount) {
        audio.line();
      }
      if (Array.isArray(events)) {
        for (const ev of events) {
          if (ev && (ev.type === 'rolled' || ev.type === 'rerolled') && ev.rolledValue > 0) {
            const rollSeat = ev.seat || es.turn;
            let rollerName = rollSeat === mySeat ? '你' : (st.mode === 'room' ? '好友' : 'AI');
            if (st.mode === 'room' && rollSeat !== mySeat) {
              const rSeats = (st.roomData && Array.isArray(st.roomData.seats) && st.roomData.seats) || (Array.isArray(es.seats) && es.seats) || [];
              const found = rSeats.find((s) => s && s.seat === rollSeat && s.name);
              if (found) rollerName = String(found.name).slice(0, 6);
            }
            st.dieAnim = {
              seat: rollSeat,
              isMe: rollSeat === mySeat,
              rollerName,
              value: ev.rolledValue,
              startedAt: now,
              seed: ((now & 0xff) + ev.rolledValue * 17) & 0xff
            };
            if (audio && typeof audio.select === 'function') audio.select();
          }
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
  }

  async function refreshProfile() {
    try {
      const prof = await transport.fetchProfile(st.userId);
      if (!prof) return;
      if (prof.user && prof.user.nickname) st.nickname = prof.user.nickname;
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
      : { stageNum: 1, seed: (Math.random() * 0xffffffff) >>> 0 || 1, totalScore: 0, rerolledInStage: 0, revivedInStage: 0 };

    if (restart) st.runId = null;
    st.stageNum = opt.stageNum || 1;
    st.totalScore = opt.totalScore || 0;
    st.rerolledInStage = opt.rerolledInStage || 0;
    st.revivedInStage = opt.revivedInStage || 0;
    st.hintsLeft = 2;
    st.lastHintAt = 0;
    st.actionLog = [];

    const esOpt = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: opt.seed });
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
                const es = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: d.seed });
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
              const es = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: d.seed });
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

  function scheduleAiTurn(customDelay) {
    if (!st.engineState || st.screen !== 'game' || st.engineState.phase === 'ended' || st.engineState.turn !== 2) {
      return;
    }
    const cfg = st.engineState.config || {};
    const delay = typeof customDelay === 'number'
      ? customDelay
      : Math.max(650, Math.min(900, cfg.thinkDelayMs || 750));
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
          scheduleAiTurn(1100);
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
        const act = Object.assign({ seat: 2 }, mv);
        const out = Engine.applyAction(es, act);
        if (out && out.ok) {
          st.actionLog.push(act);
          syncFromEngineState(es, out.events, false);
        }
        if (es.phase === 'ended') {
          onMatchEnded();
        } else if (es.turn === 2) {
          scheduleAiTurn();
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
    const galleryPlaque = typeof StreakConfig.formatGalleryPlaque === 'function'
      ? StreakConfig.formatGalleryPlaque(nowDate, st.theme === 'night')
      : `${nowDate.getFullYear()} · ${String(nowDate.getMonth() + 1).padStart(2, '0')} · ${String(nowDate.getDate()).padStart(2, '0')}  深夜绘于暖纸`;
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

    return {
      constellationTitle,
      galleryPlaque,
      highlightText,
      rivalName: mode === 'room' ? '好友星旅人' : rival.name,
      rivalQuote: mode === 'room' ? (won ? '这一局连得真漂亮，下次再约一盘！' : '差一点点就翻盘啦，再来一局吧！') : rival.quote,
      achievementStamp: newlyEarned.length ? newlyEarned[0] : null,
      newlyEarned,
      artSnapshot,
      earnedStardust: Math.max(0, Math.floor(Number(earnedStardust) || 0))
    };
  }

  function presentResultModal(info, immediate = false) {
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
    const elapsed = st.endPauseAt ? (Date.now() - st.endPauseAt) : 0;
    const remainMs = Math.max(0, 450 - elapsed);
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
        showToast(curStep === 1 ? '点亮成功！围出空心三角形就能收集星光' : '太棒啦！包围邻居就能同化它的星光');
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
      const rich = buildResultEnrichment(es, {
        mode: st.mode,
        won,
        stageNum: st.selectedStageIdx + 1,
        finalScore: stageScore,
        earnedStardust: 0
      });
      presentResultModal(Object.assign({
        mode: st.mode,
        badgeText: st.mode === 'challenge' ? '同图挑战结算' : `${es.config.stepLabel} · ${es.config.name}`,
        headline: won ? '顺利点亮这片星图' : '微光已留在掌心',
        sub: `比分 ${es.scores[1]} : ${es.scores[2]}`,
        stampScore: es.scores[1],
        stageScore: es.scores[1],
        earnedStardust: 0,
        nextBtnText: st.mode === 'challenge' ? '再试一次此图' : (won && st.selectedStageIdx + 1 < Engine.STAGES.length ? '进入下一章' : '再玩一局')
      }, rich));
      return;
    }

    saveProgress();
    const usedProps = { rewind: es.rewindsUsed || 0 };
    const reportedScore = es.commercialScore || 0;
    const fallbackDust = CollectionCatalog.calcStardustFromTriangles(es.playerTrisCount || 0, false);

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
            pendingRevive: !won && st.revivedInStage < 1,
            _localWon: won
          });
          data = (res && res.data) || {};
          if (data.runId) st.runId = data.runId;
          canRevive = Boolean(res && res.ok && data.canRevive);
        } catch (_) {}
      }

      if (canRevive) {
        addTimer(() => {
          if (st.screen !== 'game' || st.mode !== 'streak') return;
          st.rescueInfo = { stageNum: st.stageNum, totalScore: st.totalScore };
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
    } else if (es.turn === 2) {
      scheduleAiTurn();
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
    st.lbType = type === 'friends' ? 'friends' : (type === 'weekly' ? 'weekly' : 'daily');
    st.modal = 'leaderboard';
    if (st.lbType === 'friends') {
      try {
        if (wxEnv && typeof wxEnv.getOpenDataContext === 'function') {
          const openCtx = wxEnv.getOpenDataContext();
          if (openCtx && typeof openCtx.postMessage === 'function') {
            openCtx.postMessage({ type: 'render_friend_rank', isNight: savedProgress.theme === 'night' });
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

  async function openCollectionModal() {
    st.modal = 'collection';
    if (!st.colThemeId) st.colThemeId = CollectionCatalog.COLLECTION_THEMES[0].id;
    try {
      const col = await transport.fetchCollection(st.userId);
      if (col) st.collection = col;
    } catch (_) {}
  }

  function openRoomModal(joinCode = null) {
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
    } else if (!st.roomData) {
      st.invitedSeats = {};
      st.knownRoomSeats = {};
      st.roomJoinAnims = {};
      if (!st.roomCode) st.roomCode = String(1000 + Math.floor(Math.random() * 9000));
      roomSocket.createRoom(st.nickname, 4);
    }
    startRoomSyncTimer();
  }

  const ROOM_ERROR_MESSAGES = {
    invalid_preset: '房间模式配置无效，请重试',
    invalid_client: '玩家身份异常，请重新进入',
    unauthorized_client: '联机身份同步中，请稍候重试',
    seat_mismatch: '座位同步中，请重试',
    not_your_turn: '还没轮到你的回合哦',
    invalid_max_players: '房间人数设置无效',
    rooms_full: '当前房间已满，请稍后再试',
    room_not_found: '未找到该房间，请检查 4 位房号',
    room_full: '该房间人数已满',
    match_already_started: '对局已开始，无法加入',
    match_in_progress: '对局已在进行中',
    match_not_playing: '当前对局未在进行中',
    room_not_waiting: '对局已开始，无法修改房间设置',
    not_host: '仅房主可执行此操作',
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
      ctx.drawImage(artImg, x, y, w, h);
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
    return ROOM_ERROR_MESSAGES[key] || key || '房间操作失败，请重试';
  }

  function handleJoinRoomByCodeTap() {
    if (!wxEnv || typeof wxEnv.showModal !== 'function') return;
    wxEnv.showModal({
      title: '加入好友房间',
      content: '',
      editable: true,
      placeholderText: '请输入 4 位数字房间号',
      success: (res) => {
        if (!res || !res.confirm) return;
        const code = String(res.content || '').replace(/\s+/g, '');
        if (!/^\d{4}$/.test(code)) {
          showToast('请输入 4 位数字房间号');
          return;
        }
        openRoomModal(code);
        showToast(`正在加入房间 #${code}…`);
      }
    });
  }

  function isValidWeChatNickname(name) {
    const clean = String(name || '').trim();
    return Boolean(clean && clean !== '微信用户' && clean !== '星旅人');
  }

  async function applyResolvedNickname(rawName, opts = {}) {
    const clean = String(rawName || '').trim().slice(0, 12);
    if (!clean) return false;
    try {
      const up = await transport.updateNickname(st.userId, clean);
      if (up && up.ok && up.user && up.user.nickname) {
        st.nickname = up.user.nickname;
      } else {
        st.nickname = clean;
      }
    } catch (_) {
      st.nickname = clean;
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
  let desiredWxAuthRect = null;

  function destroyWxUserInfoButton() {
    if (wxUserInfoBtn) {
      try {
        if (typeof wxUserInfoBtn.hide === 'function') wxUserInfoBtn.hide();
        if (typeof wxUserInfoBtn.destroy === 'function') wxUserInfoBtn.destroy();
      } catch (_) {}
      wxUserInfoBtn = null;
      wxUserInfoBtnRect = null;
    }
  }

  function syncWxUserInfoButton(rect) {
    if (!rect || !wxEnv || typeof wxEnv.createUserInfoButton !== 'function') {
      destroyWxUserInfoButton();
      return;
    }
    const r = {
      left: Math.round(rect.left),
      top: Math.round(rect.top),
      width: Math.round(rect.width),
      height: Math.round(rect.height)
    };
    if (
      wxUserInfoBtn &&
      wxUserInfoBtnRect &&
      Math.abs(wxUserInfoBtnRect.left - r.left) <= 2 &&
      Math.abs(wxUserInfoBtnRect.top - r.top) <= 2 &&
      Math.abs(wxUserInfoBtnRect.width - r.width) <= 2 &&
      Math.abs(wxUserInfoBtnRect.height - r.height) <= 2
    ) {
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
      if (typeof btn.onTap === 'function') {
        btn.onTap((res) => {
          audio.select();
          const nick = res && res.userInfo && res.userInfo.nickName;
          if (isValidWeChatNickname(nick)) {
            st.wxAuthDeclined = false;
            destroyWxUserInfoButton();
            applyResolvedNickname(nick);
          } else {
            st.wxAuthDeclined = true;
            destroyWxUserInfoButton();
            showToast('可手动输入你的观星昵称～');
            handleNicknameEditTap();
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
    const up = await transport.updateNickname(st.userId, clean);
    if (!up || !up.ok) {
      showToast('昵称包含受限词或格式不符，换个名字试试吧');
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

  function renderHome(now) {
    const isNight = savedProgress.theme === 'night';
    const inkMain = isNight ? '#F4E8C1' : '#4A443F';
    const inkMuted = isNight ? '#9AA5B4' : '#8A7E72';

    // 1. Strictly avoid WeChat top-right capsule via getMenuButtonBoundingClientRect()
    let menuBottom = safeTop + 34;
    if (wxEnv && typeof wxEnv.getMenuButtonBoundingClientRect === 'function') {
      try {
        const mr = wxEnv.getMenuButtonBoundingClientRect();
        if (mr && typeof mr.bottom === 'number' && mr.bottom > 0) {
          menuBottom = mr.bottom;
        }
      } catch (_) {}
    }

    // 100% Pixel-Perfect Sliced Home Mode (day mode when home-ref slices are loaded)
    const homeBg = assets.get('homeBg');
    const sBtnStreak = assets.get('homeBtnStreak');
    const sBtnDaily = assets.get('homeBtnDaily');
    const sBtnRoom = assets.get('homeBtnRoom');
    const sBtnCol = assets.get('homeBtnCol');
    const sBtnLb = assets.get('homeBtnLb');
    if (!isNight && homeBg && sBtnStreak && sBtnDaily && sBtnRoom && sBtnCol && sBtnLb) {
      const refW = 768;
      const refH = 1376;
      // Cover-fit horizontally & vertically so there are ZERO top/bottom letterbox seams on tall screens!
      const scale = Math.max(viewW / refW, viewH / refH);
      const drawW = refW * scale;
      const drawH = refH * scale;
      const ox = (viewW - drawW) / 2;
      const oy = (viewH - drawH) / 2;

      ctx.drawImage(homeBg, ox, oy, drawW, drawH);

      // Gentle breathing ambient stardust particles for cozy liveliness
      ctx.save();
      for (let i = 0; i < 12; i++) {
        const px = viewW * (0.1 + ((i * 37) % 80) / 100);
        const baseY = viewH * (0.12 + ((i * 23) % 44) / 100);
        const floatY = baseY + Math.sin(now * 0.0011 + i * 1.3) * 7;
        const alpha = 0.2 + 0.35 * (0.5 + 0.5 * Math.sin(now * 0.002 + i * 0.9));
        const r = 1.6 + (i % 3) * 0.9;
        ctx.fillStyle = i % 2 === 0
          ? `rgba(218, 175, 92, ${alpha.toFixed(3)})`
          : `rgba(146, 184, 214, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        ctx.arc(px, floatY, r, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Helper: draw a slice with subtle breathing (main CTA) & 140ms press-bounce animation
      function drawSliceBtn(id, img, rx, ry, rw, rh, onTap, overlayFn) {
        const x = ox + rx * scale;
        const y = oy + ry * scale;
        const w = rw * scale;
        const h = rh * scale;
        let btnScale = id === 'home_start' ? (1 + 0.015 * Math.sin(now * 0.0025)) : 1;
        if (st.homePress && st.homePress.id === id) {
          const dt = now - st.homePress.at;
          if (dt >= 0 && dt < 140) {
            btnScale = 1 - 0.05 * Math.sin((dt / 140) * Math.PI);
          } else if (dt >= 140) {
            st.homePress = null;
          }
        }
        ctx.save();
        ctx.translate(x + w / 2, y + h / 2);
        ctx.scale(btnScale, btnScale);
        ctx.drawImage(img, -w / 2, -h / 2, w, h);
        if (overlayFn) overlayFn(w, h);
        ctx.restore();
        hits.addRect(id, x, y, w, h, () => {
          st.homePress = { id, at: Date.now() };
          onTap();
        });
      }

      // Top-left sound & moon icons: completely clear of WeChat top-right capsule
      const iconH = 26;
      const moonW = 24;
      const pauseW = 22;
      const iconTop = Math.max(safeTop + 10, menuBottom - iconH - 2);
      const pauseX = 20;
      const moonX = pauseX + pauseW + 18;
      const pauseImg = assets.get('homeIconPause');
      const moonImg = assets.get('homeIconMoon');
      if (pauseImg) ctx.drawImage(pauseImg, pauseX, iconTop, pauseW, iconH);
      else wxUi.drawPauseIcon(ctx, pauseX + pauseW / 2, iconTop + iconH / 2, 21, false);
      if (!audio.enabled) {
        ctx.save();
        ctx.strokeStyle = '#C86A54';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(pauseX, iconTop);
        ctx.lineTo(pauseX + pauseW, iconTop + iconH);
        ctx.stroke();
        ctx.restore();
      }
      hits.addRect('home_sound', pauseX - 8, iconTop - 6, pauseW + 16, iconH + 12, () => { audio.enabled = !audio.enabled; });

      if (moonImg) ctx.drawImage(moonImg, moonX, iconTop, moonW, iconH);
      else wxUi.drawThemeIcon(ctx, moonX + moonW / 2, iconTop + iconH / 2, 23, false);
      hits.addRect('home_theme', moonX - 8, iconTop - 6, moonW + 16, iconH + 12, () => {
        savedProgress.theme = 'night';
        saveProgress();
        audio.select();
      });

      // Top-left user profile / WeChat nickname badge next to moon icon (borderless soft glow)
      const profX = moonX + moonW + 16;
      const needHomeWxAuth = !st.modal && !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
      const badgeText = needHomeWxAuth
        ? '✦ 获取微信昵称'
        : `✦ ${(st.nickname || '星旅人').slice(0, 6)}`;
      const profW = Math.min(126, Math.max(82, badgeText.length * 12 + 22));
      wxUi.drawPill(ctx, profX, iconTop, profW, iconH, badgeText, {
        isNight: false,
        radius: 13,
        fill: needHomeWxAuth ? 'rgba(217, 125, 100, 0.14)' : 'rgba(92, 76, 58, 0.07)',
        textColor: needHomeWxAuth ? '#9C4F3A' : '#5B4C3E',
        font: '500 11.5px "PingFang SC", sans-serif'
      });
      hits.addRect('home_profile', profX - 6, iconTop - 11, Math.max(48, profW + 12), 48, () => {
        audio.select();
        if (!isValidWeChatNickname(st.nickname)) {
          handleNicknameEditTap();
        } else {
          st.modal = 'profile';
          refreshProfile();
        }
      });
      if (needHomeWxAuth) {
        desiredWxAuthRect = { left: profX, top: iconTop, width: profW, height: iconH };
      }

      // Dynamic score text inside "连胜闯星" slice (only dynamic text on the entire home screen!)
      const bestScore = Math.max(
        (st.profile && st.profile.bestScore) || 0,
        (st.activeRun && st.activeRun.totalScore) || 0,
        savedProgress.bestScore || 0
      );
      const hasProgressRun = Boolean(
        st.homeMode === 'streak' &&
        st.activeRun &&
        ((st.activeRun.stageNum || 1) > 1 || (st.activeRun.totalScore || 0) > 0)
      );
      const dynamicSub = hasProgressRun
        ? `第 ${st.activeRun.stageNum || 1} 局 · ${(st.activeRun.totalScore || 0).toLocaleString()} 分`
        : `最高 ${bestScore.toLocaleString()} 分`;

      // 5 Exact Proportional Button Slices from 768x1376 reference
      drawSliceBtn('home_start', sBtnStreak, 132, 898, 504, 152, () => {
        audio.select();
        if (st.homeMode === 'streak') startStreakMatch({ restart: false });
        else if (st.homeMode === 'tutorial') startTutorialMatch(1);
        else startStageOrChallenge('stage');
      }, (w, h) => {
        ctx.fillStyle = '#534332';
        ctx.font = `500 ${Math.max(11, Math.round(h * 0.17))}px "Kaiti SC", "STKaiti", "PingFang SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(dynamicSub, 0, h * 0.16);
      });

      const dInfo = st.dailyInfo;
      const dailySub = dInfo && (dInfo.freeUsed >= 1 || (dInfo.bestScore || 0) > 0)
        ? ((dInfo.extraUsed || 0) >= (dInfo.maxExtra || 2)
          ? `今日最佳 ${(dInfo.bestScore || 0).toLocaleString()} 分 · 已圆满`
          : `今日最佳 ${(dInfo.bestScore || 0).toLocaleString()} 分 · 剩 ${Math.max(0, (dInfo.maxExtra || 2) - (dInfo.extraUsed || 0))} 次`)
        : '全服同题 · 今日可免费挑战';

      drawSliceBtn('home_daily', sBtnDaily, 146, 1044, 476, 142, () => {
        audio.select();
        startDailyMatch({});
      }, (w, h) => {
        ctx.fillStyle = '#6B5B4B';
        ctx.font = `500 ${Math.max(10, Math.round(h * 0.14))}px "PingFang SC", sans-serif`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(dailySub, 0, h * 0.28);
      });

      drawSliceBtn('home_room', sBtnRoom, 110, 1188, 174, 126, () => {
        audio.select();
        openRoomModal();
      });

      drawSliceBtn('home_col', sBtnCol, 297, 1188, 174, 126, () => {
        audio.select();
        openCollectionModal();
      });

      drawSliceBtn('home_lb', sBtnLb, 484, 1188, 174, 126, () => {
        audio.select();
        openLeaderboardModal('daily');
      });

      // Keep subtle tutorial hit region at very bottom
      hits.addRect('tab_tutorial', viewW / 2 - 60, viewH - 24, 120, 22, () => {
        audio.select();
        st.homeMode = st.homeMode === 'tutorial' ? 'streak' : 'tutorial';
      });
      return;
    }

    const iconTop = menuBottom + 14;
    const iconY = iconTop + 12;

    // Top-left nickname pill in night/procedural home mode (borderless soft glow)
    const needNightWxAuth = !st.modal && !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
    const nightBadgeText = needNightWxAuth
      ? '✦ 获取微信昵称'
      : `✦ ${(st.nickname || '星旅人').slice(0, 6)}`;
    const nightProfW = Math.min(126, Math.max(82, nightBadgeText.length * 12 + 22));
    wxUi.drawPill(ctx, 20, iconTop, nightProfW, 26, nightBadgeText, {
      isNight,
      radius: 13,
      fill: isNight
        ? (needNightWxAuth ? 'rgba(234, 197, 116, 0.18)' : 'rgba(255, 250, 238, 0.10)')
        : (needNightWxAuth ? 'rgba(217, 125, 100, 0.14)' : 'rgba(92, 76, 58, 0.07)'),
      textColor: isNight ? '#F4E8C1' : '#5B4C3E',
      font: '500 11.5px "PingFang SC", sans-serif'
    });
    hits.addRect('home_profile', 14, iconTop - 11, Math.max(48, nightProfW + 12), 48, () => {
      audio.select();
      if (!isValidWeChatNickname(st.nickname)) {
        handleNicknameEditTap();
      } else {
        st.modal = 'profile';
        refreshProfile();
      }
    });
    if (needNightWxAuth) {
      desiredWxAuthRect = { left: 20, top: iconTop, width: nightProfW, height: 26 };
    }

    const themeX = viewW - 22 - 12;
    const soundX = themeX - 42;
    wxUi.drawPauseIcon(ctx, soundX, iconY, 21, isNight);
    if (!audio.enabled) {
      ctx.save();
      ctx.strokeStyle = '#C86A54';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(soundX - 9, iconY - 9);
      ctx.lineTo(soundX + 9, iconY + 9);
      ctx.stroke();
      ctx.restore();
    }
    hits.addRect('home_sound', soundX - 24, iconTop - 11, 48, 48, () => { audio.enabled = !audio.enabled; });

    wxUi.drawThemeIcon(ctx, themeX, iconY, 23, isNight);
    hits.addRect('home_theme', themeX - 24, iconTop - 11, 48, 48, () => {
      savedProgress.theme = isNight ? 'dawn' : 'night';
      saveProgress();
      audio.select();
    });

    // Hero illustration (Concept Art 05: transparent hand-painted watercolor logo in day mode; crisp glowing procedural stars in night mode)
    const heroCx = viewW / 2;
    const heroY = Math.max(iconTop + 96, viewH * 0.27);
    const heroImg = assets.get('logoHome');
    let logoBottomY = heroY + 62;
    if (heroImg && !isNight) {
      const hw = Math.min(viewW - 64, 256);
      const hh = Math.round(hw * ((heroImg.height || 295) / (heroImg.width || 485)));
      ctx.drawImage(heroImg, heroCx - hw / 2, heroY - hh / 2, hw, hh);
      logoBottomY = heroY + hh / 2;
    } else {
      const pTop = { x: heroCx - 6, y: heroY - 40 };
      const pLeft = { x: heroCx - 66, y: heroY + 28 };
      const pRight = { x: heroCx + 54, y: heroY + 28 };
      const pFly = { x: heroCx + 88, y: heroY - 34 + Math.sin(now * 0.0025) * 4 };

      ctx.save();
      ctx.beginPath();
      ctx.moveTo(pTop.x, pTop.y);
      ctx.lineTo(pLeft.x, pLeft.y);
      ctx.lineTo(pRight.x, pRight.y);
      ctx.closePath();
      const triGrad = ctx.createLinearGradient(pLeft.x, pTop.y, pRight.x, pRight.y);
      triGrad.addColorStop(0, isNight ? 'rgba(230, 170, 140, 0.24)' : 'rgba(238, 178, 154, 0.34)');
      triGrad.addColorStop(0.5, isNight ? 'rgba(182, 168, 224, 0.22)' : 'rgba(198, 176, 224, 0.30)');
      triGrad.addColorStop(1, isNight ? 'rgba(138, 198, 218, 0.24)' : 'rgba(156, 206, 224, 0.34)');
      ctx.fillStyle = triGrad;
      ctx.fill();
      ctx.setLineDash([5, 5]);
      ctx.strokeStyle = isNight ? 'rgba(244, 232, 193, 0.48)' : 'rgba(92, 80, 68, 0.56)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.strokeStyle = isNight ? 'rgba(244, 232, 193, 0.45)' : 'rgba(92, 80, 68, 0.52)';
      ctx.lineWidth = 1.3;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pFly.x - 42, pFly.y + 8);
      ctx.quadraticCurveTo(pFly.x - 32, pFly.y + 2, pFly.x - 24, pFly.y + 2);
      ctx.moveTo(pFly.x - 36, pFly.y + 20);
      ctx.lineTo(pFly.x - 22, pFly.y + 12);
      ctx.moveTo(pFly.x - 28, pFly.y + 30);
      ctx.lineTo(pFly.x - 18, pFly.y + 20);
      ctx.stroke();
      ctx.restore();

      Renderer.drawChubbyStar(ctx, pTop.x, pTop.y, 22, { mood: 'happy', isNight, t: now, phase: 0.2, color: { r: 228, g: 162, b: 132 } });
      Renderer.drawChubbyStar(ctx, pLeft.x, pLeft.y, 22, { mood: 'happy', isNight, t: now, phase: 1.1, color: { r: 192, g: 176, b: 208 } });
      Renderer.drawChubbyStar(ctx, pRight.x, pRight.y, 22, { mood: 'happy', isNight, t: now, phase: 2.0, color: { r: 158, g: 192, b: 152 } });
      Renderer.drawChubbyStar(ctx, pFly.x, pFly.y, 21, { mood: 'excited', isNight, t: now, phase: 2.8, color: { r: 248, g: 218, b: 132 } });
    }

    // 2. Unified warm calligraphic hand-written font stack
    const HAND_FONT = '"Kaiti SC", "STKaiti", "KaiTi", "PingFang SC", cursive, sans-serif';

    // 3. Hand-written title PNG 24px below logo (fallback to warm calligraphic font #4A443F)
    const titleTopY = logoBottomY + 24;
    const titleImg = assets.get('titleHome');
    if (titleImg && !isNight) {
      const tw = Math.min(viewW - 140, 176);
      const th = Math.round(tw * ((titleImg.height || 86) / (titleImg.width || 280)));
      ctx.drawImage(titleImg, heroCx - tw / 2, titleTopY, tw, th);
    } else {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillStyle = inkMain;
      ctx.font = `500 34px ${HAND_FONT}`;
      ctx.fillText('第三颗星', heroCx, titleTopY + 4);
      ctx.restore();
    }

    // 1. Narrowed & taller 3-tier journal buttons (centered, generous side margins, cleanly above bottom safe area)
    const deckTop = viewH - 304 - Math.min(36, safeBottom);

    // Primary Golden Watercolor CTA ("连胜闯星" — width 68%, height 74px, 22px / 13px)
    const bestScore = Math.max(
      (st.profile && st.profile.bestScore) || 0,
      (st.activeRun && st.activeRun.totalScore) || 0,
      savedProgress.bestScore || 0
    );
    const hasProgressRun = Boolean(
      st.homeMode === 'streak' &&
      st.activeRun &&
      ((st.activeRun.stageNum || 1) > 1 || (st.activeRun.totalScore || 0) > 0)
    );
    let ctaTitle = '连胜闯星';
    let ctaSub = bestScore > 0 ? `最高 ${bestScore.toLocaleString()} 分` : '最高 0 分';
    if (hasProgressRun) {
      const sn = st.activeRun.stageNum || 1;
      const sc = st.activeRun.totalScore || 0;
      ctaTitle = `继续闯星 · 第 ${sn} 局`;
      ctaSub = `累计 ${sc.toLocaleString()} 分`;
    } else if (st.homeMode === 'tutorial') {
      ctaTitle = '新手 3 步教学';
      ctaSub = '30 秒上手 · 连线成角与星点同化';
    } else if (st.homeMode === 'stages') {
      const curSt = Engine.STAGES[st.selectedStageIdx] || Engine.STAGES[0];
      ctaTitle = `进入${curSt.stepLabel} · ${curSt.name}`;
      ctaSub = curSt.subtitle;
    }

    const goldW = Math.round(viewW * 0.68);
    const goldX = Math.round((viewW - goldW) / 2);
    wxUi.drawWatercolorPill(ctx, goldX, deckTop, goldW, 74, ctaTitle, {
      isNight,
      variant: 'gold',
      img: assets.get('btnGold'),
      radius: 37,
      textColor: isNight ? '#241B10' : '#4A443F',
      subColor: isNight ? 'rgba(36,27,16,0.8)' : 'rgba(74,68,63,0.82)',
      subText: ctaSub,
      font: `500 22px ${HAND_FONT}`,
      subFont: `13px ${HAND_FONT}`
    });
    hits.addRect('home_start', goldX, deckTop, goldW, 74, () => {
      audio.select();
      if (st.homeMode === 'streak') startStreakMatch({ restart: false });
      else if (st.homeMode === 'tutorial') startTutorialMatch(1);
      else startStageOrChallenge('stage');
    });

    let nextY = deckTop + 86;
    if (hasProgressRun) {
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = inkMuted;
      ctx.font = `12px ${HAND_FONT}`;
      ctx.fillText('重新开始一轮连胜', viewW / 2, nextY + 4);
      ctx.restore();
      hits.addRect('home_restart_streak', viewW / 2 - 70, nextY - 6, 140, 22, () => {
        audio.select();
        startStreakMatch({ restart: true });
      });
      nextY += 20;
    }

    // Secondary Card: "每日星图" — borderless translucent soft surface
    const dailyW = Math.round(viewW * 0.66);
    const dailyX = Math.round((viewW - dailyW) / 2);
    wxUi.drawCard(ctx, dailyX, nextY, dailyW, 64, {
      isNight,
      img: assets.get('btnPaper'),
      radius: 16,
      shadow: false,
      fill: isNight ? 'rgba(255, 250, 238, 0.08)' : 'rgba(92, 76, 58, 0.065)'
    });
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = inkMain;
    ctx.font = `500 22px ${HAND_FONT}`;
    ctx.fillText('每日星图', viewW / 2, nextY + 33);
    ctx.restore();

    wxUi.drawPostageStamp(ctx, dailyX + dailyW - 34, nextY + 12, 86, 30, {
      isNight,
      img: assets.get('stampTerracotta'),
      angle: 0.12,
      text: '今日可挑战',
      textColor: isNight ? '#F4E8C1' : '#6A3E2A',
      font: `500 12px ${HAND_FONT}`
    });
    hits.addRect('home_daily', dailyX, nextY, dailyW, 64, () => {
      audio.select();
      startDailyMatch({});
    });

    // Bottom 3-column borderless translucent cards
    const botY = nextY + 76;
    const totalBotW = Math.round(viewW * 0.74);
    const botStartX = Math.round((viewW - totalBotW) / 2);
    const gap = 10;
    const colW = Math.floor((totalBotW - gap * 2) / 3);
    const colH = 68;
    const dust = (st.collection && st.collection.stardust) || 0;
    const softCardFill = isNight ? 'rgba(255, 250, 238, 0.08)' : 'rgba(92, 76, 58, 0.065)';

    // 1. 好友对战
    const x1 = botStartX;
    wxUi.drawCard(ctx, x1, botY, colW, colH, { isNight, img: assets.get('cardSmall'), radius: 16, shadow: false, fill: softCardFill });
    Renderer.drawChubbyStar(ctx, x1 + colW / 2 - 11, botY + 23, 9.5, { mood: 'happy', isNight, t: now, phase: 0.1, color: { r: 228, g: 138, b: 112 } });
    Renderer.drawChubbyStar(ctx, x1 + colW / 2 + 11, botY + 23, 9.5, { mood: 'happy', isNight, t: now, phase: 1.4, color: { r: 146, g: 188, b: 222 } });
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = inkMain;
    ctx.font = `500 15px ${HAND_FONT}`;
    ctx.fillText('好友对战', x1 + colW / 2, botY + 53);
    ctx.restore();
    hits.addRect('home_room', x1, botY, colW, colH, () => {
      audio.select();
      openRoomModal();
    });

    // 2. 我的星空
    const x2 = botStartX + colW + gap;
    wxUi.drawCard(ctx, x2, botY, colW, colH, { isNight, img: assets.get('cardSmall'), radius: 16, shadow: false, fill: softCardFill });
    Renderer.drawChubbyStar(ctx, x2 + colW / 2, botY + 23, 10.5, { mood: 'happy', isNight, t: now, phase: 2.2, color: { r: 158, g: 192, b: 148 } });
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = inkMain;
    ctx.font = `500 15px ${HAND_FONT}`;
    ctx.fillText(dust > 0 ? `星空 ${dust}` : '我的星空', x2 + colW / 2, botY + 53);
    ctx.restore();
    hits.addRect('home_col', x2, botY, colW, colH, () => {
      audio.select();
      openCollectionModal();
    });

    // 3. 星光榜 (borderless rounded podium bars)
    const x3 = botStartX + (colW + gap) * 2;
    wxUi.drawCard(ctx, x3, botY, colW, colH, { isNight, img: assets.get('cardSmall'), radius: 16, shadow: false, fill: softCardFill });
    ctx.save();
    const px = x3 + colW / 2;
    const py = botY + 32;
    wxUi.roundRectPath(ctx, px - 15, py - 10, 8, 10, 3);
    ctx.fillStyle = isNight ? 'rgba(158,192,148,0.72)' : 'rgba(154,188,144,0.82)';
    ctx.fill();
    wxUi.roundRectPath(ctx, px - 4, py - 16, 8, 16, 3);
    ctx.fillStyle = isNight ? 'rgba(232,190,104,0.85)' : 'rgba(226,178,86,0.90)';
    ctx.fill();
    wxUi.roundRectPath(ctx, px + 7, py - 7, 8, 7, 3);
    ctx.fillStyle = isNight ? 'rgba(192,172,214,0.72)' : 'rgba(186,166,208,0.82)';
    ctx.fill();
    ctx.textAlign = 'center';
    ctx.fillStyle = inkMain;
    ctx.font = `500 15px ${HAND_FONT}`;
    ctx.fillText('星光榜', px, botY + 53);
    ctx.restore();
    hits.addRect('home_lb', x3, botY, colW, colH, () => {
      audio.select();
      openLeaderboardModal('daily');
    });

    // Subtle bottom link for tutorial (preserves tab_tutorial hit region without cluttering Concept Art 05)
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = inkMuted;
    ctx.font = '11px sans-serif';
    ctx.fillText(st.homeMode === 'tutorial' ? '当前：新手 3 步教学（点击上方开始）' : '新手 3 步教学', viewW / 2, botY + colH + 18);
    ctx.restore();
    hits.addRect('tab_tutorial', viewW / 2 - 70, botY + colH + 6, 140, 22, () => {
      audio.select();
      st.homeMode = st.homeMode === 'tutorial' ? 'streak' : 'tutorial';
    });
  }

  function renderGame(now) {
    const isNight = savedProgress.theme === 'night';
    const pal = isNight ? Renderer.PALETTE.dark : Renderer.PALETTE.light;
    const cP1 = Renderer.getSeatColor(1, isNight).rgb;
    const es = st.engineState;
    if (!es) return;

    // Header (Concept Art 01 & 02: golden streak badge left, large calligraphic score center, hand-drawn pause + moon right)
    const HAND_FONT = '"Kaiti SC", "STKaiti", "KaiTi", "PingFang SC", cursive, sans-serif';
    const layout = computeGameLayout();
    const yTop = layout.yTop;
    const badgeLabel = st.mode === 'streak'
      ? `连胜 ${st.stageNum}`
      : st.mode === 'tutorial'
        ? `教学 ${st.tutorialStep}/3`
        : st.mode === 'daily'
          ? `每日 ${(st.dailyInfo && st.dailyInfo.dateKey ? st.dailyInfo.dateKey.slice(5).replace('-', '/') : todayBjtKey.slice(5).replace('-', '/'))}`
          : `${es.config.stepLabel || '星图'}`;

    // Back chevron "<" + muted gold pill "连胜 X" (strictly matching game-board-ref.jpg)
    ctx.save();
    ctx.strokeStyle = isNight ? '#F4E8C1' : '#5B4C3E';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(28, yTop + 9);
    ctx.lineTo(20, yTop + 17);
    ctx.lineTo(28, yTop + 25);
    ctx.stroke();
    ctx.restore();

    wxUi.drawPill(ctx, 38, yTop + 2, 74, 30, badgeLabel, {
      isNight,
      fill: isNight ? '#B8924C' : '#C7A35A',
      stroke: 'transparent',
      textColor: '#FAF8F5',
      radius: 15,
      font: '500 13.5px "PingFang SC", sans-serif'
    });
    hits.addRect('game_back', 8, yTop - 7, 112, 48, () => {
      audio.select();
      clearAllTimers();
      if (st.mode === 'streak' && st.runId && es.phase !== 'ended') {
        transport.saveStreakSnapshot({
          userId: st.userId,
          runId: st.runId,
          snapshot: { seed: es.seed, stageNum: st.stageNum, actionLog: st.actionLog }
        }).catch(() => {});
      }
      if (st.mode === 'room') {
        stopRoomSyncTimer();
        roomSocket.leaveRoom();
        st.roomData = null;
        st.roomCode = null;
        st.invitedSeats = {};
        st.knownRoomSeats = {};
        st.roomJoinAnims = {};
        st.roomExpired = null;
      }
      st.screen = 'home';
      st.modal = null;
      refreshProfile();
    });

    // Centered clean numeric score "1,250" (strictly matching screen-ref-2.jpg)
    const displayScore = st.mode === 'streak'
      ? st.totalScore + (es.commercialScore || 0)
      : (es.commercialScore || ((es.scores && es.scores[1]) || 0) * 100);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A4036';
    ctx.font = '500 24px "PingFang SC", sans-serif';
    ctx.fillText(displayScore.toLocaleString(), viewW / 2, yTop + 17);
    ctx.restore();

    // Top-right hand-drawn sound & theme icons aligned with header row (below capsule)
    const utilY = yTop;
    const themeX = viewW - 22 - 12;
    const soundX = themeX - 36;
    const pauseImg = !isNight ? assets.get('homeIconPause') : null;
    const moonImg = !isNight ? assets.get('homeIconMoon') : null;
    if (pauseImg) ctx.drawImage(pauseImg, soundX - 10, utilY + 4, 20, 24);
    else wxUi.drawPauseIcon(ctx, soundX, utilY + 17, 20, isNight);
    if (!audio.enabled) {
      ctx.save();
      ctx.strokeStyle = '#C86A54';
      ctx.lineWidth = 1.8;
      ctx.beginPath();
      ctx.moveTo(soundX - 8, utilY + 8);
      ctx.lineTo(soundX + 8, utilY + 24);
      ctx.stroke();
      ctx.restore();
    }
    const utilMidX = (soundX + themeX) / 2;
    hits.addRect('game_sound', utilMidX - 48, utilY - 7, 48, 48, () => { audio.enabled = !audio.enabled; });

    if (moonImg) ctx.drawImage(moonImg, themeX - 11, utilY + 4, 22, 24);
    else wxUi.drawThemeIcon(ctx, themeX, utilY + 17, 22, isNight);
    hits.addRect('game_theme', utilMidX, utilY - 7, 48, 48, () => {
      savedProgress.theme = isNight ? 'dawn' : 'night';
      saveProgress();
      audio.select();
    });

    // Floating borderless score strip directly on the watercolor paper / starry sky
    const stripY = layout.stripY;
    const stripMidY = stripY + 18;
    const remain = Math.max(0, (es.totalTargetTris || 1) - (es.triangles || []).length);

    ctx.save();
    ctx.textBaseline = 'middle';
    const roomSeatList = st.mode === 'room'
      ? ((st.roomData && Array.isArray(st.roomData.seats) && st.roomData.seats) || (Array.isArray(es.seats) && es.seats) || [])
      : [];
    const getSeatLabel = (seatNum, fallback) => {
      if (st.mode !== 'room') return fallback;
      const found = roomSeatList.find((s) => s && s.seat === seatNum && s.name);
      return found ? String(found.name).trim() : fallback;
    };
    const fitLabel = (raw, maxPx) => {
      const str = String(raw || '').trim();
      if (!str) return '';
      if (typeof ctx.measureText !== 'function') return str.slice(0, 6);
      if (ctx.measureText(str).width <= maxPx) return str;
      let out = str;
      while (out.length > 1 && ctx.measureText(out + '…').width > maxPx) {
        out = out.slice(0, -1);
      }
      return out + '…';
    };

    const nameMaxW = Math.max(48, Math.floor((viewW - 36) * 0.25));
    const scoreGap = 10;
    const p1ScoreStr = String((es.scores && es.scores[1]) || 0);
    const p2ScoreStr = String((es.scores && es.scores[2]) || 0);

    // Seat 1 (left): [dot] [nickname]   [score]
    ctx.fillStyle = Renderer.getSeatColor(1, isNight).hex;
    ctx.beginPath();
    ctx.arc(28, stripMidY, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'left';
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    ctx.font = es.turn === 1 ? '600 13px "PingFang SC", sans-serif' : '12.5px "PingFang SC", sans-serif';
    const p1Label = fitLabel(getSeatLabel(1, '你'), nameMaxW);
    const p1NameW = typeof ctx.measureText === 'function' ? ctx.measureText(p1Label).width : p1Label.length * 12;
    ctx.fillText(p1Label, 40, stripMidY);

    ctx.font = '700 14.5px "PingFang SC", sans-serif';
    ctx.fillStyle = es.turn === 1 ? Renderer.getSeatColor(1, isNight).hex : (isNight ? '#F4E8C1' : '#4A443F');
    ctx.fillText(p1ScoreStr, 40 + p1NameW + scoreGap, stripMidY);

    // Center remaining triangles
    ctx.textAlign = 'center';
    ctx.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
    ctx.font = '12px "PingFang SC", sans-serif';
    ctx.fillText(remain > 0 ? `剩余 ${remain} 格` : '已全部围完', viewW / 2, stripMidY);

    // Seat 2 (right): [score]   [nickname] [dot]
    ctx.fillStyle = Renderer.getSeatColor(2, isNight).hex;
    ctx.beginPath();
    ctx.arc(viewW - 28, stripMidY, 5, 0, Math.PI * 2);
    ctx.fill();

    ctx.textAlign = 'right';
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    ctx.font = es.turn === 2 ? '600 13px "PingFang SC", sans-serif' : '12.5px "PingFang SC", sans-serif';
    const p2Label = fitLabel(getSeatLabel(2, st.mode === 'room' ? '好友' : 'AI'), nameMaxW);
    const p2NameW = typeof ctx.measureText === 'function' ? ctx.measureText(p2Label).width : p2Label.length * 12;
    ctx.fillText(p2Label, viewW - 40, stripMidY);

    ctx.font = '700 14.5px "PingFang SC", sans-serif';
    ctx.fillStyle = es.turn === 2 ? Renderer.getSeatColor(2, isNight).hex : (isNight ? '#F4E8C1' : '#4A443F');
    ctx.fillText(p2ScoreStr, viewW - 40 - p2NameW - scoreGap, stripMidY);
    ctx.restore();

    // Borderless airy watercolor board area (strictly matching screen-ref-2.jpg)
    boardRect = layout.boardRect;

    // Apply collection theme wallpaper & watercolor wash inside board
    const selThemeId = st.collection && st.collection.selectedTheme;
    if (selThemeId && selThemeId !== 'default') {
      const tTheme = CollectionCatalog.getThemeById(selThemeId);
      if (tTheme) {
        drawThemeBackdrop(ctx, boardRect, tTheme, isNight, {
          radius: 18,
          imgAlpha: isNight ? 0.24 : 0.30,
          washAlpha: isNight ? 0.22 : 0.26,
          border: false
        });
      }
    }

    const vp = Engine.computeViewportTransform(boardRect.w, boardRect.h);
    ctx.save();
    ctx.translate(boardRect.x + vp.offsetX, boardRect.y + vp.offsetY);
    ctx.scale(vp.scale, vp.scale);

    // 1. Mist dark stars
    for (const d of es.darkStars || []) {
      const g = ctx.createRadialGradient(d.x, d.y, 2, d.x, d.y, d.r);
      g.addColorStop(0, isNight ? 'rgba(130, 138, 168, 0.22)' : 'rgba(156, 148, 138, 0.18)');
      g.addColorStop(1, 'rgba(130, 138, 168, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. Triangles (with watercolor-wash.png granulation texture)
    const washImg = assets.get('watercolorWash');
    for (const t of es.triangles || []) {
      const A = es.stars[t.a], B = es.stars[t.b], C = es.stars[t.c];
      if (!A || !B || !C) continue;
      const anim = st.triAnim[`${t.a}-${t.b}-${t.c}`] || { owner: t.owner, createdAt: 0 };
      const seed = (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53;
      if (anim.flippedAt && now - anim.flippedAt < 500) {
        const dt = Math.max(0, now - anim.flippedAt);
        const flipP = dt < 200 ? 0.4 : Math.max(0.12, Math.min(1, (dt - 200) / 300));
        const col = Renderer.getSeatColor(t.owner, isNight).rgb;
        Renderer.drawWatercolorTriangle(ctx, A, B, C, col, flipP, isNight, seed, washImg);
      } else {
        const p = anim.createdAt === 0 ? 1 : Math.max(0.12, Math.min(1, (now - anim.createdAt) / 300));
        Renderer.drawWatercolorTriangle(ctx, A, B, C, Renderer.getSeatColor(t.owner, isNight).rgb, p, isNight, seed, washImg);
      }
      if (t.points === 2) {
        ctx.fillStyle = Renderer.getSeatColor(t.owner, isNight).hex;
        ctx.font = '10.5px sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText('II', t.cx, t.cy);
      }
    }

    // 3. Tutorial guide & golden IAA hint edge
    const activeSeat = st.mode === 'room' ? (st.mySeat || 1) : 1;
    const humanCanAct = es.turn === activeSeat && es.phase === 'draw';
    if (humanCanAct && st.guidePair && st.selectedStar === null) {
      const [ga, gb] = st.guidePair;
      const A = es.stars[ga], B = es.stars[gb];
      if (A && B) {
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = `rgba(${cP1}, ${0.4 + 0.25 * Math.sin(now * 0.004)})`;
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    if (humanCanAct && st.hintEdge && now < st.hintEdge.until) {
      const ha = es.stars[st.hintEdge.a], hb = es.stars[st.hintEdge.b];
      if (ha && hb) {
        ctx.save();
        ctx.setLineDash([6, 4]);
        ctx.strokeStyle = `rgba(218, 175, 82, ${0.65 + 0.28 * Math.sin(now * 0.008)})`;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(ha.x, ha.y); ctx.lineTo(hb.x, hb.y);
        ctx.stroke();
        ctx.restore();
      }
    }

    // 4. Drawn edges
    for (const e of es.edges || []) {
      const A = es.stars[e.a], B = es.stars[e.b];
      if (!A || !B) continue;
      const col = Renderer.getSeatColor(e.owner || 1, isNight).rgb;
      const born = st.edgeBorn[`${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`] || 0;
      const p = born === 0 ? 1 : Math.min(1, (now - born) / 180);
      Renderer.drawPencilLine(ctx, A, B, `rgba(${col}, 0.88)`, p, (e.a + 1) * 31 + (e.b + 1) * 17, 2.2);
    }

    // 5. Selection & dotted coral valid neighbor rings (no dashed preview lines)
    if (humanCanAct && st.selectedStar !== null && es.stars[st.selectedStar]) {
      const src = es.stars[st.selectedStar];
      for (let j = 0; j < es.stars.length; j++) {
        if (j !== st.selectedStar && Engine.isValidEdge(es, st.selectedStar, j)) {
          const dst = es.stars[j];
          ctx.save();
          ctx.setLineDash([2.5, 3]);
          ctx.strokeStyle = `rgba(${cP1}, 0.78)`;
          ctx.lineWidth = 1.6;
          ctx.beginPath();
          ctx.arc(dst.x, dst.y, 20, 0, Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        }
      }
      if (st.pointer.dragging) {
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = `rgba(${cP1}, 0.5)`;
        ctx.beginPath();
        ctx.moveTo(src.x, src.y); ctx.lineTo(st.pointer.x, st.pointer.y);
        ctx.stroke();
        ctx.restore();
      }
      const cx = Math.min(346, Math.max(14, src.x + 22));
      const cy = Math.min(466, Math.max(14, src.y - 22));
      ctx.fillStyle = isNight ? '#232D3B' : '#FDFDFB';
      ctx.strokeStyle = isNight ? '#EAC574' : '#8C827A';
      ctx.beginPath();
      ctx.arc(cx, cy, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 4, cy - 4); ctx.lineTo(cx + 4, cy + 4);
      ctx.moveTo(cx + 4, cy - 4); ctx.lineTo(cx - 4, cy + 4);
      ctx.stroke();
    }

    // 6. Stars (softly fade isolated unconnected stars during 450ms post-match pause)
    const starScale = (es.stars || []).length >= 18 ? 0.88 : 1.0;
    let connectedSet = null;
    let isolatedAlpha = 1;
    if (es.phase === 'ended' && st.endPauseAt > 0) {
      connectedSet = new Set();
      for (const e of es.edges || []) {
        connectedSet.add(e.a);
        connectedSet.add(e.b);
      }
      const fadeP = Math.max(0, Math.min(1, (now - st.endPauseAt) / 450));
      isolatedAlpha = 1 - 0.84 * fadeP;
    }
    for (const s of es.stars || []) {
      const sel = st.selectedStar === s.id;
      const m = getStarMood(s.id, now);
      let mood = sel ? 'awake' : (m ? m.mood : 'idle');
      if (humanCanAct && st.selectedStar !== null && !sel && !Engine.isValidEdge(es, st.selectedStar, s.id)) {
        mood = 'dim';
      }
      const isIsolatedFade = Boolean(connectedSet && !connectedSet.has(s.id));
      if (isIsolatedFade) {
        ctx.save();
        ctx.globalAlpha = isolatedAlpha;
      }
      if (s.golden || s.pulsar || s.void || s.twin || s.burst) {
        ctx.fillStyle = s.golden ? pal.goldAccent : s.pulsar ? '#658FAE' : s.void ? '#7B6791' : s.twin ? '#9B8EA9' : '#D97D64';
        ctx.beginPath();
        ctx.arc(s.x, s.y, (sel ? 6.5 : 5.2) * starScale, 0, Math.PI * 2);
        ctx.fill();
      } else {
        const starColors = [
          { r: 224, g: 132, b: 100 },
          { r: 148, g: 186, b: 142 },
          { r: 184, g: 164, b: 206 },
          { r: 142, g: 184, b: 218 }
        ];
        Renderer.drawChubbyStar(ctx, s.x, s.y, 17.5 * starScale, {
          mood,
          isNight,
          t: now,
          phase: s.phase || 0,
          color: sel ? { r: 248, g: 222, b: 132 } : starColors[s.id % 4]
        });
      }
      if (isIsolatedFade) {
        ctx.restore();
      }
    }

    // 7. Bubbles & Popups
    st.bubbles = st.bubbles.filter((b) => now - b.born < b.life);
    for (const b of st.bubbles) {
      ctx.fillStyle = isNight ? '#232D3B' : '#FDFDFB';
      ctx.strokeStyle = '#8C827A';
      wxUi.roundRectPath(ctx, Math.max(8, Math.min(240, b.x - 52)), Math.max(8, b.y - 14), 104, 24, 12);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(b.text, Math.max(60, Math.min(292, b.x)), Math.max(20, b.y - 2));
    }

    st.popups = st.popups.filter((p) => now - p.born < 900);
    for (const p of st.popups) {
      const t = (now - p.born) / 900;
      ctx.save();
      ctx.globalAlpha = 1 - t;
      ctx.fillStyle = p.color;
      ctx.font = 'bold 14px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(p.text, p.x, p.y - 10 - t * 22);
      ctx.restore();
    }
    ctx.restore();

    // Board Overlays: Stage preview bar, rival capsule, IAA tools
    if (st.mode === 'streak' && st.actionLog.length === 0 && es.phase === 'roll' && es.config) {
      const prevText = `星象：${es.config.subtitle || '标准经典星图'}`;
      const canRerollStage = st.stageNum >= 3 && st.rerolledInStage < 1;
      wxUi.drawPill(ctx, boardRect.x + 10, boardRect.y + 8, canRerollStage ? boardRect.w - 108 : boardRect.w - 20, 28, prevText, {
        isNight,
        font: '11.5px sans-serif'
      });
      if (canRerollStage) {
        if (!st.shownAds.reroll) {
          st.shownAds.reroll = true;
          trackEvent('ad_icon_show', { placement: 'reroll', stageNum: st.stageNum });
        }
        wxUi.drawPill(ctx, boardRect.x + boardRect.w - 92, boardRect.y + 8, 82, 28, '换个星象', {
          isNight,
          active: true,
          activeFill: '#D97D64',
          disabled: Boolean(adManager && adManager.busy),
          font: '11.5px sans-serif'
        });
        hits.addRect('game_reroll_stage', boardRect.x + boardRect.w - 92, boardRect.y + 8, 82, 28, handleRerollStageTap);
      }
    }

    if (st.mode === 'streak' && st.nextRival) {
      const liveTotal = (st.totalScore || 0) + (es.commercialScore || 0);
      const gap = st.nextRival.score - liveTotal;
      if (gap > 0 && gap <= 300) {
        wxUi.drawPill(ctx, viewW / 2 - 115, boardRect.y + 8, 230, 22, `距离超越「${st.nextRival.nickname}」还差 ${gap} 分`, {
          isNight,
          fill: isNight ? 'rgba(30,38,48,0.90)' : 'rgba(255,249,240,0.92)',
          stroke: isNight ? 'rgba(230,142,119,0.45)' : 'rgba(217,125,100,0.45)',
          textColor: isNight ? '#E68E77' : '#B55B43',
          font: '11px sans-serif'
        });
      }
    }

    // Coach line & central die orb (all 4 assist/item buttons removed; strictly above bottom safe area)
    const mySeat = st.mode === 'room' ? (st.mySeat || 1) : 1;
    const turnSeatName = st.mode === 'room'
      ? (getSeatLabel(es.turn, '好友').slice(0, 6) || '好友')
      : 'AI';
    const coachY = layout.coachY;
    const coachMsg = es.phase === 'ended'
      ? '所有可围区域均已点亮'
      : es.turn !== mySeat
        ? `${turnSeatName} 正在思考布局…`
        : es.phase === 'roll'
          ? '轮到你了，轻触下方摇出步数'
          : st.mode === 'tutorial' && es.config && es.config.subtitle
            ? es.config.subtitle
            : st.selectedStar !== null
              ? '轻触另一颗带圆环的星点完成连线'
              : `连接两颗星点，围出三角形（剩 ${es.stepsLeft} 步）`;
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = isNight ? '#9AA5B4' : '#7A7269';
    ctx.font = '12px sans-serif';
    ctx.fillText(coachMsg, viewW / 2, coachY);
    ctx.restore();

    const orbCanTap = es.turn === mySeat && es.phase === 'roll';
    const orbCy = layout.orbCy;
    const orbLabelY = layout.orbLabelY;
    // Borderless soft-glow circular die orb with gentle breathing halo when ready to roll
    if (orbCanTap) {
      const orbPulse = 0.5 + 0.5 * Math.sin(now * 0.0045);
      ctx.save();
      const halo = ctx.createRadialGradient(viewW / 2, orbCy, 22, viewW / 2, orbCy, 42 + orbPulse * 5);
      halo.addColorStop(0, isNight ? `rgba(234, 197, 116, ${(0.22 + orbPulse * 0.14).toFixed(3)})` : `rgba(217, 165, 84, ${(0.22 + orbPulse * 0.14).toFixed(3)})`);
      halo.addColorStop(1, 'rgba(217, 165, 84, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(viewW / 2, orbCy, 42 + orbPulse * 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    wxUi.drawPill(ctx, viewW / 2 - 30, orbCy - 30, 60, 60, '', {
      isNight,
      radius: 30,
      shadow: true,
      fill: orbCanTap
        ? (isNight ? '#344257' : '#FBF5E8')
        : (isNight ? 'rgba(255, 250, 238, 0.10)' : 'rgba(92, 76, 58, 0.08)')
    });
    const dieVal = es.phase === 'ended' ? 'done' : (es.phase === 'draw' ? es.stepsLeft : 'idle');
    wxUi.drawDiePips(ctx, viewW / 2, orbCy, 26, dieVal, isNight ? '#F4E8C1' : '#8A704C');
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = isNight ? '#9AA5B4' : '#5B4C3E';
    ctx.font = '12px "PingFang SC", sans-serif';
    const orbLabel = es.phase === 'ended'
      ? '本局完成'
      : es.turn !== mySeat
        ? (es.phase === 'draw' ? `${turnSeatName} 剩余 ${es.stepsLeft} 步` : `${turnSeatName} 正在掷骰…`)
        : (es.phase === 'draw' ? `剩余 ${es.stepsLeft} 步` : '摇出步数');
    ctx.fillText(orbLabel, viewW / 2, orbLabelY);
    ctx.restore();
    const onOrbTap = () => {
      if (orbCanTap) applyPlayerAction({ type: 'roll', seat: mySeat });
    };
    hits.addRect('game_orb_label', viewW / 2 - 44, orbLabelY - 12, 88, 24, onOrbTap);
    hits.addCircle('game_orb', viewW / 2, orbCy, 38, onOrbTap);

    if (st.dieAnim) {
      wxUi.drawRollingDieOverlay(ctx, boardRect.x + boardRect.w / 2, boardRect.y + boardRect.h * 0.48, st.dieAnim, now, isNight);
      if (now - st.dieAnim.startedAt > 1100) st.dieAnim = null;
    }
  }

  function renderModal(now) {
    if (!st.modal) return;
    const isNight = savedProgress.theme === 'night';
    const isFullPage = st.modal === 'leaderboard' || st.modal === 'collection' || st.modal === 'room';
    ctx.save();
    if (isFullPage) {
      if (isNight) {
        Renderer.renderPaperBackdrop(ctx, viewW, viewH, dpr, true);
      } else {
        const bgImg = assets.get('bgPaperDay');
        if (bgImg) {
          ctx.drawImage(bgImg, 0, 0, viewW, viewH);
          const radGrad = ctx.createRadialGradient(viewW / 2, viewH * 0.45, viewW * 0.1, viewW / 2, viewH * 0.5, Math.max(viewW, viewH) * 0.72);
          radGrad.addColorStop(0, 'rgba(252, 251, 248, 0.72)');
          radGrad.addColorStop(1, 'rgba(246, 238, 224, 0.25)');
          ctx.fillStyle = radGrad;
          ctx.fillRect(0, 0, viewW, viewH);
        } else {
          ctx.fillStyle = '#FAF8F5';
          ctx.fillRect(0, 0, viewW, viewH);
        }
      }
    } else {
      ctx.fillStyle = 'rgba(20, 24, 32, 0.54)';
      ctx.fillRect(0, 0, viewW, viewH);
    }
    ctx.restore();

    // Capture background touches while modal is open
    hits.addRect('modal_backdrop', 0, 0, viewW, viewH, () => {}, 10);

    const cardW = Math.min(340, viewW - 32);
    const cx = (viewW - cardW) / 2;

    if (st.modal === 'rescue') {
      const cardH = 260;
      const cy = (viewH - cardH) / 2;
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, { isNight, radius: 22 });
      wxUi.drawWashiTape(ctx, cx + 44, cy + 4, 54, 14, -0.18);
      wxUi.drawWashiTape(ctx, cx + cardW - 44, cy + 4, 54, 14, 0.18);

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#D97D64';
      ctx.font = '12px sans-serif';
      ctx.fillText('星光挽留', viewW / 2, cy + 42);
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
      ctx.font = '18px serif';
      ctx.fillText('今夜的连胜还在微亮中', viewW / 2, cy + 78);
      ctx.fillStyle = isNight ? '#9AA5B4' : '#7A7269';
      ctx.font = '13px sans-serif';
      const ri = st.rescueInfo || { totalScore: st.totalScore, stageNum: st.stageNum };
      ctx.fillText(`当前累计 ${ri.totalScore} 分 · 第 ${ri.stageNum} 局`, viewW / 2, cy + 108);
      ctx.restore();

      wxUi.drawPill(ctx, cx + 22, cy + 136, cardW - 44, 46, '保留连胜与总分，重开本局', {
        isNight,
        active: true,
        activeFill: '#D97D64',
        font: '13.5px sans-serif'
      });
      hits.addRect('rescue_keep', cx + 22, cy + 136, cardW - 44, 46, async () => {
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
        let data = {};
        if (st.runId) {
          const res = await transport.finishStreakLoss({ userId: st.userId, runId: st.runId });
          data = (res && res.data) || {};
        }
        const es = st.engineState;
        const verified = data.verifiedScore != null ? data.verifiedScore : ((es && es.commercialScore) || 0);
        st.totalScore = data.totalScore != null ? data.totalScore : (st.totalScore + verified);
        if (data.collection) st.collection = data.collection;
        st.activeRun = null;
        st.pendingNextStage = null;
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
      const openedDt = st.resultOpenedAt ? Math.max(0, now - st.resultOpenedAt) : 500;
      const slideT = Math.min(1, openedDt / 320);
      const slideEase = 1 - Math.pow(1 - slideT, 3);
      const slideOffsetY = (1 - slideEase) * 24;

      // 美术馆藏书票式极简明信片：纯净单层暖纸/夜纸，留白占比 ≥ 45%，无多余花边与游戏感标签
      const cardH = Math.min(392, Math.max(336, viewH - 168));
      const actionAreaH = 98;
      const totalBlockH = cardH + 18 + actionAreaH;
      const cy = Math.max(24, (viewH - totalBlockH) / 2) + slideOffsetY;
      const SERIF_FONT = '"Songti SC", "STSong", "Noto Serif SC", "PingFang SC", Georgia, serif';
      const HAND_FONT = '"Kaiti SC", "STKaiti", "KaiTi", "PingFang SC", cursive, sans-serif';

      const drawTrackedText = (text, centerX, y, tracking) => {
        const chars = Array.from(String(text || ''));
        if (!chars.length) return;
        const widths = chars.map((ch) => ctx.measureText(ch).width);
        const totalW = widths.reduce((a, b) => a + b, 0) + tracking * Math.max(0, chars.length - 1);
        let curX = centerX - totalW / 2;
        ctx.save();
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < chars.length; i++) {
          ctx.fillText(chars[i], curX, y);
          curX += widths[i] + tracking;
        }
        ctx.restore();
      };

      ctx.save();
      ctx.globalAlpha = Math.max(0.12, slideEase);

      // 纯净单层藏书票纸卡（无胶带、无叠纸、无多余花边）
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, {
        isNight,
        radius: 10,
        stacked: false,
        shadow: true,
        fill: isNight ? '#1C2430' : '#FAF6EE',
        stroke: isNight ? 'rgba(244, 232, 193, 0.10)' : 'rgba(130, 112, 92, 0.14)'
      });

      // 当局新达成里程碑时，在右上角盖下一枚彩色纪念邮戳
      if (info.achievementStamp) {
        const stampDt = Math.max(0, openedDt - 150);
        const stP = Math.min(1, stampDt / 220);
        const stScale = stP < 1 ? (1.42 - 0.42 * (1 - Math.pow(1 - stP, 3))) : 1;
        const stCol = info.achievementStamp.color || '#C96F56';
        const sx = cx + cardW - 48;
        const sy = cy + 34;
        ctx.save();
        ctx.translate(sx, sy);
        ctx.rotate(0.13);
        ctx.scale(stScale, stScale);
        ctx.globalAlpha = Math.min(0.92, stP * 1.4);
        wxUi.roundRectPath(ctx, -36, -14, 72, 28, 4);
        ctx.fillStyle = isNight ? 'rgba(28, 36, 48, 0.88)' : 'rgba(250, 246, 238, 0.92)';
        ctx.fill();
        ctx.strokeStyle = stCol;
        ctx.lineWidth = 1.6;
        ctx.stroke();
        wxUi.roundRectPath(ctx, -32, -10, 64, 20, 2.5);
        ctx.lineWidth = 0.8;
        ctx.setLineDash([2.2, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = stCol;
        ctx.font = '600 10.5px "PingFang SC", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(`✦ ${info.achievementStamp.label}`, 0, 0.5);
        ctx.restore();
      }

      // 正中央：无框等比微缩真实水彩星图（完整渲染 es.stars / es.edges / es.triangles）
      const artPadX = 36;
      const artW = cardW - artPadX * 2;
      const artH = Math.round(cardH * 0.39);
      const artX = cx + artPadX;
      const artY = cy + 30;
      const art = info.artSnapshot || (st.engineState ? {
        stars: st.engineState.stars || [],
        edges: st.engineState.edges || [],
        triangles: st.engineState.triangles || []
      } : { stars: [], edges: [], triangles: [] });

      if (art.stars && art.stars.length > 0) {
        const vpMini = Engine.computeViewportTransform(artW, artH);
        const washImg = assets.get('watercolorWash');
        const connected = new Set();
        for (const e of art.edges || []) {
          connected.add(e.a);
          connected.add(e.b);
        }
        ctx.save();
        ctx.beginPath();
        ctx.rect(artX - 4, artY - 4, artW + 8, artH + 8);
        ctx.clip();
        ctx.translate(artX + vpMini.offsetX, artY + vpMini.offsetY);
        ctx.scale(vpMini.scale, vpMini.scale);

        for (const t of art.triangles || []) {
          const A = art.stars[t.a], B = art.stars[t.b], C = art.stars[t.c];
          if (!A || !B || !C) continue;
          const seed = (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53;
          Renderer.drawWatercolorTriangle(ctx, A, B, C, Renderer.getSeatColor(t.owner || 1, isNight).rgb, 1, isNight, seed, washImg);
        }
        for (const e of art.edges || []) {
          const A = art.stars[e.a], B = art.stars[e.b];
          if (!A || !B) continue;
          const col = Renderer.getSeatColor(e.owner || 1, isNight).rgb;
          Renderer.drawPencilLine(ctx, A, B, `rgba(${col}, 0.88)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 2.6);
        }
        for (const s of art.stars) {
          const isConn = connected.size === 0 || connected.has(s.id);
          ctx.save();
          if (!isConn) ctx.globalAlpha = 0.16;
          ctx.fillStyle = s.golden ? '#D9A84E' : (isNight ? '#F4E8C1' : '#5A4B3C');
          ctx.beginPath();
          ctx.arc(s.x, s.y, isConn ? 4.8 : 2.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      // 星图下方：极简天文编号与诗意星座名（如 NO.1209 · 折纸船座）
      const titleY = artY + artH + 22;
      ctx.fillStyle = isNight ? '#EFE3C2' : '#43382E';
      ctx.font = `500 15px ${SERIF_FONT}`;
      drawTrackedText(info.constellationTitle || 'NO.1209 · 折纸船座', viewW / 2, titleY, 1.4);

      // 单步高光短句（无药丸边框，克制纯文字）
      const hlY = titleY + 24;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isNight ? 'rgba(234, 197, 116, 0.86)' : 'rgba(138, 102, 58, 0.88)';
      ctx.font = '400 12px "PingFang SC", sans-serif';
      ctx.fillText(info.highlightText || '静静绘完今夜的星轨', viewW / 2, hlY);

      // 当前绘本对手的一行温柔留话（自动换至最多 2 行）
      const quoteTopY = hlY + 22;
      const rivalLine = `${info.rivalName || '爱打盹的小猫头鹰'}：「${info.rivalQuote || info.headline || '微光已留在掌心'}」`;
      ctx.fillStyle = isNight ? 'rgba(216, 210, 197, 0.82)' : 'rgba(91, 78, 66, 0.82)';
      ctx.font = `11.5px ${HAND_FONT}`;
      const maxCharsPerLine = Math.max(17, Math.floor((cardW - 56) / 11.8));
      const quoteLines = [];
      for (let idx = 0; idx < rivalLine.length && quoteLines.length < 2; idx += maxCharsPerLine) {
        let seg = rivalLine.slice(idx, idx + maxCharsPerLine);
        if (quoteLines.length === 1 && idx + maxCharsPerLine < rivalLine.length) {
          seg = seg.slice(0, -1) + '…';
        }
        quoteLines.push(seg);
      }
      for (let li = 0; li < quoteLines.length; li++) {
        ctx.fillText(quoteLines[li], viewW / 2, quoteTopY + li * 16);
      }

      // 轻量「我的星空」主题插画微缩进度条（无外框）+ 克制星尘粒子飞入跳字微动效
      const progY = cy + cardH - 64;
      const activeThemeId = (st.collection && st.collection.selectedTheme && st.collection.selectedTheme !== 'default')
        ? st.collection.selectedTheme
        : (st.colThemeId || CollectionCatalog.COLLECTION_THEMES[0].id);
      const activeTheme = CollectionCatalog.getThemeById(activeThemeId);
      const litList = (st.collection && st.collection.litByTheme && st.collection.litByTheme[activeTheme.id]) || [];
      const litCount = Math.min(24, Array.isArray(litList) ? litList.length : 0);
      const earnedDust = Math.max(0, Number(info.earnedStardust) || 0);
      const dustFlyP = Math.min(1, openedDt / 650);
      const barX = cx + 44;
      const barW = cardW - 88;
      const barYPos = progY + 14;
      const barH = 4;

      ctx.save();
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isNight ? 'rgba(232, 224, 206, 0.68)' : 'rgba(104, 92, 80, 0.72)';
      ctx.font = '400 10.5px "PingFang SC", sans-serif';
      ctx.fillText(`我的星空 · ${activeTheme.title}`, barX, progY + 2);
      ctx.textAlign = 'right';
      ctx.fillStyle = isNight ? 'rgba(234, 197, 116, 0.80)' : 'rgba(138, 107, 56, 0.80)';
      ctx.fillText(`${litCount}/24`, barX + barW, progY + 2);

      wxUi.roundRectPath(ctx, barX, barYPos, barW, barH, 2);
      ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.12)' : 'rgba(130, 114, 96, 0.14)';
      ctx.fill();
      const fillFrac = Math.max(0.03, litCount / 24);
      wxUi.roundRectPath(ctx, barX, barYPos, Math.max(4, barW * fillFrac), barH, 2);
      ctx.fillStyle = activeTheme.accentHex || '#D4A559';
      ctx.fill();

      if (earnedDust > 0 && openedDt < 1400) {
        const targetX = barX + barW * fillFrac;
        const targetY = barYPos + barH / 2;
        if (dustFlyP < 1) {
          for (let di = 0; di < Math.min(4, earnedDust + 1); di++) {
            const p = Math.max(0, Math.min(1, dustFlyP * 1.25 - di * 0.09));
            const easeP = 1 - Math.pow(1 - p, 3);
            const sx0 = viewW / 2 + (di - 1.5) * 20;
            const sy0 = artY + artH - 8;
            const px = sx0 + (targetX - sx0) * easeP;
            const py = sy0 + (targetY - sy0) * easeP - Math.sin(easeP * Math.PI) * 14;
            ctx.fillStyle = 'rgba(243, 201, 105, 0.85)';
            ctx.beginPath();
            ctx.arc(px, py, 2.4 * (1 - 0.35 * easeP), 0, Math.PI * 2);
            ctx.fill();
          }
        }
        const popT = Math.min(1, Math.max(0, (openedDt - 240) / 900));
        if (openedDt >= 240) {
          ctx.globalAlpha = Math.max(0, 1 - popT * 0.88);
          ctx.textAlign = 'center';
          ctx.fillStyle = isNight ? '#EAC574' : '#B87B32';
          ctx.font = '500 11px "PingFang SC", sans-serif';
          ctx.fillText(`+${earnedDust}`, Math.min(barX + barW - 16, Math.max(barX + 16, targetX)), barYPos - 8 - popT * 12);
        }
      }
      ctx.restore();

      // 卡片底部美术馆展签：11px、宽字间距、透明度 58% 暖灰棕小字
      const plaqueY = cy + cardH - 22;
      ctx.save();
      ctx.globalAlpha = Math.max(0.12, slideEase) * 0.58;
      ctx.fillStyle = isNight ? '#C8BFA8' : '#7A6E63';
      ctx.font = '400 11px "PingFang SC", sans-serif';
      drawTrackedText(info.galleryPlaque || '2026 · 12 · 09  深夜绘于暖纸', viewW / 2, plaqueY, 1.8);
      ctx.restore();

      // 卡片下方克制操作区：仅保留 1 个暖金主按钮 + 2 个极轻文字/线框次入口
      const primaryY = cy + cardH + 18;
      const primaryW = Math.min(cardW - 36, 236);
      const primaryX = (viewW - primaryW) / 2;
      wxUi.drawWatercolorPill(ctx, primaryX, primaryY, primaryW, 44, info.nextBtnText || '再来一局', {
        isNight,
        variant: 'gold',
        font: '600 15px serif'
      });
      hits.addRect('res_next', primaryX, primaryY, primaryW, 44, () => {
        audio.select();
        st.modal = null;
        if (st.mode === 'streak') {
          if (st.pendingNextStage) {
            st.stageNum = st.pendingNextStage.stageNum;
            st.pendingNextStage = null;
            startStreakMatch({ restart: false });
          } else {
            startStreakMatch({ restart: true });
          }
        } else if (st.mode === 'daily') {
          if (info.canRetryDaily) {
            startDailyMatch({});
          } else {
            st.screen = 'home';
            refreshProfile();
          }
        } else if (st.mode === 'room') {
          const isHost = st.roomData && st.roomData.hostSeat === (st.mySeat || 1);
          if (isHost) {
            roomSocket.rematch();
          } else {
            st.screen = 'home';
            st.modal = 'room';
          }
        } else if (st.mode === 'challenge' && st.challengeInfo) {
          startStageOrChallenge('challenge', st.challengeInfo.seed);
        } else {
          if (st.engineState && st.engineState.winner === 1 && st.selectedStageIdx + 1 < Engine.STAGES.length) {
            st.selectedStageIdx++;
          }
          startStageOrChallenge('stage');
        }
      }, 11);

      // 2 个无描边半透明微光次入口
      const subY = primaryY + 56;
      const subW = 112;
      const subGap = 20;
      const subLeftX = viewW / 2 - subW - subGap / 2;
      const subRightX = viewW / 2 + subGap / 2;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = '400 12.5px "PingFang SC", sans-serif';
      const subFill = isNight ? 'rgba(255, 250, 238, 0.12)' : 'rgba(255, 250, 242, 0.20)';
      const subText = isNight ? 'rgba(244, 232, 193, 0.90)' : 'rgba(255, 250, 242, 0.95)';

      wxUi.roundRectPath(ctx, subLeftX, subY, subW, 36, 18);
      ctx.fillStyle = subFill;
      ctx.fill();
      ctx.fillStyle = subText;
      ctx.fillText('递一张战书', subLeftX + subW / 2, subY + 18);
      hits.addRect('res_share', subLeftX - 4, subY - 6, subW + 8, 48, () => {
        trackEvent('share_click', { mode: st.mode });
        wxShare.shareChallenge();
      }, 11);

      wxUi.roundRectPath(ctx, subRightX, subY, subW, 36, 18);
      ctx.fillStyle = subFill;
      ctx.fill();
      ctx.fillStyle = subText;
      ctx.fillText('返回首页', subRightX + subW / 2, subY + 18);
      hits.addRect('res_home', subRightX - 4, subY - 6, subW + 8, 48, () => {
        st.modal = null;
        st.screen = 'home';
        refreshProfile();
      }, 11);
      ctx.restore();

      ctx.restore();
      return;
    }

    if (st.modal === 'leaderboard') {
      const topPad = Math.max(safeTop + 52, 68);
      const botPad = Math.max(safeBottom + 24, 34);
      const cardH = Math.min(540, viewH - topPad - botPad);
      const cy = topPad + Math.max(0, Math.round((viewH - topPad - botPad - cardH) / 2));

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
      ctx.font = '600 20px serif';
      ctx.fillText('星光排行榜', viewW / 2, cy + 26);
      ctx.restore();

      const lbTabs = [
        { k: 'daily', l: '今夜榜' },
        { k: 'weekly', l: '银河周榜' },
        { k: 'friends', l: '好友榜' }
      ];
      const tw = (cardW - 36 - 16) / 3;
      lbTabs.forEach((tb, idx) => {
        const bx = cx + 18 + idx * (tw + 8);
        wxUi.drawPill(ctx, bx, cy + 48, tw, 32, tb.l, { isNight, active: st.lbType === tb.k, font: '12.5px sans-serif' });
        hits.addRect(`lb_tab_${tb.k}`, bx, cy + 40, tw, 48, () => { audio.select(); openLeaderboardModal(tb.k); }, 11);
      });

      const listTop = cy + 94;
      const listH = cardH - 192;
      if (st.lbType === 'friends' && wxEnv && typeof wxEnv.getOpenDataContext === 'function') {
        try {
          const openCtx = wxEnv.getOpenDataContext();
          if (openCtx && openCtx.canvas && typeof ctx.drawImage === 'function') {
            const targetW = Math.round((cardW - 24) * dpr);
            const targetH = Math.round(listH * dpr);
            if (openCtx.canvas.width !== targetW || openCtx.canvas.height !== targetH) {
              openCtx.canvas.width = targetW;
              openCtx.canvas.height = targetH;
              openCtx.postMessage({ type: 'render', width: cardW - 24, height: listH, isNight });
            }
            ctx.drawImage(openCtx.canvas, cx + 12, listTop, cardW - 24, listH);
          }
        } catch (_) {}
      } else {
        const rows = (st.lbData && Array.isArray(st.lbData.top)) ? st.lbData.top : [];
        if (!rows.length) {
          ctx.save();
          ctx.textAlign = 'center';
          ctx.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
          ctx.font = '13px sans-serif';
          ctx.fillText('今日榜单虚位以待，快来点亮第一颗星吧～', viewW / 2, listTop + 60);
          ctx.restore();
        } else {
          rows.slice(0, 7).forEach((r, idx) => {
            const ry = listTop + idx * 40;
            wxUi.drawCard(ctx, cx + 14, ry, cardW - 28, 34, {
              isNight,
              radius: 12,
              shadow: false,
              fill: r.userId === st.userId
                ? (isNight ? 'rgba(217, 125, 100, 0.18)' : 'rgba(217, 125, 100, 0.12)')
                : (isNight ? 'rgba(255, 250, 238, 0.08)' : 'rgba(92, 76, 58, 0.06)')
            });
            ctx.save();
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = r.userId === st.userId ? '#D97D64' : (isNight ? '#F4E8C1' : '#4A443F');
            ctx.font = '13px "PingFang SC", sans-serif';
            ctx.fillText(`#${r.rank}  ${r.nickname || '星旅人'}`, cx + 28, ry + 17);
            ctx.textAlign = 'right';
            ctx.font = '600 13px "PingFang SC", sans-serif';
            ctx.fillText(`${r.score} 分`, cx + cardW - 28, ry + 17);
            ctx.restore();
          });
        }
      }

      const me = (st.lbData && st.lbData.me) || { rank: -1, bestScore: 0 };
      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#9AA5B4' : '#7A7269';
      ctx.font = '12px sans-serif';
      ctx.fillText(
        st.lbType === 'friends' ? '微信好友实时同榜对比' : (me.rank > 0 ? `我的排名：第 ${me.rank} 名 · 最高 ${me.bestScore} 分` : `观星昵称：${st.nickname}`),
        viewW / 2,
        cy + cardH - 76
      );
      ctx.restore();

      if (st.lbType === 'friends') {
        wxUi.drawPill(ctx, cx + 24, cy + cardH - 54, (cardW - 58) / 2, 36, '邀请好友', {
          isNight,
          active: true,
          activeFill: '#D9A75A',
          font: '12.5px sans-serif'
        });
        hits.addRect('lb_share', cx + 24, cy + cardH - 54, (cardW - 58) / 2, 36, () => {
          audio.select();
          trackEvent('share_click', { mode: 'friends_lb' });
          wxShare.shareChallenge();
        }, 11);
      } else {
        const useWxNick = !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;
        const lbNickRect = { left: cx + 24, top: cy + cardH - 54, width: (cardW - 58) / 2, height: 36 };
        wxUi.drawPill(ctx, lbNickRect.left, lbNickRect.top, lbNickRect.width, lbNickRect.height, useWxNick ? '使用微信昵称' : '修改昵称', { isNight, font: '12.5px sans-serif' });
        hits.addRect('lb_nick', lbNickRect.left, lbNickRect.top, lbNickRect.width, lbNickRect.height, handleNicknameEditTap, 11);
        if (useWxNick) desiredWxAuthRect = lbNickRect;
      }

      wxUi.drawPill(ctx, cx + 34 + (cardW - 58) / 2, cy + cardH - 54, (cardW - 58) / 2, 36, '关闭', { isNight, font: '12.5px sans-serif' });
      hits.addRect('lb_close', cx + 34 + (cardW - 58) / 2, cy + cardH - 54, (cardW - 58) / 2, 36, () => { st.modal = null; }, 11);
      return;
    }

    if (st.modal === 'collection') {
      const topPad = Math.max(safeTop + 48, 64);
      const botPad = Math.max(safeBottom + 20, 28);
      const cardH = Math.min(560, viewH - topPad - botPad);
      const cy = topPad + Math.max(0, Math.round((viewH - topPad - botPad - cardH) / 2));

      const theme = CollectionCatalog.getThemeById(st.colThemeId);
      const col = st.collection || { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
      const lit = (col.litByTheme && col.litByTheme[theme.id]) || [];
      const litSet = new Set(lit);
      const trial = (col.skinTrials && col.skinTrials[theme.id]) || {};
      const unlocked = lit.length >= 24 || Boolean(trial.unlocked) || (trial.trialUntil && trial.trialUntil > Date.now());
      const isApplied = col.selectedTheme === theme.id;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#D97D64';
      ctx.font = '11.5px sans-serif';
      ctx.fillText(`我的星空 · 星尘 ${col.stardust || 0}`, viewW / 2, cy + 26);
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
      ctx.font = '18px serif';
      ctx.fillText(theme.title, viewW / 2, cy + 52);
      ctx.restore();

      // 6 theme selector tabs (2 rows of 3)
      const colTabW = Math.floor((cardW - 36 - 12) / 3);
      CollectionCatalog.COLLECTION_THEMES.forEach((tm, idx) => {
        const r = Math.floor(idx / 3);
        const c = idx % 3;
        const bx = cx + 18 + c * (colTabW + 6);
        const by = cy + 68 + r * 30;
        const cnt = (col.litByTheme && col.litByTheme[tm.id] && col.litByTheme[tm.id].length) || 0;
        wxUi.drawPill(ctx, bx, by, colTabW, 25, `${tm.title}(${cnt})`, {
          isNight,
          active: tm.id === theme.id,
          activeFill: theme.accentHex,
          font: '10.5px sans-serif'
        });
        hits.addRect(`col_tab_${tm.id}`, bx, by, colTabW, 25, () => {
          audio.select();
          st.colThemeId = tm.id;
          st.colSplash = null;
        }, 11);
      });

      // Constellation canvas preview area + progress bar
      const progY = cy + 132;
      const progLabelW = 68;
      const progW = Math.max(80, cardW - 36 - progLabelW);
      const progRatio = Math.min(1, lit.length / 24);
      ctx.save();
      wxUi.roundRectPath(ctx, cx + 18, progY, progW, 6, 3);
      ctx.fillStyle = isNight ? 'rgba(244,232,193,0.14)' : 'rgba(130,114,96,0.16)';
      ctx.fill();
      if (progRatio > 0) {
        wxUi.roundRectPath(ctx, cx + 18, progY, Math.max(8, progW * progRatio), 6, 3);
        ctx.fillStyle = theme.accentHex || '#D9A75A';
        ctx.fill();
      }
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = isNight ? '#9AA5B4' : '#7A7269';
      ctx.font = '10.5px sans-serif';
      ctx.fillText(`进度 ${lit.length}/24`, cx + cardW - 18, progY + 3);
      ctx.restore();

      colCanvasBox = { x: cx + 18, y: cy + 146, w: cardW - 36, h: cardH - 268 };
      wxUi.drawCard(ctx, colCanvasBox.x, colCanvasBox.y, colCanvasBox.w, colCanvasBox.h, {
        isNight,
        radius: 14,
        stacked: true,
        fill: isNight ? theme.nightPaperHex : theme.boardPaperHex
      });
      drawThemeBackdrop(ctx, {
        x: colCanvasBox.x + 2,
        y: colCanvasBox.y + 2,
        w: colCanvasBox.w - 4,
        h: colCanvasBox.h - 4
      }, theme, isNight, {
        radius: 12,
        imgAlpha: isNight ? 0.62 : 0.90,
        washAlpha: isNight ? 0.45 : 0.42,
        border: false
      });

      for (const [ia, ib] of theme.lines) {
        const A = theme.stars[ia], B = theme.stars[ib];
        const bothLit = litSet.has(ia) && litSet.has(ib);
        ctx.save();
        ctx.strokeStyle = bothLit ? theme.accentHex : 'rgba(120,114,106,0.25)';
        ctx.lineWidth = bothLit ? 1.8 : 1;
        if (!bothLit) ctx.setLineDash([3, 4]);
        ctx.beginPath();
        ctx.moveTo(colCanvasBox.x + A.x * colCanvasBox.w, colCanvasBox.y + A.y * colCanvasBox.h);
        ctx.lineTo(colCanvasBox.x + B.x * colCanvasBox.w, colCanvasBox.y + B.y * colCanvasBox.h);
        ctx.stroke();
        ctx.restore();
      }

      if (st.colSplash && st.colSplash.themeId === theme.id) {
        const p = (now - st.colSplash.born) / 700;
        if (p < 1) {
          ctx.save();
          ctx.fillStyle = `rgba(${theme.washRgb}, ${(1 - p) * 0.4})`;
          ctx.beginPath();
          ctx.arc(st.colSplash.x, st.colSplash.y, 10 + p * 38, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        } else {
          st.colSplash = null;
        }
      }

      for (const starPt of theme.stars) {
        const sx = colCanvasBox.x + starPt.x * colCanvasBox.w;
        const sy = colCanvasBox.y + starPt.y * colCanvasBox.h;
        const isLit = litSet.has(starPt.idx);
        ctx.save();
        if (isLit) {
          ctx.fillStyle = theme.accentHex;
          ctx.beginPath();
          ctx.arc(sx, sy, 5, 0, Math.PI * 2);
          ctx.fill();
        } else {
          ctx.setLineDash([2, 2]);
          ctx.strokeStyle = isNight ? 'rgba(244,232,193,0.45)' : 'rgba(120,114,106,0.48)';
          ctx.beginPath();
          ctx.arc(sx, sy, 5.2, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();

        hits.addCircle(`col_star_${starPt.idx}`, sx, sy, 14, async () => {
          if (isLit) { showToast('这颗星星已经点亮啦'); return; }
          if ((col.stardust || 0) < 1) { showToast('星尘不足，围出每 3 个三角获 1 点星尘～'); return; }
          const res = await transport.collectionAction({
            userId: st.userId,
            action: 'light_star',
            themeId: theme.id,
            starIdx: starPt.idx
          });
          if (!res || !res.ok) { showToast('星尘不足，再闯一局收集星光吧'); return; }
          if (res.data && res.data.collection) st.collection = res.data.collection;
          else {
            st.collection.stardust = Math.max(0, (st.collection.stardust || 0) - 1);
            st.collection.litByTheme[theme.id] = [...lit, starPt.idx].sort((a, b) => a - b);
          }
          st.colSplash = { themeId: theme.id, x: sx, y: sy, born: Date.now() };
          audio.claim(2, true);
        }, 11);
      }

      // Collection action footer
      const footY = cy + cardH - 104;
      wxUi.drawPill(ctx, cx + 18, footY, (cardW - 44) / 2, 36, `试用 24h (${trial.count || 0}/5)`, {
        isNight,
        disabled: Boolean(lit.length >= 24 || trial.unlocked || (adManager && adManager.busy)),
        font: '11.5px sans-serif'
      });
      hits.addRect('col_skin_try', cx + 18, footY, (cardW - 44) / 2, 36, async () => {
        if (!adManager || adManager.busy) return;
        const adRes = await adManager.showRewardAd('skin_try', { themeId: theme.id });
        if (!adRes.success) return;
        const res = await transport.collectionAction({
          userId: st.userId,
          action: 'skin_try',
          themeId: theme.id,
          adToken: adRes.adToken
        });
        if (res && res.ok) {
          if (res.data && res.data.collection) st.collection = res.data.collection;
          else st.collection.selectedTheme = theme.id;
          showToast(`已启用「${theme.title}」棋盘纸纹！`);
        }
      }, 11);

      wxUi.drawPill(ctx, cx + 26 + (cardW - 44) / 2, footY, (cardW - 44) / 2, 36, isApplied ? '正在使用此纸纹' : '设为棋盘纸纹', {
        isNight,
        active: unlocked && !isApplied,
        disabled: !unlocked || isApplied,
        font: '11.5px sans-serif'
      });
      hits.addRect('col_apply', cx + 26 + (cardW - 44) / 2, footY, (cardW - 44) / 2, 36, async () => {
        if (!unlocked || isApplied) return;
        const res = await transport.collectionAction({
          userId: st.userId,
          action: 'select_theme',
          themeId: theme.id
        });
        if (res && res.ok) {
          if (res.data && res.data.collection) st.collection = res.data.collection;
          else st.collection.selectedTheme = theme.id;
          showToast(`已切换棋盘纸纹：${theme.title}`);
        }
      }, 11);

      const canQuickLight = lit.length < 24 && (col.stardust || 0) >= 1;
      const botBtnW = (cardW - 44) / 2;
      wxUi.drawPill(ctx, cx + 18, cy + cardH - 54, botBtnW, 36, lit.length >= 24 ? '已全星点亮 ✦' : '一键点亮下一颗', {
        isNight,
        active: canQuickLight,
        activeFill: theme.accentHex,
        disabled: !canQuickLight,
        font: '12px sans-serif'
      });
      hits.addRect('col_quick_light', cx + 18, cy + cardH - 54, botBtnW, 36, async () => {
        if (lit.length >= 24) { showToast(`「${theme.title}」已全星点亮！`); return; }
        if ((col.stardust || 0) < 1) { showToast('星尘不足，围出每 3 个三角获 1 点星尘～'); return; }
        const nextStar = theme.stars.find((sp) => !litSet.has(sp.idx));
        if (!nextStar) return;
        const res = await transport.collectionAction({
          userId: st.userId,
          action: 'light_star',
          themeId: theme.id,
          starIdx: nextStar.idx
        });
        if (!res || !res.ok) { showToast('星尘不足，再闯一局收集星光吧'); return; }
        if (res.data && res.data.collection) st.collection = res.data.collection;
        else {
          st.collection.stardust = Math.max(0, (st.collection.stardust || 0) - 1);
          st.collection.litByTheme[theme.id] = [...lit, nextStar.idx].sort((a, b) => a - b);
        }
        const sx = colCanvasBox.x + nextStar.x * colCanvasBox.w;
        const sy = colCanvasBox.y + nextStar.y * colCanvasBox.h;
        st.colSplash = { themeId: theme.id, x: sx, y: sy, born: Date.now() };
        audio.claim(2, true);
        const newCount = (st.collection.litByTheme && st.collection.litByTheme[theme.id] && st.collection.litByTheme[theme.id].length) || (lit.length + 1);
        if (newCount >= 24) {
          showToast(`恭喜！「${theme.title}」满星解锁永久纸纹与${theme.frameName || '专属画框'}！`, 3400);
        }
      }, 11);

      wxUi.drawPill(ctx, cx + 26 + botBtnW, cy + cardH - 54, botBtnW, 36, '关闭画集', { isNight, font: '12px sans-serif' });
      hits.addRect('col_close', cx + 26 + botBtnW, cy + cardH - 54, botBtnW, 36, () => { st.modal = null; }, 11);
    }

    if (st.modal === 'profile') {
      const cardH = Math.min(410, viewH - 96);
      const cy = (viewH - cardH) / 2;
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, { isNight, radius: 22, stacked: false });

      const col = st.collection || { stardust: 0, litByTheme: {} };
      let totalLit = 0;
      if (col.litByTheme) {
        Object.keys(col.litByTheme).forEach((k) => {
          if (Array.isArray(col.litByTheme[k])) totalLit += col.litByTheme[k].length;
        });
      }
      const bestScore = Math.max(
        (st.profile && st.profile.bestScore) || 0,
        (st.activeRun && st.activeRun.totalScore) || 0,
        savedProgress.bestScore || 0
      );
      const honorTitle = (st.honors && (st.honors.weeklyTitle || st.honors.dailyBadge)) || '初见星旅人';

      Renderer.drawChubbyStar(ctx, viewW / 2, cy + 56, 24, {
        mood: 'happy',
        isNight,
        t: now,
        phase: 0.4,
        color: { r: 234, g: 192, b: 108 }
      });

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
      // Concept Art 08: Full-screen warm watercolor paper 好友对战房间页
      if (isNight) {
        Renderer.renderPaperBackdrop(ctx, viewW, viewH, dpr, true);
      } else {
        const bgImg = assets.get('bgPaperDay');
        if (bgImg) {
          ctx.drawImage(bgImg, 0, 0, viewW, viewH);
          ctx.fillStyle = 'rgba(250, 248, 245, 0.52)';
          ctx.fillRect(0, 0, viewW, viewH);
        }
      }
      const topPad = Math.max(safeTop + 48, 64);
      const botPad = Math.max(safeBottom + 20, 28);
      const cardH = Math.min(560, viewH - topPad - botPad);
      const cy = topPad + Math.max(0, Math.round((viewH - topPad - botPad - cardH) / 2));

      // Back arrow + Title + Luggage tag "房号 XXXX"
      wxUi.drawPill(ctx, cx + 14, cy + 16, 44, 30, '←', { isNight, font: '16px sans-serif' });

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
      ctx.font = '22px serif';
      ctx.fillText('好友对战', viewW / 2, cy + 36);
      ctx.restore();

      if (st.roomExpired) {
        hits.addRect('room_close', cx + 10, cy + 7, 48, 48, () => {
          audio.select();
          exitRoomModal();
        }, 11);

        const expCardH = 264;
        const expY = cy + Math.round((cardH - expCardH) / 2);
        wxUi.drawCard(ctx, cx + 18, expY, cardW - 36, expCardH, { isNight, radius: 18 });
        wxUi.drawDashedStar(ctx, viewW / 2, expY + 62, 30, isNight, '');

        ctx.save();
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
        ctx.font = '600 16px "PingFang SC", sans-serif';
        ctx.fillText(st.roomExpired.message || '该星图房间已过期或已关闭', viewW / 2, expY + 120);
        ctx.fillStyle = isNight ? '#9AA5B4' : '#8A7E72';
        ctx.font = '12px "PingFang SC", sans-serif';
        ctx.fillText('可以新建一间星图房，再邀请好友一起观星', viewW / 2, expY + 146);
        ctx.restore();

        wxUi.drawWatercolorPill(ctx, cx + 38, expY + 174, cardW - 76, 44, '创建新房间', {
          isNight,
          variant: 'gold',
          font: '600 15px serif'
        });
        hits.addRect('room_expired_create', cx + 38, expY + 174, cardW - 76, 44, () => {
          audio.select();
          st.roomExpired = null;
          st.roomData = null;
          st.roomCode = null;
          st.invitedSeats = {};
          st.knownRoomSeats = {};
          st.roomJoinAnims = {};
          openRoomModal();
        }, 11);

        wxUi.drawWatercolorPill(ctx, cx + 38, expY + 226, cardW - 76, 34, '返回首页', {
          isNight,
          variant: 'outline',
          font: '12.5px serif'
        });
        hits.addRect('room_expired_home', cx + 38, expY + 226, cardW - 76, 34, () => {
          audio.select();
          exitRoomModal();
        }, 11);
        return;
      }

      wxUi.drawLuggageTag(ctx, cx + cardW - 86, cy + 12, 72, 38, '房号', st.roomCode || '7264', isNight);

      // 2x2 Player Cards Grid
      const gridTop = cy + 68;
      const cellGap = 12;
      const cellW = Math.floor((cardW - 36 - cellGap) / 2);
      const cellH = Math.min(138, Math.floor((cardH - 220) / 2));
      const seatColors = [
        { r: 222, g: 136, b: 108 },
        { r: 146, g: 188, b: 222 },
        { r: 154, g: 186, b: 134 },
        { r: 188, g: 156, b: 210 }
      ];
      const roomSeats = (st.roomData && Array.isArray(st.roomData.seats)) ? st.roomData.seats : null;
      const slots = [0, 1, 2, 3].map((idx) => {
        if (roomSeats && roomSeats[idx]) {
          const s = roomSeats[idx];
          const isOcc = s.type === 'human' || s.type === 'ai';
          if (!isOcc) return { occupied: false, seat: idx + 1 };
          const isHost = st.roomData.hostSeat === s.seat;
          return {
            occupied: true,
            host: isHost,
            name: String(s.name || (s.type === 'ai' ? '星旅友(AI)' : `玩家${s.seat}`)).slice(0, 8),
            tag: isHost ? '房主' : (s.type === 'ai' ? 'AI补位' : '已加入'),
            tagFill: isHost ? 'rgba(154, 186, 134, 0.72)' : 'rgba(152, 184, 212, 0.72)',
            color: seatColors[idx]
          };
        }
        if (idx === 0) {
          return { occupied: true, host: true, name: (st.nickname || '星旅人').slice(0, 8), tag: '房主', tagFill: 'rgba(154, 186, 134, 0.72)', color: seatColors[0] };
        }
        return { occupied: false, seat: idx + 1 };
      });

      const mySeatNum = st.mySeat || 1;
      const hasInvitedAny = Boolean(st.invitedSeats && Object.keys(st.invitedSeats).some((k) => st.invitedSeats[k]));
      const hasOtherPlayers = slots.some((s, i) => s.occupied && (i + 1) !== mySeatNum);
      hits.addRect('room_close', cx + 10, cy + 7, 48, 48, () => {
        audio.select();
        if ((hasInvitedAny || hasOtherPlayers) && wxEnv && typeof wxEnv.showModal === 'function') {
          wxEnv.showModal({
            title: '退出房间',
            content: '离开后当前房间将关闭，刚才发出的邀请会失效，确定退出吗？',
            confirmText: '确定退出',
            cancelText: '继续等待',
            success: (res) => {
              if (res && res.confirm) exitRoomModal();
            }
          });
          return;
        }
        exitRoomModal();
      }, 11);

      slots.forEach((slot, idx) => {
        const col = idx % 2;
        const row = Math.floor(idx / 2);
        const sx = cx + 18 + col * (cellW + cellGap);
        const sy = gridTop + row * (cellH + cellGap);
        const joinBorn = st.roomJoinAnims && st.roomJoinAnims[idx];
        let cardScale = 1;
        if (joinBorn) {
          const dt = now - joinBorn;
          if (dt >= 0 && dt < 420) {
            const p = dt / 420;
            cardScale = 1 + Math.sin(p * Math.PI) * 0.08 * (1 - p * 0.35);
          } else if (dt >= 420) {
            delete st.roomJoinAnims[idx];
          }
        }
        ctx.save();
        if (cardScale !== 1) {
          ctx.translate(sx + cellW / 2, sy + cellH / 2);
          ctx.scale(cardScale, cardScale);
          ctx.translate(-(sx + cellW / 2), -(sy + cellH / 2));
        }
        if (slot.occupied) {
          // Borderless floating star seat with soft radial halo directly on the starry/paper canvas
          const starCx = sx + cellW / 2;
          const starCy = sy + cellH * 0.40;
          const halo = ctx.createRadialGradient(starCx, starCy, 6, starCx, starCy, 44);
          halo.addColorStop(0, `rgba(${slot.color.r}, ${slot.color.g}, ${slot.color.b}, ${isNight ? 0.28 : 0.24})`);
          halo.addColorStop(1, `rgba(${slot.color.r}, ${slot.color.g}, ${slot.color.b}, 0)`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(starCx, starCy, 44, 0, Math.PI * 2);
          ctx.fill();

          Renderer.drawChubbyStar(ctx, starCx, starCy, 24, {
            mood: 'happy',
            isNight,
            t: now,
            phase: idx * 0.9,
            color: slot.color
          });
          // Soft borderless role tag pill ("房主" / "已加入" / "AI补位")
          wxUi.drawPill(ctx, starCx - 24, sy + cellH * 0.64, 48, 18, slot.tag, {
            isNight,
            radius: 9,
            fill: slot.host
              ? (isNight ? 'rgba(154, 186, 134, 0.28)' : 'rgba(130, 168, 112, 0.22)')
              : (isNight ? 'rgba(152, 184, 212, 0.26)' : 'rgba(120, 158, 194, 0.20)'),
            textColor: isNight ? '#F4E8C1' : '#4A3F35',
            font: '500 10px "PingFang SC", sans-serif'
          });

          const mySeatIdx = (st.mySeat || 1) - 1;
          const isMySlot = idx === mySeatIdx;
          const needWxNick = isMySlot && !isValidWeChatNickname(st.nickname) && !st.wxAuthDeclined;

          ctx.save();
          ctx.textAlign = 'center';
          ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
          ctx.font = '15px serif';
          ctx.fillText(slot.name, sx + cellW / 2, sy + cellH - (needWxNick ? 24 : 18));
          if (needWxNick) {
            ctx.fillStyle = isNight ? '#E8C56E' : '#B58432';
            ctx.font = '10.5px sans-serif';
            ctx.fillText('点此使用微信名', sx + cellW / 2, sy + cellH - 8);
          }
          ctx.restore();

          if (isMySlot) {
            hits.addRect(`room_my_nick_${idx}`, sx, sy, cellW, cellH, handleNicknameEditTap, 11);
            if (needWxNick) {
              desiredWxAuthRect = { left: sx, top: sy, width: cellW, height: cellH };
            }
          }
        } else {
          const isInvited = Boolean(st.invitedSeats && st.invitedSeats[idx]);
          if (isInvited) {
            const pulse = 0.5 + 0.5 * Math.sin(now * 0.0042 + idx * 0.9);
            const dots = ['.', '..', '…'][Math.floor(now / 520) % 3];
            const starR = 32 + pulse * 2.2;
            const starCx = sx + cellW / 2;
            const starCy = sy + cellH * 0.44;
            ctx.save();
            ctx.translate(starCx, starCy);
            ctx.beginPath();
            for (let i = 0; i < 10; i++) {
              const a = -Math.PI / 2 + (i * Math.PI) / 5;
              const rad = i % 2 === 0 ? starR : starR * 0.56;
              const px = Math.cos(a) * rad;
              const py = Math.sin(a) * rad;
              if (i === 0) ctx.moveTo(px, py);
              else ctx.lineTo(px, py);
            }
            ctx.closePath();
            ctx.setLineDash([4, 4]);
            const strokeAlpha = (0.42 + pulse * 0.5).toFixed(3);
            ctx.strokeStyle = isNight
              ? `rgba(234, 197, 116, ${strokeAlpha})`
              : `rgba(194, 142, 64, ${strokeAlpha})`;
            ctx.lineWidth = 1.6;
            ctx.stroke();
            ctx.setLineDash([]);
            ctx.restore();

            ctx.save();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = isNight ? 'rgba(234, 197, 116, 0.92)' : '#A47530';
            ctx.font = '500 11.5px "PingFang SC", sans-serif';
            ctx.fillText('已发邀请', sx + cellW / 2, sy + cellH - 28);
            ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.72)' : '#8A7E72';
            ctx.font = '10.5px "PingFang SC", sans-serif';
            ctx.fillText(`等待加入${dots}`, sx + cellW / 2, sy + cellH - 12);
            ctx.restore();
          } else {
            wxUi.drawDashedStar(ctx, sx + cellW / 2, sy + cellH / 2, 34, isNight, '+\n邀请好友');
          }
          hits.addRect(`room_invite_${idx}`, sx, sy, cellW, cellH, () => {
            audio.select();
            if (!st.invitedSeats) st.invitedSeats = {};
            st.invitedSeats[idx] = true;
            const code = String(st.roomCode || '7264');
            wxShare.shareChallenge({ roomCode: code, seed: Number(code) || 7264, score: 0, name: st.nickname, stageIdx: st.selectedStageIdx });
            showToast(`已生成房间 #${code} 邀请卡！`);
          }, 11);
        }
        ctx.restore();
      });

      // Bottom buttons: 开始对战 (linked to player count & role + breathing highlight when host can start) + 加入房号 / 发给微信好友
      const startY = cy + cardH - 118;
      const isHost = !st.roomData || st.roomData.hostSeat === (st.mySeat || 1);
      const maxPlayers = Math.max(2, Math.min(4, Number((st.roomData && st.roomData.maxPlayers) || 4)));
      const playerCount = slots.filter((s) => s.occupied).length;
      const canHostStart = isHost && playerCount >= 2;
      const startLabel = playerCount < 2
        ? `等待好友加入 (${playerCount}/${maxPlayers})`
        : (isHost ? `开始联机对战 (${playerCount}/${maxPlayers})` : `等待房主开始 (${playerCount}/${maxPlayers})`);
      const startBtnX = cx + 28;
      const startBtnW = cardW - 56;
      const startBtnH = 48;
      if (canHostStart) {
        const startPulse = 0.5 + 0.5 * Math.sin(now * 0.0046);
        const startScale = 1 + 0.015 * Math.sin(now * 0.0046);
        ctx.save();
        wxUi.roundRectPath(ctx, startBtnX - 6, startY - 6, startBtnW + 12, startBtnH + 12, 30);
        ctx.fillStyle = isNight
          ? `rgba(234, 197, 116, ${(0.08 + startPulse * 0.14).toFixed(3)})`
          : `rgba(217, 165, 84, ${(0.10 + startPulse * 0.14).toFixed(3)})`;
        ctx.fill();
        ctx.translate(startBtnX + startBtnW / 2, startY + startBtnH / 2);
        ctx.scale(startScale, startScale);
        wxUi.drawWatercolorPill(ctx, -startBtnW / 2, -startBtnH / 2, startBtnW, startBtnH, startLabel, {
          isNight,
          variant: 'gold',
          disabled: false,
          font: '600 16px serif'
        });
        ctx.restore();
      } else {
        wxUi.drawWatercolorPill(ctx, startBtnX, startY, startBtnW, startBtnH, startLabel, {
          isNight,
          variant: 'outline',
          disabled: true,
          font: '600 16px serif'
        });
      }
      hits.addRect('room_start', cx + 28, startY, cardW - 56, 48, () => {
        audio.select();
        if (playerCount < 2) {
          showToast('先邀请一位好友加入吧');
          return;
        }
        if (!isHost) {
          showToast('等待房主点击开始对战～');
          return;
        }
        if (st.roomData && roomSocket.isConnected()) {
          roomSocket.startMatch();
        } else {
          const seed = Number(st.roomCode || 7264);
          st.modal = null;
          startStageOrChallenge('challenge', seed);
        }
      }, 11);

      const halfW = (cardW - 64) / 2;
      wxUi.drawWatercolorPill(ctx, cx + 28, startY + 58, halfW, 42, '输入房号加入', {
        isNight,
        variant: 'outline',
        font: '13px serif'
      });
      hits.addRect('room_join_code', cx + 28, startY + 58, halfW, 42, () => {
        audio.select();
        handleJoinRoomByCodeTap();
      }, 11);

      wxUi.drawWatercolorPill(ctx, cx + 36 + halfW, startY + 58, halfW, 42, '发给微信好友', {
        isNight,
        variant: 'outline',
        font: '13px serif'
      });
      hits.addRect('room_share', cx + 36 + halfW, startY + 58, halfW, 42, () => {
        audio.select();
        if (!st.invitedSeats) st.invitedSeats = {};
        let targetIdx = slots.findIndex((s, i) => !s.occupied && !st.invitedSeats[i]);
        if (targetIdx < 0) targetIdx = slots.findIndex((s) => !s.occupied);
        if (targetIdx >= 0) st.invitedSeats[targetIdx] = true;
        const code = String(st.roomCode || '7264');
        wxShare.shareChallenge({ roomCode: code, seed: Number(code) || 7264, score: 0, name: st.nickname, stageIdx: st.selectedStageIdx });
        showToast(`已拉起房间 #${code} 微信邀请`);
      }, 11);
    }
  }

  function renderFrame(nowTs) {
    if (!ctx || st.destroyed) return;
    // Always use epoch ms (Date.now) so rAF performance.now() never makes (now - createdAt) negative!
    const now = (typeof nowTs === 'number' && nowTs > 1e12) ? nowTs : Date.now();
    const isNight = savedProgress.theme === 'night';
    hits.clear();
    desiredWxAuthRect = null;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    Renderer.renderPaperBackdrop(ctx, viewW, viewH, dpr, isNight);
    const paperImg = !isNight ? assets.get('bgPaperDay') : null;
    if (paperImg) {
      ctx.save();
      ctx.drawImage(paperImg, 0, 0, viewW, viewH);
      // 4. Radial soft-light veil: bright clean center -> subtle warm vignette edge
      const radGrad = ctx.createRadialGradient(
        viewW / 2, viewH * 0.45, viewW * 0.1,
        viewW / 2, viewH * 0.5, Math.max(viewW, viewH) * 0.72
      );
      radGrad.addColorStop(0, 'rgba(252, 251, 248, 0.72)');
      radGrad.addColorStop(1, 'rgba(246, 238, 224, 0.25)');
      ctx.fillStyle = radGrad;
      ctx.fillRect(0, 0, viewW, viewH);
      ctx.restore();
    }

    if (st.screen === 'home') {
      renderHome(now);
    } else {
      const selThemeId = st.collection && st.collection.selectedTheme;
      if (selThemeId && selThemeId !== 'default') {
        const tm = CollectionCatalog.getThemeById(selThemeId);
        if (tm) {
          ctx.save();
          ctx.fillStyle = isNight ? (tm.nightPaperHex || '#1D252E') : (tm.boardPaperHex || '#FBF7EA');
          ctx.globalAlpha = isNight ? 0.55 : 0.42;
          ctx.fillRect(0, 0, viewW, viewH);
          if (tm.washRgb) {
            const wash = ctx.createRadialGradient(viewW * 0.5, viewH * 0.42, 20, viewW * 0.5, viewH * 0.42, Math.max(viewW, viewH) * 0.65);
            wash.addColorStop(0, `rgba(${tm.washRgb}, ${isNight ? 0.16 : 0.14})`);
            wash.addColorStop(1, `rgba(${tm.washRgb}, 0)`);
            ctx.globalAlpha = 1;
            ctx.fillStyle = wash;
            ctx.fillRect(0, 0, viewW, viewH);
          }
          ctx.restore();
        }
      }
      renderGame(now);
    }

    renderModal(now);

    if (st.editingNickname && st.editingNickname.active) {
      renderNicknameKeyboardOverlay(isNight);
    }

    // Global "owl-eyes in the night" atmospheric breathing aura across all screens
    renderBreathingAura(now, isNight);

    if (st.toast && now < st.toast.until) {
      wxUi.drawToast(ctx, viewW, safeTop + 44, st.toast.text, isNight);
    } else if (st.toast && now >= st.toast.until) {
      st.toast = null;
    }

    syncWxUserInfoButton(desiredWxAuthRect);
  }

  function renderNicknameKeyboardOverlay(isNight) {
    ctx.save();
    ctx.fillStyle = isNight ? 'rgba(10, 15, 24, 0.66)' : 'rgba(42, 34, 26, 0.42)';
    ctx.fillRect(0, 0, viewW, viewH);

    const cardW = Math.min(316, viewW - 44);
    const cardH = 148;
    const cx = (viewW - cardW) / 2;
    const cy = Math.max(safeTop + 68, Math.round(viewH * 0.24));

    wxUi.drawCard(ctx, cx, cy, cardW, cardH, {
      isNight,
      radius: 18,
      fill: isNight ? '#1E2836' : '#FAF6EE',
      stroke: isNight ? 'rgba(244, 232, 193, 0.28)' : 'rgba(130, 112, 92, 0.34)'
    });

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
    ctx.font = '600 16px "PingFang SC", sans-serif';
    ctx.fillText('设置观星昵称', viewW / 2, cy + 32);

    const draft = (st.editingNickname && st.editingNickname.draft) || '';
    const boxX = cx + 22;
    const boxY = cy + 56;
    const boxW = cardW - 44;
    const boxH = 40;
    wxUi.roundRectPath(ctx, boxX, boxY, boxW, boxH, 12);
    ctx.fillStyle = isNight ? 'rgba(255, 250, 238, 0.09)' : 'rgba(92, 76, 58, 0.07)';
    ctx.fill();

    ctx.fillStyle = draft
      ? (isNight ? '#F4E8C1' : '#3E342B')
      : (isNight ? 'rgba(154, 165, 180, 0.72)' : '#A29689');
    ctx.font = '500 14.5px "PingFang SC", sans-serif';
    ctx.fillText(draft || '请输入 1–12 字观星昵称', viewW / 2, boxY + boxH / 2 + 0.5);

    ctx.fillStyle = isNight ? '#9AA5B4' : '#8A7E72';
    ctx.font = '11.5px "PingFang SC", sans-serif';
    ctx.fillText('输入后点键盘右下角「完成」保存 · 轻触空白处取消', viewW / 2, cy + cardH - 22);
    ctx.restore();

    hits.addRect('nick_kbd_backdrop', 0, 0, viewW, viewH, () => {
      cleanupKeyboardListeners();
      if (wxEnv && typeof wxEnv.hideKeyboard === 'function') {
        try { wxEnv.hideKeyboard(); } catch (_) {}
      }
    }, 20);
    hits.addRect('nick_kbd_card', cx, cy, cardW, cardH, () => {}, 21);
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
    boardRect = computeGameLayout().boardRect;
    const vp = Engine.computeViewportTransform(boardRect.w, boardRect.h);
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
    // 1. Always check active top UI/modal hits first
    const hit = hits.hitTest(x, y);
    if (hit) {
      if (typeof hit.onTap === 'function') hit.onTap();
      return;
    }

    if (st.modal || st.screen !== 'game' || !st.engineState) return;
    const es = st.engineState;
    const mySeat = st.mode === 'room' ? (st.mySeat || 1) : 1;
    if (es.turn !== mySeat) return;
    boardRect = computeGameLayout().boardRect;
    if (x < boardRect.x || x > boardRect.x + boardRect.w || y < boardRect.y || y > boardRect.y + boardRect.h) {
      return;
    }
    // Auto-roll when player taps directly on a star during 'roll' phase so connecting never feels blocked!
    if (es.phase === 'roll') {
      applyPlayerAction({ type: 'roll', seat: mySeat });
      if (!st.engineState || st.engineState.phase !== 'draw') return;
    }
    if (st.engineState.phase !== 'draw') return;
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
        // Smoothly switch selection to star B if B itself has any valid edge (prevents deadlocking on star A)
        const targetHasValid = es.stars.some((s) => s.id !== sHit && Engine.isValidEdge(es, sHit, s.id));
        if (targetHasValid) {
          st.selectedStar = sHit;
          st.pointer.dragging = true;
          audio.select();
          if (Adapter) Adapter.vibrate('light', wxEnv);
          return;
        }
        const target = es.stars[sHit];
        if (target) {
          st.bubbles.push({ x: target.x, y: target.y - 22, text: '这两颗星暂时连不上', born: Date.now(), life: 1400 });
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
    if (!st.pointer.dragging) return;
    st.pointer.dragging = false;
    const es = st.engineState;
    const mySeat = st.mode === 'room' ? (st.mySeat || 1) : 1;
    if (!es || st.selectedStar === null || es.turn !== mySeat || es.phase !== 'draw') return;
    const p = toBoardLogical(x, y);
    const sHit = starHit(p.x, p.y);
    if (sHit !== null && sHit !== st.selectedStar && Engine.isValidEdge(es, st.selectedStar, sHit)) {
      const fromId = st.selectedStar;
      applyPlayerAction({ type: 'edge', seat: mySeat, a: fromId, b: sHit });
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
        const chal = parseLaunchQuery(opts);
        if (chal && chal.roomCode) {
          trackEvent('share_enter', { roomCode: chal.roomCode, inviter: chal.fromName });
          openRoomModal(chal.roomCode);
        } else if (chal) {
          st.challengeInfo = chal;
          st.selectedStageIdx = chal.stageIdx;
          trackEvent('share_enter', { seed: chal.seed, inviter: chal.fromName });
          startStageOrChallenge('challenge', chal.seed);
        } else if (st.roomCode && (st.modal === 'room' || (st.screen === 'game' && st.mode === 'room'))) {
          roomSocket.ensureConnected(st.nickname);
          if (st.modal === 'room' && !st.roomExpired) {
            startRoomSyncTimer();
          }
        }
      }, wxEnv);
    }

    // Check cold launch query
    if (wxEnv && typeof wxEnv.getLaunchOptionsSync === 'function') {
      const chal = parseLaunchQuery(wxEnv.getLaunchOptionsSync());
      if (chal && chal.roomCode) {
        trackEvent('share_enter', { roomCode: chal.roomCode, inviter: chal.fromName });
        openRoomModal(chal.roomCode);
      } else if (chal) {
        st.challengeInfo = chal;
        st.selectedStageIdx = chal.stageIdx;
        trackEvent('share_enter', { seed: chal.seed, inviter: chal.fromName });
        startStageOrChallenge('challenge', chal.seed);
      }
    }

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
