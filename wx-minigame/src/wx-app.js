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
  const Adapter = mods.Adapter || require('../shared/adapter.js');
  const AdManagerModule = mods.AdManagerModule || require('../shared/ad-manager.js');
  const Renderer = mods.Renderer || require('../shared/watercolor-renderer.js');
  const Flavor = mods.Flavor || require('./wx-flavor.js');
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
  const aiChatter = Flavor.createAiChatter();
  const meteors = Flavor.createMeteorScheduler();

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

  function exitRoomModal() {
    stopRoomSyncTimer();
    roomSocket.leaveRoom();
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
          message: '该星图房间已过期或已关闭'
        };
        showToast('该星图房间已过期或已关闭', 3000);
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
        if (!msg.toast) {
          showToast(`「${newlyJoinedNames[0]}」加入了房间，可以开始对战了`, 3000);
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
      if ((room.status === 'playing' || room.status === 'ended') && matchState) {
        stopRoomSyncTimer();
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
          const rich = buildResultEnrichment(matchState, {
            mode: isCoupleRoom ? 'couple' : 'room',
            won: isCoupleRoom ? true : won,
            stageNum: 1,
            finalScore: myScore,
            earnedStardust: 0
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
              galleryPlaque: formatCoupleDatePlaque(new Date()),
              nextBtnText: '保存双人纪念图'
            }), false, 600);
          } else {
            presentResultModal(Object.assign({}, rich, {
              mode: 'room',
              isVersus: true,
              won,
              isDraw,
              myScore,
              oppScore,
              badgeText: `好友房 #${room.code}`,
              headline: isDraw ? '势均力敌 · 平分星河' : (won ? '胜局冠冕 · 技高一筹' : '惜败一筹 · 再战星河'),
              sub: `比分 ${myScore} : ${oppScore}`,
              stampScore: myScore,
              stageScore: myScore,
              earnedStardust: 0,
              nextBtnText: '再来一局'
            }), false, 450);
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
      starWhisper: getStarWhisper(info),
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

  async function lightNextStarInTheme(theme) {
    if (!theme || !theme.id) return false;
    const col = st.collection || { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
    const lit = (col.litByTheme && col.litByTheme[theme.id]) || [];
    const litSet = new Set(lit);
    if (lit.length >= 24) return false;
    if ((col.stardust || 0) < 1) {
      showToast('星尘不足，完成对局即可获得星尘～');
      return false;
    }
    const nextStar = (theme.stars || []).find((sp) => !litSet.has(sp.idx));
    if (!nextStar) return false;
    const res = await transport.collectionAction({
      userId: st.userId,
      action: 'light_star',
      themeId: theme.id,
      starIdx: nextStar.idx
    }).catch(() => null);
    if (res && res.ok && res.data && res.data.collection) {
      st.collection = res.data.collection;
    } else {
      col.stardust = Math.max(0, (col.stardust || 0) - 1);
      if (!col.litByTheme) col.litByTheme = {};
      const nextArr = lit.slice();
      nextArr.push(nextStar.idx);
      nextArr.sort((a, b) => a - b);
      col.litByTheme[theme.id] = nextArr;
      st.collection = col;
    }
    const updatedLit = (st.collection.litByTheme && st.collection.litByTheme[theme.id]) || [];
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
  }

  function saveCollectionPosterToAlbum(opts = {}) {
    if (!wxEnv || typeof wxEnv.createCanvas !== 'function' || typeof wxEnv.canvasToTempFilePath !== 'function') {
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
      pctx.fillStyle = 'rgba(92, 82, 70, 0.10)';
      pctx.fillRect(cardX + 4, cardY + 12, cardW, cardH);
      pctx.fillStyle = '#FAF9F6';
      pctx.fillRect(cardX, cardY, cardW, cardH);
      pctx.restore();

      const artBox = { x: cardX + 40, y: cardY + 48, w: cardW - 80, h: 740 };
      let titleText = '观星手账';
      let subText = '连星成面 · 静绘星图';
      let whisperText = '';

      if (opts.kind === 'journal' && opts.entry) {
        const entry = opts.entry;
        titleText = entry.title || '观星明信片';
        subText = entry.plaque || '第三颗星 · 观星手账';
        whisperText = entry.starWhisper || getStarWhisper({
          mode: entry.mode === 'couple' ? 'couple' : (entry.mode === 'room' ? 'room' : 'streak'),
          artSnapshot: entry.artSnapshot,
          constellationTitle: entry.title
        });
        const art = entry.artSnapshot || { stars: [], edges: [], triangles: [] };
        pctx.save();
        pctx.fillStyle = '#F7F3EA';
        pctx.fillRect(artBox.x, artBox.y, artBox.w, artBox.h);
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
            Renderer.drawWatercolorTriangle(pctx, A, B, C, col, 1, false, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
          }
          for (const e of art.edges || []) {
            const A = art.stars[e.a], B = art.stars[e.b];
            if (!A || !B) continue;
            const col = Renderer.getSeatColorForMode(e.owner || 1, entry.mode === 'couple' ? 'couple' : 'solo').rgb;
            Renderer.drawPencilLine(pctx, A, B, `rgba(${col}, 0.88)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 2.8);
          }
          for (const s of art.stars) {
            pctx.fillStyle = '#4A433C';
            pctx.beginPath(); pctx.arc(s.x, s.y, 4.6, 0, Math.PI * 2); pctx.fill();
          }
          pctx.restore();
        }
      } else if (opts.theme) {
        const theme = opts.theme;
        const litSet = opts.litSet || new Set();
        titleText = `《${theme.title}》`;
        subText = `已点亮 ${litSet.size} / 24 颗星 · ${theme.subtitle || ''}`;
        drawThemeBackdrop(pctx, artBox, theme, false, { radius: 12, imgAlpha: 0.90, washAlpha: 0.34, border: false });
        for (const [ia, ib] of theme.lines || []) {
          const A = theme.stars[ia], B = theme.stars[ib];
          if (!A || !B) continue;
          const bothLit = litSet.has(ia) && litSet.has(ib);
          pctx.save();
          pctx.strokeStyle = bothLit ? (theme.accentHex || '#C9985A') : 'rgba(120,114,106,0.22)';
          pctx.lineWidth = bothLit ? 3 : 1.8;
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
            pctx.fillStyle = theme.accentHex || '#E0A854';
            pctx.beginPath(); pctx.arc(sx, sy, 8.5, 0, Math.PI * 2); pctx.fill();
          } else {
            pctx.strokeStyle = 'rgba(120,114,106,0.40)';
            pctx.lineWidth = 2;
            pctx.beginPath(); pctx.arc(sx, sy, 7.5, 0, Math.PI * 2); pctx.stroke();
          }
          pctx.restore();
        }
      }

      pctx.save();
      pctx.textAlign = 'center';
      pctx.textBaseline = 'middle';
      pctx.fillStyle = '#2E2A26';
      pctx.font = '500 34px "Songti SC", "STSong", "PingFang SC", serif';
      pctx.fillText(titleText, pw / 2, cardY + cardH - 170);
      pctx.fillStyle = '#7E756B';
      pctx.font = '400 22px "PingFang SC", sans-serif';
      pctx.fillText(subText, pw / 2, cardY + cardH - 112);
      if (whisperText) {
        pctx.fillStyle = 'rgba(122, 108, 96, 0.86)';
        pctx.font = '400 21px "PingFang SC", sans-serif';
        Flavor.drawSpacedText(pctx, whisperText, pw / 2, cardY + cardH - 82, 2.4);
        pctx.strokeStyle = 'rgba(196, 182, 162, 0.5)';
        pctx.lineWidth = 2;
        pctx.strokeRect(cardX + 18, cardY + 18, cardW - 36, cardH - 36);
        wxUi.drawPostmark(pctx, cardX + cardW - 92, cardY + 92, 40, '星绘', {
          isNight: false, angle: -0.18, waves: false,
          color: 'rgba(186, 134, 96, 0.55)', font: wxFont.font(20, 500)
        });
      }
      pctx.fillStyle = 'rgba(126, 117, 107, 0.72)';
      pctx.font = '400 18px "PingFang SC", sans-serif';
      pctx.fillText('第三颗星 · 观星手账', pw / 2, cardY + cardH - 40);
      pctx.restore();

      wxEnv.canvasToTempFilePath({
        canvas: poster, x: 0, y: 0, width: pw, height: ph, destWidth: pw, destHeight: ph, fileType: 'jpg', quality: 0.92,
        success: (res) => {
          const tempFilePath = res && res.tempFilePath;
          if (!tempFilePath) { showToast('星图导出失败'); return; }
          if (typeof wxEnv.saveImageToPhotosAlbum === 'function') {
            wxEnv.saveImageToPhotosAlbum({
              filePath: tempFilePath,
              success: () => { audio.stamp(); showToast('星图已保存至相册'); },
              fail: () => { showToast('请在设置中开启相册权限后重试'); }
            });
          } else {
            showToast('星图已生成');
          }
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
    solo: [{ r: 224, g: 132, b: 100 }, { r: 148, g: 186, b: 142 }, { r: 184, g: 164, b: 206 }, { r: 142, g: 184, b: 218 }]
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

  function isSoloAiMode() {
    return st.mode !== 'room' && st.mode !== 'couple' && st.mode !== 'tutorial';
  }

  // 恋人模式:3~5 粒极淡粉金光点,缓慢上浮 1 秒后淡出
  function spawnLoveMotes(x, y) {
    if (!Array.isArray(st.motes)) st.motes = [];
    const now = Date.now();
    const n = 3 + Math.floor(Math.random() * 3);
    for (let i = 0; i < n; i++) {
      st.motes.push({
        x: x + (Math.random() - 0.5) * 22,
        y: y + (Math.random() - 0.5) * 12,
        vx: (Math.random() - 0.5) * 8,
        vy: -(18 + Math.random() * 8),
        r: 1.4 + Math.random() * 0.8,
        gold: i % 2 === 1,
        born: now,
        life: 1000
      });
    }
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
    return getActiveVisualMode() === 'versus';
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
    if (key === 'iconBack') {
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

  function spawnShockwave(x, y, rgb, isBig = false) {
    st.shockwaves.push({
      x,
      y,
      color: rgb || '217, 134, 98',
      born: Date.now(),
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
    const p1Name = isVersus ? getSeatName(1, '你') : cleanDisplayNickname(st.nickname, '你');
    const p2Name = isVersus ? getSeatName(2, defaultOpp) : defaultOpp;
    const now = Date.now();
    st.vsIntro = {
      born: now,
      until: now + VS_INTRO_MS,
      p1Name,
      p2Name,
      p1Color: getSeatColorForCurrentMode(1).hex,
      p2Color: getSeatColorForCurrentMode(2).hex,
      title: isVersus ? '星河对决' : `第 ${st.stageNum || 1} 局 · 观星启程`,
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
    const turnChanged = prevTurn !== null && prevTurn !== es.turn;
    const phaseChanged = prevPhase !== null && prevPhase !== es.phase;
    const turnOrPhaseChanged = isFresh || turnChanged || phaseChanged;
    if (turnChanged && !isFresh) aiChatter.nextTurn();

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

    if (turnOrPhaseChanged) {
      st.selectedStar = null;
      st.pointer.dragging = false;
      st.hintEdge = null;
      st.bubbles = [];
      if (es.phase === 'roll') {
        st.rollingInFlight = false;
        const hasRollEvent = Array.isArray(events) && events.some((ev) => ev && (ev.type === 'rolled' || ev.type === 'rerolled'));
        if (!hasRollEvent) st.dieAnim = null;
      }
    }

    if (isFresh || turnChanged) {
      if (typeof audio.resetTurnCombo === 'function') audio.resetTurnCombo();
      if (turnChanged && typeof aiChatter.onTurnAdvance === 'function') aiChatter.onTurnAdvance();
    }

    if (isFresh) {
      st.edgeBorn = {};
      st.triAnim = {};
      st.starMoods = {};
      st.sparkles = [];
      st.motes = [];
      aiChatter.reset(es.seed || now);
      meteors.reset(now);
      if (isSoloAiMode()) aiChatter.say('open', now, 700);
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
    let lastTriCx = 180;
    let lastTriCy = 220;
    const mySeat = getActiveHumanSeat(es);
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
            lastTriCx = t.cx;
            lastTriCy = t.cy;
            const seatCol = getSeatColorForCurrentMode(t.owner || es.turn);
            if (coupleActive) spawnLoveMotes(t.cx, t.cy); else spawnSparkles(t.cx, t.cy, 6);
            st.ripples.push({ x: t.cx, y: t.cy, color: seatCol.rgb, born: now });
            if (!coupleActive) {
              st.popups.push({ x: t.cx, y: t.cy, text: `+${t.points || 1}`, color: seatCol.hex, born: now, life: 900 });
            }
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
        if (coupleActive) {
          setStarMood(t.a, 'happy', 420, 0);
          setStarMood(t.b, 'happy', 420, 0);
          setStarMood(t.c, 'happy', 420, 0);
          if (t.cx != null && t.cy != null) {
            lastTriCx = t.cx;
            lastTriCy = t.cy;
            st.resonanceHalos.push({ x: t.cx, y: t.cy, born: now, life: 1200 });
            spawnLoveMotes(t.cx, t.cy);
          }
        } else {
          setStarMood(t.a, 'sad', 200, 0); setStarMood(t.a, 'happy', 300, 200);
          setStarMood(t.b, 'sad', 200, 0); setStarMood(t.b, 'happy', 300, 200);
          setStarMood(t.c, 'sad', 200, 0); setStarMood(t.c, 'happy', 300, 200);
          if (t.cx != null && t.cy != null) {
            lastTriCx = t.cx;
            lastTriCy = t.cy;
            spawnSparkles(t.cx, t.cy, 6);
          }
        }
      }
    }
    if (!isFresh) {
      if (!st.matchHighlights) st.matchHighlights = { maxComboInMove: 0, maxAssimilateInMove: 0 };
      if (playerNewTris > st.matchHighlights.maxComboInMove) st.matchHighlights.maxComboInMove = playerNewTris;
      if (playerAssimilated > st.matchHighlights.maxAssimilateInMove) st.matchHighlights.maxAssimilateInMove = playerAssimilated;
      if (isSoloAiMode()) {
        if (playerNewTris + playerAssimilated >= 2) aiChatter.say('steal', now);
        const remainT = Math.max(0, (es.totalTargetTris || 0) - (es.triangles || []).length);
        const scoreGap = Math.abs(((es.scores && es.scores[1]) || 0) - ((es.scores && es.scores[2]) || 0));
        if (es.phase !== 'ended' && remainT > 0 && remainT <= 3 && scoreGap <= 1) aiChatter.say('tight', now);
      }
      if (es.phase === 'ended' && !st.endPauseAt) {
        if (isSoloAiMode()) aiChatter.say(es.winner === 1 ? 'aiLose' : 'aiWin', now);
        st.endPauseAt = now;
        st.endPauseMs = coupleActive ? 600 : (versusActive ? FINALE_SLOWMO_MS : 450);
        if (typeof audio.pauseMusicBeat === 'function') audio.pauseMusicBeat(320);
        if (versusActive && !st.finaleFocus) {
          st.finaleFocus = {
            born: now,
            dur: FINALE_SLOWMO_MS,
            x: lastTriCx || 180,
            y: lastTriCy || 220,
            color: getSeatColorForCurrentMode(es.winner || mySeat).rgb
          };
        }
      }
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

      if (assimilatedCount > 0) {
        spawnShockwave(lastTriCx, lastTriCy, waveCol, true);
        if (coupleActive) {
          st.coupleResonanceCount = (st.coupleResonanceCount || 0) + assimilatedCount;
          audio.claim(2, true);
          spawnLoveMotes(lastTriCx, lastTriCy, 4);
          if (Adapter) Adapter.vibrate('light', wxEnv);
          const whispers = ['星轨交汇', '心有灵犀', '星光共鸣'];
          const whisper = whispers[st.coupleResonanceCount % whispers.length];
          st.popups.push({
            x: lastTriCx,
            y: Math.max(46, lastTriCy - 12),
            text: `✦ ${whisper}`,
            color: '#C96E7E',
            born: now,
            life: 1200
          });
        } else {
          audio.assimilate();
          if (oppAssimilated) {
            st.stealVignette = { born: now, dur: STEAL_VIGNETTE_MS };
          }
          if (versusActive) {
            triggerBoardShake(oppAssimilated ? 2.8 : 2.3, 115);
            if (wxEnv && typeof wxEnv.vibrateShort === 'function') {
              try { wxEnv.vibrateShort({ type: 'medium' }); } catch (_) {}
            } else if (Adapter) {
              Adapter.vibrate('medium', wxEnv);
            }
            st.popups.push({
              x: lastTriCx,
              y: Math.max(46, lastTriCy - 16),
              text: assimilatedCount >= 2 ? `反同化 ×${assimilatedCount}!` : '反同化!',
              color: '#F4E8C1',
              born: now,
              life: 1150
            });
          } else if (Adapter) {
            Adapter.vibrate('medium', wxEnv);
          }
          if (!versusActive && st.mode !== 'tutorial') {
            aiChatter.trigger(oppAssimilated ? 'tight' : 'steal', now, (es.edges || []).length);
          }
          showToast(versusActive ? `反同化成功！翻转 ${assimilatedCount} 处星域` : `星域同化！翻转 ${assimilatedCount} 处三角`);
        }
      } else if (newTriCount > 0) {
        if (!st.firstBloomPlayed) {
          st.firstBloomPlayed = true;
          if (typeof audio.firstBloomChord === 'function') audio.firstBloomChord();
        }
        audio.claim(newTriCount, hasSpecial || (versusActive && newTriCount >= 2));
        spawnShockwave(lastTriCx, lastTriCy, waveCol, newTriCount >= 2);
        if (coupleActive) {
          spawnLoveMotes(lastTriCx, lastTriCy, 3);
        }
        if (versusActive && newTriCount >= 2) {
          triggerBoardShake(2.2, 110);
          if (wxEnv && typeof wxEnv.vibrateShort === 'function') {
            try { wxEnv.vibrateShort({ type: 'medium' }); } catch (_) {}
          } else if (Adapter) {
            Adapter.vibrate('medium', wxEnv);
          }
          st.popups.push({
            x: lastTriCx,
            y: Math.max(46, lastTriCy - 16),
            text: newTriCount >= 3 ? `一笔${newTriCount}响!` : '一笔双响!',
            color: '#F0CA74',
            born: now,
            life: 1150
          });
          showToast(`一笔双响！连夺 ${newTriCount} 处星域`);
        } else if (Adapter) {
          Adapter.vibrate('medium', wxEnv);
        }
        if (!versusActive && !coupleActive && st.mode !== 'tutorial') {
          const lit = (es.triangles || []).length;
          const target = Math.max(lit, es.totalTargetTris || 1);
          const ev = (target - lit <= 3) ? 'tight' : (!oppClaimed && newTriCount >= 2 ? 'steal' : null);
          if (ev) aiChatter.trigger(ev, now, lit);
        }
      } else if (nextEdgeKeys.size > prevCount) {
        audio.line();
        haptic('light');
      }
      if (Array.isArray(events)) {
        for (const ev of events) {
          if (ev && (ev.type === 'rolled' || ev.type === 'rerolled') && ev.rolledValue > 0) {
            const rollSeat = ev.seat || es.turn;
            let rollerName = rollSeat === mySeat ? '你' : (st.mode === 'room' ? '好友' : 'AI');
            if (st.mode === 'couple') {
              rollerName = (st.coupleNames && st.coupleNames[rollSeat - 1]) || (rollSeat === 1 ? '我' : 'TA');
            } else if (st.mode === 'room' && rollSeat !== mySeat) {
              const rSeats = (st.roomData && Array.isArray(st.roomData.seats) && st.roomData.seats) || (Array.isArray(es.seats) && es.seats) || [];
              const found = rSeats.find((s) => s && s.seat === rollSeat && s.name);
              if (found) rollerName = cleanDisplayNickname(found.name, '好友');
            }
            if (st.dieAnim && st.dieAnim.pending && st.dieAnim.seat === rollSeat) {
              st.dieAnim.value = ev.rolledValue;
              st.dieAnim.pending = false;
              st.dieAnim.rollerName = rollerName;
              st.dieAnim.settledAt = Math.max(now, st.dieAnim.startedAt + (st.dieAnim.rollMs || 360));
              st.rollingInFlight = false;
            } else {
              st.dieAnim = {
                seat: rollSeat,
                isMe: st.mode === 'couple' ? true : (rollSeat === mySeat),
                rollerName,
                value: ev.rolledValue,
                pending: false,
                startedAt: now,
                rollMs: 360,
                settleMs: 240,
                holdMs: 340,
                settledAt: now + 360,
                seed: ((now & 0xff) + ev.rolledValue * 17) & 0xff
              };
              if (audio && typeof audio.roll === 'function') audio.roll();
              else if (audio && typeof audio.select === 'function') audio.select();
            }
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
    updateDynamicMusic(es);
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

    return {
      constellationTitle,
      galleryPlaque,
      highlightText,
      starWhisper,
      microGoalResult,
      starRating,
      rivalName: mode === 'room' ? '好友星旅人' : rival.name,
      rivalQuote: mode === 'room' ? (won ? '这一局连得真漂亮，下次再约一盘！' : '差一点点就翻盘啦，再来一局吧！') : rival.quote,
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

  function getStarWhisper(info) {
    const i = info || {};
    if (i.starWhisper) return i.starWhisper;
    const isCouple = i.mode === 'couple' || Boolean(i.isCoupleRemote);
    const isVersus = Boolean(i.isVersus || (i.mode === 'room' && !isCouple));
    const tris = (i.artSnapshot && i.artSnapshot.triangles) || [];
    const mine = tris.filter((tr) => tr.owner === 1).length;
    return Flavor.pickStarWhisper({
      resMode: isCouple ? 'couple' : (isVersus ? 'versus' : 'solo'),
      triCount: mine || tris.length,
      streakNum: i.stageNum || st.stageNum,
      isStreak: (i.mode || st.mode) === 'streak',
      won: Boolean(i.won),
      margin: Math.abs((Number(i.myScore) || 0) - (Number(i.oppScore) || 0)),
      seed: Flavor.hashString(i.constellationTitle || i.title || '')
    });
  }

  // 结算明信片(屏幕与相册导出共用):纸面、内框线、邮戳、作品、标题、当日星语、日期牌
  function drawResultPostcard(ctx, info, geom, opt) {
    const { x: postX, y: postY, w: postW, h: postH } = geom;
    const { now, slideEase, isCoupleRes, isVersusRes, resNight } = opt;
      // Crisp postcard paper with soft diffused gallery shadow + 1px warm-cream inner frame + faint star postmark
      ctx.save();
      ctx.fillStyle = resNight ? 'rgba(0, 0, 0, 0.34)' : 'rgba(92, 82, 70, 0.12)';
      ctx.fillRect(postX + 2, postY + 10, postW, postH);
      ctx.fillStyle = resNight ? 'rgba(0, 0, 0, 0.16)' : 'rgba(92, 82, 70, 0.06)';
      ctx.fillRect(postX, postY + 4, postW, postH);
      ctx.fillStyle = '#FAF9F6';
      ctx.fillRect(postX, postY, postW, postH);
      // 1px delicate warm-cream inner frame
      ctx.strokeStyle = 'rgba(196, 182, 162, 0.44)';
      ctx.lineWidth = 1;
      ctx.strokeRect(postX + 10.5, postY + 10.5, postW - 21, postH - 21);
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
          Renderer.drawWatercolorTriangle(ctx, A, B, C, Renderer.getSeatColorForMode(t.owner || 1, isCoupleRes ? 'couple' : 'solo').rgb, 1, false, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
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
          Renderer.drawChubbyStar(ctx, s.x, s.y, isConn ? 14 : 9, {
            mood: 'idle', isNight: false, t: now, phase: s.phase || 0,
            color: s.id % 3 === 0 ? { r: 244, g: 204, b: 112 } : (s.id % 3 === 1 ? { r: 238, g: 152, b: 132 } : { r: 164, g: 196, b: 176 })
          });
          ctx.restore();
        }
        ctx.restore();
      }

      // Postcard Typography (v3-06: NO.1210 · 折纸船座 / highlight / 2026 · 12 · 10 晴夜手绘)
      const titleY = artY + artH + 34;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#2E2A26';
      ctx.font = wxFont.font(19, 400);
      const mainTitle = isCoupleRes
        ? `${(info.coupleNames && info.coupleNames[0]) || '我'} & ${(info.coupleNames && info.coupleNames[1]) || 'TA'} · 《${info.coupleConstellationName || '心动'}》`
        : isVersusRes
          ? `${info.won ? '胜局' : (info.isDraw ? '平局' : '惜败')} · ${info.myScore != null ? info.myScore : 0} : ${info.oppScore != null ? info.oppScore : 0}`
          : (info.constellationTitle || 'NO.1210 · 折纸船座');
      ctx.fillText(mainTitle, (postX + postW / 2), titleY);

      ctx.fillStyle = '#5C564F';
      ctx.font = wxFont.font(13.5, 400);
      const subLine = isCoupleRes
        ? `今夜星光共鸣 ${info.resonanceCount != null ? info.resonanceCount : (st.coupleResonanceCount || 0)} 次`
        : (info.highlightText || '这步双响真漂亮');
      ctx.fillText(subLine, (postX + postW / 2), titleY + 28);

      ctx.fillStyle = 'rgba(122, 108, 96, 0.86)';
      ctx.font = wxFont.font(11, 400);
      ctx.textBaseline = 'middle';
      Flavor.drawSpacedText(ctx, getStarWhisper(info), postX + postW / 2, postY + postH - 58, 1.2);

      ctx.fillStyle = '#8A8279';
      ctx.font = wxFont.font(11.5, 400);
      const d = new Date();
      const defaultPlaque = `${d.getFullYear()} · ${String(d.getMonth() + 1).padStart(2, '0')} · ${String(d.getDate()).padStart(2, '0')}  晴夜手绘`;
      ctx.fillText(info.galleryPlaque || defaultPlaque, (postX + postW / 2), postY + postH - 34);

  }

  function saveResultPostcardToAlbum(info) {
    if (!wxEnv || typeof wxEnv.createCanvas !== 'function' || typeof wxEnv.canvasToTempFilePath !== 'function') {
      showToast('请在微信中保存星图');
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
      const isCoupleRes = info.mode === 'couple' || Boolean(info.isCoupleRemote) || isCoupleMatch();
      const isVersusRes = Boolean(info.isVersus || (info.mode === 'room' && !isCoupleRes));
      assets.drawCoverWallpaper(pctx, isCoupleRes ? 'couple' : (isVersusRes ? 'versus' : 'solo'), pw, ph, 1);
      const k = 2.3;
      const cw = 284;
      const chh = 392;
      pctx.save();
      pctx.translate(Math.round((pw - cw * k) / 2), Math.round((ph - chh * k) / 2) - 24);
      pctx.scale(k, k);
      drawResultPostcard(pctx, info, { x: 0, y: 0, w: cw, h: chh }, {
        now: Date.now(), slideEase: 1, isCoupleRes, isVersusRes, resNight: isVersusRes
      });
      pctx.restore();
      pctx.save();
      pctx.textAlign = 'center';
      pctx.textBaseline = 'middle';
      pctx.fillStyle = isVersusRes ? 'rgba(244, 239, 230, 0.7)' : 'rgba(126, 117, 107, 0.72)';
      pctx.font = '400 20px "PingFang SC", sans-serif';
      pctx.fillText('第三颗星 · 星绘', pw / 2, Math.round((ph + chh * k) / 2) - 24 + 56);
      pctx.restore();

      wxEnv.canvasToTempFilePath({
        canvas: poster, x: 0, y: 0, width: pw, height: ph, destWidth: pw, destHeight: ph, fileType: 'jpg', quality: 0.92,
        success: (res) => {
          const tempFilePath = res && res.tempFilePath;
          if (!tempFilePath) { showToast('星图导出失败'); return; }
          if (typeof wxEnv.saveImageToPhotosAlbum === 'function') {
            wxEnv.saveImageToPhotosAlbum({
              filePath: tempFilePath,
              success: () => { audio.stamp(); showToast('星图已保存至相册'); },
              fail: () => { showToast('请在设置中开启相册权限后重试'); }
            });
          } else {
            showToast('星图已生成');
          }
        },
        fail: () => { showToast('星图导出失败，请重试'); }
      });
    } catch (_) {
      showToast('星图保存失败，请重试');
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
    const targetPause = pauseMs != null ? pauseMs : (st.endPauseMs || 450);
    const elapsed = st.endPauseAt ? (Date.now() - st.endPauseAt) : 0;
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

    if (st.mode === 'couple') {
      audio.finish(true);
      savedProgress.totalGamesPlayed = (savedProgress.totalGamesPlayed || 0) + 1;
      saveProgress();
      const seatA = (es.seats && es.seats[0] && es.seats[0].name) || (st.coupleNames && st.coupleNames[0]) || '我';
      const seatB = (es.seats && es.seats[1] && es.seats[1].name) || (st.coupleNames && st.coupleNames[1]) || 'TA';
      const tplKey = (es.config && es.config.coupleKey) || st.couplePresetKey || 'couple_heart';
      const tpl = (Engine.COUPLE_CONSTELLATIONS && Engine.COUPLE_CONSTELLATIONS[tplKey]) || { name: '心动' };
      const rich = buildResultEnrichment(es, {
        mode: 'couple', won: true, stageNum: 1, finalScore: (es.triangles || []).length, earnedStardust: 0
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

      // 1. Parallel dice roll animation (360ms elastic tumble) + cloud request
      if (roomAct.type === 'roll') {
        if (es.phase !== 'roll' || st.rollingInFlight) return false;
        const rollStartedAt = Date.now();
        st.rollingInFlight = true;
        st.selectedStar = null;
        st.pointer.dragging = false;
        st.dieAnim = {
          seat: mySeat,
          isMe: true,
          rollerName: '你',
          value: null,
          pending: true,
          startedAt: rollStartedAt,
          rollMs: 360,
          settleMs: 240,
          holdMs: 340,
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
            st.dieAnim.settledAt = Math.max(nowMs, rollStartedAt + (st.dieAnim.rollMs || 360));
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
                syncFromEngineState(cloudMatch, [], false);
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
    invalid_preset: '房间模式配置无效，请重试',
    invalid_client: '玩家身份异常，请重新进入',
    missing_openid: '微信身份获取中，请稍候重试',
    not_in_room: '你当前不在该房间中',
    version_conflict: '',
    cloud_unavailable: '网络波动，请重试',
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
    if (Object.prototype.hasOwnProperty.call(ROOM_ERROR_MESSAGES, key)) {
      return ROOM_ERROR_MESSAGES[key];
    }
    return key || '网络波动，请重试';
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

    // 0. Subtle 60fps ambient layer: slow-drifting stardust motes & lighthouse ~4s breathing warm-gold glow
    ctx.save();
    const lighthouseCycle = 0.5 + 0.5 * Math.sin(now * 0.00157); // ~4s gentle breath
    const lhX = viewW * 0.725;
    const lhY = viewH * 0.805;
    const lhRad = 44 + lighthouseCycle * 18;
    const lhGlow = ctx.createRadialGradient(lhX, lhY, 2, lhX, lhY, lhRad);
    lhGlow.addColorStop(0, `rgba(255, 232, 166, ${(0.34 + lighthouseCycle * 0.24).toFixed(3)})`);
    lhGlow.addColorStop(0.45, `rgba(248, 214, 134, ${(0.14 + lighthouseCycle * 0.12).toFixed(3)})`);
    lhGlow.addColorStop(1, 'rgba(248, 214, 134, 0)');
    ctx.fillStyle = lhGlow;
    ctx.beginPath();
    ctx.arc(lhX, lhY, lhRad, 0, Math.PI * 2);
    ctx.fill();

    for (let i = 0; i < HOME_DUST_MOTES.length; i++) {
      const m = HOME_DUST_MOTES[i];
      const mx = viewW * m.x + Math.sin(now * m.sp + m.ph) * m.sx;
      const my = viewH * m.y + Math.cos(now * m.sp * 0.85 + m.ph) * m.sy;
      const ma = 0.16 + 0.24 * (0.5 + 0.5 * Math.sin(now * 0.0014 + m.ph * 1.7));
      ctx.fillStyle = `rgba(232, 196, 120, ${ma.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(mx, my, m.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // Top-left functional cluster (avoiding top-right WeChat capsule):
    // 1) Highlighted warm-gold watercolor capsule for Starlight Rank ([Crown] 星光榜)
    // 2) Light hand-drawn icons with 10.5px soft charcoal labels for Journal & Sound (generous vertical spacing)
    const rowCenterY = Math.max(safeTop + 22, menuBottom - 16);

    // 1. Starlight Rank capsule pill (translucent warm-gold watercolor wash + soft warm shadow + subtle sheen)
    const rankX = 16;
    const rankW = 92;
    const rankH = 34;
    const rankY = Math.round(rowCenterY - rankH / 2);
    const rankR = rankH / 2;

    ctx.save();
    // Soft warm ambient shadow (borderless)
    wxUi.roundRectPath(ctx, rankX, rankY + 3, rankW, rankH, rankR);
    ctx.fillStyle = 'rgba(186, 136, 54, 0.14)';
    ctx.fill();
    wxUi.roundRectPath(ctx, rankX, rankY + 1.2, rankW, rankH, rankR);
    ctx.fillStyle = 'rgba(186, 136, 54, 0.09)';
    ctx.fill();

    // Translucent warm-gold watercolor gradient body
    wxUi.roundRectPath(ctx, rankX, rankY, rankW, rankH, rankR);
    const rankGrad = ctx.createLinearGradient(rankX, rankY, rankX + rankW, rankY + rankH);
    rankGrad.addColorStop(0, 'rgba(248, 224, 158, 0.84)');
    rankGrad.addColorStop(0.55, 'rgba(238, 198, 114, 0.78)');
    rankGrad.addColorStop(1, 'rgba(244, 214, 142, 0.82)');
    ctx.fillStyle = rankGrad;
    ctx.fill();

    // Subtle luminous watercolor sheen on upper-left
    ctx.save();
    wxUi.roundRectPath(ctx, rankX, rankY, rankW, rankH, rankR);
    ctx.clip();
    const sheen = ctx.createRadialGradient(rankX + rankW * 0.28, rankY + rankH * 0.25, 0, rankX + rankW * 0.28, rankY + rankH * 0.25, rankW * 0.62);
    sheen.addColorStop(0, 'rgba(255, 253, 244, 0.42)');
    sheen.addColorStop(1, 'rgba(255, 253, 244, 0)');
    ctx.fillStyle = sheen;
    ctx.fillRect(rankX, rankY, rankW, rankH);
    ctx.restore();

    drawAssetIcon('iconRank', rankX + 20, rowCenterY, 17, { isNight: false, color: '#6A4C1E' });
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#563D18';
    ctx.font = wxFont.font(12.5, 500);
    ctx.fillText('星光榜', rankX + 34, rowCenterY + 0.5);
    ctx.restore();

    // Generous >= 44px height hit target
    hits.addRect('home_lb', rankX - 4, rowCenterY - 22, rankW + 8, 44, () => {
      audio.select();
      openLeaderboardModal('daily');
    });

    // 2. Journal & Sound entries: clear vertical breathing room so icon bottom never touches 「手」 top stroke
    const subEntries = [
      {
        id: 'home_col',
        key: 'iconJournal',
        label: '手账',
        cx: rankX + rankW + 28,
        onTap: () => { audio.select(); openCollectionModal(); }
      },
      {
        id: 'home_sound',
        key: audio.enabled ? 'iconSoundOn' : 'iconSoundOff',
        label: audio.enabled ? '音效' : '静音',
        cx: rankX + rankW + 76,
        onTap: () => { audio.enabled = !audio.enabled; if (audio.enabled) audio.select(); }
      }
    ];

    for (let i = 0; i < subEntries.length; i++) {
      const item = subEntries[i];
      drawAssetIcon(item.key, item.cx, rowCenterY - 7.5, 19, { isNight: false, color: '#4A433C' });
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#6A625A';
      ctx.font = wxFont.font(10.5, 400);
      ctx.fillText(item.label, item.cx, rowCenterY + 14.5);
      ctx.restore();
      hits.addRect(item.id, item.cx - 22, rowCenterY - 22, 44, 46, item.onTap);
    }

    // Upper-middle centerpiece: light three-color mini constellation with staggered gentle float & blinking
    const cx = viewW / 2;
    const constCy = Math.round(viewH * 0.27);
    const floatTop = Math.sin(now * 0.0017 + 0.2) * 3.0;
    const floatLeft = Math.sin(now * 0.0017 + 1.8) * 2.6;
    const floatRight = Math.sin(now * 0.0017 + 3.4) * 2.8;
    const floatDy = (floatTop + floatLeft + floatRight) / 3;
    const sTop = { x: cx + 24, y: constCy - 46 + floatTop };
    const sLeft = { x: cx - 54, y: constCy + 16 + floatLeft };
    const sRight = { x: cx + 48, y: constCy + 42 + floatRight };

    ctx.save();
    // Soft blush + pale sky (or active collection theme) watercolor triangle wash inside the 3 stars
    const activeHomeTheme = getActiveCollectionTheme();
    const washGrad = ctx.createLinearGradient(sLeft.x, sTop.y, sRight.x, sRight.y);
    if (activeHomeTheme && activeHomeTheme.washRgb) {
      washGrad.addColorStop(0, `rgba(${activeHomeTheme.washRgb}, 0.32)`);
      washGrad.addColorStop(0.55, `rgba(${activeHomeTheme.washRgb}, 0.18)`);
      washGrad.addColorStop(1, 'rgba(182, 210, 214, 0.24)');
    } else {
      washGrad.addColorStop(0, 'rgba(244, 198, 182, 0.28)');
      washGrad.addColorStop(0.55, 'rgba(245, 220, 206, 0.22)');
      washGrad.addColorStop(1, 'rgba(182, 210, 214, 0.28)');
    }
    ctx.fillStyle = washGrad;
    ctx.beginPath();
    ctx.moveTo(sTop.x, sTop.y);
    ctx.lineTo(sLeft.x, sLeft.y);
    ctx.lineTo(sRight.x, sRight.y);
    ctx.closePath();
    ctx.fill();

    // Thin hand-drawn pencil lines with subtle gap around each star
    const drawTrimLine = (a, b) => {
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const len = Math.hypot(dx, dy) || 1;
      const pad = 18;
      if (len <= pad * 2) return;
      ctx.beginPath();
      ctx.moveTo(a.x + (dx / len) * pad, a.y + (dy / len) * pad);
      ctx.lineTo(b.x - (dx / len) * pad, b.y - (dy / len) * pad);
      ctx.stroke();
    };
    ctx.strokeStyle = 'rgba(116, 110, 102, 0.68)';
    ctx.lineWidth = 1.4;
    ctx.lineCap = 'round';
    drawTrimLine(sTop, sLeft);
    drawTrimLine(sTop, sRight);
    drawTrimLine(sLeft, sRight);

    // Tiny 4-point sparkles & micro-dots around the mini constellation
    const drawMiniSparkle = (sx, sy, sr, alpha) => {
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.strokeStyle = '#7E766C';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(sx, sy - sr);
      ctx.quadraticCurveTo(sx, sy, sx + sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy + sr);
      ctx.quadraticCurveTo(sx, sy, sx - sr, sy);
      ctx.quadraticCurveTo(sx, sy, sx, sy - sr);
      ctx.stroke();
      ctx.restore();
    };
    const spPulse = 0.55 + 0.35 * Math.sin(now * 0.0024);
    drawMiniSparkle(cx - 36, constCy - 32 + floatDy, 6.5, spPulse);
    drawMiniSparkle(cx + 56, constCy - 14 + floatDy, 4.5, 0.72);
    drawMiniSparkle(cx - 28, constCy + 48 + floatDy, 5.0, 0.68);
    ctx.fillStyle = 'rgba(130, 122, 112, 0.52)';
    for (const [dx, dy, dr] of [[-12, -40, 1.4], [64, 14, 1.8], [16, 56, 1.3], [-48, 42, 1.2]]) {
      ctx.beginPath();
      ctx.arc(cx + dx, constCy + dy + floatDy * 0.6, dr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Three chubby hand-drawn watercolor stars (top star adapts to active collection theme if chosen)
    const topStarCol = activeHomeTheme ? parseWashRgb(activeHomeTheme.washRgb) : { r: 244, g: 204, b: 112 };
    Renderer.drawChubbyStar(ctx, sTop.x, sTop.y, 16, { mood: 'idle', isNight: false, t: now, phase: 0.2, color: topStarCol });
    Renderer.drawChubbyStar(ctx, sLeft.x, sLeft.y, 15.5, { mood: 'idle', isNight: false, t: now, phase: 1.4, color: { r: 238, g: 152, b: 132 } });
    Renderer.drawChubbyStar(ctx, sRight.x, sRight.y, 15.5, { mood: 'idle', isNight: false, t: now, phase: 2.6, color: { r: 174, g: 202, b: 204 } });
    ctx.restore();

    // Minimalist subtitle only (no big title) — leaves breathing room above buttons & hill lighthouse
    const subY = Math.round(viewH * 0.53);
    ctx.save();
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.globalAlpha = 0.76;
    ctx.fillStyle = '#8A817A';
    ctx.font = wxFont.font(15, 400);
    ctx.fillText('连星成面 · 静绘星图', cx, subY);
    ctx.restore();

    // Lower-middle dual watercolor brushstroke capsule buttons (kept cleanly above bottom 20% hill & lighthouse)
    const btnW = Math.min(208, viewW - 110);
    const btnH = 48;
    const btnGap = 18;
    const btnX = Math.round((viewW - btnW) / 2);
    const maxButtonsBottom = Math.round(viewH * 0.765);
    const btn1Y = Math.min(Math.round(viewH * 0.615), maxButtonsBottom - (btnH * 2 + btnGap));
    const btn2Y = btn1Y + btnH + btnGap;

    const homeBtns = [
      {
        id: 'home_start',
        y: btn1Y,
        label: '单人模式',
        palette: 'apricot',
        textColor: '#2E2A26',
        seed: 13,
        onTap: () => { audio.select(); startStreakMatch({ restart: false }); }
      },
      {
        id: 'home_room',
        y: btn2Y,
        label: '双人模式',
        palette: 'indigo',
        textColor: '#FFFFFF',
        seed: 29,
        onTap: () => { audio.select(); openRoomModal(null, { roomMode: 'versus', presetKey: 'classic', maxPlayers: 2 }); }
      }
    ];

    for (const btn of homeBtns) {
      let pressScale = 1;
      if (st.homePress && st.homePress.id === btn.id) {
        const dt = now - st.homePress.at;
        if (dt >= 0 && dt < 140) pressScale = 1 - 0.035 * Math.sin((dt / 140) * Math.PI);
        else if (dt >= 140) st.homePress = null;
      }
      ctx.save();
      ctx.translate(btnX + btnW / 2, btn.y + btnH / 2);
      ctx.scale(pressScale, pressScale);
      wxUi.drawWatercolorBrushPill(ctx, -btnW / 2, -btnH / 2, btnW, btnH, btn.label, {
        palette: btn.palette,
        textColor: btn.textColor,
        font: wxFont.font(17.5, 400),
        seed: btn.seed
      });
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
    const isNight = visualMode === 'versus';
    const isCouple = visualMode === 'couple';
    const isVersus = visualMode === 'versus';
    const modePal = (Renderer.MODE_PALETTES && Renderer.MODE_PALETTES[visualMode]) || (isNight ? Renderer.PALETTE.dark : Renderer.PALETTE.light);
    const hexP1 = getSeatColorForCurrentMode(1).hex;
    const hexP2 = getSeatColorForCurrentMode(2).hex;
    const inkMain = isVersus ? '#F4EFE6' : (isCouple ? '#3E3236' : '#3A3530');
    const inkMuted = isVersus ? 'rgba(244, 239, 230, 0.72)' : (isCouple ? '#7E6B72' : '#6E665D');

    const layout = computeGameLayout();
    const yTop = layout.yTop;

    // Row 1: Top-left bare '<' back chevron, Top-right bare '||' pause icon (v3-02/03/04)
    const iconY = yTop + 14;
    drawAssetIcon('iconBack', 28, iconY, 22, { isNight, color: isVersus ? '#E8D5A8' : inkMain });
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

    drawAssetIcon('iconPause', viewW - 28, iconY, 20, { isNight, color: isVersus ? '#E8D5A8' : inkMain });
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

    // Row 2: Clean 3-column HUD strip with clear Nickname / Score hierarchy & turn focus
    const stripY = layout.stripY;
    const stripMidY = stripY + 22;
    const litTris = (es.triangles || []).length;
    const targetTris = Math.max(litTris, es.totalTargetTris || 1);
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
      const p1Score = (es.scores && es.scores[1]) || 0;
      const p2Score = (es.scores && es.scores[2]) || 0;
      const p1ColObj = isCouple ? { hex: '#EA9C98', rgb: '234, 156, 152' } : getSeatColorForCurrentMode(1);
      const p2ColObj = isCouple ? { hex: '#C5B0D4', rgb: '197, 176, 212' } : getSeatColorForCurrentMode(2);
      const hudBoxW = Math.min(118, Math.floor((viewW - 124) / 2));
      const hudBoxH = 44;
      const maxNickPx = Math.max(58, hudBoxW - 28);

      ctx.font = wxFont.font(12, 400);
      const p1Label = fitLabel(cleanDisplayNickname(getSeatLabel(1, isCouple ? '我' : '赤陶'), isCouple ? '我' : '赤陶'), maxNickPx);
      const p2Label = fitLabel(cleanDisplayNickname(getSeatLabel(2, isCouple ? 'TA' : '松石'), isCouple ? 'TA' : '松石'), maxNickPx);

      const isEnded = es.phase === 'ended';
      const p1Active = !isEnded && es.turn === 1;
      const p2Active = !isEnded && es.turn === 2;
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
      const p1Score = (es.scores && es.scores[1]) || 0;
      const p2Score = (es.scores && es.scores[2]) || 0;
      const p1ColObj = getSeatColorForCurrentMode(1);
      const p2ColObj = getSeatColorForCurrentMode(2);
      const rivalNames = ['小猫头鹰', '小狐狸', '小刺猬', '小鹿', '小鲸鱼'];
      const rivalName = rivalNames[((st.stageNum || 1) - 1) % rivalNames.length];
      const isEndedSolo = es.phase === 'ended';
      const p1Active = !isEndedSolo && es.turn === 1;
      const p2Active = !isEndedSolo && es.turn === 2;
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
    if (isVersus && !isCouple) drawMeteor(now, layout);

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
    if (es.phase !== 'ended' && !isCouple) {
      const activeColObj = getSeatColorForCurrentMode(es.turn || 1);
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
      const s1 = Math.max(0, Number((es.scores && es.scores[1]) || 0));
      const s2 = Math.max(0, Number((es.scores && es.scores[2]) || 0));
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

    const washImg = assets.get('watercolorWash');
    for (const t of es.triangles || []) {
      const A = es.stars[t.a], B = es.stars[t.b], C = es.stars[t.c];
      if (!A || !B || !C) continue;
      const anim = st.triAnim[`${t.a}-${t.b}-${t.c}`] || { owner: t.owner, createdAt: 0 };
      const seed = (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53;
      const tCol = getSeatColorForCurrentMode(t.owner || 1);
      if (anim.flippedAt && now - anim.flippedAt < 500) {
        const dt = Math.max(0, now - anim.flippedAt);
        const flipP = dt < 200 ? 0.4 : Math.max(0.12, Math.min(1, (dt - 200) / 300));
        Renderer.drawWatercolorTriangle(ctx, A, B, C, tCol.rgb, flipP, isNight, seed, washImg);
      } else {
        const p = anim.createdAt === 0 ? 1 : Math.max(0.12, Math.min(1, (now - anim.createdAt) / 300));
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
      const born = st.edgeBorn[`${Math.min(e.a, e.b)}-${Math.max(e.a, e.b)}`] || 0;
      const p = born === 0 ? 1 : Math.min(1, (now - born) / 180);
      Renderer.drawPencilLine(ctx, A, B, `rgba(${col}, ${isVersus ? 0.86 : 0.74})`, p, (e.a + 1) * 31 + (e.b + 1) * 17, isVersus ? 2.0 : 1.7);
    }

    // Stage 2: Expanding watercolor shockwave on claim/assimilate
    if (Array.isArray(st.shockwaves) && st.shockwaves.length > 0) {
      st.shockwaves = st.shockwaves.filter((sw) => now - sw.born < sw.dur);
      for (const sw of st.shockwaves) {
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

    if (Array.isArray(st.motes) && st.motes.length > 0) {
      st.motes = st.motes.filter((m) => now - m.born < m.life);
      for (const m of st.motes) {
        const p = (now - m.born) / m.life;
        const dt = (now - m.born) / 1000;
        const a = Math.min(1, p * 6) * (1 - p) * 0.5;
        ctx.save();
        ctx.fillStyle = m.gold ? `rgba(236, 196, 128, ${a.toFixed(3)})` : `rgba(240, 166, 182, ${a.toFixed(3)})`;
        ctx.beginPath(); ctx.arc(m.x + m.vx * dt, m.y + m.vy * dt, m.r, 0, Math.PI * 2); ctx.fill();
        ctx.restore();
      }
    }

    const activeSeat = getActiveHumanSeat(es);
    const humanCanAct = es.turn === activeSeat && es.phase === 'draw';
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
          if (formsTriangleHint(es, st.selectedStar, j)) drawInsightGlow(ctx, dst.x, dst.y, now);
        }
      }
      if (st.pointer.dragging) {
        ctx.save(); ctx.setLineDash([4, 4]); ctx.strokeStyle = `rgba(${activeRgb}, 0.55)`;
        ctx.beginPath(); ctx.moveTo(src.x, src.y); ctx.lineTo(st.pointer.x, st.pointer.y); ctx.stroke(); ctx.restore();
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
    for (const e of es.edges || []) { connectedSet.add(e.a); connectedSet.add(e.b); }
    let isolatedAlpha = 1;
    const isEndFading = Boolean(es.phase === 'ended' && st.endPauseAt > 0);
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
      const shakeDx = starShakeOffset(s.id, now);
      if (shakeDx) { ctx.save(); ctx.translate(shakeDx, 0); }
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
          isNight: false, selected: false, dim: isDim, now, phase: s.phase || 0
        });
      } else {
        // Soft paper halo behind lit star so converging pencil lines never crowd the face
        ctx.save();
        ctx.fillStyle = isNight ? 'rgba(20, 27, 45, 0.45)' : 'rgba(250, 246, 238, 0.62)';
        ctx.beginPath();
        ctx.arc(sx, s.y, 18.5 * starScale, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        Renderer.drawChubbyStar(ctx, sx, s.y, 16.2 * starScale, {
          mood, isNight, t: now, phase: s.phase || 0, bounceT,
          color: sel ? { r: 248, g: 222, b: 132 } : modeStarColors[s.id % 4]
        });
      }
      if (shakeDx) ctx.restore();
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
      if (fDt >= 0 && fDt < st.finaleFocus.dur) {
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
    if (es.phase !== 'ended' && es.turn !== activeSeat && !isCouple && st.mode !== 'tutorial') {
      const oppCol = getSeatColorForCurrentMode(es.turn || 2).rgb;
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

    // Strict 4-state bottom status & dice button coupling (eliminates stale steps/turn mismatch)
    const isEnded = es.phase === 'ended';
    const isMyTurn = !isEnded && es.turn === activeSeat;
    const isRollPhase = !isEnded && es.phase === 'roll';
    const isDrawPhase = !isEnded && es.phase === 'draw';
    const safeSteps = isDrawPhase ? Math.max(0, Number(es.stepsLeft) || 0) : 0;
    const safeRolled = isDrawPhase ? Math.max(1, Number(es.rolledValue) || safeSteps || 1) : 0;
    const oppName = cleanDisplayNickname(
      getSeatLabel(es.turn, st.mode === 'room' ? (isCouple ? 'TA' : '对手') : '对手'),
      isCouple ? 'TA' : '对手'
    );

    const coachY = layout.coachY;
    const soloRivalNames = ['小猫头鹰', '小狐狸', '小刺猬', '小鹿', '小鲸鱼'];
    const displayOppName = (!isVersus && !isCouple && st.mode !== 'room')
      ? soloRivalNames[((st.stageNum || 1) - 1) % soloRivalNames.length]
      : oppName;
    let coachMsg = '';
    if (isEnded) {
      coachMsg = isCouple ? '星图已温柔绘成' : '本局星图已绘成，正在结算…';
    } else if (isMyTurn && isRollPhase) {
      coachMsg = st.rollingInFlight ? '正在摇步数…' : '轮到你 · 点击下方摇步数';
    } else if (isMyTurn && isDrawPhase) {
      coachMsg = st.selectedStar !== null
        ? `再点一颗亮环星星完成连线 · 剩 ${safeSteps} 步`
        : `轮到你 · 连结两颗星（剩 ${safeSteps} 步）`;
    } else if (!isMyTurn && isRollPhase) {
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
      const turnColHex = getSeatColorForCurrentMode(es.turn || 1).hex;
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

    const orbCanTap = isMyTurn && isRollPhase && !st.rollingInFlight;
    const orbR = layout.orbR || 32;
    const orbCy = layout.orbCy;
    const orbLabelY = layout.orbLabelY;
    const mySeatCol = getSeatColorForCurrentMode(activeSeat);
    const orbPulse = orbCanTap ? (0.5 + 0.5 * Math.sin(now * 0.005)) : 0;
    const orbBreathScale = orbCanTap ? (1 + 0.025 * Math.sin(now * 0.005)) : 1;

    if (orbCanTap) {
      ctx.save();
      const haloRgb = (isVersus || isCouple) ? mySeatCol.rgb : '241, 194, 122';
      const halo = ctx.createRadialGradient(viewW / 2, orbCy, orbR * 0.6, viewW / 2, orbCy, orbR + 13 + orbPulse * 5);
      halo.addColorStop(0, `rgba(${haloRgb}, ${(0.24 + orbPulse * 0.16).toFixed(3)})`);
      halo.addColorStop(1, `rgba(${haloRgb}, 0)`);
      ctx.fillStyle = halo;
      ctx.beginPath(); ctx.arc(viewW / 2, orbCy, orbR + 13 + orbPulse * 5, 0, Math.PI * 2); ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(viewW / 2, orbCy);
    ctx.scale(orbBreathScale, orbBreathScale);
    wxUi.drawWatercolorCircle(ctx, 0, 0, orbR, {
      mode: visualMode,
      accentRgb: (isMyTurn && (isVersus || isCouple)) ? mySeatCol.rgb : null,
      lockedNeutral: !isMyTurn || isEnded,
      disabled: !orbCanTap,
      disabledAlpha: isMyTurn && isDrawPhase ? 0.86 : 0.68
    });

    const innerInk = (!isMyTurn || isEnded)
      ? (isVersus ? 'rgba(232, 236, 244, 0.72)' : 'rgba(84, 76, 68, 0.68)')
      : (isVersus ? '#FFFFFF' : '#3A3530');

    if (isEnded) {
      wxUi.drawDiePips(ctx, 0, -8, 19, 'done', innerInk);
    } else if (isMyTurn && isRollPhase) {
      drawAssetIcon('iconDice', 0, -8, 22, { isNight, color: innerInk });
    } else if (isMyTurn && isDrawPhase) {
      wxUi.drawDiePips(ctx, 0, -8, 19, safeRolled, innerInk);
    } else if (!isMyTurn && isRollPhase) {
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
    } else if (isMyTurn && isRollPhase) {
      orbLabel = st.rollingInFlight ? '摇步中…' : '摇步数';
    } else if (isMyTurn && isDrawPhase) {
      orbLabel = `剩 ${safeSteps} 步`;
    } else if (!isMyTurn && isRollPhase) {
      orbLabel = '对手回合';
    } else {
      orbLabel = `剩 ${safeSteps} 步`;
    }
    ctx.fillText(orbLabel, 0, orbLabelY - orbCy);
    ctx.restore();

    const onOrbTap = () => { if (orbCanTap) applyPlayerAction({ type: 'roll', seat: activeSeat }); };
    hits.addCircle('game_orb', viewW / 2, orbCy, orbR + 4, onOrbTap);

    if (st.dieAnim) {
      wxUi.drawRollingDieOverlay(ctx, boardRect.x + boardRect.w / 2, boardRect.y + boardRect.h * 0.48, st.dieAnim, now, isNight);
      const rollMs = Number(st.dieAnim.rollMs) || 360;
      const settleMs = Number(st.dieAnim.settleMs) || 240;
      const holdMs = Number(st.dieAnim.holdMs) || 340;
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
      const pH = 264;
      const px = Math.round((viewW - pW) / 2);
      const py = Math.round((viewH - pH) / 2);
      wxUi.drawCard(ctx, px, py, pW, pH, { isNight: false, radius: 24, fill: '#FAF9F6' });
      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#2E2A26';
      ctx.font = wxFont.font(20, 500);
      ctx.fillText('暂停观星', viewW / 2, py + 44);
      ctx.restore();

      const btnW = pW - 64, btnX = px + 32;
      wxUi.drawWatercolorBrushPill(ctx, btnX, py + 82, btnW, 44, '继续观星', {
        palette: 'apricot', textColor: '#2E2A26', font: wxFont.font(15.5, 400), seed: 11
      });
      hits.addRect('pause_resume', btnX, py + 82, btnW, 44, () => { audio.select(); st.modal = null; }, 11);

      wxUi.drawWatercolorBrushPill(ctx, btnX, py + 138, btnW, 42, '重新开局', {
        palette: 'cream', textColor: '#4A433C', font: wxFont.font(14.5, 400), seed: 19
      });
      hits.addRect('pause_restart', btnX, py + 138, btnW, 42, () => {
        audio.select(); st.modal = null;
        if (st.mode === 'streak') startStreakMatch({ restart: true });
        else if (st.mode === 'room') roomSocket.rematch(st.roomPresetKey, st.roomKind);
      }, 11);

      ctx.save();
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.fillStyle = '#8A8279';
      ctx.font = wxFont.font(14, 400);
      ctx.fillText('返回首页', viewW / 2, py + 216);
      ctx.restore();
      hits.addRect('pause_home', btnX, py + 196, btnW, 40, () => {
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
      const resNight = isVersusRes;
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

      drawResultPostcard(ctx, info, { x: postX, y: postY, w: postW, h: postH }, {
        now, slideEase, isCoupleRes, isVersusRes, resNight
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
          Renderer.drawWatercolorTriangle(ctx, A, B, C, Renderer.getSeatColorForMode(t.owner || 1, isCoupleRes ? 'couple' : 'solo').rgb, 1, false, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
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
          Renderer.drawChubbyStar(ctx, s.x, s.y, isConn ? 14 : 9, {
            mood: 'idle', isNight: false, t: now, phase: s.phase || 0,
            color: s.id % 3 === 0 ? { r: 244, g: 204, b: 112 } : (s.id % 3 === 1 ? { r: 238, g: 152, b: 132 } : { r: 164, g: 196, b: 176 })
          });
          ctx.restore();
        }
        ctx.restore();
      }

      // Postcard Typography (v3-06: NO.1210 · 折纸船座 / highlight / 2026 · 12 · 10 晴夜手绘)
      const titleY = artY + artH + 34;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#2E2A26';
      ctx.font = wxFont.font(19, 400);
      const mainTitle = isCoupleRes
        ? `${(info.coupleNames && info.coupleNames[0]) || '我'} & ${(info.coupleNames && info.coupleNames[1]) || 'TA'} · 《${info.coupleConstellationName || '心动'}》`
        : isVersusRes
          ? `${info.won ? '胜局' : (info.isDraw ? '平局' : '惜败')} · ${info.myScore != null ? info.myScore : 0} : ${info.oppScore != null ? info.oppScore : 0}`
          : (info.constellationTitle || 'NO.1210 · 折纸船座');
      ctx.fillText(mainTitle, viewW / 2, titleY);

      ctx.fillStyle = '#5C564F';
      ctx.font = wxFont.font(13.5, 400);
      const subLine = isCoupleRes
        ? `今夜星光共鸣 ${info.resonanceCount != null ? info.resonanceCount : (st.coupleResonanceCount || 0)} 次`
        : (info.starWhisper || info.highlightText || '这步双响真漂亮');
      if (typeof wxFlavor.drawSpacedText === 'function') {
        wxFlavor.drawSpacedText(ctx, subLine, viewW / 2, titleY + 28, 1.0);
      } else {
        ctx.fillText(subLine, viewW / 2, titleY + 28);
      }
      // Stage 3: 1-3 star rating on solo result postcard
      if (!isCoupleRes && !isVersusRes && info.starRating > 0) {
        const starStr = '★'.repeat(Math.min(3, info.starRating)) + '☆'.repeat(Math.max(0, 3 - info.starRating));
        ctx.fillStyle = '#D99B48';
        ctx.font = wxFont.font(13, 500);
        ctx.fillText(starStr, viewW / 2, titleY + 50);
      }

      ctx.fillStyle = '#8A8279';
      ctx.font = wxFont.font(11.5, 400);
      const d = new Date();
      const defaultPlaque = `${d.getFullYear()} · ${String(d.getMonth() + 1).padStart(2, '0')} · ${String(d.getDate()).padStart(2, '0')}  晴夜手绘`;
      ctx.fillText(info.galleryPlaque || defaultPlaque, viewW / 2, postY + postH - 34);

      // Primary watercolor brushstroke capsule: 「再来一局」 (in-place rematch!)
      const btnW = Math.min(204, viewW - 110);
      const btnH = 46;
      const btnX = Math.round((viewW - btnW) / 2);
      const btnY = postY + postH + 32;
      wxUi.drawWatercolorBrushPill(ctx, btnX, btnY, btnW, btnH, '再来一局', {
        palette: isCoupleRes ? 'rose' : 'apricot',
        textColor: '#2E2A26',
        font: wxFont.font(17, 400),
        seed: 23
      });
      hits.addRect('res_next', btnX, btnY, btnW, btnH, () => {
        audio.select();
        st.modal = null;
        if (st.mode === 'room') {
          roomSocket.rematch(st.roomPresetKey, st.roomKind);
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
        trackEvent('save_postcard_click', { mode: st.mode });
        saveResultPostcardToAlbum(info);
      }, 11);

      ctx.restore();
      return;
    }
    if (st.modal === 'leaderboard') {
      const topPad = Math.max(safeTop + 26, 48);
      const botPad = Math.max(safeBottom + 32, 42);
      const inkMain = '#2E2A26';
      const inkMuted = '#7E756B';

      // Header: Left bare '<' back arrow, Center '星光榜' + hand-drawn crown (v3-07)
      drawAssetIcon('iconBack', 28, topPad + 16, 22, { isNight: false, color: inkMain });
      hits.addCircle('lb_close', 28, topPad + 16, 26, () => { audio.select(); st.modal = null; }, 11);

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(26, 400);
      ctx.fillText('星光榜', viewW / 2 - 14, topPad + 16);
      drawAssetIcon('iconRank', viewW / 2 + 44, topPad + 14, 26, { isNight: false, color: inkMain });
      ctx.restore();

      // Subtle minimal tab strip (今夜榜 / 银河周榜 / 好友榜)
      const lbTabs = [
        { k: 'daily', l: '今夜榜' },
        { k: 'weekly', l: '银河周榜' },
        { k: 'friends', l: '好友榜' }
      ];
      const tabY = topPad + 54;
      const tabW = 74;
      const tabGap = 10;
      const tabStartX = Math.round((viewW - (tabW * 3 + tabGap * 2)) / 2);
      lbTabs.forEach((tb, idx) => {
        const bx = tabStartX + idx * (tabW + tabGap);
        const active = st.lbType === tb.k;
        wxUi.drawPill(ctx, bx, tabY, tabW, 28, tb.l, {
          isNight: false,
          radius: 14,
          fill: active ? 'rgba(245, 201, 142, 0.45)' : 'transparent',
          textColor: active ? inkMain : inkMuted,
          font: wxFont.font(12.5, active ? 500 : 400)
        });
        hits.addRect(`lb_tab_${tb.k}`, bx, tabY - 4, tabW, 36, () => { audio.select(); openLeaderboardModal(tb.k); }, 11);
      });

      const listTop = tabY + 46;
      const rowW = Math.min(316, viewW - 52);
      const rowX = Math.round((viewW - rowW) / 2);
      const rowH = 50;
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
              openCtx.postMessage({ type: 'render', width: rowW, height: listH, isNight: false });
            }
            ctx.drawImage(openCtx.canvas, rowX, listTop, rowW, listH);
          }
        } catch (_) {}
      } else {
        const rows = (st.lbData && Array.isArray(st.lbData.top)) ? st.lbData.top : [];
        if (!rows.length) {
          const emptyCy = listTop + Math.min(132, listH * 0.42);
          drawTelescopeEmptyIllustration(ctx, viewW / 2, emptyCy - 24, now);
          ctx.save();
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = inkMuted;
          ctx.font = wxFont.font(13.5, 400);
          ctx.fillText(st.lbType === 'friends' ? '还没有好友上榜，邀请 TA 一起观星吧' : '今夜榜单虚位以待，去点亮第一颗星吧', viewW / 2, emptyCy + 34);
          ctx.restore();

          const goW = 166;
          const goH = 38;
          const goX = Math.round((viewW - goW) / 2);
          const goY = emptyCy + 56;
          wxUi.drawWatercolorBrushPill(ctx, goX, goY, goW, goH, '去点亮第一颗星', {
            palette: 'apricot',
            textColor: '#3A3026',
            font: wxFont.font(13.5, 500),
            seed: 53
          });
          hits.addRect('lb_go_play', goX - 4, goY - 3, goW + 8, 44, () => {
            audio.select();
            st.modal = null;
            startStreakMatch({ restart: false });
          }, 11);
        } else {
          const medalColors = [
            { r: 244, g: 204, b: 98 },
            { r: 202, g: 208, b: 214 },
            { r: 238, g: 158, b: 136 }
          ];
          const maxRows = Math.min(6, Math.floor((listH + rowGap) / (rowH + rowGap)));
          rows.slice(0, Math.max(5, maxRows)).forEach((r, idx) => {
            const ry = listTop + idx * (rowH + rowGap);
            wxUi.drawWatercolorBrushPill(ctx, rowX, ry, rowW, rowH, '', {
              palette: 'cream',
              seed: 31 + idx * 7
            });
            ctx.save();
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = inkMain;
            ctx.font = wxFont.font(17, 400);
            ctx.fillText(String(r.rank || (idx + 1)), rowX + 20, ry + rowH / 2 + 0.5);

            if (idx < 3) {
              Renderer.drawChubbyStar(ctx, rowX + 50, ry + rowH / 2, 10, {
                mood: 'idle', isNight: false, t: now, phase: idx, color: medalColors[idx]
              });
            }

            ctx.fillStyle = r.userId === st.userId ? '#A86234' : inkMain;
            ctx.font = wxFont.font(16.5, 400);
            ctx.fillText(String(r.nickname || '星旅人').slice(0, 10), rowX + 74, ry + rowH / 2 + 0.5);

            ctx.textAlign = 'right';
            ctx.fillStyle = inkMain;
            ctx.font = wxFont.font(17, 400);
            ctx.fillText(String(r.score || 0), rowX + rowW - 20, ry + rowH / 2 + 0.5);
            ctx.restore();
          });
        }
      }

      // Bottom sticky warm apricot watercolor pill: 我的排名 · 第 X 名 · Y 分 (v3-07)
      const me = (st.lbData && st.lbData.me) || { rank: -1, bestScore: 0 };
      const myRankLabel = st.lbType === 'friends'
        ? '邀请好友同榜比拼'
        : (me.rank > 0 ? `我的排名 · 第 ${me.rank} 名 · ${me.bestScore} 分` : `观星昵称 · ${st.nickname}（点此修改）`);
      const footW = Math.min(290, viewW - 64);
      const footH = 46;
      const footX = Math.round((viewW - footW) / 2);
      const footY = viewH - botPad - footH;

      wxUi.drawWatercolorBrushPill(ctx, footX, footY, footW, footH, myRankLabel, {
        palette: 'apricot',
        textColor: '#2E2A26',
        font: wxFont.font(15, 400),
        seed: 47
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
        if (useWxNick) desiredWxAuthRect = { left: footX, top: footY, width: footW, height: footH };
      }
      return;
    }

    if (st.modal === 'collection') {
      const topPad = Math.max(safeTop + 26, 48);
      const botPad = Math.max(safeBottom + 28, 36);
      const inkMain = '#2E2A26';
      const inkMuted = '#7E756B';
      const activeTab = st.colTab === 'journal' ? 'journal' : 'gallery';

      // Header: Left bare '<', Center '观星手账'
      drawAssetIcon('iconBack', 28, topPad + 16, 22, { isNight: false, color: inkMain });
      hits.addCircle('col_close', 28, topPad + 16, 26, () => { audio.select(); st.modal = null; }, 11);

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(24, 400);
      ctx.fillText('观星手账', viewW / 2, topPad + 14);
      ctx.restore();

      // Top lightweight borderless dual-tab strip: 「星空画集」 / 「我的手账」
      const tabY = topPad + 52;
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
        ctx.fillStyle = isAct ? inkMain : inkMuted;
        ctx.font = wxFont.font(14.5, isAct ? 500 : 400);
        ctx.fillText(tb.label, tb.x, tabY);
        if (isAct) {
          wxUi.roundRectPath(ctx, tb.x - 14, tabY + 13, 28, 2.2, 1.1);
          ctx.fillStyle = '#B89364';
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

      // Shared center postcard frame geometry
      const cardShowW = Math.min(276, viewW - 92);
      const cardShowH = Math.min(254, Math.max(206, Math.round(viewH * 0.305)));
      const cardShowX = Math.round((viewW - cardShowW) / 2);
      const cardShowY = Math.max(tabY + 34, Math.round(viewH * 0.44 - cardShowH / 2));

      const drawPostcardBase = () => {
        ctx.save();
        ctx.fillStyle = 'rgba(92, 82, 70, 0.12)';
        ctx.fillRect(cardShowX + 2, cardShowY + 10, cardShowW, cardShowH);
        ctx.fillStyle = 'rgba(92, 82, 70, 0.05)';
        ctx.fillRect(cardShowX, cardShowY + 4, cardShowW, cardShowH);
        ctx.fillStyle = '#FAF9F6';
        ctx.fillRect(cardShowX, cardShowY, cardShowW, cardShowH);
        ctx.restore();
      };

      const arrowY = cardShowY + cardShowH / 2;
      const drawChevron = (ax, dir) => {
        ctx.save();
        ctx.strokeStyle = '#9C948A';
        ctx.lineWidth = 1.6;
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(ax - dir * 4, arrowY - 8);
        ctx.lineTo(ax + dir * 4, arrowY);
        ctx.lineTo(ax - dir * 4, arrowY + 8);
        ctx.stroke();
        ctx.restore();
      };
      const leftAx = Math.max(22, cardShowX - 24);
      const rightAx = Math.min(viewW - 22, cardShowX + cardShowW + 24);

      if (activeTab === 'journal') {
        const entries = Array.isArray(st.journalEntries) ? st.journalEntries : [];
        drawPostcardBase();

        if (entries.length === 0) {
          ctx.save();
          wxUi.drawDashedStar(ctx, viewW / 2, cardShowY + cardShowH * 0.40, 26, false, '');
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillStyle = inkMain;
          ctx.font = wxFont.font(15, 400);
          ctx.fillText('还没有夹进手账的星图', viewW / 2, cardShowY + cardShowH * 0.66);
          ctx.fillStyle = inkMuted;
          ctx.font = wxFont.font(12, 400);
          ctx.fillText('对局结算时点「夹进手账」即可收藏', viewW / 2, cardShowY + cardShowH * 0.80);
          ctx.restore();

          const goW = Math.min(206, viewW - 110);
          const goH = 46;
          const goX = Math.round((viewW - goW) / 2);
          const goY = viewH - botPad - goH - 18;
          wxUi.drawWatercolorBrushPill(ctx, goX, goY, goW, goH, '去星空画集逛逛', {
            palette: 'apricot',
            textColor: '#2E2A26',
            font: wxFont.font(15.5, 400),
            seed: 53
          });
          hits.addRect('col_go_gallery', goX, goY, goW, goH, () => {
            audio.select();
            st.colTab = 'gallery';
          }, 11);
          return;
        }

        const jIdx = ((st.journalIdx || 0) % entries.length + entries.length) % entries.length;
        const entry = entries[jIdx];
        const artBox = { x: cardShowX + 18, y: cardShowY + 16, w: cardShowW - 36, h: cardShowH - 76 };

        ctx.save();
        ctx.fillStyle = '#F6F2E9';
        ctx.fillRect(artBox.x, artBox.y, artBox.w, artBox.h);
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
            Renderer.drawWatercolorTriangle(ctx, A, B, C, colRgb, 1, false, (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53, washImg);
          }
          for (const e of art.edges || []) {
            const A = art.stars[e.a], B = art.stars[e.b];
            if (!A || !B) continue;
            const colRgb = Renderer.getSeatColorForMode(e.owner || 1, entry.mode === 'couple' ? 'couple' : 'solo').rgb;
            Renderer.drawPencilLine(ctx, A, B, `rgba(${colRgb}, 0.88)`, 1, (e.a + 1) * 31 + (e.b + 1) * 17, 2.2);
          }
          for (const s of art.stars) {
            ctx.fillStyle = '#4A433C';
            ctx.beginPath(); ctx.arc(s.x, s.y, 3.2, 0, Math.PI * 2); ctx.fill();
          }
          ctx.restore();
        }
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = inkMain;
        ctx.font = wxFont.font(15.5, 400);
        ctx.fillText(String(entry.title || '观星明信片').slice(0, 16), viewW / 2, cardShowY + cardShowH - 40);
        ctx.fillStyle = inkMuted;
        ctx.font = wxFont.font(11.5, 400);
        ctx.fillText(String(entry.plaque || `手账第 ${jIdx + 1} 页`).slice(0, 26), viewW / 2, cardShowY + cardShowH - 18);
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
            ctx.fillStyle = i === (jIdx % showDots) ? '#8A8279' : 'rgba(138, 130, 121, 0.34)';
            ctx.beginPath();
            ctx.arc(dotsStartX + i * dotGap, dotsY, i === (jIdx % showDots) ? 3.5 : 3, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
          }
        }

        const saveW = Math.min(212, viewW - 104);
        const saveH = 48;
        const saveX = Math.round((viewW - saveW) / 2);
        const saveY = viewH - botPad - saveH - 18;
        wxUi.drawWatercolorBrushPill(ctx, saveX, saveY, saveW, saveH, '    保存这张星图', {
          palette: 'apricot',
          textColor: '#2E2A26',
          font: wxFont.font(16, 400),
          seed: 53
        });
        drawAssetIcon('iconSave', saveX + saveW / 2 - 58, saveY + saveH / 2, 20, { isNight: false, color: '#2E2A26' });
        hits.addRect('col_journal_save', saveX, saveY, saveW, saveH, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'journal', entry });
        }, 11);
        return;
      }

      // Tab 1: 「星空画集」 — 6 watercolor constellation themes
      const themes = CollectionCatalog.COLLECTION_THEMES || [];
      let curIdx = themes.findIndex((t) => t.id === st.colThemeId);
      if (curIdx < 0) curIdx = 0;
      const theme = themes[curIdx] || CollectionCatalog.getThemeById(st.colThemeId);
      const col = st.collection || { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} };
      const lit = (col.litByTheme && col.litByTheme[theme.id]) || [];
      const litSet = new Set(lit);
      const stardust = Math.max(0, Number(col.stardust) || 0);
      const isFullLit = lit.length >= 24;
      const isSelected = col.selectedTheme === theme.id;

      drawPostcardBase();

      // Artwork / constellation inside postcard
      colCanvasBox = { x: cardShowX + 18, y: cardShowY + 16, w: cardShowW - 36, h: cardShowH - 76 };
      drawThemeBackdrop(ctx, colCanvasBox, theme, false, { radius: 8, imgAlpha: 0.88, washAlpha: 0.34, border: false });

      for (const [ia, ib] of theme.lines || []) {
        const A = theme.stars[ia], B = theme.stars[ib];
        if (!A || !B) continue;
        const bothLit = litSet.has(ia) && litSet.has(ib);
        ctx.save();
        ctx.strokeStyle = bothLit ? (theme.accentHex || '#C9985A') : 'rgba(120,114,106,0.24)';
        ctx.lineWidth = bothLit ? 1.5 : 1;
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
        ctx.save();
        if (isLit) {
          ctx.fillStyle = theme.accentHex || '#E0A854';
          ctx.beginPath(); ctx.arc(sx, sy, 4.2, 0, Math.PI * 2); ctx.fill();
        } else {
          ctx.strokeStyle = 'rgba(120,114,106,0.42)';
          ctx.beginPath(); ctx.arc(sx, sy, 3.8, 0, Math.PI * 2); ctx.stroke();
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

      // Postcard title & star progress below artwork
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = inkMain;
      ctx.font = wxFont.font(15.5, 400);
      ctx.fillText(`NO.${String(1201 + curIdx).padStart(4, '0')} · ${theme.title}`, viewW / 2, cardShowY + cardShowH - 40);
      ctx.fillStyle = inkMuted;
      ctx.font = wxFont.font(11.5, 400);
      ctx.fillText(`已点亮 ${lit.length} / 24 颗星 · 星尘 ${stardust}`, viewW / 2, cardShowY + cardShowH - 18);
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

      // Pagination dots centered below postcard
      const dotsY = cardShowY + cardShowH + 22;
      const dotGap = 14;
      const dotsStartX = viewW / 2 - ((themes.length - 1) * dotGap) / 2;
      for (let i = 0; i < themes.length; i++) {
        ctx.save();
        ctx.fillStyle = i === curIdx ? '#8A8279' : 'rgba(138, 130, 121, 0.34)';
        ctx.beginPath();
        ctx.arc(dotsStartX + i * dotGap, dotsY, i === curIdx ? 3.5 : 3, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
      }

      // Smart bottom action area
      const priW = Math.min(232, viewW - 88);
      const priH = 48;
      const priX = Math.round((viewW - priW) / 2);
      const priY = viewH - botPad - priH - 42;

      if (!isFullLit) {
        const hasDust = stardust >= 1;
        wxUi.drawWatercolorBrushPill(ctx, priX, priY, priW, priH, '消耗星尘点亮一颗星', {
          palette: 'apricot',
          textColor: '#2E2A26',
          disabled: !hasDust,
          disabledAlpha: 0.56,
          font: wxFont.font(15.5, 400),
          seed: 53
        });
        hits.addRect('col_primary_action', priX, priY, priW, priH, () => {
          audio.select();
          lightNextStarInTheme(theme);
        }, 11);
      } else if (isSelected) {
        wxUi.drawWatercolorBrushPill(ctx, priX, priY, priW, priH, '正在使用中 ✓', {
          palette: 'cream',
          textColor: '#7E756B',
          font: wxFont.font(15.5, 400),
          seed: 53
        });
        hits.addRect('col_primary_action', priX, priY, priW, priH, () => {
          audio.select();
          showToast(`当前正在使用《${theme.title}》星空主题`);
        }, 11);
      } else {
        wxUi.drawWatercolorBrushPill(ctx, priX, priY, priW, priH, '设为当前主题', {
          palette: 'gold',
          textColor: '#2E2A26',
          font: wxFont.font(15.5, 400),
          seed: 53
        });
        hits.addRect('col_primary_action', priX, priY, priW, priH, () => {
          audio.select();
          applySelectedTheme(theme);
        }, 11);
      }

      // Secondary light text links below primary CTA (zero cluttered borders)
      const subLinkY = priY + priH + 24;
      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = wxFont.font(13, 400);

      if (!isFullLit && lit.length > 0 && !isSelected) {
        const leftX = viewW / 2 - 58;
        const rightX = viewW / 2 + 58;
        ctx.fillStyle = inkMuted;
        ctx.fillText('保存这张星图', leftX, subLinkY);
        ctx.fillStyle = 'rgba(126, 117, 107, 0.45)';
        ctx.fillText('·', viewW / 2, subLinkY);
        ctx.fillStyle = '#8F6A3E';
        ctx.fillText('设为当前主题', rightX, subLinkY);

        hits.addRect('col_save_album', leftX - 48, subLinkY - 16, 96, 32, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'gallery', theme, litSet });
        }, 11);
        hits.addRect('col_set_theme_sub', rightX - 48, subLinkY - 16, 96, 32, () => {
          audio.select();
          applySelectedTheme(theme);
        }, 11);
      } else if (!isFullLit && isSelected) {
        const leftX = viewW / 2 - 54;
        const rightX = viewW / 2 + 54;
        ctx.fillStyle = inkMuted;
        ctx.fillText('保存这张星图', leftX, subLinkY);
        ctx.fillStyle = 'rgba(126, 117, 107, 0.45)';
        ctx.fillText('·', viewW / 2, subLinkY);
        ctx.fillStyle = '#9C948A';
        ctx.fillText('正在使用中 ✓', rightX, subLinkY);

        hits.addRect('col_save_album', leftX - 48, subLinkY - 16, 96, 32, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'gallery', theme, litSet });
        }, 11);
      } else {
        ctx.fillStyle = inkMuted;
        ctx.fillText('保存这张星图', viewW / 2, subLinkY);
        hits.addRect('col_save_album', viewW / 2 - 58, subLinkY - 16, 116, 32, () => {
          audio.select();
          saveCollectionPosterToAlbum({ kind: 'gallery', theme, litSet });
        }, 11);
        if (!isFullLit && lit.length === 0) {
          ctx.fillStyle = 'rgba(138, 129, 122, 0.72)';
          ctx.font = wxFont.font(11, 400);
          ctx.fillText('点亮 1 颗星即可试用，满 24 颗永久激活主题', viewW / 2, subLinkY + 20);
        }
      }
      ctx.restore();
      return;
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
      ctx.font = wxFont.font(21, 400);
      ctx.fillText('双人房间', viewW / 2, topPad + 16);
      ctx.textAlign = 'right';
      ctx.fillStyle = roomNight ? '#D4C8AE' : '#8D727B';
      ctx.font = wxFont.font(13.5, 400);
      ctx.fillText(`房号 ${st.roomCode || '----'}`, viewW - 22, topPad + 16);
      ctx.restore();

      if (st.roomExpired) {
        hits.addCircle('room_close', 28, topPad + 16, 26, () => { audio.select(); exitRoomModal(); }, 11);
        const expCardH = 240, expY = Math.round((viewH - expCardH) / 2);
        wxUi.drawGlowCard(ctx, cx + 12, expY, cardW - 24, expCardH, { mode: visualMode, radius: 22 });
        wxUi.drawDashedStar(ctx, viewW / 2, expY + 56, 28, roomNight, '');
        ctx.save(); ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillStyle = inkMain; ctx.font = wxFont.font(15.5, 500);
        ctx.fillText(st.roomExpired.message || '该星图房间已过期或已关闭', viewW / 2, expY + 112);
        ctx.fillStyle = inkMuted; ctx.font = wxFont.font(12, 400);
        ctx.fillText('可以新建一间双人房，再邀请好友加入', viewW / 2, expY + 138);
        ctx.restore();
        wxUi.drawWatercolorBrushPill(ctx, cx + 32, expY + 166, cardW - 64, 44, '创建新房间', {
          palette: isCoupleRoom ? 'rose' : 'gold', textColor: '#2E2A26', font: wxFont.font(15, 400), seed: 17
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
          showToast('仅房主可切换模式与星图');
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

      // Top 2 borderless translucent switcher capsules (1:1 v3-05)
      const capFill = roomNight ? 'rgba(255, 250, 238, 0.10)' : 'rgba(130, 100, 108, 0.09)';
      const activePillFill = roomNight ? 'rgba(255, 250, 238, 0.18)' : 'rgba(228, 132, 139, 0.24)';
      const activeTextCol = roomNight ? '#FFFFFF' : '#4A363D';
      const capH = 34;
      const capW = Math.min(258, viewW - 76);
      const capX = Math.round((viewW - capW) / 2);

      // Row 1: 模式 · 纯圆角分段轨道（无生硬斜杠）
      const row1Y = topPad + 54;
      wxUi.roundRectPath(ctx, capX, row1Y, capW, capH, capH / 2);
      ctx.fillStyle = capFill;
      ctx.fill();

      ctx.save();
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = inkMuted;
      ctx.font = wxFont.font(12.5, 400);
      ctx.fillText('模式', capX + 16, row1Y + capH / 2 + 0.5);

      const seg1TrackX = capX + 54;
      const seg1TrackW = capW - 60;
      const mW = Math.floor((seg1TrackW - 4) / 2);
      const m1X = seg1TrackX + 2;
      const m2X = m1X + mW;
      if (activeMode === 'versus') {
        wxUi.roundRectPath(ctx, m1X, row1Y + 4, mW, capH - 8, (capH - 8) / 2);
        ctx.fillStyle = activePillFill;
        ctx.fill();
      } else {
        wxUi.roundRectPath(ctx, m2X, row1Y + 4, mW, capH - 8, (capH - 8) / 2);
        ctx.fillStyle = activePillFill;
        ctx.fill();
      }
      ctx.textAlign = 'center';
      ctx.fillStyle = activeMode === 'versus' ? activeTextCol : inkMuted;
      ctx.font = wxFont.font(13, activeMode === 'versus' ? 500 : 400);
      ctx.fillText('普通对战', m1X + mW / 2, row1Y + capH / 2 + 0.5);
      ctx.fillStyle = activeMode === 'couple' ? activeTextCol : inkMuted;
      ctx.font = wxFont.font(13, activeMode === 'couple' ? 500 : 400);
      ctx.fillText('恋人模式', m2X + mW / 2, row1Y + capH / 2 + 0.5);
      ctx.restore();

      hits.addRect('room_mode_versus', m1X - 2, row1Y - 2, mW + 4, capH + 4, () => {
        applyRoomSwitch({ roomMode: 'versus', presetKey: activePreset });
      }, 11);
      hits.addRect('room_mode_couple', m2X - 2, row1Y - 2, mW + 4, capH + 4, () => {
        // Switching to 恋人模式 auto-recommends 心动 (couple_heart), while still allowing manual switching
        applyRoomSwitch({ roomMode: 'couple', presetKey: 'couple_heart' });
      }, 11);

      // Row 2: 星图 · 纯圆角三段轨道（无生硬斜杠）
      const row2Y = row1Y + capH + 12;
      wxUi.roundRectPath(ctx, capX, row2Y, capW, capH, capH / 2);
      ctx.fillStyle = capFill;
      ctx.fill();

      ctx.save();
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillStyle = inkMuted;
      ctx.font = wxFont.font(12.5, 400);
      ctx.fillText('星图', capX + 16, row2Y + capH / 2 + 0.5);

      const seg2TrackX = capX + 54;
      const seg2TrackW = capW - 60;
      const pSegW = Math.floor((seg2TrackW - 4) / 3);
      const presetOpts = [
        { key: 'classic', label: '经典', x: seg2TrackX + 2, w: pSegW },
        { key: 'couple_heart', label: '心动', x: seg2TrackX + 2 + pSegW, w: pSegW },
        { key: 'couple_moon', label: '弯月', x: seg2TrackX + 2 + pSegW * 2, w: pSegW }
      ];
      presetOpts.forEach((opt) => {
        const sel = activePreset === opt.key;
        if (sel) {
          wxUi.roundRectPath(ctx, opt.x, row2Y + 4, opt.w, capH - 8, (capH - 8) / 2);
          ctx.fillStyle = activePillFill;
          ctx.fill();
        }
        ctx.textAlign = 'center';
        ctx.fillStyle = sel ? activeTextCol : inkMuted;
        ctx.font = wxFont.font(13, sel ? 500 : 400);
        ctx.fillText(opt.label, opt.x + opt.w / 2, row2Y + capH / 2 + 0.5);
        hits.addRect(`room_preset_${opt.key}`, opt.x - 2, row2Y - 2, opt.w + 4, capH + 4, () => {
          applyRoomSwitch({ presetKey: opt.key });
        }, 11);
      });
      ctx.restore();

      const seatColors = isCoupleRoom
        ? [{ r: 238, g: 146, b: 144 }, { r: 174, g: 152, b: 208 }]
        : [{ r: 242, g: 132, b: 118 }, { r: 96, g: 210, b: 204 }];
      const roomSeats = (st.roomData && Array.isArray(st.roomData.seats)) ? st.roomData.seats : null;
      const slots = [0, 1].map((idx) => {
        if (roomSeats && roomSeats[idx]) {
          const s = roomSeats[idx];
          if (s.type !== 'human' && s.type !== 'ai') return { occupied: false, seat: idx + 1 };
          const isSlotHost = st.roomData.hostSeat === s.seat;
          return { occupied: true, host: isSlotHost, name: String(s.name || (s.type === 'ai' ? 'AI' : `星旅人${s.seat}`)).slice(0, 8), tag: isSlotHost ? '房主' : '', color: seatColors[idx] };
        }
        if (idx === 0) return { occupied: true, host: true, name: (st.nickname || '星旅人').slice(0, 8), tag: '房主', color: seatColors[0] };
        return { occupied: false, seat: 2 };
      });

      const hasInvitedAny = Boolean(st.invitedSeats && Object.keys(st.invitedSeats).some((k) => st.invitedSeats[k]));
      const hasOtherPlayers = slots.some((s, i) => s.occupied && (i + 1) !== mySeatNum);
      hits.addCircle('room_close', 28, topPad + 16, 26, () => {
        audio.select();
        if ((hasInvitedAny || hasOtherPlayers) && wxEnv && typeof wxEnv.showModal === 'function') {
          wxEnv.showModal({
            title: '退出房间', content: '离开后当前房间将关闭，刚才发出的邀请会失效，确定退出吗？',
            confirmText: '确定退出', cancelText: '继续等待',
            success: (res) => { if (res && res.confirm) exitRoomModal(); }
          });
          return;
        }
        exitRoomModal();
      }, 11);

      // Center large whitespace: 2 symmetrical floating star seats + stardust connection line
      const starMidY = Math.round(viewH * 0.475);
      const seatOffsetX = Math.min(86, Math.round(viewW * 0.23));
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
          Renderer.drawChubbyStar(ctx, starCx, starCy, 34, { mood: 'happy', isNight: roomNight, t: now, phase: idx * 1.1, color: slot.color });

          if (slot.host) {
            // Generous 40x22 badge with vertical padding & exact middle baseline (prevents 「房主」 clipping)
            const badgeX = starCx + 14;
            const badgeY = starCy - 45;
            const badgeW = 40;
            const badgeH = 22;
            wxUi.roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 8);
            ctx.fillStyle = '#9BC2A2';
            ctx.fill();
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillStyle = '#243026';
            ctx.font = wxFont.font(10.5, 500);
            ctx.fillText('房主', badgeX + badgeW / 2, badgeY + badgeH / 2 + 0.5);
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
            ctx.fillText('轻触设置昵称', starCx, starCy + 78);
          }
          if (isMySlot) {
            hits.addRect(`room_my_nick_${idx}`, starCx - 58, starCy - 46, 116, 134, handleNicknameEditTap, 11);
            if (needWxNick) desiredWxAuthRect = { left: starCx - 58, top: starCy - 46, width: 116, height: 134 };
          }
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
            showToast(`已生成房间 #${code} 微信邀请`);
          }, 11);
        }
        ctx.restore();
      });

      // Bottom buttons (1:1 v3-05): 「开始对战」 + side-by-side 「输入房号」「微信邀请」
      const btnW = Math.min(248, viewW - 76);
      const btnX = Math.round((viewW - btnW) / 2);
      const subH = 42;
      const subY = viewH - botPad - subH;
      const startH = 50;
      const startY = subY - 18 - startH;

      const playerCount = slots.filter((s) => s.occupied).length;
      const canHostStart = isHost && playerCount >= 2;
      if (canHostStart) {
        wxUi.drawWatercolorBrushPill(ctx, btnX, startY, btnW, startH, '开始对战', {
          palette: isCoupleRoom ? 'rose' : 'gold',
          textColor: '#241F1A',
          font: wxFont.font(18, 500),
          seed: 41
        });
      } else {
        // Soft translucent outlined waiting capsule (no muddy brown disabled block!)
        const waitLabel = playerCount < 2 ? '等待好友入座…' : '等待房主开始…';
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
      }
      hits.addRect('room_start', btnX, startY, btnW, startH, () => {
        audio.select();
        if (playerCount < 2) { showToast('等待好友加入房间后再开始'); return; }
        if (!isHost) { showToast('等待房主点击开始对战'); return; }
        if (st.roomData && roomSocket.isConnected()) {
          roomSocket.startMatch(null, activePreset, activeMode);
        } else {
          showToast('联机通道连接中，请稍候重试');
        }
      }, 11);

      const halfGap = 14;
      const halfW = (btnW - halfGap) / 2;
      const subPalette = roomNight ? 'mutedDark' : 'mutedLight';
      wxUi.drawWatercolorBrushPill(ctx, btnX, subY, halfW, subH, '输入房号', {
        palette: subPalette,
        textColor: roomNight ? '#EAE2D0' : '#4A363D',
        font: wxFont.font(14.5, 400),
        seed: 57
      });
      hits.addRect('room_join_code', btnX, subY, halfW, subH, () => { audio.select(); handleJoinRoomByCodeTap(); }, 11);

      const shareX = btnX + halfW + halfGap;
      wxUi.drawWatercolorBrushPill(ctx, shareX, subY, halfW, subH, '微信邀请', {
        palette: subPalette,
        textColor: roomNight ? '#EAE2D0' : '#4A363D',
        font: wxFont.font(14.5, 400),
        seed: 63
      });
      hits.addRect('room_share', shareX, subY, halfW, subH, () => {
        audio.select();
        if (!st.invitedSeats) st.invitedSeats = {};
        if (!slots[1].occupied) st.invitedSeats[1] = true;
        const code = String(st.roomCode || '6600');
        wxShare.shareChallenge({ roomCode: code, seed: Number(code) || 6600, score: 0, name: st.nickname, stageIdx: st.selectedStageIdx });
        showToast(`已拉起房间 #${code} 微信邀请`);
      }, 11);
    }
  }

  // 单人 AI 微气泡:位于对手名下方留白,纯绘制、不注册点击区
  function drawAiBubble(now, stripY) {
    if (!isSoloAiMode() || st.modal) return;
    if (st.toast && now < st.toast.until) return;
    const b = aiChatter.active(now);
    if (!b) return;
    ctx.save();
    ctx.font = wxFont.font(11, 400);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const w = Math.ceil(ctx.measureText(b.text).width) + 18;
    const h = 20;
    const x = viewW - 20 - w;
    const y = stripY + 33;
    ctx.globalAlpha = b.alpha;
    ctx.fillStyle = 'rgba(253, 248, 238, 0.82)';
    wxUi.roundRectPath(ctx, x, y, w, h, 10);
    ctx.fill();
    ctx.strokeStyle = 'rgba(196, 182, 162, 0.5)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = '#6E665D';
    ctx.fillText(b.text, x + w / 2, y + h / 2 + 0.5);
    ctx.restore();
  }

  // 对战星夜:顶部留白带内划过一道极细银白流星(约 0.7 秒)
  function drawMeteor(now, layout) {
    const m = meteors.update(now);
    if (!m) return;
    const p = Math.max(0, Math.min(1, (now - m.born) / meteors.lifeMs));
    const sx = viewW * 0.35 + m.r1 * viewW * 0.55;
    const sy = layout.menuBottom + 4 + m.r2 * 8;
    const dx = -92;
    const dy = 34;
    const e = 1 - Math.pow(1 - p, 2);
    const hx = sx + dx * e;
    const hy = sy + dy * e;
    const len = Math.hypot(dx, dy);
    const tx = hx - (dx / len) * 48;
    const ty = hy - (dy / len) * 48;
    const a = Math.sin(Math.PI * p) * 0.5;
    const g = ctx.createLinearGradient(tx, ty, hx, hy);
    g.addColorStop(0, 'rgba(236, 241, 255, 0)');
    g.addColorStop(1, `rgba(236, 241, 255, ${a.toFixed(3)})`);
    ctx.save();
    ctx.strokeStyle = g;
    ctx.lineWidth = 1.2;
    ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(hx, hy); ctx.stroke();
    ctx.restore();
  }

  function haptic(level) {
    try {
      if (wxEnv && typeof wxEnv.vibrateShort === 'function') wxEnv.vibrateShort({ type: level });
      else if (Adapter) Adapter.vibrate(level, wxEnv);
    } catch (_) {}
  }

  function starShakeOffset(id, now) {
    const sh = st.shake;
    if (!sh || sh.id !== id) return 0;
    const t = (now - sh.born) / 220;
    if (t >= 1 || t < 0) { if (t >= 1) st.shake = null; return 0; }
    return Math.sin(t * Math.PI * 4) * 2.5 * (1 - t);
  }

  // 灵光一闪:候选连线若能直接围成三角形,返回 true(结果按 选中星+回合边数 缓存)
  let hintCache = { key: '', map: {} };
  function formsTriangleHint(es, from, to) {
    if (!Engine || typeof Engine.findNewTriangles !== 'function') return false;
    const key = from + ':' + (es.edges ? es.edges.length : 0);
    if (hintCache.key !== key) hintCache = { key, map: {} };
    if (hintCache.map[to] === undefined) {
      let ok = false;
      try { ok = Engine.findNewTriangles(es, from, to).length > 0; } catch (_) {}
      hintCache.map[to] = ok;
    }
    return hintCache.map[to];
  }

  function drawInsightGlow(c, x, y, now) {
    const pulse = 0.5 + 0.5 * Math.sin(now / 380);
    const r = 26 + pulse * 3;
    const g = c.createRadialGradient(x, y, 4, x, y, r);
    g.addColorStop(0, 'rgba(255, 226, 150, ' + (0.34 + pulse * 0.1) + ')');
    g.addColorStop(1, 'rgba(255, 226, 150, 0)');
    c.save();
    c.fillStyle = g;
    c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2); c.fill();
    c.restore();
  }

  // 200ms 柔和转场:页面键变化时,同色系薄幕从高不透明度淡出(过期自动清除,不会卡死)
  const TRANSITION_MS = 200;
  let transKey = null;
  let transStart = 0;
  function transitionKey() {
    return st.screen + '|' + (typeof st.modal === 'string' ? st.modal : (st.modal ? 'x' : ''));
  }
  function updateTransition(now) {
    const key = transitionKey();
    if (transKey === null) { transKey = key; return; }
    if (key !== transKey) {
      const involvesPause = key.endsWith('|pause') || transKey.endsWith('|pause');
      transKey = key;
      transStart = involvesPause ? 0 : now;
    }
  }
  function isTransitioning(now) {
    return transStart > 0 && now - transStart < TRANSITION_MS;
  }
  function drawTransitionVeil(now, isNight) {
    if (!isTransitioning(now)) { transStart = 0; return; }
    const p = (now - transStart) / TRANSITION_MS;
    const a = 0.9 * (1 - p) * (1 - p);
    ctx.save();
    ctx.fillStyle = isNight ? 'rgba(14, 20, 42, ' + a + ')' : 'rgba(250, 244, 232, ' + a + ')';
    ctx.fillRect(0, 0, viewW, viewH);
    ctx.restore();
  }

  function renderFrame(nowTs) {
    if (!ctx || st.destroyed) return;
    const now = (typeof nowTs === 'number' && nowTs > 1e12) ? nowTs : Date.now();
    const visualMode = getActiveVisualMode();
    const isNight = visualMode === 'versus';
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

    updateTransition(now);
    drawTransitionVeil(now, isNight);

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
    // 1. Always check active top UI/modal hits first
    const hit = hits.hitTest(x, y);
    if (hit) {
      if (typeof hit.onTap === 'function') hit.onTap();
      return;
    }

    if (st.modal || st.screen !== 'game' || !st.engineState) return;
    const es = st.engineState;
    const mySeat = getActiveHumanSeat(es);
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
          st.shakeStar = { id: sHit, born: Date.now(), dur: STAR_SHAKE_MS };
          st.bubbles = [{ x: target.x, y: target.y - 22, text: '这两颗星暂时连不上', born: Date.now(), life: 1400 }];
          st.shake = { id: sHit, born: Date.now() };
        }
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
    const mySeat = getActiveHumanSeat(es);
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
          if (p && !isTransitioning(Date.now())) handleTouchStart(p.x, p.y);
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