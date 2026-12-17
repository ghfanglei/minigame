'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const Engine = require('../wx-minigame/cloudfunctions/starGame/shared/engine.js');
const { createWxRoomSocket } = require('../wx-minigame/src/wx-room-socket.js');
const { createWxTransport } = require('../wx-minigame/src/wx-transport.js');
const { createMockCloudHub } = require('./helpers/mock-cloud-env.js');

async function waitFor(predicate, timeoutMs = 3000, label = 'condition') {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 15));
  }
  throw new Error(`Timed out waiting for: ${label}`);
}

test('starGame cloud function: loginOrUpdateProfile syncs OPENID, nickname and stats', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const alice = hub.createClient('openid_alice_001');

  const r1 = await alice.call({ action: 'loginOrUpdateProfile', nickname: '林星河' });
  assert.equal(r1.ok, true);
  assert.equal(r1.openid, 'openid_alice_001');
  assert.equal(r1.user.nickname, '林星河');
  assert.equal(r1.user.wins, 0);

  // Generic WeChat placeholder must not overwrite custom nickname
  const r2 = await alice.call({ action: 'loginOrUpdateProfile', nickname: '微信用户' });
  assert.equal(r2.ok, true);
  assert.equal(r2.user.nickname, '林星河');

  // Explicit new custom nickname updates user record
  const r3 = await alice.call({ action: 'loginOrUpdateProfile', nickname: '星河漫游' });
  assert.equal(r3.ok, true);
  assert.equal(r3.user.nickname, '星河漫游');

  // Missing OPENID is rejected
  const anon = hub.createClient('');
  const rAnon = await anon.call({ action: 'loginOrUpdateProfile' });
  assert.equal(rAnon.ok, false);
  assert.equal(rAnon.error, 'missing_openid');
});

test('starGame cloud function: full room lifecycle (create -> join -> start -> roll/move -> concurrency & auth guards -> leave)', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const host = hub.createClient('openid_host');
  const guest = hub.createClient('openid_guest');
  const intruder = hub.createClient('openid_intruder');

  // 1. Create room
  const created = await host.call({ action: 'createRoom', nickname: '房主甲', maxPlayers: 4, presetKey: 'pulsar' });
  assert.equal(created.ok, true);
  assert.match(created.room.code, /^\d{4}$/);
  assert.equal(created.mySeat, 1);
  assert.equal(created.room.version, 1);
  const { roomId } = created;
  const { code } = created.room;

  // Cannot start with only 1 player
  const earlyStart = await host.call({ action: 'startMatch', roomId });
  assert.equal(earlyStart.ok, false);
  assert.equal(earlyStart.error, 'not_enough_players');

  // 2. Guest joins by 4-digit code
  const joined = await guest.call({ action: 'joinRoom', code, nickname: '好友乙' });
  assert.equal(joined.ok, true);
  assert.equal(joined.roomId, roomId);
  assert.equal(joined.mySeat, 2);
  assert.equal(joined.room.version, 2);

  // 3. Non-host cannot start match
  const guestStart = await guest.call({ action: 'startMatch', roomId });
  assert.equal(guestStart.ok, false);
  assert.equal(guestStart.error, 'not_host');

  // 4. Host starts match with deterministic seed
  const started = await host.call({ action: 'startMatch', roomId, seed: 20261210 });
  assert.equal(started.ok, true);
  assert.equal(started.room.status, 'playing');
  assert.equal(started.room.match.turn, 1);
  assert.equal(started.room.match.phase, 'roll');
  assert.equal(started.room.version, 3);

  // 5. Out-of-turn & intruder guards
  const guestEarlyRoll = await guest.call({ action: 'roll', roomId });
  assert.equal(guestEarlyRoll.ok, false);
  assert.equal(guestEarlyRoll.error, 'not_your_turn');

  const intruderRoll = await intruder.call({ action: 'roll', roomId });
  assert.equal(intruderRoll.ok, false);
  assert.equal(intruderRoll.error, 'not_in_room');

  // 6. Optimistic concurrency check (stale expectedVersion rejected)
  const staleRoll = await host.call({ action: 'roll', roomId, expectedVersion: 1 });
  assert.equal(staleRoll.ok, false);
  assert.equal(staleRoll.error, 'version_conflict');

  // 7. Concurrent double roll: only one succeeds, second sees invalid_phase / version_conflict
  const [rollA, rollB] = await Promise.all([
    host.call({ action: 'roll', roomId, expectedVersion: 3 }),
    host.call({ action: 'roll', roomId, expectedVersion: 3 })
  ]);
  const successes = [rollA, rollB].filter((r) => r.ok);
  const failures = [rollA, rollB].filter((r) => !r.ok);
  assert.equal(successes.length, 1, 'Exactly one concurrent roll should succeed');
  assert.equal(failures.length, 1, 'Second concurrent roll must be blocked');
  assert.equal(failures[0].error, 'version_conflict');

  let currentRoom = successes[0].room;
  assert.equal(currentRoom.match.phase, 'draw');

  // 8. Illegal move rejected by shared/engine.js
  const badMove = await host.call({ action: 'move', roomId, a: 0, b: 0, expectedVersion: currentRoom.version });
  assert.equal(badMove.ok, false);

  // 9. Host finishes turn with legal moves -> turn passes to Guest (Seat 2)
  let safety = 0;
  while (currentRoom.match.turn === 1 && currentRoom.match.phase === 'draw' && safety++ < 12) {
    const mv = Engine.chooseBestMove(currentRoom.match, 0.8);
    assert.ok(mv, 'Host should have a legal move');
    const moveRes = await host.call({
      action: 'move',
      roomId,
      a: mv.a,
      b: mv.b,
      expectedVersion: currentRoom.version
    });
    assert.equal(moveRes.ok, true);
    assert.equal(moveRes.version, currentRoom.version + 1);
    currentRoom = moveRes.room;
  }

  assert.equal(currentRoom.match.turn, 2, 'Turn must pass to Guest seat 2');
  assert.equal(currentRoom.match.phase, 'roll');

  // 10. Guest rolls and makes a legal move
  const guestRoll = await guest.call({ action: 'roll', roomId, expectedVersion: currentRoom.version });
  assert.equal(guestRoll.ok, true);
  currentRoom = guestRoll.room;
  const gMove = Engine.chooseBestMove(currentRoom.match, 0.8);
  assert.ok(gMove);
  const gMoveRes = await guest.call({
    action: 'move',
    roomId,
    a: gMove.a,
    b: gMove.b,
    expectedVersion: currentRoom.version
  });
  assert.equal(gMoveRes.ok, true);

  // 11. Both players leave -> room is cleaned up
  const leave1 = await guest.call({ action: 'leaveRoom', roomId });
  assert.equal(leave1.ok, true);
  assert.equal(leave1.closed, false);

  const leave2 = await host.call({ action: 'leaveRoom', roomId });
  assert.equal(leave2.ok, true);
  assert.equal(leave2.closed, true);

  const rejoinClosed = await host.call({ action: 'joinRoom', code });
  assert.equal(rejoinClosed.ok, false);
  assert.equal(rejoinClosed.error, 'room_not_found');
});

test('starGame cloud function: 15-minute waiting room expiration', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const host = hub.createClient('openid_ttl_host');
  const guest = hub.createClient('openid_ttl_guest');

  const created = await host.call({ action: 'createRoom', nickname: '守夜人', maxPlayers: 4 });
  assert.equal(created.ok, true);
  const { code } = created.room;

  // At 14 minutes -> still joinable
  hub.advanceTime(14 * 60 * 1000);
  const stillOk = await guest.call({ action: 'joinRoom', code, nickname: '旅人' });
  assert.equal(stillOk.ok, true);

  // Advance another 16 minutes without activity -> expired
  hub.advanceTime(16 * 60 * 1000);
  const expiredJoin = await hub.createClient('openid_late').call({ action: 'joinRoom', code, nickname: '迟到者' });
  assert.equal(expiredJoin.ok, false);
  assert.equal(expiredJoin.error, 'room_not_found');
});

test('starGame cloud function: submitScore & getLeaderboard ranking', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const p1 = hub.createClient('openid_lb_1');
  const p2 = hub.createClient('openid_lb_2');
  const p3 = hub.createClient('openid_lb_3');

  const s1 = await p1.call({ action: 'submitScore', type: 'daily', periodKey: '2026-12-10', score: 1200, nickname: '星尘一' });
  assert.equal(s1.ok, true);
  assert.equal(s1.bestScore, 1200);

  // Lower score should NOT downgrade bestScore
  const s1Lower = await p1.call({ action: 'submitScore', type: 'daily', periodKey: '2026-12-10', score: 800, nickname: '星尘一' });
  assert.equal(s1Lower.ok, true);
  assert.equal(s1Lower.bestScore, 1200);

  await p2.call({ action: 'submitScore', type: 'daily', periodKey: '2026-12-10', score: 2500, nickname: '星尘二' });
  await p3.call({ action: 'submitScore', type: 'daily', periodKey: '2026-12-10', score: 1800, nickname: '星尘三' });

  const board = await p1.call({ action: 'getLeaderboard', type: 'daily', periodKey: '2026-12-10' });
  assert.equal(board.ok, true);
  assert.equal(board.top.length, 3);
  assert.equal(board.top[0].nickname, '星尘二');
  assert.equal(board.top[0].score, 2500);
  assert.equal(board.top[1].nickname, '星尘三');
  assert.equal(board.top[2].nickname, '星尘一');
  assert.equal(board.me.rank, 3);
  assert.equal(board.me.bestScore, 1200);
  assert.equal(board.nextRival.nickname, '星尘三');
});

test('Client wx-room-socket & wx-transport: rooms.watch realtime sync, onShow reconnect, and watcher.close() leak check', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const hostClient = hub.createClient('openid_client_host');
  const guestClient = hub.createClient('openid_client_guest');

  const hostTransport = createWxTransport({ wxEnv: { cloud: hostClient.clientCloud } });
  const loginRes = await hostTransport.wxLogin({ nickname: '云端房主' });
  assert.equal(loginRes.ok, true);
  assert.equal(loginRes.userId, 'openid_client_host');

  let hostRoom = null;
  let guestRoom = null;
  const hostSock = createWxRoomSocket({
    wxEnv: { cloud: hostClient.clientCloud },
    getPlayerName: () => '云端房主',
    onRoomState: (msg) => { hostRoom = msg.room; }
  });
  const guestSock = createWxRoomSocket({
    wxEnv: { cloud: guestClient.clientCloud },
    getPlayerName: () => '云端好友',
    onRoomState: (msg) => { guestRoom = msg.room; }
  });

  await hostSock.createRoom('云端房主', 4);
  assert.ok(hostRoom && hostRoom.code);
  assert.equal(hub.getActiveWatcherCount(), 1, 'Host should have 1 active watcher');

  await guestSock.joinRoom(hostRoom.code, '云端好友');
  await waitFor(() => hostRoom && hostRoom.seats.filter((s) => s.type === 'human').length === 2, 2000, 'host receives guest via watch');
  assert.equal(hub.getActiveWatcherCount(), 2, 'Host + Guest should have 2 active watchers');

  // Simulate watcher drop (e.g. backgrounding) -> ensureConnected (wx.onShow) restores watcher cleanly
  hub.dropWatchersForDoc(hostRoom.roomId);
  assert.equal(hostSock.isConnected(), false);
  await hostSock.ensureConnected('云端房主');
  assert.equal(hostSock.isConnected(), true);
  await guestSock.ensureConnected('云端好友');
  assert.equal(guestSock.isConnected(), true);
  assert.equal(hub.getActiveWatcherCount(), 2, 'Reconnect must not leak duplicate watchers');

  // Host switches roomMode to 'couple' + presetKey to 'couple_heart' -> Guest receives realtime update via watch
  await hostSock.updateRoomConfig({ roomMode: 'couple', presetKey: 'couple_heart' });
  await waitFor(() => guestRoom && guestRoom.roomMode === 'couple' && guestRoom.presetKey === 'couple_heart', 2000, 'guest receives roomMode/presetKey update via watch');

  // Non-host cannot change room config
  const guestCfgRes = await guestSock.updateRoomConfig({ roomMode: 'versus' });
  assert.equal(guestCfgRes.ok, false);
  assert.equal(guestCfgRes.error, 'not_host');

  // Host starts match -> Guest receives playing state via watch
  await hostSock.startMatch(20261210);
  await waitFor(() => guestRoom && guestRoom.status === 'playing' && guestRoom.match && guestRoom.match.config.isCouple === true, 2000, 'guest receives playing match via watch');

  // Host rolls -> Guest sees draw phase via watch
  await hostSock.sendAction({ type: 'roll' });
  await waitFor(() => guestRoom && guestRoom.match && guestRoom.match.phase === 'draw', 2000, 'guest receives roll via watch');

  // Leaving room closes both watchers -> 0 active watchers remaining
  hostSock.leaveRoom();
  guestSock.leaveRoom();
  assert.equal(hub.getActiveWatcherCount(), 0, 'Leaving room must close all watchers to prevent leaks');
});

test('starGame cloud function: msgSecCheck rejects unsafe nickname and blocks room bypass', async () => {
  const { createStarGameHandler } = require('../wx-minigame/cloudfunctions/starGame/index.js');
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const secCalls = [];
  const handler = createStarGameHandler({
    cloud: {
      getWXContext: () => ({ OPENID: 'openid_sec_test' }),
      database: () => hub.db,
      openapi: {
        security: {
          async msgSecCheck(args) {
            secCalls.push(args);
            if (String(args.content).includes('违规词')) {
              return { errCode: 0, result: { suggest: 'risky', label: 20001 } };
            }
            return { errCode: 0, result: { suggest: 'pass', label: 100 } };
          }
        }
      }
    },
    engine: Engine,
    nowFn: () => 1_700_000_000_000
  });

  const blocked = await handler({ action: 'loginOrUpdateProfile', nickname: '测试违规词' });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.error, 'unsafe_content');
  assert.equal(secCalls.length, 1);
  assert.equal(secCalls[0].version, 2);
  assert.equal(secCalls[0].scene, 1);

  const localBlocked = await handler({ action: 'loginOrUpdateProfile', nickname: '专业赌博平台' });
  assert.equal(localBlocked.ok, false);
  assert.equal(localBlocked.error, 'unsafe_content');

  const passed = await handler({ action: 'loginOrUpdateProfile', nickname: '观星旅人' });
  assert.equal(passed.ok, true);
  assert.equal(passed.user.nickname, '观星旅人');

  // Unsafe nickname passed to createRoom must fall back to verified nickname instead of bypassing
  const created = await handler({ action: 'createRoom', nickname: '测试违规词', maxPlayers: 2, presetKey: 'pulsar' });
  assert.equal(created.ok, true);
  assert.equal(created.room.seats[0].name, '观星旅人');
});

test('starGame cloud function: leaderboard assigns distinct per-openid default nicknames and backfills real WeChat nicknames', async () => {
  const hub = createMockCloudHub({ initialNow: 1_700_000_000_000 });
  const cFang = hub.createClient('openid_fang_001');
  const cA = hub.createClient('openid_anon_alpha');
  const cB = hub.createClient('openid_anon_beta');

  await cFang.call({ action: 'loginOrUpdateProfile', nickname: '方磊' });
  await cFang.call({ action: 'submitScore', type: 'weekly', score: 3250, stageNum: 5 });

  // Simulate legacy scores rows stored with identical generic '星旅人'
  await cA.call({ action: 'submitScore', type: 'weekly', score: 500, stageNum: 2, nickname: '星旅人' });
  await cB.call({ action: 'submitScore', type: 'weekly', score: 400, stageNum: 1, nickname: '星旅人' });

  // Force raw DB rows to legacy literal '星旅人' to verify instant healing of existing data
  const scoresCol = hub.db.collection('scores');
  const rawDocs = await scoresCol.where({ type: 'weekly' }).get();
  for (const d of rawDocs.data || []) {
    if (d.openid === 'openid_anon_alpha' || d.openid === 'openid_anon_beta') {
      await scoresCol.doc(d._id).update({ data: { nickname: '星旅人' } });
    }
  }

  const lb1 = await cFang.call({ action: 'getLeaderboard', type: 'weekly', limit: 20 });
  assert.equal(lb1.ok, true);
  assert.equal(lb1.top.length, 3);
  assert.equal(lb1.top[0].nickname, '方磊');
  assert.notEqual(lb1.top[1].nickname, '星旅人', 'Unauthenticated player 2 must not show generic 星旅人');
  assert.notEqual(lb1.top[2].nickname, '星旅人', 'Unauthenticated player 3 must not show generic 星旅人');
  assert.notEqual(lb1.top[1].nickname, lb1.top[2].nickname, 'Distinct openids must get distinct default starry names');
  assert.match(lb1.top[1].nickname, /^星旅·/);
  assert.match(lb1.top[2].nickname, /^星旅·/);

  // Deterministic across repeated reads
  const lb1Repeat = await cFang.call({ action: 'getLeaderboard', type: 'weekly', limit: 20 });
  assert.equal(lb1Repeat.top[1].nickname, lb1.top[1].nickname);
  assert.equal(lb1Repeat.top[2].nickname, lb1.top[2].nickname);

  // When player 2 authorizes their real WeChat nickname, both users and all scores backfill immediately!
  const upA = await cA.call({ action: 'loginOrUpdateProfile', nickname: '陈小星' });
  assert.equal(upA.ok, true);
  assert.equal(upA.user.nickname, '陈小星');

  const lb2 = await cFang.call({ action: 'getLeaderboard', type: 'weekly', limit: 20 });
  assert.equal(lb2.top[0].nickname, '方磊');
  assert.equal(lb2.top[1].nickname, '陈小星', 'Real WeChat nickname must replace placeholder across leaderboard');
  assert.equal(lb2.top[2].nickname, lb1.top[2].nickname);
});
