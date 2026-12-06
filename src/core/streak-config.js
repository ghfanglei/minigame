/**
 * 第三颗星 · The Third Star — Shared Streak Scoring, AI Tiers & Mechanism Config
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarStreakConfig` in browsers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarStreakConfig = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarStreakConfig = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const SCORE_RULES = {
    BASE_TRIANGLE_SCORE: 100,
    ASSIMILATION_SCORE: 50,
    WIN_BASE_BONUS: 500,

    getStageMultiplier: function (stageNum) {
      const s = Math.max(1, Math.floor(Number(stageNum) || 1));
      return 1 + 0.25 * (s - 1);
    },

    calcComboScore: function (comboIndex) {
      const c = Math.max(1, Math.floor(Number(comboIndex) || 1));
      return this.BASE_TRIANGLE_SCORE * c;
    },

    calcWinBonus: function (stageNum) {
      return Math.round(this.WIN_BASE_BONUS * this.getStageMultiplier(stageNum));
    }
  };

  const AI_DIFFICULTY_TIERS = {
    GLIMMER: {
      key: 'glimmer',
      name: '微光',
      thinkDelayMs: 620,
      searchDepth: 1,
      aiLevel: 0.08,
      randomFlawRate: 0.88,
      mechanismCount: 0,
      starCount: 8
    },
    STARLIGHT: {
      key: 'starlight',
      name: '星芒',
      thinkDelayMs: 500,
      searchDepth: 1,
      aiLevel: 0.68,
      randomFlawRate: 0.16,
      mechanismCount: 1,
      starCount: 10
    },
    STAR: {
      key: 'star',
      name: '恒星',
      thinkDelayMs: 420,
      searchDepth: 2,
      aiLevel: 0.92,
      randomFlawRate: 0.02,
      mechanismCount: 2,
      starCount: 13
    },
    NEBULA: {
      key: 'nebula',
      name: '星云',
      thinkDelayMs: 350,
      searchDepth: 3,
      aiLevel: 1.0,
      randomFlawRate: 0.0,
      mechanismCount: 2,
      starCount: 15
    }
  };

  const MECHANISM_LABELS = {
    golden: '曜金双倍星',
    pulsar: '双环脉冲星',
    void: '紫黑噬星点',
    twin: '共鸣双子星',
    burst: '八芒破局星',
    mist: '云雾禁区'
  };

  const GENTLE_ENDINGS = [
    '今晚，你已经点亮了 {stars} 颗星辰。',
    '夜风吹散了星图，但微光已留在掌心。',
    '差一点点就碰到破局星了，明天的星星会更温柔。',
    '这幅画卷很美，好好收下今夜的星尘吧。'
  ];

  const HONOR_TITLES = [
    '摘星先锋',
    '三角魔术师',
    '同化主宰',
    '星轨绘师'
  ];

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

  function pickMechanisms(stage, seed) {
    const rng = mulberry32((seed >>> 0) ^ Math.imul(stage, 0x9e3779b9));
    if (stage <= 2) return [];
    if (stage <= 4) {
      const pool = ['twin', 'burst', 'golden', 'pulsar'];
      return [pool[Math.floor(rng() * pool.length)]];
    }
    if (stage <= 7) {
      const primaryPool = ['void', 'mist', 'twin', 'burst'];
      const secondaryPool = ['golden', 'pulsar', 'twin', 'burst', 'void', 'mist'];
      const first = primaryPool[Math.floor(rng() * primaryPool.length)];
      const count = rng() < 0.65 ? 2 : 1;
      if (count === 1) return [first];
      const rest = secondaryPool.filter(m => m !== first);
      const second = rest[Math.floor(rng() * rest.length)];
      return [first, second];
    }
    const anchorPool = ['void', 'mist'];
    const first = anchorPool[Math.floor(rng() * anchorPool.length)];
    const partnerPool = ['twin', 'burst', 'pulsar', 'golden', 'mist', 'void'].filter(m => m !== first);
    const second = partnerPool[Math.floor(rng() * partnerPool.length)];
    return [first, second];
  }

  function getStageProfile(stageNum, seed) {
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    const sSeed = seed == null ? 1 : (seed >>> 0);

    let tier;
    let starCount;
    if (stage <= 2) {
      tier = AI_DIFFICULTY_TIERS.GLIMMER;
      starCount = stage === 1 ? 8 : 9;
    } else if (stage <= 4) {
      tier = AI_DIFFICULTY_TIERS.STARLIGHT;
      starCount = stage === 3 ? 10 : 11;
    } else if (stage <= 7) {
      tier = AI_DIFFICULTY_TIERS.STAR;
      starCount = 13;
    } else {
      tier = AI_DIFFICULTY_TIERS.NEBULA;
      starCount = 15;
    }

    const mechanisms = pickMechanisms(stage, sSeed);
    const has = function (k) { return mechanisms.indexOf(k) !== -1; };

    return {
      stage: stage,
      key: tier.key,
      name: tier.name,
      thinkDelayMs: tier.thinkDelayMs,
      searchDepth: tier.searchDepth,
      aiLevel: tier.aiLevel,
      randomFlawRate: tier.randomFlawRate,
      mechanismCount: mechanisms.length,
      starCount: starCount,
      mechanisms: mechanisms,
      mechanismLabels: mechanisms.map(function (m) { return MECHANISM_LABELS[m] || m; }),
      goldenCount: has('golden') ? 2 : (stage >= 5 ? 1 : 0),
      pulsarCount: has('pulsar') ? 2 : (stage >= 6 ? 1 : 0),
      voidCount: has('void') ? 2 : 0,
      twinCount: has('twin') ? 2 : 0,
      burstCount: has('burst') ? 2 : 0,
      darkCount: has('mist') ? 1 : 0,
      nebulaBonus: stage >= 6 ? 3 : 0,
      allowReroll: stage >= 2,
      allowBank: stage >= 3
    };
  }

  function rollReplacementSeed(oldSeed, stageNum) {
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    const baseSeed = oldSeed >>> 0;
    const prevKey = getStageProfile(stage, baseSeed).mechanisms.join(',');
    let candidate = (baseSeed + 0x9e3779b9) >>> 0;
    for (let i = 0; i < 64; i++) {
      if (candidate !== baseSeed) {
        const nextKey = getStageProfile(stage, candidate).mechanisms.join(',');
        if (nextKey !== prevKey) return candidate;
      }
      candidate = (Math.imul(candidate ^ (candidate >>> 13), 0x85ebca6b) + i + 1) >>> 0;
    }
    return ((baseSeed + 101) >>> 0) || 1;
  }

  function formatGentleEnding(seed, litStars) {
    const idx = Math.abs((seed >>> 0) % GENTLE_ENDINGS.length);
    return GENTLE_ENDINGS[idx].replace('{stars}', String(Math.max(0, Number(litStars) || 0)));
  }

  return {
    SCORE_RULES: SCORE_RULES,
    AI_DIFFICULTY_TIERS: AI_DIFFICULTY_TIERS,
    MECHANISM_LABELS: MECHANISM_LABELS,
    GENTLE_ENDINGS: GENTLE_ENDINGS,
    HONOR_TITLES: HONOR_TITLES,
    getStageProfile: getStageProfile,
    rollReplacementSeed: rollReplacementSeed,
    formatGentleEnding: formatGentleEnding
  };
});
