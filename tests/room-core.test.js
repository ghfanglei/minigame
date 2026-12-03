'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../engine.js');
const {
  RoomManager,
  DailyLeaderboard,
  TURN_LIMIT_MS,
  STEP_FLOOR_MS,
  OFFLINE_AUTO_MS,
  AI_STEP_MS
} = require('../room-core.js');

test('room lifecycle: create, join, AI seat fill, unauthorized action rejection, and rematch win tracking', () => {
  let now = 1000;
  const changes = [];
  const rm = new RoomManager({
    engine: Engine,
    nowFn: () => now,
    onRoomChanged: (code, meta) => changes.push({ code, meta })
  });

  const c1 = rm.createRoom({ clientId: 'tab-1', name: '阿星', maxPlayers: 3, presetKey: 'pulsar', now });
  assert.equal(c1.ok, true);
  assert.equal(c1.mySeat, 1);
  const code = c1.room.code;
  assert.match(code, /^\d{4}$/);
  assert.equal(c1.room.status, 'waiting');
  assert.equal(c1.room.hostSeat, 1);

  const c2 = rm.joinRoom({ code, clientId: 'tab-2', name: '小月', now });
  assert.equal(c2.ok, true);
  assert.equal(c2.reconnected, false);
  assert.equal(c2.mySeat, 2);

  // Non-host cannot toggle AI or start match
  assert.equal(rm.setSeatAI({ code, clientId: 'tab-2', seat: 3, enabled: true }).ok, false);
  assert.equal(rm.startMatch({ code, clientId: 'tab-2', seed: 12345, now }).ok, false);

  const aiRes = rm.setSeatAI({ code, clientId: 'tab-1', seat: 3, enabled: true });
  assert.equal(aiRes.ok, true);
  assert.equal(aiRes.room.seats.find(s => s.seat === 3).type, 'ai');

  const started = rm.startMatch({ code, clientId: 'tab-1', seed: 12345, now });
  assert.equal(started.ok, true);
  assert.equal(started.room.status, 'playing');
  assert.equal(started.room.match.playerCount, 3);
  assert.equal(started.room.match.stars.length, 18);

  // Out-of-turn client rejected without mutating state
  const badOutTurn = rm.submitAction({ code, clientId: 'tab-2', action: { type: 'roll' }, now });
  assert.equal(badOutTurn.ok, false);
  assert.equal(rm.getPublicRoom(code).match.phase, 'roll');

  // Seat spoofing rejected even on own turn if mismatched seat is supplied
  const badSpoof = rm.submitAction({ code, clientId: 'tab-1', action: { seat: 2, type: 'roll' }, now });
  assert.equal(badSpoof.ok, false);
  assert.equal(rm.getPublicRoom(code).match.phase, 'roll');

  // Disconnect humans and advance time until AI + offline auto-play finish the match
  rm.markDisconnected({ clientId: 'tab-1', now });
  rm.markDisconnected({ clientId: 'tab-2', now });
  let guard = 0;
  while (rm.getPublicRoom(code).status === 'playing' && guard++ < 500) {
    now += OFFLINE_AUTO_MS + 10;
    rm.tick(now);
  }

  const endedRoom = rm.getPublicRoom(code, 'tab-1');
  assert.equal(endedRoom.status, 'ended');
  assert.ok(Array.isArray(endedRoom.standings));
  assert.equal(endedRoom.standings.length, 3);

  const winners = endedRoom.standings.filter(s => s.rank === 1).map(s => s.seat);
  assert.ok(winners.length >= 1);
  for (const seat of endedRoom.seats) {
    assert.equal(seat.wins, winners.includes(seat.seat) ? 1 : 0);
  }

  // Rematch in the same room preserves accumulated wins
  rm.joinRoom({ code, clientId: 'tab-1', name: '阿星', now });
  rm.joinRoom({ code, clientId: 'tab-2', name: '小月', now });
  const rematch = rm.startMatch({ code, clientId: code ? 'tab-1' : '', seed: 54321, now });
  assert.equal(rematch.ok, true);
  assert.equal(rematch.room.status, 'playing');
  for (const seat of rematch.room.seats) {
    assert.equal(seat.wins, winners.includes(seat.seat) ? 1 : 0);
  }
  assert.ok(changes.length > 0);

  // Public room is structuredClone-safe and omits raw clientId tokens
  const cloned = structuredClone(rematch.room);
  assert.equal(cloned.code, code);
  for (const s of cloned.seats) {
    assert.equal('clientId' in s, false);
  }
});

test('25s turn timeout, 10s step floor extension, and 3s disconnect auto-play + reconnect recovery', () => {
  let now = 10_000;
  const rm = new RoomManager({ engine: Engine, nowFn: () => now });
  const { room } = rm.createRoom({ clientId: 'p1', name: 'P1', maxPlayers: 2, presetKey: 'gold', now });
  rm.joinRoom({ code: room.code, clientId: 'p2', name: 'P2', now });
  rm.startMatch({ code: room.code, clientId: 'p1', seed: 888, now });

  // Advance past 25s without P1 rolling -> tick auto-plays P1's entire turn and passes turn to P2
  now += TURN_LIMIT_MS + 50;
  const evs = rm.tick(now);
  assert.ok(evs.some(e => e.kind === 'timeout' && e.seat === 1));
  assert.equal(rm.getPublicRoom(room.code).match.turn, 2);

  // P2 disconnects -> deadline shortened to OFFLINE_AUTO_MS (3s)
  const affected = rm.markDisconnected({ clientId: 'p2', now });
  assert.deepEqual(affected, [room.code]);
  now += OFFLINE_AUTO_MS + 50;
  const evs2 = rm.tick(now);
  assert.ok(evs2.some(e => e.kind === 'offline' && e.seat === 2));
  assert.equal(rm.getPublicRoom(room.code).match.turn, 1);

  // P2 reconnects with same clientId -> reclaims seat 2 and clears offline flag
  const rec = rm.joinRoom({ code: room.code, clientId: 'p2', name: 'P2', now });
  assert.equal(rec.ok, true);
  assert.equal(rec.reconnected, true);
  assert.equal(rec.mySeat, 2);
  assert.equal(rec.room.seats.find(s => s.seat === 2).offline, false);

  // Step floor extension: when P1 rolls >= 2 steps (or rerolls to >= 2) and draws near the end of 25s,
  // turnDeadline extends to at least now + STEP_FLOOR_MS (10s)
  now += 22_000; // only ~3s left of the 25s turn budget
  let rolled = rm.submitAction({ code: room.code, clientId: 'p1', action: { type: 'roll' }, now });
  assert.equal(rolled.ok, true);
  if (rolled.room.match.stepsLeft < 2 && rolled.room.match.rerolls[1] > 0) {
    rolled = rm.submitAction({ code: room.code, clientId: 'p1', action: { type: 'reroll' }, now });
    assert.equal(rolled.ok, true);
  }
  assert.ok(rolled.room.match.stepsLeft >= 2, 'expected >= 2 steps to verify STEP_FLOOR_MS extension');
  const validMoves = Engine.getAllValidMoves(rolled.room.match);
  const [a, b] = validMoves[0];
  const drawn = rm.submitAction({
    code: room.code,
    clientId: 'p1',
    action: { type: 'edge', a, b },
    now
  });
  assert.equal(drawn.ok, true);
  assert.ok(drawn.room.match.stepsLeft > 0);
  assert.ok(drawn.room.turnDeadline >= now + STEP_FLOOR_MS);
});

test('non-contiguous seat compaction, configureRoom tail guards, and step-by-step AI tick rhythm', () => {
  let now = 5000;
  const rm = new RoomManager({ engine: Engine, nowFn: () => now });
  const { room } = rm.createRoom({ clientId: 'h1', name: 'Host1', maxPlayers: 4, presetKey: 'intro', now });
  const code = room.code;

  rm.joinRoom({ code, clientId: 'h2', name: 'Player2', now });
  rm.joinRoom({ code, clientId: 'h3', name: 'Player3', now });
  rm.setSeatAI({ code, clientId: 'h1', seat: 4, enabled: true });

  // Shrinking maxPlayers from 4 to 3 succeeds because seat 4 is AI, not human
  const shrinkOk = rm.configureRoom({ code, clientId: 'h1', maxPlayers: 3, presetKey: 'mist' });
  assert.equal(shrinkOk.ok, true);
  assert.equal(shrinkOk.room.maxPlayers, 3);
  assert.equal(shrinkOk.room.presetKey, 'mist');

  // Shrinking from 3 to 2 fails because seat 3 has a human ('h3')
  const shrinkBad = rm.configureRoom({ code, clientId: 'h1', maxPlayers: 2 });
  assert.equal(shrinkBad.ok, false);
  assert.equal(rm.getPublicRoom(code).maxPlayers, 3);

  // Grow back to 4, put AI at seat 4, and have h1 + h2 leave -> h3 (at seat 3) becomes host, seat 1 & 2 empty, seat 4 AI
  assert.equal(rm.configureRoom({ code, clientId: 'h1', maxPlayers: 4 }).ok, true);
  assert.equal(rm.setSeatAI({ code, clientId: 'h1', seat: 4, enabled: true }).ok, true);
  assert.equal(rm.leaveRoom({ code, clientId: 'h2', now }).ok, true);
  assert.equal(rm.leaveRoom({ code, clientId: 'h1', now }).ok, true);

  const beforeStart = rm.getPublicRoom(code, 'h3');
  assert.equal(beforeStart.hostSeat, 3);
  assert.equal(beforeStart.mySeat, 3);

  // Start match compacts [seat 3 (h3), seat 4 (AI)] -> seat 1 (h3, host) and seat 2 (AI)
  const started = rm.startMatch({ code, clientId: 'h3', seed: 99, now });
  assert.equal(started.ok, true);
  assert.equal(started.room.hostSeat, 1);
  assert.equal(started.room.mySeat, 1);
  assert.equal(started.room.match.playerCount, 2);
  assert.equal(started.room.seats[0].name, 'Player3');
  assert.equal(started.room.seats[1].type, 'ai');

  // Finish human seat 1's turn so seat 2 (AI) is up next
  rm.submitAction({ code, clientId: 'h3', action: { type: 'roll' }, now });
  while (rm.getPublicRoom(code).match.turn === 1 && rm.getPublicRoom(code).status === 'playing') {
    const m = Engine.chooseBestMove(rm.getPublicRoom(code).match);
    rm.submitAction({ code, clientId: 'h3', action: m, now });
  }
  assert.equal(rm.getPublicRoom(code).match.turn, 2);
  assert.equal(rm.getPublicRoom(code).match.phase, 'roll');

  // Before AI_STEP_MS (480ms), tick does nothing
  now += AI_STEP_MS - 20;
  assert.equal(rm.tick(now).length, 0);

  // At AI_STEP_MS, AI executes exactly 1 step (roll -> phase becomes 'draw'), preserving step-by-step rhythm
  now += 25;
  const aiTick1 = rm.tick(now);
  assert.equal(aiTick1.length, 1);
  assert.equal(aiTick1[0].kind, 'ai');
  assert.equal(aiTick1[0].seat, 2);
  assert.equal(aiTick1[0].events[0].type, 'rolled');
  assert.equal(rm.getPublicRoom(code).match.phase, 'draw');
});

test('DailyLeaderboard keeps Top 10 sorted by score DESC then earlier timestamp ASC', () => {
  const lb = new DailyLeaderboard();
  for (let i = 1; i <= 12; i++) {
    lb.submit({ dateKey: '2026-12-02', name: `U${i}`, score: i * 2, seed: 1, now: 1000 + i });
  }
  const tieRes = lb.submit({ dateKey: '2026-12-02', name: 'TieLater', score: 24, seed: 1, now: 5000 });
  assert.equal(tieRes.rank, 2);

  const lowRes = lb.submit({ dateKey: '2026-12-02', name: 'TooLow', score: 1, seed: 1, now: 6000 });
  assert.equal(lowRes.rank, null);

  const top = lb.getTop('2026-12-02');
  assert.equal(top.length, 10);
  assert.equal(top[0].name, 'U12');
  assert.equal(top[0].rank, 1);
  assert.equal(top[1].name, 'TieLater');
  assert.equal(top[1].rank, 2);

  // Round-trip persistence via toJSON -> new DailyLeaderboard(saved)
  const restored = new DailyLeaderboard(JSON.parse(JSON.stringify(lb.toJSON())));
  assert.deepEqual(restored.getTop('2026-12-02'), top);
});

test('browser UMD global export, defensive snapshot isolation, and offline direct action deadline recovery', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const vm = require('node:vm');

  // 1. Browser UMD global loading without CommonJS module/require
  const sandbox = { window: {} };
  sandbox.globalThis = sandbox;
  sandbox.window = sandbox;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../engine.js'), 'utf8'), sandbox);
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../room-core.js'), 'utf8'), sandbox);
  assert.equal(typeof sandbox.ThirdStarRoomCore.RoomManager, 'function');
  assert.equal(typeof sandbox.ThirdStarRoomCore.DailyLeaderboard, 'function');

  // 2. Defensive snapshot isolation + offline direct action restores full turn deadline
  let now = 20_000;
  const rm = new sandbox.ThirdStarRoomCore.RoomManager({ nowFn: () => now });
  const { room } = rm.createRoom({ clientId: 'u1', name: 'U1', maxPlayers: 2, now });
  rm.joinRoom({ code: room.code, clientId: 'u2', name: 'U2', now });
  rm.startMatch({ code: room.code, clientId: 'u1', seed: 321, now });

  const snap = rm.getPublicRoom(room.code, 'u1');
  snap.seats[0].name = 'MUTATED';
  snap.match.scores[1] = 999;
  assert.equal(rm.getPublicRoom(room.code, 'u1').seats[0].name, 'U1');
  assert.equal(rm.getPublicRoom(room.code, 'u1').match.scores[1], 0);

  // Mark u1 disconnected at t=20_000 -> deadline drops to 23_000
  rm.markDisconnected({ clientId: 'u1', now });
  assert.equal(rm.getPublicRoom(room.code).turnDeadline, now + OFFLINE_AUTO_MS);

  // At t=21_000, u1 directly submits roll action -> offline clears AND deadline restores to 45_000
  now += 1000;
  const rollRes = rm.submitAction({ code: room.code, clientId: 'u1', action: { type: 'roll' }, now });
  assert.equal(rollRes.ok, true);
  assert.equal(rollRes.room.seats[0].offline, false);
  assert.equal(rollRes.room.turnDeadline, 20_000 + TURN_LIMIT_MS);
});

