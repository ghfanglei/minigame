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
    // 正式连胜第 1 局专用档位：无随机失误、深度 2（对齐原 Tier 3 水平），对外仍属 tier 1（微光 / 小猫头鹰）。
    OPENING: {
      tier: 1,
      key: 'glimmer',
      name: '微光',
      rivalId: 'sleepy_owl',
      thinkDelayMs: 560,
      searchDepth: 2,
      aiDiceMax: 6,
      aiDiceSixAs: 3,
      playerOpeningBoost: true,
      aiLevel: 0.9,
      randomFlawRate: 0.0,
      mechanismCount: 0,
      starCount: 12,
      aiProfile: {
        tier: 3,
        beamWidth: 14,
        minimaxWidth: 12,
        useBridgeLookahead: true,
        bridgeWeight: 7.5,
        useEndgamePressure: true,
        minimaxWeight: 1.0,
        feedPenaltyWeight: 17.0,
        assimWeight: 1.3,
        blockWeight: 1.4,
        flawRate: 0.0,
        tieEpsilon: 0.25
      }
    },
    GLIMMER: {
      tier: 1,
      key: 'glimmer',
      name: '微光',
      rivalId: 'sleepy_owl',
      thinkDelayMs: 620,
      searchDepth: 1,
      aiLevel: 0.65,
      randomFlawRate: 0.15,
      mechanismCount: 0,
      starCount: 8,
      aiProfile: {
        tier: 1,
        beamWidth: 0,
        minimaxWidth: 0,
        useBridgeLookahead: true,
        bridgeWeight: 5.2,
        useEndgamePressure: false,
        minimaxWeight: 0,
        feedPenaltyWeight: 14.0,
        assimWeight: 1.2,
        blockWeight: 0.85,
        flawRate: 0.15,
        tieEpsilon: 0.6
      }
    },
    STARLIGHT: {
      tier: 2,
      key: 'starlight',
      name: '星芒',
      rivalId: 'lost_fox',
      thinkDelayMs: 520,
      searchDepth: 1,
      aiLevel: 0.82,
      randomFlawRate: 0.0,
      mechanismCount: 1,
      starCount: 10,
      aiProfile: {
        tier: 2,
        beamWidth: 0,
        minimaxWidth: 0,
        useBridgeLookahead: true,
        bridgeWeight: 6.5,
        useEndgamePressure: false,
        minimaxWeight: 0,
        feedPenaltyWeight: 16.0,
        assimWeight: 1.25,
        blockWeight: 1.3,
        flawRate: 0.0,
        tieEpsilon: 0.35
      }
    },
    STAR: {
      tier: 3,
      key: 'star',
      name: '恒星',
      rivalId: 'lighthouse_keeper',
      thinkDelayMs: 440,
      searchDepth: 2,
      aiLevel: 0.93,
      randomFlawRate: 0.0,
      mechanismCount: 2,
      starCount: 13,
      aiProfile: {
        tier: 3,
        beamWidth: 14,
        minimaxWidth: 12,
        useBridgeLookahead: true,
        bridgeWeight: 8.2,
        step2Weight: 1.0,
        useEndgamePressure: true,
        minimaxWeight: 1.0,
        feedPenaltyWeight: 22.0,
        feedFatalWeight: 1.5,
        assimWeight: 1.4,
        blockWeight: 1.6,
        bridgeBlockWeight: 1.4,
        threatKeep: 12,
        flawRate: 0.0,
        tieEpsilon: 0.15
      }
    },
    NEBULA: {
      tier: 4,
      key: 'nebula',
      name: '星云',
      rivalId: 'cloud_weaver_cat',
      thinkDelayMs: 380,
      searchDepth: 3,
      aiLevel: 1.0,
      randomFlawRate: 0.0,
      mechanismCount: 2,
      starCount: 15,
      aiProfile: {
        tier: 4,
        beamWidth: 18,
        minimaxWidth: 14,
        useBridgeLookahead: true,
        bridgeWeight: 9.0,
        step2Weight: 1.0,
        useEndgamePressure: true,
        minimaxWeight: 1.3,
        feedPenaltyWeight: 26.0,
        feedFatalWeight: 1.8,
        assimWeight: 1.5,
        blockWeight: 1.8,
        bridgeBlockWeight: 1.7,
        threatKeep: 14,
        flawRate: 0.0,
        tieEpsilon: 0.1
      }
    },
    ZENITH: {
      tier: 5,
      key: 'zenith',
      name: '天穹',
      rivalId: 'cloud_weaver_cat',
      thinkDelayMs: 340,
      searchDepth: 4,
      aiLevel: 1.0,
      randomFlawRate: 0.0,
      mechanismCount: 2,
      starCount: 15,
      aiProfile: {
        tier: 5,
        beamWidth: 18,
        minimaxWidth: 14,
        useBridgeLookahead: true,
        bridgeWeight: 9.0,
        step2Weight: 1.0,
        useEndgamePressure: true,
        minimaxWeight: 1.1,
        feedPenaltyWeight: 28.0,
        feedFatalWeight: 2.0,
        assimWeight: 1.55,
        blockWeight: 1.9,
        bridgeBlockWeight: 1.9,
        threatKeep: 14,
        endgameSolveEdges: 8,
        endgameNodeBudget: 2500,
        flawRate: 0.0,
        tieEpsilon: 0.08
      }
    }
  };

  // 档位编号 -> 档位对象（用于动态难度上调一档）
  const TIER_BY_NUMBER = {
    1: AI_DIFFICULTY_TIERS.GLIMMER,
    2: AI_DIFFICULTY_TIERS.STARLIGHT,
    3: AI_DIFFICULTY_TIERS.STAR,
    4: AI_DIFFICULTY_TIERS.NEBULA,
    5: AI_DIFFICULTY_TIERS.ZENITH
  };
  const MAX_AI_TIER = 5;
  const DYNAMIC_BOOST_WIN_STREAK = 2;

  // 第 1 局可辨认星座轮廓模板列表（坐标在 engine.js 中，由 seed 选择）
  const OPENING_CONSTELLATION_TEMPLATES = ['origami_boat', 'lantern', 'paper_kite'];

  // 单局微目标：完成后给予额外星级与星尘
  const MICRO_GOAL_TYPES = {
    double_strike: { label: '一笔双响', desc: '用同一条连线一次点亮 2 个三角形' },
    lead_finish: { label: '领先收官', desc: '终局领先对手至少 {target} 分' }
  };

  function getMicroGoal(stageNum) {
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    const type = (stage === 1 || stage % 2 === 1) ? 'double_strike' : 'lead_finish';
    const target = type === 'double_strike' ? 1 : 3;
    const meta = MICRO_GOAL_TYPES[type];
    return {
      id: type + '_' + stage,
      type: type,
      target: target,
      label: type === 'double_strike' ? meta.label + ' ' + target + ' 次' : meta.label + ' ' + target + ' 分',
      desc: meta.desc.replace('{target}', String(target)),
      reward: { stars: 1, stardust: 30 + 5 * (stage - 1) }
    };
  }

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

  const STORYBOOK_RIVALS = [
    {
      minStage: 1,
      maxStage: 2,
      id: 'sleepy_owl',
      name: '爱打盹的小猫头鹰',
      winLines: [
        '咕呜…我才眯了一小会儿，你已经把整片星图点亮啦！',
        '翅膀都还没展开呢，你的笔尖可真轻巧呀。'
      ],
      loseLines: [
        '别急别急，打个哈欠歇一会，下一局星星会自己靠过来的。',
        '刚才那几笔已经很温柔啦，今夜的月光记着你的努力呢。'
      ]
    },
    {
      minStage: 3,
      maxStage: 4,
      id: 'lost_fox',
      name: '迷路的小狐狸',
      winLines: [
        '哇！顺着你画出来的三角星路，我一下子就找到回家的方向啦！',
        '尾巴尖都在发光呢，你比森林里的指南针还要准！'
      ],
      loseLines: [
        '迷路也没关系呀，我们一起在星图边坐一会儿再出发吧。',
        '差一点点就围住那颗亮星了，下次我把好路线偷偷留给你。'
      ]
    },
    {
      minStage: 5,
      maxStage: 7,
      id: 'lighthouse_keeper',
      name: '守灯塔的老人',
      winLines: [
        '呵呵，看了几十年星海，很少见到这样沉稳又灵气的笔法。',
        '今晚灯塔不必再转了，你的星图已经照亮整片港湾。'
      ],
      loseLines: [
        '风浪大时偶尔偏航很寻常，收好这盏微光，潮平后再启程。',
        '你已经守住不少星域了，好水手都懂得在雾夜里慢慢来。'
      ]
    },
    {
      minStage: 8,
      maxStage: Infinity,
      id: 'cloud_weaver_cat',
      name: '云端织星猫',
      winLines: [
        '喵呜～连我藏在云缝里的星线都被你织成锦缎了，甘拜下风！',
        '踩着云朵为你鼓掌，这幅星图值得挂在银河最亮的一角。'
      ],
      loseLines: [
        '喵～能走到云端与我共绘星图的旅人可不多，揉揉爪子再试一局吧。',
        '云海里的星线本就爱捉迷藏，你已经摸到它们的脾气啦。'
      ]
    }
  ];

  const CONSTELLATION_NAMES = [
    '折纸船',
    '萤火灯笼',
    '风铃小窗',
    '云朵纸鸢',
    '晚风茶壶',
    '月光贝壳',
    '暖炉松果',
    '星河小伞',
    '蒲公英信',
    '琥珀沙漏',
    '露珠风车',
    '银杏书签'
  ];

  function getRivalProfile(stageNum) {
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    for (let i = 0; i < STORYBOOK_RIVALS.length; i++) {
      const r = STORYBOOK_RIVALS[i];
      if (stage >= r.minStage && stage <= r.maxStage) return r;
    }
    return STORYBOOK_RIVALS[0];
  }

  function formatRivalQuote(stageNum, won, seed) {
    const rival = getRivalProfile(stageNum);
    const pool = won ? rival.winLines : rival.loseLines;
    const idx = Math.abs(((seed == null ? 1 : seed) >>> 0) % pool.length);
    return {
      id: rival.id,
      name: rival.name,
      quote: pool[idx]
    };
  }

  function formatConstellationTitle(seed, date) {
    const idx = Math.abs(((seed == null ? 1 : seed) >>> 0) % CONSTELLATION_NAMES.length);
    const d = date instanceof Date ? date : new Date();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `NO.${mm}${dd} · ${CONSTELLATION_NAMES[idx]}座`;
  }

  function formatGalleryPlaque(date, isNight) {
    const d = date instanceof Date ? date : new Date();
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    const hour = d.getHours();
    let period = '深夜';
    if (hour >= 5 && hour < 11) period = '清晨';
    else if (hour >= 11 && hour < 17) period = '午后';
    else if (hour >= 17 && hour < 21) period = '傍晚';
    const paper = isNight ? '夜纸' : '暖纸';
    return `${yyyy} · ${mm} · ${dd}  ${period}绘于${paper}`;
  }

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

  function getStageProfile(stageNum, seed, opts) {
    const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
    const sSeed = seed == null ? 1 : (seed >>> 0);
    const consecutiveWins = Math.max(0, Math.floor(Number(opts && opts.consecutiveWins) || 0));

    let tier;
    let starCount;
    if (stage === 1) {
      tier = AI_DIFFICULTY_TIERS.OPENING;
      starCount = 12;
    } else if (stage <= 2) {
      tier = AI_DIFFICULTY_TIERS.GLIMMER;
      starCount = 9;
    } else if (stage <= 4) {
      tier = AI_DIFFICULTY_TIERS.STARLIGHT;
      starCount = stage === 3 ? 10 : 11;
    } else if (stage <= 7) {
      tier = AI_DIFFICULTY_TIERS.STAR;
      starCount = 13;
    } else if (stage <= 11) {
      tier = AI_DIFFICULTY_TIERS.NEBULA;
      starCount = 15;
    } else {
      tier = AI_DIFFICULTY_TIERS.ZENITH;
      starCount = 15;
    }

    // 动态难度微调：玩家连续赢下 2 局后，下一局 AI 临时上调一档（上限 Tier 5）
    let dynamicBoost = false;
    let baseTierNo = tier.tier;
    if (stage >= 2 && consecutiveWins >= DYNAMIC_BOOST_WIN_STREAK && tier.tier < MAX_AI_TIER) {
      tier = TIER_BY_NUMBER[tier.tier + 1];
      dynamicBoost = true;
    }

    const mechanisms = pickMechanisms(stage, sSeed);
    const has = function (k) { return mechanisms.indexOf(k) !== -1; };
    const isOpening = stage === 1;

    return {
      stage: stage,
      aiTier: tier.tier,
      baseAiTier: baseTierNo,
      dynamicBoost: dynamicBoost,
      rivalId: tier.rivalId,
      key: tier.key,
      name: tier.name,
      thinkDelayMs: tier.thinkDelayMs,
      searchDepth: tier.searchDepth,
      aiLevel: tier.aiLevel,
      randomFlawRate: tier.randomFlawRate,
      aiProfile: Object.assign({}, tier.aiProfile),
      mechanismCount: mechanisms.length,
      starCount: starCount,
      mechanisms: mechanisms,
      mechanismLabels: mechanisms.map(function (m) { return MECHANISM_LABELS[m] || m; }),
      subtitle: isOpening ? '星座轮廓 · 曜金双倍星 · 脉冲连击星' : null,
      constellationTemplates: isOpening ? OPENING_CONSTELLATION_TEMPLATES.slice() : null,
      microGoal: getMicroGoal(stage),
      aiDiceMax: isOpening ? tier.aiDiceMax : undefined,
      aiDiceSixAs: isOpening ? tier.aiDiceSixAs : undefined,
      playerOpeningBoost: isOpening ? tier.playerOpeningBoost : undefined,
      goldenCount: isOpening ? 1 : (has('golden') ? 2 : (stage >= 5 ? 1 : 0)),
      pulsarCount: isOpening ? 1 : (has('pulsar') ? 2 : (stage >= 6 ? 1 : 0)),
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
    MAX_AI_TIER: MAX_AI_TIER,
    DYNAMIC_BOOST_WIN_STREAK: DYNAMIC_BOOST_WIN_STREAK,
    MICRO_GOAL_TYPES: MICRO_GOAL_TYPES,
    getMicroGoal: getMicroGoal,
    MECHANISM_LABELS: MECHANISM_LABELS,
    GENTLE_ENDINGS: GENTLE_ENDINGS,
    HONOR_TITLES: HONOR_TITLES,
    STORYBOOK_RIVALS: STORYBOOK_RIVALS,
    CONSTELLATION_NAMES: CONSTELLATION_NAMES,
    getStageProfile: getStageProfile,
    rollReplacementSeed: rollReplacementSeed,
    formatGentleEnding: formatGentleEnding,
    getRivalProfile: getRivalProfile,
    formatRivalQuote: formatRivalQuote,
    formatConstellationTitle: formatConstellationTitle,
    formatGalleryPlaque: formatGalleryPlaque
  };
});
