/**
 * 第三颗星 · The Third Star (v2.2 Refined Editorial Edition)
 * - Editorial Typography + Custom Fine-Line Vector SVGs (Zero Emojis)
 * - Vector Geometric Die Pips (1..6)
 * - Harmonized Mineral Watercolor Palette (Warm Gallery Paper + Terracotta + Celadon Sage + Antique Gold)
 */

(() => {
  const Engine = window.ThirdStarEngine;
  const Transport = window.ThirdStarTransport;
  // --- Deterministic PRNG for Seeded Fair Challenges ---
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hashString(str) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // --- Fine-Line Vector Die SVG Renderer (1..6 pips or idle die icon) ---
  function renderDieSVG(value) {
    const pipCoords = {
      1: [[12, 12]],
      2: [[7.5, 7.5], [16.5, 16.5]],
      3: [[7, 7], [12, 12], [17, 17]],
      4: [[7.5, 7.5], [16.5, 7.5], [7.5, 16.5], [16.5, 16.5]],
      5: [[7, 7], [17, 7], [12, 12], [7, 17], [17, 17]],
      6: [[7.5, 6.8], [16.5, 6.8], [7.5, 12], [16.5, 12], [7.5, 17.2], [16.5, 17.2]]
    };

    if (typeof value === 'number' && value >= 1 && value <= 6) {
      const pips = pipCoords[value]
        .map(([cx, cy]) => `<circle cx="${cx}" cy="${cy}" r="1.65" fill="currentColor"/>`)
        .join('');
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="2.5" y="2.5" width="19" height="19" rx="4.5" stroke="currentColor" stroke-width="1.6"/>${pips}</svg>`;
    }
    if (typeof value === 'number' && value > 6) {
      return `<svg viewBox="0 0 24 24" fill="none"><rect x="2.5" y="2.5" width="19" height="19" rx="4.5" stroke="currentColor" stroke-width="1.6"/><text x="12" y="16" text-anchor="middle" fill="currentColor" font-size="11.5" font-weight="600">${value}</text></svg>`;
    }
    if (value === 'done') {
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="m5 12.5 4.5 4.5L19 7.5"/></svg>`;
    }
    // Idle geometric die
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="3" width="18" height="18" rx="4.5"/><circle cx="8.5" cy="8.5" r="1.3" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.3" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.3" fill="currentColor" stroke="none"/></svg>`;
  }

  // --- Audio Synthesizer ---
  class SoundEngine {
    constructor() {
      this.enabled = true;
      this.ctx = null;
    }
    init() {
      if (!this.ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (AudioCtx) this.ctx = new AudioCtx();
      }
      if (this.ctx && this.ctx.state === 'suspended') this.ctx.resume();
    }
    tone(freq, duration = 0.5, type = 'sine', peak = 0.09, delay = 0) {
      if (!this.enabled) return;
      this.init();
      if (!this.ctx) return;
      const now = this.ctx.currentTime + delay;
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freq, now);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(peak, now + 0.016);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(now);
      osc.stop(now + duration + 0.04);
    }
    select() { this.tone(659.25, 0.2, 'sine', 0.055); }
    tick(i) {
      const s = [392, 440, 493.88, 587.33, 659.25, 783.99];
      this.tone(s[i % s.length], 0.12, 'triangle', 0.045);
    }
    line() {
      this.tone(523.25, 0.28, 'sine', 0.07);
      this.tone(783.99, 0.34, 'triangle', 0.03, 0.035);
    }
    claim(count = 1, special = false) {
      const notes = special
        ? [523.25, 659.25, 783.99, 987.77, 1174.66]
        : count >= 2
        ? [440, 554.37, 659.25, 880]
        : [392, 493.88, 587.33, 783.99];
      notes.forEach((f, idx) => this.tone(f, 0.9, 'sine', 0.08, idx * 0.05));
    }
    finish(win = true) {
      const notes = win
        ? [392, 493.88, 587.33, 783.99, 987.77]
        : [392, 466.16, 587.33, 698.46];
      notes.forEach((f, idx) => this.tone(f, 1.35, 'sine', 0.075, idx * 0.085));
    }
  }
  const sfx = new SoundEngine();

  // --- Progressive Stages (shared with Engine) ---
  const STAGES = Engine.STAGES;

  const PRESET_COORDS = {
    whale: [
      [0.50, 0.16], [0.29, 0.24], [0.71, 0.25],
      [0.17, 0.39], [0.43, 0.34], [0.66, 0.37], [0.84, 0.43],
      [0.25, 0.56], [0.73, 0.56],
      [0.16, 0.71], [0.36, 0.67], [0.59, 0.68], [0.81, 0.71],
      [0.44, 0.84], [0.68, 0.85]
    ],
    swan: [
      [0.50, 0.13], [0.46, 0.27], [0.22, 0.26], [0.78, 0.26],
      [0.14, 0.43], [0.33, 0.41], [0.68, 0.41], [0.86, 0.43],
      [0.26, 0.58], [0.45, 0.59], [0.63, 0.58], [0.77, 0.61],
      [0.35, 0.74], [0.56, 0.74], [0.49, 0.87], [0.20, 0.78]
    ]
  };

  // --- Persistent Progress ---
  let savedProgress = { unlockedStage: 0, cleared: {}, seenIntros: {}, theme: 'dawn' };
  try {
    const raw = localStorage.getItem('third_star_v2');
    if (raw) savedProgress = { ...savedProgress, ...JSON.parse(raw) };
  } catch (_) {}

  function applyBodyTheme() {
    document.body.classList.toggle('theme-night', savedProgress.theme === 'night');
  }
  applyBodyTheme();

  function saveProgress() {
    try {
      localStorage.setItem('third_star_v2', JSON.stringify(savedProgress));
    } catch (_) {}
  }

  // --- Canvases ---
  const bgCanvas = document.getElementById('bgCanvas');
  const bgCtx = bgCanvas.getContext('2d');
  const gameCanvas = document.getElementById('gameCanvas');
  const ctx = gameCanvas.getContext('2d');

  // --- Game State ---
  const state = {
    screen: 'home',
    selectedStageIdx: 0,
    mode: 'stage',
    seed: 12345,
    rng: mulberry32(12345),
    diceRng: mulberry32(67890),
    diceBags: { 1: [], 2: [] },
    challengeInfo: null,

    w: 380,
    h: 480,
    dpr: 1,
    stars: [],
    darkStars: [],
    edges: [],
    triangles: [],
    popups: [],
    ripples: [],
    totalTargetTris: 0,

    turn: 1,
    phase: 'roll',
    rolledValue: 0,
    stepsLeft: 0,
    drewThisTurn: false,
    scores: { 1: 0, 2: 0 },
    rerolls: { 1: 0, 2: 0 },
    banked: { 1: 0, 2: 0 },

    selectedStar: null,
    pointer: { x: 0, y: 0, dragging: false, hoverStar: null },
    guidePair: null
  };

  const bgMotes = Array.from({ length: 42 }, () => ({
    x: Math.random(),
    y: Math.random(),
    r: Math.random() * 1.3 + 0.4,
    a: Math.random() * 0.3 + 0.08,
    s: Math.random() * 1.1 + 0.3,
    p: Math.random() * Math.PI * 2
  }));

  // --- DOM Cache ---
  const $ = id => document.getElementById(id);
  const dom = {
    homeScreen: $('homeScreen'),
    gameScreen: $('gameScreen'),
    stagePicker: $('stagePicker'),
    startBtnTitle: $('startBtnTitle'),
    startBtnSub: $('startBtnSub'),
    btnStartJourney: $('btnStartJourney'),
    btnDaily: $('btnDaily'),
    btnPvP: $('btnPvP'),
    btnEnterCode: $('btnEnterCode'),
    btnTheme: $('btnTheme'),
    useHomeTheme: $('useHomeTheme'),
    lblHomeTheme: $('lblHomeTheme'),
    btnHomeSound: $('btnHomeSound'),
    useHomeSound: $('useHomeSound'),
    lblHomeSound: $('lblHomeSound'),

    btnBackHome: $('btnBackHome'),
    btnGameTheme: $('btnGameTheme'),
    useGameTheme: $('useGameTheme'),
    btnRestart: $('btnRestart'),
    btnGameSound: $('btnGameSound'),
    useGameSound: $('useGameSound'),
    lblStageName: $('lblStageName'),
    lblChallengeTarget: $('lblChallengeTarget'),
    lblSubStatus: $('lblSubStatus'),
    scoreStrip: $('scoreStrip'),
    sideP1: $('sideP1'),
    sideP2: $('sideP2'),
    lblP1: $('lblP1'),
    lblP2: $('lblP2'),
    valScoreP1: $('valScoreP1'),
    valScoreP2: $('valScoreP2'),
    lblRemainTris: $('lblRemainTris'),
    coachBar: $('coachBar'),
    unlockToast: $('unlockToast'),

    btnReroll: $('btnReroll'),
    lblRerollLeft: $('lblRerollLeft'),
    btnOrb: $('btnOrb'),
    orbDieBox: $('orbDieBox'),
    orbLabel: $('orbLabel'),
    btnBank: $('btnBank'),

    introOverlay: $('introOverlay'),
    introBadge: $('introBadge'),
    introTitle: $('introTitle'),
    introDesc: $('introDesc'),
    btnAckIntro: $('btnAckIntro'),

    resultOverlay: $('resultOverlay'),
    resBadge: $('resBadge'),
    resHeadline: $('resHeadline'),
    resSub: $('resSub'),
    resScoreRow: $('resScoreRow'),
    resRankList: $('resRankList'),
    dailyLbBox: $('dailyLbBox'),
    inpDailyNick: $('inpDailyNick'),
    btnSubmitDaily: $('btnSubmitDaily'),
    dailyLbList: $('dailyLbList'),
    resWho1: $('resWho1'),
    resWho2: $('resWho2'),
    resPts1: $('resPts1'),
    resPts2: $('resPts2'),
    lobbyOverlay: $('lobbyOverlay'),
    lobbyTabs: $('lobbyTabs'),
    lobbyConfigPane: $('lobbyConfigPane'),
    lobbyJoinPane: $('lobbyJoinPane'),
    lobbyWaitPane: $('lobbyWaitPane'),
    lobbyCountSeg: $('lobbyCountSeg'),
    lobbyPresetList: $('lobbyPresetList'),
    btnLobbyCreate: $('btnLobbyCreate'),
    btnLobbyLocalStart: $('btnLobbyLocalStart'),
    inpJoinCode: $('inpJoinCode'),
    btnLobbyJoin: $('btnLobbyJoin'),
    lobbyCodeText: $('lobbyCodeText'),
    lobbyModeTag: $('lobbyModeTag'),
    lobbySeats: $('lobbySeats'),
    btnCopyRoomInvite: $('btnCopyRoomInvite'),
    btnOpenTestWin: $('btnOpenTestWin'),
    btnLobbyStart: $('btnLobbyStart'),
    btnCloseLobby: $('btnCloseLobby'),
    btnNextAction: $('btnNextAction'),
    btnShareChallenge: $('btnShareChallenge'),
    btnReplaySame: $('btnReplaySame'),

    challengeOverlay: $('challengeOverlay'),
    chalModalBadge: $('chalModalBadge'),
    chalModalTitle: $('chalModalTitle'),
    chalModalDesc: $('chalModalDesc'),
    shareBox: $('shareBox'),
    acceptBox: $('acceptBox'),
    inpChallengerName: $('inpChallengerName'),
    txtSharePreview: $('txtSharePreview'),
    btnCopyChallenge: $('btnCopyChallenge'),
    btnSavePoster: $('btnSavePoster'),
    inpChallengeCode: $('inpChallengeCode'),
    btnStartCodeChallenge: $('btnStartCodeChallenge'),
    btnCloseChallenge: $('btnCloseChallenge')
  };

  // --- Geometry Engine ---
  function dist(a, b) { return Math.hypot(a.x - b.x, a.y - b.y); }

  function cross(o, a, b) {
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  }

  function pointToSegDist(p, a, b, clampEnds = true) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    if (len2 < 1e-6) return dist(p, a);
    const t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2;
    if (clampEnds && (t <= 0.03 || t >= 0.97)) return Infinity;
    const cl = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + cl * vx), p.y - (a.y + cl * vy));
  }

  function segIntersect(p1, p2, p3, p4) {
    const d1 = cross(p3, p4, p1), d2 = cross(p3, p4, p2);
    const d3 = cross(p1, p2, p3), d4 = cross(p1, p2, p4);
    return (((d1 > 1e-5 && d2 < -1e-5) || (d1 < -1e-5 && d2 > 1e-5)) &&
            ((d3 > 1e-5 && d4 < -1e-5) || (d3 < -1e-5 && d4 > 1e-5)));
  }

  function pointInTri(p, a, b, c) {
    const c1 = cross(a, b, p), c2 = cross(b, c, p), c3 = cross(c, a, p);
    const neg = (c1 < -1e-4) || (c2 < -1e-4) || (c3 < -1e-4);
    const pos = (c1 > 1e-4) || (c2 > 1e-4) || (c3 > 1e-4);
    return !(neg && pos);
  }

  function hasEdge(edges, i, j) {
    const u = Math.min(i, j), v = Math.max(i, j);
    return edges.some(e => e.a === u && e.b === v);
  }

  function isValidEdge(i, j, edges = state.edges, stars = state.stars) {
    if (i === j || i == null || j == null) return false;
    if (hasEdge(edges, i, j)) return false;
    const A = stars[i], B = stars[j];
    const clearR = Math.max(15, Math.min(state.w, state.h) * 0.038);

    for (let k = 0; k < stars.length; k++) {
      if (k === i || k === j) continue;
      if (pointToSegDist(stars[k], A, B, true) < clearR) return false;
    }
    for (const d of state.darkStars) {
      if (pointToSegDist(d, A, B, false) < d.r) return false;
    }
    for (const e of edges) {
      if (e.a === i || e.a === j || e.b === i || e.b === j) continue;
      if (segIntersect(A, B, stars[e.a], stars[e.b])) return false;
    }
    return true;
  }

  // Human-readable reason why edge (i, j) cannot be drawn.
  function getInvalidEdgeReason(i, j, edges = state.edges, stars = state.stars) {
    if (hasEdge(edges, i, j)) return '这两颗星已经连过啦';
    const A = stars[i], B = stars[j];
    const clearR = Math.max(15, Math.min(state.w, state.h) * 0.038);
    for (let k = 0; k < stars.length; k++) {
      if (k !== i && k !== j && pointToSegDist(stars[k], A, B, true) < clearR) return '中间隔着别的星星';
    }
    for (const d of state.darkStars) {
      if (pointToSegDist(d, A, B, false) < d.r) return '会穿过暗星';
    }
    return '不能和已有的线交叉';
  }

  // Cancel "×" bubble shown next to the selected star.
  function cancelBubblePos() {
    const s = state.stars[state.selectedStar];
    if (!s) return null;
    const x = Math.min(state.w - 14, Math.max(14, s.x + 22));
    const y = Math.min(state.h - 14, Math.max(14, s.y - 22));
    return { x, y, r: 12 };
  }

  function cancelBubbleHit(x, y) {
    if (state.selectedStar === null) return false;
    const b = cancelBubblePos();
    return !!b && Math.hypot(x - b.x, y - b.y) <= b.r + 6;
  }

  function getAllValidMoves(edges = state.edges) {
    const res = [];
    for (let i = 0; i < state.stars.length; i++) {
      for (let j = i + 1; j < state.stars.length; j++) {
        if (isValidEdge(i, j, edges)) res.push([i, j]);
      }
    }
    return res;
  }

  function findNewTriangles(i, j, edges = state.edges) {
    const stars = state.stars;
    const found = [];
    for (let k = 0; k < stars.length; k++) {
      if (k === i || k === j) continue;
      if (hasEdge(edges, i, k) && hasEdge(edges, j, k)) {
        const A = stars[i], B = stars[j], C = stars[k];
        if (Math.abs(cross(A, B, C)) < 1e-2) continue;
        let empty = true;
        for (let m = 0; m < stars.length; m++) {
          if (m === i || m === j || m === k) continue;
          if (pointInTri(stars[m], A, B, C)) { empty = false; break; }
        }
        if (empty) {
          for (const d of state.darkStars) {
            if (pointInTri(d, A, B, C)) { empty = false; break; }
          }
        }
        if (empty) {
          const ids = [i, j, k].sort((x, y) => x - y);
          const hasGold = stars[i].golden || stars[j].golden || stars[k].golden;
          const pulsarStars = [stars[i], stars[j], stars[k]].filter(s => s.pulsar && !s.pulsarUsed);
          found.push({
            a: ids[0], b: ids[1], c: ids[2],
            points: hasGold ? 2 : 1,
            hasGold,
            pulsars: pulsarStars,
            cx: (A.x + B.x + C.x) / 3,
            cy: (A.y + B.y + C.y) / 3
          });
        }
      }
    }
    return found;
  }

  function estimateTotalTriangles() {
    const simEdges = [];
    let simTris = 0;
    let guard = 0;
    while (guard++ < 200) {
      const moves = getAllValidMoves(simEdges);
      if (moves.length === 0) break;
      const [u, v] = moves[0];
      simTris += findNewTriangles(u, v, simEdges).length;
      simEdges.push({ a: u, b: v });
    }
    return Math.max(1, simTris);
  }

  function computeLargestNebula(owner) {
    const mine = state.triangles.filter(t => t.owner === owner);
    if (mine.length === 0) return 0;
    const visited = new Set();
    let best = 0;
    function shareEdge(t1, t2) {
      const s1 = [t1.a, t1.b, t1.c];
      const s2 = [t2.a, t2.b, t2.c];
      let common = 0;
      for (const v of s1) if (s2.includes(v)) common++;
      return common === 2;
    }
    for (let i = 0; i < mine.length; i++) {
      if (visited.has(i)) continue;
      let size = 0;
      const q = [i];
      visited.add(i);
      while (q.length) {
        const cur = q.pop();
        size++;
        for (let j = 0; j < mine.length; j++) {
          if (!visited.has(j) && shareEdge(mine[cur], mine[j])) {
            visited.add(j);
            q.push(j);
          }
        }
      }
      if (size > best) best = size;
    }
    return best;
  }

  // --- Fair Dice Bag ---
  function nextFairDie(player) {
    if (!state.diceBags[player] || state.diceBags[player].length === 0) {
      const bag = [1, 2, 3, 4, 5, 6];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(state.diceRng() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
      if (state.mode === 'stage' && state.selectedStageIdx === 0 && player === 1 && state.edges.length === 0) {
        const goodIdx = bag.findIndex(v => v === 3 || v === 4);
        if (goodIdx > -1) {
          const val = bag.splice(goodIdx, 1)[0];
          bag.push(val);
        }
      }
      state.diceBags[player] = bag;
    }
    return state.diceBags[player].pop();
  }

  function currentStageConfig() {
    if (state.mode === 'daily') return STAGES[3];
    if (state.mode === 'pvp') return STAGES[Math.max(2, state.selectedStageIdx)];
    if (state.mode === 'challenge' && state.challengeInfo) {
      return STAGES[state.challengeInfo.stageIdx] || STAGES[2];
    }
    return STAGES[state.selectedStageIdx] || STAGES[0];
  }

  function buildBoard() {
    const cfg = currentStageConfig();
    const rng = state.rng;
    const padX = state.w * 0.11;
    const padTop = state.h * 0.09;
    const padBot = state.h * 0.12;
    const uw = state.w - padX * 2;
    const uh = state.h - padTop - padBot;

    state.darkStars = [];
    if (cfg.darkCount > 0) {
      state.darkStars.push({
        x: state.w * (0.48 + (rng() - 0.5) * 0.06),
        y: state.h * (0.47 + (rng() - 0.5) * 0.06),
        r: Math.min(uw, uh) * 0.085
      });
    }

    const stars = [];
    if (cfg.preset && PRESET_COORDS[cfg.preset]) {
      PRESET_COORDS[cfg.preset].forEach(pt => {
        const jx = (rng() - 0.5) * 0.016;
        const jy = (rng() - 0.5) * 0.016;
        const x = padX + ((pt[0] + jx - 0.12) / 0.76) * uw;
        const y = padTop + ((pt[1] + jy - 0.12) / 0.76) * uh;
        if (state.darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 18)) return;
        stars.push({ id: stars.length, x, y, golden: false, pulsar: false, pulsarUsed: false, phase: rng() * 6.28 });
      });
    } else {
      const target = cfg.starCount;
      const minD = Math.min(uw, uh) * (target <= 9 ? 0.27 : target <= 12 ? 0.22 : 0.185);
      let tries = 0;
      while (stars.length < target && tries < 2500) {
        tries++;
        const x = padX + rng() * uw;
        const y = padTop + rng() * uh;
        if (state.darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) continue;
        if (stars.some(s => Math.hypot(s.x - x, s.y - y) < minD)) continue;

        let col = false;
        for (let a = 0; a < stars.length && !col; a++) {
          for (let b = a + 1; b < stars.length; b++) {
            const area2 = Math.abs(cross(stars[a], stars[b], { x, y }));
            if (area2 / dist(stars[a], stars[b]) < 16) { col = true; break; }
          }
        }
        if (col && tries < 1800) continue;
        stars.push({ id: stars.length, x, y, golden: false, pulsar: false, pulsarUsed: false, phase: rng() * 6.28 });
      }
    }

    const center = { x: state.w / 2, y: state.h / 2 };
    const byCenter = [...stars].sort((a, b) => dist(a, center) - dist(b, center));
    let assigned = 0;
    for (const s of byCenter) {
      if (assigned >= cfg.goldenCount) break;
      if (assigned === 0 || byCenter.filter(g => g.golden).every(g => dist(g, s) > Math.min(uw, uh) * 0.24)) {
        s.golden = true;
        assigned++;
      }
    }
    let pAssigned = 0;
    for (const s of byCenter.slice().reverse()) {
      if (pAssigned >= cfg.pulsarCount) break;
      if (!s.golden) {
        s.pulsar = true;
        pAssigned++;
      }
    }

    state.stars = stars;
    state.totalTargetTris = estimateTotalTriangles();
  }

  // --- Home & Lifecycle ---
  function renderHomePicker() {
    dom.stagePicker.innerHTML = '';
    STAGES.forEach((st, idx) => {
      const unlocked = idx <= savedProgress.unlockedStage + 1;
      const cleared = !!savedProgress.cleared[idx];
      const chip = document.createElement('button');
      chip.className = 'stage-chip' +
        (state.selectedStageIdx === idx ? ' selected' : '') +
        (cleared ? ' cleared' : '');

      const statusIcon = cleared
        ? `<svg><use href="#ico-check"/></svg>`
        : (!unlocked ? `<svg><use href="#ico-lock"/></svg>` : '');
      const numLabel = String(idx + 1).padStart(2, '0');

      chip.innerHTML = `
        <span class="chip-top"><span>${numLabel}</span>${statusIcon}</span>
        <span class="chip-name">${st.name}</span>
      `;
      chip.addEventListener('click', () => {
        sfx.select();
        state.selectedStageIdx = idx;
        renderHomePicker();
        updateHomeCTA();
      });
      dom.stagePicker.appendChild(chip);
    });
  }

  function updateHomeCTA() {
    const st = STAGES[state.selectedStageIdx];
    dom.startBtnTitle.textContent = `进入${st.stepLabel} · ${st.name}`;
    dom.startBtnSub.textContent = st.subtitle;
  }

  function syncTopIcons() {
    const isNight = savedProgress.theme === 'night';
    const themeHref = isNight ? '#ico-moon' : '#ico-sun';
    dom.useHomeTheme.setAttribute('href', themeHref);
    dom.useGameTheme.setAttribute('href', themeHref);
    dom.lblHomeTheme.textContent = isNight ? '星夜' : '晨曦';

    const sndHref = sfx.enabled ? '#ico-sound-on' : '#ico-sound-off';
    dom.useHomeSound.setAttribute('href', sndHref);
    dom.useGameSound.setAttribute('href', sndHref);
    dom.lblHomeSound.textContent = sfx.enabled ? '音效' : '静音';
  }

  function resizeAll() {
    state.dpr = Math.min(window.devicePixelRatio || 1, 2);
    bgCanvas.width = Math.round(window.innerWidth * state.dpr);
    bgCanvas.height = Math.round(window.innerHeight * state.dpr);
    bgCtx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);

    if (state.screen === 'game') {
      const rect = gameCanvas.parentElement.getBoundingClientRect();
      if (rect.width > 10 && rect.height > 10) {
        const prevW = state.w, prevH = state.h;
        state.w = rect.width;
        state.h = rect.height;
        gameCanvas.width = Math.round(rect.width * state.dpr);
        gameCanvas.height = Math.round(rect.height * state.dpr);
        ctx.setTransform(state.dpr, 0, 0, state.dpr, 0, 0);
        if (state.stars.length && prevW > 0 && prevH > 0) {
          const sx = state.w / prevW, sy = state.h / prevH;
          state.stars.forEach(s => { s.x *= sx; s.y *= sy; });
          state.darkStars.forEach(d => { d.x *= sx; d.y *= sy; });
          state.triangles.forEach(t => {
            t.cx = (state.stars[t.a].x + state.stars[t.b].x + state.stars[t.c].x) / 3;
            t.cy = (state.stars[t.a].y + state.stars[t.b].y + state.stars[t.c].y) / 3;
          });
        }
      }
    }
  }

  function startMatch(mode, customSeed = null) {
    state.mode = mode;
    dom.homeScreen.classList.add('hidden');
    dom.gameScreen.classList.remove('hidden');
    dom.resultOverlay.classList.add('hidden');
    state.screen = 'game';

    resizeAll();

    if (customSeed !== null) {
      state.seed = customSeed >>> 0;
    } else if (mode === 'daily') {
      const d = new Date();
      const key = `DAILY-${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
      state.seed = hashString(key);
    } else {
      state.seed = (Math.random() * 0xffffffff) >>> 0;
    }

    state.rng = mulberry32(state.seed);
    state.diceRng = mulberry32(state.seed ^ 0x9e3779b9);
    state.diceBags = { 1: [], 2: [] };

    buildBoard();

    const cfg = currentStageConfig();
    state.edges = [];
    state.triangles = [];
    state.popups = [];
    state.ripples = [];
    state.turn = 1;
    state.phase = 'roll';
    state.rolledValue = 0;
    state.stepsLeft = 0;
    state.drewThisTurn = false;
    state.scores = { 1: 0, 2: 0 };
    state.rerolls = { 1: cfg.allowReroll ? 1 : 0, 2: cfg.allowReroll ? 1 : 0 };
    state.banked = { 1: 0, 2: 0 };
    state.selectedStar = null;
    state.guidePair = null;

    if (mode === 'stage' && cfg.intro && !savedProgress.seenIntros[cfg.id]) {
      savedProgress.seenIntros[cfg.id] = true;
      saveProgress();
      dom.introBadge.textContent = cfg.intro.badge;
      dom.introTitle.textContent = cfg.intro.title;
      dom.introDesc.textContent = cfg.intro.desc;
      dom.introOverlay.classList.remove('hidden');
    }

    refreshHUD();
  }

  function computeOnboardingHint() {
    if (state.mode !== 'stage' || state.selectedStageIdx !== 0 || state.turn !== 1) {
      state.guidePair = null;
      return;
    }
    if (state.triangles.length > 0) {
      state.guidePair = null;
      return;
    }
    const moves = getAllValidMoves();
    for (const [u, v] of moves) {
      if (findNewTriangles(u, v).length > 0) {
        state.guidePair = [u, v];
        return;
      }
    }
    if (state.edges.length === 1) {
      const e = state.edges[0];
      for (let k = 0; k < state.stars.length; k++) {
        if (k === e.a || k === e.b) continue;
        if (isValidEdge(e.b, k) && isValidEdge(e.a, k)) {
          let empty = true;
          for (let m = 0; m < state.stars.length; m++) {
            if (m === e.a || m === e.b || m === k) continue;
            if (pointInTri(state.stars[m], state.stars[e.a], state.stars[e.b], state.stars[k])) { empty = false; break; }
          }
          if (empty) { state.guidePair = [e.b, k]; return; }
        }
      }
    }
    if (state.edges.length === 0 && moves.length > 0) {
      moves.sort((m1, m2) => dist(state.stars[m1[0]], state.stars[m1[1]]) - dist(state.stars[m2[0]], state.stars[m2[1]]));
      state.guidePair = moves[0];
    }
  }

  function refreshHUD() {
    syncTopIcons();
    const cfg = currentStageConfig();
    const isPvP = state.mode === 'pvp';

    if (state.mode === 'daily') {
      const d = new Date();
      dom.lblStageName.textContent = `今日挑战 · ${d.getMonth() + 1}月${d.getDate()}日`;
      dom.lblChallengeTarget.classList.add('hidden');
    } else if (state.mode === 'challenge' && state.challengeInfo) {
      dom.lblStageName.textContent = `同图挑战 #${(state.seed % 10000).toString().padStart(4, '0')}`;
      dom.lblChallengeTarget.textContent = `目标：超越「${state.challengeInfo.fromName}」的 ${state.challengeInfo.targetScore} 分`;
      dom.lblChallengeTarget.classList.remove('hidden');
    } else if (isPvP) {
      dom.lblStageName.textContent = `双人同屏 · ${cfg.name}`;
      dom.lblChallengeTarget.classList.add('hidden');
    } else {
      dom.lblStageName.textContent = `${cfg.stepLabel} · ${cfg.name}`;
      dom.lblChallengeTarget.classList.add('hidden');
    }

    dom.lblP1.textContent = isPvP ? '赤陶 P1' : (state.banked[1] > 0 ? '你 (+1步)' : '你');
    dom.lblP2.textContent = isPvP ? '松石 P2' : '对手';
    dom.valScoreP1.textContent = state.scores[1];
    dom.valScoreP2.textContent = state.scores[2];

    dom.sideP1.classList.toggle('active', state.turn === 1);
    dom.sideP2.classList.toggle('active', state.turn === 2);

    const remain = Math.max(0, state.totalTargetTris - state.triangles.length);
    dom.lblRemainTris.textContent = remain > 0 ? `剩余 ${remain} 格` : '已全部围完';

    dom.btnReroll.classList.toggle('slot-hidden', !cfg.allowReroll);
    dom.btnBank.classList.toggle('slot-hidden', !cfg.allowBank);

    const humanTurn = isPvP || state.turn === 1;

    if (state.phase === 'roll') {
      dom.btnOrb.disabled = !humanTurn;
      dom.btnOrb.classList.toggle('pulse', humanTurn);
      dom.orbDieBox.innerHTML = renderDieSVG('idle');
      const extra = state.banked[state.turn] > 0 ? ` (+${state.banked[state.turn]}步)` : '';
      dom.orbLabel.textContent = humanTurn ? `摇出步数${extra}` : '对方思考中';

      dom.btnReroll.disabled = true;
      dom.btnBank.disabled = true;
      dom.lblRerollLeft.textContent = state.rerolls[state.turn] > 0 ? '可用 1 次' : '已用完';

      dom.coachBar.textContent = humanTurn
        ? (isPvP ? `轮到${state.turn === 1 ? '赤陶 P1' : '松石 P2'}，轻触下方摇出步数` : '轮到你了，轻触下方摇出步数')
        : '对手正在思考布局…';
    } else if (state.phase === 'draw') {
      dom.btnOrb.disabled = true;
      dom.btnOrb.classList.remove('pulse');
      dom.orbDieBox.innerHTML = renderDieSVG(state.stepsLeft);
      dom.orbLabel.textContent = `剩余 ${state.stepsLeft} 步`;

      dom.btnReroll.disabled = !(humanTurn && !state.drewThisTurn && state.rerolls[state.turn] > 0);
      dom.lblRerollLeft.textContent = state.rerolls[state.turn] > 0 ? '未连线可换' : '已用完';
      dom.btnBank.disabled = !(humanTurn && state.stepsLeft === 1 && state.banked[state.turn] < 1);

      computeOnboardingHint();

      if (!humanTurn) {
        dom.coachBar.textContent = `对手正在连线（剩余 ${state.stepsLeft} 步）`;
      } else if (state.mode === 'stage' && state.selectedStageIdx === 0 && state.triangles.length === 0) {
        if (state.edges.length === 2 && state.guidePair) {
          dom.coachBar.textContent = '连上第 3 条边，闭合三角形即可得分';
        } else {
          dom.coachBar.textContent = state.selectedStar !== null
            ? '轻触另一颗带圆环的星点完成连线'
            : '顺着虚线提示，依次点选两颗星点连线';
        }
      } else {
        dom.coachBar.textContent = state.selectedStar !== null
          ? '点选任意带圆环的星点完成连线（点空白处取消）'
          : `连接两颗星点，围出空心三角形得分（剩 ${state.stepsLeft} 步）`;
      }
    } else if (state.phase === 'ended') {
      dom.btnOrb.disabled = true;
      dom.btnOrb.classList.remove('pulse');
      dom.orbDieBox.innerHTML = renderDieSVG('done');
      dom.orbLabel.textContent = '本局完成';
      dom.btnReroll.disabled = true;
      dom.btnBank.disabled = true;
      dom.coachBar.textContent = '所有可围区域均已点亮';
    }
  }

  function showToast(msg) {
    dom.unlockToast.textContent = msg;
    dom.unlockToast.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => dom.unlockToast.classList.add('hidden'), 2600);
  }

  // --- Actions ---
  function rollDice(isReroll = false) {
    if (state.phase === 'ended') return;
    if (!isReroll && state.phase !== 'roll') return;
    if (isReroll && (state.drewThisTurn || state.rerolls[state.turn] <= 0)) return;

    if (isReroll) state.rerolls[state.turn]--;

    const avail = getAllValidMoves().length;
    if (avail === 0) { finishMatch(); return; }

    state.phase = 'rolling';
    dom.btnOrb.disabled = true;
    dom.btnOrb.classList.remove('pulse');
    dom.btnReroll.disabled = true;
    dom.btnBank.disabled = true;

    let ticks = 0;
    const timer = setInterval(() => {
      ticks++;
      const face = Math.floor(Math.random() * 6) + 1;
      dom.orbDieBox.innerHTML = renderDieSVG(face);
      dom.orbLabel.textContent = '摇点中…';
      sfx.tick(ticks);

      if (ticks >= 7) {
        clearInterval(timer);
        const raw = nextFairDie(state.turn);
        const banked = isReroll ? 0 : state.banked[state.turn];
        if (!isReroll) state.banked[state.turn] = 0;

        state.rolledValue = raw;
        state.stepsLeft = Math.min(raw + banked, avail);
        state.drewThisTurn = false;
        state.selectedStar = null;
        state.phase = 'draw';
        refreshHUD();

        if (state.mode !== 'pvp' && state.turn === 2) {
          runAITurn();
        }
      }
    }, 55);
  }

  function commitEdge(i, j) {
    if (!isValidEdge(i, j)) return false;
    const u = Math.min(i, j), v = Math.max(i, j);
    const tris = findNewTriangles(u, v);

    state.edges.push({ a: u, b: v, owner: state.turn });
    state.drewThisTurn = true;
    state.stepsLeft--;
    state.selectedStar = null;

    let bonusSteps = 0;
    if (tris.length > 0) {
      let gained = 0;
      let special = false;
      const isNight = savedProgress.theme === 'night';
      tris.forEach(t => {
        t.owner = state.turn;
        t.createdAt = performance.now();
        state.triangles.push(t);
        gained += t.points;
        if (t.hasGold) special = true;
        t.pulsars.forEach(ps => {
          if (!ps.pulsarUsed) {
            ps.pulsarUsed = true;
            bonusSteps++;
            special = true;
          }
        });
        state.ripples.push({
          x: t.cx, y: t.cy,
          color: state.turn === 1
            ? (isNight ? '224, 139, 103' : '212, 111, 77')
            : (isNight ? '99, 168, 168' : '70, 133, 133'),
          born: performance.now()
        });
        state.popups.push({
          x: t.cx, y: t.cy,
          text: `+${t.points}`,
          color: state.turn === 1
            ? (isNight ? '#e89d7c' : '#c05a38')
            : (isNight ? '#7bc0c0' : '#367070'),
          born: performance.now()
        });
      });
      state.scores[state.turn] += gained;
      if (bonusSteps > 0) {
        state.stepsLeft += bonusSteps;
        showToast(`脉冲连击：额外奖励 +${bonusSteps} 步`);
      }
      sfx.claim(tris.length, special);
    } else {
      sfx.line();
    }

    const remainMoves = getAllValidMoves().length;
    if (remainMoves === 0) {
      finishMatch();
      return true;
    }
    if (state.stepsLeft > remainMoves) state.stepsLeft = remainMoves;

    if (state.stepsLeft <= 0) {
      switchTurn();
    } else {
      refreshHUD();
    }
    return true;
  }

  function bankStep() {
    if (state.phase !== 'draw' || state.stepsLeft !== 1 || state.banked[state.turn] >= 1) return;
    state.banked[state.turn] = 1;
    state.stepsLeft = 0;
    state.selectedStar = null;
    sfx.select();
    showToast('已留存 1 步至下一回合');
    switchTurn();
  }

  function switchTurn() {
    state.turn = state.turn === 1 ? 2 : 1;
    state.phase = 'roll';
    state.selectedStar = null;
    state.guidePair = null;
    refreshHUD();

    if (state.mode !== 'pvp' && state.turn === 2) {
      setTimeout(() => {
        if (state.phase === 'roll' && state.turn === 2) rollDice(false);
      }, 520);
    }
  }

  function finishMatch() {
    state.phase = 'ended';
    state.guidePair = null;
    const cfg = currentStageConfig();

    let nebulaMsg = '';
    if (cfg.nebulaBonus > 0) {
      const n1 = computeLargestNebula(1);
      const n2 = computeLargestNebula(2);
      if (n1 > n2) {
        state.scores[1] += cfg.nebulaBonus;
        nebulaMsg = `（含最大连片奖 +${cfg.nebulaBonus} 分）`;
      } else if (n2 > n1) {
        state.scores[2] += cfg.nebulaBonus;
        nebulaMsg = `（对方获最大连片奖 +${cfg.nebulaBonus} 分）`;
      }
    }

    refreshHUD();
    const s1 = state.scores[1], s2 = state.scores[2];
    const p1Win = s1 > s2;
    sfx.finish(p1Win);

    if (state.mode === 'stage' && p1Win) {
      savedProgress.cleared[state.selectedStageIdx] = true;
      if (state.selectedStageIdx + 1 < STAGES.length) {
        savedProgress.unlockedStage = Math.max(savedProgress.unlockedStage, state.selectedStageIdx + 1);
      }
      saveProgress();
    }

    setTimeout(() => {
      const isPvP = state.mode === 'pvp';
      dom.resWho1.textContent = isPvP ? '赤陶 P1' : '你';
      dom.resWho2.textContent = isPvP ? '松石 P2' : '对手';
      dom.resPts1.textContent = s1;
      dom.resPts2.textContent = s2;

      if (state.mode === 'challenge' && state.challengeInfo) {
        const target = state.challengeInfo.targetScore;
        dom.resBadge.textContent = '同图挑战结算';
        if (s1 > target) {
          dom.resHeadline.textContent = `挑战成功，反超 ${s1 - target} 分`;
          dom.resSub.textContent = `你在同一张星图拿到 ${s1} 分，超越了「${state.challengeInfo.fromName}」的纪录`;
        } else if (s1 === target) {
          dom.resHeadline.textContent = `旗鼓相当，追平 ${target} 分`;
          dom.resSub.textContent = `与「${state.challengeInfo.fromName}」同分，再试一次即可反超`;
        } else {
          dom.resHeadline.textContent = `还差 ${target - s1 + 1} 分即可反超`;
          dom.resSub.textContent = `「${state.challengeInfo.fromName}」在此图拿到 ${target} 分，调整布局再战一局`;
        }
        dom.btnNextAction.textContent = '再次挑战此图';
      } else if (isPvP) {
        dom.resBadge.textContent = '双人同屏结算';
        dom.resHeadline.textContent = s1 > s2 ? '赤陶 P1 获胜' : (s2 > s1 ? '松石 P2 获胜' : '双方握手言和');
        dom.resSub.textContent = `本局共围出 ${state.triangles.length} 处三角区域 ${nebulaMsg}`;
        dom.btnNextAction.textContent = '开启新的一局';
      } else if (state.mode === 'daily') {
        dom.resBadge.textContent = '今日挑战结算';
        dom.resHeadline.textContent = p1Win ? `今日战绩：${s1} 分胜出` : `今日得分：${s1} 分`;
        dom.resSub.textContent = `可邀请好友挑战同一张今日星图 ${nebulaMsg}`;
        dom.btnNextAction.textContent = '返回主页';
      } else {
        dom.resBadge.textContent = `${cfg.stepLabel} · ${cfg.name}`;
        if (p1Win) {
          const hasNext = state.selectedStageIdx + 1 < STAGES.length;
          dom.resHeadline.textContent = hasNext ? '顺利过关' : '已通关全部章节';
          dom.resSub.textContent = hasNext
            ? `下一章将解锁「${STAGES[state.selectedStageIdx + 1].name}」新机制 ${nebulaMsg}`
            : `已掌握全部星图技巧，可向好友发起同图挑战 ${nebulaMsg}`;
          dom.btnNextAction.textContent = hasNext ? `进入${STAGES[state.selectedStageIdx + 1].stepLabel}` : '再玩一局';
        } else {
          dom.resHeadline.textContent = s1 === s2 ? '平分秋色' : '惜败一筹';
          dom.resSub.textContent = '提示：回合最后 1 步避免连成 V 字夹角留给对方封口';
          dom.btnNextAction.textContent = '重新挑战本章';
        }
      }

      if (state.mode === 'daily' && Transport && dom.dailyLbBox) {
        dom.dailyLbBox.classList.remove('hidden');
        const dateKey = new Date().toISOString().slice(0, 10);
        Transport.fetchDailyTop(dateKey).then((res) => {
          const list = Array.isArray(res) ? res : (res && res.entries) || [];
          renderDailyLeaderboard(list);
        }).catch(() => {});
      } else if (dom.dailyLbBox) {
        dom.dailyLbBox.classList.add('hidden');
      }

      dom.resultOverlay.classList.remove('hidden');
    }, 620);
  }

  function renderDailyLeaderboard(list) {
    if (!dom.dailyLbList) return;
    if (!list || !list.length) {
      dom.dailyLbList.innerHTML = '<div class="daily-lb-row"><span>暂无今日战绩</span><span>—</span></div>';
      return;
    }
    dom.dailyLbList.innerHTML = list.slice(0, 10).map((item, idx) => `
      <div class="daily-lb-row">
        <span>#${idx + 1} ${item.name || '星旅人'}</span>
        <span>${item.score} 分</span>
      </div>
    `).join('');
  }

  // --- Adaptive AI ---
  function evalMove(move, stepsLeft, skill) {
    const [u, v] = move;
    const tris = findNewTriangles(u, v);
    const gain = tris.reduce((s, t) => s + t.points, 0);
    const pulsarHit = tris.some(t => t.pulsars.length > 0) ? 3 : 0;

    const nextEdges = [...state.edges, { a: u, b: v }];
    let feedPenalty = 0;
    let chainBonus = 0;

    for (let k = 0; k < state.stars.length; k++) {
      if (k === u || k === v) continue;
      for (const end of [u, v]) {
        if (!isValidEdge(end, k, nextEdges)) continue;
        const follow = findNewTriangles(Math.min(end, k), Math.max(end, k), nextEdges);
        if (follow.length > 0) {
          const pts = follow.reduce((s, t) => s + t.points, 0);
          if (stepsLeft >= 2) chainBonus = Math.max(chainBonus, pts * 4.2);
          else feedPenalty += pts;
        }
      }
    }

    const noise = (1 - skill) * (Math.random() * 10 - 5) + Math.random() * 0.2;
    return gain * 12 + pulsarHit + (chainBonus - feedPenalty * 8.5) * skill + noise;
  }

  function runAITurn() {
    if (state.phase !== 'draw' || state.turn !== 2) return;
    const cfg = currentStageConfig();

    setTimeout(() => {
      if (state.phase !== 'draw' || state.turn !== 2) return;
      const moves = getAllValidMoves();
      if (!moves.length) { finishMatch(); return; }

      let best = moves[0], bestSc = -Infinity;
      for (const m of moves) {
        const sc = evalMove(m, state.stepsLeft, cfg.aiLevel);
        if (sc > bestSc) { bestSc = sc; best = m; }
      }

      if (cfg.allowBank && cfg.aiLevel >= 0.8 && state.stepsLeft === 1 && bestSc < -4 && state.banked[2] < 1) {
        bankStep();
        return;
      }

      commitEdge(best[0], best[1]);
      if (state.phase === 'draw' && state.turn === 2 && state.stepsLeft > 0) {
        runAITurn();
      }
    }, 500);
  }

  // --- Challenge Share / Decode ---
  function buildChallengePayload() {
    const name = (dom.inpChallengerName.value || '星旅人').trim().slice(0, 10);
    const stageIdx = state.mode === 'daily' ? 3 : state.selectedStageIdx;
    const payload = { n: name, s: state.seed, g: stageIdx, p: state.scores[1] };
    const code = btoa(encodeURIComponent(JSON.stringify(payload)));
    const baseUrl = window.location.origin + window.location.pathname;
    const url = `${baseUrl}?c=${code}`;
    return {
      name,
      score: payload.p,
      code,
      url,
      shareText: `我在《第三颗星》星图 #${(state.seed % 10000).toString().padStart(4, '0')} 拿到了 ${payload.p} 分，同一张星图你能超过我吗？\n应战链接：${url}\n挑战口令：STAR-${code}`
    };
  }

  function parseChallengeInput(raw) {
    if (!raw) return null;
    let token = raw.trim();
    const urlMatch = token.match(/[?&]c=([A-Za-z0-9+/=%_-]+)/);
    if (urlMatch) token = decodeURIComponent(urlMatch[1]);
    const codeMatch = token.match(/STAR-([A-Za-z0-9+/=]+)/);
    if (codeMatch) token = codeMatch[1];
    try {
      const obj = JSON.parse(decodeURIComponent(atob(token)));
      if (typeof obj.s === 'number' && typeof obj.p === 'number') {
        return {
          fromName: String(obj.n || '好友').slice(0, 10),
          seed: obj.s >>> 0,
          stageIdx: Math.max(0, Math.min(STAGES.length - 1, Number(obj.g) || 0)),
          targetScore: Number(obj.p) || 0
        };
      }
    } catch (_) {}
    return null;
  }

  function openShareModal() {
    dom.chalModalBadge.textContent = '同图公平挑战';
    dom.chalModalTitle.textContent = '邀请好友同图对弈';
    dom.chalModalDesc.textContent = '好友打开链接后将面对完全一致的星位与点数池，纯粹比拼策略。';
    dom.shareBox.classList.remove('hidden');
    dom.acceptBox.classList.add('hidden');
    dom.txtSharePreview.textContent = buildChallengePayload().shareText;
    dom.challengeOverlay.classList.remove('hidden');
  }

  function openAcceptModal() {
    dom.chalModalBadge.textContent = '接受挑战';
    dom.chalModalTitle.textContent = '输入好友挑战口令';
    dom.chalModalDesc.textContent = '粘贴好友发来的挑战消息、链接或 STAR- 开头的口令：';
    dom.shareBox.classList.add('hidden');
    dom.acceptBox.classList.remove('hidden');
    dom.inpChallengeCode.value = '';
    dom.challengeOverlay.classList.remove('hidden');
  }

  function exportChallengePoster() {
    const info = buildChallengePayload();
    const isNight = savedProgress.theme === 'night';
    const pw = 720, ph = 1020;
    const off = document.createElement('canvas');
    off.width = pw; off.height = ph;
    const c = off.getContext('2d');

    c.fillStyle = isNight ? '#151b28' : '#f6f3ee';
    c.fillRect(0, 0, pw, ph);

    c.strokeStyle = isNight ? 'rgba(255,255,255,0.12)' : 'rgba(42,39,35,0.14)';
    c.lineWidth = 1.2;
    c.strokeRect(36, 36, pw - 72, ph - 72);

    c.fillStyle = isNight ? '#9aa0ae' : '#8c8880';
    c.font = '500 12px "Avenir Next", sans-serif';
    c.textAlign = 'center';
    c.fillText('T H E   T H I R D   S T A R   ·   同 图 挑 战', pw / 2, 90);

    c.fillStyle = isNight ? '#edeae4' : '#242830';
    c.font = '400 28px "Songti SC", "Noto Serif SC", serif';
    c.fillText(`「${info.name}」在此图取得 ${info.score} 分`, pw / 2, 138);

    const areaW = pw - 152, areaH = 580;
    const sc = Math.min(areaW / state.w, areaH / state.h);
    const ox = 76 + (areaW - state.w * sc) / 2;
    const oy = 176 + (areaH - state.h * sc) / 2;

    c.fillStyle = isNight ? '#192030' : '#fcfbf8';
    c.fillRect(ox - 14, oy - 14, state.w * sc + 28, state.h * sc + 28);
    c.strokeStyle = isNight ? 'rgba(255,255,255,0.08)' : 'rgba(42,39,35,0.08)';
    c.strokeRect(ox - 14, oy - 14, state.w * sc + 28, state.h * sc + 28);

    c.save();
    c.translate(ox, oy);
    c.scale(sc, sc);
    c.drawImage(gameCanvas, 0, 0, state.w, state.h);
    c.restore();

    c.fillStyle = isNight ? '#9aa0ae' : '#6e6c66';
    c.font = '15px "PingFang SC", sans-serif';
    c.fillText(`星图编号 #${(state.seed % 10000).toString().padStart(4, '0')}   ·   比分 ${state.scores[1]} : ${state.scores[2]}`, pw / 2, 835);

    c.fillStyle = isNight ? '#e08b67' : '#d46f4d';
    c.font = '12.5px monospace';
    c.fillText(`挑战口令：STAR-${info.code.slice(0, 40)}${info.code.length > 40 ? '...' : ''}`, pw / 2, 882);

    if ((state.playerCount || 2) > 2 || state.mode === 'room') {
      const standings = Engine ? Engine.computeStandings(state) : [];
      c.font = '600 18px "Avenir Next", sans-serif';
      c.textAlign = 'center';
      standings.slice(0, 4).forEach((st, idx) => {
        const pal = Engine && Engine.PLAYER_PALETTE && Engine.PLAYER_PALETTE[st.seat];
        c.fillStyle = pal ? (isNight ? pal.night : pal.dawn) : (isNight ? '#edeae4' : '#242830');
        c.fillText(`#${idx + 1} P${st.seat} · ${st.score} 分`, pw / 2, 760 + idx * 28);
      });
    }

    c.fillStyle = isNight ? '#687082' : '#9c9890';
    c.font = '12px "Avenir Next", sans-serif';
    c.fillText('star.qingningji.cn', pw / 2, 944);

    const a = document.createElement('a');
    a.download = `第三颗星-挑战-${(state.seed % 10000).toString().padStart(4, '0')}.png`;
    a.href = off.toDataURL('image/png');
    a.click();
  }

  // --- Pointer / Touch Handling ---
  function starHit(x, y) {
    const r = Math.max(25, Math.min(state.w, state.h) * 0.068);
    let best = null, bd = r;
    for (const s of state.stars) {
      const d = Math.hypot(s.x - x, s.y - y);
      if (d < bd) { bd = d; best = s.id; }
    }
    return best;
  }

  function coords(e) {
    const rect = gameCanvas.getBoundingClientRect();
    const pt = e.touches ? e.touches[0] : (e.changedTouches ? e.changedTouches[0] : e);
    return { x: pt.clientX - rect.left, y: pt.clientY - rect.top };
  }

  function canAct() {
    return state.screen === 'game' && state.phase === 'draw' && (state.mode === 'pvp' || state.turn === 1);
  }

  function onDown(e) {
    if (!canAct()) return;
    e.preventDefault();
    const p = coords(e);
    const hit = starHit(p.x, p.y);
    state.pointer.x = p.x; state.pointer.y = p.y;

    if (cancelBubbleHit(p.x, p.y)) {
      state.selectedStar = null;
      state.pointer.dragging = false;
      refreshHUD();
      return;
    }

    if (hit !== null) {
      if (state.selectedStar === hit) {
        state.selectedStar = null;
        state.pointer.dragging = false;
        refreshHUD();
        return;
      }
      if (state.selectedStar !== null) {
        if (isValidEdge(state.selectedStar, hit)) {
          commitEdge(state.selectedStar, hit);
          state.pointer.dragging = false;
          return;
        }
        showToast(getInvalidEdgeReason(state.selectedStar, hit) + '，已改选这颗星');
        state.selectedStar = hit;
        state.pointer.dragging = true;
        refreshHUD();
        return;
      }
      state.selectedStar = hit;
      state.pointer.dragging = true;
      sfx.select();
      refreshHUD();
    } else {
      state.selectedStar = null;
      state.pointer.dragging = false;
      refreshHUD();
    }
  }

  function onMove(e) {
    if (state.screen !== 'game') return;
    const p = coords(e);
    state.pointer.x = p.x; state.pointer.y = p.y;
    state.pointer.hoverStar = starHit(p.x, p.y);
    if (state.pointer.dragging) e.preventDefault();
  }

  function onUp(e) {
    if (!state.pointer.dragging) return;
    const p = coords(e);
    const hit = starHit(p.x, p.y);
    state.pointer.dragging = false;
    if (state.selectedStar !== null && hit !== null && hit !== state.selectedStar && isValidEdge(state.selectedStar, hit)) {
      commitEdge(state.selectedStar, hit);
    }
  }

  gameCanvas.addEventListener('mousedown', onDown);
  window.addEventListener('mousemove', onMove);
  window.addEventListener('mouseup', onUp);
  gameCanvas.addEventListener('touchstart', onDown, { passive: false });
  gameCanvas.addEventListener('touchmove', onMove, { passive: false });
  window.addEventListener('touchend', onUp);

  // Cozy "chubby star" character: plump curved 5-petal star with radial wash & face.
  function drawChubbyStar(c, x, y, r, awake, isNight, t) {
    c.save();
    c.translate(x, y);
    const pts = [];
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 === 0 ? r * 1.16 : r * 0.58;
      pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr });
    }
    c.beginPath();
    c.moveTo((pts[9].x + pts[0].x) * 0.5, (pts[9].y + pts[0].y) * 0.5);
    for (let k = 0; k < 10; k++) {
      const p = pts[k];
      const next = pts[(k + 1) % 10];
      c.quadraticCurveTo(p.x, p.y, (p.x + next.x) * 0.5, (p.y + next.y) * 0.5);
    }
    c.closePath();

    const grad = c.createRadialGradient(-r * 0.18, -r * 0.25, r * 0.1, 0, 0, r * 1.05);
    if (awake) {
      grad.addColorStop(0, '#fff6cc');
      grad.addColorStop(1, '#ffd96e');
    } else if (isNight) {
      grad.addColorStop(0, '#f4df9e');
      grad.addColorStop(1, '#dfbe64');
    } else {
      grad.addColorStop(0, '#fff2bf');
      grad.addColorStop(1, '#f6d77d');
    }

    c.save();
    c.shadowColor = isNight ? 'rgba(0, 0, 0, 0.35)' : 'rgba(135, 92, 42, 0.18)';
    c.shadowBlur = 4;
    c.shadowOffsetY = 1.5;
    c.fillStyle = grad;
    c.fill();
    c.restore();

    c.lineWidth = Math.max(1.1, r * 0.11);
    c.lineJoin = 'round';
    c.strokeStyle = isNight ? 'rgba(92, 66, 30, 0.72)' : 'rgba(118, 80, 38, 0.62)';
    c.stroke();

    // Rosy cheeks
    c.fillStyle = 'rgba(242, 140, 130, 0.55)';
    c.beginPath(); c.ellipse(-r * 0.38, r * 0.13, r * 0.16, r * 0.095, 0, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.ellipse(r * 0.38, r * 0.13, r * 0.16, r * 0.095, 0, 0, Math.PI * 2); c.fill();

    // Eyes & smile
    c.strokeStyle = c.fillStyle = '#5a3b20';
    c.lineWidth = Math.max(1.0, r * 0.095);
    c.lineCap = 'round';
    const blink = awake && (t % 3200) < 140;
    if (awake && !blink) {
      c.beginPath(); c.arc(-r * 0.22, -r * 0.06, r * 0.09, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(r * 0.22, -r * 0.06, r * 0.09, 0, Math.PI * 2); c.fill();
      c.fillStyle = '#fff';
      c.beginPath(); c.arc(-r * 0.24, -r * 0.09, r * 0.032, 0, Math.PI * 2); c.fill();
      c.beginPath(); c.arc(r * 0.20, -r * 0.09, r * 0.032, 0, Math.PI * 2); c.fill();
    } else {
      c.beginPath(); c.arc(-r * 0.22, -r * 0.1, r * 0.11, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
      c.beginPath(); c.arc(r * 0.22, -r * 0.1, r * 0.11, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    }
    c.beginPath(); c.arc(0, r * 0.09, r * 0.13, 0.15 * Math.PI, 0.85 * Math.PI); c.stroke();
    c.restore();
  }

  // --- Refined Mineral Watercolor Canvas Loop ---
  function loop(now) {
    requestAnimationFrame(loop);
    try {
      drawFrame(now);
    } catch (err) {
      if (!loop._warned) { console.error('[render] frame failed', err); loop._warned = true; }
    }
  }

  function drawFrame(now) {
    const isNight = savedProgress.theme === 'night';
    // Harmonized mineral RGBs: Terracotta vs Celadon Sage
    const cP1 = isNight ? '224, 139, 103' : '212, 111, 77';
    const getSeatRgb = (seat) => {
      const pal = Engine && Engine.PLAYER_PALETTE && Engine.PLAYER_PALETTE[seat];
      if (pal) return isNight ? pal.nightRgb : pal.dawnRgb;
      return seat === 1 ? cP1 : cP2;
    };
    const cP2 = isNight ? '99, 168, 168' : '70, 133, 133';

    bgCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    for (let i = 0; i < bgMotes.length; i++) {
      const b = bgMotes[i];
      const tw = 0.6 + 0.4 * Math.sin(now * 0.0012 * b.s + b.p);
      bgCtx.fillStyle = isNight
        ? `rgba(220, 228, 242, ${b.a * tw})`
        : `rgba(165, 154, 138, ${b.a * 0.65 * tw})`;
      bgCtx.beginPath();
      bgCtx.arc(b.x * window.innerWidth, b.y * window.innerHeight, b.r, 0, Math.PI * 2);
      bgCtx.fill();
    }

    if (state.screen === 'game') {
      ctx.clearRect(0, 0, state.w, state.h);

      // Subtle drafting paper grid dots for editorial refinement
      ctx.fillStyle = isNight ? 'rgba(255,255,255,0.03)' : 'rgba(42,39,35,0.045)';
      const step = 28;
      for (let gx = step; gx < state.w; gx += step) {
        for (let gy = step; gy < state.h; gy += step) {
          ctx.fillRect(gx, gy, 1.2, 1.2);
        }
      }

      // 1. Mist Zone Obstacles
      for (const d of state.darkStars) {
        const g = ctx.createRadialGradient(d.x, d.y, 2, d.x, d.y, d.r);
        if (isNight) {
          g.addColorStop(0, 'rgba(130, 138, 168, 0.22)');
          g.addColorStop(1, 'rgba(130, 138, 168, 0)');
        } else {
          g.addColorStop(0, 'rgba(156, 148, 138, 0.18)');
          g.addColorStop(1, 'rgba(156, 148, 138, 0)');
        }
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
        ctx.fill();

        ctx.save();
        ctx.setLineDash([3, 4]);
        ctx.strokeStyle = isNight ? 'rgba(154, 160, 174, 0.38)' : 'rgba(120, 114, 106, 0.4)';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(d.x, d.y, d.r * 0.86, now * 0.00035, now * 0.00035 + Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 2. Claimed Triangles (Mineral Wash)
      for (const t of state.triangles) {
        const A = state.stars[t.a], B = state.stars[t.b], C = state.stars[t.c];
        const age = Math.min(1, (now - t.createdAt) / 420);
        const ease = 1 - Math.pow(1 - age, 3);
        const col = getSeatRgb(t.owner);

        const grad = ctx.createRadialGradient(t.cx, t.cy, 2, t.cx, t.cy, 95);
        grad.addColorStop(0, `rgba(${col}, ${(isNight ? 0.30 : 0.24) * ease})`);
        grad.addColorStop(1, `rgba(${col}, ${(isNight ? 0.11 : 0.09) * ease})`);

        ctx.beginPath();
        ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y); ctx.lineTo(C.x, C.y);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        if (t.points === 2) {
          ctx.fillStyle = `rgba(${col}, ${0.82 * ease})`;
          ctx.font = '500 10.5px "Avenir Next", sans-serif';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText('II', t.cx, t.cy);
        }
      }

      // 3. Stage 1 Hands-on Breathing Guide Line
      if (canAct() && state.guidePair && state.selectedStar === null) {
        const [ga, gb] = state.guidePair;
        const A = state.stars[ga], B = state.stars[gb];
        const alpha = 0.32 + 0.26 * Math.sin(now * 0.0045);
        ctx.save();
        ctx.setLineDash([5, 5]);
        ctx.strokeStyle = `rgba(${cP1}, ${alpha})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
        ctx.stroke();
        ctx.beginPath();
        ctx.arc(A.x, A.y, 12 + 1.5 * Math.sin(now * 0.005), 0, Math.PI * 2);
        ctx.arc(B.x, B.y, 12 + 1.5 * Math.sin(now * 0.005), 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }

      // 4. Ripples
      state.ripples = state.ripples.filter(r => now - r.born < 850);
      for (const r of state.ripples) {
        const p = (now - r.born) / 850;
        ctx.strokeStyle = `rgba(${r.color}, ${(1 - p) * 0.45})`;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(r.x, r.y, 7 + p * 40, 0, Math.PI * 2);
        ctx.stroke();
      }

      // 5. Drawn Edges (Crisp Drafting Lines)
      for (const e of state.edges) {
        const A = state.stars[e.a], B = state.stars[e.b];
        const col = getSeatRgb(e.owner);
        ctx.save();
        ctx.strokeStyle = `rgba(${col}, 0.88)`;
        ctx.lineWidth = 1.9;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(A.x, A.y); ctx.lineTo(B.x, B.y);
        ctx.stroke();
        ctx.restore();
      }

      // 6. Active Drag / Selection Preview
      if (canAct() && state.selectedStar !== null) {
        const src = state.stars[state.selectedStar];
        const col = getSeatRgb(state.turn);

        for (let j = 0; j < state.stars.length; j++) {
          if (j !== state.selectedStar && isValidEdge(state.selectedStar, j)) {
            const st = state.stars[j];
            ctx.strokeStyle = `rgba(${col}, 0.45)`;
            ctx.lineWidth = 1.25;
            ctx.beginPath();
            ctx.arc(st.x, st.y, 14.5 + 1.4 * Math.sin(now * 0.005), 0, Math.PI * 2);
            ctx.stroke();
          }
        }

        if (state.pointer.dragging || state.pointer.hoverStar !== null) {
          const hv = state.pointer.hoverStar;
          let tx = state.pointer.x, ty = state.pointer.y, ok = false;
          if (hv !== null && hv !== state.selectedStar) {
            tx = state.stars[hv].x; ty = state.stars[hv].y;
            ok = isValidEdge(state.selectedStar, hv);
          }
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(src.x, src.y); ctx.lineTo(tx, ty);
          if (ok) {
            ctx.strokeStyle = `rgba(${col}, 0.92)`;
            ctx.lineWidth = 2.1;
          } else {
            ctx.setLineDash([4, 4]);
            ctx.strokeStyle = hv !== null && hv !== state.selectedStar
              ? 'rgba(195, 78, 68, 0.55)'
              : `rgba(${col}, 0.38)`;
            ctx.lineWidth = 1.3;
          }
          ctx.stroke();
          ctx.restore();
        }
      }

      // 6.9 Cancel bubble next to the selected star
      if (canAct() && state.selectedStar !== null) {
        const b = cancelBubblePos();
        if (b) {
          ctx.save();
          ctx.fillStyle = isNight ? 'rgba(40,48,66,0.92)' : 'rgba(255,253,248,0.95)';
          ctx.strokeStyle = isNight ? '#9aa6bd' : '#8a7f70';
          ctx.lineWidth = 1.2;
          ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
          ctx.beginPath();
          ctx.moveTo(b.x - 4, b.y - 4); ctx.lineTo(b.x + 4, b.y + 4);
          ctx.moveTo(b.x + 4, b.y - 4); ctx.lineTo(b.x - 4, b.y + 4);
          ctx.stroke();
          ctx.restore();
        }
      }

      // 7. Stars (Cozy Chubby Stars & Special Nodes)
      const paperBg = isNight ? '#192030' : '#fffaf0';
      const starScale = state.stars.length >= 18 ? 0.88 : 1.0;
      for (const s of state.stars) {
        const sel = state.selectedStar === s.id;
        const br = 0.9 + 0.1 * Math.sin(now * 0.0028 + s.phase);
        const isSpecial = s.golden || s.pulsar || s.void || s.twin || s.burst;
        ctx.save();

        // Clean paper knockout collar so edges never muddily collide into star centers
        ctx.fillStyle = paperBg;
        ctx.beginPath();
        ctx.arc(s.x, s.y, (isSpecial ? 8.5 : 8.0) * starScale, 0, Math.PI * 2);
        ctx.fill();

        if (s.golden) {
          const goldHex = isNight ? '#dfb060' : '#c5913a';
          const arm = (sel ? 12.0 : 10.0) * starScale * br;
          ctx.strokeStyle = goldHex;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.moveTo(s.x - arm, s.y); ctx.lineTo(s.x + arm, s.y);
          ctx.moveTo(s.x, s.y - arm); ctx.lineTo(s.x, s.y + arm);
          ctx.stroke();

          ctx.fillStyle = goldHex;
          ctx.beginPath();
          ctx.arc(s.x, s.y, (sel ? 5.0 : 4.2) * starScale, 0, Math.PI * 2);
          ctx.fill();
        } else if (s.pulsar) {
          const pColor = s.pulsarUsed
            ? (isNight ? 'rgba(154,160,174,0.55)' : 'rgba(140,136,128,0.55)')
            : (isNight ? '#7da6d8' : '#52759c');
          ctx.fillStyle = pColor;
          ctx.beginPath();
          ctx.arc(s.x, s.y, (sel ? 4.8 : 4.0) * starScale, 0, Math.PI * 2);
          ctx.fill();
          if (!s.pulsarUsed) {
            ctx.strokeStyle = pColor;
            ctx.lineWidth = 1.2;
            ctx.beginPath();
            ctx.arc(s.x, s.y, 8.4 * starScale * br, 0, Math.PI * 2);
            ctx.stroke();
          }
        } else if (s.void) {
          const vCol = isNight ? '#b388eb' : '#5b3a82';
          ctx.fillStyle = isNight ? '#1b1128' : '#2a183b';
          ctx.beginPath();
          ctx.arc(s.x, s.y, (sel ? 5.5 : 4.6) * starScale, 0, Math.PI * 2);
          ctx.fill();
          ctx.save();
          ctx.setLineDash([2.5, 3]);
          ctx.strokeStyle = vCol;
          ctx.lineWidth = 1.3;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 9.2 * starScale * br, now * 0.0022, now * 0.0022 + Math.PI * 2);
          ctx.stroke();
          ctx.restore();
        } else if (s.twin) {
          const tCol = s.twinUsed
            ? (isNight ? 'rgba(154,160,174,0.55)' : 'rgba(140,136,128,0.55)')
            : (isNight ? '#f0a6ca' : '#b85d8e');
          const r = (sel ? 6.2 : 5.2) * starScale;
          ctx.fillStyle = tCol;
          ctx.beginPath();
          ctx.moveTo(s.x, s.y - r);
          ctx.lineTo(s.x + r, s.y);
          ctx.lineTo(s.x, s.y + r);
          ctx.lineTo(s.x - r, s.y);
          ctx.closePath();
          ctx.fill();
          if (!s.twinUsed) {
            const ro = r + 3.4 * starScale * br;
            ctx.strokeStyle = tCol;
            ctx.lineWidth = 1.15;
            ctx.beginPath();
            ctx.moveTo(s.x, s.y - ro);
            ctx.lineTo(s.x + ro, s.y);
            ctx.lineTo(s.x, s.y + ro);
            ctx.lineTo(s.x - ro, s.y);
            ctx.closePath();
            ctx.stroke();
          }
        } else if (s.burst) {
          const bCol = s.burstUsed
            ? (isNight ? 'rgba(154,160,174,0.55)' : 'rgba(140,136,128,0.55)')
            : (isNight ? '#f29e6d' : '#c95f2b');
          ctx.strokeStyle = bCol;
          ctx.lineWidth = 1.3;
          const arm = (sel ? 11.2 : 9.4) * starScale * br;
          const dArm = arm * 0.68;
          ctx.beginPath();
          ctx.moveTo(s.x - arm, s.y); ctx.lineTo(s.x + arm, s.y);
          ctx.moveTo(s.x, s.y - arm); ctx.lineTo(s.x, s.y + arm);
          ctx.moveTo(s.x - dArm, s.y - dArm); ctx.lineTo(s.x + dArm, s.y + dArm);
          ctx.moveTo(s.x - dArm, s.y + dArm); ctx.lineTo(s.x + dArm, s.y - dArm);
          ctx.stroke();
          ctx.fillStyle = bCol;
          ctx.beginPath();
          ctx.arc(s.x, s.y, (sel ? 4.6 : 3.8) * starScale, 0, Math.PI * 2);
          ctx.fill();
        } else {
          drawChubbyStar(ctx, s.x, s.y, (sel ? 12.2 : 10.2) * starScale * (0.97 + 0.03 * br), sel, isNight, now + s.phase * 1000);
        }

        if (sel) {
          const col = getSeatRgb(state.turn);
          ctx.strokeStyle = `rgba(${col}, 0.9)`;
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.arc(s.x, s.y, 16.5 * starScale, 0, Math.PI * 2);
          ctx.stroke();
        }
        ctx.restore();
      }

      // 8. Floating Score Popups
      state.popups = state.popups.filter(p => now - p.born < 900);
      for (const p of state.popups) {
        const t = (now - p.born) / 900;
        ctx.save();
        ctx.globalAlpha = 1 - t;
        ctx.fillStyle = p.color;
        ctx.font = '500 15px "Avenir Next", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(p.text, p.x, p.y - 10 - t * 24);
        ctx.restore();
      }
    }
  }

  // --- Wire UI Events ---
  dom.btnStartJourney.addEventListener('click', () => {
    sfx.select();
    state.challengeInfo = null;
    startMatch('stage');
  });

  dom.btnDaily.addEventListener('click', () => {
    sfx.select();
    state.challengeInfo = null;
    startMatch('daily');
  });

  dom.btnPvP.addEventListener('click', () => {
    sfx.select();
    state.challengeInfo = null;
    openLobby();
  });

  dom.btnEnterCode.addEventListener('click', () => {
    sfx.select();
    openAcceptModal();
  });

  dom.btnBackHome.addEventListener('click', () => {
    sfx.select();
    state.screen = 'home';
    dom.gameScreen.classList.add('hidden');
    dom.homeScreen.classList.remove('hidden');
    renderHomePicker();
    updateHomeCTA();
  });

  dom.btnRestart.addEventListener('click', () => {
    sfx.select();
    if (state.mode === 'challenge' && state.challengeInfo) {
      startMatch('challenge', state.challengeInfo.seed);
    } else {
      startMatch(state.mode);
    }
  });

  const toggleTheme = () => {
    savedProgress.theme = savedProgress.theme === 'night' ? 'dawn' : 'night';
    applyBodyTheme();
    saveProgress();
    sfx.select();
    refreshHUD();
  };
  dom.btnTheme.addEventListener('click', toggleTheme);
  dom.btnGameTheme.addEventListener('click', toggleTheme);

  const toggleSound = () => {
    sfx.enabled = !sfx.enabled;
    refreshHUD();
  };
  dom.btnHomeSound.addEventListener('click', toggleSound);
  dom.btnGameSound.addEventListener('click', toggleSound);

  dom.btnOrb.addEventListener('click', () => rollDice(false));
  dom.btnReroll.addEventListener('click', () => rollDice(true));
  dom.btnBank.addEventListener('click', () => bankStep());

  dom.btnAckIntro.addEventListener('click', () => {
    sfx.select();
    dom.introOverlay.classList.add('hidden');
  });

  dom.btnNextAction.addEventListener('click', () => {
    sfx.select();
    dom.resultOverlay.classList.add('hidden');
    if (state.mode === 'challenge' && state.challengeInfo) {
      startMatch('challenge', state.challengeInfo.seed);
    } else if (state.mode === 'daily') {
      state.screen = 'home';
      dom.gameScreen.classList.add('hidden');
      dom.homeScreen.classList.remove('hidden');
      renderHomePicker();
    } else if (state.mode === 'pvp') {
      startMatch('pvp');
    } else {
      const won = state.scores[1] > state.scores[2];
      if (won && state.selectedStageIdx + 1 < STAGES.length) {
        state.selectedStageIdx++;
      }
      startMatch('stage');
    }
  });

  dom.btnReplaySame.addEventListener('click', () => {
    sfx.select();
    dom.resultOverlay.classList.add('hidden');
    startMatch(state.mode, state.seed);
  });

  dom.btnShareChallenge.addEventListener('click', () => {
    sfx.select();
    openShareModal();
  });

  dom.inpChallengerName.addEventListener('input', () => {
    dom.txtSharePreview.textContent = buildChallengePayload().shareText;
  });

  dom.btnCopyChallenge.addEventListener('click', async () => {
    const info = buildChallengePayload();
    try {
      await navigator.clipboard.writeText(info.shareText);
      dom.btnCopyChallenge.textContent = '已复制挑战链接';
      setTimeout(() => { dom.btnCopyChallenge.textContent = '复制挑战链接'; }, 2200);
    } catch (_) {
      dom.btnCopyChallenge.textContent = '请长按上方文字复制';
    }
  });

  dom.btnSavePoster.addEventListener('click', () => exportChallengePoster());

  if (dom.btnSubmitDaily) {
    dom.btnSubmitDaily.addEventListener('click', async () => {
      if (!Transport) return;
      const dateKey = new Date().toISOString().slice(0, 10);
      const name = (dom.inpDailyNick && dom.inpDailyNick.value.trim()) || '星旅人';
      const score = (state.scores && state.scores[1]) || 0;
      const res = await Transport.submitDailyScore({ dateKey, name, score, seed: state.seed });
      const list = Array.isArray(res) ? res : (res && res.entries) || [];
      renderDailyLeaderboard(list);
    });
  }

  dom.btnStartCodeChallenge.addEventListener('click', () => {
    const parsed = parseChallengeInput(dom.inpChallengeCode.value);
    if (!parsed) {
      dom.inpChallengeCode.placeholder = '未识别到有效口令，请粘贴完整的挑战链接或 STAR- 口令';
      dom.inpChallengeCode.value = '';
      return;
    }
    sfx.select();
    dom.challengeOverlay.classList.add('hidden');
    state.challengeInfo = parsed;
    state.selectedStageIdx = parsed.stageIdx;
    startMatch('challenge', parsed.seed);
  });

  dom.btnCloseChallenge.addEventListener('click', () => {
    dom.challengeOverlay.classList.add('hidden');
  });

  // ==========================================================================
  // MULTIPLAYER LOBBY, ROOM SYNC, 4-COLOR HUD & DAILY TOP 10
  // ==========================================================================
  const lobbyState = {
    tab: 'create',
    playerCount: 2,
    presetIdx: 0,
    room: null,
    mySeat: 0,
    lastEdgeCount: 0,
    lastTriCount: 0,
    deadlineTimer: null
  };

  const roomClient = Transport ? Transport.createRoomClient({
    onRoomState: (snap) => syncRoomSnapshot(snap),
    onError: (msg) => {
      if (dom.coachBar) dom.coachBar.textContent = msg || '房间连接异常';
    },
    onModeChange: (m) => {
      if (dom.lobbyModeTag) dom.lobbyModeTag.textContent = m === 'ws' ? '联机' : '轮询';
    }
  }) : null;
  const connectPromise = roomClient ? roomClient.connect() : Promise.resolve();

  function renderLobbyPresets() {
    if (!dom.lobbyPresetList || !Engine) return;
    const presets = Object.entries(Engine.MULTI_PRESETS || {});
    dom.lobbyPresetList.innerHTML = presets.map(([key, p], idx) => `
      <button class="preset-btn ${idx === lobbyState.presetIdx ? 'active' : ''}" data-preset-idx="${idx}">
        <span>${p.name}</span>
        <span class="preset-meta">${p.starCount}星</span>
      </button>
    `).join('');
    dom.lobbyPresetList.querySelectorAll('.preset-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        lobbyState.presetIdx = Number(btn.dataset.presetIdx);
        renderLobbyPresets();
      });
    });
  }

  function openLobby(initialTab = 'create') {
    lobbyState.tab = initialTab;
    dom.lobbyOverlay.classList.remove('hidden');
    dom.lobbyTabs.querySelectorAll('.lobby-tab').forEach((t) => {
      t.classList.toggle('active', t.dataset.lobbyTab === initialTab);
    });
    dom.lobbyConfigPane.classList.toggle('hidden', initialTab === 'join' || !!lobbyState.room);
    dom.lobbyJoinPane.classList.toggle('hidden', initialTab !== 'join' || !!lobbyState.room);
    dom.lobbyWaitPane.classList.toggle('hidden', !lobbyState.room);
    dom.btnLobbyCreate.classList.toggle('hidden', initialTab !== 'create');
    dom.btnLobbyLocalStart.classList.toggle('hidden', initialTab !== 'local');
    renderLobbyPresets();
  }

  function renderLobbySeats(room) {
    if (!dom.lobbySeats || !room) return;
    const isHost = lobbyState.isCreator || (room.hostClientId ? room.hostClientId === Transport.getClientId() : lobbyState.mySeat === (room.hostSeat || 1));
    dom.lobbySeats.innerHTML = room.seats.map((s) => {
      const occupied = !!(s.clientId || s.isAi || s.occupied || s.connected || (s.kind && s.kind !== 'open') || (s.name && s.name !== '空位'));
      const label = s.isAi ? `${s.name} (AI)` : (occupied ? s.name : '空位等待加入');
      const canToggleAi = isHost && s.seat > 1 && !s.clientId;
      return `
        <div class="seat-pill p${s.seat} ${occupied ? 'occupied' : ''}" data-seat="${s.seat}">
          <div class="seat-left">
            <span class="seat-dot"></span>
            <span>${label}</span>
          </div>
          ${canToggleAi ? `<button class="seat-ai-btn" data-toggle-ai="${s.seat}">${s.isAi ? '取消 AI' : '+ AI 陪练'}</button>` : ''}
        </div>
      `;
    }).join('');
    dom.lobbySeats.querySelectorAll('[data-toggle-ai]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const seat = Number(btn.dataset.toggleAi);
        const target = room.seats.find((x) => x.seat === seat);
        if (target && roomClient) {
          roomClient.send({ type: 'set_seat_ai', code: room.code, seat, enabled: !target.isAi });
        }
      });
    });
  }

  function renderMultiScoreStrip() {
    if (!dom.scoreStrip || !Engine) return;
    const count = state.playerCount || 2;
    if (count < 3) {
      dom.scoreStrip.classList.remove('multi');
      dom.scoreStrip.style.removeProperty('--cols');
      dom.lblSubStatus.classList.add('hidden');
      return;
    }
    dom.scoreStrip.classList.add('multi');
    dom.scoreStrip.style.setProperty('--cols', String(count));
    const seats = (lobbyState.room && lobbyState.room.seats) || [];
    dom.scoreStrip.innerHTML = Array.from({ length: count }, (_, idx) => {
      const seat = idx + 1;
      const seatInfo = seats.find((s) => s.seat === seat);
      const name = seat === state.mySeat ? '你' : (seatInfo ? seatInfo.name : `P${seat}`);
      const pts = (state.scores && state.scores[seat]) || 0;
      return `
        <div class="score-card p${seat} ${state.turn === seat ? 'active' : ''}">
          <span class="sc-left">
            <span class="sc-dot"></span>
            <span class="sc-name">${name}</span>
          </span>
          <span class="sc-pts">${pts}</span>
        </div>
      `;
    }).join('');
    dom.lblSubStatus.classList.remove('hidden');
  }

  function updateRoomCountdown() {
    if (state.mode !== 'room' || !state.turnDeadline) return;
    const sec = Math.max(0, Math.ceil((state.turnDeadline - Date.now()) / 1000));
    const remain = Math.max(0, (state.totalPossibleTris || 0) - (state.triangles ? state.triangles.length : 0));
    if (dom.lblSubStatus) {
      dom.lblSubStatus.textContent = `剩余 ${remain} 格 · ${sec}s`;
    }
  }

  function syncRoomSnapshot(payload) {
    try {
      syncRoomSnapshotUnsafe(payload);
    } catch (err) {
      console.error('[room] sync failed', err);
      showToast('房间同步异常，正在重新连接…');
      ensureVisibleScreen();
    }
  }

  // Guarantee that at least the home or game screen is visible (never a blank page).
  function ensureVisibleScreen() {
    const gameOk = !dom.gameScreen.classList.contains('hidden') && state.stars && state.stars.length > 0;
    if (gameOk) return;
    const homeHidden = dom.homeScreen.classList.contains('hidden');
    const lobbyHidden = !dom.lobbyOverlay || dom.lobbyOverlay.classList.contains('hidden');
    if (homeHidden && lobbyHidden) {
      dom.gameScreen.classList.add('hidden');
      dom.homeScreen.classList.remove('hidden');
      state.screen = 'home';
    }
  }

  function syncRoomSnapshotUnsafe(payload) {
    const snap = payload && payload.room ? payload.room : payload;
    if (!snap || !snap.seats) return;
    if ((snap.status === 'playing' || snap.status === 'ended') && !(snap.match && Array.isArray(snap.match.stars) && snap.match.stars.length)) {
      // Partial snapshot (e.g. during reconnect): keep current screen, wait for the full one.
      return;
    }
    lobbyState.room = snap;
    const myId = Transport.getClientId();
    const mySeatObj = snap.seats.find((s) => s.clientId === myId || s.isMe);
    lobbyState.mySeat = snap.mySeat || (mySeatObj ? mySeatObj.seat : (lobbyState.isCreator ? 1 : 2));

    if (snap.status === 'waiting' || snap.status === 'lobby') {
      dom.lobbyConfigPane.classList.add('hidden');
      dom.lobbyJoinPane.classList.add('hidden');
      dom.lobbyWaitPane.classList.remove('hidden');
      dom.lobbyCodeText.textContent = snap.code;
      renderLobbySeats(snap);
      const isHost = lobbyState.isCreator || (snap.hostClientId ? snap.hostClientId === myId : lobbyState.mySeat === (snap.hostSeat || 1));
      dom.btnLobbyStart.disabled = !isHost;
      return;
    }

    if (snap.status === 'playing' || snap.status === 'ended') {
      dom.lobbyOverlay.classList.add('hidden');
      dom.homeScreen.classList.add('hidden');
      dom.gameScreen.classList.remove('hidden');
      resizeAll();
      state.screen = 'game';
      state.mode = 'room';
      state.mySeat = lobbyState.mySeat;

      const m = snap.match;
      if (m) {
        const prevEdges = lobbyState.lastEdgeCount;
        const prevTris = lobbyState.lastTriCount;
        Object.assign(state, {
          playerCount: m.playerCount,
          stars: m.stars,
          edges: (m.edges || []).map((e) => (e && e.born != null ? e : Object.assign({ born: 0 }, e))),
          triangles: (m.triangles || []).map((t) => (t && t.born != null ? t : Object.assign({ born: 0 }, t))),
          scores: m.scores,
          turn: m.turn,
          phase: m.phase,
          movesLeft: m.stepsLeft != null ? m.stepsLeft : m.movesLeft,
          rollVal: m.dice != null ? m.dice : m.rollVal,
          turnDeadline: m.turnDeadline,
          rerollsLeft: m.rerollsLeft,
          bankedSteps: m.bankedSteps,
          mist: m.mist,
          totalPossibleTris: m.totalPossibleTris,
          hitRadius: m.hitRadius,
          gameOver: m.gameOver
        });
        if (state.edges.length > prevEdges) sfx.select();
        if (state.triangles.length > prevTris) sfx.tone(587.33, 0.35, 'triangle', 0.08);
        lobbyState.lastEdgeCount = state.edges.length;
        lobbyState.lastTriCount = state.triangles.length;
      }

      renderMultiScoreStrip();
      updateRoomCountdown();
      if (!lobbyState.deadlineTimer) {
        lobbyState.deadlineTimer = setInterval(updateRoomCountdown, 1000);
      }

      const isMyTurn = state.turn === state.mySeat && !state.gameOver;
      dom.btnOrb.disabled = !(isMyTurn && state.phase === 'roll');
      dom.btnOrb.classList.toggle('waiting', !isMyTurn || state.phase !== 'roll');
      dom.orbDieBox.innerHTML = renderDieSVG(state.phase === 'draw' ? state.rollVal : null);
      dom.orbLabel.textContent = isMyTurn
        ? (state.phase === 'roll' ? '摇出步数' : `还剩 ${state.movesLeft} 步`)
        : `等待 P${state.turn}`;
      dom.coachBar.textContent = isMyTurn
        ? (state.phase === 'roll' ? '轮到你了，轻触下方骰子' : `拖拽连接两颗星（剩 ${state.movesLeft} 步）`)
        : `等待 P${state.turn} 行动中…`;

      if (snap.status === 'ended' && m && m.standings) {
        dom.resultOverlay.classList.remove('hidden');
        dom.resScoreRow.classList.add('hidden');
        dom.resRankList.classList.remove('hidden');
        dom.dailyLbBox.classList.add('hidden');
        const winner = m.standings[0];
        dom.resBadge.textContent = `房间 ${snap.code} · 终局战报`;
        dom.resHeadline.textContent = winner && winner.seat === state.mySeat ? '你赢下了这片星图' : `P${winner ? winner.seat : 1} 领衔星图`;
        dom.resRankList.innerHTML = m.standings.map((st, idx) => {
          const wins = (snap.wins && snap.wins[st.seat]) || 0;
          return `
            <div class="rank-row p${st.seat}">
              <div class="rank-left">
                <span class="rank-badge">#${idx + 1}</span>
                <span>${st.seat === state.mySeat ? '你' : `P${st.seat}`}</span>
              </div>
              <div class="rank-right">
                ${wins > 0 ? `<span class="rank-wins">×${wins} 胜</span>` : ''}
                <span>${st.score} 分</span>
              </div>
            </div>
          `;
        }).join('');
      }
    }
  }

  // Lobby UI bindings
  if (dom.lobbyTabs) {
    dom.lobbyTabs.querySelectorAll('.lobby-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        openLobby(tab.dataset.lobbyTab);
      });
    });
  }
  if (dom.lobbyCountSeg) {
    dom.lobbyCountSeg.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        lobbyState.playerCount = Number(btn.dataset.lobbyCount);
        dom.lobbyCountSeg.querySelectorAll('.seg-btn').forEach((b) => b.classList.toggle('active', b === btn));
      });
    });
  }
  if (dom.btnLobbyCreate) {
    dom.btnLobbyCreate.addEventListener('click', () => {
      if (!roomClient) return;
      const entries = Object.entries(Engine.MULTI_PRESETS || {});
      const entry = entries[lobbyState.presetIdx] || entries[0];
      lobbyState.isCreator = true;
      connectPromise.then(() => {
        roomClient.send({
          type: 'create_room',
          name: '房主',
          maxPlayers: lobbyState.playerCount,
          presetKey: entry ? entry[0] : 'intro'
        });
      });
    });
  }
  if (dom.btnLobbyLocalStart) {
    dom.btnLobbyLocalStart.addEventListener('click', () => {
      dom.lobbyOverlay.classList.add('hidden');
      state.playerCount = lobbyState.playerCount;
      startMatch('pvp');
      renderMultiScoreStrip();
    });
  }
  if (dom.btnLobbyJoin) {
    dom.btnLobbyJoin.addEventListener('click', () => {
      const code = (dom.inpJoinCode.value || '').trim().toUpperCase();
      if (code.length === 4 && roomClient) {
        roomClient.send({ type: 'join_room', code, name: '旅人' });
      }
    });
  }
  if (dom.btnLobbyStart) {
    dom.btnLobbyStart.addEventListener('click', () => {
      if (roomClient && lobbyState.room) {
        roomClient.send({ type: 'start_match', code: lobbyState.room.code });
      }
    });
  }
  if (dom.btnCopyRoomInvite) {
    dom.btnCopyRoomInvite.addEventListener('click', async () => {
      if (!lobbyState.room) return;
      const url = `${window.location.origin}${window.location.pathname}?room=${lobbyState.room.code}`;
      try {
        await navigator.clipboard.writeText(url);
        dom.btnCopyRoomInvite.textContent = '已复制邀请链接';
      } catch (_) {}
    });
  }
  if (dom.btnOpenTestWin) {
    dom.btnOpenTestWin.addEventListener('click', () => {
      if (!lobbyState.room) return;
      window.open(`${window.location.origin}${window.location.pathname}?room=${lobbyState.room.code}`, '_blank');
    });
  }
  if (dom.btnCloseLobby) {
    dom.btnCloseLobby.addEventListener('click', () => {
      dom.lobbyOverlay.classList.add('hidden');
    });
  }

  // Intercept orb & canvas actions in room mode (capture phase so we don't mutate local state)
  dom.btnOrb.addEventListener('click', (e) => {
    if (state.mode !== 'room') return;
    e.stopImmediatePropagation();
    if (state.turn === state.mySeat && state.phase === 'roll' && roomClient && lobbyState.room) {
      roomClient.send({ type: 'match_action', code: lobbyState.room.code, action: { type: 'roll' } });
    }
  }, true);

  let roomDragStartIdx = -1;
  gameCanvas.addEventListener('pointerdown', (e) => {
    if (state.mode !== 'room') return;
    e.stopImmediatePropagation();
    if (state.turn !== state.mySeat || state.phase !== 'draw') return;
    const rect = gameCanvas.getBoundingClientRect();
    const tf = Engine.computeViewportTransform(state.w, state.h);
    const pt = Engine.screenToLogical(e.clientX - rect.left, e.clientY - rect.top, tf);
    let best = -1, bestD = state.hitRadius || 24;
    state.stars.forEach((s, i) => {
      const d = Math.hypot(s.x - pt.x, s.y - pt.y);
      if (d <= bestD) { bestD = d; best = i; }
    });
    roomDragStartIdx = best;
  }, true);

  gameCanvas.addEventListener('pointerup', (e) => {
    if (state.mode !== 'room') return;
    e.stopImmediatePropagation();
    if (roomDragStartIdx < 0 || state.turn !== state.mySeat || state.phase !== 'draw') {
      roomDragStartIdx = -1;
      return;
    }
    const rect = gameCanvas.getBoundingClientRect();
    const tf = Engine.computeViewportTransform(state.w, state.h);
    const pt = Engine.screenToLogical(e.clientX - rect.left, e.clientY - rect.top, tf);
    let best = -1, bestD = state.hitRadius || 24;
    state.stars.forEach((s, i) => {
      const d = Math.hypot(s.x - pt.x, s.y - pt.y);
      if (d <= bestD) { bestD = d; best = i; }
    });
    if (best >= 0 && best !== roomDragStartIdx && roomClient && lobbyState.room) {
      roomClient.send({ type: 'match_action', code: lobbyState.room.code, action: { type: 'edge', a: roomDragStartIdx, b: best } });
    }
    roomDragStartIdx = -1;
  }, true);

  window.__tsDebug = { getState: () => state };

  window.addEventListener('resize', resizeAll);

  // --- Boot ---
  state.selectedStageIdx = Math.min(savedProgress.unlockedStage, STAGES.length - 1);
  resizeAll();
  syncTopIcons();
  renderHomePicker();
  updateHomeCTA();
  requestAnimationFrame(loop);

  const urlParams = new URLSearchParams(window.location.search);
  const urlRoom = (urlParams.get('room') || '').trim().toUpperCase();
  if (/^[A-Z0-9]{4}$/.test(urlRoom) && roomClient) {
    openLobby('join');
    connectPromise.then(() => {
      roomClient.send({ type: 'join_room', code: urlRoom, name: '旅人' });
    });
  } else {
    const urlChallenge = parseChallengeInput(window.location.search);
    if (urlChallenge) {
      state.challengeInfo = urlChallenge;
      state.selectedStageIdx = urlChallenge.stageIdx;
      startMatch('challenge', urlChallenge.seed);
    }
  }
})();
