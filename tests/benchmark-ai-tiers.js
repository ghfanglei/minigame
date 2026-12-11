'use strict';

/**
 * tests/benchmark-ai-tiers.js
 * Lightweight automated self-play benchmark for 4-Tier Streak AI.
 * Evaluates Tier 1 / Tier 2 / Tier 3 / Tier 4 against:
 *   1. Blind-Greedy / Random Player (纯随机/无脑贪心玩家)
 *   2. Moderate Thinking Player (中等思考策略玩家)
 * 20 matches per (tier, opponent) pair.
 *
 * Metrics: AI win rate, avg score, avg assimilations, feed rate, avg & max decision time (< 30ms).
 */

const { performance } = require('node:perf_hooks');
const Engine = require('../engine.js');
const StreakConfig = require('../src/core/streak-config.js');

const GAMES_PER_MATCHUP = Number(process.env.BENCH_GAMES) || 100;

const TIER_CONFIGS = [
  { tier: 0, label: '第1局 (正式开局 · 12星+曜金+脉冲)', stages: [1], fairKey: 'OPENING' },
  { tier: 1, label: 'Tier 1 (爱打盹的小猫头鹰 · 第2局)', stages: [2], fairKey: 'GLIMMER' },
  { tier: 2, label: 'Tier 2 (迷路的小狐狸 · 第3-4局)', stages: [3, 4], fairKey: 'STARLIGHT' },
  { tier: 3, label: 'Tier 3 (守灯塔的老人 · 第5-7局)', stages: [5, 6, 7], fairKey: 'STAR' },
  { tier: 4, label: 'Tier 4 (云端织星猫 · 第8-11局)', stages: [8, 9, 10, 11], fairKey: 'NEBULA' },
  { tier: 5, label: 'Tier 5 (天穹 · 第12+局)', stages: [12, 13, 14], fairKey: 'ZENITH' }
];

function shareEdge(t1, t2) {
  let c = 0;
  if (t1.a === t2.a || t1.a === t2.b || t1.a === t2.c) c++;
  if (t1.b === t2.a || t1.b === t2.b || t1.b === t2.c) c++;
  if (t1.c === t2.a || t1.c === t2.b || t1.c === t2.c) c++;
  return c === 2;
}

function countNewMouthsCreated(state, u, v) {
  const nextEdges = state.edges.concat([{ a: u, b: v, owner: state.turn }]);
  const n = state.stars.length;
  let mouths = 0;
  const seen = new Set();
  for (let k = 0; k < n; k++) {
    if (k === u || k === v) continue;
    for (const end of [u, v]) {
      const fa = end < k ? end : k;
      const fb = end < k ? k : end;
      const key = `${fa}-${fb}`;
      if (seen.has(key)) continue;
      if (!Engine.isValidEdge(state, fa, fb, nextEdges)) continue;
      const follow = Engine.findNewTriangles(state, fa, fb, nextEdges);
      if (follow.length > 0) {
        seen.add(key);
        mouths++;
      }
    }
  }
  return mouths;
}

// Control Player 1: Pure Random / Blind Player (纯随机/瞎连玩家)
function pickBlindGreedyMove(state, rng) {
  const moves = Engine.getAllValidMoves(state);
  if (!moves.length) return null;
  const pick = moves[Math.floor(rng() * moves.length)];
  return { type: 'edge', a: pick[0], b: pick[1] };
}

// Control Player 2: Moderate Thinking Player (independent heuristic: scores, assimilates, avoids feeding, spots basic bridges)
function pickThinkingPlayerMove(state, rng) {
  const moves = Engine.getAllValidMoves(state);
  if (!moves.length) return null;

  const seat = state.turn;
  const threshold = (state.config && typeof state.config.assimilateThreshold === 'number')
    ? state.config.assimilateThreshold : 2;

  let best = moves[0];
  let bestScore = -Infinity;

  for (const [u, v] of moves) {
    const tris = Engine.findNewTriangles(state, u, v);
    const pts = tris.reduce((s, t) => s + t.points, 0);
    const pulsarBonus = tris.some(t => t.pulsarIds && t.pulsarIds.length > 0) ? 2.5 : 0;
    const multiBonus = tris.length >= 2 ? (tris.length - 1) * 1.5 : 0;

    let assimSwing = 0;
    if (tris.length > 0) {
      for (const opp of state.triangles) {
        if (opp.owner === seat) continue;
        let adj = 0;
        for (const mine of state.triangles) {
          if (mine.owner === seat && shareEdge(opp, mine)) adj++;
        }
        for (const nt of tris) {
          if (shareEdge(opp, nt)) adj++;
        }
        if (adj >= threshold) assimSwing += opp.points * 2;
      }
    }

    const bonusSteps = tris.reduce((s, t) => s + (t.pulsarIds ? t.pulsarIds.length : 0), 0);
    const stepsAfter = state.stepsLeft - 1 + bonusSteps;

    const nextEdges = state.edges.concat([{ a: u, b: v, owner: seat }]);
    let feedPts = 0;
    let bridgePts = 0;
    for (let k = 0; k < state.stars.length; k++) {
      if (k === u || k === v) continue;
      for (const end of [u, v]) {
        const fa = end < k ? end : k;
        const fb = end < k ? k : end;
        if (!Engine.isValidEdge(state, fa, fb, nextEdges)) continue;
        const follow = Engine.findNewTriangles(state, fa, fb, nextEdges);
        if (follow.length > 0) {
          const fPts = follow.reduce((s, t) => s + t.points, 0);
          if (stepsAfter >= 1) {
            bridgePts = Math.max(bridgePts, fPts);
          } else {
            feedPts += fPts;
          }
        }
      }
    }

    const noise = (rng() - 0.5) * 1.4;
    const sc = (pts + multiBonus + assimSwing) * 12 + pulsarBonus + bridgePts * 4.5 - feedPts * 10.5 + noise;
    if (sc > bestScore) {
      bestScore = sc;
      best = [u, v];
    }
  }

  return { type: 'edge', a: best[0], b: best[1] };
}

function runMatch(stageNum, seed, playerBotFn, overrideTierObj) {
  const st = Engine.createMatchState({ mode: 'streak', stageNum, seed });
  if (overrideTierObj) {
    st.config.aiTier = overrideTierObj.tier;
    st.config.aiLevel = overrideTierObj.aiLevel;
    st.config.randomFlawRate = overrideTierObj.randomFlawRate;
    st.config.searchDepth = overrideTierObj.searchDepth;
    st.config.aiProfile = Object.assign({}, overrideTierObj.aiProfile);
  }
  const playerRng = Engine.mulberry32((seed ^ 0x517cc1b7) >>> 0);

  let aiAssimilations = 0;
  let aiDecisionCount = 0;
  let aiTotalMs = 0;
  let aiMaxMs = 0;
  let aiTurnEndQuietMoves = 0;
  let aiFeedMoves = 0;

  let guard = 0;
  while (st.phase !== 'ended' && guard++ < 600) {
    if (st.phase === 'roll') {
      const res = Engine.applyAction(st, { seat: st.turn, type: 'roll' });
      if (!res.ok) throw new Error(`Roll failed: ${res.error}`);
      continue;
    }

    if (st.turn === 1) {
      const mv = playerBotFn(st, playerRng);
      if (!mv) break;
      const res = Engine.applyAction(st, { seat: 1, ...mv });
      if (!res.ok) throw new Error(`Player move failed: ${res.error}`);
    } else {
      const t0 = performance.now();
      const mv = Engine.chooseBestMove(st);
      const dt = performance.now() - t0;
      aiDecisionCount++;
      aiTotalMs += dt;
      if (dt > aiMaxMs) aiMaxMs = dt;

      if (!mv) break;

      // Track feed rate on turn-ending non-scoring edge moves
      if (mv.type === 'edge' && st.stepsLeft === 1) {
        const tris = Engine.findNewTriangles(st, mv.a, mv.b);
        if (tris.length === 0) {
          aiTurnEndQuietMoves++;
          const mouths = countNewMouthsCreated(st, mv.a, mv.b);
          if (mouths > 0) aiFeedMoves++;
        }
      }

      const res = Engine.applyAction(st, { seat: 2, ...mv });
      if (!res.ok) throw new Error(`AI move failed: ${res.error}`);
      for (const ev of res.events) {
        if (ev.type === 'assimilate' && ev.seat === 2 && Array.isArray(ev.flipped)) {
          aiAssimilations += ev.flipped.length;
        }
      }
    }
  }

  return {
    winner: st.winner,
    aiScore: st.scores[2] || 0,
    playerScore: st.scores[1] || 0,
    aiAssimilations,
    aiDecisionCount,
    aiTotalMs,
    aiMaxMs,
    aiTurnEndQuietMoves,
    aiFeedMoves
  };
}

function evaluateMatchup(tierCfg, opponentName, playerBotFn, fairStageNum) {
  let aiWins = 0;
  let playerWins = 0;
  let draws = 0;
  let totalAiScore = 0;
  let totalPlayerScore = 0;
  let totalAssim = 0;
  let totalDecisions = 0;
  let totalMs = 0;
  let maxMs = 0;
  let totalTurnEndQuiet = 0;
  let totalFeed = 0;

  const overrideTierObj = fairStageNum ? StreakConfig.AI_DIFFICULTY_TIERS[tierCfg.fairKey] : null;

  for (let g = 0; g < GAMES_PER_MATCHUP; g++) {
    const stageNum = fairStageNum || tierCfg.stages[g % tierCfg.stages.length];
    const seed = (((tierCfg.tier * 100003) + (g + 1) * 2654435761) ^ (stageNum * 97531)) >>> 0;
    const out = runMatch(stageNum, seed, playerBotFn, overrideTierObj);

    if (out.winner === 2) aiWins++;
    else if (out.winner === 1) playerWins++;
    else draws++;

    totalAiScore += out.aiScore;
    totalPlayerScore += out.playerScore;
    totalAssim += out.aiAssimilations;
    totalDecisions += out.aiDecisionCount;
    totalMs += out.aiTotalMs;
    if (out.aiMaxMs > maxMs) maxMs = out.aiMaxMs;
    totalTurnEndQuiet += out.aiTurnEndQuietMoves;
    totalFeed += out.aiFeedMoves;
  }

  return {
    tier: tierCfg.tier,
    label: tierCfg.label,
    opponentName,
    games: GAMES_PER_MATCHUP,
    aiWinRate: (aiWins / GAMES_PER_MATCHUP) * 100,
    playerWinRate: (playerWins / GAMES_PER_MATCHUP) * 100,
    drawRate: (draws / GAMES_PER_MATCHUP) * 100,
    avgAiScore: totalAiScore / GAMES_PER_MATCHUP,
    avgPlayerScore: totalPlayerScore / GAMES_PER_MATCHUP,
    avgAssim: totalAssim / GAMES_PER_MATCHUP,
    feedRate: totalTurnEndQuiet > 0 ? (totalFeed / totalTurnEndQuiet) * 100 : 0,
    avgMs: totalDecisions > 0 ? totalMs / totalDecisions : 0,
    maxMs
  };
}

function printTable(title, rows) {
  console.log(`\n=== ${title} (每档 ${GAMES_PER_MATCHUP} 局) ===`);
  console.log(
    '档位'.padEnd(34) +
    'AI胜率'.padStart(9) +
    'AI均分'.padStart(9) +
    '玩家均分'.padStart(9) +
    '场均同化'.padStart(9) +
    '送分率'.padStart(9) +
    '单步均耗'.padStart(10) +
    '峰值耗时'.padStart(10)
  );
  console.log('-'.repeat(100));
  for (const r of rows) {
    console.log(
      r.label.padEnd(32) +
      `${r.aiWinRate.toFixed(1)}%`.padStart(10) +
      r.avgAiScore.toFixed(2).padStart(10) +
      r.avgPlayerScore.toFixed(2).padStart(10) +
      r.avgAssim.toFixed(2).padStart(10) +
      `${r.feedRate.toFixed(1)}%`.padStart(10) +
      `${r.avgMs.toFixed(2)}ms`.padStart(11) +
      `${r.maxMs.toFixed(2)}ms`.padStart(11)
    );
  }
}

const ONLY_TIERS = process.env.BENCH_TIERS ? process.env.BENCH_TIERS.split(',').map(Number) : null;
const ONLY_THINK = process.env.BENCH_ONLY_THINK === '1';
const ACTIVE_TIERS = ONLY_TIERS ? TIER_CONFIGS.filter(c => ONLY_TIERS.includes(c.tier)) : TIER_CONFIGS;

const blindRows = ONLY_THINK ? [] : ACTIVE_TIERS.map(cfg => evaluateMatchup(cfg, '无脑贪心/随机玩家', pickBlindGreedyMove));
const thinkRows = ACTIVE_TIERS.map(cfg => evaluateMatchup(cfg, '中等思考策略玩家', pickThinkingPlayerMove));
const fairRows = ONLY_THINK ? [] : ACTIVE_TIERS.map(cfg => evaluateMatchup(cfg, '公平盘面思考玩家(Stage5)', pickThinkingPlayerMove, 5));

if (ONLY_THINK || ONLY_TIERS) {
  printTable('对照组 B（调参模式）', thinkRows);
  console.log(`[调参模式] 峰值耗时: ${Math.max(...thinkRows.map(r => r.maxMs)).toFixed(2)}ms`);
  process.exit(0);
}

printTable('对照组 A：连胜实局 AI vs 纯随机/无脑贪心玩家', blindRows);
printTable('对照组 B：连胜实局 AI vs 中等思考策略玩家', thinkRows);
printTable('对照组 C：同盘面公平骰子纯棋力梯度 (Stage 5 vs 中等思考玩家)', fairRows);

// 动态难度：玩家连赢 2 局后，AI 上调一档（以第 3 局 Tier 2 -> Tier 3 为例）
const boostCheck = StreakConfig.getStageProfile(3, 1, { consecutiveWins: 2 });
console.log(`\n[动态难度] 第3局 连赢2局后 AI 档位: base T${boostCheck.baseAiTier} -> T${boostCheck.aiTier} (dynamicBoost=${boostCheck.dynamicBoost})`);

const allRows = blindRows.concat(thinkRows, fairRows);
const globalMaxMs = Math.max(...allRows.map(r => r.maxMs));
const globalAvgMs = allRows.reduce((s, r) => s + r.avgMs, 0) / allRows.length;

console.log(`\n[性能汇总] 全局单步平均耗时: ${globalAvgMs.toFixed(2)}ms | 全局峰值耗时: ${globalMaxMs.toFixed(2)}ms (预算 < 30ms)`);

const byTier = t => thinkRows.find(r => r.tier === t);
let failed = false;
if (globalMaxMs >= 30) {
  console.error(`[FAIL] 峰值耗时 ${globalMaxMs.toFixed(2)}ms 超出 30ms 预算!`);
  failed = true;
}
if (byTier(0).aiWinRate < 55 || byTier(0).aiWinRate > 65) {
  console.error(`[FAIL] 第1局 对阵思考玩家胜率 ${byTier(0).aiWinRate.toFixed(1)}% 不在 55%~65%!`);
  failed = true;
}
if (byTier(3).aiWinRate < 70) {
  console.error(`[FAIL] Tier 3 对阵思考玩家胜率 ${byTier(3).aiWinRate.toFixed(1)}% < 70%!`);
  failed = true;
}
if (byTier(4).aiWinRate < 85) {
  console.error(`[FAIL] Tier 4 对阵思考玩家胜率 ${byTier(4).aiWinRate.toFixed(1)}% < 85%!`);
  failed = true;
}
if (byTier(5).aiWinRate < byTier(4).aiWinRate - 5) {
  console.error(`[FAIL] Tier 5 胜率 (${byTier(5).aiWinRate.toFixed(1)}%) 明显低于 Tier 4 (${byTier(4).aiWinRate.toFixed(1)}%)!`);
  failed = true;
}
if (blindRows[0].aiWinRate < 70) {
  console.error(`[FAIL] 第1局 对阵无脑玩家胜率 ${blindRows[0].aiWinRate.toFixed(1)}% < 70%!`);
  failed = true;
}

if (failed) {
  process.exitCode = 1;
} else {
  console.log('[PASS] 所有性能与难度梯度校验通过！');
}
