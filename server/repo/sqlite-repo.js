'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { HONOR_TITLES } = require('../../src/core/streak-config.js');

const BLOCKED_WORDS = ['暴力', '外挂', '作弊', '色情', '赌博', '诈骗', '反动', '加微', 'fuck', 'shit'];

function computeIsoWeekKey(bjtDate) {
  const target = new Date(bjtDate.getTime());
  const dayNr = (bjtDate.getUTCDay() + 6) % 7; // Monday = 0
  target.setUTCDate(target.getUTCDate() - dayNr + 3); // Thursday of this ISO week
  const isoYear = target.getUTCFullYear();
  const firstThursday = new Date(Date.UTC(isoYear, 0, 4));
  const firstDayNr = (firstThursday.getUTCDay() + 6) % 7;
  firstThursday.setUTCDate(firstThursday.getUTCDate() - firstDayNr + 3);
  const weekNum = 1 + Math.round((target.getTime() - firstThursday.getTime()) / (7 * 86400 * 1000));
  return `${isoYear}-W${String(weekNum).padStart(2, '0')}`;
}

function getBjtPeriodKeys(now = new Date()) {
  const d = now instanceof Date ? now : new Date(now);
  const bjtOffsetMs = 8 * 60 * 60 * 1000;
  const bjtDate = new Date(d.getTime() + bjtOffsetMs);
  const prevDayDate = new Date(bjtDate.getTime() - 24 * 60 * 60 * 1000);
  const prevWeekDate = new Date(bjtDate.getTime() - 7 * 24 * 60 * 60 * 1000);

  const fmtDay = (dt) => {
    const y = dt.getUTCFullYear();
    const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
    const day = String(dt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  };

  return {
    dailyKey: fmtDay(bjtDate),
    weeklyKey: computeIsoWeekKey(bjtDate),
    prevDailyKey: fmtDay(prevDayDate),
    prevWeeklyKey: computeIsoWeekKey(prevWeekDate)
  };
}

class UserRepository {
  constructor(db) {
    this.db = db;
  }

  ensureUser(userId, nickname) {
    const cleanId = String(userId || '').trim().slice(0, 64);
    if (!cleanId) throw new Error('INVALID_USER_ID');
    const now = Date.now();
    const existing = this.db.prepare('SELECT user_id AS userId, nickname, avatar_url AS avatarUrl, created_at AS createdAt, last_login_at AS lastLoginAt FROM users WHERE user_id = ?').get(cleanId);
    if (existing) {
      this.db.prepare('UPDATE users SET last_login_at = ? WHERE user_id = ?').run(now, cleanId);
      return existing;
    }
    const safeNick = String(nickname || '星旅人').trim().slice(0, 12) || '星旅人';
    this.db.prepare('INSERT INTO users (user_id, nickname, avatar_url, created_at, last_login_at) VALUES (?, ?, ?, ?, ?)').run(cleanId, safeNick, '', now, now);
    this.db.prepare('INSERT OR IGNORE INTO user_collections (user_id, stardust, lit_json, selected_theme, skin_trials_json, updated_at) VALUES (?, 0, ?, ?, ?, ?)').run(cleanId, '{}', 'default', '{}', now);
    return { userId: cleanId, nickname: safeNick, avatarUrl: '', createdAt: now, lastLoginAt: now };
  }

  updateNickname(userId, rawNickname) {
    this.ensureUser(userId);
    const clean = String(rawNickname || '').trim().slice(0, 12);
    if (!clean) {
      return { ok: false, error: 'INVALID_NICKNAME', message: '昵称不能为空哦' };
    }
    const lower = clean.toLowerCase();
    for (const w of BLOCKED_WORDS) {
      if (lower.includes(w.toLowerCase())) {
        return { ok: false, error: 'CONTENT_BLOCKED', message: '这个昵称被星尘遮掩了，换一个试试吧' };
      }
    }
    this.db.prepare('UPDATE users SET nickname = ?, last_login_at = ? WHERE user_id = ?').run(clean, Date.now(), userId);
    return { ok: true, user: this.ensureUser(userId) };
  }

  getCollection(userId) {
    this.ensureUser(userId);
    const row = this.db.prepare('SELECT stardust, lit_json AS litJson, selected_theme AS selectedTheme, skin_trials_json AS skinTrialsJson FROM user_collections WHERE user_id = ?').get(userId);
    let litByTheme = {};
    let skinTrials = {};
    try { litByTheme = row && row.litJson ? JSON.parse(row.litJson) : {}; } catch (_) {}
    try { skinTrials = row && row.skinTrialsJson ? JSON.parse(row.skinTrialsJson) : {}; } catch (_) {}
    return {
      stardust: row ? row.stardust : 0,
      litByTheme,
      selectedTheme: (row && row.selectedTheme) || 'default',
      skinTrials
    };
  }

  addStardust(userId, amount) {
    const delta = Math.max(0, Math.floor(Number(amount) || 0));
    this.ensureUser(userId);
    if (delta > 0) {
      this.db.prepare('UPDATE user_collections SET stardust = stardust + ?, updated_at = ? WHERE user_id = ?').run(delta, Date.now(), userId);
    }
    return this.getCollection(userId);
  }

  lightStar(userId, themeId, starIdx) {
    const idx = Math.floor(Number(starIdx));
    if (!themeId || !Number.isInteger(idx) || idx < 0 || idx >= 24) {
      return { ok: false, error: 'INVALID_STAR_INDEX' };
    }
    const col = this.getCollection(userId);
    const lit = Array.isArray(col.litByTheme[themeId]) ? col.litByTheme[themeId] : [];
    if (lit.includes(idx)) {
      return { ok: false, error: 'STAR_ALREADY_LIT', collection: col };
    }
    if (col.stardust < 1) {
      return { ok: false, error: 'INSUFFICIENT_STARDUST', collection: col };
    }
    lit.push(idx);
    lit.sort((a, b) => a - b);
    col.litByTheme[themeId] = lit;
    const nextDust = col.stardust - 1;
    this.db.prepare('UPDATE user_collections SET stardust = ?, lit_json = ?, updated_at = ? WHERE user_id = ?')
      .run(nextDust, JSON.stringify(col.litByTheme), Date.now(), userId);
    return {
      ok: true,
      justCompleted: lit.length === 24,
      collection: this.getCollection(userId)
    };
  }

  grantSkinTrial(userId, themeId, now = Date.now()) {
    const col = this.getCollection(userId);
    const prev = col.skinTrials[themeId] || { count: 0, trialUntil: 0, unlocked: false };
    const nextCount = (prev.count || 0) + 1;
    const unlocked = Boolean(prev.unlocked || nextCount >= 5);
    col.skinTrials[themeId] = {
      count: nextCount,
      trialUntil: now + 24 * 3600 * 1000,
      unlocked
    };
    this.db.prepare('UPDATE user_collections SET skin_trials_json = ?, selected_theme = ?, updated_at = ? WHERE user_id = ?')
      .run(JSON.stringify(col.skinTrials), themeId, now, userId);
    return { ok: true, unlocked, collection: this.getCollection(userId) };
  }

  selectTheme(userId, themeId, now = Date.now()) {
    const col = this.getCollection(userId);
    if (themeId !== 'default') {
      const litCount = Array.isArray(col.litByTheme[themeId]) ? col.litByTheme[themeId].length : 0;
      const trial = col.skinTrials[themeId] || {};
      const available = litCount >= 24 || Boolean(trial.unlocked) || (trial.trialUntil && trial.trialUntil > now);
      if (!available) {
        return { ok: false, error: 'THEME_LOCKED', collection: col };
      }
    }
    this.db.prepare('UPDATE user_collections SET selected_theme = ?, updated_at = ? WHERE user_id = ?')
      .run(themeId, now, userId);
    return { ok: true, collection: this.getCollection(userId) };
  }
}

class LeaderboardRepository {
  constructor(db) {
    this.db = db;
  }

  upsertScore(periodKey, type, userId, score, now = Date.now()) {
    const cleanScore = Math.max(0, Math.floor(Number(score) || 0));
    this.db.prepare(`
      INSERT INTO leaderboard_scores (period_key, type, user_id, best_score, achieved_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(period_key, type, user_id) DO UPDATE SET
        best_score = MAX(leaderboard_scores.best_score, excluded.best_score),
        achieved_at = CASE
          WHEN excluded.best_score > leaderboard_scores.best_score THEN excluded.achieved_at
          ELSE leaderboard_scores.achieved_at
        END
    `).run(periodKey, type, userId, cleanScore, now);
  }

  getLeaderboard(periodKey, type, currentUserId, limit = 50) {
    const topRows = this.db.prepare(`
      SELECT l.best_score AS score, l.user_id AS userId, COALESCE(u.nickname, '星旅人') AS nickname,
             COALESCE(u.avatar_url, '') AS avatarUrl, l.achieved_at AS achievedAt
      FROM leaderboard_scores l
      LEFT JOIN users u ON l.user_id = u.user_id
      WHERE l.period_key = ? AND l.type = ?
      ORDER BY l.best_score DESC, l.achieved_at ASC
      LIMIT ?
    `).all(periodKey, type, limit);

    const top = topRows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.userId,
      nickname: r.nickname,
      avatarUrl: r.avatarUrl,
      score: r.score
    }));

    const meRow = currentUserId
      ? this.db.prepare('SELECT best_score AS bestScore, achieved_at AS achievedAt FROM leaderboard_scores WHERE period_key = ? AND type = ? AND user_id = ?').get(periodKey, type, currentUserId)
      : null;

    const me = { rank: -1, bestScore: 0, totalPlayers: 0 };
    if (meRow) {
      const better = this.db.prepare(`
        SELECT COUNT(1) AS cnt FROM leaderboard_scores
        WHERE period_key = ? AND type = ? AND (best_score > ? OR (best_score = ? AND achieved_at < ?))
      `).get(periodKey, type, meRow.bestScore, meRow.bestScore, meRow.achievedAt);
      me.rank = (better ? better.cnt : 0) + 1;
      me.bestScore = meRow.bestScore;
    }

    const totalRow = this.db.prepare('SELECT COUNT(1) AS total FROM leaderboard_scores WHERE period_key = ? AND type = ?').get(periodKey, type);
    me.totalPlayers = totalRow ? totalRow.total : 0;

    // Next rival above current score (for the <300pt rival capsule)
    let nextRival = null;
    if (currentUserId) {
      const rivalRow = this.db.prepare(`
        SELECT l.best_score AS score, l.user_id AS userId, COALESCE(u.nickname, '星旅人') AS nickname
        FROM leaderboard_scores l
        LEFT JOIN users u ON l.user_id = u.user_id
        WHERE l.period_key = ? AND l.type = ? AND l.user_id != ? AND l.best_score > ?
        ORDER BY l.best_score ASC, l.achieved_at DESC
        LIMIT 1
      `).get(periodKey, type, currentUserId, me.bestScore);
      if (rivalRow) {
        nextRival = {
          userId: rivalRow.userId,
          nickname: rivalRow.nickname,
          score: rivalRow.score,
          gap: rivalRow.score - me.bestScore
        };
      }
    }

    return { periodKey, type, top, me, nextRival };
  }

  getUserHonors(userId, now = new Date()) {
    const keys = getBjtPeriodKeys(now);
    const prevDaily = this.getLeaderboard(keys.prevDailyKey, 'daily', userId, 3);
    const dailyEntry = prevDaily.top.find(t => t.userId === userId);
    const dailyBadge = dailyEntry ? (dailyEntry.rank === 1 ? 'gold' : dailyEntry.rank === 2 ? 'silver' : 'bronze') : null;

    const prevWeekly = this.getLeaderboard(keys.prevWeeklyKey, 'weekly', userId, 10);
    const weeklyEntry = prevWeekly.top.find(t => t.userId === userId);
    const weeklyTitle = weeklyEntry ? HONOR_TITLES[(weeklyEntry.rank - 1) % HONOR_TITLES.length] : null;
    const weeklyFrame = weeklyEntry && weeklyEntry.rank <= 3 ? `weekly_top_${weeklyEntry.rank}` : null;

    return { dailyBadge, weeklyTitle, weeklyFrame };
  }
}

class ScoreRepository {
  constructor(db, leaderboards) {
    this.db = db;
    this.leaderboards = leaderboards;
  }

  consumeAdToken(userId, token, placement, now = Date.now()) {
    if (!token || typeof token !== 'string' || token.trim().length < 4) return false;
    try {
      this.db.prepare('INSERT INTO consumed_ad_tokens (token, user_id, placement, used_at) VALUES (?, ?, ?, ?)')
        .run(token.trim(), userId, String(placement || 'unknown'), now);
      return true;
    } catch (_) {
      return false;
    }
  }

  getActiveRun(userId) {
    const row = this.db.prepare(`
      SELECT run_id AS runId, user_id AS userId, stage_num AS stageNum, current_seed AS seed,
             accumulated_score AS totalScore, is_active AS isActive,
             revived_in_stage AS revivedInStage, rerolled_in_stage AS rerolledInStage,
             snapshot_json AS snapshotJson, started_at AS startedAt, updated_at AS updatedAt
      FROM streak_runs
      WHERE user_id = ? AND is_active = 1
      ORDER BY updated_at DESC
      LIMIT 1
    `).get(userId);
    if (!row) return null;
    let snapshot = null;
    try { snapshot = row.snapshotJson ? JSON.parse(row.snapshotJson) : null; } catch (_) {}
    return {
      runId: row.runId,
      userId: row.userId,
      stageNum: row.stageNum,
      seed: row.seed,
      totalScore: row.totalScore,
      revivedInStage: row.revivedInStage,
      rerolledInStage: row.rerolledInStage,
      snapshot,
      startedAt: row.startedAt,
      updatedAt: row.updatedAt
    };
  }

  getRunById(runId) {
    const row = this.db.prepare(`
      SELECT run_id AS runId, user_id AS userId, stage_num AS stageNum, current_seed AS seed,
             accumulated_score AS totalScore, is_active AS isActive,
             revived_in_stage AS revivedInStage, rerolled_in_stage AS rerolledInStage,
             snapshot_json AS snapshotJson, started_at AS startedAt, updated_at AS updatedAt
      FROM streak_runs WHERE run_id = ?
    `).get(runId);
    if (!row) return null;
    let snapshot = null;
    try { snapshot = row.snapshotJson ? JSON.parse(row.snapshotJson) : null; } catch (_) {}
    return { ...row, snapshot };
  }

  createStreakRun({ userId, runId, seed, now = Date.now() }) {
    this.db.prepare('UPDATE streak_runs SET is_active = 0, updated_at = ? WHERE user_id = ? AND is_active = 1').run(now, userId);
    this.db.prepare(`
      INSERT INTO streak_runs (run_id, user_id, stage_num, current_seed, accumulated_score, is_active, revived_in_stage, rerolled_in_stage, snapshot_json, started_at, updated_at)
      VALUES (?, ?, 1, ?, 0, 1, 0, 0, NULL, ?, ?)
    `).run(runId, userId, seed >>> 0, now, now);
    return this.getActiveRun(userId);
  }

  saveSnapshot(userId, runId, snapshot, now = Date.now()) {
    const res = this.db.prepare('UPDATE streak_runs SET snapshot_json = ?, updated_at = ? WHERE run_id = ? AND user_id = ? AND is_active = 1')
      .run(snapshot ? JSON.stringify(snapshot) : null, now, runId, userId);
    return res.changes > 0;
  }

  rerollStageSeed(userId, runId, newSeed, now = Date.now()) {
    const res = this.db.prepare('UPDATE streak_runs SET current_seed = ?, rerolled_in_stage = 1, snapshot_json = NULL, updated_at = ? WHERE run_id = ? AND user_id = ? AND is_active = 1')
      .run(newSeed >>> 0, now, runId, userId);
    return res.changes > 0;
  }

  reviveRunStage(userId, runId, newSeed, now = Date.now()) {
    const res = this.db.prepare('UPDATE streak_runs SET current_seed = ?, revived_in_stage = 1, snapshot_json = NULL, updated_at = ? WHERE run_id = ? AND user_id = ? AND is_active = 1')
      .run(newSeed >>> 0, now, runId, userId);
    return res.changes > 0;
  }

  advanceRunStage(userId, runId, nextStageNum, nextSeed, nextAccumulatedScore, now = Date.now()) {
    this.db.prepare(`
      UPDATE streak_runs
      SET stage_num = ?, current_seed = ?, accumulated_score = ?, revived_in_stage = 0, rerolled_in_stage = 0, snapshot_json = NULL, updated_at = ?
      WHERE run_id = ? AND user_id = ? AND is_active = 1
    `).run(nextStageNum, nextSeed >>> 0, nextAccumulatedScore, now, runId, userId);
  }

  finishRun(userId, runId, finalScore, now = Date.now()) {
    this.db.prepare(`
      UPDATE streak_runs
      SET accumulated_score = ?, is_active = 0, snapshot_json = NULL, updated_at = ?
      WHERE run_id = ? AND user_id = ?
    `).run(finalScore, now, runId, userId);
  }

  invalidateRun(userId, runId, now = Date.now()) {
    this.db.prepare('UPDATE streak_runs SET is_active = 0, updated_at = ? WHERE run_id = ? AND user_id = ?')
      .run(now, runId, userId);
  }

  settleExpiredRuns(expirationHours = 24, now = Date.now()) {
    const threshold = now - expirationHours * 3600 * 1000;
    const rows = this.db.prepare('SELECT run_id AS runId, user_id AS userId, accumulated_score AS score, updated_at AS updatedAt FROM streak_runs WHERE is_active = 1 AND updated_at < ?').all(threshold);
    for (const r of rows) {
      if (r.score > 0) {
        const keys = getBjtPeriodKeys(new Date(r.updatedAt || now));
        this.leaderboards.upsertScore(keys.dailyKey, 'daily', r.userId, r.score, r.updatedAt || now);
        this.leaderboards.upsertScore(keys.weeklyKey, 'weekly', r.userId, r.score, r.updatedAt || now);
      }
    }
    const res = this.db.prepare('UPDATE streak_runs SET is_active = 0, updated_at = ? WHERE is_active = 1 AND updated_at < ?').run(now, threshold);
    return { changes: res.changes };
  }

  getDailyAttempt(dateKey, userId) {
    const row = this.db.prepare('SELECT free_used AS freeUsed, extra_used AS extraUsed, best_score AS bestScore FROM daily_attempts WHERE date_key = ? AND user_id = ?').get(dateKey, userId);
    return row || { freeUsed: 0, extraUsed: 0, bestScore: 0 };
  }

  saveDailyResult({ dateKey, userId, isFree, score, now = Date.now() }) {
    const prev = this.getDailyAttempt(dateKey, userId);
    const nextFree = prev.freeUsed + (isFree ? 1 : 0);
    const nextExtra = prev.extraUsed + (isFree ? 0 : 1);
    const nextBest = Math.max(prev.bestScore, score);
    this.db.prepare(`
      INSERT INTO daily_attempts (date_key, user_id, free_used, extra_used, best_score, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(date_key, user_id) DO UPDATE SET
        free_used = excluded.free_used,
        extra_used = excluded.extra_used,
        best_score = MAX(daily_attempts.best_score, excluded.best_score),
        updated_at = excluded.updated_at
    `).run(dateKey, userId, nextFree, nextExtra, nextBest, now);

    const total = this.db.prepare('SELECT COUNT(1) AS cnt FROM daily_attempts WHERE date_key = ?').get(dateKey)?.cnt || 1;
    const lower = this.db.prepare('SELECT COUNT(1) AS cnt FROM daily_attempts WHERE date_key = ? AND user_id != ? AND best_score <= ?').get(dateKey, userId, score)?.cnt || 0;
    const beatPercent = total <= 1
      ? (score > 0 ? 100 : 50)
      : Number((((lower) / Math.max(1, total - 1)) * 100).toFixed(1));

    return {
      freeUsed: nextFree,
      extraUsed: nextExtra,
      bestScore: nextBest,
      beatPercent
    };
  }
}

class SqliteGameRepo {
  constructor(dbFilePath) {
    const resolved = path.resolve(dbFilePath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.dbFilePath = resolved;
    this.db = new DatabaseSync(resolved);
    this.initPragmas();
    this.createTables();

    this.users = new UserRepository(this.db);
    this.leaderboards = new LeaderboardRepository(this.db);
    this.scores = new ScoreRepository(this.db, this.leaderboards);
  }

  initPragmas() {
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA foreign_keys = ON;
      PRAGMA temp_store = MEMORY;
      PRAGMA cache_size = -16000;
    `);
  }

  createTables() {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        user_id TEXT PRIMARY KEY,
        nickname TEXT,
        avatar_url TEXT,
        created_at INTEGER NOT NULL,
        last_login_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS streak_runs (
        run_id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        stage_num INTEGER NOT NULL,
        current_seed INTEGER NOT NULL,
        accumulated_score INTEGER NOT NULL,
        is_active INTEGER NOT NULL,
        revived_in_stage INTEGER DEFAULT 0,
        rerolled_in_stage INTEGER DEFAULT 0,
        snapshot_json TEXT,
        started_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS daily_attempts (
        date_key TEXT NOT NULL,
        user_id TEXT NOT NULL,
        free_used INTEGER NOT NULL DEFAULT 0,
        extra_used INTEGER NOT NULL DEFAULT 0,
        best_score INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (date_key, user_id),
        FOREIGN KEY (user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS leaderboard_scores (
        period_key TEXT NOT NULL,
        type TEXT NOT NULL,
        user_id TEXT NOT NULL,
        best_score INTEGER NOT NULL,
        achieved_at INTEGER NOT NULL,
        PRIMARY KEY (period_key, type, user_id),
        FOREIGN KEY (user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS user_collections (
        user_id TEXT PRIMARY KEY,
        stardust INTEGER NOT NULL DEFAULT 0,
        lit_json TEXT NOT NULL DEFAULT '{}',
        selected_theme TEXT NOT NULL DEFAULT 'default',
        skin_trials_json TEXT NOT NULL DEFAULT '{}',
        updated_at INTEGER NOT NULL,
        FOREIGN KEY (user_id) REFERENCES users(user_id)
      );

      CREATE TABLE IF NOT EXISTS consumed_ad_tokens (
        token TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        placement TEXT NOT NULL,
        used_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS analytics_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id TEXT NOT NULL,
        event_name TEXT NOT NULL,
        params_json TEXT,
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_streak_user_active ON streak_runs(user_id, is_active);
      CREATE INDEX IF NOT EXISTS idx_lb_period_score ON leaderboard_scores(period_key, type, best_score DESC);
      CREATE INDEX IF NOT EXISTS idx_events_name_time ON analytics_events(event_name, created_at);
    `);
  }

  insertEvents(userId, events = []) {
    if (!Array.isArray(events) || events.length === 0) return 0;
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const stmt = this.db.prepare('INSERT INTO analytics_events (user_id, event_name, params_json, created_at) VALUES (?, ?, ?, ?)');
      for (const e of events) {
        stmt.run(userId, String(e.name || ''), JSON.stringify(e.params || {}), Number(e.ts) || Date.now());
      }
      this.db.exec('COMMIT');
      return events.length;
    } catch (err) {
      this.db.exec('ROLLBACK');
      throw err;
    }
  }

  close() {
    if (this.db) {
      try { this.db.close(); } catch (_) {}
      this.db = null;
    }
  }
}

module.exports = {
  SqliteGameRepo,
  UserRepository,
  ScoreRepository,
  LeaderboardRepository,
  getBjtPeriodKeys
};
