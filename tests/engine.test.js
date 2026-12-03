const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Engine = require('../engine.js');

test('exports canonical constants, 4-color mineral palette, STAGES, MULTI_PRESETS, and UMD global in Node and browser', () => {
  assert.equal(Engine.CANONICAL_W, 360);
  assert.equal(Engine.CANONICAL_H, 480);
  assert.equal(globalThis.ThirdStarEngine, Engine);

  // Verify browser <script src="engine.js"> mode (no CommonJS `module`)
  const code = fs.readFileSync(path.join(__dirname, '..', 'engine.js'), 'utf8');
  const browserSandbox = { Math, Number, String, Array, Object, Set, Boolean };
  browserSandbox.window = browserSandbox;
  browserSandbox.globalThis = browserSandbox;
  vm.runInNewContext(code, browserSandbox);
  assert.equal(browserSandbox.ThirdStarEngine.CANONICAL_W, 360);
  assert.equal(
    JSON.stringify(browserSandbox.ThirdStarEngine.createMatchState({ seed: 42, mode: 'room', playerCount: 3 }).stars),
    JSON.stringify(Engine.createMatchState({ seed: 42, mode: 'room', playerCount: 3 }).stars)
  );

  assert.deepEqual(Engine.PLAYER_PALETTE[1], {
    seat: 1,
    name: '赤陶',
    fullLabel: '赤陶 P1',
    dawnHex: '#d46f4d',
    dawnRgb: '212, 111, 77',
    nightHex: '#e08b67',
    nightRgb: '224, 139, 103'
  });
  assert.deepEqual(Engine.PLAYER_PALETTE[2], {
    seat: 2,
    name: '松石',
    fullLabel: '松石 P2',
    dawnHex: '#468585',
    dawnRgb: '70, 133, 133',
    nightHex: '#63a8a8',
    nightRgb: '99, 168, 168'
  });
  assert.deepEqual(Engine.PLAYER_PALETTE[3], {
    seat: 3,
    name: '藤紫',
    fullLabel: '藤紫 P3',
    dawnHex: '#87629a',
    dawnRgb: '135, 98, 154',
    nightHex: '#b18cc4',
    nightRgb: '177, 140, 196'
  });
  assert.deepEqual(Engine.PLAYER_PALETTE[4], {
    seat: 4,
    name: '苍苔',
    fullLabel: '苍苔 P4',
    dawnHex: '#6d8a4e',
    dawnRgb: '109, 138, 78',
    nightHex: '#95b572',
    nightRgb: '149, 181, 114'
  });

  assert.equal(Engine.STAGES.length, 8);
  assert.deepEqual(Object.keys(Engine.MULTI_PRESETS), ['intro', 'gold', 'pulsar', 'mist', 'nebula', 'miracle']);
});

test('mulberry32, hashString, and viewport transform round-trip between logical and screen coords', () => {
  const r1 = Engine.mulberry32(12345);
  const r2 = Engine.mulberry32(12345);
  assert.equal(r1(), r2());
  assert.equal(r1(), r2());
  assert.equal(Engine.hashString('DAILY-2026-12-2'), Engine.hashString('DAILY-2026-12-2'));
  assert.notEqual(Engine.hashString('DAILY-2026-12-2'), Engine.hashString('DAILY-2026-12-3'));

  const vpWide = Engine.computeViewportTransform(500, 480);
  assert.equal(vpWide.scale, 1);
  assert.equal(vpWide.offsetX, 70);
  assert.equal(vpWide.offsetY, 0);

  const scr = Engine.logicalToScreen(180, 240, vpWide);
  assert.deepEqual(scr, { x: 250, y: 240 });
  const log = Engine.screenToLogical(scr.x, scr.y, vpWide);
  assert.ok(Math.abs(log.x - 180) < 1e-9);
  assert.ok(Math.abs(log.y - 240) < 1e-9);

  const vpTall = Engine.computeViewportTransform(360, 600);
  assert.equal(vpTall.scale, 1);
  assert.equal(vpTall.offsetX, 0);
  assert.equal(vpTall.offsetY, 60);
});

test('createMatchState generates deterministic 14/18/20 stars in 360x480 canonical space with safe hitRadius', () => {
  const s2 = Engine.createMatchState({ seed: 1010, mode: 'room', playerCount: 2, presetKey: 'gold' });
  assert.equal(s2.stars.length, 14);
  assert.equal(s2.stars.filter(s => s.golden).length, 2);
  assert.equal(s2.stars.filter(s => s.pulsar).length, 0);

  const s3a = Engine.createMatchState({ seed: 4242, mode: 'room', playerCount: 3, presetKey: 'pulsar' });
  const s3b = Engine.createMatchState({ seed: 4242, mode: 'room', playerCount: 3, presetKey: 'pulsar' });
  assert.equal(s3a.stars.length, 18);
  assert.equal(s3a.stars.filter(s => s.golden).length, 3);
  assert.equal(s3a.stars.filter(s => s.pulsar).length, 2);
  assert.deepEqual(s3a.stars, s3b.stars);

  const s4 = Engine.createMatchState({ seed: 9999, mode: 'room', playerCount: 4, presetKey: 'nebula' });
  assert.equal(s4.stars.length, 20);
  assert.equal(s4.stars.filter(s => s.golden).length, 3);
  assert.equal(s4.stars.filter(s => s.pulsar).length, 3);
  let minPair = Infinity;
  for (let i = 0; i < s4.stars.length; i++) {
    assert.ok(s4.stars[i].x >= 0 && s4.stars[i].x <= 360);
    assert.ok(s4.stars[i].y >= 0 && s4.stars[i].y <= 480);
    for (let j = i + 1; j < s4.stars.length; j++) {
      minPair = Math.min(minPair, Math.hypot(s4.stars[i].x - s4.stars[j].x, s4.stars[i].y - s4.stars[j].y));
    }
  }
  assert.ok(minPair >= 47 - 1e-6);
  assert.ok(s4.hitRadius <= Math.min(24, minPair * 0.45) + 1e-6);

  // Structured clone safety for BroadcastChannel transport
  const cloned = structuredClone(s4);
  assert.deepEqual(cloned, s4);
});

test('single-player stage, daily, and challenge modes preserve campaign rules and Stage 1 opening boost', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const st0 = Engine.createMatchState({ seed, mode: 'stage', stageIdx: 0 });
    assert.equal(st0.stars.length, 8);
    assert.equal(st0.playerCount, 2);
    Engine.applyAction(st0, { seat: 1, type: 'roll' });
    assert.ok(st0.rolledValue >= 1 && st0.rolledValue <= 6);
  }

  const daily = Engine.createMatchState({ seed: 20261202, mode: 'daily' });
  assert.equal(daily.darkStars.length, 1);
  assert.ok(daily.stars.length > 0 && daily.stars.length <= 15);

  const chal = Engine.createMatchState({ seed: 5555, mode: 'challenge', stageIdx: 4 });
  assert.equal(chal.config.nebulaBonus, 3);
  assert.equal(chal.darkStars.length, 1);
});

test('reroll, bank carry-over, golden 2x points, pulsar +1 bonus step, and 4-player turn rotation', () => {
  const st = Engine.createMatchState({ seed: 31415, mode: 'pass', playerCount: 4, presetKey: 'pulsar' });
  st.stars = [
    { id: 0, x: 80, y: 100, golden: true, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 1, x: 200, y: 100, golden: false, pulsar: true, pulsarUsed: false, phase: 0 },
    { id: 2, x: 140, y: 200, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 3, x: 280, y: 240, golden: false, pulsar: false, pulsarUsed: false, phase: 0 }
  ];
  st.darkStars = [];

  // Seat 1 rolls then rerolls before drawing
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'roll' }).ok, true);
  assert.equal(st.rerolls[1], 1);
  const rr = Engine.applyAction(st, { seat: 1, type: 'reroll' });
  assert.equal(rr.ok, true);
  assert.equal(st.rerolls[1], 0);
  // Second reroll rejected
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'reroll' }).ok, false);

  // Force stepsLeft = 1 to test bank and carry-over across 4 seats
  st.stepsLeft = 1;
  const bk = Engine.applyAction(st, { seat: 1, type: 'bank' });
  assert.equal(bk.ok, true);
  assert.equal(st.banked[1], 1);
  assert.equal(st.turn, 2);

  // Rotate through seats 2, 3, 4 (each banking 1 step) back to seat 1
  for (const s of [2, 3, 4]) {
    assert.equal(st.turn, s);
    Engine.applyAction(st, { seat: s, type: 'roll' });
    st.stepsLeft = 1;
    assert.equal(Engine.applyAction(st, { seat: s, type: 'bank' }).ok, true);
  }
  assert.equal(st.turn, 1);

  // Seat 1 rolls and gets +1 banked step added (capped by valid moves)
  const availBefore = Engine.getAllValidMoves(st).length;
  const rBack = Engine.applyAction(st, { seat: 1, type: 'roll' });
  assert.equal(rBack.ok, true);
  assert.equal(st.banked[1], 0);
  assert.equal(st.stepsLeft, Math.min(st.rolledValue + 1, availBefore));

  // Ensure enough steps to form triangle (0, 1, 2) with golden star 0 and pulsar star 1
  st.stepsLeft = 3;
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'edge', a: 0, b: 1 }).ok, true);
  // Reroll after drawing must fail even if rerolls remained
  st.rerolls[1] = 1;
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'reroll' }).ok, false);

  assert.equal(Engine.applyAction(st, { seat: 1, type: 'edge', a: 1, b: 2 }).ok, true);
  // Before closing triangle: 1 step left; closing touches unused pulsar -> -1 + 1 = 1 step left (clamped by remain)
  const closeRes = Engine.applyAction(st, { seat: 1, type: 'edge', a: 0, b: 2 });
  assert.equal(closeRes.ok, true);
  assert.equal(st.scores[1], 2); // golden 2x points
  assert.equal(st.stars[1].pulsarUsed, true);
  assert.equal(st.stepsLeft, 1); // +1 bonus step from pulsar!
});

test('3-player turn rotation, reroll, bank, and endgame move clamping', () => {
  const st = Engine.createMatchState({ seed: 2026, mode: 'pass', playerCount: 3, presetKey: 'pulsar' });
  assert.equal(st.turn, 1);
  const r1 = Engine.applyAction(st, { seat: 1, type: 'roll' });
  assert.equal(r1.ok, true);
  assert.equal(st.phase, 'draw');

  // Wrong seat rejected
  assert.equal(Engine.applyAction(st, { seat: 2, type: 'edge', a: 0, b: 1 }).ok, false);

  // Play until match ends using chooseBestMove and verify endgame clamping never leaves stuck steps
  let guard = 0;
  while (st.phase !== 'ended' && guard++ < 400) {
    if (st.phase === 'roll') {
      Engine.applyAction(st, { seat: st.turn, type: 'roll' });
    } else {
      const remain = Engine.getAllValidMoves(st).length;
      assert.ok(st.stepsLeft <= remain);
      const mv = Engine.chooseBestMove(st, 0.8);
      Engine.applyAction(st, { seat: st.turn, ...mv });
    }
  }
  assert.equal(st.phase, 'ended');
  assert.equal(Engine.getAllValidMoves(st).length, 0);
});

test('nebulaBonus awards +3 only to strictly unique largest component, finalizeMatch is idempotent, and standings handle ties', () => {
  const st = Engine.createMatchState({ seed: 7, mode: 'room', playerCount: 3, presetKey: 'nebula' });
  st.triangles = [
    { a: 0, b: 1, c: 2, owner: 1, points: 1 },
    { a: 1, b: 2, c: 3, owner: 1, points: 1 },
    { a: 4, b: 5, c: 6, owner: 2, points: 1 },
    { a: 5, b: 6, c: 7, owner: 2, points: 1 },
    { a: 8, b: 9, c: 10, owner: 3, points: 1 }
  ];
  st.scores = { 1: 4, 2: 4, 3: 2 };
  Engine.finalizeMatch(st); // tied nebula size 2 vs 2 -> nobody gets +3
  assert.equal(st.nebulaWinner, null);
  assert.equal(st.phase, 'ended');
  assert.deepEqual(st.scores, { 1: 4, 2: 4, 3: 2 });
  const standings = Engine.computeStandings(st);
  assert.deepEqual(standings.map(x => [x.seat, x.rank]), [[1, 1], [2, 1], [3, 3]]);

  // Sole leader gets +3 and second finalizeMatch call is idempotent
  const st2 = Engine.createMatchState({ seed: 7, mode: 'room', playerCount: 3, presetKey: 'nebula' });
  st2.triangles = [
    { a: 0, b: 1, c: 2, owner: 1, points: 1 },
    { a: 1, b: 2, c: 3, owner: 1, points: 1 },
    { a: 4, b: 5, c: 6, owner: 2, points: 1 }
  ];
  st2.scores = { 1: 2, 2: 3, 3: 1 };
  Engine.finalizeMatch(st2);
  Engine.finalizeMatch(st2);
  assert.equal(st2.scores[1], 5);
  assert.equal(st2.nebulaWinner, 1);
  assert.equal(st2.phase, 'ended');
});

test('isValidEdge and findNewTriangles enforce star clearance, mist zone, intersections, and empty triangle interior', () => {
  const st = Engine.createMatchState({ seed: 123, mode: 'stage', stageIdx: 0 });
  st.stars = [
    { id: 0, x: 60, y: 100, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 1, x: 300, y: 100, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 2, x: 180, y: 105, golden: false, pulsar: false, pulsarUsed: false, phase: 0 }, // grazes segment 0-1 (dist = 5 < clearR 15)
    { id: 3, x: 180, y: 280, golden: false, pulsar: false, pulsarUsed: false, phase: 0 },
    { id: 4, x: 180, y: 170, golden: false, pulsar: false, pulsarUsed: false, phase: 0 }  // inside triangle (0, 1, 3) when star 2 moved out
  ];
  st.darkStars = [];
  st.edges = [];

  // Segment 0-1 grazes star 2
  assert.equal(Engine.isValidEdge(st, 0, 1), false);

  // Move star 2 away so 0-1 is valid
  st.stars[2] = { id: 2, x: 60, y: 320, golden: false, pulsar: false, pulsarUsed: false, phase: 0 };
  assert.equal(Engine.isValidEdge(st, 0, 1), true);

  // Mist zone blocking 0-1
  st.darkStars = [{ x: 180, y: 100, r: 24 }];
  assert.equal(Engine.isValidEdge(st, 0, 1), false);
  st.darkStars = [];

  // Non-empty triangle (0, 1, 3) contains star 4 -> findNewTriangles returns []
  st.edges = [{ a: 0, b: 1, owner: 1 }, { a: 1, b: 3, owner: 1 }];
  assert.equal(Engine.findNewTriangles(st, 0, 3).length, 0);

  // Edge intersection: segment (2, 1) crosses (0, 3)
  st.edges.push({ a: 0, b: 3, owner: 1 });
  assert.equal(Engine.isValidEdge(st, 2, 1), false);
});

test('reroll preserves banked +1 step carried into the current turn and resets turnBanked on turn advance', () => {
  const st = Engine.createMatchState({ seed: 8080, mode: 'pass', playerCount: 2, presetKey: 'pulsar' });
  assert.equal(st.turnBanked, 0);

  // Seat 1 rolls and banks 1 step
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'roll' }).ok, true);
  st.stepsLeft = 1;
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'bank' }).ok, true);
  assert.equal(st.banked[1], 1);
  assert.equal(st.turn, 2);
  assert.equal(st.turnBanked, 0);

  // Seat 2 rolls and banks 1 step -> back to Seat 1
  assert.equal(Engine.applyAction(st, { seat: 2, type: 'roll' }).ok, true);
  st.stepsLeft = 1;
  assert.equal(Engine.applyAction(st, { seat: 2, type: 'bank' }).ok, true);
  assert.equal(st.turn, 1);

  // Seat 1 rolls on new turn (14-star board has >40 valid moves, so no endgame cap)
  const rollRes = Engine.applyAction(st, { seat: 1, type: 'roll' });
  assert.equal(rollRes.ok, true);
  assert.equal(st.banked[1], 0);
  assert.equal(st.turnBanked, 1);
  assert.equal(st.stepsLeft, st.rolledValue + 1);
  assert.equal(rollRes.events[0].bankedAdded, 1);

  // Seat 1 rerolls before drawing any edge -> carried-over +1 step must be preserved
  const rerollRes = Engine.applyAction(st, { seat: 1, type: 'reroll' });
  assert.equal(rerollRes.ok, true);
  assert.equal(st.turnBanked, 1);
  assert.equal(st.stepsLeft, st.rolledValue + 1);
  assert.equal(rerollRes.events[0].bankedAdded, 1);
  assert.equal(rerollRes.events[0].stepsLeft, st.rolledValue + 1);

  // Exhaust Seat 1's steps so turn advances to Seat 2 -> turnBanked resets to 0
  st.stepsLeft = 1;
  const [a, b] = Engine.getAllValidMoves(st)[0];
  assert.equal(Engine.applyAction(st, { seat: 1, type: 'edge', a, b }).ok, true);
  assert.equal(st.turn, 2);
  assert.equal(st.turnBanked, 0);
});
