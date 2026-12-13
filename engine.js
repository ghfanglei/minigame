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

  function getStreakStageProfile(stageNum, seed, opts) {
    if (StreakConfig && typeof StreakConfig.getStageProfile === 'function') {
      return StreakConfig.getStageProfile(stageNum, seed, opts);
    }
    if (typeof globalThis !== 'undefined' && globalThis.ThirdStarStreakConfig && typeof globalThis.ThirdStarStreakConfig.getStageProfile === 'function') {
      return globalThis.ThirdStarStreakConfig.getStageProfile(stageNum, seed, opts);
    }
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    const consecutiveWins = opts && typeof opts.consecutiveWins === 'number' ? opts.consecutiveWins : 0;
    const baseTier = stage <= 2 ? 1 : stage <= 4 ? 2 : stage <= 7 ? 3 : stage <= 11 ? 4 : 5;
    const aiTier = consecutiveWins >= 2 && baseTier < 5 ? baseTier + 1 : baseTier;
    return {
      stage,
      aiTier,
      baseAiTier: baseTier,
      dynamicBoosted: aiTier > baseTier,
      key: baseTier === 1 ? 'glimmer' : baseTier === 2 ? 'starlight' : baseTier === 3 ? 'star' : baseTier === 4 ? 'nebula' : 'cosmos',
      name: baseTier === 1 ? '微光' : baseTier === 2 ? '星芒' : baseTier === 3 ? '恒星' : baseTier === 4 ? '星云' : '星海',
      aiLevel: aiTier === 1 ? 0.88 : aiTier === 2 ? 0.92 : aiTier === 3 ? 0.96 : 1.0,
      randomFlawRate: 0.0,
      searchDepth: aiTier <= 3 ? 2 : 3,
      starCount: stage <= 3 ? 12 : stage === 4 ? 13 : stage <= 7 ? 14 : Math.min(20, 15 + Math.floor((stage - 8) / 2)),
      preset: stage === 1 ? 'paper_boat' : null,
      microGoal: { id: 'lead_margin', type: 'lead_margin', target: 3, label: '领先 3 分收官', stardustReward: 2, scoreBonus: 150 },
      mechanisms: stage === 1 ? ['golden', 'pulsar'] : [],
      mechanismLabels: stage === 1 ? ['曜金双倍星', '双环脉冲星'] : [],
      goldenCount: stage === 1 ? 1 : (stage >= 3 ? 1 : 0),
      pulsarCount: stage === 1 ? 1 : (stage >= 4 ? 1 : 0),
      voidCount: stage >= 6 ? 1 : 0,
      twinCount: 0,
      burstCount: 0,
      darkCount: stage >= 5 ? (stage >= 12 ? 3 : stage >= 8 ? 2 : 1) : 0,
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
    ],
    paper_boat: [
      [0.33, 0.14], [0.69, 0.15],
      [0.14, 0.34], [0.49, 0.32], [0.86, 0.36],
      [0.25, 0.55], [0.73, 0.54],
      [0.15, 0.74], [0.51, 0.68], [0.85, 0.75],
      [0.34, 0.87], [0.68, 0.86]
    ],
    kite: [
      [0.50, 0.13],
      [0.18, 0.26], [0.82, 0.27],
      [0.41, 0.37], [0.65, 0.42],
      [0.13, 0.53], [0.87, 0.54],
      [0.33, 0.64], [0.67, 0.66],
      [0.21, 0.81], [0.79, 0.81],
      [0.50, 0.88]
    ],
    shell: [
      [0.35, 0.14], [0.67, 0.15],
      [0.15, 0.30], [0.85, 0.31],
      [0.38, 0.39], [0.64, 0.41],
      [0.14, 0.57], [0.86, 0.58],
      [0.34, 0.65], [0.66, 0.64],
      [0.25, 0.85], [0.75, 0.84]
    ]
  };

  const COUPLE_CONSTELLATIONS = {
    classic: {
      key: 'classic',
      name: '经典',
      subtitle: '经典平衡星阵',
      tagline: '十二颗星错落有致，匀净平衡的经典星图',
      coords: [
        [126, 90], [238, 84], [308, 174], [300, 296],
        [236, 396], [120, 394], [52, 302], [60, 180],
        [142, 206], [216, 184], [230, 276], [146, 308]
      ],
      wireframe: [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0],
        [8, 9], [9, 10], [10, 11], [11, 8],
        [0, 8], [1, 9], [3, 10], [5, 11]
      ]
    },
    couple_heart: {
      key: 'couple_heart',
      name: '心动',
      subtitle: '心形星阵',
      tagline: '十二颗星绘成一颗温柔的心',
      coords: [
        [176, 136], [118, 94], [244, 96], [44, 154], [296, 154],
        [68, 240], [286, 246], [116, 318], [242, 320], [180, 392],
        [138, 224], [224, 230]
      ],
      wireframe: [
        [0, 1], [1, 3], [3, 5], [5, 7], [7, 9],
        [9, 8], [8, 6], [6, 4], [4, 2], [2, 0],
        [0, 10], [0, 11], [10, 11]
      ]
    },
    couple_moon: {
      key: 'couple_moon',
      name: '弯月',
      subtitle: '新月与伴星',
      tagline: '一弯柔月与两颗相守伴星',
      coords: [
        [226, 76], [148, 96], [98, 162], [66, 242], [94, 326],
        [162, 386], [244, 386], [166, 170], [142, 254], [184, 318],
        [272, 198], [246, 286]
      ],
      wireframe: [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6],
        [0, 7], [7, 8], [8, 9], [9, 6], [10, 11]
      ]
    },
    couple_twin: {
      key: 'couple_twin',
      name: '双星',
      subtitle: '对称星群与鹊桥',
      tagline: '左右双星群以两颗鹊桥星相连',
      coords: [
        [66, 108], [138, 148], [52, 200], [118, 262], [72, 340],
        [166, 200], [188, 286], [284, 124], [224, 168], [308, 216],
        [254, 296], [288, 370]
      ],
      wireframe: [
        [0, 1], [0, 2], [2, 3], [3, 4], [1, 3],
        [1, 5], [5, 8], [3, 6], [6, 10],
        [7, 8], [7, 9], [9, 10], [10, 11], [8, 10]
      ]
    },
    couple_infinity: {
      key: 'couple_infinity',
      name: '长久',
      subtitle: '无限 ∞ 星轨',
      tagline: '首尾相衔的无限星轨，岁岁长久',
      coords: [
        [50, 224], [84, 126], [148, 150], [180, 216], [136, 290],
        [56, 308], [230, 166], [296, 152], [308, 232], [270, 316],
        [202, 308], [176, 386]
      ],
      wireframe: [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 0],
        [3, 6], [6, 7], [7, 8], [8, 9], [9, 10], [10, 3],
        [4, 11], [10, 11]
      ]
    }
  };

  const MULTI_SCALE_BY_PLAYERS = {
    2: { starCount: 14, minD: 62, goldenCount: 2, pulsarCount: 2 },
    3: { starCount: 18, minD: 52, goldenCount: 3, pulsarCount: 2 },
    4: { starCount: 20, minD: 47, goldenCount: 3, pulsarCount: 3 }
  };

  const MULTI_PRESETS = {
    classic: {
      key: 'classic',
      name: '经典',
      label: '《经典》',
      subtitle: '经典平衡星阵 · 十二颗星均匀排布',
      isCouple: false,
      coupleKey: 'classic',
      useGolden: false,
      usePulsar: false,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
      nebulaBonus: 0
    },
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
    },
    couple_heart: {
      key: 'couple_heart',
      name: '心动',
      label: '《心动》',
      subtitle: '恋人共绘 · 心形浪漫星阵',
      isCouple: true,
      coupleKey: 'couple_heart',
      useGolden: false,
      usePulsar: false,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
      nebulaBonus: 0
    },
    couple_moon: {
      key: 'couple_moon',
      name: '弯月',
      label: '《弯月》',
      subtitle: '恋人共绘 · 新月与伴星',
      isCouple: true,
      coupleKey: 'couple_moon',
      useGolden: false,
      usePulsar: false,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
      nebulaBonus: 0
    },
    couple_twin: {
      key: 'couple_twin',
      name: '双星',
      label: '《双星》',
      subtitle: '恋人共绘 · 左右对称星群与鹊桥',
      isCouple: true,
      coupleKey: 'couple_twin',
      useGolden: false,
      usePulsar: false,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
      nebulaBonus: 0
    },
    couple_infinity: {
      key: 'couple_infinity',
      name: '长久',
      label: '《长久》',
      subtitle: '恋人共绘 · 无限 ∞ 浪漫星轨',
      isCouple: true,
      coupleKey: 'couple_infinity',
      useGolden: false,
      usePulsar: false,
      darkCount: 0,
      allowReroll: false,
      allowBank: false,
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

  const STAR_CLEAR_R = 13.5;

  function isValidEdge(state, i, j, edgesOverride) {
    if (!state || !Array.isArray(state.stars)) return false;
    const stars = state.stars;
    const edges = edgesOverride || state.edges || [];
    if (i === j || i == null || j == null) return false;
    if (i < 0 || j < 0 || i >= stars.length || j >= stars.length) return false;
    if (hasEdge(edges, i, j)) return false;

    const A = stars[i];
    const B = stars[j];

    for (let k = 0; k < stars.length; k++) {
      if (k === i || k === j) continue;
      if (pointToSegDist(stars[k], A, B, true) < STAR_CLEAR_R) return false;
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

  function getEdgeBlockReason(state, i, j, edgesOverride) {
    if (!state || !Array.isArray(state.stars)) return { ok: false, reason: 'invalid' };
    const stars = state.stars;
    const edges = edgesOverride || state.edges || [];
    if (i === j || i == null || j == null) return { ok: false, reason: 'invalid' };
    if (i < 0 || j < 0 || i >= stars.length || j >= stars.length) return { ok: false, reason: 'invalid' };
    if (hasEdge(edges, i, j)) return { ok: false, reason: 'exists' };

    const A = stars[i];
    const B = stars[j];

    for (let k = 0; k < stars.length; k++) {
      if (k === i || k === j) continue;
      if (pointToSegDist(stars[k], A, B, true) < STAR_CLEAR_R) {
        return { ok: false, reason: 'star', blockerId: k };
      }
    }

    const darkStars = state.darkStars || [];
    for (let dIdx = 0; dIdx < darkStars.length; dIdx++) {
      const d = darkStars[dIdx];
      if (pointToSegDist(d, A, B, false) < d.r) {
        return { ok: false, reason: 'dark', blockerDarkIdx: dIdx };
      }
    }

    for (let eIdx = 0; eIdx < edges.length; eIdx++) {
      const e = edges[eIdx];
      if (e.a === i || e.a === j || e.b === i || e.b === j) continue;
      if (segIntersect(A, B, stars[e.a], stars[e.b])) {
        return { ok: false, reason: 'edge', blockerEdge: { a: e.a, b: e.b } };
      }
    }

    return { ok: true, reason: null };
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
    const isMulti = mode === 'pass' || mode === 'room' || mode === 'pvp' || mode === 'couple';
    if (isMulti) {
      const scale = MULTI_SCALE_BY_PLAYERS[playerCount] || MULTI_SCALE_BY_PLAYERS[2];
      const defaultKey = mode === 'couple' ? 'couple_heart' : 'pulsar';
      const preset = MULTI_PRESETS[presetKey] || MULTI_PRESETS[defaultKey] || MULTI_PRESETS.pulsar;
      const coupleTpl = preset.coupleKey && COUPLE_CONSTELLATIONS[preset.coupleKey]
        ? COUPLE_CONSTELLATIONS[preset.coupleKey]
        : null;
      const isCouple = opts.roomMode === 'versus'
        ? false
        : (opts.roomMode === 'couple' ? true : Boolean(preset.isCouple || mode === 'couple'));
      return {
        isMulti: true,
        isCouple,
        roomMode: opts.roomMode || (isCouple ? 'couple' : 'versus'),
        coupleKey: coupleTpl ? coupleTpl.key : null,
        coupleCoords: coupleTpl ? coupleTpl.coords : null,
        presetKey: preset.key,
        name: preset.name,
        label: preset.label,
        subtitle: preset.subtitle,
        starCount: coupleTpl ? coupleTpl.coords.length : scale.starCount,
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
      const profile = getStreakStageProfile(stageNum, opts.seed, { consecutiveWins: opts.consecutiveWins });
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
        aiTier: profile.aiTier || (stageNum <= 2 ? 1 : stageNum <= 4 ? 2 : stageNum <= 7 ? 3 : stageNum <= 11 ? 4 : 5),
        baseAiTier: profile.baseAiTier || profile.aiTier || 1,
        dynamicBoosted: Boolean(profile.dynamicBoosted),
        aiProfile: profile.aiProfile ? Object.assign({}, profile.aiProfile) : null,
        aiLevel: profile.aiLevel,
        randomFlawRate: profile.randomFlawRate,
        searchDepth: profile.searchDepth,
        thinkDelayMs: profile.thinkDelayMs || 500,
        mechanisms: profile.mechanisms || [],
        mechanismLabels: profile.mechanismLabels || [],
        microGoal: profile.microGoal ? Object.assign({}, profile.microGoal) : null,
        preset: profile.preset || null,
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
    const isMulti = mode === 'pass' || mode === 'room' || mode === 'pvp' || mode === 'couple';
    const rawPlayers = opts.playerCount || (Array.isArray(opts.seats) ? opts.seats.length : 2);
    const playerCount = mode === 'couple' ? 2 : (isMulti ? Math.max(2, Math.min(4, Number(rawPlayers) || 2)) : 2);
    const stageIdx = mode === 'daily'
      ? 3
      : Math.max(0, Math.min(STAGES.length - 1, Number(opts.stageIdx ?? (mode === 'challenge' ? 2 : 0)) || 0));
    const stageNum = mode === 'streak' ? Math.max(1, Math.floor(Number(opts.stageNum) || 1)) : 1;

    const config = resolveConfig(mode, playerCount, stageIdx, opts.presetKey, { seed, stageNum, tutorialStep: opts.tutorialStep, roomMode: opts.roomMode, consecutiveWins: opts.consecutiveWins });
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
    const padX = w * 0.075;
    const padTop = h * 0.055;
    const padBot = h * 0.065;
    const uw = w - padX * 2;
    const uh = h - padTop - padBot;

    const darkStars = [];
    if (config.darkCount > 0) {
      const darkAnchors = [
        [0.48, 0.47],
        [0.32, 0.34],
        [0.66, 0.62]
      ];
      const darkRadius = Math.min(uw, uh) * (config.darkCount >= 2 ? 0.072 : 0.085);
      for (let di = 0; di < Math.min(3, config.darkCount); di++) {
        const anchor = darkAnchors[di];
        darkStars.push({
          x: w * (anchor[0] + (rng() - 0.5) * 0.06),
          y: h * (anchor[1] + (rng() - 0.5) * 0.06),
          r: darkRadius
        });
      }
    }

    const stars = [];
    if (Array.isArray(config.coupleCoords) && config.coupleCoords.length > 0) {
      config.coupleCoords.forEach((pt, idx) => {
        stars.push({
          id: idx,
          x: pt[0],
          y: pt[1],
          golden: false,
          pulsar: false,
          pulsarUsed: false,
          phase: (idx * 0.67) % 6.28
        });
      });
    } else if (!isMulti && config.preset && PRESET_COORDS[config.preset]) {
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
      const idealSpacing = Math.sqrt((uw * uh) / Math.max(1, target));
      const minD = isMulti
        ? Math.max(config.minD || 58, idealSpacing * 0.66)
        : Math.max(52, idealSpacing * 0.70);

      // Rotate across 4 organic constellation composition styles so every board has a fresh silhouette
      const layoutStyle = Math.floor(rng() * 4);
      const cxMid = padX + uw * 0.5;
      const cyMid = padTop + uh * 0.5;

      if (layoutStyle === 1 && target >= 10) {
        // Style 1: Celestial Orbit Ring (outer ring + airy inner core)
        const outerN = Math.max(6, Math.round(target * 0.62));
        const innerN = target - outerN;
        const rot0 = rng() * Math.PI * 2;
        for (let i = 0; i < outerN && stars.length < target; i++) {
          const ang = rot0 + (i / outerN) * Math.PI * 2 + (rng() - 0.5) * 0.24;
          const rx = uw * (0.40 + rng() * 0.08);
          const ry = uh * (0.41 + rng() * 0.08);
          const x = Math.max(padX, Math.min(padX + uw, cxMid + Math.cos(ang) * rx));
          const y = Math.max(padTop, Math.min(padTop + uh, cyMid + Math.sin(ang) * ry));
          if (!darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) {
            stars.push({ id: stars.length, x, y, golden: false, pulsar: false, pulsarUsed: false, phase: rng() * 6.28 });
          }
        }
        for (let i = 0; i < innerN && stars.length < target; i++) {
          const ang = rot0 + 0.5 + (i / Math.max(1, innerN)) * Math.PI * 2 + (rng() - 0.5) * 0.45;
          const rx = uw * (0.14 + rng() * 0.12);
          const ry = uh * (0.14 + rng() * 0.14);
          const x = Math.max(padX, Math.min(padX + uw, cxMid + Math.cos(ang) * rx));
          const y = Math.max(padTop, Math.min(padTop + uh, cyMid + Math.sin(ang) * ry));
          if (!darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) {
            stars.push({ id: stars.length, x, y, golden: false, pulsar: false, pulsarUsed: false, phase: rng() * 6.28 });
          }
        }
      } else if (layoutStyle === 2 && target >= 10) {
        // Style 2: Twin Islands + Bridge (two lush clusters joined by central bridge stars)
        const flip = rng() < 0.5 ? 1 : -1;
        const c1 = { x: cxMid - flip * uw * 0.20, y: cyMid - uh * 0.24 };
        const c2 = { x: cxMid + flip * uw * 0.20, y: cyMid + uh * 0.24 };
        const bridgeN = Math.max(2, Math.round(target * 0.22));
        const clusterN = Math.floor((target - bridgeN) / 2);
        const spawnNear = (center, spreadX, spreadY, count) => {
          for (let i = 0; i < count && stars.length < target; i++) {
            for (let att = 0; att < 24; att++) {
              const ang = (i / Math.max(1, count)) * Math.PI * 2 + rng() * 1.1;
              const rad = 0.28 + rng() * 0.72;
              const x = Math.max(padX, Math.min(padX + uw, center.x + Math.cos(ang) * spreadX * rad));
              const y = Math.max(padTop, Math.min(padTop + uh, center.y + Math.sin(ang) * spreadY * rad));
              if (darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) continue;
              if (stars.some(s => Math.hypot(s.x - x, s.y - y) < minD * 0.68)) continue;
              stars.push({ id: stars.length, x, y, golden: false, pulsar: false, pulsarUsed: false, phase: rng() * 6.28 });
              break;
            }
          }
        };
        spawnNear(c1, uw * 0.28, uh * 0.23, clusterN);
        spawnNear(c2, uw * 0.28, uh * 0.23, target - bridgeN - clusterN);
        spawnNear({ x: cxMid, y: cyMid }, uw * 0.26, uh * 0.16, bridgeN);
      } else if (layoutStyle === 3 && target >= 10) {
        // Style 3: Sweeping Crescent Galaxy (curved diagonal ribbon + flanking stars)
        const flip = rng() < 0.5 ? 1 : -1;
        for (let i = 0; i < target; i++) {
          const t = (i + 0.5) / target;
          const baseY = padTop + t * uh;
          const curveX = cxMid + flip * Math.sin(t * Math.PI) * uw * 0.26 + ((i % 2 === 0 ? 1 : -1) * uw * (0.14 + rng() * 0.16));
          const x = Math.max(padX, Math.min(padX + uw, curveX + (rng() - 0.5) * 24));
          const y = Math.max(padTop, Math.min(padTop + uh, baseY + (rng() - 0.5) * 26));
          if (!darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) {
            stars.push({ id: stars.length, x, y, golden: false, pulsar: false, pulsarUsed: false, phase: rng() * 6.28 });
          }
        }
      } else {
        // Style 0: Stratified jittered grid initialization for airy, even full-board coverage
        const aspect = uw / Math.max(1, uh);
        const cols = Math.max(2, Math.round(Math.sqrt(target * aspect)));
        const rows = Math.max(2, Math.ceil(target / cols));
        const cells = [];
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            cells.push([c, r]);
          }
        }
        for (let i = cells.length - 1; i > 0; i--) {
          const j = Math.floor(rng() * (i + 1));
          const tmp = cells[i];
          cells[i] = cells[j];
          cells[j] = tmp;
        }
        const cellW = uw / cols;
        const cellH = uh / rows;

        for (let idx = 0; idx < cells.length && stars.length < target; idx++) {
          const [c, r] = cells[idx];
          let placed = false;
          for (let attempt = 0; attempt < 18 && !placed; attempt++) {
            const x = padX + (c + 0.18 + rng() * 0.64) * cellW;
            const y = padTop + (r + 0.18 + rng() * 0.64) * cellH;
            if (darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 24)) continue;
            if (stars.some(s => Math.hypot(s.x - x, s.y - y) < minD * 0.72)) continue;
            stars.push({
              id: stars.length,
              x,
              y,
              golden: false,
              pulsar: false,
              pulsarUsed: false,
              phase: rng() * 6.28
            });
            placed = true;
          }
        }
      }

      // Fill any remaining stars if darkStars blocked a cell
      let fallbackTries = 0;
      while (stars.length < target && fallbackTries++ < 2500) {
        const x = padX + rng() * uw;
        const y = padTop + rng() * uh;
        if (darkStars.some(d => Math.hypot(d.x - x, d.y - y) < d.r + 22)) continue;
        if (stars.some(s => Math.hypot(s.x - x, s.y - y) < minD * 0.78)) continue;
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

      // Soft repulsion + anti-sliver relaxation (14 passes) to eliminate clumping and needle-thin triangles
      const desiredD = Math.max(minD, idealSpacing * 0.84);
      const minX = padX, maxX = padX + uw;
      const minY = padTop, maxY = padTop + uh;
      for (let iter = 0; iter < 14; iter++) {
        const fx = new Array(stars.length).fill(0);
        const fy = new Array(stars.length).fill(0);
        // Pairwise repulsion
        for (let i = 0; i < stars.length; i++) {
          for (let j = i + 1; j < stars.length; j++) {
            const dx = stars[j].x - stars[i].x;
            const dy = stars[j].y - stars[i].y;
            const d = Math.hypot(dx, dy) || 0.01;
            if (d < desiredD) {
              const push = (desiredD - d) * 0.32;
              const ux = dx / d;
              const uy = dy / d;
              fx[i] -= ux * push;
              fy[i] -= uy * push;
              fx[j] += ux * push;
              fy[j] += uy * push;
            }
          }
        }
        // Dark-star clearance repulsion
        for (let i = 0; i < stars.length; i++) {
          for (const dStar of darkStars) {
            const dx = stars[i].x - dStar.x;
            const dy = stars[i].y - dStar.y;
            const d = Math.hypot(dx, dy) || 0.01;
            const clearD = dStar.r + 26;
            if (d < clearD) {
              const push = (clearD - d) * 0.45;
              fx[i] += (dx / d) * push;
              fy[i] += (dy / d) * push;
            }
          }
        }
        // Anti-sliver collinearity push: keep any middle star >= 26px away from nearby segments
        if (iter >= 4) {
          for (let a = 0; a < stars.length; a++) {
            for (let b = a + 1; b < stars.length; b++) {
              const segLen = dist(stars[a], stars[b]);
              if (segLen < 1 || segLen > desiredD * 2.3) continue;
              const vx = stars[b].x - stars[a].x;
              const vy = stars[b].y - stars[a].y;
              const nx = -vy / segLen;
              const ny = vx / segLen;
              for (let c = 0; c < stars.length; c++) {
                if (c === a || c === b) continue;
                const t = ((stars[c].x - stars[a].x) * vx + (stars[c].y - stars[a].y) * vy) / (segLen * segLen);
                if (t <= 0.08 || t >= 0.92) continue;
                const signedDist = (stars[c].x - stars[a].x) * nx + (stars[c].y - stars[a].y) * ny;
                const absDist = Math.abs(signedDist);
                if (absDist < 34) {
                  const sign = signedDist >= 0 ? 1 : -1;
                  const push = (34 - absDist) * 0.26;
                  fx[c] += nx * sign * push;
                  fy[c] += ny * sign * push;
                }
              }
            }
          }
        }
        for (let i = 0; i < stars.length; i++) {
          stars[i].x = Math.max(minX, Math.min(maxX, stars[i].x + fx[i]));
          stars[i].y = Math.max(minY, Math.min(maxY, stars[i].y + fy[i]));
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
      schemaVersion: 2,
      playerTrisCount: 0,
      playerDoubleStrikeCount: 0,
      assimilatedCount: 0,
      microGoal: config.microGoal ? Object.assign({}, config.microGoal) : null,
      microGoalCompleted: false,
      microGoalStardustReward: 0,
      starRating: 0,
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

    if (state.mode === 'streak') {
      const mg = state.microGoal || (state.config && state.config.microGoal) || null;
      const p1 = state.scores[1] || 0;
      const p2 = state.scores[2] || 0;
      const margin = p1 - p2;
      let mgDone = false;
      if (mg) {
        if (mg.type === 'double_strike') {
          mgDone = (state.playerDoubleStrikeCount || 0) >= (mg.target || 1);
        } else if (mg.type === 'lead_margin') {
          mgDone = state.winner === 1 && margin >= (mg.target || 3);
        } else if (mg.type === 'assimilate') {
          mgDone = (state.assimilatedCount || 0) >= (mg.target || 1);
        }
      }
      state.microGoalCompleted = mgDone;
      state.microGoalStardustReward = mgDone && mg ? (mg.stardustReward || 2) : 0;
      let starsEarned = 0;
      if (state.winner === 1) {
        starsEarned = 1;
        if (margin >= 3) starsEarned++;
        if (mgDone) starsEarned++;
      }
      state.starRating = starsEarned;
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

        if (seat === 1 && claimedTriangles.length >= 2) {
          state.playerDoubleStrikeCount = (state.playerDoubleStrikeCount || 0) + 1;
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

  // --- Adaptive 4-Tier AI Decision Engine (< 30ms budget) ---
  function shareEdgeFast(t1, t2) {
    let c = 0;
    const a2 = t2.a, b2 = t2.b, c2 = t2.c;
    if (t1.a === a2 || t1.a === b2 || t1.a === c2) c++;
    if (t1.b === a2 || t1.b === b2 || t1.b === c2) c++;
    if (t1.c === a2 || t1.c === b2 || t1.c === c2) c++;
    return c === 2;
  }

  function findNewTrianglesFast(stars, adj, n, u, v) {
    const res = [];
    const A = stars[u];
    const B = stars[v];
    const rowU = u * n;
    const rowV = v * n;

    for (let k = 0; k < n; k++) {
      if (k === u || k === v) continue;
      if (!adj[rowU + k] || !adj[rowV + k]) continue;
      const C = stars[k];
      let hasInside = false;
      for (let m = 0; m < n; m++) {
        if (m === u || m === v || m === k) continue;
        if (pointInTri(stars[m], A, B, C)) {
          hasInside = true;
          break;
        }
      }
      if (hasInside) continue;

      const hasGold = Boolean(A.golden || B.golden || C.golden);
      const hasVoid = Boolean(A.void || B.void || C.void);
      const hasTwin = Boolean((A.twin && !A.twinUsed) || (B.twin && !B.twinUsed) || (C.twin && !C.twinUsed));
      let pulsarCount = 0;
      if (A.pulsar && !A.pulsarUsed) pulsarCount++;
      if (B.pulsar && !B.pulsarUsed) pulsarCount++;
      if (C.pulsar && !C.pulsarUsed) pulsarCount++;

      res.push({
        a: u,
        b: v,
        c: k,
        points: hasGold ? 2 : 1,
        hasGold,
        hasVoid,
        hasTwin,
        pulsarCount
      });
    }
    return res;
  }

  function evalAssimilationFast(triangles, newTris, actingSeat, threshold) {
    if (!newTris || newTris.length === 0 || !triangles || triangles.length === 0) {
      return { swing: 0, flippedCount: 0, nearSetup: 0 };
    }
    let swing = 0;
    let flippedCount = 0;
    let nearSetup = 0;
    for (let i = 0; i < triangles.length; i++) {
      const opp = triangles[i];
      if (opp.owner === actingSeat) continue;
      let adjNew = 0;
      for (let j = 0; j < newTris.length; j++) {
        if (shareEdgeFast(opp, newTris[j])) adjNew++;
      }
      if (adjNew === 0) continue;
      let adjOld = 0;
      for (let j = 0; j < triangles.length; j++) {
        if (triangles[j].owner === actingSeat && shareEdgeFast(opp, triangles[j])) adjOld++;
      }
      if (adjOld + adjNew >= threshold) {
        swing += opp.points * 2;
        flippedCount++;
      } else if (threshold >= 2 && adjOld === 0 && adjNew === 1) {
        nearSetup += opp.points;
      }
    }
    return { swing, flippedCount, nearSetup };
  }

  function buildNextTrianglesFast(triangles, newTris, actingSeat, threshold) {
    if (!newTris || newTris.length === 0) return triangles;
    const next = new Array(triangles.length + newTris.length);
    for (let i = 0; i < triangles.length; i++) next[i] = triangles[i];
    for (let j = 0; j < newTris.length; j++) {
      const nt = newTris[j];
      next[triangles.length + j] = { a: nt.a, b: nt.b, c: nt.c, owner: actingSeat, points: nt.points };
    }
    for (let i = 0; i < triangles.length; i++) {
      const opp = next[i];
      if (opp.owner === actingSeat) continue;
      let adjMine = 0;
      for (let j = 0; j < next.length; j++) {
        if (next[j].owner === actingSeat && shareEdgeFast(opp, next[j])) adjMine++;
      }
      if (adjMine >= threshold) {
        next[i] = { a: opp.a, b: opp.b, c: opp.c, owner: actingSeat, points: opp.points };
      }
    }
    return next;
  }

  function filterMovesAfterEdge(stars, moves, u, v) {
    const A = stars[u];
    const B = stars[v];
    const out = [];
    for (let i = 0; i < moves.length; i++) {
      const m = moves[i];
      const a = m[0], b = m[1];
      if (a === u && b === v) continue;
      if (a !== u && a !== v && b !== u && b !== v) {
        if (segIntersect(A, B, stars[a], stars[b])) continue;
      }
      out.push(m);
    }
    return out;
  }

  function resolveAiProfile(state, skill) {
    const isExplicitSkill = typeof skill === 'number' && !Number.isNaN(skill);
    if (!isExplicitSkill && state.config && state.config.aiProfile) {
      return state.config.aiProfile;
    }

    let effectiveSkill = skill;
    if (!isExplicitSkill) {
      const seatInfo = Array.isArray(state.seats) ? state.seats.find(s => s && s.seat === state.turn) : null;
      effectiveSkill = seatInfo && typeof seatInfo.aiLevel === 'number' && seatInfo.aiLevel > 0
        ? seatInfo.aiLevel
        : (state.config && typeof state.config.aiLevel === 'number' ? state.config.aiLevel : 0.8);
    }
    effectiveSkill = Math.max(0, Math.min(1, effectiveSkill));

    const cfgTier = (!isExplicitSkill && state.config && typeof state.config.aiTier === 'number')
      ? state.config.aiTier
      : 0;

    if (cfgTier >= 5) {
      return {
        tier: 5, beamWidth: 18, minimaxWidth: 14, useBridgeLookahead: true, useEndgamePressure: true,
        minimaxWeight: 1.5, feedPenaltyWeight: 26.0, assimWeight: 1.9, blockWeight: 2.3, flawRate: 0.0, tieEpsilon: 0.0, exactEndgameLimit: 8
      };
    }
    if (cfgTier === 4 || effectiveSkill >= 0.96) {
      return {
        tier: 4, beamWidth: 16, minimaxWidth: 12, useBridgeLookahead: true, useEndgamePressure: true,
        minimaxWeight: 1.35, feedPenaltyWeight: 24.5, assimWeight: 1.8, blockWeight: 2.1, flawRate: 0.0, tieEpsilon: 0.03, exactEndgameLimit: 7
      };
    }
    if (cfgTier === 3 || effectiveSkill >= 0.86) {
      return {
        tier: 3, beamWidth: 14, minimaxWidth: 10, useBridgeLookahead: true, useEndgamePressure: true,
        minimaxWeight: 1.15, feedPenaltyWeight: 22.0, assimWeight: 1.6, blockWeight: 1.85, flawRate: 0.0, tieEpsilon: 0.08, exactEndgameLimit: 5
      };
    }
    if (cfgTier === 2 || effectiveSkill >= 0.72) {
      return {
        tier: 2, beamWidth: 0, minimaxWidth: 0, useBridgeLookahead: true, useEndgamePressure: false,
        minimaxWeight: 0, feedPenaltyWeight: 14.5, assimWeight: 1.15, blockWeight: 1.1, flawRate: 0.0, tieEpsilon: 0.45
      };
    }
    if (cfgTier === 1 || effectiveSkill >= 0.45) {
      return {
        tier: 1, beamWidth: 0, minimaxWidth: 0, useBridgeLookahead: false, useEndgamePressure: false,
        minimaxWeight: 0, feedPenaltyWeight: 9.5, assimWeight: 1.0, blockWeight: 0.45, flawRate: 0.15, tieEpsilon: 0.75
      };
    }
    return {
      tier: 0, beamWidth: 0, minimaxWidth: 0, useBridgeLookahead: false, useEndgamePressure: false,
      minimaxWeight: 0, feedPenaltyWeight: 3.0 * effectiveSkill, assimWeight: 0.5, blockWeight: 0.1,
      flawRate: Math.max(0, 0.5 - effectiveSkill), tieEpsilon: 2.5
    };
  }

  function evalOpponentBestReply(stars, adj, validMoves, triangles, oppSeat, threshold, n) {
    let best1 = 0;
    let best2 = 0;
    let best3 = 0;
    for (let i = 0; i < validMoves.length; i++) {
      const u = validMoves[i][0];
      const v = validMoves[i][1];
      const tris = findNewTrianglesFast(stars, adj, n, u, v);
      if (tris.length === 0) continue;

      let pts = 0;
      let hasVoid = false;
      let bonusSteps = 0;
      for (let t = 0; t < tris.length; t++) {
        pts += tris[t].points;
        if (tris[t].hasVoid) hasVoid = true;
        bonusSteps += tris[t].pulsarCount;
      }
      const comboBonus = tris.length >= 2 ? (tris.length - 1) : 0;
      const assim = evalAssimilationFast(triangles, tris, oppSeat, threshold);
      const val = pts + comboBonus + assim.swing + (hasVoid ? 2.0 : 0) + (bonusSteps > 0 ? 1.8 : 0);

      if (val > best1) {
        best3 = best2;
        best2 = best1;
        best1 = val;
      } else if (val > best2) {
        best3 = best2;
        best2 = val;
      } else if (val > best3) {
        best3 = val;
      }
    }
    return best1 + 0.52 * best2 + 0.22 * best3;
  }

  function solveEndgameExact(stars, adj, moves, triangles, curSeat, oppSeat, stepsLeft, threshold, n, maxNodes) {
    let nodes = 0;
    const AVG_NEXT_STEPS = 3;

    function negamax(cAdj, cMoves, cTris, actor, other, sLeft, alpha, beta) {
      if (cMoves.length === 0) return 0;
      if (++nodes > maxNodes) return 0;

      // Order scoring moves first for aggressive alpha-beta pruning
      const scored = new Array(cMoves.length);
      for (let i = 0; i < cMoves.length; i++) {
        const u = cMoves[i][0], v = cMoves[i][1];
        const newTris = findNewTrianglesFast(stars, cAdj, n, u, v);
        let pts = 0;
        let bonusSteps = 0;
        let hasVoid = false;
        for (let t = 0; t < newTris.length; t++) {
          pts += newTris[t].points;
          bonusSteps += newTris[t].pulsarCount;
          if (newTris[t].hasVoid) hasVoid = true;
        }
        const assim = newTris.length > 0 ? evalAssimilationFast(cTris, newTris, actor, threshold) : { swing: 0 };
        const gain = pts + (newTris.length >= 2 ? (newTris.length - 1) : 0) + assim.swing + (hasVoid ? 1.5 : 0);
        scored[i] = { u, v, newTris, gain, bonusSteps };
      }
      scored.sort((a, b) => b.gain - a.gain);

      let bestVal = -1e9;
      for (let i = 0; i < scored.length; i++) {
        const mv = scored[i];
        cAdj[mv.u * n + mv.v] = 1;
        cAdj[mv.v * n + mv.u] = 1;
        const nextMoves = filterMovesAfterEdge(stars, cMoves, mv.u, mv.v);
        const nextTris = mv.newTris.length > 0
          ? buildNextTrianglesFast(cTris, mv.newTris, actor, threshold)
          : cTris;
        const nextSteps = sLeft - 1 + mv.bonusSteps;

        let val;
        if (nextMoves.length === 0) {
          val = mv.gain;
        } else if (nextSteps >= 1) {
          val = mv.gain + negamax(cAdj, nextMoves, nextTris, actor, other, nextSteps, alpha - mv.gain, beta - mv.gain);
        } else {
          val = mv.gain - negamax(cAdj, nextMoves, nextTris, other, actor, AVG_NEXT_STEPS, -beta + mv.gain, -alpha + mv.gain);
        }

        cAdj[mv.u * n + mv.v] = 0;
        cAdj[mv.v * n + mv.u] = 0;

        if (val > bestVal) bestVal = val;
        if (val > alpha) alpha = val;
        if (alpha >= beta || nodes > maxNodes) break;
      }
      return bestVal;
    }

    let bestMove = null;
    let bestScore = -1e9;
    let alpha = -1e9;
    const beta = 1e9;

    // Order root moves
    const rootScored = moves.map(m => {
      const nt = findNewTrianglesFast(stars, adj, n, m[0], m[1]);
      let pts = 0, bonusSteps = 0, hasVoid = false;
      for (let t = 0; t < nt.length; t++) {
        pts += nt[t].points;
        bonusSteps += nt[t].pulsarCount;
        if (nt[t].hasVoid) hasVoid = true;
      }
      const assim = nt.length > 0 ? evalAssimilationFast(triangles, nt, curSeat, threshold) : { swing: 0 };
      return { u: m[0], v: m[1], newTris: nt, gain: pts + (nt.length >= 2 ? (nt.length - 1) : 0) + assim.swing + (hasVoid ? 1.5 : 0), bonusSteps };
    });
    rootScored.sort((a, b) => b.gain - a.gain);

    for (let i = 0; i < rootScored.length; i++) {
      const mv = rootScored[i];
      adj[mv.u * n + mv.v] = 1;
      adj[mv.v * n + mv.u] = 1;
      const nextMoves = filterMovesAfterEdge(stars, moves, mv.u, mv.v);
      const nextTris = mv.newTris.length > 0
        ? buildNextTrianglesFast(triangles, mv.newTris, curSeat, threshold)
        : triangles;
      const nextSteps = stepsLeft - 1 + mv.bonusSteps;

      let val;
      if (nextMoves.length === 0) {
        val = mv.gain;
      } else if (nextSteps >= 1) {
        val = mv.gain + negamax(adj, nextMoves, nextTris, curSeat, oppSeat, nextSteps, alpha - mv.gain, beta - mv.gain);
      } else {
        val = mv.gain - negamax(adj, nextMoves, nextTris, oppSeat, curSeat, AVG_NEXT_STEPS, -beta + mv.gain, -alpha + mv.gain);
      }

      adj[mv.u * n + mv.v] = 0;
      adj[mv.v * n + mv.u] = 0;

      if (val > bestScore) {
        bestScore = val;
        bestMove = { type: 'edge', a: mv.u, b: mv.v };
      }
      if (val > alpha) alpha = val;
      if (nodes > maxNodes) break;
    }
    return bestMove;
  }

  function chooseBestMove(state, skill) {
    if (!state || state.phase === 'ended') return null;
    const moves = getAllValidMoves(state);
    if (moves.length === 0) return null;

    const profile = resolveAiProfile(state, skill);
    const stars = state.stars;
    const n = stars.length;
    const seat = state.turn;
    const oppSeat = seat === 1 ? 2 : 1;
    const threshold = (state.config && typeof state.config.assimilateThreshold === 'number')
      ? state.config.assimilateThreshold
      : 2;

    const aiSeed = (
      state.seed ^
      Math.imul(state.edges.length + 1, 0x9e3779b9) ^
      Math.imul(state.stepsLeft + 1, 0x85ebca6b) ^
      Math.imul(state.turn, 0xc2b2ae35)
    ) >>> 0;
    const rng = mulberry32(aiSeed);

    if (moves.length === 1) {
      return { type: 'edge', a: moves[0][0], b: moves[0][1] };
    }

    // Build fast O(1) adjacency and current valid-move matrices
    const adj = new Uint8Array(n * n);
    for (let i = 0; i < state.edges.length; i++) {
      const e = state.edges[i];
      adj[e.a * n + e.b] = 1;
      adj[e.b * n + e.a] = 1;
    }
    const validMat = new Uint8Array(n * n);
    for (let i = 0; i < moves.length; i++) {
      const u = moves[i][0], v = moves[i][1];
      validMat[u * n + v] = 1;
      validMat[v * n + u] = 1;
    }

    // Precompute opponent immediate/assimilation threat edges for blocking & interception
    const oppThreats = [];
    const oppThreatByIdx = new Float64Array(moves.length);
    if (profile.blockWeight > 0) {
      for (let i = 0; i < moves.length; i++) {
        const u = moves[i][0], v = moves[i][1];
        const oTris = findNewTrianglesFast(stars, adj, n, u, v);
        if (oTris.length === 0) continue;
        let pts = 0;
        let hasVoid = false;
        let pulsarCnt = 0;
        for (let t = 0; t < oTris.length; t++) {
          pts += oTris[t].points;
          if (oTris[t].hasVoid) hasVoid = true;
          pulsarCnt += oTris[t].pulsarCount;
        }
        const oAssim = evalAssimilationFast(state.triangles, oTris, oppSeat, threshold);
        const threatVal = pts + (oTris.length >= 2 ? (oTris.length - 1) : 0) + oAssim.swing + (hasVoid ? 1.5 : 0) + (pulsarCnt > 0 ? 1.2 : 0);
        oppThreatByIdx[i] = threatVal;
        if (threatVal >= 1.5) {
          oppThreats.push({ u, v, val: threatVal });
        }
      }
      if (oppThreats.length > 8) {
        oppThreats.sort((a, b) => b.val - a.val);
        oppThreats.length = 8;
      }
    }

    // Core 1-ply evaluator reusable for both step 1 and step 2 of beam search
    function evaluateSingleMove(curAdj, curValidMat, curMoves, curTriangles, curStepsLeft, curTurnCombo, u, v, threatSelfVal, checkThreats, isStep2) {
      const tris = findNewTrianglesFast(stars, curAdj, n, u, v);
      let triPts = 0;
      let bonusSteps = 0;
      let hasVoid = false;
      let hasTwin = false;
      for (let t = 0; t < tris.length; t++) {
        triPts += tris[t].points;
        bonusSteps += tris[t].pulsarCount;
        if (tris[t].hasVoid) hasVoid = true;
        if (tris[t].hasTwin) hasTwin = true;
      }

      const nextTurnCombo = curTurnCombo + tris.length;
      let comboBonus = 0;
      if (tris.length > 0 && nextTurnCombo >= 2) {
        comboBonus = Math.min(tris.length, nextTurnCombo - 1);
      }

      const assim = evalAssimilationFast(curTriangles, tris, seat, threshold);
      const voidSwing = hasVoid ? 1.8 : 0;
      const twinBonus = hasTwin ? 1.2 : 0;
      const multiTriExtra = tris.length >= 2 ? (tris.length - 1) * 1.6 : 0;
      const pulsarBonus = bonusSteps > 0 ? bonusSteps * (profile.tier >= 3 ? 10.5 : 5.5) : 0;

      const immediateNetPts = triPts + comboBonus + assim.swing * profile.assimWeight + voidSwing + twinBonus + multiTriExtra;
      let nebulaConnectBonus = 0;
      if (profile.tier >= 3 && tris.length > 0 && state.config && state.config.nebulaBonus > 0) {
        for (let t = 0; t < tris.length; t++) {
          let touchesMine = false;
          let touchesOpp = false;
          for (let i = 0; i < curTriangles.length; i++) {
            if (shareEdgeFast(curTriangles[i], tris[t])) {
              if (curTriangles[i].owner === seat) touchesMine = true;
              else touchesOpp = true;
            }
          }
          if (touchesMine) nebulaConnectBonus += 5.2;
          if (touchesOpp) nebulaConnectBonus += 2.4;
        }
      }
      const nearSetupW = profile.tier >= 3 ? 4.8 : 2.6;
      const immediateScore = immediateNetPts * 14.0 + pulsarBonus + nebulaConnectBonus + assim.nearSetup * nearSetupW * profile.assimWeight;

      const stepsAfter = curStepsLeft - 1 + bonusSteps;

      // Temporarily add (u, v) to curAdj to inspect newly created 1-edge closing mouths
      const rowU = u * n;
      const rowV = v * n;
      curAdj[rowU + v] = 1;
      curAdj[rowV + u] = 1;

      const nextTriangles = tris.length > 0
        ? buildNextTrianglesFast(curTriangles, tris, seat, threshold)
        : curTriangles;

      let totalFeedPts = 0;
      let maxSingleFeed = 0;
      let isFatalFeed = false;
      let bestBridgeVal = 0;
      let secondBridgeVal = 0;
      let mouthCount = 0;
      const seenMouths = [];

      for (let k = 0; k < n; k++) {
        if (k === u || k === v) continue;
        // Mouth candidate 1: (u, k) if (v, k) already exists and (u, k) is valid
        if (curAdj[rowV + k] && curValidMat[rowU + k]) {
          const fa = u < k ? u : k;
          const fb = u < k ? k : u;
          const key = fa * n + fb;
          if (seenMouths.indexOf(key) === -1) {
            seenMouths.push(key);
            const follow = findNewTrianglesFast(stars, curAdj, n, fa, fb);
            if (follow.length > 0) {
              mouthCount++;
              let fPts = 0;
              let fVoid = false;
              let fPulsar = 0;
              for (let t = 0; t < follow.length; t++) {
                fPts += follow[t].points;
                if (follow[t].hasVoid) fVoid = true;
                fPulsar += follow[t].pulsarCount;
              }
              const fCombo = follow.length >= 2 ? (follow.length - 1) : 0;
              if (stepsAfter >= 1) {
                const myAssim = evalAssimilationFast(nextTriangles, follow, seat, threshold);
                const bVal = fPts + fCombo + myAssim.swing * profile.assimWeight + (fVoid ? 1.5 : 0) + (fPulsar > 0 ? 1.5 : 0);
                if (bVal > bestBridgeVal) {
                  secondBridgeVal = bestBridgeVal;
                  bestBridgeVal = bVal;
                } else if (bVal > secondBridgeVal) {
                  secondBridgeVal = bVal;
                }
              } else {
                const oppAssim = evalAssimilationFast(nextTriangles, follow, oppSeat, threshold);
                const fVal = fPts + fCombo + oppAssim.swing + (fVoid ? 1.6 : 0) + (fPulsar > 0 ? 1.3 : 0);
                totalFeedPts += fVal;
                if (fVal > maxSingleFeed) maxSingleFeed = fVal;
                if (follow.length >= 2 || oppAssim.swing > 0 || fPts >= 2) isFatalFeed = true;
              }
            }
          }
        }
        // Mouth candidate 2: (v, k) if (u, k) already exists and (v, k) is valid
        if (curAdj[rowU + k] && curValidMat[rowV + k]) {
          const fa = v < k ? v : k;
          const fb = v < k ? k : v;
          const key = fa * n + fb;
          if (seenMouths.indexOf(key) === -1) {
            seenMouths.push(key);
            const follow = findNewTrianglesFast(stars, curAdj, n, fa, fb);
            if (follow.length > 0) {
              mouthCount++;
              let fPts = 0;
              let fVoid = false;
              let fPulsar = 0;
              for (let t = 0; t < follow.length; t++) {
                fPts += follow[t].points;
                if (follow[t].hasVoid) fVoid = true;
                fPulsar += follow[t].pulsarCount;
              }
              const fCombo = follow.length >= 2 ? (follow.length - 1) : 0;
              if (stepsAfter >= 1) {
                const myAssim = evalAssimilationFast(nextTriangles, follow, seat, threshold);
                const bVal = fPts + fCombo + myAssim.swing * profile.assimWeight + (fVoid ? 1.5 : 0) + (fPulsar > 0 ? 1.5 : 0);
                if (bVal > bestBridgeVal) {
                  secondBridgeVal = bestBridgeVal;
                  bestBridgeVal = bVal;
                } else if (bVal > secondBridgeVal) {
                  secondBridgeVal = bVal;
                }
              } else {
                const oppAssim = evalAssimilationFast(nextTriangles, follow, oppSeat, threshold);
                const fVal = fPts + fCombo + oppAssim.swing + (fVoid ? 1.6 : 0) + (fPulsar > 0 ? 1.3 : 0);
                totalFeedPts += fVal;
                if (fVal > maxSingleFeed) maxSingleFeed = fVal;
                if (follow.length >= 2 || oppAssim.swing > 0 || fPts >= 2) isFatalFeed = true;
              }
            }
          }
        }
      }

      // Restore curAdj
      curAdj[rowU + v] = 0;
      curAdj[rowV + u] = 0;

      // Residual feed penalty if a bridge opens more mouths than we have steps left to close
      let residualFeed = 0;
      if (stepsAfter >= 1 && mouthCount > stepsAfter) {
        residualFeed = (mouthCount - stepsAfter) * 1.1;
      }

      let feedPenalty = 0;
      if (stepsAfter === 0 && totalFeedPts > 0) {
        feedPenalty = totalFeedPts * profile.feedPenaltyWeight;
        if (isFatalFeed) {
          feedPenalty += (maxSingleFeed * 6.0 + 8.0);
        }
      } else if (residualFeed > 0) {
        feedPenalty = residualFeed * profile.feedPenaltyWeight * 0.75;
      }

      const bridgeW = typeof profile.bridgeWeight === 'number' ? profile.bridgeWeight : 5.0;
      const step2Discount = isStep2 ? 0.35 : 1.0;
      const forkBridgeVal = (stepsAfter >= 2 && secondBridgeVal > 0)
        ? (bestBridgeVal + 0.65 * secondBridgeVal)
        : bestBridgeVal;
      const bridgeBonus = (stepsAfter >= 1 && profile.useBridgeLookahead)
        ? forkBridgeVal * bridgeW * step2Discount
        : 0;

      // Blocking / interception bonus
      let blockBonus = 0;
      if (profile.blockWeight > 0) {
        if (threatSelfVal > 0) {
          blockBonus += threatSelfVal * profile.blockWeight * 2.2;
        }
        if (checkThreats && oppThreats.length > 0) {
          const A = stars[u], B = stars[v];
          for (let ti = 0; ti < oppThreats.length; ti++) {
            const th = oppThreats[ti];
            if (th.u === u || th.u === v || th.v === u || th.v === v) continue;
            if (segIntersect(A, B, stars[th.u], stars[th.v])) {
              blockBonus += th.val * profile.blockWeight * 3.8;
            }
          }
        }
      }

      // Endgame & board-control pressure for Tier 3+ on quiet safe moves:
      // prefer moves that cut more opponent lines and avoid leaving high-value stars exposed
      let endgameBonus = 0;
      if (profile.useEndgamePressure && tris.length === 0 && totalFeedPts === 0 && stepsAfter === 0) {
        const A = stars[u], B = stars[v];
        let crossed = 0;
        for (let mi = 0; mi < curMoves.length; mi++) {
          const m = curMoves[mi];
          if (m[0] === u || m[0] === v || m[1] === u || m[1] === v) continue;
          if (segIntersect(A, B, stars[m[0]], stars[m[1]])) crossed++;
        }
        endgameBonus = Math.min(crossed, 8) * (profile.tier >= 4 ? 1.15 : 0.8);
      }

      const score = immediateScore + bridgeBonus + blockBonus + endgameBonus - feedPenalty;
      return {
        u,
        v,
        score,
        feedPenalty,
        immediateScore,
        immediatePts: triPts + assim.swing,
        tris,
        bonusSteps,
        stepsAfter,
        nextTurnCombo,
        nextTriangles,
        totalFeedPts,
        isFatalFeed,
        bestBridgeVal,
        blockBonus,
        endgameBonus
      };
    }

    // Step 1: Evaluate all valid moves with fast 1-ply heuristic
    const evaluated = new Array(moves.length);
    for (let i = 0; i < moves.length; i++) {
      const u = moves[i][0], v = moves[i][1];
      evaluated[i] = evaluateSingleMove(
        adj, validMat, moves, state.triangles, state.stepsLeft, state.turnCombo || 0,
        u, v, oppThreatByIdx[i], true, false
      );
    }

    // Step 1.5: Exact endgame alpha-beta solver when remaining legal edges are within tier budget
    // (skip exact solver if we are on last step with no scoring move and can safely bank instead)
    const exactLimit = typeof profile.exactEndgameLimit === 'number' ? profile.exactEndgameLimit : 0;
    if (exactLimit > 0 && moves.length <= exactLimit) {
      let hasAnyImmediate = false;
      for (let i = 0; i < evaluated.length; i++) {
        if (evaluated[i].immediatePts > 0) { hasAnyImmediate = true; break; }
      }
      const canBankNow = Boolean(
        state.config && state.config.allowBank && profile.tier >= 2 &&
        state.stepsLeft === 1 && ((state.banked && state.banked[seat]) || 0) < 1
      );
      if (hasAnyImmediate || !canBankNow) {
        const exactMove = solveEndgameExact(stars, adj, moves, state.triangles, seat, oppSeat, state.stepsLeft || 1, threshold, n, 1400);
        if (exactMove) return exactMove;
      }
    }

    // Step 2: 2-step (and 3-step for Tier 3+) beam search when stepsLeft >= 2
    let activeCandidates = evaluated;
    if (profile.beamWidth > 0 && state.stepsLeft >= 2 && moves.length >= 2) {
      activeCandidates.sort((a, b) => b.score - a.score);
      const beamCount = Math.min(profile.beamWidth, activeCandidates.length);
      activeCandidates = activeCandidates.slice(0, beamCount);
      const step3Width = profile.tier >= 5 ? 6 : profile.tier >= 4 ? 5 : profile.tier >= 3 ? 4 : 0;

      for (let bi = 0; bi < beamCount; bi++) {
        const cand = activeCandidates[bi];
        const nextMoves = filterMovesAfterEdge(stars, moves, cand.u, cand.v);
        if (nextMoves.length === 0) {
          cand.score = cand.immediateScore + 4.0;
          cand._postMoves = nextMoves;
          cand._postAdj = null;
          cand._postTriangles = cand.nextTriangles;
          continue;
        }

        const nextAdj = new Uint8Array(adj);
        nextAdj[cand.u * n + cand.v] = 1;
        nextAdj[cand.v * n + cand.u] = 1;

        const nextValidMat = new Uint8Array(n * n);
        for (let mi = 0; mi < nextMoves.length; mi++) {
          const a = nextMoves[mi][0], b = nextMoves[mi][1];
          nextValidMat[a * n + b] = 1;
          nextValidMat[b * n + a] = 1;
        }

        const step2List = [];
        let bestStep2 = null;
        for (let mi = 0; mi < nextMoves.length; mi++) {
          const m2 = nextMoves[mi];
          const ev2 = evaluateSingleMove(
            nextAdj, nextValidMat, nextMoves, cand.nextTriangles,
            cand.stepsAfter, cand.nextTurnCombo, m2[0], m2[1], 0, false, true
          );
          if (step3Width > 0 && cand.stepsAfter >= 2) {
            step2List.push(ev2);
          }
          if (!bestStep2 || ev2.score > bestStep2.score) {
            bestStep2 = ev2;
          }
        }

        // Step 2b: 3rd-step lookahead for Tier 3+ when we still have steps left after step 2
        if (step3Width > 0 && cand.stepsAfter >= 2 && step2List.length > 0 && bi < (profile.tier >= 4 ? 8 : 7)) {
          step2List.sort((a, b) => b.score - a.score);
          const s3Limit = Math.min(step3Width, step2List.length);
          let best23Score = -Infinity;
          let best2For3 = bestStep2;
          let best3 = null;
          let best3Adj = null;
          let best3Moves = null;

          for (let s2i = 0; s2i < s3Limit; s2i++) {
            const ev2 = step2List[s2i];
            const moves3 = filterMovesAfterEdge(stars, nextMoves, ev2.u, ev2.v);
            if (moves3.length === 0) {
              const sc = ev2.immediateScore + 4.0;
              if (sc > best23Score) {
                best23Score = sc;
                best2For3 = ev2;
                best3 = null;
              }
              continue;
            }
            const adj3 = new Uint8Array(nextAdj);
            adj3[ev2.u * n + ev2.v] = 1;
            adj3[ev2.v * n + ev2.u] = 1;
            const vm3 = new Uint8Array(n * n);
            for (let k3 = 0; k3 < moves3.length; k3++) {
              vm3[moves3[k3][0] * n + moves3[k3][1]] = 1;
              vm3[moves3[k3][1] * n + moves3[k3][0]] = 1;
            }
            let top3 = null;
            for (let k3 = 0; k3 < moves3.length; k3++) {
              const m3 = moves3[k3];
              const ev3 = evaluateSingleMove(
                adj3, vm3, moves3, ev2.nextTriangles,
                ev2.stepsAfter, ev2.nextTurnCombo, m3[0], m3[1], 0, false, true
              );
              if (!top3 || ev3.score > top3.score) top3 = ev3;
            }
            const combined23 = ev2.immediateScore + (top3 ? 0.92 * top3.score : 0) + ev2.blockBonus * 0.4;
            if (combined23 > best23Score) {
              best23Score = combined23;
              best2For3 = ev2;
              best3 = top3;
              best3Adj = adj3;
              best3Moves = moves3;
            }
          }
          if (best2For3) {
            cand.score = cand.immediateScore + 0.95 * best23Score + cand.blockBonus * 0.55;
            cand._bestStep2 = best2For3;
            cand._bestStep3 = best3;
            cand._postAdj = nextAdj;
            cand._postMoves = nextMoves;
            cand._postAdj3 = best3Adj;
            cand._postMoves3 = best3Moves;
            continue;
          }
        }

        if (bestStep2) {
          cand.score = cand.immediateScore + 0.94 * bestStep2.score + cand.blockBonus * 0.55;
          cand._bestStep2 = bestStep2;
          cand._postAdj = nextAdj;
          cand._postMoves = nextMoves;
        }
      }
    }

    // Step 3: Minimax opponent reply penalty on top K candidates (supports 1-step, 2-step, and 3-step turn endings)
    if (profile.minimaxWeight > 0 && profile.minimaxWidth > 0) {
      activeCandidates.sort((a, b) => b.score - a.score);
      const mmCount = Math.min(profile.minimaxWidth, activeCandidates.length);
      activeCandidates = activeCandidates.slice(0, mmCount);

      for (let mi = 0; mi < mmCount; mi++) {
        const cand = activeCandidates[mi];
        let postAdj = null;
        let postMoves = null;
        let postTriangles = null;
        let baseNetScore = 0;
        let baseFeed = 0;
        let endBonus = 0;
        let turnPassesToOpp = false;

        if (cand.stepsAfter === 0) {
          postAdj = new Uint8Array(adj);
          postAdj[cand.u * n + cand.v] = 1;
          postAdj[cand.v * n + cand.u] = 1;
          postMoves = filterMovesAfterEdge(stars, moves, cand.u, cand.v);
          postTriangles = cand.nextTriangles;
          baseNetScore = cand.immediateScore + cand.blockBonus;
          baseFeed = cand.feedPenalty || 0;
          endBonus = cand.endgameBonus || 0;
          turnPassesToOpp = true;
        } else if (cand._bestStep2 && cand._bestStep2.stepsAfter === 0 && cand._postAdj && cand._postMoves) {
          const s2 = cand._bestStep2;
          postAdj = new Uint8Array(cand._postAdj);
          postAdj[s2.u * n + s2.v] = 1;
          postAdj[s2.v * n + s2.u] = 1;
          postMoves = filterMovesAfterEdge(stars, cand._postMoves, s2.u, s2.v);
          postTriangles = s2.nextTriangles;
          baseNetScore = cand.immediateScore + 0.94 * (s2.immediateScore + s2.blockBonus) + cand.blockBonus * 0.55;
          baseFeed = 0.94 * (s2.feedPenalty || 0);
          endBonus = 0.94 * (s2.endgameBonus || 0);
          turnPassesToOpp = true;
        } else if (cand._bestStep3 && cand._bestStep3.stepsAfter === 0 && cand._postAdj3 && cand._postMoves3) {
          const s2 = cand._bestStep2;
          const s3 = cand._bestStep3;
          postAdj = new Uint8Array(cand._postAdj3);
          postAdj[s3.u * n + s3.v] = 1;
          postAdj[s3.v * n + s3.u] = 1;
          postMoves = filterMovesAfterEdge(stars, cand._postMoves3, s3.u, s3.v);
          postTriangles = s3.nextTriangles;
          baseNetScore = cand.immediateScore + 0.95 * (s2.immediateScore + 0.92 * (s3.immediateScore + s3.blockBonus) + s2.blockBonus * 0.4) + cand.blockBonus * 0.55;
          baseFeed = 0.87 * (s3.feedPenalty || 0);
          endBonus = 0.87 * (s3.endgameBonus || 0);
          turnPassesToOpp = true;
        }

        if (turnPassesToOpp && postMoves && postMoves.length > 0) {
          const oppBest = evalOpponentBestReply(stars, postAdj, postMoves, postTriangles, oppSeat, threshold, n);
          const oppPenalty = profile.minimaxWeight * oppBest * 14.0;
          cand.score = baseNetScore + endBonus - Math.max(baseFeed, oppPenalty);
        }
      }
    }

    // Sort descending by final score
    activeCandidates.sort((a, b) => b.score - a.score);

    // Bank step when allowed (Tier 2+), on last step, no immediate score, and even best move feeds opponent
    const top = activeCandidates[0];
    if (
      state.config &&
      state.config.allowBank &&
      profile.tier >= 2 &&
      state.stepsLeft === 1 &&
      top.immediatePts === 0 &&
      top.totalFeedPts > 0 &&
      ((state.banked && state.banked[seat]) || 0) < 1
    ) {
      return { type: 'bank' };
    }

    // Tier 1 (and casual Tier 0) mild humanized flaw: ONLY when no scoring move exists, prefer wavering among SAFE edges
    if (profile.flawRate > 0 && top.immediatePts === 0 && rng() < profile.flawRate) {
      const safePool = activeCandidates.filter(c => c.totalFeedPts === 0 && !c.isFatalFeed);
      if (safePool.length >= 2) {
        const poolSize = Math.min(profile.tier === 1 ? 3 : 4, safePool.length);
        const pickIdx = 1 + Math.floor(rng() * (poolSize - 1));
        const chosen = safePool[pickIdx];
        return { type: 'edge', a: chosen.u, b: chosen.v };
      }
    }

    // Local tie-break micro-perturbation: randomize among moves within tieEpsilon of max score
    const eps = profile.tieEpsilon || 0.25;
    let tieCount = 1;
    for (let i = 1; i < activeCandidates.length; i++) {
      if (top.score - activeCandidates[i].score <= eps) {
        tieCount++;
      } else {
        break;
      }
    }
    const chosen = tieCount > 1 ? activeCandidates[Math.floor(rng() * tieCount)] : top;
    return { type: 'edge', a: chosen.u, b: chosen.v };
  }

  return {
    CANONICAL_W,
    CANONICAL_H,
    PLAYER_PALETTE,
    STAGES,
    PRESET_COORDS,
    COUPLE_CONSTELLATIONS,
    MULTI_PRESETS,
    mulberry32,
    hashString,
    computeViewportTransform,
    screenToLogical,
    logicalToScreen,
    createMatchState,
    isValidEdge,
    getEdgeBlockReason,
    getAllValidMoves,
    findNewTriangles,
    computeLargestNebula,
    computeStandings,
    finalizeMatch,
    applyAction,
    chooseBestMove
  };
});
