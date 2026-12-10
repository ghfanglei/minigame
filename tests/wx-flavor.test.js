'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../wx-minigame/src/wx-flavor.js');

test('AI chatter: lines are short, open always fires, cooldown throttles, bubble fades', () => {
  for (const pool of Object.values(F.AI_LINES)) {
    for (const line of pool) assert.ok(Array.from(line).length <= 8, `too long: ${line}`);
  }
  const c = F.createAiChatter();
  c.reset(7);
  assert.equal(c.say('open', 1000, 700), true);
  assert.equal(c.active(1000), null, 'delayed start');
  assert.ok(c.active(1700 + 100).alpha > 0, 'fading in');
  assert.equal(c.active(1700 + 300 + 1000).alpha, 1, 'holding');
  assert.equal(c.active(1700 + 300 + 2200 + 500), null, 'gone after 2.9s');
  c.nextTurn(); c.nextTurn();
  assert.equal(c.say('steal', 9000), false, 'within cooldown (<3 turns)');
  c.nextTurn();
  assert.equal(c.say('steal', 9000), true);
  c.nextTurn(); c.nextTurn(); c.nextTurn();
  assert.equal(c.say('tight', 20000), true);
  c.nextTurn(); c.nextTurn(); c.nextTurn();
  assert.equal(c.say('tight', 30000), false, 'tight only once per game');
  assert.equal(c.say('aiLose', 31000), true, 'ending line ignores cooldown');
  const total = (() => { let n = 0; const d = F.createAiChatter(); d.reset(1); for (let i = 0; i < 40; i++) { d.nextTurn(); if (d.say('steal', i * 10000)) n++; } return n; })();
  assert.ok(total <= 14, 'never spams: at most 1 per 3 turns');
});

test('meteor scheduler fires every 15~22s and lives 700ms', () => {
  const m = F.createMeteorScheduler(() => 0.5);
  m.reset(0);
  assert.equal(m.update(1000), null);
  const first = m.update(10000);
  assert.ok(first, 'first meteor after initial delay');
  assert.equal(m.update(10000 + 699) !== null, true);
  assert.equal(m.update(10000 + 701), null);
  assert.equal(m.update(10000 + 15000 - 1), null, 'gap >= 15s');
  assert.ok(m.update(10000 + 18500 + 1), 'gap <= 22s');
});

test('star whispers: matched to mode and short', () => {
  const solo = F.pickStarWhisper({ resMode: 'solo', triCount: 9, seed: 0 });
  assert.match(solo, /9/);
  const streak = F.pickStarWhisper({ resMode: 'solo', isStreak: true, streakNum: 4 });
  assert.match(streak, /4 场星夜/);
  assert.match(F.pickStarWhisper({ resMode: 'couple', seed: 0 }), /温柔交汇/);
  assert.match(F.pickStarWhisper({ resMode: 'versus', won: false, margin: 5 }), /棋逢对手/);
  assert.match(F.pickStarWhisper({ resMode: 'versus', won: true, margin: 1 }), /险胜/);
  for (const s of [solo, streak, ...F.WHISPERS.couple, ...F.WHISPERS.versus]) {
    assert.ok(Array.from(s).length <= 18, `whisper too long: ${s}`);
  }
});

test('drawSpacedText centers chars with letter spacing', () => {
  const calls = [];
  const ctx = { textAlign: 'center', measureText: () => ({ width: 10 }), fillText: (c, x) => calls.push([c, x]) };
  F.drawSpacedText(ctx, '星光', 100, 0, 2);
  assert.deepEqual(calls, [['星', 89], ['光', 101]]);
  assert.equal(ctx.textAlign, 'center');
});
