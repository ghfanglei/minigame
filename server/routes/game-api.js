'use strict';

const crypto = require('node:crypto');
const Engine = require('../../engine.js');
const { getStageProfile, rollReplacementSeed } = require('../../src/core/streak-config.js');
const { calcStardustFromTriangles } = require('../../src/data/collection-catalog.js');
const { getBjtPeriodKeys } = require('../repo/sqlite-repo.js');
const { ReplayVerifier } = require('../services/replay-verifier.js');

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function randomSeed32() {
  return crypto.randomBytes(4).readUInt32BE(0) || 1;
}

function makeRunId() {
  return 'run_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
}

function handleGameApiRequest(req, res, reqUrl, pathname, { sqliteRepo, readJsonBody }) {
  if (!pathname.startsWith('/api/')) return false;

  // Preserve legacy /api/daily-leaderboard route in server.js
  if (pathname === '/api/daily-leaderboard') return false;

  (async () => {
    try {
      // 1. User Profile
      if (pathname === '/api/profile') {
        if (req.method === 'GET') {
          const userId = (reqUrl.searchParams.get('userId') || '').trim();
          if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
          const user = sqliteRepo.users.ensureUser(userId);
          const collection = sqliteRepo.users.getCollection(userId);
          const activeRun = sqliteRepo.scores.getActiveRun(userId);
          const honors = sqliteRepo.leaderboards.getUserHonors(userId);
          return sendJson(res, 200, { user, collection, activeRun, honors });
        }
        if (req.method === 'POST') {
          const body = await readJsonBody(req);
          const userId = String(body.userId || '').trim();
          if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
          if (body.nickname !== undefined) {
            const up = sqliteRepo.users.updateNickname(userId, body.nickname);
            if (!up.ok) return sendJson(res, 400, up);
            return sendJson(res, 200, { user: up.user });
          }
          const user = sqliteRepo.users.ensureUser(userId);
          return sendJson(res, 200, { user });
        }
        return sendJson(res, 405, { error: 'METHOD_NOT_ALLOWED' });
      }

      // 1b. WeChat Mini Game Silent Login (jscode2session or deterministic dev fallback)
      if (pathname === '/api/wx/login' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const code = String(body.code || '').trim();
        const rawFallback = String(body.fallbackUserId || '').trim().replace(/[^a-zA-Z0-9_-]/g, '');
        const nickname = body.nickname !== undefined ? String(body.nickname || '').trim() : '';

        let userId = '';
        let isDevFallback = false;

        if (process.env.WX_APPID && process.env.WX_APPSECRET && code) {
          const url = `https://api.weixin.qq.com/sns/jscode2session?appid=${encodeURIComponent(process.env.WX_APPID)}&secret=${encodeURIComponent(process.env.WX_APPSECRET)}&js_code=${encodeURIComponent(code)}&grant_type=authorization_code`;
          const wxRes = await fetch(url);
          const wxData = await wxRes.json().catch(() => ({}));
          if (!wxRes.ok || !wxData || wxData.errcode || !wxData.openid) {
            return sendJson(res, 400, {
              ok: false,
              error: 'WX_LOGIN_FAILED',
              detail: (wxData && wxData.errmsg) || 'jscode2session failed'
            });
          }
          userId = `wx_${String(wxData.openid)}`;
        } else {
          isDevFallback = true;
          const seedInput = code || rawFallback || 'guest';
          const hash = crypto.createHash('sha256').update(seedInput).digest('hex').slice(0, 16);
          userId = `wx_dev_${hash}`;
        }

        let user = sqliteRepo.users.ensureUser(userId, nickname || '星旅人');
        if (nickname) {
          const up = sqliteRepo.users.updateNickname(userId, nickname);
          if (up && up.ok) user = up.user;
        }
        const collection = sqliteRepo.users.getCollection(userId);
        const activeRun = sqliteRepo.scores.getActiveRun(userId);
        const honors = sqliteRepo.leaderboards.getUserHonors(userId);
        return sendJson(res, 200, {
          ok: true,
          userId,
          isDevFallback,
          user,
          collection,
          activeRun,
          honors
        });
      }

      // 2. Streak Start / Resume
      if (pathname === '/api/streak/start' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const userId = String(body.userId || '').trim();
        if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
        sqliteRepo.users.ensureUser(userId, body.nickname);

        const existing = sqliteRepo.scores.getActiveRun(userId);
        if (existing && !body.restart) {
          if (body.resume) {
            return sendJson(res, 200, {
              runId: existing.runId,
              stageNum: existing.stageNum,
              seed: existing.seed,
              totalScore: existing.totalScore,
              revivedInStage: existing.revivedInStage,
              rerolledInStage: existing.rerolledInStage,
              snapshot: existing.snapshot,
              profile: getStageProfile(existing.stageNum, existing.seed)
            });
          }
          return sendJson(res, 409, {
            error: 'RUN_CONFLICT',
            activeRun: {
              runId: existing.runId,
              stageNum: existing.stageNum,
              totalScore: existing.totalScore
            }
          });
        }

        if (existing && body.restart && existing.totalScore > 0) {
          const keys = getBjtPeriodKeys();
          sqliteRepo.leaderboards.upsertScore(keys.dailyKey, 'daily', userId, existing.totalScore);
          sqliteRepo.leaderboards.upsertScore(keys.weeklyKey, 'weekly', userId, existing.totalScore);
        }

        const runId = makeRunId();
        const seed = randomSeed32();
        const created = sqliteRepo.scores.createStreakRun({ userId, runId, seed });
        return sendJson(res, 200, {
          runId: created.runId,
          stageNum: created.stageNum,
          seed: created.seed,
          totalScore: created.totalScore,
          revivedInStage: created.revivedInStage,
          rerolledInStage: created.rerolledInStage,
          snapshot: null,
          profile: getStageProfile(created.stageNum, created.seed)
        });
      }

      // 3. Streak Snapshot Save
      if (pathname === '/api/streak/snapshot' && req.method === 'POST') {
        const body = await readJsonBody(req, 262144);
        const userId = String(body.userId || '').trim();
        const runId = String(body.runId || '').trim();
        if (!userId || !runId) return sendJson(res, 400, { error: 'MISSING_PARAMS' });
        const ok = sqliteRepo.scores.saveSnapshot(userId, runId, body.snapshot || null);
        return sendJson(res, ok ? 200 : 404, ok ? { ok: true } : { error: 'RUN_NOT_FOUND' });
      }

      // 4. Streak Reroll Stage Mechanism (stage >= 3)
      if (pathname === '/api/streak/reroll-stage' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const userId = String(body.userId || '').trim();
        const runId = String(body.runId || '').trim();
        const run = sqliteRepo.scores.getRunById(runId);
        if (!run || !run.isActive || run.userId !== userId) {
          return sendJson(res, 404, { error: 'RUN_NOT_FOUND' });
        }
        if (run.stageNum < 3 || run.rerolledInStage >= 1) {
          return sendJson(res, 400, { error: 'REROLL_NOT_ALLOWED' });
        }
        if (!sqliteRepo.scores.consumeAdToken(userId, body.adToken, 'reroll')) {
          return sendJson(res, 400, { error: 'AD_TOKEN_INVALID' });
        }
        const newSeed = rollReplacementSeed(run.seed, run.stageNum);
        sqliteRepo.scores.rerollStageSeed(userId, runId, newSeed);
        return sendJson(res, 200, {
          ok: true,
          seed: newSeed,
          profile: getStageProfile(run.stageNum, newSeed)
        });
      }

      // 5. Streak Revive (keep accumulated score, restart current stage)
      if (pathname === '/api/streak/revive' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const userId = String(body.userId || '').trim();
        const runId = String(body.runId || '').trim();
        const run = sqliteRepo.scores.getRunById(runId);
        if (!run || !run.isActive || run.userId !== userId) {
          return sendJson(res, 404, { error: 'RUN_NOT_FOUND' });
        }
        if (run.revivedInStage >= 1) {
          return sendJson(res, 400, { error: 'REVIVE_ALREADY_USED' });
        }
        if (!sqliteRepo.scores.consumeAdToken(userId, body.adToken, 'revive')) {
          return sendJson(res, 400, { error: 'AD_TOKEN_INVALID' });
        }
        const newSeed = randomSeed32();
        sqliteRepo.scores.reviveRunStage(userId, runId, newSeed);
        return sendJson(res, 200, {
          ok: true,
          runId,
          stageNum: run.stageNum,
          seed: newSeed,
          totalScore: run.totalScore,
          profile: getStageProfile(run.stageNum, newSeed)
        });
      }

      // 6. Streak Stage Settle (with Replay Anti-Cheat)
      if (pathname === '/api/streak/settle' && req.method === 'POST') {
        const body = await readJsonBody(req, 262144);
        const userId = String(body.userId || '').trim();
        const runId = String(body.runId || '').trim();
        const run = sqliteRepo.scores.getRunById(runId);
        if (!run || !run.isActive || run.userId !== userId) {
          return sendJson(res, 404, { error: 'RUN_NOT_FOUND' });
        }

        const stageNum = Number(body.stageNum) || run.stageNum;
        if (stageNum !== run.stageNum) {
          return sendJson(res, 400, { error: 'STAGE_MISMATCH' });
        }

        const check = ReplayVerifier.verifyStageReplay({
          mode: 'streak',
          seed: run.seed,
          stageNum: run.stageNum,
          actions: body.actions,
          moves: body.moves,
          usedProps: body.usedProps,
          reportedScore: body.reportedScore
        });

        if (!check.valid) {
          sqliteRepo.scores.invalidateRun(userId, runId);
          sqliteRepo.insertEvents(userId, [{
            name: 'replay_check_failed',
            params: { runId, stageNum: run.stageNum, reason: check.reason },
            ts: Date.now()
          }]);
          return sendJson(res, 400, {
            valid: false,
            error: 'REPLAY_CHECK_FAILED',
            reason: check.reason,
            verifiedScore: check.verifiedScore
          });
        }

        const earnedDust = calcStardustFromTriangles(check.playerTris, false);
        const nextTotalScore = run.totalScore + check.verifiedScore;
        const keys = getBjtPeriodKeys();

        if (check.won) {
          const collection = sqliteRepo.users.addStardust(userId, earnedDust);
          const nextStageNum = run.stageNum + 1;
          const nextSeed = randomSeed32();
          sqliteRepo.scores.advanceRunStage(userId, runId, nextStageNum, nextSeed, nextTotalScore);
          sqliteRepo.leaderboards.upsertScore(keys.dailyKey, 'daily', userId, nextTotalScore);
          sqliteRepo.leaderboards.upsertScore(keys.weeklyKey, 'weekly', userId, nextTotalScore);

          return sendJson(res, 200, {
            valid: true,
            won: true,
            verifiedScore: check.verifiedScore,
            totalScore: nextTotalScore,
            earnedStardust: earnedDust,
            collection,
            nextStageNum,
            nextSeed,
            nextProfile: getStageProfile(nextStageNum, nextSeed),
            rankPreview: sqliteRepo.leaderboards.getLeaderboard(keys.dailyKey, 'daily', userId, 5)
          });
        }

        // Lost this stage: if pendingRevive and not yet revived in this stage, hold dust & keep run active
        if (body.pendingRevive && run.revivedInStage < 1) {
          sqliteRepo.scores.saveSnapshot(userId, runId, {
            pendingLoss: true,
            verifiedScore: check.verifiedScore,
            earnedDust
          });
          return sendJson(res, 200, {
            valid: true,
            won: false,
            canRevive: true,
            verifiedScore: check.verifiedScore,
            totalScore: run.totalScore,
            potentialStardust: earnedDust
          });
        }

        const collection = sqliteRepo.users.addStardust(userId, earnedDust);
        sqliteRepo.scores.finishRun(userId, runId, nextTotalScore);
        if (nextTotalScore > 0) {
          sqliteRepo.leaderboards.upsertScore(keys.dailyKey, 'daily', userId, nextTotalScore);
          sqliteRepo.leaderboards.upsertScore(keys.weeklyKey, 'weekly', userId, nextTotalScore);
        }

        return sendJson(res, 200, {
          valid: true,
          won: false,
          canRevive: false,
          verifiedScore: check.verifiedScore,
          totalScore: nextTotalScore,
          earnedStardust: earnedDust,
          collection,
          rankPreview: sqliteRepo.leaderboards.getLeaderboard(keys.dailyKey, 'daily', userId, 5)
        });
      }

      // 6b. Streak Finish (player declines rescue and claims tonight's starlight)
      if (pathname === '/api/streak/finish' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const userId = String(body.userId || '').trim();
        const runId = String(body.runId || '').trim();
        const run = sqliteRepo.scores.getRunById(runId);
        if (!run || !run.isActive || run.userId !== userId) {
          return sendJson(res, 404, { error: 'RUN_NOT_FOUND' });
        }

        const pending = run.snapshot && run.snapshot.pendingLoss ? run.snapshot : null;
        const verifiedScore = pending ? (Number(pending.verifiedScore) || 0) : 0;
        const earnedDust = pending ? (Number(pending.earnedDust) || 0) : 0;
        const finalScore = run.totalScore + verifiedScore;
        const collection = sqliteRepo.users.addStardust(userId, earnedDust);
        sqliteRepo.scores.finishRun(userId, runId, finalScore);

        const keys = getBjtPeriodKeys();
        if (finalScore > 0) {
          sqliteRepo.leaderboards.upsertScore(keys.dailyKey, 'daily', userId, finalScore);
          sqliteRepo.leaderboards.upsertScore(keys.weeklyKey, 'weekly', userId, finalScore);
        }

        return sendJson(res, 200, {
          valid: true,
          won: false,
          verifiedScore,
          totalScore: finalScore,
          earnedStardust: earnedDust,
          collection,
          rankPreview: sqliteRepo.leaderboards.getLeaderboard(keys.dailyKey, 'daily', userId, 5)
        });
      }

      // 7. Daily Puzzle Info
      if (pathname === '/api/daily-puzzle' && req.method === 'GET') {
        const userId = (reqUrl.searchParams.get('userId') || '').trim();
        if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
        sqliteRepo.users.ensureUser(userId);
        const { dailyKey } = getBjtPeriodKeys();
        const seed = Engine.hashString(`DAILY-V2-${dailyKey}`);
        const attempt = sqliteRepo.scores.getDailyAttempt(dailyKey, userId);
        return sendJson(res, 200, {
          dateKey: dailyKey,
          seed,
          freeUsed: attempt.freeUsed,
          extraUsed: attempt.extraUsed,
          maxExtra: 2,
          bestScore: attempt.bestScore
        });
      }

      // 8. Daily Puzzle Settle
      if (pathname === '/api/daily-puzzle/settle' && req.method === 'POST') {
        const body = await readJsonBody(req, 262144);
        const userId = String(body.userId || '').trim();
        if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
        sqliteRepo.users.ensureUser(userId);

        const { dailyKey } = getBjtPeriodKeys();
        const dateKey = String(body.dateKey || dailyKey);
        if (dateKey !== dailyKey) {
          return sendJson(res, 400, { error: 'DAILY_DATE_EXPIRED' });
        }

        const attempt = sqliteRepo.scores.getDailyAttempt(dateKey, userId);
        const isFree = attempt.freeUsed < 1;
        if (!isFree) {
          if (attempt.extraUsed >= 2) {
            return sendJson(res, 400, { error: 'CHALLENGE_EXHAUSTED' });
          }
          if (!sqliteRepo.scores.consumeAdToken(userId, body.adToken, 'daily_retry')) {
            return sendJson(res, 400, { error: 'AD_TOKEN_INVALID' });
          }
        }

        const seed = Engine.hashString(`DAILY-V2-${dateKey}`);
        const check = ReplayVerifier.verifyStageReplay({
          mode: 'daily',
          seed,
          stageNum: 1,
          actions: body.actions,
          moves: body.moves,
          usedProps: body.usedProps,
          reportedScore: body.reportedScore
        });

        if (!check.valid) {
          return sendJson(res, 400, {
            valid: false,
            error: 'ILLEGAL_MOVE_SEQUENCE',
            reason: check.reason,
            verifiedScore: check.verifiedScore
          });
        }

        const saved = sqliteRepo.scores.saveDailyResult({
          dateKey,
          userId,
          isFree,
          score: check.verifiedScore
        });
        const earnedDust = calcStardustFromTriangles(check.playerTris, false);
        const collection = sqliteRepo.users.addStardust(userId, earnedDust);

        return sendJson(res, 200, {
          valid: true,
          won: check.won,
          verifiedScore: check.verifiedScore,
          bestScore: saved.bestScore,
          freeUsed: saved.freeUsed,
          extraUsed: saved.extraUsed,
          beatPercent: saved.beatPercent,
          earnedStardust: earnedDust,
          collection
        });
      }

      // 9. Leaderboards (Daily / Weekly)
      if (pathname === '/api/leaderboard' && req.method === 'GET') {
        const type = reqUrl.searchParams.get('type') || 'daily';
        if (type !== 'daily' && type !== 'weekly') {
          return sendJson(res, 400, { error: 'INVALID_PERIOD_TYPE' });
        }
        const userId = (reqUrl.searchParams.get('userId') || '').trim();
        const keys = getBjtPeriodKeys();
        const periodKey = type === 'daily' ? keys.dailyKey : keys.weeklyKey;
        const board = sqliteRepo.leaderboards.getLeaderboard(periodKey, type, userId, 50);
        return sendJson(res, 200, board);
      }

      // 10. Collection ("我的星空")
      if (pathname === '/api/collection' && req.method === 'GET') {
        const userId = (reqUrl.searchParams.get('userId') || '').trim();
        if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });
        return sendJson(res, 200, { collection: sqliteRepo.users.getCollection(userId) });
      }

      if (pathname === '/api/collection/action' && req.method === 'POST') {
        const body = await readJsonBody(req);
        const userId = String(body.userId || '').trim();
        if (!userId) return sendJson(res, 400, { error: 'MISSING_USER_ID' });

        if (body.action === 'light_star') {
          const out = sqliteRepo.users.lightStar(userId, body.themeId, body.starIdx);
          return sendJson(res, out.ok ? 200 : 400, out);
        }
        if (body.action === 'double_star') {
          const base = Math.max(1, Math.min(20, Math.floor(Number(body.baseStardust) || 1)));
          if (!sqliteRepo.scores.consumeAdToken(userId, body.adToken, 'double_star')) {
            return sendJson(res, 400, { error: 'AD_TOKEN_ALREADY_USED' });
          }
          const collection = sqliteRepo.users.addStardust(userId, base);
          return sendJson(res, 200, { ok: true, collection });
        }
        if (body.action === 'skin_try') {
          if (!sqliteRepo.scores.consumeAdToken(userId, body.adToken, 'skin_try')) {
            return sendJson(res, 400, { error: 'AD_TOKEN_ALREADY_USED' });
          }
          const out = sqliteRepo.users.grantSkinTrial(userId, body.themeId);
          return sendJson(res, 200, out);
        }
        if (body.action === 'select_theme') {
          const out = sqliteRepo.users.selectTheme(userId, body.themeId);
          return sendJson(res, out.ok ? 200 : 400, out);
        }
        return sendJson(res, 400, { error: 'UNKNOWN_COLLECTION_ACTION' });
      }

      // 11. Analytics Events Batch
      if (pathname === '/api/events' && req.method === 'POST') {
        const body = await readJsonBody(req, 131072);
        const userId = String(body.userId || 'anon').trim();
        const events = Array.isArray(body.events) ? body.events : [];
        if (events.length > 50) {
          return sendJson(res, 400, { error: 'PAYLOAD_OVERSIZE' });
        }
        const accepted = sqliteRepo.insertEvents(userId, events);
        return sendJson(res, 200, { accepted });
      }

      return sendJson(res, 404, { error: 'NOT_FOUND' });
    } catch (err) {
      return sendJson(res, 400, { error: err.message || 'BAD_REQUEST' });
    }
  })();

  return true;
}

module.exports = { handleGameApiRequest };
