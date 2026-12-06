'use strict';

const wxUi = require('./wx-ui.js');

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
  const { createWxShare, parseLaunchQuery } = mods.createWxShare ? mods : require('./wx-share.js');
  const { createWxTransport } = mods.createWxTransport ? mods : require('./wx-transport.js');

  const sys = (wxEnv && typeof wxEnv.getSystemInfoSync === 'function')
    ? (wxEnv.getSystemInfoSync() || {})
    : {};
  const viewW = Number(sys.windowWidth) || 375;
  const viewH = Number(sys.windowHeight) || 812;
  const dpr = Math.min(2, Number(sys.pixelRatio) || 2);
  const safeTop = Math.max(14, (Adapter && typeof Adapter.getSafeTopInset === 'function' ? Adapter.getSafeTopInset(wxEnv) : 0) || 14);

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
    tutorialDone: false
  };
  try {
    const rawProg = storage && storage.getItem(PROGRESS_KEY);
    if (rawProg) {
      savedProgress = Object.assign({}, savedProgress, JSON.parse(rawProg));
    }
  } catch (_) {}

  function saveProgress() {
    try {
      if (storage) storage.setItem(PROGRESS_KEY, JSON.stringify(savedProgress));
    } catch (_) {}
  }

  const localUser = Adapter ? Adapter.getOrCreateUser(storage) : { userId: 'wx_local_guest', nickname: '星旅人' };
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

  const audio = createWxAudio(wxEnv);

  const st = {
    screen: 'home',
    homeMode: 'streak',
    selectedStageIdx: Math.min(savedProgress.unlockedStage || 0, Engine.STAGES.length - 1),
    userId: localUser.userId,
    nickname: localUser.nickname || '星旅人',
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

  const hits = new wxUi.HitRegistry();
  let boardRect = { x: 12, y: safeTop + 98, w: viewW - 24, h: Math.max(260, viewH - (safeTop + 98) - 108) };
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
    st.engineState = es;
    const now = Date.now();
    const prevCount = Object.keys(st.edgeBorn).length;
    const isNight = savedProgress.theme === 'night';

    if (isFresh) {
      st.edgeBorn = {};
      st.triAnim = {};
      st.starMoods = {};
      st.sparkles = [];
      st.ripples = [];
      st.popups = [];
      st.bubbles = [];
      st.shakeStar = null;
      st.selectedStar = null;
      st.hintEdge = null;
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
    let hasSpecial = false;
    const nextTriKeys = new Set();

    for (const t of es.triangles || []) {
      const k = `${t.a}-${t.b}-${t.c}`;
      nextTriKeys.add(k);
      const prev = st.triAnim[k];
      if (!prev) {
        st.triAnim[k] = { owner: t.owner, createdAt: isFresh ? 0 : now };
        if (!isFresh) {
          newTriCount++;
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
        if (Adapter) Adapter.vibrate('medium', wxEnv);
        showToast(`星域同化！翻转 ${assimilatedCount} 处三角`);
      } else if (newTriCount > 0) {
        audio.claim(newTriCount, hasSpecial);
        if (Adapter) Adapter.vibrate(newTriCount >= 2 ? 'medium' : 'light', wxEnv);
      } else if (nextEdgeKeys.size > prevCount) {
        audio.line();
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

    st.stageNum = opt.stageNum || 1;
    st.totalScore = opt.totalScore || 0;
    st.rerolledInStage = opt.rerolledInStage || 0;
    st.revivedInStage = opt.revivedInStage || 0;
    st.hintsLeft = 2;
    st.lastHintAt = 0;
    st.actionLog = [];

    const esOpt = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: opt.seed });
    syncFromEngineState(esOpt, [], true);

    st.pendingInitPromise = (async () => {
      try {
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

          const es = Engine.createMatchState({ mode: 'streak', stageNum: st.stageNum, seed: d.seed });
          const snapLog = (d.snapshot && !d.snapshot.pendingLoss && Array.isArray(d.snapshot.actionLog))
            ? d.snapshot.actionLog
            : [];
          st.actionLog = [];
          for (const act of snapLog) {
            const out = Engine.applyAction(es, act);
            if (out && out.ok) st.actionLog.push(act);
          }
          if (st.screen === 'game' && st.mode === 'streak') {
            syncFromEngineState(es, [], true);
          }
          trackEvent('run_start', { runId: st.runId, stageNum: st.stageNum, resumed: snapLog.length > 0 });
        }
        const lb = await transport.fetchLeaderboard('daily', st.userId);
        st.nextRival = (lb && lb.nextRival) ? lb.nextRival : null;
      } catch (_) {}
    })();
    return st.pendingInitPromise;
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

    st.pendingInitPromise = (async () => {
      try {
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
          const es = Engine.createMatchState({ mode: 'daily', seed: info.seed });
          st.actionLog = [];
          syncFromEngineState(es, [], true);
          trackEvent('daily_start', { dateKey: info.dateKey, seed: info.seed, isExtra: info.freeUsed >= 1 });
        }
      } catch (_) {}
    })();
    return st.pendingInitPromise;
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

  function scheduleAiTurn() {
    if (!st.engineState || st.screen !== 'game' || st.engineState.phase === 'ended' || st.engineState.turn !== 2) {
      return;
    }
    const cfg = st.engineState.config || {};
    const delay = Math.min(280, Math.max(120, cfg.thinkDelayMs || 220));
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
          scheduleAiTurn();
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

  async function onMatchEnded() {
    const es = st.engineState;
    if (!es) return;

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
    audio.stamp();
    savedProgress.totalGamesPlayed = (savedProgress.totalGamesPlayed || 0) + 1;

    if (st.mode === 'stage' || st.mode === 'challenge') {
      if (st.mode === 'stage' && won) {
        savedProgress.cleared[st.selectedStageIdx] = true;
        if (st.selectedStageIdx + 1 < Engine.STAGES.length) {
          savedProgress.unlockedStage = Math.max(savedProgress.unlockedStage || 0, st.selectedStageIdx + 1);
        }
      }
      saveProgress();
      st.modal = 'result';
      st.resultInfo = {
        mode: st.mode,
        badgeText: st.mode === 'challenge' ? '同图挑战结算' : `${es.config.stepLabel} · ${es.config.name}`,
        headline: won ? '顺利点亮这片星图' : '微光已留在掌心',
        sub: `比分 ${es.scores[1]} : ${es.scores[2]}`,
        stampScore: es.scores[1],
        stageScore: es.scores[1],
        earnedStardust: 0,
        nextBtnText: st.mode === 'challenge' ? '再试一次此图' : (won && st.selectedStageIdx + 1 < Engine.STAGES.length ? '进入下一章' : '再玩一局')
      };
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
        st.modal = 'result';
        st.resultInfo = {
          mode: 'streak',
          badgeText: `第 ${st.stageNum} 局点亮`,
          headline: '你点亮了这片星域',
          sub: `累计 ${st.totalScore} 分 · 准备前往第 ${nextStageNum} 局`,
          stampScore: st.totalScore,
          stageScore: verified,
          earnedStardust,
          nextBtnText: `继续第 ${nextStageNum} 局`
        };
      } else {
        st.pendingNextStage = null;
        st.activeRun = null;
        trackEvent('run_end', { runId: st.runId, reachedStage: st.stageNum, totalScore: st.totalScore });
        st.modal = 'result';
        st.resultInfo = {
          mode: 'streak',
          badgeText: `连胜止步第 ${st.stageNum} 局`,
          headline: StreakConfig.formatGentleEnding(es.seed, es.stars.length),
          sub: `本轮共累计 ${st.totalScore} 分 · 已纳入星光榜`,
          stampScore: st.totalScore,
          stageScore: verified,
          earnedStardust,
          nextBtnText: '开启新一轮闯星'
        };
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
      st.modal = 'result';
      st.resultInfo = {
        mode: 'daily',
        badgeText: `每日挑战 · ${dateKey}`,
        headline: won ? '今日星图点亮成功' : StreakConfig.formatGentleEnding(es.seed, es.stars.length),
        sub: `今日最佳 ${data.bestScore ?? verified} 分 · 超越 ${data.beatPercent ?? 0}% 观星旅人`,
        stampScore: verified,
        stageScore: verified,
        earnedStardust,
        nextBtnText: '返回首页'
      };
    }
  }

  function executePlayerActionNow(action) {
    const es = st.engineState;
    if (!es || st.screen !== 'game' || es.phase === 'ended') return false;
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

  async function handleHintTap() {
    const es = st.engineState;
    if (!adManager || adManager.busy || !es || es.turn !== 1 || es.phase !== 'draw' || st.hintsLeft <= 0) return;
    if (Date.now() - (st.lastHintAt || 0) < 30000) {
      showToast('灵感星光冷却中，请稍候～');
      return;
    }
    const adRes = await adManager.showRewardAd('hint', { stageNum: st.stageNum, mode: st.mode });
    if (!adRes.success) {
      showToast(adRes.toast || '完整观看视频即可解锁金色连线灵感');
      return;
    }
    const mv = Engine.chooseBestMove(es, 1.0);
    if (mv && Number.isInteger(mv.a) && Number.isInteger(mv.b)) {
      st.hintsLeft = Math.max(0, st.hintsLeft - 1);
      st.lastHintAt = Date.now();
      st.hintEdge = { a: mv.a, b: mv.b, until: Date.now() + 8000 };
      audio.select();
      showToast(adRes.toast || '已标出金色推荐连线！');
    }
  }

  async function handleRewindTap() {
    const es = st.engineState;
    if (!adManager || adManager.busy || !es || !es._rewindCheckpoint || (es.rewindsUsed || 0) >= 1) return;
    const adRes = await adManager.showRewardAd('rewind', { stageNum: st.stageNum, mode: st.mode });
    if (!adRes.success) {
      showToast(adRes.toast || '暂未解锁时光回溯');
      return;
    }
    const ok = await applyPlayerAction({ type: 'rewind', seat: 1 });
    if (ok) {
      audio.cancel();
      showToast(adRes.toast || '时光回溯：已退回上一步连线前');
    }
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

  function handleNicknameEditTap() {
    if (!wxEnv || typeof wxEnv.showModal !== 'function') return;
    wxEnv.showModal({
      title: '修改观星昵称',
      content: st.nickname,
      editable: true,
      placeholderText: '输入 1-12 字观星昵称',
      success: async (res) => {
        if (!res || !res.confirm || !res.content) return;
        const up = await transport.updateNickname(st.userId, res.content);
        if (!up || !up.ok) {
          showToast('昵称包含受限词或格式不符，换个名字试试吧');
          return;
        }
        if (up.user && up.user.nickname) {
          st.nickname = up.user.nickname;
          if (Adapter) Adapter.setNickname(st.nickname, storage);
        }
        showToast('观星昵称已更新');
        openLeaderboardModal(st.lbType);
      }
    });
  }

  function renderHome(now) {
    const isNight = savedProgress.theme === 'night';
    const inkMain = isNight ? '#F4E8C1' : '#4A443F';
    const inkMuted = isNight ? '#9AA5B4' : '#8C827A';

    // Top navigation bar placed safely clear of WeChat top-right capsule
    const yTop = safeTop;
    const dust = (st.collection && st.collection.stardust) || 0;
    wxUi.drawPill(ctx, 14, yTop, 68, 32, '星光榜', { isNight, font: '12px sans-serif' });
    hits.addRect('home_lb', 14, yTop, 68, 32, () => { audio.select(); openLeaderboardModal('daily'); });

    wxUi.drawPill(ctx, 88, yTop, 74, 32, dust > 0 ? `星空 ${dust}` : '星空', { isNight, font: '12px sans-serif' });
    hits.addRect('home_col', 88, yTop, 74, 32, () => { audio.select(); openCollectionModal(); });

    wxUi.drawPill(ctx, 168, yTop, 54, 32, isNight ? '星夜' : '晨曦', { isNight, font: '12px sans-serif' });
    hits.addRect('home_theme', 168, yTop, 54, 32, () => {
      savedProgress.theme = isNight ? 'dawn' : 'night';
      saveProgress();
      audio.select();
    });

    wxUi.drawPill(ctx, 228, yTop, 52, 32, audio.enabled ? '音效' : '静音', { isNight, font: '12px sans-serif' });
    hits.addRect('home_sound', 228, yTop, 52, 32, () => { audio.enabled = !audio.enabled; });

    // Hero emblem + editorial title
    const heroY = yTop + 92;
    Renderer.drawChubbyStar(ctx, viewW / 2, heroY, 26, { mood: 'happy', isNight, t: now, phase: 0.4 });
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = inkMuted;
    ctx.font = '11px sans-serif';
    ctx.fillText('THE THIRD STAR', viewW / 2, heroY + 46);
    ctx.fillStyle = inkMain;
    ctx.font = '28px serif';
    ctx.fillText('第三颗星', viewW / 2, heroY + 80);
    ctx.fillStyle = inkMuted;
    ctx.font = '13px sans-serif';
    ctx.fillText('连点成线 · 围出三角 · 慢慢来～', viewW / 2, heroY + 106);

    const honorText = (st.honors && (st.honors.weeklyTitle || (st.honors.dailyBadge === 'gold' ? '昨夜星冠' : st.honors.dailyBadge === 'silver' ? '昨夜星芒' : st.honors.dailyBadge === 'bronze' ? '昨夜微光' : ''))) || '';
    if (honorText) {
      wxUi.drawPill(ctx, viewW / 2 - 58, heroY + 118, 116, 24, honorText, {
        isNight,
        fill: isNight ? 'rgba(234,197,116,0.18)' : 'rgba(217,125,100,0.16)',
        textColor: isNight ? '#EAC574' : '#B55B43',
        font: '11.5px sans-serif'
      });
    }
    ctx.restore();

    // Mode tabs
    const tabY = heroY + 158;
    const tabW = Math.floor((viewW - 44 - 16) / 3);
    const tabs = [
      { key: 'streak', label: '连胜闯星' },
      { key: 'tutorial', label: '新手 3 关' },
      { key: 'stages', label: '章节练习' }
    ];
    tabs.forEach((tb, idx) => {
      const tx = 22 + idx * (tabW + 8);
      wxUi.drawPill(ctx, tx, tabY, tabW, 34, tb.label, {
        isNight,
        active: st.homeMode === tb.key,
        font: '12.5px sans-serif'
      });
      hits.addRect(`tab_${tb.key}`, tx, tabY, tabW, 34, () => {
        audio.select();
        st.homeMode = tb.key;
      });
    });

    // Optional 8-stage picker when stages selected
    let deckTop = tabY + 50;
    if (st.homeMode === 'stages') {
      const cols = 4;
      const chipGap = 8;
      const chipW = Math.floor((viewW - 44 - chipGap * 3) / cols);
      const chipH = 44;
      Engine.STAGES.forEach((stg, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const cx = 22 + col * (chipW + chipGap);
        const cy = deckTop + row * (chipH + 8);
        const cleared = Boolean(savedProgress.cleared && savedProgress.cleared[idx]);
        wxUi.drawPill(ctx, cx, cy, chipW, chipH, `${String(idx + 1).padStart(2, '0')} ${stg.name}`, {
          isNight,
          radius: 12,
          active: st.selectedStageIdx === idx,
          subText: cleared ? '已点亮' : undefined,
          font: '11.5px sans-serif'
        });
        hits.addRect(`stage_${idx}`, cx, cy, chipW, chipH, () => {
          audio.select();
          st.selectedStageIdx = idx;
        });
      });
      deckTop += 116;
    }

    // Primary CTA
    let ctaTitle = '开始闯星 · 第 1 局';
    let ctaSub = '连续闯关冲榜 · 解锁星尘图鉴';
    if (st.homeMode === 'streak' && st.activeRun) {
      const sn = st.activeRun.stageNum || 1;
      const sc = st.activeRun.totalScore || 0;
      ctaTitle = `继续闯星 · 第 ${sn} 局`;
      ctaSub = `累计 ${sc} 分 · 无尽连胜冲榜`;
    } else if (st.homeMode === 'tutorial') {
      ctaTitle = '新手 3 步教学';
      ctaSub = '30 秒上手 · 连线成角与星点同化';
    } else if (st.homeMode === 'stages') {
      const curSt = Engine.STAGES[st.selectedStageIdx] || Engine.STAGES[0];
      ctaTitle = `进入${curSt.stepLabel} · ${curSt.name}`;
      ctaSub = curSt.subtitle;
    }

    wxUi.drawPill(ctx, 22, deckTop, viewW - 44, 62, ctaTitle, {
      isNight,
      active: true,
      activeFill: '#D97D64',
      radius: 20,
      subText: ctaSub,
      font: '16px sans-serif'
    });
    hits.addRect('home_start', 22, deckTop, viewW - 44, 62, () => {
      audio.select();
      if (st.homeMode === 'streak') startStreakMatch({ restart: false });
      else if (st.homeMode === 'tutorial') startTutorialMatch(1);
      else startStageOrChallenge('stage');
    });

    let nextY = deckTop + 74;
    if (st.homeMode === 'streak' && st.activeRun) {
      wxUi.drawPill(ctx, viewW / 2 - 90, nextY, 180, 32, '重新开始一轮连胜', { isNight, font: '12px sans-serif' });
      hits.addRect('home_restart_streak', viewW / 2 - 90, nextY, 180, 32, () => {
        audio.select();
        startStreakMatch({ restart: true });
      });
      nextY += 42;
    }

    wxUi.drawPill(ctx, 22, nextY, viewW - 44, 48, '每日同图挑战', {
      isNight,
      radius: 16,
      font: '14px sans-serif'
    });
    hits.addRect('home_daily', 22, nextY, viewW - 44, 48, () => {
      audio.select();
      startDailyMatch({});
    });
  }

  function renderGame(now) {
    const isNight = savedProgress.theme === 'night';
    const pal = isNight ? Renderer.PALETTE.dark : Renderer.PALETTE.light;
    const cP1 = Renderer.getSeatColor(1, isNight).rgb;
    const es = st.engineState;
    if (!es) return;

    // Header
    const yTop = safeTop;
    wxUi.drawPill(ctx, 12, yTop, 56, 30, '返回', { isNight, font: '12px sans-serif' });
    hits.addRect('game_back', 12, yTop, 56, 30, () => {
      audio.select();
      clearAllTimers();
      if (st.mode === 'streak' && st.runId && es.phase !== 'ended') {
        transport.saveStreakSnapshot({
          userId: st.userId,
          runId: st.runId,
          snapshot: { seed: es.seed, stageNum: st.stageNum, actionLog: st.actionLog }
        }).catch(() => {});
      }
      st.screen = 'home';
      st.modal = null;
      refreshProfile();
    });

    const titleText = st.mode === 'streak'
      ? `第 ${st.stageNum} 局 · ${es.config.name}`
      : st.mode === 'tutorial'
        ? `新手引导 ${st.tutorialStep}/3 · ${es.config.name}`
        : st.mode === 'daily'
          ? `今日挑战 · ${(st.dailyInfo && st.dailyInfo.dateKey) || todayBjtKey}`
          : `${es.config.stepLabel || '星图'} · ${es.config.name}`;

    ctx.save();
    ctx.textAlign = 'left';
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    ctx.font = '14px sans-serif';
    ctx.fillText(titleText, 76, yTop + 14);
    if (st.mode === 'streak' || st.mode === 'daily') {
      ctx.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
      ctx.font = '11px sans-serif';
      const subScore = st.mode === 'streak'
        ? `累计 ${st.totalScore + (es.commercialScore || 0)} 分`
        : `本局 ${es.commercialScore || 0} 分`;
      ctx.fillText(subScore, 76, yTop + 31);
    }
    ctx.restore();

    // Compact theme & sound pills placed safely below capsule area
    const utilY = yTop + 38;
    wxUi.drawPill(ctx, viewW - 118, utilY, 50, 26, isNight ? '星夜' : '晨曦', { isNight, font: '11px sans-serif' });
    hits.addRect('game_theme', viewW - 118, utilY, 50, 26, () => {
      savedProgress.theme = isNight ? 'dawn' : 'night';
      saveProgress();
      audio.select();
    });
    wxUi.drawPill(ctx, viewW - 62, utilY, 50, 26, audio.enabled ? '音效' : '静音', { isNight, font: '11px sans-serif' });
    hits.addRect('game_sound', viewW - 62, utilY, 50, 26, () => { audio.enabled = !audio.enabled; });

    // Score strip
    const stripY = utilY + 34;
    wxUi.drawCard(ctx, 12, stripY, viewW - 24, 42, { isNight, radius: 14 });
    const remain = Math.max(0, (es.totalTargetTris || 1) - (es.triangles || []).length);

    ctx.save();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = Renderer.getSeatColor(1, isNight).hex;
    ctx.beginPath();
    ctx.arc(28, stripY + 21, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    ctx.font = es.turn === 1 ? 'bold 14px sans-serif' : '13px sans-serif';
    ctx.fillText(`你 ${(es.scores && es.scores[1]) || 0}`, 40, stripY + 21);

    ctx.textAlign = 'center';
    ctx.fillStyle = isNight ? '#9AA5B4' : '#8C827A';
    ctx.font = '12px sans-serif';
    ctx.fillText(remain > 0 ? `剩余 ${remain} 格` : '已全部围完', viewW / 2, stripY + 21);

    ctx.textAlign = 'right';
    ctx.fillStyle = Renderer.getSeatColor(2, isNight).hex;
    ctx.beginPath();
    ctx.arc(viewW - 28, stripY + 21, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
    ctx.font = es.turn === 2 ? 'bold 14px sans-serif' : '13px sans-serif';
    ctx.fillText(`${(es.scores && es.scores[2]) || 0} 对手`, viewW - 40, stripY + 21);
    ctx.restore();

    // Board area
    const boardTop = stripY + 50;
    const footerH = 98;
    const boardH = Math.max(240, viewH - boardTop - footerH - 22);
    boardRect = { x: 12, y: boardTop, w: viewW - 24, h: boardH };
    wxUi.drawCard(ctx, boardRect.x, boardRect.y, boardRect.w, boardRect.h, {
      isNight,
      radius: 18,
      fill: pal.paperBg
    });

    // Apply collection theme paper tint wash inside board
    const selThemeId = st.collection && st.collection.selectedTheme;
    if (selThemeId && selThemeId !== 'default') {
      const tTheme = CollectionCatalog.getThemeById(selThemeId);
      if (tTheme) {
        ctx.save();
        wxUi.roundRectPath(ctx, boardRect.x, boardRect.y, boardRect.w, boardRect.h, 18);
        ctx.globalAlpha = isNight ? 0.22 : 0.28;
        ctx.fillStyle = isNight ? tTheme.nightPaperHex : tTheme.boardPaperHex;
        ctx.fill();
        ctx.restore();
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

    // 2. Triangles
    for (const t of es.triangles || []) {
      const A = es.stars[t.a], B = es.stars[t.b], C = es.stars[t.c];
      if (!A || !B || !C) continue;
      const anim = st.triAnim[`${t.a}-${t.b}-${t.c}`] || { owner: t.owner, createdAt: 0 };
      const seed = (t.a + 1) * 19 + (t.b + 1) * 37 + (t.c + 1) * 53;
      if (anim.flippedAt && now - anim.flippedAt < 500) {
        const dt = now - anim.flippedAt;
        const flipP = dt < 200 ? 0.4 : (dt - 200) / 300;
        const col = Renderer.getSeatColor(t.owner, isNight).rgb;
        Renderer.drawWatercolorTriangle(ctx, A, B, C, col, flipP, isNight, seed);
      } else {
        const p = anim.createdAt === 0 ? 1 : Math.max(0, Math.min(1, (now - anim.createdAt) / 300));
        Renderer.drawWatercolorTriangle(ctx, A, B, C, Renderer.getSeatColor(t.owner, isNight).rgb, p, isNight, seed);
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
    const humanCanAct = es.turn === 1 && es.phase === 'draw';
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

    // 5. Selection & valid neighbor rings
    if (humanCanAct && st.selectedStar !== null && es.stars[st.selectedStar]) {
      const src = es.stars[st.selectedStar];
      for (let j = 0; j < es.stars.length; j++) {
        if (j !== st.selectedStar && Engine.isValidEdge(es, st.selectedStar, j)) {
          ctx.strokeStyle = `rgba(${cP1}, 0.5)`;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(es.stars[j].x, es.stars[j].y, 14, 0, Math.PI * 2);
          ctx.stroke();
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

    // 6. Stars
    const starScale = (es.stars || []).length >= 18 ? 0.88 : 1.0;
    for (const s of es.stars || []) {
      const sel = st.selectedStar === s.id;
      const m = getStarMood(s.id, now);
      let mood = sel ? 'awake' : (m ? m.mood : 'idle');
      if (humanCanAct && st.selectedStar !== null && !sel && !Engine.isValidEdge(es, st.selectedStar, s.id)) {
        mood = 'dim';
      }
      if (s.golden || s.pulsar || s.void || s.twin || s.burst) {
        ctx.fillStyle = s.golden ? pal.goldAccent : s.pulsar ? '#658FAE' : s.void ? '#7B6791' : s.twin ? '#9B8EA9' : '#D97D64';
        ctx.beginPath();
        ctx.arc(s.x, s.y, (sel ? 6.5 : 5.2) * starScale, 0, Math.PI * 2);
        ctx.fill();
      } else {
        Renderer.drawChubbyStar(ctx, s.x, s.y, 10.2 * starScale, {
          mood,
          isNight,
          t: now,
          phase: s.phase || 0
        });
      }
      if (sel) {
        ctx.strokeStyle = `rgba(${cP1}, 0.9)`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.arc(s.x, s.y, 16 * starScale, 0, Math.PI * 2);
        ctx.stroke();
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
        wxUi.drawPill(ctx, viewW / 2 - 115, boardRect.y + 42, 230, 24, `距离超越「${st.nextRival.nickname}」还差 ${gap} 分`, {
          isNight,
          fill: isNight ? 'rgba(217,125,100,0.22)' : 'rgba(217,125,100,0.14)',
          textColor: isNight ? '#E68E77' : '#B55B43',
          font: '11px sans-serif'
        });
      }
    }

    const isCom = st.mode === 'streak' || st.mode === 'daily';
    if (isCom && es.phase !== 'ended') {
      if (!st.shownAds.hint) {
        st.shownAds.hint = true;
        trackEvent('ad_icon_show', { placement: 'hint', mode: st.mode });
      }
      if (!st.shownAds.rewind) {
        st.shownAds.rewind = true;
        trackEvent('ad_icon_show', { placement: 'rewind', mode: st.mode });
      }
      const adBusy = Boolean(adManager && adManager.busy);
      const canRewind = Boolean(es.turn === 1 && (es.rewindsUsed || 0) < 1 && es._rewindCheckpoint && !adBusy);
      const canHint = Boolean(es.turn === 1 && es.phase === 'draw' && st.hintsLeft > 0 && (now - (st.lastHintAt || 0) >= 30000) && !adBusy);
      const glowHint = canHint && st.thinkStartAt > 0 && (now - st.thinkStartAt > 8000);

      const toolX = boardRect.x + boardRect.w - 64;
      const rewindY = boardRect.y + boardRect.h - 76;
      const hintY = boardRect.y + boardRect.h - 40;
      wxUi.drawPill(ctx, toolX, rewindY, 54, 28, '回溯', { isNight, disabled: !canRewind, font: '11.5px sans-serif' });
      hits.addRect('game_rewind', toolX, rewindY, 54, 28, handleRewindTap);

      wxUi.drawPill(ctx, toolX, hintY, 54, 28, '灵感', {
        isNight,
        disabled: !canHint,
        stroke: glowHint ? '#E2B45A' : undefined,
        lineWidth: glowHint ? 2 : 1.1,
        font: '11.5px sans-serif'
      });
      hits.addRect('game_hint', toolX, hintY, 54, 28, handleHintTap);
    }

    // Coach line
    const coachY = boardRect.y + boardRect.h + 12;
    const coachMsg = es.phase === 'ended'
      ? '所有可围区域均已点亮'
      : es.turn !== 1
        ? '对手正在思考布局…'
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

    // Footer tools & central die orb
    const footerMidY = viewH - 50;
    const allowReroll = Boolean(es.config && es.config.allowReroll);
    const allowBank = Boolean(es.config && es.config.allowBank);
    const canReroll = allowReroll && es.turn === 1 && es.phase === 'draw' && !es.drewThisTurn && ((es.rerolls && es.rerolls[1]) || 0) > 0;
    const canBank = allowBank && es.turn === 1 && es.phase === 'draw' && es.stepsLeft === 1 && ((es.banked && es.banked[1]) || 0) < 1;

    if (allowReroll) {
      wxUi.drawPill(ctx, 20, footerMidY - 22, 86, 44, '重摇', { isNight, disabled: !canReroll, font: '13px sans-serif' });
      hits.addRect('game_reroll', 20, footerMidY - 22, 86, 44, () => { if (canReroll) applyPlayerAction({ type: 'reroll', seat: 1 }); });
    }

    const orbCanTap = es.turn === 1 && es.phase === 'roll';
    wxUi.drawPill(ctx, viewW / 2 - 44, footerMidY - 34, 88, 68, '', {
      isNight,
      radius: 34,
      active: orbCanTap,
      activeFill: '#D97D64',
      disabled: !orbCanTap && es.phase === 'ended'
    });
    const dieVal = es.phase === 'ended' ? 'done' : (es.phase === 'draw' ? es.stepsLeft : 'idle');
    wxUi.drawDiePips(ctx, viewW / 2, footerMidY - 8, 28, dieVal, orbCanTap ? '#FFFFFF' : (isNight ? '#F4E8C1' : '#4A443F'));
    ctx.save();
    ctx.textAlign = 'center';
    ctx.fillStyle = orbCanTap ? '#FFFFFF' : (isNight ? '#9AA5B4' : '#6E6C66');
    ctx.font = '10.5px sans-serif';
    ctx.fillText(es.phase === 'draw' ? `剩余 ${es.stepsLeft} 步` : (es.phase === 'ended' ? '本局完成' : '摇出步数'), viewW / 2, footerMidY + 20);
    ctx.restore();
    hits.addCircle('game_orb', viewW / 2, footerMidY, 36, () => {
      if (orbCanTap) applyPlayerAction({ type: 'roll', seat: 1 });
    });

    if (allowBank) {
      wxUi.drawPill(ctx, viewW - 106, footerMidY - 22, 86, 44, '留 1 步', { isNight, disabled: !canBank, font: '13px sans-serif' });
      hits.addRect('game_bank', viewW - 106, footerMidY - 22, 86, 44, () => { if (canBank) applyPlayerAction({ type: 'bank', seat: 1 }); });
    }
  }

  function renderModal(now) {
    if (!st.modal) return;
    const isNight = savedProgress.theme === 'night';
    ctx.save();
    ctx.fillStyle = 'rgba(20, 24, 32, 0.54)';
    ctx.fillRect(0, 0, viewW, viewH);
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
        st.modal = 'result';
        st.resultInfo = {
          mode: 'streak',
          badgeText: `连胜止步第 ${st.stageNum} 局`,
          headline: StreakConfig.formatGentleEnding(es ? es.seed : 1, es ? es.stars.length : 8),
          sub: `本轮共累计 ${st.totalScore} 分 · 已纳入星光榜`,
          stampScore: st.totalScore,
          stageScore: verified,
          earnedStardust: data.earnedStardust || 0,
          nextBtnText: '开启新一轮闯星'
        };
      }, 11);
      return;
    }

    if (st.modal === 'result') {
      const info = st.resultInfo || {};
      const cardH = 380;
      const cy = (viewH - cardH) / 2;
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, { isNight, radius: 22 });
      wxUi.drawWashiTape(ctx, cx + 44, cy + 4, 54, 14, -0.18);
      wxUi.drawWashiTape(ctx, cx + cardW - 44, cy + 4, 54, 14, 0.18);

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = '#D97D64';
      ctx.font = '12px sans-serif';
      ctx.fillText(info.badgeText || '本局结算', viewW / 2, cy + 38);
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
      ctx.font = '19px serif';
      ctx.fillText(info.headline || '微光已留在掌心', viewW / 2, cy + 72);
      ctx.fillStyle = isNight ? '#9AA5B4' : '#7A7269';
      ctx.font = '12.5px sans-serif';
      ctx.fillText(info.sub || '', viewW / 2, cy + 102);

      // Stamp & delta
      ctx.strokeStyle = '#D97D64';
      ctx.beginPath();
      ctx.arc(cx + cardW - 46, cy + 56, 26, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#D97D64';
      ctx.font = 'bold 14px sans-serif';
      ctx.fillText(String(info.stampScore || 0), cx + cardW - 46, cy + 61);

      ctx.fillStyle = isNight ? '#EAC574' : '#A97834';
      ctx.font = '12.5px sans-serif';
      ctx.fillText(`本局 +${info.stageScore || 0} 分 · 星尘 +${info.earnedStardust || 0}`, viewW / 2, cy + 134);
      ctx.restore();

      let btnY = cy + 162;
      if (st.pendingDoubleBase >= 1) {
        wxUi.drawPill(ctx, cx + 22, btnY, cardW - 44, 42, '双倍水彩注入（星尘 ×2）', {
          isNight,
          stroke: '#E2B45A',
          font: '13px sans-serif'
        });
        hits.addRect('res_double', cx + 22, btnY, cardW - 44, 42, async () => {
          if (!adManager || adManager.busy || !(st.pendingDoubleBase >= 1)) return;
          const adRes = await adManager.showRewardAd('double_star', { base: st.pendingDoubleBase });
          if (!adRes.success) return;
          const res = await transport.collectionAction({
            userId: st.userId,
            action: 'double_star',
            baseStardust: st.pendingDoubleBase,
            adToken: adRes.adToken
          });
          if (res && res.data && res.data.collection) st.collection = res.data.collection;
          else st.collection.stardust = (st.collection.stardust || 0) + st.pendingDoubleBase;
          st.pendingDoubleBase = 0;
          showToast('双倍星尘已收入我的星空！');
        }, 11);
        btnY += 52;
      }

      wxUi.drawPill(ctx, cx + 22, btnY, cardW - 44, 46, info.nextBtnText || '继续', {
        isNight,
        active: true,
        activeFill: '#D97D64',
        font: '14px sans-serif'
      });
      hits.addRect('res_next', cx + 22, btnY, cardW - 44, 46, () => {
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
          st.screen = 'home';
          refreshProfile();
        } else if (st.mode === 'challenge' && st.challengeInfo) {
          startStageOrChallenge('challenge', st.challengeInfo.seed);
        } else {
          if (st.engineState && st.engineState.winner === 1 && st.selectedStageIdx + 1 < Engine.STAGES.length) {
            st.selectedStageIdx++;
          }
          startStageOrChallenge('stage');
        }
      }, 11);
      btnY += 56;

      wxUi.drawPill(ctx, cx + 22, btnY, (cardW - 52) / 2, 40, '递一张星图战书', { isNight, font: '12.5px sans-serif' });
      hits.addRect('res_share', cx + 22, btnY, (cardW - 52) / 2, 40, () => {
        trackEvent('share_click', { mode: st.mode });
        wxShare.shareChallenge();
      }, 11);

      wxUi.drawPill(ctx, cx + 30 + (cardW - 52) / 2, btnY, (cardW - 52) / 2, 40, '返回首页', { isNight, font: '12.5px sans-serif' });
      hits.addRect('res_home', cx + 30 + (cardW - 52) / 2, btnY, (cardW - 52) / 2, 40, () => {
        st.modal = null;
        st.screen = 'home';
        refreshProfile();
      }, 11);
      return;
    }

    if (st.modal === 'leaderboard') {
      const cardH = Math.min(480, viewH - 80);
      const cy = (viewH - cardH) / 2;
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, { isNight, radius: 22 });

      ctx.save();
      ctx.textAlign = 'center';
      ctx.fillStyle = isNight ? '#F4E8C1' : '#4A443F';
      ctx.font = '18px serif';
      ctx.fillText('星光排行榜', viewW / 2, cy + 32);
      ctx.restore();

      const lbTabs = [
        { k: 'daily', l: '今夜榜' },
        { k: 'weekly', l: '银河周榜' },
        { k: 'friends', l: '好友榜' }
      ];
      const tw = (cardW - 48 - 12) / 3;
      lbTabs.forEach((tb, idx) => {
        const bx = cx + 24 + idx * (tw + 6);
        wxUi.drawPill(ctx, bx, cy + 48, tw, 30, tb.l, { isNight, active: st.lbType === tb.k, font: '12px sans-serif' });
        hits.addRect(`lb_tab_${tb.k}`, bx, cy + 48, tw, 30, () => { audio.select(); openLeaderboardModal(tb.k); }, 11);
      });

      const listTop = cy + 90;
      const listH = cardH - 188;
      if (st.lbType === 'friends' && wxEnv && typeof wxEnv.getOpenDataContext === 'function') {
        try {
          const openCtx = wxEnv.getOpenDataContext();
          if (openCtx && openCtx.canvas && typeof ctx.drawImage === 'function') {
            ctx.drawImage(openCtx.canvas, cx + 18, listTop, cardW - 36, listH);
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
            const ry = listTop + idx * 36;
            wxUi.drawCard(ctx, cx + 20, ry, cardW - 40, 30, { isNight, radius: 10 });
            ctx.save();
            ctx.textBaseline = 'middle';
            ctx.textAlign = 'left';
            ctx.fillStyle = r.userId === st.userId ? '#D97D64' : (isNight ? '#F4E8C1' : '#4A443F');
            ctx.font = '12.5px sans-serif';
            ctx.fillText(`#${r.rank} ${r.nickname || '星旅人'}`, cx + 32, ry + 15);
            ctx.textAlign = 'right';
            ctx.fillText(`${r.score} 分`, cx + cardW - 32, ry + 15);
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

      wxUi.drawPill(ctx, cx + 24, cy + cardH - 54, (cardW - 58) / 2, 36, '修改昵称', { isNight, font: '12.5px sans-serif' });
      hits.addRect('lb_nick', cx + 24, cy + cardH - 54, (cardW - 58) / 2, 36, handleNicknameEditTap, 11);

      wxUi.drawPill(ctx, cx + 34 + (cardW - 58) / 2, cy + cardH - 54, (cardW - 58) / 2, 36, '关闭', { isNight, font: '12.5px sans-serif' });
      hits.addRect('lb_close', cx + 34 + (cardW - 58) / 2, cy + cardH - 54, (cardW - 58) / 2, 36, () => { st.modal = null; }, 11);
      return;
    }

    if (st.modal === 'collection') {
      const cardH = Math.min(520, viewH - 60);
      const cy = (viewH - cardH) / 2;
      wxUi.drawCard(ctx, cx, cy, cardW, cardH, { isNight, radius: 22 });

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

      // Constellation canvas preview area
      colCanvasBox = { x: cx + 18, y: cy + 134, w: cardW - 36, h: cardH - 256 };
      wxUi.drawCard(ctx, colCanvasBox.x, colCanvasBox.y, colCanvasBox.w, colCanvasBox.h, {
        isNight,
        radius: 14,
        fill: isNight ? theme.nightPaperHex : theme.boardPaperHex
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

      wxUi.drawPill(ctx, cx + cardW / 2 - 56, cy + cardH - 52, 112, 34, '关闭画集', { isNight, font: '12px sans-serif' });
      hits.addRect('col_close', cx + cardW / 2 - 56, cy + cardH - 52, 112, 34, () => { st.modal = null; }, 11);
    }
  }

  function renderFrame(nowTs) {
    if (!ctx || st.destroyed) return;
    const now = typeof nowTs === 'number' ? nowTs : Date.now();
    const isNight = savedProgress.theme === 'night';
    hits.clear();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    Renderer.renderPaperBackdrop(ctx, viewW, viewH, dpr, isNight);

    if (st.screen === 'home') {
      renderHome(now);
    } else {
      renderGame(now);
    }

    renderModal(now);

    if (st.toast && now < st.toast.until) {
      wxUi.drawToast(ctx, viewW, safeTop + 44, st.toast.text, isNight);
    } else if (st.toast && now >= st.toast.until) {
      st.toast = null;
    }
  }

  function toBoardLogical(px, py) {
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
    // 1. Always check active top UI/modal hits first
    const hit = hits.hitTest(x, y);
    if (hit) {
      if (typeof hit.onTap === 'function') hit.onTap();
      return;
    }

    if (st.modal || st.screen !== 'game' || !st.engineState) return;
    const es = st.engineState;
    if (es.turn !== 1 || es.phase !== 'draw') return;

    if (x < boardRect.x || x > boardRect.x + boardRect.w || y < boardRect.y || y > boardRect.y + boardRect.h) {
      return;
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
          applyPlayerAction({ type: 'edge', seat: 1, a: fromId, b: sHit });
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
    if (!es || st.selectedStar === null || es.turn !== 1 || es.phase !== 'draw') return;
    const p = toBoardLogical(x, y);
    const sHit = starHit(p.x, p.y);
    if (sHit !== null && sHit !== st.selectedStar && Engine.isValidEdge(es, st.selectedStar, sHit)) {
      const fromId = st.selectedStar;
      applyPlayerAction({ type: 'edge', seat: 1, a: fromId, b: sHit });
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
        const chal = parseLaunchQuery(opts);
        if (chal) {
          st.challengeInfo = chal;
          st.selectedStageIdx = chal.stageIdx;
          trackEvent('share_enter', { seed: chal.seed, inviter: chal.fromName });
          startStageOrChallenge('challenge', chal.seed);
        }
      }, wxEnv);
    }

    // Check cold launch query
    if (wxEnv && typeof wxEnv.getLaunchOptionsSync === 'function') {
      const chal = parseLaunchQuery(wxEnv.getLaunchOptionsSync());
      if (chal) {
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
          if (loginRes.user && loginRes.user.nickname) st.nickname = loginRes.user.nickname;
          if (loginRes.collection) st.collection = loginRes.collection;
          if (loginRes.honors) st.honors = loginRes.honors;
          st.activeRun = loginRes.activeRun || null;
        }
      } else {
        await refreshProfile();
      }
      trackEvent('first_screen_ready', { homeMode: st.homeMode, loggedIn: st.loggedIn });
      return st;
    })();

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
    clearAllTimers();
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
    getDebugState: () => st,
    getBoardRect: () => boardRect,
    getViewSize: () => ({ width: viewW, height: viewH }),
    adManager,
    transport,
    wxShare,
    destroy
  };
}

module.exports = { createWeChatApp };
