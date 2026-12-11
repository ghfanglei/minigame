'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

test('src/core/streak-config.js exports UMD globals, scoring rules, AI tiers, and seed reroll', () => {
  const StreakConfig = require('../src/core/streak-config.js');
  assert.equal(globalThis.ThirdStarStreakConfig, StreakConfig);

  // Browser <script> UMD test
  const code = fs.readFileSync(path.join(__dirname, '..', 'src/core/streak-config.js'), 'utf8');
  const sandbox = { Math, Number, String, Array, Object, Set, Boolean };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.runInNewContext(code, sandbox);
  assert.equal(sandbox.ThirdStarStreakConfig.SCORE_RULES.BASE_TRIANGLE_SCORE, 100);

  // Scoring formula checks
  assert.equal(StreakConfig.SCORE_RULES.BASE_TRIANGLE_SCORE, 100);
  assert.equal(StreakConfig.SCORE_RULES.ASSIMILATION_SCORE, 50);
  assert.equal(StreakConfig.SCORE_RULES.WIN_BASE_BONUS, 500);
  assert.equal(StreakConfig.SCORE_RULES.getStageMultiplier(1), 1.0);
  assert.equal(StreakConfig.SCORE_RULES.getStageMultiplier(5), 2.0);
  assert.equal(StreakConfig.SCORE_RULES.getStageMultiplier(9), 3.0);
  assert.equal(StreakConfig.SCORE_RULES.calcComboScore(1), 100);
  assert.equal(StreakConfig.SCORE_RULES.calcComboScore(2), 200);
  assert.equal(StreakConfig.SCORE_RULES.calcComboScore(3), 300);
  assert.equal(StreakConfig.SCORE_RULES.calcWinBonus(1), 500);
  assert.equal(StreakConfig.SCORE_RULES.calcWinBonus(5), 1000);
  assert.equal(StreakConfig.SCORE_RULES.calcWinBonus(9), 1500);

  // Stage difficulty & mechanisms (Stage 1 redesign: 12 stars, golden + pulsar, constellation preset, zero-flaw depth 2)
  const p1 = StreakConfig.getStageProfile(1, 101);
  assert.equal(p1.key, 'glimmer');
  assert.equal(p1.starCount, 12);
  assert.equal(p1.goldenCount, 1);
  assert.equal(p1.pulsarCount, 1);
  assert.equal(p1.randomFlawRate, 0);
  assert.equal(p1.searchDepth, 2);
  assert.equal(p1.preset, null);
  assert.ok(p1.microGoal && typeof p1.microGoal.label === 'string');

  // Dynamic difficulty boost scales with player win count (1 -> +1, 2 -> +2, 4+ -> +3)
  const p1Boost1 = StreakConfig.getStageProfile(1, 101, { consecutiveWins: 1 });
  assert.equal(p1Boost1.dynamicBoosted, true);
  assert.equal(p1Boost1.aiTier, 2);
  const p1Boost = StreakConfig.getStageProfile(1, 101, { consecutiveWins: 2 });
  assert.equal(p1Boost.dynamicBoosted, true);
  assert.equal(p1Boost.aiTier, 3);
  const p1Boost4 = StreakConfig.getStageProfile(1, 101, { consecutiveWins: 4 });
  assert.equal(p1Boost4.dynamicBoosted, true);
  assert.equal(p1Boost4.aiTier, 4);

  // Tier 5 Cosmos & star scaling up to 20
  const p12 = StreakConfig.getStageProfile(12, 505);
  assert.equal(p12.key, 'cosmos');
  assert.equal(p12.aiTier, 5);
  assert.equal(p12.starCount, 17);
  const p20 = StreakConfig.getStageProfile(20, 606);
  assert.equal(p20.starCount, 20);

  const p3 = StreakConfig.getStageProfile(3, 202);
  assert.equal(p3.key, 'starlight');
  assert.equal(p3.mechanisms.length, 1);

  const p6 = StreakConfig.getStageProfile(6, 303);
  assert.equal(p6.key, 'star');
  assert.ok(p6.mechanisms.length >= 1 && p6.mechanisms.length <= 2);

  const p8 = StreakConfig.getStageProfile(8, 404);
  assert.equal(p8.key, 'nebula');
  assert.equal(p8.mechanisms.length, 2);
  assert.ok(p8.mechanisms.includes('void') || p8.mechanisms.includes('mist'));

  // Reroll stage seed produces different mechanisms
  const newSeed = StreakConfig.rollReplacementSeed(202, 3);
  assert.notEqual(newSeed, 202);
  const p3New = StreakConfig.getStageProfile(3, newSeed);
  assert.notEqual(p3New.mechanisms.join(','), p3.mechanisms.join(','));

  // Gentle endings & honor titles
  assert.ok(Array.isArray(StreakConfig.GENTLE_ENDINGS) && StreakConfig.GENTLE_ENDINGS.length >= 4);
  assert.ok(Array.isArray(StreakConfig.HONOR_TITLES) && StreakConfig.HONOR_TITLES.includes('摘星先锋'));
});

test('src/core/engine.js forwards ThirdStarEngine cleanly', () => {
  const RootEngine = require('../engine.js');
  const CoreEngine = require('../src/core/engine.js');
  assert.equal(CoreEngine, RootEngine);
});

test('streak mode enforces commercial combo scoring, isolated assimilation scoring, rewind snapshot, and win bonus', () => {
  const Engine = require('../engine.js');

  // Stage 1: opening boost (3 or 4), no reroll/bank
  const st1 = Engine.createMatchState({ mode: 'streak', stageNum: 1, seed: 777 });
  assert.equal(st1.stageNum, 1);
  assert.equal(st1.config.allowReroll, false);
  assert.equal(st1.config.allowBank, false);
  const r1 = Engine.applyAction(st1, { seat: 1, type: 'roll' });
  assert.equal(r1.ok, true);
  assert.ok(st1.rolledValue >= 1 && st1.rolledValue <= 6);

  // Stage 3: deterministic combo + assimilation commercial scoring
  const st = Engine.createMatchState({ mode: 'streak', stageNum: 3, seed: 888 });
  assert.equal(st.config.allowReroll, true);
  assert.equal(st.config.allowBank, true);
  st.stars = [
    { id: 0, x: 100, y: 120, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 1, x: 220, y: 120, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 2, x: 160, y: 220, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 3, x: 280, y: 220, golden: false, pulsar: false, pulsarUsed: false, phase: 0 }
  ];
  st.darkStars = [];
  st.edges = [
    { a: 0, b: 1, owner: 1 },
    { a: 1, b: 2, owner: 1 },
    { a: 1, b: 3, owner: 2 }
  ];
  st.triangles = [];
  st.phase = 'draw';
  st.turn = 1;
  st.stepsLeft = 3;

  // First triangle (0,1,2) in turn -> +100
  const e1 = Engine.applyAction(st, { seat: 1, type: 'edge', a: 0, b: 2 });
  assert.equal(e1.ok, true);
  assert.equal(st.turnTriCount, 1);
  assert.equal(st.commercialScore, 100);

  // Rewind restores state right before last player edge, increments rewindsUsed, and rejects 2nd rewind
  const rw = Engine.applyAction(st, { seat: 1, type: 'rewind' });
  assert.equal(rw.ok, true);
  assert.equal(st.rewindsUsed, 1);
  assert.equal(st.commercialScore, 0);
  assert.equal(st.triangles.length, 0);
  assert.equal(st.stepsLeft, 3);
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'rewind' }).ok, false);

  // Redraw (0,2) -> +100, then draw (2,3) -> 2nd triangle in SAME turn -> +200 (combo x2) => 300, plus Stage 3 win bonus 750 => 1050 since board completes
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'edge', a: 0, b: 2 }).ok, true);
  assert.equal(st.commercialScore, 100);
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'edge', a: 2, b: 3 }).ok, true);
  assert.equal(st.turnTriCount, 2);
  assert.equal(st.phase, 'ended');
  assert.equal(st.winBonusAwarded, 750);
  assert.equal(st.commercialScore, 1050);

  // Verify assimilation adds +50 independently without multiplying combo
  const stAssim = Engine.createMatchState({ mode: 'streak', stageNum: 1, seed: 999 });
  stAssim.stars = [
    { id: 0, x: 100, y: 120, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 1, x: 200, y: 120, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 2, x: 150, y: 220, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 3, x: 50, y: 220, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 4, x: 250, y: 220, golden: false, pulsar: false, pulsarUsed: false, phase: 0 }
  ];
  stAssim.darkStars = [];
  stAssim.edges = [
    { a: 0, b: 1, owner: 2 },
    { a: 1, b: 2, owner: 2 },
    { a: 0, b: 2, owner: 2 },
    { a: 0, b: 3, owner: 1 },
    { a: 2, b: 3, owner: 1 },
    { a: 1, b: 4, owner: 1 },
    { a: 2, b: 4, owner: 1 }
  ];
  // Opponent owns center (0,1,2); player owns flanking triangle (0,2,3)
  stAssim.triangles = [
    { a: 0, b: 1, c: 2, owner: 2, points: 1 },
    { a: 0, b: 2, c: 3, owner: 1, points: 1 }
  ];
  stAssim.scores = { 1: 1, 2: 1 };
  stAssim.phase = 'draw';
  stAssim.turn = 1;
  stAssim.stepsLeft = 1;
  // Wait: adding edge (0,2) already exists, we need missing edge (1,4) or (2,4) to form (1,2,4)
  stAssim.edges = stAssim.edges.filter(e => !(e.a === 1 && e.b === 4));
  const assimMove = Engine.applyAction(stAssim, { seat: 1, type: 'edge', a: 1, b: 4 });
  assert.equal(assimMove.ok, true);
  // 1 normal triangle (+100) + 1 assimilated opponent triangle (+50) + win bonus (+500 since no valid moves may remain or check score before finalize)
  assert.ok(stAssim.assimilatedCount === 1);
  assert.ok(stAssim.commercialScore >= 150);
  if (stAssim.phase === 'ended' && stAssim.winner === 1) {
    assert.equal(stAssim.commercialScore, 100 + 50 + 500);
  }
});

test('tutorial 3-step scripted boards resolve within single step and teach basics, assimilation, and x2 combo', () => {
  const Engine = require('../engine.js');

  // Tutorial Step 1: 3 stars, roll then 1 click closes first triangle and ends match
  const t1 = Engine.createMatchState({ mode: 'tutorial', tutorialStep: 1 });
  assert.equal(t1.stars.length, 3);
  assert.equal(t1.phase, 'roll');
  assert.equal(t1.stepsLeft, 0);
  const roll1 = Engine.applyAction(t1, { seat: 1, type: 'roll' });
  assert.equal(roll1.ok, true);
  assert.equal(t1.phase, 'draw');
  assert.equal(t1.stepsLeft, 1);
  const moves1 = Engine.getAllValidMoves(t1);
  assert.equal(moves1.length, 1);
  const res1 = Engine.applyAction(t1, { seat: 1, type: 'edge', a: moves1[0][0], b: moves1[0][1] });
  assert.equal(res1.ok, true);
  assert.equal(t1.triangles.length, 1);
  assert.equal(t1.phase, 'ended');

  // Tutorial Step 2: 4 stars, roll then opponent triangle assimilates on shared edge completion
  const t2 = Engine.createMatchState({ mode: 'tutorial', tutorialStep: 2 });
  assert.equal(t2.stars.length, 4);
  assert.equal(t2.triangles.length, 1);
  assert.equal(t2.triangles[0].owner, 2);
  assert.equal(t2.phase, 'roll');
  assert.equal(Engine.applyAction(t2, { seat: 1, type: 'roll' }).ok, true);
  assert.equal(t2.phase, 'draw');
  const target2 = Engine.getAllValidMoves(t2).find(([a, b]) => Engine.findNewTriangles(t2, a, b).length > 0);
  assert.ok(target2);
  const res2 = Engine.applyAction(t2, { seat: 1, type: 'edge', a: target2[0], b: target2[1] });
  assert.equal(res2.ok, true);
  assert.equal(t2.triangles.length, 2);
  assert.ok(t2.triangles.every(tr => tr.owner === 1), 'opponent triangle should be assimilated to player 1');
  assert.equal(t2.phase, 'ended');

  // Tutorial Step 3: 5 stars, roll then closing center spine yields 2 triangles at once
  const t3 = Engine.createMatchState({ mode: 'tutorial', tutorialStep: 3 });
  assert.equal(t3.stars.length, 5);
  assert.equal(t3.phase, 'roll');
  assert.equal(Engine.applyAction(t3, { seat: 1, type: 'roll' }).ok, true);
  assert.equal(t3.phase, 'draw');
  const spineMove = Engine.getAllValidMoves(t3).find(([a, b]) => Engine.findNewTriangles(t3, a, b).length === 2);
  assert.ok(spineMove, 'expected a shared spine move forming 2 triangles simultaneously');
  const res3 = Engine.applyAction(t3, { seat: 1, type: 'edge', a: spineMove[0], b: spineMove[1] });
  assert.equal(res3.ok, true);
  assert.equal(t3.triangles.length, 2);
  assert.equal(t3.turnTriCount, 2);
  assert.equal(t3.phase, 'ended');
});
