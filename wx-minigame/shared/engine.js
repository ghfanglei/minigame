/**
 * 第三颗星 · The Third Star — Canonical 360x480 Geometry & 2–4 Player Deterministic Rules Engine
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarEngine` in browsers.
 */
(function (root, factory) {
  let streakDep = null;
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    try {
      streakDep = require('./src/core/streak-config.js');
    } catch (_) {
      try {
        streakDep = require('./streak-config.js');
      } catch (__) {}
    }
  }
  if (!streakDep && root && root.ThirdStarStreakConfig) streakDep = root.ThirdStarStreakConfig;
  if (!streakDep && typeof globalThis !== 'undefined' && globalThis.ThirdStarStreakConfig) {
    streakDep = globalThis.ThirdStarStreakConfig;
  }

  const api = factory(streakDep);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarEngine = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarEngine = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (StreakConfig) {
  'use strict';

  const FALLBACK_SCORE_RULES = {
    BASE_TRIANGLE_SCORE: 100,
    ASSIMILATION_SCORE: 50,
    WIN_BASE_BONUS: 500,
    getStageMultiplier: function (stageNum) {
      const s = Math.max(1, Math.floor(Number(stageNum) || 1));
      return 1 + 0.25 * (s - 1);
    },
    calcComboScore: function (comboIndex) {
      const c = Math.max(1, Math.floor(Number(comboIndex) || 1));
      return 100 * c;
    },
    calcWinBonus: function (stageNum) {
      return Math.round(500 * this.getStageMultiplier(stageNum));
    }
  };

  function getScoreRules() {
    if (StreakConfig && StreakConfig.SCORE_RULES) return StreakConfig.SCORE_RULES;
    if (typeof globalThis !== 'undefined' && globalThis.ThirdStarStreakConfig && globalThis.ThirdStarStreakConfig.SCORE_RULES) {
      return globalThis.ThirdStarStreakConfig.SCORE_RULES;
    }
    return FALLBACK_SCORE_RULES;
  }

  function getStreakStageProfile(stageNum, seed) {
    if (StreakConfig && typeof StreakConfig.getStageProfile === 'function') {
      return StreakConfig.getStageProfile(stageNum, seed);
    }
    if (typeof globalThis !== 'undefined' && globalThis.ThirdStarStreakConfig && typeof globalThis.ThirdStarStreakConfig.getStageProfile === 'function') {
      return globalThis.ThirdStarStreakConfig.getStageProfile(stageNum, seed);
    }
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    return {
      stage,
      key: stage <= 2 ? 'glimmer' : stage <= 4 ? 'starlight' : stage <= 7 ? 'star' : 'nebula',
      name: stage <= 2 ? '微光' : stage <= 4 ? '星芒' : stage <= 7 ? '恒星' : '星云',
      aiLevel: stage <= 2 ? 0.08 : stage <= 4 ? 0.68 : stage <= 7 ? 0.92 : 1.0,
      randomFlawRate: stage <= 2 ? 0.88 : stage <= 4 ? 0.16 : stage <= 7 ? 0.02 : 0.0,
      searchDepth: stage <= 4 ? 1 : stage <= 7 ? 2 : 3,
      starCount: stage === 1 ? 8 : stage === 2 ? 9 : stage === 3 ? 10 : stage === 4 ? 11 : stage <= 7 ? 13 : 15,
      mechanisms: [],
      mechanismLabels: [],
      goldenCount: stage >= 3 ? 1 : 0,
      pulsarCount: stage >= 4 ? 1 : 0,
      voidCount: stage >= 6 ? 1 : 0,
      twinCount: 0,
      burstCount: 0,
      darkCount: stage >= 5 ? 1 : 0,
      nebulaBonus: stage >= 6 ? 3 : 0,
      allowReroll: stage >= 2,
      allowBank: stage >= 3
    };
  }

  function clonePlainData(val) {
    if (val === null || typeof val !== 'object') return val;
    if (Array.isArray(val)) {
      const arr = new Array(val.length);
      for (let i = 0; i < val.length; i++) arr[i] = clonePlainData(val[i]);
      return arr;
    }
    const out = {};
    const keys = Object.keys(val);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      out[k] = clonePlainData(val[k]);
    }
    return out;
  }

  const CANONICAL_W = 360;
  const CANONICAL_H = 480;

  const PLAYER_PALETTE = {
    1: {
      seat: 1,
      name: '赤陶',
      fullLabel: '赤陶 P1',
      dawnHex: '#d46f4d',
      dawnRgb: '212, 111, 77',
      nightHex: '#e08b67',
      nightRgb: '224, 139, 103'
    },
    2: {
      seat: 2,
      name: '松石',
      fullLabel: '松石 P2',
      dawnHex: '#468585',
      dawnRgb: '70, 133, 133',
      nightHex: '#63a8a8',
      nightRgb: '99, 168, 168'
    },
    3: {
      seat: 3,
      name: '藤紫',
      fullLabel: '藤紫 P3',
      dawnHex: '#87629a',
      dawnRgb: '135, 98, 154',
      nightHex: '#b18cc4',
      nightRgb: '177, 140, 196'
    },
    4: {
      seat: 4,
      name: '苍苔',
      fullLabel: '苍苔 P4',
      dawnHex: '#6d8a4e',
      dawnRgb: '109, 138, 78',
      nightHex: '#95b572',
      nightRgb: '149, 181, 114'
    }
  };

  const STAGES = [
    {
      id: 0,
      stepLabel: '第一章',
      name: '初识',
      subtitle: '8 颗星 · 10 秒上手基础连线',
      starCount: 8,
      goldenCount: 0,
      pulsarCount: 0,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
      nebulaBonus: 0,
      aiLevel: 0.35,
      preset: null,
      intro: null
    },
    {
      id: 1,
      stepLabel: '第二章',
      name: '曜金',
      subtitle: '12 颗星 · 解锁金色双倍星与重摇',
      starCount: 12,
      goldenCount: 2,
      pulsarCount: 0,
      darkCount: 0,
      allowReroll: true,
      allowBank: false,
      nebulaBonus: 0,
      aiLevel: 0.65,
      preset: null,
      intro: {
        badge: '第二章 · 新机制',
        title: '曜金双倍星与重摇',
        desc: '连着「十字金星」围出的三角形计 2 分（普通计 1 分）。此外，每局拥有 1 次重摇点数的机会。'
      }
    },
    {
      id: 2,
      stepLabel: '第三章',
      name: '回响',
      subtitle: '14 颗星 · 解锁双环脉冲星与留步',
      starCount: 14,
      goldenCount: 2,
      pulsarCount: 2,
      darkCount: 0,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0,
      aiLevel: 0.85,
      preset: null,
      intro: {
        badge: '第三章 · 进阶博弈',
        title: '双环脉冲星与留步',
        desc: '首次借「双环蓝星」围出三角形，立即奖励额外 +1 步。若回合仅剩最后 1 步不想替对手搭桥，可留到下轮使用。'
      }
    },
    {
      id: 3,
      stepLabel: '第四章',
      name: '云屿',
      subtitle: '鲸鱼星图 · 绕开不可穿过的云雾区',
      starCount: 15,
      goldenCount: 2,
      pulsarCount: 1,
      darkCount: 1,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0,
      aiLevel: 1.0,
      preset: 'whale',
      intro: {
        badge: '第四章 · 地形变化',
        title: '云雾禁区',
        desc: '画布中央有一圈虚线环绕的云雾区，连线不可直接穿过它，善用边缘死角布局围地。'
      }
    },
    {
      id: 4,
      stepLabel: '第五章',
      name: '连城',
      subtitle: '天鹅星图 · 最大连片区域额外 +3 分',
      starCount: 16,
      goldenCount: 2,
      pulsarCount: 2,
      darkCount: 1,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 3,
      aiLevel: 1.0,
      preset: 'swan',
      intro: {
        badge: '第五章 · 终局大局观',
        title: '最大连片奖励 +3 分',
        desc: '终局结算时，全场「边与边相连成最大一片」的同色三角形版图，将额外获得 +3 分。记得截断对手的连片。'
      }
    },
    {
      id: 5,
      stepLabel: '第六章',
      name: '噬星',
      subtitle: '15 颗星 · 紫黑漩涡吸取领先者分数',
      starCount: 15,
      goldenCount: 1,
      pulsarCount: 1,
      voidCount: 2,
      twinCount: 0,
      burstCount: 0,
      darkCount: 0,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0,
      aiLevel: 0.9,
      preset: null,
      intro: {
        badge: '第六章 · 奇星觉醒',
        title: '噬星 · 紫黑漩涡',
        desc: '围出包含「紫黑漩涡星」的三角形，可吸走领先对手 1 分化为己用（对手为 0 分时改为额外 +1 分），逆风翻盘利器。'
      }
    },
    {
      id: 6,
      stepLabel: '第七章',
      name: '双子',
      subtitle: '16 颗星 · 共鸣双菱形隔空白送连线',
      starCount: 16,
      goldenCount: 1,
      pulsarCount: 1,
      voidCount: 0,
      twinCount: 2,
      burstCount: 0,
      darkCount: 0,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0,
      aiLevel: 0.95,
      preset: null,
      intro: {
        badge: '第七章 · 隔空共鸣',
        title: '双子星 · 联动成线',
        desc: '首次借任意一颗「双菱形双子星」围出三角形，另一颗双子星会自动免费连出一条最短合法邻边，一回合双线开花。'
      }
    },
    {
      id: 7,
      stepLabel: '第八章',
      name: '破局',
      subtitle: '16 颗星 · 八芒星爆震断孤立边 + 全机制',
      starCount: 16,
      goldenCount: 1,
      pulsarCount: 1,
      voidCount: 1,
      twinCount: 0,
      burstCount: 2,
      darkCount: 1,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 3,
      aiLevel: 1.0,
      preset: null,
      intro: {
        badge: '第八章 · 终极博弈',
        title: '破局星 · 星爆拆桥',
        desc: '回合最后 1 步连到「八芒星」且未成三角时，触发星爆随机震断场上 1 条未闭合的孤立边，专治被迫替对手搭桥。'
      }
    }
  ];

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

  const MULTI_SCALE_BY_PLAYERS = {
    2: { starCount: 14, minD: 62, goldenCount: 2, pulsarCount: 2 },
    3: { starCount: 18, minD: 52, goldenCount: 3, pulsarCount: 2 },
    4: { starCount: 20, minD: 47, goldenCount: 3, pulsarCount: 3 }
  };

  const MULTI_PRESETS = {
    intro: {
      key: 'intro',
      name: '初识',
      label: '经典初识',
      subtitle: '纯基础星点 · 无道具快速博弈',
      useGolden: false,
      usePulsar: false,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
      nebulaBonus: 0
    },
    gold: {
      key: 'gold',
      name: '曜金',
      label: '曜金双倍',
      subtitle: '十字金星 2x · 每人 1 次重摇',
      useGolden: true,
      usePulsar: false,
      darkCount: 0,
      allowReroll: true,
      allowBank: false,
      nebulaBonus: 0
    },
    pulsar: {
      key: 'pulsar',
      name: '回响',
      label: '回响脉冲',
      subtitle: '金星 + 双环脉冲星 + 重摇 + 留步',
      useGolden: true,
      usePulsar: true,
      darkCount: 0,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0
    },
    mist: {
      key: 'mist',
      name: '云屿',
      label: '云屿禁区',
      subtitle: '中央云雾障碍区 + 金星脉冲全道具',
      useGolden: true,
      usePulsar: true,
      darkCount: 1,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0
    },
    nebula: {
      key: 'nebula',
      name: '连城',
      label: '连城争霸',
      subtitle: '最大连片额外 +3 分 + 全道具',
      useGolden: true,
      usePulsar: true,
      darkCount: 1,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 3
    },
    miracle: {
      key: 'miracle',
      name: '奇星',
      label: '万象奇星',
      subtitle: '金星 + 脉冲 + 噬星 + 双子 + 破局全奇星混战',
      useGolden: true,
      usePulsar: true,
      voidCount: 1,
      twinCount: 2,
      burstCount: 1,
      darkCount: 0,
      allowReroll: true,
      allowBank: true,
      nebulaBonus: 0
    }
  };

  // --- Deterministic PRNG & Hash ---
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
    const s = String(str || '');
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  // --- Canonical Viewport Mapping ---
  function computeViewportTransform(canvasW, canvasH) {
    if (!(canvasW > 0) || !(canvasH > 0)) {
      return { scale: 1, offsetX: 0, offsetY: 0 };
    }
    const scale = Math.min(canvasW / CANONICAL_W, canvasH / CANONICAL_H);
    const offsetX = (canvasW - CANONICAL_W * scale) / 2;
    const offsetY = (canvasH - CANONICAL_H * scale) / 2;
    return { scale, offsetX, offsetY };
  }

  function screenToLogical(x, y, vp) {
    const scale = vp && vp.scale > 0 ? vp.scale : 1;
    const offsetX = vp && typeof vp.offsetX === 'number' ? vp.offsetX : 0;
    const offsetY = vp && typeof vp.offsetY === 'number' ? vp.offsetY : 0;
    return {
      x: (x - offsetX) / scale,
      y: (y - offsetY) / scale
    };
  }

  function logicalToScreen(x, y, vp) {
    const scale = vp && vp.scale > 0 ? vp.scale : 1;
    const offsetX = vp && typeof vp.offsetX === 'number' ? vp.offsetX : 0;
    const offsetY = vp && typeof vp.offsetY === 'number' ? vp.offsetY : 0;
    return {
      x: x * scale + offsetX,
      y: y * scale + offsetY
    };
  }

  // --- Geometry Helpers (360 x 480 Canonical Space) ---
  function dist(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }

  function cross(o, a, b) {
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  }

  function pointToSegDist(p, a, b, clampEnds = true) {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    if (len2 < 1e-6) return dist(p, a);
    const t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2;
    if (clampEnds && (t <= 0.03 || t >= 0.97)) return Infinity;
    const cl = Math.max(0, Math.min(1, t));
    return Math.hypot(p.x - (a.x + cl * vx), p.y - (a.y + cl * vy));
  }

  function segIntersect(p1, p2, p3, p4) {
    const d1 = cross(p3, p4, p1);
    const d2 = cross(p3, p4, p2);
    const d3 = cross(p1, p2, p3);
    const d4 = cross(p1, p2, p4);
    return (
      ((d1 > 1e-5 && d2 < -1e-5) || (d1 < -1e-5 && d2 > 1e-5)) &&
      ((d3 > 1e-5 && d4 < -1e-5) || (d3 < -1e-5 && d4 > 1e-5))
    );
  }

  function pointInTri(p, a, b, c) {
    const c1 = cross(a, b, p);
    const c2 = cross(b, c, p);
    const c3 = cross(c, a, p);
    const neg = c1 < -1e-4 || c2 < -1e-4 || c3 < -1e-4;
    const pos = c1 > 1e-4 || c2 > 1e-4 || c3 > 1e-4;
    return !(neg && pos);
  }

  function hasEdge(edges, i, j) {
    const u = Math.min(i, j);
    const v = Math.max(i, j);
    return edges.some(e => e.a === u && e.b === v);
  }

  function isValidEdge(state, i, j, edgesOverride) {
    if (!state || !Array.isArray(state.stars)) return false;
    const stars = state.stars;
    const edges = edgesOverride || state.edges || [];
    if (i === j || i == null || j == null) return false;
    if (i < 0 || j < 0 || i >= stars.length || j >= stars.length) return false;
    if (hasEdge(edges, i, j)) return false;

    const A = stars[i];
    const B = stars[j];
    const clearR = Math.max(15, Math.min(CANONICAL_W, CANONICAL_H) * 0.038);

    for (let k = 0; k < stars.length; k++) {
      if (k === i || k === j) continue;
      if (pointToSegDist(stars[k], A, B, true) < clearR) return false;
    }

    const darkStars = state.darkStars || [];
    for (let dIdx = 0; dIdx < darkStars.length; dIdx++) {
      const d = darkStars[dIdx];
      if (pointToSegDist(d, A, B, false) < d.r) return false;
    }

    for (let eIdx = 0; eIdx < edges.length; eIdx++) {
      const e = edges[eIdx];
      if (e.a === i || e.a === j || e.b === i || e.b === j) continue;
      if (segIntersect(A, B, stars[e.a], stars[e.b])) return false;
    }

    return true;
  }

  function getAllValidMoves(state, edgesOverride) {
    if (!state || !Array.isArray(state.stars)) return [];
    const edges = edgesOverride || state.edges || [];
    const res = [];
    for (let i = 0; i < state.stars.length; i++) {
      for (let j = i + 1; j < state.stars.length; j++) {
        if (isValidEdge(state, i, j, edges)) res.push([i, j]);
      }
    }
    return res;
  }

  function findNewTriangles(state, i, j, edgesOverride) {
    if (!state || !Array.isArray(state.stars)) return [];
    const stars = state.stars;
    const edges = edgesOverride || state.edges || [];
    const darkStars = state.darkStars || [];
    const found = [];
    if (i === j || i == null || j == null || i < 0 || j < 0 || i >= stars.length || j >= stars.length) {
      return found;
    }

    for (let k = 0; k < stars.length; k++) {
      if (k === i || k === j) continue;
      if (hasEdge(edges, i, k) && hasEdge(edges, j, k)) {
        const A = stars[i];
        const B = stars[j];
        const C = stars[k];
        if (Math.abs(cross(A, B, C)) < 1e-2) continue;

        let empty = true;
        for (let m = 0; m < stars.length; m++) {
          if (m === i || m === j || m === k) continue;
          if (pointInTri(stars[m], A, B, C)) {
            empty = false;
            break;
          }
        }
        if (empty) {
          for (let dIdx = 0; dIdx < darkStars.length; dIdx++) {
            if (pointInTri(darkStars[dIdx], A, B, C)) {
              empty = false;
              break;
            }
          }
        }
        if (empty) {
          const ids = [i, j, k].sort((x, y) => x - y);
          const hasGold = Boolean(stars[i].golden || stars[j].golden || stars[k].golden);
          const pulsarIds = [i, j, k].filter(idx => stars[idx].pulsar && !stars[idx].pulsarUsed);
          found.push({
            a: ids[0],
            b: ids[1],
            c: ids[2],
            points: hasGold ? 2 : 1,
            hasGold,
            pulsarIds,
            cx: (A.x + B.x + C.x) / 3,
            cy: (A.y + B.y + C.y) / 3
          });
        }
      }
    }
    return found;
  }

  function estimateTotalTriangles(state) {
    const simEdges = [];
    let simTris = 0;
    let guard = 0;
    while (guard++ < 260) {
      const moves = getAllValidMoves(state, simEdges);
      if (moves.length === 0) break;
      const [u, v] = moves[0];
      simTris += findNewTriangles(state, u, v, simEdges).length;
      simEdges.push({ a: u, b: v });
    }
    return Math.max(1, simTris);
  }

  // --- Match Creation ---
  function resolveConfig(mode, playerCount, stageIdx, presetKey, opts = {}) {
    const isMulti = mode === 'pass' || mode === 'room' || mode === 'pvp';
    if (isMulti) {
      const scale = MULTI_SCALE_BY_PLAYERS[playerCount] || MULTI_SCALE_BY_PLAYERS[2];
      const preset = MULTI_PRESETS[presetKey] || MULTI_PRESETS.pulsar;
      return {
        isMulti: true,
        presetKey: preset.key,
        name: preset.name,
        label: preset.label,
        subtitle: preset.subtitle,
        starCount: scale.starCount,
        minD: scale.minD,
        goldenCount: preset.useGolden ? scale.goldenCount : 0,
        pulsarCount: preset.usePulsar ? scale.pulsarCount : 0,
        voidCount: preset.voidCount || 0,
        twinCount: preset.twinCount || 0,
        burstCount: preset.burstCount || 0,
        darkCount: preset.darkCount,
        allowReroll: preset.allowReroll,
        allowBank: preset.allowBank,
        nebulaBonus: preset.nebulaBonus,
        aiLevel: 0.8,
        preset: null
      };
    }

    if (mode === 'streak') {
      const stageNum = Math.max(1, Math.floor(Number(opts.stageNum) || 1));
      const profile = getStreakStageProfile(stageNum, opts.seed);
      return {
        isMulti: false,
        id: stageNum - 1,
        stageNum,
        tierKey: profile.key,
        stepLabel: `第 ${stageNum} 局`,
        name: profile.name,
        subtitle: profile.mechanismLabels.length ? profile.mechanismLabels.join(' · ') : '标准经典星图',
        starCount: profile.starCount,
        minD: null,
        goldenCount: profile.goldenCount,
        pulsarCount: profile.pulsarCount,
        voidCount: profile.voidCount || 0,
        twinCount: profile.twinCount || 0,
        burstCount: profile.burstCount || 0,
        darkCount: profile.darkCount || 0,
        allowReroll: profile.allowReroll,
        allowBank: profile.allowBank,
        nebulaBonus: profile.nebulaBonus || 0,
        aiLevel: profile.aiLevel,
        randomFlawRate: profile.randomFlawRate,
        searchDepth: profile.searchDepth,
        thinkDelayMs: profile.thinkDelayMs || 500,
        mechanisms: profile.mechanisms || [],
        mechanismLabels: profile.mechanismLabels || [],
        preset: null,
        intro: null
      };
    }

    if (mode === 'tutorial') {
      const step = Math.max(1, Math.min(3, Math.floor(Number(opts.tutorialStep) || 1)));
      const titles = {
        1: { name: '点线成面', subtitle: '把三颗星连起来试试～' },
        2: { name: '同化机制', subtitle: '借用它的边，把邻居变成自己人！' },
        3: { name: '双连击', subtitle: '找找哪条线，能一次点亮两个？' }
      };
      return {
        isMulti: false,
        id: step - 1,
        tutorialStep: step,
        stepLabel: `引导 ${step}/3`,
        name: titles[step].name,
        subtitle: titles[step].subtitle,
        starCount: step === 1 ? 3 : step === 2 ? 4 : 5,
        minD: null,
        goldenCount: 0,
        pulsarCount: 0,
        voidCount: 0,
        twinCount: 0,
        burstCount: 0,
        darkCount: 0,
        allowReroll: false,
        allowBank: false,
        nebulaBonus: 0,
        assimilateThreshold: step === 2 ? 1 : 2,
        aiLevel: 0.1,
        preset: null,
        intro: null
      };
    }

    let stg = STAGES[0];
    if (mode === 'daily') {
      stg = STAGES[3];
    } else if (mode === 'challenge') {
      stg = STAGES[stageIdx != null ? stageIdx : 2] || STAGES[2];
    } else {
      stg = STAGES[stageIdx != null ? stageIdx : 0] || STAGES[0];
    }

    return {
      isMulti: false,
      id: stg.id,
      stepLabel: stg.stepLabel,
      name: stg.name,
      subtitle: stg.subtitle,
      starCount: stg.starCount,
      minD: null,
      goldenCount: stg.goldenCount,
      pulsarCount: stg.pulsarCount,
      voidCount: stg.voidCount || 0,
      twinCount: stg.twinCount || 0,
      burstCount: stg.burstCount || 0,
      darkCount: stg.darkCount,
      allowReroll: stg.allowReroll,
      allowBank: stg.allowBank,
      nebulaBonus: stg.nebulaBonus,
      aiLevel: stg.aiLevel,
      preset: stg.preset,
      intro: stg.intro || null
    };
  }

  function createMatchState(opts = {}) {
    const seed = (opts.seed !== undefined && opts.seed !== null ? opts.seed : 12345) >>> 0;
    const mode = opts.mode || 'stage';
    const isMulti = mode === 'pass' || mode === 'room' || mode === 'pvp';
    const rawPlayers = opts.playerCount || (Array.isArray(opts.seats) ? opts.seats.length : 2);
    const playerCount = isMulti ? Math.max(2, Math.min(4, Number(rawPlayers) || 2)) : 2;
    const stageIdx = mode === 'daily'
      ? 3
      : Math.max(0, Math.min(STAGES.length - 1, Number(opts.stageIdx ?? (mode === 'challenge' ? 2 : 0)) || 0));
    const stageNum = mode === 'streak' ? Math.max(1, Math.floor(Number(opts.stageNum) || 1)) : 1;

    const config = resolveConfig(mode, playerCount, stageIdx, opts.presetKey, { seed, stageNum, tutorialStep: opts.tutorialStep });
    const presetKey = isMulti ? config.presetKey : null;

    if (mode === 'tutorial') {
      const step = config.tutorialStep || 1;
      const makeStar = (id, x, y, phase = 0) => ({ id, x, y, golden: false, pulsar: false, pulsarUsed: false, phase });
      let stars = [];
      let edges = [];
      let triangles = [];
      const scores = { 1: 0, 2: 0 };

      if (step === 1) {
        stars = [makeStar(0, 180, 135, 0.2), makeStar(1, 95, 295, 1.4), makeStar(2, 265, 295, 2.6)];
        edges = [{ a: 0, b: 1, owner: 1 }, { a: 1, b: 2, owner: 1 }];
      } else if (step === 2) {
        stars = [
          makeStar(0, 180, 130, 0.1),
          makeStar(1, 180, 330, 1.2),
          makeStar(2, 80, 230, 2.3),
          makeStar(3, 280, 230, 3.4)
        ];
        edges = [
          { a: 0, b: 1, owner: 2 },
          { a: 0, b: 2, owner: 2 },
          { a: 1, b: 2, owner: 2 },
          { a: 0, b: 3, owner: 1 }
        ];
        triangles = [{
          a: 0, b: 1, c: 2, owner: 2, points: 1, hasGold: false, pulsarIds: [],
          cx: (180 + 180 + 80) / 3, cy: (130 + 330 + 230) / 3
        }];
        scores[2] = 1;
      } else {
        stars = [
          makeStar(0, 180, 145, 0.2),
          makeStar(1, 180, 325, 1.3),
          makeStar(2, 80, 235, 2.4),
          makeStar(3, 280, 235, 3.5),
          makeStar(4, 180, 75, 4.1)
        ];
        edges = [
          { a: 0, b: 2, owner: 1 },
          { a: 1, b: 2, owner: 1 },
          { a: 0, b: 3, owner: 1 },
          { a: 1, b: 3, owner: 1 }
        ];
      }

      const tState = {
        seed,
        mode: 'tutorial',
        tutorialStep: step,
        playerCount: 2,
        stageIdx: 0,
        stageNum: 1,
        presetKey: null,
        config,
        width: CANONICAL_W,
        height: CANONICAL_H,
        seats: [
          { seat: 1, name: '你', type: 'human', aiLevel: 0 },
          { seat: 2, name: '对手', type: 'ai', aiLevel: 0.1 }
        ],
        stars,
        darkStars: [],
        minPairDist: 100,
        hitRadius: 24,
        totalTargetTris: step === 1 ? 1 : 2,
        edges,
        triangles,
        turn: 1,
        phase: 'roll',
        rolledValue: 0,
        turnBanked: 0,
        stepsLeft: 0,
        drewThisTurn: false,
        scores,
        rerolls: { 1: 0, 2: 0 },
        banked: { 1: 0, 2: 0 },
        diceBags: { 1: [], 2: [] },
        diceStateBySeat: { 1: seed, 2: seed ^ 1 },
        turnCombo: 0,
        turnTriCount: 0,
        commercialScore: 0,
        winBonusAwarded: 0,
        playerTrisCount: 0,
        assimilatedCount: 0,
        rewindsUsed: 0,
        winner: 0,
        nebulaSizes: {},
        nebulaWinner: null,
        finalized: false
      };
      return tState;
    }

    const rng = mulberry32(seed);
    const w = CANONICAL_W;
    const h = CANONICAL_H;
    const padX = w * 0.11;
    const padTop = h * 0.09;
    const padBot = h * 0.12;
    const uw = w - padX * 2;
    const uh = h - padTop - padBot;

    const darkStars = [];
    if (config.darkCount > 0) {
      darkStars.push({
        x: w * (0.48 + (rng() - 0.5) * 0.06),
        y: h * (0.47 + (rng() - 0.5) * 0.06),
        r: Math.min(uw, uh) * 0.085
      });
    }

    const stars = [];
    if (!isMulti && config.preset && PRESET_COORDS[config.preset]) {
      PRESET_COORDS[config.preset].forEach(pt => {
        const jx = (rng() - 0.5) * 0.016;
        const jy = (rng() - 0.5) * 0.016;
        const x = padX + ((pt[0] + jx - 0.12) / 0.76) * uw;
        const y = padTop + ((pt[1] + jy - 0.12) / 0.76) * uh;
        if (darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 18)) return;
        stars.push({
          id: stars.length,
          x,
          y,
          golden: false,
          pulsar: false,
          pulsarUsed: false,
          phase: rng() * 6.28
        });
      });
    } else {
      const target = config.starCount;
      const minD = isMulti
        ? config.minD
        : Math.min(uw, uh) * (target <= 9 ? 0.27 : target <= 12 ? 0.22 : 0.185);
      const maxTries = isMulti ? 6000 : 2500;
      const maxPasses = isMulti ? 8 : 1;

      for (let pass = 0; pass < maxPasses && stars.length < target; pass++) {
        if (pass > 0) stars.length = 0;
        let tries = 0;
        while (stars.length < target && tries < maxTries) {
          tries++;
          const x = padX + rng() * uw;
          const y = padTop + rng() * uh;
          if (darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) continue;
          if (stars.some(s => Math.hypot(s.x - x, s.y - y) < minD)) continue;

          let col = false;
          if (tries < 1800) {
            for (let a = 0; a < stars.length && !col; a++) {
              for (let b = a + 1; b < stars.length; b++) {
                const area2 = Math.abs(cross(stars[a], stars[b], { x, y }));
                if (area2 / dist(stars[a], stars[b]) < 16) {
                  col = true;
                  break;
                }
              }
            }
          }
          if (col) continue;
          stars.push({
            id: stars.length,
            x,
            y,
            golden: false,
            pulsar: false,
            pulsarUsed: false,
            phase: rng() * 6.28
          });
        }
      }
    }

    const center = { x: w / 2, y: h / 2 };
    const byCenter = [...stars].sort((a, b) => dist(a, center) - dist(b, center));
    let assigned = 0;
    for (const s of byCenter) {
      if (assigned >= config.goldenCount) break;
      if (assigned === 0 || byCenter.filter(g => g.golden).every(g => dist(g, s) > Math.min(uw, uh) * 0.24)) {
        s.golden = true;
        assigned++;
      }
    }
    if (assigned < config.goldenCount) {
      for (const s of byCenter) {
        if (assigned >= config.goldenCount) break;
        if (!s.golden) {
          s.golden = true;
          assigned++;
        }
      }
    }

    let pAssigned = 0;
    for (const s of byCenter.slice().reverse()) {
      if (pAssigned >= config.pulsarCount) break;
      if (!s.golden) {
        s.pulsar = true;
        pAssigned++;
      }
    }

    const isFree = s => !s.golden && !s.pulsar && !s.void && !s.twin && !s.burst;
    let vAssigned = 0;
    for (const s of byCenter) {
      if (vAssigned >= (config.voidCount || 0)) break;
      if (isFree(s)) {
        s.void = true;
        vAssigned++;
      }
    }
    let tAssigned = 0;
    for (const s of byCenter.slice().reverse()) {
      if (tAssigned >= (config.twinCount || 0)) break;
      if (isFree(s)) {
        s.twin = true;
        tAssigned++;
      }
    }
    let bAssigned = 0;
    for (const s of byCenter) {
      if (bAssigned >= (config.burstCount || 0)) break;
      if (isFree(s)) {
        s.burst = true;
        bAssigned++;
      }
    }

    let minPairDist = Infinity;
    for (let i = 0; i < stars.length; i++) {
      for (let j = i + 1; j < stars.length; j++) {
        const d = dist(stars[i], stars[j]);
        if (d < minPairDist) minPairDist = d;
      }
    }
    const hitRadius = Number.isFinite(minPairDist) ? Math.min(24, minPairDist * 0.45) : 24;

    const seats = [];
    for (let s = 1; s <= playerCount; s++) {
      const provided = Array.isArray(opts.seats) ? opts.seats.find(item => item && item.seat === s) : null;
      const defaultType = !isMulti && s === 2 ? 'ai' : 'human';
      const type = provided && (provided.type === 'ai' || provided.type === 'human') ? provided.type : defaultType;
      const defaultName = isMulti
        ? PLAYER_PALETTE[s].fullLabel
        : (s === 1 ? '你' : '对手');
      seats.push({
        seat: s,
        name: provided && provided.name ? String(provided.name) : defaultName,
        type,
        aiLevel: typeof (provided && provided.aiLevel) === 'number'
          ? provided.aiLevel
          : (type === 'ai' ? config.aiLevel : 0)
      });
    }

    const scores = {};
    const rerolls = {};
    const banked = {};
    const diceBags = {};
    const diceStateBySeat = {};
    for (let s = 1; s <= playerCount; s++) {
      scores[s] = 0;
      rerolls[s] = config.allowReroll ? 1 : 0;
      banked[s] = 0;
      diceBags[s] = [];
      diceStateBySeat[s] = (seed ^ Math.imul(s, 0x9e3779b9)) >>> 0;
    }

    const state = {
      seed,
      mode,
      playerCount,
      stageIdx,
      stageNum,
      presetKey,
      config,
      width: CANONICAL_W,
      height: CANONICAL_H,
      seats,
      stars,
      darkStars,
      minPairDist,
      hitRadius,
      totalTargetTris: 1,
      edges: [],
      triangles: [],
      turn: 1,
      phase: 'roll',
      rolledValue: 0,
      turnBanked: 0,
      stepsLeft: 0,
      drewThisTurn: false,
      scores,
      rerolls,
      banked,
      diceBags,
      diceStateBySeat,
      turnCombo: 0,
      turnTriCount: 0,
      commercialScore: 0,
      winBonusAwarded: 0,
      playerTrisCount: 0,
      assimilatedCount: 0,
      rewindsUsed: 0,
      _openingRolled: false,
      _rewindCheckpoint: null,
      winner: 0,
      nebulaSizes: {},
      nebulaWinner: null,
      finalized: false
    };

    state.totalTargetTris = estimateTotalTriangles(state);
    return state;
  }

  // --- Per-Seat Fair Dice Bag ---
  function nextSeatDieRandom(state, seat) {
    if (!state.diceStateBySeat) state.diceStateBySeat = {};
    if (typeof state.diceStateBySeat[seat] !== 'number') {
      state.diceStateBySeat[seat] = (state.seed ^ Math.imul(seat, 0x9e3779b9)) >>> 0;
    }
    let a = state.diceStateBySeat[seat] | 0;
    a = (a + 0x6d2b79f5) | 0;
    state.diceStateBySeat[seat] = a >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  function nextFairDie(state, seat) {
    return Math.floor(nextSeatDieRandom(state, seat) * 6) + 1;
  }

  // --- Connected Nebula & Standings ---
  function computeLargestNebula(trianglesOrState, owner) {
    const triangles = Array.isArray(trianglesOrState)
      ? trianglesOrState
      : (trianglesOrState && Array.isArray(trianglesOrState.triangles) ? trianglesOrState.triangles : []);
    const mine = triangles.filter(t => t.owner === owner);
    if (mine.length === 0) return 0;

    const visited = new Set();
    let best = 0;

    function shareEdge(t1, t2) {
      const s1 = [t1.a, t1.b, t1.c];
      const s2 = [t2.a, t2.b, t2.c];
      let common = 0;
      for (let idx = 0; idx < 3; idx++) {
        if (s2.includes(s1[idx])) common++;
      }
      return common === 2;
    }

    for (let i = 0; i < mine.length; i++) {
      if (visited.has(i)) continue;
      let size = 0;
      const q = [i];
      visited.add(i);
      while (q.length > 0) {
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

  function finalizeMatch(state) {
    if (!state) return state;
    if (state.finalized) {
      state.phase = 'ended';
      state.stepsLeft = 0;
      state.turnBanked = 0;
      return state;
    }

    state.finalized = true;
    state.phase = 'ended';
    state.stepsLeft = 0;
    state.turnBanked = 0;

    const nebulaSizes = {};
    let maxSize = 0;
    for (let s = 1; s <= state.playerCount; s++) {
      const sz = computeLargestNebula(state.triangles, s);
      nebulaSizes[s] = sz;
      if (sz > maxSize) maxSize = sz;
    }
    state.nebulaSizes = nebulaSizes;

    const bonus = state.config && typeof state.config.nebulaBonus === 'number'
      ? state.config.nebulaBonus
      : 0;

    if (bonus > 0 && maxSize > 0) {
      const leaders = [];
      for (let s = 1; s <= state.playerCount; s++) {
        if (nebulaSizes[s] === maxSize) leaders.push(s);
      }
      if (leaders.length === 1) {
        const winner = leaders[0];
        state.scores[winner] = (state.scores[winner] || 0) + bonus;
        state.nebulaWinner = winner;
      } else {
        state.nebulaWinner = null;
      }
    } else {
      state.nebulaWinner = null;
    }

    // Determine match winner (strictly highest board score)
    let bestScore = -Infinity;
    let leaders = [];
    for (let s = 1; s <= state.playerCount; s++) {
      const sc = state.scores[s] || 0;
      if (sc > bestScore) {
        bestScore = sc;
        leaders = [s];
      } else if (sc === bestScore) {
        leaders.push(s);
      }
    }
    state.winner = leaders.length === 1 ? leaders[0] : 0;

    if ((state.mode === 'streak' || state.mode === 'daily') && state.winner === 1 && !state.winBonusAwarded) {
      const winBonus = getScoreRules().calcWinBonus(state.stageNum || 1);
      state.winBonusAwarded = winBonus;
      state.commercialScore = (state.commercialScore || 0) + winBonus;
    }

    return state;
  }

  function computeStandings(state) {
    if (!state) return [];
    const items = [];
    for (let s = 1; s <= state.playerCount; s++) {
      const seatInfo = Array.isArray(state.seats) ? state.seats.find(x => x && x.seat === s) : null;
      const fallbackName = PLAYER_PALETTE[s] ? PLAYER_PALETTE[s].fullLabel : `P${s}`;
      const nebulaSize = state.nebulaSizes && typeof state.nebulaSizes[s] === 'number'
        ? state.nebulaSizes[s]
        : computeLargestNebula(state.triangles, s);
      items.push({
        seat: s,
        name: seatInfo && seatInfo.name ? seatInfo.name : fallbackName,
        score: (state.scores && state.scores[s]) || 0,
        rank: 1,
        nebulaSize,
        gotNebulaBonus: state.nebulaWinner === s
      });
    }

    items.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.seat - b.seat;
    });

    for (let i = 0; i < items.length; i++) {
      if (i === 0) {
        items[i].rank = 1;
      } else if (items[i].score === items[i - 1].score) {
        items[i].rank = items[i - 1].rank;
      } else {
        items[i].rank = i + 1;
      }
    }

    return items;
  }

  // --- Turn & Action State Machine ---
  function advanceTurn(state) {
    state.turn = (state.turn % state.playerCount) + 1;
    state.phase = 'roll';
    state.stepsLeft = 0;
    state.rolledValue = 0;
    state.turnBanked = 0;
    state.drewThisTurn = false;
    state.turnCombo = 0;
    state.turnTriCount = 0;
  }

  function captureRewindCheckpoint(state) {
    return clonePlainData({
      stars: state.stars,
      edges: state.edges,
      triangles: state.triangles,
      turn: state.turn,
      phase: state.phase,
      rolledValue: state.rolledValue,
      turnBanked: state.turnBanked,
      stepsLeft: state.stepsLeft,
      drewThisTurn: state.drewThisTurn,
      scores: state.scores,
      rerolls: state.rerolls,
      banked: state.banked,
      diceStateBySeat: state.diceStateBySeat,
      turnCombo: state.turnCombo || 0,
      turnTriCount: state.turnTriCount || 0,
      commercialScore: state.commercialScore || 0,
      winBonusAwarded: state.winBonusAwarded || 0,
      playerTrisCount: state.playerTrisCount || 0,
      assimilatedCount: state.assimilatedCount || 0,
      _openingRolled: Boolean(state._openingRolled),
      winner: state.winner || 0,
      nebulaSizes: state.nebulaSizes || {},
      nebulaWinner: state.nebulaWinner == null ? null : state.nebulaWinner,
      finalized: Boolean(state.finalized)
    });
  }

  function applyAction(state, action) {
    if (!state || !action || typeof action.type !== 'string') {
      return { ok: false, error: 'invalid_action', events: [] };
    }
    if (state.phase === 'ended') {
      return { ok: false, error: 'match_ended', events: [] };
    }

    if (action.type === 'rewind') {
      if (action.seat !== 1) {
        return { ok: false, error: 'not_allowed', events: [] };
      }
      if ((state.rewindsUsed || 0) >= 1) {
        return { ok: false, error: 'rewind_exhausted', events: [] };
      }
      if (!state._rewindCheckpoint) {
        return { ok: false, error: 'nothing_to_rewind', events: [] };
      }
      const snap = clonePlainData(state._rewindCheckpoint);
      state.stars = snap.stars;
      state.edges = snap.edges;
      state.triangles = snap.triangles;
      state.turn = snap.turn;
      state.phase = snap.phase;
      state.rolledValue = snap.rolledValue;
      state.turnBanked = snap.turnBanked;
      state.stepsLeft = snap.stepsLeft;
      state.drewThisTurn = snap.drewThisTurn;
      state.scores = snap.scores;
      state.rerolls = snap.rerolls;
      state.banked = snap.banked;
      state.diceStateBySeat = snap.diceStateBySeat;
      state.turnCombo = snap.turnCombo;
      state.turnTriCount = snap.turnTriCount;
      state.commercialScore = snap.commercialScore;
      state.winBonusAwarded = snap.winBonusAwarded;
      state.playerTrisCount = snap.playerTrisCount;
      state.assimilatedCount = snap.assimilatedCount;
      state._openingRolled = snap._openingRolled;
      state.winner = snap.winner;
      state.nebulaSizes = snap.nebulaSizes;
      state.nebulaWinner = snap.nebulaWinner;
      state.finalized = snap.finalized;
      state.rewindsUsed = (state.rewindsUsed || 0) + 1;
      state._rewindCheckpoint = null;
      return {
        ok: true,
        events: [{ type: 'rewound', seat: 1, rewindsUsed: state.rewindsUsed }]
      };
    }

    if (action.seat !== state.turn) {
      return { ok: false, error: 'not_your_turn', events: [] };
    }

    const seat = state.turn;
    const events = [];

    if (action.type === 'roll') {
      if (state.phase !== 'roll') {
        return { ok: false, error: 'invalid_phase', events: [] };
      }
      const avail = getAllValidMoves(state).length;
      if (avail === 0) {
        finalizeMatch(state);
        events.push({ type: 'ended', nebulaWinner: state.nebulaWinner, scores: { ...state.scores } });
        return { ok: true, events };
      }

      let raw = nextFairDie(state, seat);
      if (state.mode === 'tutorial') {
        raw = 1;
      } else if (state.mode === 'streak' && state.stageNum === 1 && seat === 1 && !state._openingRolled) {
        state._openingRolled = true;
        raw = (raw % 2 === 0) ? 4 : 3;
      } else if (state.mode === 'streak' && seat === 2) {
        if (state.stageNum === 1) {
          raw = (raw % 2) + 1;
        } else if (state.stageNum === 2) {
          raw = (raw % 3) + 1;
        }
      }
      const banked = (state.banked && state.banked[seat]) || 0;
      state.banked[seat] = 0;
      state.turnBanked = banked;
      const totalSteps = raw + banked;
      if (totalSteps > avail) {
        events.push({
          type: 'rolled',
          seat,
          rolledValue: raw,
          bankedAdded: banked,
          stepsLeft: 0,
          skipped: true
        });
        advanceTurn(state);
        events.push({ type: 'turn_changed', seat: state.turn });
        return { ok: true, events };
      }

      state.rolledValue = raw;
      state.stepsLeft = totalSteps;
      state.drewThisTurn = false;
      state.turnCombo = 0;
      state.turnTriCount = 0;
      state.phase = 'draw';

      events.push({
        type: 'rolled',
        seat,
        rolledValue: raw,
        bankedAdded: banked,
        stepsLeft: state.stepsLeft
      });
      return { ok: true, events };
    }

    if (action.type === 'reroll') {
      const canReroll = Boolean(
        state.config &&
        state.config.allowReroll &&
        state.phase === 'draw' &&
        !state.drewThisTurn &&
        ((state.rerolls && state.rerolls[seat]) || 0) > 0
      );
      if (!canReroll) {
        return { ok: false, error: 'cannot_reroll', events: [] };
      }

      const avail = getAllValidMoves(state).length;
      if (avail === 0) {
        finalizeMatch(state);
        events.push({ type: 'ended', nebulaWinner: state.nebulaWinner, scores: { ...state.scores } });
        return { ok: true, events };
      }

      state.rerolls[seat]--;
      const raw = nextFairDie(state, seat);
      const banked = state.turnBanked || 0;
      const totalSteps = raw + banked;
      if (totalSteps > avail) {
        events.push({
          type: 'rerolled',
          seat,
          rolledValue: raw,
          bankedAdded: banked,
          stepsLeft: 0,
          rerollsLeft: state.rerolls[seat],
          skipped: true
        });
        advanceTurn(state);
        events.push({ type: 'turn_changed', seat: state.turn });
        return { ok: true, events };
      }

      state.rolledValue = raw;
      state.stepsLeft = totalSteps;
      state.drewThisTurn = false;
      state.phase = 'draw';

      events.push({
        type: 'rerolled',
        seat,
        rolledValue: raw,
        bankedAdded: banked,
        stepsLeft: state.stepsLeft,
        rerollsLeft: state.rerolls[seat]
      });
      return { ok: true, events };
    }

    if (action.type === 'bank') {
      const canBank = Boolean(
        state.config &&
        state.config.allowBank &&
        state.phase === 'draw' &&
        state.stepsLeft === 1 &&
        ((state.banked && state.banked[seat]) || 0) < 1
      );
      if (!canBank) {
        return { ok: false, error: 'cannot_bank', events: [] };
      }

      state.banked[seat] = 1;
      state.stepsLeft = 0;
      advanceTurn(state);

      events.push({ type: 'banked', seat, nextTurn: state.turn });
      events.push({ type: 'turn_changed', seat: state.turn });
      return { ok: true, events };
    }

    if (action.type === 'edge') {
      if (state.phase !== 'draw' || state.stepsLeft <= 0) {
        return { ok: false, error: 'invalid_phase', events: [] };
      }
      if (!Number.isInteger(action.a) || !Number.isInteger(action.b) || !isValidEdge(state, action.a, action.b)) {
        return { ok: false, error: 'invalid_edge', events: [] };
      }

      if (seat === 1 && state.mode !== 'tutorial') {
        state._rewindCheckpoint = captureRewindCheckpoint(state);
      }

      const u = Math.min(action.a, action.b);
      const v = Math.max(action.a, action.b);
      const tris = findNewTriangles(state, u, v);
      const edgeObj = { a: u, b: v, owner: seat };
      const scoreRules = getScoreRules();

      state.edges.push(edgeObj);
      state.drewThisTurn = true;
      state.stepsLeft--;

      let bonusSteps = 0;
      let gainedPoints = 0;
      let commercialGain = 0;
      const claimedTriangles = [];

      if (tris.length > 0) {
        for (let tIdx = 0; tIdx < tris.length; tIdx++) {
          const t = tris[tIdx];
          for (let pIdx = 0; pIdx < t.pulsarIds.length; pIdx++) {
            const ps = state.stars[t.pulsarIds[pIdx]];
            if (ps && ps.pulsar && !ps.pulsarUsed) {
              ps.pulsarUsed = true;
              bonusSteps++;
            }
          }
          const claimed = {
            a: t.a,
            b: t.b,
            c: t.c,
            owner: seat,
            points: t.points,
            hasGold: t.hasGold,
            pulsarIds: t.pulsarIds,
            cx: t.cx,
            cy: t.cy
          };
          state.triangles.push(claimed);
          claimedTriangles.push(claimed);
          gainedPoints += t.points;

          if (seat === 1) {
            state.turnTriCount = (state.turnTriCount || 0) + 1;
            state.playerTrisCount = (state.playerTrisCount || 0) + 1;
            const cScore = scoreRules.calcComboScore(state.turnTriCount);
            commercialGain += cScore;
            state.commercialScore = (state.commercialScore || 0) + cScore;
          }
        }
        state.scores[seat] = (state.scores[seat] || 0) + gainedPoints;
        if (bonusSteps > 0) {
          state.stepsLeft += bonusSteps;
        }

        // Combo bonus: 2+ triangles in the same turn grant +1 extra point per triangle
        state.turnCombo = (state.turnCombo || 0) + claimedTriangles.length;
        if (state.turnCombo >= 2) {
          const comboBonus = Math.min(claimedTriangles.length, state.turnCombo - 1);
          if (comboBonus > 0) {
            state.scores[seat] = (state.scores[seat] || 0) + comboBonus;
            events.push({ type: 'combo', seat, combo: state.turnCombo, bonus: comboBonus });
          }
        }

        // Territory Assimilation: opponent triangles flanked on >= threshold edges by seat's triangles flip!
        const assimilateThreshold = (state.config && typeof state.config.assimilateThreshold === 'number')
          ? state.config.assimilateThreshold
          : 2;
        const shareEdge = (t1, t2) => {
          const s1 = [t1.a, t1.b, t1.c];
          const s2 = [t2.a, t2.b, t2.c];
          let c = 0;
          for (const ver of s1) if (s2.includes(ver)) c++;
          return c === 2;
        };
        const flipped = [];
        for (const opp of state.triangles) {
          if (opp.owner === seat) continue;
          let adjMine = 0;
          for (const mine of state.triangles) {
            if (mine.owner === seat && shareEdge(opp, mine)) adjMine++;
          }
          if (adjMine >= assimilateThreshold) {
            const oldOwner = opp.owner;
            opp.owner = seat;
            state.scores[oldOwner] = Math.max(0, (state.scores[oldOwner] || 0) - opp.points);
            state.scores[seat] = (state.scores[seat] || 0) + opp.points;
            flipped.push({ a: opp.a, b: opp.b, c: opp.c, cx: opp.cx, cy: opp.cy, points: opp.points, fromSeat: oldOwner });
          }
        }
        if (flipped.length > 0) {
          if (seat === 1) {
            state.assimilatedCount = (state.assimilatedCount || 0) + flipped.length;
            const aScore = flipped.length * scoreRules.ASSIMILATION_SCORE;
            commercialGain += aScore;
            state.commercialScore = (state.commercialScore || 0) + aScore;
          }
          events.push({ type: 'assimilate', seat, flipped });
        }

        // 1. Void star: steal 1 point from highest-scoring opponent (or +1 if all opponents have 0)
        const hasVoid = claimedTriangles.some(t => [t.a, t.b, t.c].some(id => state.stars[id] && state.stars[id].void));
        if (hasVoid) {
          let targetSeat = null;
          let maxOpp = 0;
          for (let s = 1; s <= state.playerCount; s++) {
            if (s === seat) continue;
            const sc = state.scores[s] || 0;
            if (sc > maxOpp) { maxOpp = sc; targetSeat = s; }
          }
          if (targetSeat !== null && maxOpp > 0) {
            state.scores[targetSeat] -= 1;
            state.scores[seat] = (state.scores[seat] || 0) + 1;
            events.push({ type: 'void_steal', seat, fromSeat: targetSeat });
          } else {
            state.scores[seat] = (state.scores[seat] || 0) + 1;
            events.push({ type: 'void_steal', seat, fromSeat: null });
          }
        }

        // 2. Twin stars: first triangle using an unused twin star draws shortest valid edge on partner twin star
        const hitTwin = claimedTriangles
          .flatMap(t => [t.a, t.b, t.c])
          .map(id => state.stars[id])
          .find(st => st && st.twin && !st.twinUsed);
        if (hitTwin) {
          const partner = state.stars.find(st => st.twin && st.id !== hitTwin.id);
          state.stars.forEach(st => { if (st.twin) st.twinUsed = true; });
          if (partner) {
            let bestPartnerEdge = null;
            let bestDist = Infinity;
            for (let k = 0; k < state.stars.length; k++) {
              if (k === partner.id || !isValidEdge(state, partner.id, k)) continue;
              const d = dist(partner, state.stars[k]);
              if (d < bestDist) { bestDist = d; bestPartnerEdge = k; }
            }
            if (bestPartnerEdge !== null) {
              const pu = Math.min(partner.id, bestPartnerEdge);
              const pv = Math.max(partner.id, bestPartnerEdge);
              const pTris = findNewTriangles(state, pu, pv);
              const pEdge = { a: pu, b: pv, owner: seat };
              state.edges.push(pEdge);
              const pClaimed = [];
              let pPoints = 0;
              for (const pt of pTris) {
                const c = { a: pt.a, b: pt.b, c: pt.c, owner: seat, points: pt.points, hasGold: pt.hasGold, pulsarIds: pt.pulsarIds, cx: pt.cx, cy: pt.cy };
                state.triangles.push(c);
                pClaimed.push(c);
                pPoints += pt.points;
                if (seat === 1) {
                  state.turnTriCount = (state.turnTriCount || 0) + 1;
                  state.playerTrisCount = (state.playerTrisCount || 0) + 1;
                  const cScore = scoreRules.calcComboScore(state.turnTriCount);
                  commercialGain += cScore;
                  state.commercialScore = (state.commercialScore || 0) + cScore;
                }
              }
              if (pPoints > 0) state.scores[seat] = (state.scores[seat] || 0) + pPoints;
              events.push({ type: 'twin_resonance', seat, edge: pEdge, triangles: pClaimed, gainedPoints: pPoints });
            }
          }
        }
      } else if (state.stepsLeft === 0) {
        // 3. Burst star: on last step with no triangle claimed, shatter 1 other isolated edge
        const hitBurst = [state.stars[u], state.stars[v]].find(st => st && st.burst && !st.burstUsed);
        if (hitBurst) {
          const triEdges = new Set();
          for (const tr of state.triangles) {
            const p = [tr.a, tr.b, tr.c].sort((x, y) => x - y);
            triEdges.add(`${p[0]}-${p[1]}`);
            triEdges.add(`${p[1]}-${p[2]}`);
            triEdges.add(`${p[0]}-${p[2]}`);
          }
          const isolated = state.edges.filter(e => !(e.a === u && e.b === v) && !triEdges.has(`${e.a}-${e.b}`));
          if (isolated.length > 0) {
            hitBurst.burstUsed = true;
            const pick = isolated[Math.floor(nextSeatDieRandom(state, seat) * isolated.length)];
            state.edges = state.edges.filter(e => !(e.a === pick.a && e.b === pick.b));
            events.push({ type: 'burst_shatter', seat, removedEdge: pick, starId: hitBurst.id });
          }
        }
      }

      events.push({
        type: 'edge_drawn',
        seat,
        edge: edgeObj,
        triangles: claimedTriangles,
        gainedPoints,
        commercialGain,
        bonusSteps
      });

      if (state.mode === 'tutorial') {
        const step = state.tutorialStep || 1;
        const done = (step === 1 && state.triangles.length >= 1) ||
          (step === 2 && state.triangles.length >= 2 && state.triangles.every(t => t.owner === 1)) ||
          (step === 3 && claimedTriangles.length >= 2);
        if (done) {
          finalizeMatch(state);
          events.push({ type: 'ended', nebulaWinner: null, scores: { ...state.scores } });
          return { ok: true, events };
        }
        state.stepsLeft = 1;
        state.turn = 1;
        state.phase = 'draw';
        if (step === 3 && claimedTriangles.length < 2) {
          events.push({ type: 'tutorial_hint', message: '哇，还差中间那条大星轨哦' });
        }
        return { ok: true, events };
      }

      const remainMoves = getAllValidMoves(state).length;
      if (remainMoves === 0) {
        finalizeMatch(state);
        events.push({ type: 'ended', nebulaWinner: state.nebulaWinner, scores: { ...state.scores } });
        return { ok: true, events };
      }

      if (state.stepsLeft > remainMoves) {
        state.stepsLeft = remainMoves;
      }

      if (state.stepsLeft <= 0) {
        advanceTurn(state);
        events.push({ type: 'turn_changed', seat: state.turn });
      }

      return { ok: true, events };
    }

    return { ok: false, error: 'unknown_action_type', events: [] };
  }

  // --- Adaptive AI Heuristic ---
  function chooseBestMove(state, skill) {
    if (!state || state.phase === 'ended') return null;
    const moves = getAllValidMoves(state);
    if (moves.length === 0) return null;

    let effectiveSkill = skill;
    if (typeof effectiveSkill !== 'number' || Number.isNaN(effectiveSkill)) {
      const seatInfo = Array.isArray(state.seats) ? state.seats.find(s => s && s.seat === state.turn) : null;
      effectiveSkill = seatInfo && typeof seatInfo.aiLevel === 'number' && seatInfo.aiLevel > 0
        ? seatInfo.aiLevel
        : (state.config && typeof state.config.aiLevel === 'number' ? state.config.aiLevel : 0.8);
    }
    effectiveSkill = Math.max(0, Math.min(1, effectiveSkill));

    const aiSeed = (
      state.seed ^
      Math.imul(state.edges.length + 1, 0x9e3779b9) ^
      Math.imul(state.stepsLeft + 1, 0x85ebca6b) ^
      Math.imul(state.turn, 0xc2b2ae35)
    ) >>> 0;
    const rng = mulberry32(aiSeed);

    const isExplicitSkill = typeof skill === 'number' && !Number.isNaN(skill);
    const flawRate = (!isExplicitSkill && state.config && typeof state.config.randomFlawRate === 'number')
      ? state.config.randomFlawRate
      : 0;

    if (!isExplicitSkill && flawRate > 0 && rng() < flawRate) {
      const scoring = moves.filter(([u, v]) => findNewTriangles(state, u, v).length > 0);
      if (scoring.length === 0) {
        const pick = moves[Math.floor(rng() * moves.length)];
        return { type: 'edge', a: pick[0], b: pick[1] };
      }
    }

    const searchDepth = state.config && typeof state.config.searchDepth === 'number'
      ? state.config.searchDepth
      : (effectiveSkill >= 0.85 ? 2 : 1);
    const shareEdge = (t1, t2) => {
      const s1 = [t1.a, t1.b, t1.c];
      const s2 = [t2.a, t2.b, t2.c];
      let c = 0;
      for (const ver of s1) if (s2.includes(ver)) c++;
      return c === 2;
    };

    let best = moves[0];
    let bestSc = -Infinity;

    const gainWeight = effectiveSkill <= 0.15 ? 2.0 : (effectiveSkill < 0.6 ? 7.5 : 12);
    const feedWeight = effectiveSkill <= 0.15 ? 0 : 8.5 * effectiveSkill;

    for (let mIdx = 0; mIdx < moves.length; mIdx++) {
      const [u, v] = moves[mIdx];
      const tris = findNewTriangles(state, u, v);
      const gain = tris.reduce((sum, t) => sum + t.points, 0);
      const pulsarHit = tris.some(t => t.pulsarIds.length > 0) ? 3 : 0;

      let assimBonus = 0;
      if (tris.length > 0 && searchDepth >= 2) {
        for (const opp of state.triangles) {
          if (opp.owner === state.turn) continue;
          let adj = 0;
          for (const mine of state.triangles) {
            if (mine.owner === state.turn && shareEdge(opp, mine)) adj++;
          }
          for (const nt of tris) {
            if (shareEdge(opp, nt)) adj++;
          }
          if (adj >= 2) assimBonus += opp.points * 10;
        }
      }

      const nextEdges = [...state.edges, { a: u, b: v, owner: state.turn }];
      let feedPenalty = 0;
      let chainBonus = 0;

      for (let k = 0; k < state.stars.length; k++) {
        if (k === u || k === v) continue;
        for (const end of [u, v]) {
          const fa = end < k ? end : k;
          const fb = end < k ? k : end;
          if (hasEdge(nextEdges, fa, fb)) continue;
          const follow = findNewTriangles(state, fa, fb, nextEdges);
          if (follow.length > 0 && isValidEdge(state, fa, fb, nextEdges)) {
            const pts = follow.reduce((sum, t) => sum + t.points, 0);
            if (state.stepsLeft >= 2) {
              chainBonus = Math.max(chainBonus, pts * 4.2);
            } else {
              feedPenalty += pts;
            }
          }
        }
      }

      const noise = (1 - effectiveSkill) * (rng() * 10 - 5) + rng() * 0.2;
      const sc = gain * gainWeight + pulsarHit + assimBonus + chainBonus * effectiveSkill - feedPenalty * feedWeight + noise;
      if (sc > bestSc) {
        bestSc = sc;
        best = moves[mIdx];
      }
    }

    if (
      state.config &&
      state.config.allowBank &&
      effectiveSkill >= 0.8 &&
      state.stepsLeft === 1 &&
      bestSc < -4 &&
      ((state.banked && state.banked[state.turn]) || 0) < 1
    ) {
      return { type: 'bank' };
    }

    return { type: 'edge', a: best[0], b: best[1] };
  }

  return {
    CANONICAL_W,
    CANONICAL_H,
    PLAYER_PALETTE,
    STAGES,
    PRESET_COORDS,
    MULTI_PRESETS,
    mulberry32,
    hashString,
    computeViewportTransform,
    screenToLogical,
    logicalToScreen,
    createMatchState,
    isValidEdge,
    getAllValidMoves,
    findNewTriangles,
    computeLargestNebula,
    computeStandings,
    finalizeMatch,
    applyAction,
    chooseBestMove
  };
});
