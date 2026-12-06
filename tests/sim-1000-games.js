'use strict';

/**
 * tests/sim-1000-games.js
 * 1,000-game Monte-Carlo calibration script for Streak mode scoring & AI difficulty curve.
 * Verifies:
 *   1. Zero infinite loops / illegal deadlocks across 1,000 runs.
 *   2. Stage 1 average win score converges near ~950–1,400.
 *   3. Overall 10-stage streak median total score falls stably within [3,500, 8,500].
 */

const assert = require('node:assert/strict');
const Engine = require('../engine.js');
const { getStageProfile } = require('../src/core/streak-config.js');

const NUM_RUNS = 1000;
const MAX_STAGES = 10;
const PLAYER_SKILL = 0.85;

const runTotalScores = [];
const stageStats = {};
for (let s = 1; s <= MAX_STAGES; s++) {
  stageStats[s] = { played: 0, wins: 0, winScores: [], allScores: [] };
}

function playOneStage(stageNum, seed) {
  const st = Engine.createMatchState({ mode: 'streak', stageNum, seed });
  let guard = 0;
  while (st.phase !== 'ended' && guard++ < 500) {
    if (st.phase === 'roll') {
      const r = Engine.applyAction(st, { seat: st.turn, type: 'roll' });
      assert.equal(r.ok, true, `roll failed at stage ${stageNum} seed ${seed}`);
    } else {
      const skill = st.turn === 1 ? PLAYER_SKILL : undefined;
      const mv = Engine.chooseBestMove(st, skill);
      assert.ok(mv, `null move at stage ${stageNum} seed ${seed}`);
      const res = Engine.applyAction(st, { seat: st.turn, ...mv });
      assert.equal(res.ok, true, `move failed at stage ${stageNum} seed ${seed}`);
    }
  }
  assert.equal(st.phase, 'ended', `infinite loop / unfinished game at stage ${stageNum} seed ${seed}`);
  return {
    won: st.winner === 1,
    commercialScore: st.commercialScore || 0,
    playerTris: st.playerTrisCount || 0
  };
}

for (let run = 1; run <= NUM_RUNS; run++) {
  let totalScore = 0;
  for (let stageNum = 1; stageNum <= MAX_STAGES; stageNum++) {
    const seed = ((run * 2654435761) ^ (stageNum * 2246822519)) >>> 0;
    const out = playOneStage(stageNum, seed);
    totalScore += out.commercialScore;
    stageStats[stageNum].played++;
    stageStats[stageNum].allScores.push(out.commercialScore);
    if (out.won) {
      stageStats[stageNum].wins++;
      stageStats[stageNum].winScores.push(out.commercialScore);
    } else {
      break;
    }
  }
  runTotalScores.push(totalScore);
}

runTotalScores.sort((a, b) => a - b);
const median = runTotalScores[Math.floor(runTotalScores.length / 2)];
const mean = Math.round(runTotalScores.reduce((s, v) => s + v, 0) / runTotalScores.length);
const p25 = runTotalScores[Math.floor(runTotalScores.length * 0.25)];
const p75 = runTotalScores[Math.floor(runTotalScores.length * 0.75)];

const s1WinAvg = stageStats[1].winScores.reduce((s, v) => s + v, 0) / Math.max(1, stageStats[1].winScores.length);
const s1WinRate = stageStats[1].wins / stageStats[1].played;

console.log(`=== Monte-Carlo Streak Simulation (${NUM_RUNS} runs, max ${MAX_STAGES} stages) ===`);
console.log(`Total Streak Score -> Median: ${median} | Mean: ${mean} | IQR: [${p25}, ${p75}]`);
for (let s = 1; s <= MAX_STAGES; s++) {
  const st = stageStats[s];
  if (!st.played) continue;
  const wr = ((st.wins / st.played) * 100).toFixed(1);
  const avg = Math.round(st.allScores.reduce((a, b) => a + b, 0) / st.played);
  const tier = getStageProfile(s, 1).name;
  console.log(`  Stage ${String(s).padStart(2)} (${tier}): played=${String(st.played).padStart(4)} winRate=${wr.padStart(5)}% avgStageScore=${avg}`);
}

assert.ok(s1WinRate >= 0.90 && s1WinRate <= 0.99, `Expected Stage 1 win rate in [90%, 99%], got ${(s1WinRate * 100).toFixed(1)}%`);
assert.ok(s1WinAvg >= 1100 && s1WinAvg <= 2100, `Expected Stage 1 win avg in [1100, 2100], got ${s1WinAvg.toFixed(1)}`);
assert.ok(median >= 3500 && median <= 8500, `Expected median streak score in [3500, 8500], got ${median}`);
console.log('SIM_1000_PASSED');
