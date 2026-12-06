'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');

const Engine = require('../engine.js');
const { createAppServer } = require('../server.js');

function playFullGameActions(opts = {}) {
  const st = Engine.createMatchState(opts);
  const actions = [];
  let rewoundOnce = false;
  let guard = 0;

  while (st.phase !== 'ended' && guard++ < 500) {
    if (st.phase === 'roll') {
      const act = { seat: st.turn, type: 'roll' };
      const res = Engine.applyAction(st, act);
      assert.equal(res.ok, true);
      actions.push(act);
    } else {
      const skill = st.turn === 1 ? (opts.playerSkill ?? 0.92) : undefined;
      const mv = Engine.chooseBestMove(st, skill);
      const act = { seat: st.turn, ...mv };
      const res = Engine.applyAction(st, act);
      assert.equal(res.ok, true);
      actions.push(act);

      if (opts.doRewind && !rewoundOnce && st.turn === 1 && st.phase !== 'ended' && mv.type === 'edge' && st._rewindCheckpoint) {
        rewoundOnce = true;
        const rw = { seat: 1, type: 'rewind' };
        assert.equal(Engine.applyAction(st, rw).ok, true);
        actions.push(rw);
      }
    }
  }
  assert.equal(st.phase, 'ended');
  return {
    actions,
    won: st.winner === 1,
    commercialScore: st.commercialScore,
    playerTrisCount: st.playerTrisCount
  };
}

test('BJT UTC+8 period keys handle daily 00:00 and Monday 00:00 boundaries accurately', () => {
  const { getBjtPeriodKeys } = require('../server/repo/sqlite-repo.js');
  // 2026-12-06 15:59:00 UTC == 2026-12-06 23:59:00 BJT (Sunday)
  const sunNight = getBjtPeriodKeys(new Date(Date.UTC(2026, 11, 6, 15, 59, 0)));
  assert.equal(sunNight.dailyKey, '2026-12-06');

  // 2026-12-06 16:00:00 UTC == 2026-12-07 00:00:00 BJT (Monday -> new day AND new ISO week!)
  const monStart = getBjtPeriodKeys(new Date(Date.UTC(2026, 11, 6, 16, 0, 0)));
  assert.equal(monStart.dailyKey, '2026-12-07');
  assert.notEqual(monStart.weeklyKey, sunNight.weeklyKey);
  assert.equal(monStart.prevDailyKey, '2026-12-06');
  assert.equal(monStart.prevWeeklyKey, sunNight.weeklyKey);
});

test('ReplayVerifier validates legitimate replays and blocks inflated score, excess props, and illegal moves', () => {
  const { ReplayVerifier } = require('../server/services/replay-verifier.js');
  const played = playFullGameActions({ mode: 'streak', stageNum: 1, seed: 4242, doRewind: true });

  const okRes = ReplayVerifier.verifyStageReplay({
    mode: 'streak',
    seed: 4242,
    stageNum: 1,
    actions: played.actions,
    usedProps: { rewind: 1, reroll: 0 },
    reportedScore: played.commercialScore
  });
  assert.equal(okRes.valid, true);
  assert.equal(okRes.verifiedScore, played.commercialScore);
  assert.equal(okRes.won, played.won);

  // Tampered score (+500)
  const badScore = ReplayVerifier.verifyStageReplay({
    mode: 'streak',
    seed: 4242,
    stageNum: 1,
    actions: played.actions,
    usedProps: { rewind: 1, reroll: 0 },
    reportedScore: played.commercialScore + 500
  });
  assert.equal(badScore.valid, false);
  assert.equal(badScore.reason, 'SCORE_MISMATCH');

  // Excess prop count (rewind: 2)
  const badProp = ReplayVerifier.verifyStageReplay({
    mode: 'streak',
    seed: 4242,
    stageNum: 1,
    actions: played.actions,
    usedProps: { rewind: 2, reroll: 0 },
    reportedScore: played.commercialScore
  });
  assert.equal(badProp.valid, false);
  assert.equal(badProp.reason, 'PROP_LIMIT_EXCEEDED');

  // Illegal edge step
  const badMove = ReplayVerifier.verifyStageReplay({
    mode: 'streak',
    seed: 4242,
    stageNum: 1,
    actions: [{ seat: 1, type: 'edge', a: 0, b: 1 }],
    usedProps: {},
    reportedScore: 0
  });
  assert.equal(badMove.valid, false);
  assert.match(badMove.reason, /^ILLEGAL_MOVE_AT_STEP_/);
});

test('Stage B HTTP API: streak lifecycle, snapshot resume, anti-cheat invalidation, daily limits, leaderboard, collection, 24h expiry & events', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-stageb-'));
  const tmpLb = path.join(tmpDir, 'lb.json');
  const tmpDb = path.join(tmpDir, 'thirdstar.db');
  const app = createAppServer({ leaderboardFile: tmpLb, dbFile: tmpDb, tickIntervalMs: 100 });
  await new Promise(res => app.server.listen(0, '127.0.0.1', res));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  async function api(route, method = 'GET', body) {
    const res = await fetch(`${base}${route}`, {
      method,
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined
    });
    const data = await res.json();
    return { status: res.status, data };
  }

  try {
    const uid = 'u_test_stageb_1';

    // 1. Profile & sensitive nickname filter
    const prof1 = await api(`/api/profile?userId=${uid}`);
    assert.equal(prof1.status, 200);
    assert.equal(prof1.data.user.userId, uid);

    const badNick = await api('/api/profile', 'POST', { userId: uid, nickname: '暴力外挂' });
    assert.equal(badNick.status, 400);
    assert.equal(badNick.data.error, 'CONTENT_BLOCKED');
    assert.match(badNick.data.message, /星尘/);

    const goodNick = await api('/api/profile', 'POST', { userId: uid, nickname: '暖纸旅人' });
    assert.equal(goodNick.status, 200);
    assert.equal(goodNick.data.user.nickname, '暖纸旅人');

    // 2. Start streak run + RUN_CONFLICT + snapshot save + resume
    const s1 = await api('/api/streak/start', 'POST', { userId: uid });
    assert.equal(s1.status, 200);
    assert.equal(s1.data.stageNum, 1);
    assert.ok(s1.data.runId);

    const conflict = await api('/api/streak/start', 'POST', { userId: uid });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.data.error, 'RUN_CONFLICT');

    const snapSave = await api('/api/streak/snapshot', 'POST', {
      userId: uid,
      runId: s1.data.runId,
      snapshot: { edges: [{ a: 0, b: 1, owner: 1 }], stageNum: 1 }
    });
    assert.equal(snapSave.status, 200);

    const resumed = await api('/api/streak/start', 'POST', { userId: uid, resume: true });
    assert.equal(resumed.status, 200);
    assert.equal(resumed.data.runId, s1.data.runId);
    assert.equal(resumed.data.snapshot.edges.length, 1);

    // 3. Play legitimate Stage 1 and settle -> advances to Stage 2 + earns stardust + posts to leaderboard
    let currentRun = s1.data;
    let played = playFullGameActions({ mode: 'streak', stageNum: 1, seed: currentRun.seed, playerSkill: 0.99 });
    for (let attempt = 0; !played.won && attempt < 5; attempt++) {
      const restarted = await api('/api/streak/start', 'POST', { userId: uid, restart: true });
      currentRun = restarted.data;
      played = playFullGameActions({ mode: 'streak', stageNum: 1, seed: currentRun.seed, playerSkill: 0.99 });
    }
    assert.equal(played.won, true, 'expected player to win Stage 1 vs Glimmer AI');

    const settle1 = await api('/api/streak/settle', 'POST', {
      userId: uid,
      runId: currentRun.runId,
      stageNum: 1,
      actions: played.actions,
      usedProps: { rewind: 0, reroll: 0 },
      reportedScore: played.commercialScore
    });
    assert.equal(settle1.status, 200);
    assert.equal(settle1.data.valid, true);
    assert.equal(settle1.data.won, true);
    assert.equal(settle1.data.verifiedScore, played.commercialScore);
    assert.equal(settle1.data.totalScore, played.commercialScore);
    assert.equal(settle1.data.nextStageNum, 2);
    assert.ok(typeof settle1.data.nextSeed === 'number');

    // 4. Tampered score on Stage 2 -> REPLAY_CHECK_FAILED & run invalidated
    const cheatPlay = playFullGameActions({ mode: 'streak', stageNum: 2, seed: settle1.data.nextSeed, playerSkill: 0.99 });
    const cheatSettle = await api('/api/streak/settle', 'POST', {
      userId: uid,
      runId: currentRun.runId,
      stageNum: 2,
      actions: cheatPlay.actions,
      usedProps: { rewind: 0, reroll: 0 },
      reportedScore: cheatPlay.commercialScore + 500
    });
    assert.equal(cheatSettle.status, 400);
    assert.equal(cheatSettle.data.valid, false);
    assert.equal(cheatSettle.data.error, 'REPLAY_CHECK_FAILED');

    const afterCheat = await api('/api/streak/start', 'POST', { userId: uid, resume: true });
    assert.notEqual(afterCheat.data.runId, currentRun.runId, 'invalidated run should be deactivated');

    // 5. Leaderboard query & INVALID_PERIOD_TYPE
    const lbDaily = await api(`/api/leaderboard?type=daily&userId=${uid}`);
    assert.equal(lbDaily.status, 200);
    assert.ok(lbDaily.data.top.length >= 1);
    assert.equal(lbDaily.data.me.bestScore, played.commercialScore);

    const lbWeekly = await api(`/api/leaderboard?type=weekly&userId=${uid}`);
    assert.equal(lbWeekly.status, 200);
    assert.equal(lbWeekly.data.me.bestScore, played.commercialScore);

    const lbBad = await api(`/api/leaderboard?type=yearly&userId=${uid}`);
    assert.equal(lbBad.status, 400);
    assert.equal(lbBad.data.error, 'INVALID_PERIOD_TYPE');

    // 6. Daily puzzle: 1 free + 2 ad retries = 3 max, 4th -> CHALLENGE_EXHAUSTED
    const dp1 = await api(`/api/daily-puzzle?userId=${uid}`);
    assert.equal(dp1.status, 200);
    assert.equal(dp1.data.freeUsed, 0);
    assert.equal(dp1.data.extraUsed, 0);

    for (let attempt = 0; attempt < 3; attempt++) {
      const dPlay = playFullGameActions({ mode: 'daily', seed: dp1.data.seed, playerSkill: 0.9 });
      const resD = await api('/api/daily-puzzle/settle', 'POST', {
        userId: uid,
        dateKey: dp1.data.dateKey,
        actions: dPlay.actions,
        usedProps: { rewind: 0, reroll: 0 },
        reportedScore: dPlay.commercialScore,
        adToken: attempt === 0 ? undefined : `tok_daily_${attempt}`
      });
      assert.equal(resD.status, 200);
      assert.equal(resD.data.valid, true);
      assert.ok(typeof resD.data.beatPercent === 'number');
    }

    const dPlay4 = playFullGameActions({ mode: 'daily', seed: dp1.data.seed, playerSkill: 0.9 });
    const exhausted = await api('/api/daily-puzzle/settle', 'POST', {
      userId: uid,
      dateKey: dp1.data.dateKey,
      actions: dPlay4.actions,
      usedProps: {},
      reportedScore: dPlay4.commercialScore,
      adToken: 'tok_daily_3'
    });
    assert.equal(exhausted.status, 400);
    assert.equal(exhausted.data.error, 'CHALLENGE_EXHAUSTED');

    // 7. Collection actions: double_star + light_star + skin_try
    const col0 = await api(`/api/collection?userId=${uid}`);
    assert.equal(col0.status, 200);
    const beforeDust = col0.data.collection.stardust;
    const dbl = await api('/api/collection/action', 'POST', {
      userId: uid,
      action: 'double_star',
      baseStardust: 2,
      adToken: 'tok_dbl_1'
    });
    assert.equal(dbl.status, 200);
    assert.equal(dbl.data.collection.stardust, beforeDust + 2);

    // Ad token replay blocked
    const dblReplay = await api('/api/collection/action', 'POST', {
      userId: uid,
      action: 'double_star',
      baseStardust: 2,
      adToken: 'tok_dbl_1'
    });
    assert.equal(dblReplay.status, 400);
    assert.equal(dblReplay.data.error, 'AD_TOKEN_ALREADY_USED');

    const lit = await api('/api/collection/action', 'POST', {
      userId: uid,
      action: 'light_star',
      themeId: 'spring_kite',
      starIdx: 0
    });
    assert.equal(lit.status, 200);
    assert.ok(lit.data.collection.litByTheme.spring_kite.includes(0));

    // 8. Events endpoint + PAYLOAD_OVERSIZE
    const evOk = await api('/api/events', 'POST', {
      userId: uid,
      events: [{ name: 'run_start', params: { stage: 1 }, ts: Date.now() }]
    });
    assert.equal(evOk.status, 200);
    assert.equal(evOk.data.accepted, 1);

    const tooMany = Array.from({ length: 51 }, (_, i) => ({ name: 'ad_icon_show', params: { i }, ts: Date.now() }));
    const evBig = await api('/api/events', 'POST', { userId: uid, events: tooMany });
    assert.equal(evBig.status, 400);
    assert.equal(evBig.data.error, 'PAYLOAD_OVERSIZE');

    // 9. 24h expired streak auto-settle
    const uidExp = 'u_expired_24h';
    const expRun = await api('/api/streak/start', 'POST', { userId: uidExp });
    assert.equal(expRun.status, 200);
    const expPlay = playFullGameActions({ mode: 'streak', stageNum: 1, seed: expRun.data.seed, playerSkill: 0.99 });
    await api('/api/streak/settle', 'POST', {
      userId: uidExp,
      runId: expRun.data.runId,
      stageNum: 1,
      actions: expPlay.actions,
      usedProps: {},
      reportedScore: expPlay.commercialScore
    });
    // Simulate 25h old update timestamp in DB directly via repo
    app.sqliteRepo.db.prepare('UPDATE streak_runs SET updated_at = ? WHERE run_id = ?').run(
      Date.now() - 25 * 3600 * 1000,
      expRun.data.runId
    );
    const settledCount = app.sqliteRepo.scores.settleExpiredRuns(24);
    assert.equal(settledCount.changes, 1);
    assert.equal(app.sqliteRepo.scores.getActiveRun(uidExp), null);
  } finally {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
