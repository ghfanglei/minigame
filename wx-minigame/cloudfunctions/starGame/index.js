'use strict';

const DefaultEngine = require('./shared/engine.js');

const WAITING_ROOM_TTL_MS = 15 * 60 * 1000;
const PLAYING_ROOM_TTL_MS = 30 * 60 * 1000;
const MATCH_TICKET_TTL_MS = 45 * 1000;
const MATCH_AI_FALLBACK_MS = 15 * 1000;
const MAX_SCORE_VALUE = 999999;
const DEFAULT_RATING = 1000;
const MIN_RATING = 600;
const MAX_RATING = 3000;

const STAR_LEVEL_TIERS = [
  { level: 1, minRating: 0, name: '微光初见' },
  { level: 2, minRating: 1060, name: '浅星漫游' },
  { level: 3, minRating: 1180, name: '星芒流转' },
  { level: 4, minRating: 1300, name: '织星学徒' },
  { level: 5, minRating: 1420, name: '银河流光' },
  { level: 6, minRating: 1540, name: '恒星引路' },
  { level: 7, minRating: 1660, name: '星云绘师' },
  { level: 8, minRating: 1780, name: '天穹守望' },
  { level: 9, minRating: 1900, name: '星海领航' },
  { level: 10, minRating: 2050, name: '穹顶摘星' }
];

const MATCH_BOT_NAMES = [
  '北落师门',
  '织星旅人',
  '守夜观星客',
  '星海漫游者',
  '银河流萤',
  '鹿鸣星野',
  '南十字旅人',
  '拂晓观星师'
];

function clampRating(val) {
  const n = Number(val);
  if (!Number.isFinite(n)) return DEFAULT_RATING;
  return Math.max(MIN_RATING, Math.min(MAX_RATING, Math.round(n)));
}

function getLevelInfoFromRating(rawRating) {
  const rating = clampRating(rawRating);
  let tier = STAR_LEVEL_TIERS[0];
  for (let i = STAR_LEVEL_TIERS.length - 1; i >= 0; i--) {
    if (rating >= STAR_LEVEL_TIERS[i].minRating) {
      tier = STAR_LEVEL_TIERS[i];
      break;
    }
  }
  return {
    rating,
    level: tier.level,
    tierName: tier.name
  };
}

function computeRatingFromUserDoc(userDoc) {
  if (userDoc && Number.isFinite(Number(userDoc.rating)) && Number(userDoc.rating) > 0) {
    return clampRating(userDoc.rating);
  }
  const wins = Math.max(0, Number(userDoc && userDoc.wins) || 0);
  const bestScore = Math.max(0, Number(userDoc && userDoc.bestScore) || 0);
  return clampRating(DEFAULT_RATING + Math.min(240, wins * 20) + Math.min(180, Math.floor(bestScore / 80)));
}

function getMatchTolerance(waitSec) {
  const sec = Math.max(0, Number(waitSec) || 0);
  if (sec < 8) return { maxLevelDiff: 1, maxRatingDiff: 180 };
  if (sec < 16) return { maxLevelDiff: 2, maxRatingDiff: 360 };
  if (sec < 25) return { maxLevelDiff: 4, maxRatingDiff: 720 };
  return { maxLevelDiff: Infinity, maxRatingDiff: Infinity };
}

function computeAiSkillForLevel(level) {
  const lv = Math.max(1, Math.min(10, Math.floor(Number(level) || 1)));
  const curve = [0.76, 0.81, 0.85, 0.89, 0.92, 0.94, 0.96, 0.97, 0.98, 0.99];
  return curve[lv - 1] || 0.82;
}

function pickMatchedBotName(seedNum) {
  const idx = Math.abs(Math.floor(Number(seedNum) || 0)) % MATCH_BOT_NAMES.length;
  return MATCH_BOT_NAMES[idx];
}

const STAR_MONIKER_POOL = [
  '天枢', '天璇', '天玑', '天权', '玉衡', '开阳',
  '瑶光', '北落', '织女', '牵牛', '天狼', '参宿',
  '望舒', '太白', '荧惑', '辰星', '岁星', '揽月',
  '拾星', '逐光', '牧星', '青冥', '星海', '云舟'
];
const DEFAULT_NICKNAME_RE = /^(微信用户|星旅人\d*|星旅[·•].+)$/;

function hashOpenid32(openid) {
  const str = String(openid || 'guest');
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

function buildDistinctDefaultNickname(openid) {
  const h = hashOpenid32(openid);
  const starName = STAR_MONIKER_POOL[h % STAR_MONIKER_POOL.length];
  const code = 10 + ((h >>> 8) % 90);
  return `星旅·${starName}${code}`;
}

function sanitizeNickname(raw, fallback = '星旅人') {
  const clean = typeof raw === 'string' ? raw.trim().slice(0, 12) : '';
  if (!clean) return fallback;
  return clean;
}

function isCustomNickname(raw) {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  if (!clean) return false;
  return !DEFAULT_NICKNAME_RE.test(clean);
}

function defaultHumanName(engine, seat) {
  const pal = engine && engine.PLAYER_PALETTE ? engine.PLAYER_PALETTE[seat] : null;
  return pal ? pal.fullLabel : `P${seat}`;
}

function defaultAiName(engine, seat) {
  const pal = engine && engine.PLAYER_PALETTE ? engine.PLAYER_PALETTE[seat] : null;
  return pal ? `AI · ${pal.name}` : `AI P${seat}`;
}

function createEmptySeat(seat) {
  return {
    seat,
    type: 'empty',
    openid: null,
    name: '',
    customName: false,
    offline: false,
    wins: 0,
    aiLevel: 0,
    rating: DEFAULT_RATING,
    level: 1,
    tierName: STAR_LEVEL_TIERS[0].name,
    isMatchedBot: false
  };
}

function getBjtDateParts(ts) {
  const d = new Date((Number(ts) || Date.now()) + 8 * 3600 * 1000);
  const year = d.getUTCFullYear();
  const month = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return { d, year, month, day, dateKey: `${year}-${month}-${day}` };
}

function getPeriodKey(type, ts, explicitKey) {
  if (typeof explicitKey === 'string' && explicitKey.trim()) {
    return explicitKey.trim().slice(0, 24);
  }
  const { d, dateKey } = getBjtDateParts(ts);
  if (type === 'weekly') {
    const tmp = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
    const dayNum = tmp.getUTCDay() || 7;
    tmp.setUTCDate(tmp.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(tmp.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((tmp - yearStart) / 86400000) + 1) / 7);
    return `${tmp.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }
  return dateKey;
}

function clonePlain(val) {
  if (val === null || typeof val !== 'object') return val;
  return JSON.parse(JSON.stringify(val));
}

function stripDocId(doc) {
  const copy = clonePlain(doc);
  if (copy && typeof copy === 'object') {
    delete copy._id;
  }
  return copy;
}

function formatRoomForClient(doc, openid) {
  if (!doc) return null;
  const seats = Array.isArray(doc.seats)
    ? doc.seats.map((s) => {
        const lvInfo = getLevelInfoFromRating(s.rating != null ? s.rating : DEFAULT_RATING);
        return {
          seat: s.seat,
          type: s.type,
          openid: s.openid || null,
          name: s.name || '',
          customName: Boolean(s.customName),
          offline: Boolean(s.offline),
          wins: Number(s.wins) || 0,
          aiLevel: Number(s.aiLevel) || 0,
          rating: lvInfo.rating,
          level: Number(s.level) || lvInfo.level,
          tierName: s.tierName || lvInfo.tierName,
          isMatchedBot: Boolean(s.isMatchedBot),
          isMe: Boolean(openid && s.type === 'human' && s.openid === openid)
        };
      })
    : [];
  const mySeatObj = openid ? seats.find((s) => s.type === 'human' && s.openid === openid) : null;
  return {
    roomId: doc._id,
    _id: doc._id,
    code: doc.code,
    status: doc.status,
    maxPlayers: doc.maxPlayers,
    presetKey: doc.presetKey,
    roomMode: doc.roomMode === 'couple' ? 'couple' : 'versus',
    isMatchmaking: Boolean(doc.isMatchmaking),
    isRandomMatch: Boolean(doc.isRandomMatch),
    matchStartedAt: doc.matchStartedAt || null,
    hostSeat: doc.hostSeat,
    seats,
    match: doc.match ? clonePlain(doc.match) : null,
    standings: doc.standings ? clonePlain(doc.standings) : null,
    ratingChanges: doc.ratingChanges ? clonePlain(doc.ratingChanges) : null,
    lastEvents: Array.isArray(doc.lastEvents) ? clonePlain(doc.lastEvents) : [],
    version: Number(doc.version) || 1,
    expiresAt: doc.expiresAt || null,
    createdAt: doc.createdAt || null,
    updatedAt: doc.updatedAt || null,
    mySeat: mySeatObj ? mySeatObj.seat : null
  };
}

function stepAiTurns(engine, room) {
  const events = [];
  if (!room || room.status !== 'playing' || !room.match) return events;
  let safety = 0;
  while (room.match.phase !== 'ended' && safety++ < 64) {
    const turnSeat = room.match.turn;
    const seatObj = room.seats[turnSeat - 1];
    if (!seatObj || seatObj.type !== 'ai') break;

    if (room.match.phase === 'roll') {
      const r = engine.applyAction(room.match, { seat: turnSeat, type: 'roll' });
      if (!r.ok) break;
      events.push(...r.events);
    } else if (room.match.phase === 'draw') {
      const skill = typeof seatObj.aiLevel === 'number' ? seatObj.aiLevel : 0.8;
      const move = engine.chooseBestMove(room.match, skill);
      if (!move) {
        engine.finalizeMatch(room.match);
        events.push({
          type: 'ended',
          nebulaWinner: room.match.nebulaWinner,
          scores: { ...room.match.scores }
        });
        break;
      }
      let r = engine.applyAction(room.match, { ...move, seat: turnSeat });
      if (!r.ok) {
        const valid = engine.getAllValidMoves(room.match);
        if (valid.length === 0) {
          engine.finalizeMatch(room.match);
          events.push({
            type: 'ended',
            nebulaWinner: room.match.nebulaWinner,
            scores: { ...room.match.scores }
          });
          break;
        }
        const [a, b] = valid[0];
        r = engine.applyAction(room.match, { seat: turnSeat, type: 'edge', a, b });
        if (!r.ok) break;
      }
      events.push(...r.events);
    } else {
      break;
    }
  }
  return events;
}

function finalizeRoomMatchIfEnded(engine, room, now) {
  if (!room || !room.match || room.match.phase !== 'ended') return false;
  engine.finalizeMatch(room.match);
  room.status = 'ended';
  room.standings = engine.computeStandings(room.match);
  room.updatedAt = now;
  room.expiresAt = now + PLAYING_ROOM_TTL_MS;

  if (!room.winsAwarded) {
    room.winsAwarded = true;
    for (const item of room.standings) {
      if (item.rank === 1) {
        const seatObj = room.seats.find((s) => s.seat === item.seat);
        if (seatObj && seatObj.type !== 'empty') {
          seatObj.wins = (seatObj.wins || 0) + 1;
        }
      }
    }
  }
  return true;
}

function createStarGameHandler(deps = {}) {
  const cloud = deps.cloud;
  const engine = deps.engine || DefaultEngine;
  const nowFn = typeof deps.nowFn === 'function' ? deps.nowFn : () => Date.now();

  if (!cloud) {
    throw new Error('createStarGameHandler requires wx-server-sdk cloud instance');
  }

  function getDb() {
    return cloud.database();
  }

  async function safeGetDoc(col, id) {
    try {
      const res = await col.doc(id).get();
      return (res && res.data) || null;
    } catch (_) {
      return null;
    }
  }

  async function getUserNickname(db, openid, preferred) {
    const distinctFallback = buildDistinctDefaultNickname(openid);
    const userDoc = await safeGetDoc(db.collection('users'), openid);
    const storedNick = userDoc && isCustomNickname(userDoc.nickname) ? sanitizeNickname(userDoc.nickname) : '';
    if (isCustomNickname(preferred)) {
      const cleanPref = sanitizeNickname(preferred);
      if (cleanPref === storedNick) return cleanPref;
      const sec = await verifyTextSecurity(openid, cleanPref, 1);
      if (sec.ok) return cleanPref;
      return storedNick || distinctFallback;
    }
    if (storedNick) {
      return storedNick;
    }
    return distinctFallback;
  }

  async function getUserLevelInfo(db, openid) {
    const userDoc = await safeGetDoc(db.collection('users'), openid);
    const rating = computeRatingFromUserDoc(userDoc);
    return Object.assign({ userDoc }, getLevelInfoFromRating(rating));
  }

  async function findActiveRoomId(db, event, now) {
    const roomsCol = db.collection('rooms');
    const explicitId = typeof event.roomId === 'string' ? event.roomId.trim() : '';
    if (explicitId) {
      const doc = await safeGetDoc(roomsCol, explicitId);
      if (doc && (!doc.expiresAt || doc.expiresAt > now)) {
        return doc._id;
      }
    }
    const cleanCode = String(event.code || '').trim().toUpperCase();
    if (!cleanCode) return null;
    const res = await roomsCol.where({ code: cleanCode }).get();
    const list = (res && Array.isArray(res.data)) ? res.data : [];
    const active = list
      .filter((r) => !r.expiresAt || r.expiresAt > now)
      .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    return active.length > 0 ? active[0]._id : null;
  }

  async function generateUniqueRoomCode(db, now) {
    const roomsCol = db.collection('rooms');
    for (let attempt = 0; attempt < 24; attempt++) {
      const code = String(1000 + Math.floor(Math.random() * 9000));
      const res = await roomsCol.where({ code }).get();
      const list = (res && Array.isArray(res.data)) ? res.data : [];
      const hasActive = list.some((r) => !r.expiresAt || r.expiresAt > now);
      if (!hasActive) return code;
    }
    return null;
  }

  async function mutateRoomAtomic(db, roomId, expectedVersion, mutator) {
    const runTx = async (tx) => {
      const roomsCol = tx.collection('rooms');
      let doc = null;
      try {
        const res = await roomsCol.doc(roomId).get();
        doc = (res && res.data) || null;
      } catch (_) {
        doc = null;
      }
      if (!doc) {
        return { ok: false, error: 'room_not_found' };
      }
      if (expectedVersion !== undefined && expectedVersion !== null) {
        const exp = Number(expectedVersion);
        if (Number.isFinite(exp) && Number(doc.version || 0) !== exp) {
          return {
            ok: false,
            error: 'version_conflict',
            currentVersion: Number(doc.version || 0),
            doc
          };
        }
      }

      const working = clonePlain(doc);
      const outcome = await mutator(working);
      if (!outcome || !outcome.ok) {
        return outcome || { ok: false, error: 'mutation_failed' };
      }

      if (outcome.deleteRoom) {
        await roomsCol.doc(roomId).remove();
        return outcome;
      }

      if (outcome.noWrite) {
        return Object.assign({}, outcome, { doc });
      }

      working.version = (Number(doc.version) || 0) + 1;
      await roomsCol.doc(roomId).set({ data: stripDocId(working) });
      return Object.assign({}, outcome, { doc: working });
    };

    if (typeof db.runTransaction === 'function') {
      return db.runTransaction(runTx);
    }
    return runTx(db);
  }

  async function recordRoomMatchStats(db, room, now) {
    if (!room || !room.match || !Array.isArray(room.standings)) return null;
    const usersCol = db.collection('users');
    const isCouple = room.roomMode === 'couple' || Boolean(room.match.config && room.match.config.isCouple);
    const activeSeats = (Array.isArray(room.seats) ? room.seats : []).filter((s) => s && (s.type === 'human' || s.type === 'ai'));
    const seatRatingBefore = {};
    const existingUsers = {};
    for (const s of activeSeats) {
      if (s.type === 'human' && s.openid) {
        const doc = await safeGetDoc(usersCol, s.openid);
        existingUsers[s.seat] = doc;
        seatRatingBefore[s.seat] = computeRatingFromUserDoc(doc || { rating: s.rating });
      } else {
        seatRatingBefore[s.seat] = clampRating(s.rating != null ? s.rating : DEFAULT_RATING);
      }
    }

    const winnerSeat = Number(room.match.winner) || 0;
    const isDraw = winnerSeat === 0;
    const ratingChanges = {};

    for (const seatObj of room.seats) {
      if (!seatObj || seatObj.type !== 'human' || !seatObj.openid) continue;
      const standing = room.standings.find((st) => st.seat === seatObj.seat);
      const won = !isDraw && Boolean(standing && standing.rank === 1);
      const score = Number((room.match.scores && room.match.scores[seatObj.seat]) || 0);
      const existing = existingUsers[seatObj.seat] || null;
      const beforeRating = seatRatingBefore[seatObj.seat] || DEFAULT_RATING;
      const beforeInfo = getLevelInfoFromRating(beforeRating);
      let afterRating = beforeRating;
      let delta = 0;

      if (!isCouple && activeSeats.length >= 2) {
        const opp = activeSeats.find((o) => o.seat !== seatObj.seat);
        const oppRating = opp ? (seatRatingBefore[opp.seat] || DEFAULT_RATING) : DEFAULT_RATING;
        const kFactor = opp && opp.type === 'ai' ? 16 : 32;
        const expected = 1 / (1 + Math.pow(10, (oppRating - beforeRating) / 400));
        const actual = isDraw ? 0.5 : (won ? 1 : 0);
        delta = Math.round(kFactor * (actual - expected));
        if (!isDraw && won && delta < 8) delta = 8;
        if (!isDraw && !won && delta > -6) delta = -6;
        afterRating = clampRating(beforeRating + delta);
        delta = afterRating - beforeRating;
        const afterInfo = getLevelInfoFromRating(afterRating);
        ratingChanges[seatObj.seat] = {
          before: beforeRating,
          after: afterRating,
          delta,
          levelBefore: beforeInfo.level,
          levelAfter: afterInfo.level,
          tierName: afterInfo.tierName
        };
      }

      try {
        if (existing) {
          await usersCol.doc(seatObj.openid).update({
            data: {
              wins: (Number(existing.wins) || 0) + (won ? 1 : 0),
              totalGames: (Number(existing.totalGames) || 0) + 1,
              bestScore: Math.max(Number(existing.bestScore) || 0, score),
              rating: afterRating,
              updatedAt: now
            }
          });
        } else {
          await usersCol.doc(seatObj.openid).set({
            data: {
              openid: seatObj.openid,
              nickname: sanitizeNickname(seatObj.name, '星旅人'),
              wins: won ? 1 : 0,
              totalGames: 1,
              bestScore: score,
              rating: afterRating,
              collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
              honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
              createdAt: now,
              updatedAt: now
            }
          });
        }
        const roomAutoScore = Math.max(score * 10 + (won ? 50 : 10), 10);
        await handleSubmitScore(db, seatObj.openid, {
          score: roomAutoScore,
          type: 'daily',
          nickname: seatObj.name,
          stageNum: 1
        }, now);
        await handleSubmitScore(db, seatObj.openid, {
          score: roomAutoScore,
          type: 'weekly',
          nickname: seatObj.name,
          stageNum: 1
        }, now);
      } catch (_) {}
    }

    const targetRoomId = room._id || room.roomId;
    if (Object.keys(ratingChanges).length > 0 && targetRoomId) {
      room.ratingChanges = ratingChanges;
      room.version = (Number(room.version) || 1) + 1;
      try {
        await db.collection('rooms').doc(targetRoomId).update({
          data: { ratingChanges, version: room.version, updatedAt: now }
        });
      } catch (_) {}
    }
    return ratingChanges;
  }

  const LOCAL_BLOCKED_RE = /(色情|黄片|约炮|裸聊|嫖娼|赌博|博彩|六合彩|时时彩|赌场|网赌|办证|发票|代孕|迷药|冰毒|海洛因|大麻|枪支|炸药|邪教|法轮功|翻墙|梯子|vpn|代考|作弊器|外挂|习近平|共产党|台独|港独|藏独|疆独|反共|六四|天安门)/i;

  async function verifyTextSecurity(openid, text, scene = 1) {
    const content = String(text || '').trim();
    if (!content) return { ok: true };
    if (LOCAL_BLOCKED_RE.test(content)) {
      return { ok: false, error: 'unsafe_content', message: '昵称包含违规敏感词，请修改后重试' };
    }
    const secApi = cloud && cloud.openapi && cloud.openapi.security;
    if (secApi && typeof secApi.msgSecCheck === 'function') {
      try {
        const res = await secApi.msgSecCheck({
          openid: String(openid || ''),
          scene: Number(scene) || 1,
          version: 2,
          content
        });
        const suggest = res && res.result && res.result.suggest;
        if (suggest && suggest !== 'pass') {
          return { ok: false, error: 'unsafe_content', message: '昵称包含不当内容，请修改后重试' };
        }
        if (res && Number(res.errCode) === 87014) {
          return { ok: false, error: 'unsafe_content', message: '昵称包含不当内容，请修改后重试' };
        }
      } catch (err) {
        const code = Number(err && (err.errCode || err.code));
        if (code === 87014) {
          return { ok: false, error: 'unsafe_content', message: '昵称包含不当内容，请修改后重试' };
        }
        // Fail closed on security check failure to strictly comply with WeChat content safety review
        console.error('[starGame] msgSecCheck error:', err);
        return { ok: false, error: 'sec_check_failed', message: '内容安全校验未通过，请稍后重试' };
      }
    }
    return { ok: true };
  }

  function normalizeLitStarList(arr) {
    if (!Array.isArray(arr)) return [];
    const seen = new Set();
    for (const v of arr) {
      const n = Number(v);
      if (Number.isInteger(n) && n >= 0 && n < 24) {
        seen.add(n);
      }
    }
    return Array.from(seen).sort((a, b) => a - b);
  }

  function normalizeCollection(raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    const litOut = {};
    if (src.litByTheme && typeof src.litByTheme === 'object') {
      for (const k of Object.keys(src.litByTheme)) {
        const clean = normalizeLitStarList(src.litByTheme[k]);
        if (clean.length > 0) litOut[k] = clean;
      }
    }
    const trialsOut = {};
    if (src.skinTrials && typeof src.skinTrials === 'object') {
      for (const k of Object.keys(src.skinTrials)) {
        const ts = Number(src.skinTrials[k]);
        if (Number.isFinite(ts) && ts > 0) trialsOut[k] = ts;
      }
    }
    return {
      stardust: Math.max(0, Math.floor(Number(src.stardust) || 0)),
      litByTheme: litOut,
      selectedTheme: typeof src.selectedTheme === 'string' && src.selectedTheme.trim() ? src.selectedTheme.trim() : 'default',
      skinTrials: trialsOut
    };
  }

  function mergeCollections(baseRaw, incomingRaw) {
    const base = normalizeCollection(baseRaw);
    const inc = normalizeCollection(incomingRaw);
    const mergedLit = {};
    const themeIds = new Set([...Object.keys(base.litByTheme), ...Object.keys(inc.litByTheme)]);
    for (const tid of themeIds) {
      const union = normalizeLitStarList([...(base.litByTheme[tid] || []), ...(inc.litByTheme[tid] || [])]);
      if (union.length > 0) mergedLit[tid] = union;
    }
    const mergedTrials = Object.assign({}, base.skinTrials, inc.skinTrials);
    return {
      stardust: inc.stardust,
      litByTheme: mergedLit,
      selectedTheme: inc.selectedTheme || base.selectedTheme || 'default',
      skinTrials: mergedTrials
    };
  }

  async function handleLoginOrUpdateProfile(db, openid, event, now) {
    const usersCol = db.collection('users');
    const existing = await safeGetDoc(usersCol, openid);
    const incomingNick = typeof event.nickname === 'string' ? event.nickname.trim().slice(0, 12) : '';
    if (incomingNick && isCustomNickname(incomingNick)) {
      const sec = await verifyTextSecurity(openid, incomingNick, 1);
      if (!sec.ok) return sec;
    }

    const distinctDefault = buildDistinctDefaultNickname(openid);
    if (!existing) {
      const nickname = isCustomNickname(incomingNick) ? incomingNick : distinctDefault;
      const initCollection = event.collection && typeof event.collection === 'object'
        ? normalizeCollection(event.collection)
        : normalizeCollection(null);
      if (Number.isFinite(Number(event.stardustDelta)) && Number(event.stardustDelta) > 0 && !(event.collection && typeof event.collection === 'object')) {
        initCollection.stardust += Math.min(20, Math.floor(Number(event.stardustDelta)));
      }
      const userDoc = {
        openid,
        nickname,
        wins: 0,
        totalGames: 0,
        bestScore: 0,
        rating: DEFAULT_RATING,
        collection: initCollection,
        honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
        createdAt: now,
        updatedAt: now
      };
      await usersCol.doc(openid).set({ data: userDoc });
      const initLv = getLevelInfoFromRating(DEFAULT_RATING);
      return {
        ok: true,
        openid,
        userId: openid,
        user: {
          userId: openid,
          openid,
          nickname: userDoc.nickname,
          wins: 0,
          totalGames: 0,
          bestScore: 0,
          rating: initLv.rating,
          level: initLv.level,
          tierName: initLv.tierName
        },
        collection: userDoc.collection,
        honors: userDoc.honors
      };
    }

    const patch = { updatedAt: now };
    let nextNickname = isCustomNickname(existing.nickname) ? existing.nickname : distinctDefault;
    if (isCustomNickname(incomingNick) && incomingNick !== existing.nickname) {
      nextNickname = incomingNick;
      patch.nickname = nextNickname;
    } else if (!isCustomNickname(existing.nickname) && existing.nickname !== distinctDefault) {
      patch.nickname = distinctDefault;
    }
    if (event.collection && typeof event.collection === 'object') {
      patch.collection = mergeCollections(existing.collection, event.collection);
    } else if (Number.isFinite(Number(event.stardustDelta)) && Number(event.stardustDelta) > 0) {
      const baseCol = normalizeCollection(existing.collection);
      baseCol.stardust += Math.min(20, Math.floor(Number(event.stardustDelta)));
      patch.collection = baseCol;
    }
    await usersCol.doc(openid).update({ data: patch });
    if (patch.nickname) {
      try {
        const scoresCol = db.collection('scores');
        const updatedScoreIds = new Set();
        try {
          const allMyScores = await scoresCol.where({ openid }).limit(40).get();
          const scoreRows = (allMyScores && Array.isArray(allMyScores.data)) ? allMyScores.data : [];
          for (const sr of scoreRows) {
            if (sr && sr._id && sr.nickname !== patch.nickname) {
              updatedScoreIds.add(sr._id);
              await scoresCol.doc(sr._id).update({ data: { nickname: patch.nickname, updatedAt: now } });
            }
          }
        } catch (_) {}
        for (const t of ['daily', 'weekly']) {
          const pKey = getPeriodKey(t, now, '');
          const sId = `${t}_${pKey}_${openid}`;
          if (updatedScoreIds.has(sId)) continue;
          const sDoc = await safeGetDoc(scoresCol, sId);
          if (sDoc && sDoc.nickname !== patch.nickname) {
            await scoresCol.doc(sId).update({ data: { nickname: patch.nickname, updatedAt: now } });
          }
        }
      } catch (_) {}
    }

    const finalCollection = normalizeCollection(patch.collection || existing.collection);
    const finalHonors = existing.honors || { dailyBadge: null, weeklyTitle: null, weeklyFrame: null };
    const lvInfo = getLevelInfoFromRating(computeRatingFromUserDoc(existing));

    return {
      ok: true,
      openid,
      userId: openid,
      user: {
        userId: openid,
        openid,
        nickname: nextNickname,
        wins: Number(existing.wins) || 0,
        totalGames: Number(existing.totalGames) || 0,
        bestScore: Number(existing.bestScore) || 0,
        rating: lvInfo.rating,
        level: lvInfo.level,
        tierName: lvInfo.tierName
      },
      collection: finalCollection,
      honors: finalHonors
    };
  }

  async function handleCreateRoom(db, openid, event, now) {
    const maxPlayers = event.maxPlayers == null ? 4 : Number(event.maxPlayers);
    if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 4) {
      return { ok: false, error: 'invalid_max_players' };
    }
    const presetKey = event.presetKey == null ? 'classic' : String(event.presetKey);
    if (!engine.MULTI_PRESETS || !engine.MULTI_PRESETS[presetKey]) {
      return { ok: false, error: 'invalid_preset' };
    }
    const roomMode = event.roomMode === 'couple'
      ? 'couple'
      : (event.roomMode === 'versus'
        ? 'versus'
        : (presetKey.startsWith('couple_') ? 'couple' : 'versus'));

    const code = await generateUniqueRoomCode(db, now);
    if (!code) {
      return { ok: false, error: 'rooms_full' };
    }

    const rawName = event.nickname != null ? event.nickname : event.name;
    const resolvedName = await getUserNickname(db, openid, rawName);
    const hostLv = await getUserLevelInfo(db, openid);
    const hasCustom = isCustomNickname(resolvedName);
    const seats = [];
    for (let s = 1; s <= maxPlayers; s++) {
      if (s === 1) {
        seats.push({
          seat: 1,
          type: 'human',
          openid,
          name: resolvedName || defaultHumanName(engine, 1),
          customName: hasCustom,
          offline: false,
          wins: 0,
          aiLevel: 0,
          rating: hostLv.rating,
          level: hostLv.level,
          tierName: hostLv.tierName,
          isMatchedBot: false
        });
      } else {
        seats.push(createEmptySeat(s));
      }
    }

    const roomId = `r_${code}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const roomDoc = {
      code,
      status: 'waiting',
      maxPlayers,
      presetKey,
      roomMode,
      hostSeat: 1,
      hostOpenid: openid,
      seats,
      match: null,
      standings: null,
      winsAwarded: false,
      lastEvents: [],
      version: 1,
      expiresAt: now + WAITING_ROOM_TTL_MS,
      createdAt: now,
      updatedAt: now
    };

    await db.collection('rooms').doc(roomId).set({ data: roomDoc });
    const fullDoc = Object.assign({ _id: roomId }, roomDoc);
    return {
      ok: true,
      openid,
      roomId,
      mySeat: 1,
      version: Number(fullDoc.version) || 1,
      room: formatRoomForClient(fullDoc, openid)
    };
  }

  async function handleJoinRoom(db, openid, event, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) {
      return { ok: false, error: 'room_not_found' };
    }

    const rawName = event.nickname != null ? event.nickname : event.name;
    const resolvedName = await getUserNickname(db, openid, rawName);
    const joinerLv = await getUserLevelInfo(db, openid);

    const res = await mutateRoomAtomic(db, roomId, null, (room) => {
      if (room.expiresAt && room.expiresAt <= now) {
        return { ok: false, error: 'room_not_found' };
      }

      const existing = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (existing) {
        let changed = false;
        if (existing.offline) {
          existing.offline = false;
          changed = true;
        }
        if (isCustomNickname(resolvedName) && (existing.name !== resolvedName || !existing.customName)) {
          existing.name = resolvedName;
          existing.customName = true;
          changed = true;
          if (room.match && Array.isArray(room.match.seats)) {
            const ms = room.match.seats.find((x) => x && x.seat === existing.seat);
            if (ms) ms.name = existing.name;
          }
        }
        const ttlLeft = room.expiresAt ? (room.expiresAt - now) : 0;
        const nearExpiry = ttlLeft < 5 * 60 * 1000;
        if (!changed && !nearExpiry) {
          return { ok: true, mySeat: existing.seat, reconnected: true, noWrite: true };
        }
        room.updatedAt = now;
        room.expiresAt = now + (room.status === 'waiting' ? WAITING_ROOM_TTL_MS : PLAYING_ROOM_TTL_MS);
        return { ok: true, mySeat: existing.seat, reconnected: true };
      }

      if (room.status === 'matching') {
        return { ok: false, error: 'room_not_found' };
      }
      if (room.status === 'playing') {
        return { ok: false, error: 'match_in_progress' };
      }

      const emptySeat = room.seats.find((s) => s.type === 'empty');
      if (!emptySeat) {
        return { ok: false, error: 'room_full' };
      }

      emptySeat.type = 'human';
      emptySeat.openid = openid;
      emptySeat.name = resolvedName || defaultHumanName(engine, emptySeat.seat);
      emptySeat.customName = isCustomNickname(resolvedName);
      emptySeat.offline = false;
      emptySeat.wins = 0;
      emptySeat.aiLevel = 0;
      emptySeat.rating = joinerLv.rating;
      emptySeat.level = joinerLv.level;
      emptySeat.tierName = joinerLv.tierName;
      emptySeat.isMatchedBot = false;

      const hostObj = room.seats.find((s) => s.seat === room.hostSeat);
      if (!hostObj || hostObj.type !== 'human') {
        room.hostSeat = emptySeat.seat;
        room.hostOpenid = openid;
      }

      room.updatedAt = now;
      room.expiresAt = now + WAITING_ROOM_TTL_MS;
      return { ok: true, mySeat: emptySeat.seat, reconnected: false };
    });

    if (!res.ok) return res;
    return {
      ok: true,
      openid,
      roomId,
      mySeat: res.mySeat,
      reconnected: Boolean(res.reconnected),
      version: Number(res.doc && res.doc.version) || 1,
      room: formatRoomForClient(res.doc, openid)
    };
  }

  async function handleLeaveRoom(db, openid, event, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) {
      return { ok: true, closed: false };
    }

    const res = await mutateRoomAtomic(db, roomId, null, (room) => {
      const seatObj = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (!seatObj) {
        return { ok: false, error: 'not_in_room' };
      }

      const leavingSeatNum = seatObj.seat;
      if (room.status === 'playing' && room.match) {
        seatObj.type = 'ai';
        seatObj.openid = null;
        seatObj.name = defaultAiName(engine, leavingSeatNum);
        seatObj.customName = false;
        seatObj.offline = false;
        seatObj.aiLevel = 0.8;
        if (Array.isArray(room.match.seats)) {
          const ms = room.match.seats.find((x) => x && x.seat === leavingSeatNum);
          if (ms) {
            ms.type = 'ai';
            ms.name = seatObj.name;
            ms.aiLevel = 0.8;
          }
        }
        const nextHuman = room.seats.find((s) => s.type === 'human');
        if (!nextHuman) {
          return { ok: true, deleteRoom: true, closed: true };
        }
        if (room.hostSeat === leavingSeatNum) {
          room.hostSeat = nextHuman.seat;
          room.hostOpenid = nextHuman.openid;
        }
        const aiEvents = stepAiTurns(engine, room);
        room.lastEvents = aiEvents;
        finalizeRoomMatchIfEnded(engine, room, now);
      } else {
        Object.assign(seatObj, createEmptySeat(leavingSeatNum));
        const nextHuman = room.seats.find((s) => s.type === 'human');
        if (!nextHuman) {
          return { ok: true, deleteRoom: true, closed: true };
        }
        if (room.hostSeat === leavingSeatNum) {
          room.hostSeat = nextHuman.seat;
          room.hostOpenid = nextHuman.openid;
        }
      }

      room.updatedAt = now;
      room.expiresAt = now + (room.status === 'waiting' ? WAITING_ROOM_TTL_MS : PLAYING_ROOM_TTL_MS);
      return { ok: true, closed: false };
    });

    if (!res.ok) {
      if (res.error === 'not_in_room' || res.error === 'room_not_found') {
        return { ok: true, closed: false };
      }
      return res;
    }
    return {
      ok: true,
      closed: Boolean(res.closed),
      room: res.doc ? formatRoomForClient(res.doc, openid) : null
    };
  }

  async function handleUpdateRoomName(db, openid, event, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) return { ok: false, error: 'room_not_found' };
    const cleanName = sanitizeNickname(event.nickname != null ? event.nickname : event.name, '');
    if (!cleanName) return { ok: false, error: 'invalid_name' };
    const sec = await verifyTextSecurity(openid, cleanName, 1);
    if (!sec.ok) return sec;

    const res = await mutateRoomAtomic(db, roomId, null, (room) => {
      const seatObj = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (!seatObj) return { ok: false, error: 'not_in_room' };
      if (seatObj.name === cleanName && seatObj.customName === true) {
        return { ok: true, noWrite: true };
      }
      seatObj.name = cleanName;
      seatObj.customName = true;
      if (room.match && Array.isArray(room.match.seats)) {
        const ms = room.match.seats.find((x) => x && x.seat === seatObj.seat);
        if (ms) ms.name = cleanName;
      }
      room.updatedAt = now;
      return { ok: true };
    });

    if (!res.ok) return res;
    return {
      ok: true,
      openid,
      roomId,
      version: Number(res.doc && res.doc.version) || 1,
      room: formatRoomForClient(res.doc, openid)
    };
  }

  async function handleUpdateRoomConfig(db, openid, event, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) return { ok: false, error: 'room_not_found' };

    const nextPreset = event.presetKey != null ? String(event.presetKey).trim() : null;
    if (nextPreset && (!engine.MULTI_PRESETS || !engine.MULTI_PRESETS[nextPreset])) {
      return { ok: false, error: 'invalid_preset' };
    }
    const nextMode = event.roomMode != null ? String(event.roomMode).trim() : null;
    if (nextMode && nextMode !== 'versus' && nextMode !== 'couple') {
      return { ok: false, error: 'invalid_room_mode' };
    }

    const res = await mutateRoomAtomic(db, roomId, null, (room) => {
      if (room.status === 'playing') return { ok: false, error: 'match_in_progress' };
      const caller = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (!caller || caller.seat !== room.hostSeat) return { ok: false, error: 'not_host' };
      if (nextMode) room.roomMode = nextMode;
      if (nextPreset) room.presetKey = nextPreset;
      room.updatedAt = now;
      room.expiresAt = now + WAITING_ROOM_TTL_MS;
      return { ok: true };
    });

    if (!res.ok) return res;
    return {
      ok: true,
      openid,
      roomId,
      room: formatRoomForClient(res.doc, openid)
    };
  }

  async function handleSetSeatAI(db, openid, event, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) return { ok: false, error: 'room_not_found' };
    const seatNum = Number(event.seat);
    const enabled = Boolean(event.enabled);

    const res = await mutateRoomAtomic(db, roomId, null, (room) => {
      if (room.status === 'playing') return { ok: false, error: 'match_in_progress' };
      const caller = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (!caller || caller.seat !== room.hostSeat) return { ok: false, error: 'not_host' };
      if (!Number.isInteger(seatNum) || seatNum < 1 || seatNum > room.maxPlayers) {
        return { ok: false, error: 'invalid_seat' };
      }
      const target = room.seats[seatNum - 1];
      if (target.type === 'human') return { ok: false, error: 'seat_occupied_by_human' };
      if (enabled) {
        target.type = 'ai';
        target.openid = null;
        target.name = defaultAiName(engine, seatNum);
        target.customName = false;
        target.offline = false;
        target.aiLevel = 0.8;
      } else {
        Object.assign(target, createEmptySeat(seatNum));
      }
      room.updatedAt = now;
      return { ok: true };
    });

    if (!res.ok) return res;
    return {
      ok: true,
      openid,
      roomId,
      room: formatRoomForClient(res.doc, openid)
    };
  }

  function buildRandomMatchState(seats, now, explicitSeed) {
    const resolvedSeed = explicitSeed !== undefined && explicitSeed !== null
      ? (Number(explicitSeed) >>> 0)
      : (((Math.floor(Math.random() * 0xffffffff) ^ (now >>> 0)) >>> 0) || 1);
    const engineSeats = seats.map((s) => ({
      seat: s.seat,
      name: s.name,
      type: s.type,
      aiLevel: s.type === 'ai' ? s.aiLevel : 0
    }));
    return engine.createMatchState({
      seed: resolvedSeed,
      mode: 'room',
      playerCount: seats.length,
      presetKey: 'classic',
      roomMode: 'versus',
      seats: engineSeats
    });
  }

  async function cleanupEmptyPrivateRoom(db, roomId, openid) {
    if (!roomId || typeof roomId !== 'string') return;
    try {
      await mutateRoomAtomic(db, roomId.trim(), null, (room) => {
        if (room.status !== 'waiting' && room.status !== 'matching') return { ok: false, error: 'skip' };
        const humans = (room.seats || []).filter((s) => s && s.type === 'human');
        if (humans.length === 1 && humans[0].openid === openid) {
          return { ok: true, deleteRoom: true };
        }
        return { ok: false, error: 'skip' };
      });
    } catch (_) {}
  }

  async function cleanupOwnStaleMatchingTickets(db, openid, keepRoomId) {
    try {
      const res = await db.collection('rooms').where({ status: 'matching', hostOpenid: openid }).get();
      const rows = (res && Array.isArray(res.data)) ? res.data : [];
      for (const r of rows) {
        if (keepRoomId && r._id === keepRoomId) continue;
        await cleanupEmptyPrivateRoom(db, r._id, openid);
      }
    } catch (_) {}
  }

  async function findAndClaimMatchCandidate(db, { openid, resolvedName, myLv, callerWaitSec, now, seed }) {
    const roomsCol = db.collection('rooms');
    const res = await roomsCol.where({ status: 'matching', roomMode: 'versus' }).get();
    const list = (res && Array.isArray(res.data)) ? res.data : [];

    const candidates = [];
    for (const r of list) {
      if (!r || !r._id || r.hostOpenid === openid) continue;
      if (r.matchExpiresAt && r.matchExpiresAt <= now) continue;
      if (r.expiresAt && r.expiresAt <= now) continue;
      const seats = Array.isArray(r.seats) ? r.seats : [];
      if (seats.length < 2 || !seats[0] || seats[0].type !== 'human' || !seats[1] || seats[1].type !== 'empty') {
        continue;
      }
      const candRating = clampRating(r.hostRating != null ? r.hostRating : seats[0].rating);
      const candLvInfo = getLevelInfoFromRating(candRating);
      const candLevel = Number(r.hostLevel) || candLvInfo.level;
      const candWaitSec = Math.max(0, (now - (Number(r.matchStartedAt) || Number(r.createdAt) || now)) / 1000);
      const effectiveWait = Math.max(Number(callerWaitSec) || 0, candWaitSec);
      const tol = getMatchTolerance(effectiveWait);
      const levelDiff = Math.abs(candLevel - myLv.level);
      const ratingDiff = Math.abs(candRating - myLv.rating);
      if (levelDiff <= tol.maxLevelDiff || ratingDiff <= tol.maxRatingDiff) {
        candidates.push({
          doc: r,
          levelDiff,
          ratingDiff,
          startedAt: Number(r.matchStartedAt) || Number(r.createdAt) || 0
        });
      }
    }

    candidates.sort((a, b) => {
      if (a.levelDiff !== b.levelDiff) return a.levelDiff - b.levelDiff;
      if (a.ratingDiff !== b.ratingDiff) return a.ratingDiff - b.ratingDiff;
      return a.startedAt - b.startedAt;
    });

    for (const cand of candidates) {
      const claimRes = await mutateRoomAtomic(db, cand.doc._id, cand.doc.version, (room) => {
        if (room.status !== 'matching') return { ok: false, error: 'already_matched' };
        if (room.matchExpiresAt && room.matchExpiresAt <= now) return { ok: false, error: 'ticket_expired' };
        if (room.hostOpenid === openid) return { ok: false, error: 'self_match' };
        const seat2 = room.seats && room.seats[1];
        if (!seat2 || seat2.type !== 'empty') return { ok: false, error: 'room_full' };

        seat2.type = 'human';
        seat2.openid = openid;
        seat2.name = resolvedName || defaultHumanName(engine, 2);
        seat2.customName = isCustomNickname(resolvedName);
        seat2.offline = false;
        seat2.wins = 0;
        seat2.aiLevel = 0;
        seat2.rating = myLv.rating;
        seat2.level = myLv.level;
        seat2.tierName = myLv.tierName;
        seat2.isMatchedBot = false;

        room.status = 'playing';
        room.isMatchmaking = false;
        room.isRandomMatch = true;
        room.roomMode = 'versus';
        room.presetKey = 'classic';
        room.standings = null;
        room.ratingChanges = null;
        room.winsAwarded = false;
        room.match = buildRandomMatchState(room.seats.slice(0, 2), now, seed);
        room.lastEvents = stepAiTurns(engine, room);
        finalizeRoomMatchIfEnded(engine, room, now);
        room.updatedAt = now;
        room.expiresAt = now + PLAYING_ROOM_TTL_MS;
        return { ok: true, mySeat: 2 };
      });
      if (claimRes && claimRes.ok && claimRes.doc) {
        return {
          ok: true,
          matched: true,
          roomId: cand.doc._id,
          mySeat: 2,
          doc: claimRes.doc
        };
      }
    }
    return null;
  }

  async function handleStartRandomMatch(db, openid, event, now) {
    if (event.previousRoomId) {
      await cleanupEmptyPrivateRoom(db, event.previousRoomId, openid);
    }
    await cleanupOwnStaleMatchingTickets(db, openid, null);

    const rawName = event.nickname != null ? event.nickname : event.name;
    const resolvedName = await getUserNickname(db, openid, rawName);
    const myLv = await getUserLevelInfo(db, openid);

    const claimed = await findAndClaimMatchCandidate(db, {
      openid,
      resolvedName,
      myLv,
      callerWaitSec: 0,
      now,
      seed: event.seed
    });
    if (claimed) {
      return {
        ok: true,
        matched: true,
        openid,
        roomId: claimed.roomId,
        mySeat: claimed.mySeat,
        version: Number(claimed.doc.version) || 1,
        myLevel: myLv.level,
        myRating: myLv.rating,
        myTierName: myLv.tierName,
        room: formatRoomForClient(claimed.doc, openid)
      };
    }

    const code = await generateUniqueRoomCode(db, now);
    if (!code) {
      return { ok: false, error: 'rooms_full' };
    }
    const roomId = `m_${code}_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const hasCustom = isCustomNickname(resolvedName);
    const seats = [
      {
        seat: 1,
        type: 'human',
        openid,
        name: resolvedName || defaultHumanName(engine, 1),
        customName: hasCustom,
        offline: false,
        wins: 0,
        aiLevel: 0,
        rating: myLv.rating,
        level: myLv.level,
        tierName: myLv.tierName,
        isMatchedBot: false
      },
      createEmptySeat(2)
    ];

    const ticketDoc = {
      code,
      status: 'matching',
      isMatchmaking: true,
      isRandomMatch: true,
      maxPlayers: 2,
      presetKey: 'classic',
      roomMode: 'versus',
      hostSeat: 1,
      hostOpenid: openid,
      hostLevel: myLv.level,
      hostRating: myLv.rating,
      hostTierName: myLv.tierName,
      matchStartedAt: now,
      matchExpiresAt: now + MATCH_TICKET_TTL_MS,
      seats,
      match: null,
      standings: null,
      ratingChanges: null,
      winsAwarded: false,
      lastEvents: [],
      version: 1,
      expiresAt: now + WAITING_ROOM_TTL_MS,
      createdAt: now,
      updatedAt: now
    };
    await db.collection('rooms').doc(roomId).set({ data: ticketDoc });
    const fullDoc = Object.assign({ _id: roomId }, ticketDoc);
    return {
      ok: true,
      matched: false,
      openid,
      ticketRoomId: roomId,
      roomId,
      mySeat: 1,
      version: 1,
      myLevel: myLv.level,
      myRating: myLv.rating,
      myTierName: myLv.tierName,
      waitSec: 0,
      maxLevelDiff: 1,
      room: formatRoomForClient(fullDoc, openid)
    };
  }

  async function handlePollRandomMatch(db, openid, event, now) {
    const roomsCol = db.collection('rooms');
    let ticketId = typeof event.ticketRoomId === 'string' && event.ticketRoomId.trim()
      ? event.ticketRoomId.trim()
      : (typeof event.roomId === 'string' && event.roomId.trim() ? event.roomId.trim() : '');
    let ticketDoc = ticketId ? await safeGetDoc(roomsCol, ticketId) : null;

    if (!ticketDoc) {
      const ownRes = await roomsCol.where({ status: 'matching', hostOpenid: openid }).get();
      const ownList = (ownRes && Array.isArray(ownRes.data)) ? ownRes.data : [];
      if (ownList.length > 0) {
        ticketDoc = ownList.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0))[0];
        ticketId = ticketDoc._id;
      }
    }

    if (!ticketDoc) {
      return { ok: false, error: 'match_ticket_expired' };
    }

    const myLv = await getUserLevelInfo(db, openid);

    // Ticket already matched by another player!
    if (ticketDoc.status === 'playing' || ticketDoc.status === 'ended') {
      const mySeatObj = (ticketDoc.seats || []).find((s) => s && s.type === 'human' && s.openid === openid);
      return {
        ok: true,
        matched: true,
        openid,
        roomId: ticketId,
        mySeat: mySeatObj ? mySeatObj.seat : 1,
        version: Number(ticketDoc.version) || 1,
        myLevel: myLv.level,
        myRating: myLv.rating,
        myTierName: myLv.tierName,
        room: formatRoomForClient(ticketDoc, openid)
      };
    }

    if (ticketDoc.status !== 'matching' || ticketDoc.hostOpenid !== openid) {
      return { ok: false, error: 'match_ticket_expired' };
    }

    const startedAt = Number(ticketDoc.matchStartedAt) || Number(ticketDoc.createdAt) || now;
    const waitMs = Math.max(0, now - startedAt);
    const waitSec = waitMs / 1000;
    const tol = getMatchTolerance(waitSec);
    const resolvedName = (ticketDoc.seats && ticketDoc.seats[0] && ticketDoc.seats[0].name) || await getUserNickname(db, openid, event.nickname);

    // Heartbeat refresh on ticket TTL
    try {
      await roomsCol.doc(ticketId).update({
        data: {
          matchExpiresAt: now + MATCH_TICKET_TTL_MS,
          updatedAt: now
        }
      });
    } catch (_) {}

    // Re-search with widened tolerance
    const claimed = await findAndClaimMatchCandidate(db, {
      openid,
      resolvedName,
      myLv,
      callerWaitSec: waitSec,
      now,
      seed: event.seed
    });
    if (claimed) {
      await cleanupEmptyPrivateRoom(db, ticketId, openid);
      return {
        ok: true,
        matched: true,
        openid,
        roomId: claimed.roomId,
        mySeat: claimed.mySeat,
        version: Number(claimed.doc.version) || 1,
        myLevel: myLv.level,
        myRating: myLv.rating,
        myTierName: myLv.tierName,
        room: formatRoomForClient(claimed.doc, openid)
      };
    }

    // Re-check ticket in case someone claimed us during candidate scan
    const latestTicket = await safeGetDoc(roomsCol, ticketId);
    if (latestTicket && (latestTicket.status === 'playing' || latestTicket.status === 'ended')) {
      const mySeatObj = (latestTicket.seats || []).find((s) => s && s.type === 'human' && s.openid === openid);
      return {
        ok: true,
        matched: true,
        openid,
        roomId: ticketId,
        mySeat: mySeatObj ? mySeatObj.seat : 1,
        version: Number(latestTicket.version) || 1,
        myLevel: myLv.level,
        myRating: myLv.rating,
        myTierName: myLv.tierName,
        room: formatRoomForClient(latestTicket, openid)
      };
    }

    // Optional level-calibrated star-traveler fill after MATCH_AI_FALLBACK_MS so indie launch never hangs
    const allowAiFallback = event.allowAiFallback !== false;
    if (allowAiFallback && waitMs >= MATCH_AI_FALLBACK_MS) {
      const botRating = clampRating(myLv.rating + Math.round(((now % 61) - 30)));
      const botLv = getLevelInfoFromRating(botRating);
      const botSkill = computeAiSkillForLevel(myLv.level);
      const botName = pickMatchedBotName(now + myLv.rating);

      const fillRes = await mutateRoomAtomic(db, ticketId, null, (room) => {
        if (room.status === 'playing' || room.status === 'ended') {
          return { ok: true, alreadyMatched: true, noWrite: true };
        }
        if (room.status !== 'matching') {
          return { ok: false, error: 'match_ticket_expired' };
        }
        const seat2 = room.seats && room.seats[1];
        if (!seat2 || seat2.type !== 'empty') {
          return { ok: false, error: 'already_matched' };
        }
        seat2.type = 'ai';
        seat2.openid = null;
        seat2.name = botName;
        seat2.customName = true;
        seat2.offline = false;
        seat2.wins = 0;
        seat2.aiLevel = botSkill;
        seat2.rating = botLv.rating;
        seat2.level = botLv.level;
        seat2.tierName = botLv.tierName;
        seat2.isMatchedBot = true;

        room.status = 'playing';
        room.isMatchmaking = false;
        room.isRandomMatch = true;
        room.roomMode = 'versus';
        room.presetKey = 'classic';
        room.standings = null;
        room.ratingChanges = null;
        room.winsAwarded = false;
        room.match = buildRandomMatchState(room.seats.slice(0, 2), now, event.seed);
        room.lastEvents = stepAiTurns(engine, room);
        finalizeRoomMatchIfEnded(engine, room, now);
        room.updatedAt = now;
        room.expiresAt = now + PLAYING_ROOM_TTL_MS;
        return { ok: true, matchedFallback: true };
      });
      if (fillRes && fillRes.ok && fillRes.doc) {
        const mySeatObj = (fillRes.doc.seats || []).find((s) => s && s.type === 'human' && s.openid === openid);
        return {
          ok: true,
          matched: true,
          matchedFallback: Boolean(fillRes.matchedFallback),
          openid,
          roomId: ticketId,
          mySeat: mySeatObj ? mySeatObj.seat : 1,
          version: Number(fillRes.doc.version) || 1,
          myLevel: myLv.level,
          myRating: myLv.rating,
          myTierName: myLv.tierName,
          room: formatRoomForClient(fillRes.doc, openid)
        };
      }
    }

    return {
      ok: true,
      matched: false,
      openid,
      ticketRoomId: ticketId,
      roomId: ticketId,
      mySeat: 1,
      myLevel: myLv.level,
      myRating: myLv.rating,
      myTierName: myLv.tierName,
      waitSec: Math.floor(waitSec),
      maxLevelDiff: Number.isFinite(tol.maxLevelDiff) ? tol.maxLevelDiff : -1,
      room: formatRoomForClient(latestTicket || ticketDoc, openid)
    };
  }

  async function handleCancelRandomMatch(db, openid, event, now) {
    const roomsCol = db.collection('rooms');
    let ticketId = typeof event.ticketRoomId === 'string' && event.ticketRoomId.trim()
      ? event.ticketRoomId.trim()
      : (typeof event.roomId === 'string' && event.roomId.trim() ? event.roomId.trim() : '');

    if (!ticketId) {
      const ownRes = await roomsCol.where({ status: 'matching', hostOpenid: openid }).get();
      const ownList = (ownRes && Array.isArray(ownRes.data)) ? ownRes.data : [];
      if (ownList.length === 0) {
        return { ok: true, cancelled: true };
      }
      ticketId = ownList[0]._id;
    }

    const res = await mutateRoomAtomic(db, ticketId, null, (room) => {
      if (room.status === 'matching' && room.hostOpenid === openid) {
        return { ok: true, deleteRoom: true, cancelled: true };
      }
      if (room.status === 'playing') {
        const mySeatObj = (room.seats || []).find((s) => s && s.type === 'human' && s.openid === openid);
        if (mySeatObj) {
          return { ok: true, noWrite: true, cancelled: false, matched: true, mySeat: mySeatObj.seat };
        }
      }
      return { ok: true, noWrite: true, cancelled: true };
    });

    if (!res.ok) {
      if (res.error === 'room_not_found') return { ok: true, cancelled: true };
      return res;
    }
    if (res.matched && res.doc) {
      return {
        ok: true,
        cancelled: false,
        matched: true,
        openid,
        roomId: ticketId,
        mySeat: res.mySeat || 1,
        version: Number(res.doc.version) || 1,
        room: formatRoomForClient(res.doc, openid)
      };
    }
    return { ok: true, cancelled: true };
  }

  async function handleStartMatch(db, openid, event, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) return { ok: false, error: 'room_not_found' };

    const res = await mutateRoomAtomic(db, roomId, event.expectedVersion, (room) => {
      if (room.expiresAt && room.expiresAt <= now) {
        return { ok: false, error: 'room_not_found' };
      }
      if (room.status === 'playing') {
        return { ok: false, error: 'match_in_progress' };
      }
      const caller = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (!caller || (room.status !== 'ended' && caller.seat !== room.hostSeat)) {
        return { ok: false, error: 'not_host' };
      }
      if (event.presetKey && engine.MULTI_PRESETS && engine.MULTI_PRESETS[String(event.presetKey)]) {
        room.presetKey = String(event.presetKey);
      }
      if (event.roomMode === 'versus' || event.roomMode === 'couple') {
        room.roomMode = event.roomMode;
      }
      const occupied = room.seats.filter((s) => s.type === 'human' || s.type === 'ai');
      if (occupied.length < 2) {
        return { ok: false, error: 'not_enough_players' };
      }

      const compactedSeats = [];
      let newHostSeat = 1;
      for (let i = 0; i < occupied.length; i++) {
        const item = occupied[i];
        const nextSeatNum = i + 1;
        if (item.seat === room.hostSeat) newHostSeat = nextSeatNum;
        let nextName = item.name;
        if (!item.customName) {
          nextName = item.type === 'ai'
            ? defaultAiName(engine, nextSeatNum)
            : defaultHumanName(engine, nextSeatNum);
        }
        compactedSeats.push({
          seat: nextSeatNum,
          type: item.type,
          openid: item.openid || null,
          name: nextName,
          customName: Boolean(item.customName),
          offline: false,
          wins: Number(item.wins) || 0,
          aiLevel: item.type === 'ai' ? (item.aiLevel || 0.8) : 0,
          rating: item.rating != null ? clampRating(item.rating) : DEFAULT_RATING,
          level: Number(item.level) || getLevelInfoFromRating(item.rating).level,
          tierName: item.tierName || getLevelInfoFromRating(item.rating).tierName,
          isMatchedBot: Boolean(item.isMatchedBot)
        });
      }
      for (let s = occupied.length + 1; s <= room.maxPlayers; s++) {
        compactedSeats.push(createEmptySeat(s));
      }

      room.seats = compactedSeats;
      room.hostSeat = newHostSeat;
      room.hostOpenid = compactedSeats[newHostSeat - 1].openid;

      const resolvedSeed = event.seed !== undefined && event.seed !== null
        ? (Number(event.seed) >>> 0)
        : (((Math.floor(Math.random() * 0xffffffff) ^ (now >>> 0)) >>> 0) || 1);

      const engineSeats = compactedSeats
        .slice(0, occupied.length)
        .map((s) => ({
          seat: s.seat,
          name: s.name,
          type: s.type,
          aiLevel: s.type === 'ai' ? s.aiLevel : 0
        }));

      room.match = engine.createMatchState({
        seed: resolvedSeed,
        mode: 'room',
        playerCount: occupied.length,
        presetKey: room.presetKey,
        roomMode: room.roomMode === 'couple' ? 'couple' : 'versus',
        seats: engineSeats
      });
      room.status = 'playing';
      room.standings = null;
      room.winsAwarded = false;
      room.lastEvents = stepAiTurns(engine, room);
      finalizeRoomMatchIfEnded(engine, room, now);
      room.updatedAt = now;
      room.expiresAt = now + PLAYING_ROOM_TTL_MS;
      return { ok: true };
    });

    if (!res.ok) return res;
    const mySeatObj = res.doc.seats.find((s) => s.type === 'human' && s.openid === openid);
    return {
      ok: true,
      openid,
      roomId,
      mySeat: mySeatObj ? mySeatObj.seat : null,
      version: Number(res.doc && res.doc.version) || 1,
      room: formatRoomForClient(res.doc, openid)
    };
  }

  async function handleMatchAction(db, openid, event, actionKind, now) {
    const roomId = await findActiveRoomId(db, event, now);
    if (!roomId) return { ok: false, error: 'room_not_found' };

    const res = await mutateRoomAtomic(db, roomId, event.expectedVersion, (room) => {
      if (room.status !== 'playing' || !room.match || room.match.phase === 'ended') {
        return { ok: false, error: 'match_not_playing' };
      }

      const seatObj = room.seats.find((s) => s.type === 'human' && s.openid === openid);
      if (!seatObj) {
        return { ok: false, error: 'not_in_room' };
      }
      if (seatObj.seat !== room.match.turn) {
        return { ok: false, error: 'not_your_turn' };
      }

      let engineAction = null;
      if (actionKind === 'roll') {
        engineAction = { type: 'roll', seat: seatObj.seat };
      } else if (actionKind === 'move') {
        const a = event.a !== undefined ? Number(event.a) : (event.move && Number(event.move.a));
        const b = event.b !== undefined ? Number(event.b) : (event.move && Number(event.move.b));
        if (!Number.isInteger(a) || !Number.isInteger(b)) {
          return { ok: false, error: 'invalid_move' };
        }
        engineAction = { type: 'edge', a, b, seat: seatObj.seat };
      } else {
        const rawAct = event.matchAction || event.payload || {};
        if (!rawAct || typeof rawAct.type !== 'string') {
          return { ok: false, error: 'invalid_action' };
        }
        engineAction = Object.assign({}, rawAct, { seat: seatObj.seat });
      }

      const applied = engine.applyAction(room.match, engineAction);
      if (!applied || !applied.ok) {
        return { ok: false, error: (applied && applied.error) || 'action_rejected' };
      }

      const allEvents = Array.isArray(applied.events) ? applied.events.slice() : [];
      if (room.match.phase !== 'ended') {
        const aiEvents = stepAiTurns(engine, room);
        if (aiEvents.length > 0) allEvents.push(...aiEvents);
      }

      const justEnded = finalizeRoomMatchIfEnded(engine, room, now);
      room.lastEvents = allEvents;
      room.updatedAt = now;
      room.expiresAt = now + PLAYING_ROOM_TTL_MS;
      return { ok: true, events: allEvents, justEnded };
    });

    if (!res.ok) {
      if (res.error === 'version_conflict' && res.doc) {
        return {
          ok: false,
          error: 'version_conflict',
          version: Number(res.doc.version) || 0,
          currentVersion: Number(res.doc.version) || 0,
          room: formatRoomForClient(res.doc, openid)
        };
      }
      return res;
    }
    if (res.justEnded && res.doc) {
      await recordRoomMatchStats(db, res.doc, now);
    }
    return {
      ok: true,
      openid,
      roomId,
      version: res.doc.version,
      events: res.events || [],
      room: formatRoomForClient(res.doc, openid)
    };
  }

  async function handleSubmitScore(db, openid, event, now) {
    const rawScore = Number(event.score);
    if (!Number.isFinite(rawScore) || rawScore < 0) {
      return { ok: false, error: 'invalid_score' };
    }
    const score = Math.min(MAX_SCORE_VALUE, Math.floor(rawScore));
    const type = event.type === 'weekly' ? 'weekly' : 'daily';
    const periodKey = getPeriodKey(type, now, event.periodKey);
    const stageNum = Math.max(1, Math.floor(Number(event.stageNum) || 1));
    const nickname = await getUserNickname(db, openid, event.nickname);

    const scoresCol = db.collection('scores');
    const scoreDocId = `${type}_${periodKey}_${openid}`;
    const existing = await safeGetDoc(scoresCol, scoreDocId);

    const bestScore = existing ? Math.max(Number(existing.score) || 0, score) : score;
    const scoreDoc = {
      openid,
      nickname,
      type,
      periodKey,
      score: bestScore,
      stageNum: existing && (Number(existing.score) || 0) > score ? (Number(existing.stageNum) || stageNum) : stageNum,
      createdAt: (existing && existing.createdAt) || now,
      updatedAt: now
    };
    await scoresCol.doc(scoreDocId).set({ data: scoreDoc });

    // Sync user's global bestScore
    const usersCol = db.collection('users');
    const userDoc = await safeGetDoc(usersCol, openid);
    if (userDoc) {
      const nextBest = Math.max(Number(userDoc.bestScore) || 0, bestScore);
      await usersCol.doc(openid).update({
        data: {
          bestScore: nextBest,
          nickname: isCustomNickname(nickname) ? nickname : (userDoc.nickname || nickname),
          updatedAt: now
        }
      });
    } else {
      await usersCol.doc(openid).set({
        data: {
          openid,
          nickname,
          wins: 0,
          totalGames: 1,
          bestScore,
          collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
          honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
          createdAt: now,
          updatedAt: now
        }
      });
    }

    const boardRes = await scoresCol.where({ type, periodKey }).orderBy('score', 'desc').limit(100).get();
    const list = (boardRes && Array.isArray(boardRes.data)) ? boardRes.data : [];
    const totalPlayers = Math.max(list.length, 1);
    const myIdx = list.findIndex((item) => item.openid === openid);
    const rank = myIdx >= 0 ? myIdx + 1 : totalPlayers;
    const beatPercent = totalPlayers <= 1
      ? 100
      : Math.round(((totalPlayers - rank) / (totalPlayers - 1)) * 1000) / 10;

    return {
      ok: true,
      openid,
      type,
      periodKey,
      score,
      bestScore,
      rank,
      totalPlayers,
      beatPercent
    };
  }

  async function handleGetLeaderboard(db, openid, event, now) {
    const type = event.type === 'weekly' ? 'weekly' : 'daily';
    const periodKey = getPeriodKey(type, now, event.periodKey);
    const limit = Math.max(1, Math.min(100, Math.floor(Number(event.limit) || 50)));

    const scoresCol = db.collection('scores');
    const res = await scoresCol
      .where({ type, periodKey })
      .orderBy('score', 'desc')
      .limit(limit)
      .get();
    const rows = (res && Array.isArray(res.data)) ? res.data : [];

    const usersCol = db.collection('users');
    const resolvedUserNickCache = new Map();
    const top = [];
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const rowOpenid = row.openid || `anon_${idx}`;
      const rawNick = String(row.nickname || '').trim();
      let displayNick = '';
      if (isCustomNickname(rawNick) && !LOCAL_BLOCKED_RE.test(rawNick)) {
        displayNick = sanitizeNickname(rawNick);
      } else {
        let userNick = resolvedUserNickCache.get(rowOpenid);
        if (userNick === undefined) {
          const uDoc = row.openid ? await safeGetDoc(usersCol, row.openid) : null;
          const candidate = uDoc && isCustomNickname(uDoc.nickname) && !LOCAL_BLOCKED_RE.test(String(uDoc.nickname))
            ? sanitizeNickname(uDoc.nickname)
            : '';
          userNick = candidate;
          resolvedUserNickCache.set(rowOpenid, userNick);
        }
        if (userNick) {
          displayNick = userNick;
          if (row._id && row.nickname !== userNick) {
            try {
              await scoresCol.doc(row._id).update({ data: { nickname: userNick, updatedAt: now } });
            } catch (_) {}
          }
        } else {
          displayNick = buildDistinctDefaultNickname(rowOpenid);
        }
      }
      top.push({
        rank: idx + 1,
        openid: row.openid,
        userId: row.openid,
        nickname: displayNick,
        score: Number(row.score) || 0,
        stageNum: Number(row.stageNum) || 1,
        isMe: row.openid === openid
      });
    }

    const myIdx = top.findIndex((item) => item.openid === openid);
    let me = {
      rank: myIdx >= 0 ? myIdx + 1 : -1,
      bestScore: myIdx >= 0 ? top[myIdx].score : 0,
      totalPlayers: top.length
    };

    if (myIdx < 0) {
      const myDoc = await safeGetDoc(scoresCol, `${type}_${periodKey}_${openid}`);
      if (myDoc) {
        me = {
          rank: top.length + 1,
          bestScore: Number(myDoc.score) || 0,
          totalPlayers: top.length + 1
        };
      }
    }

    const nextRival = myIdx > 0 ? top[myIdx - 1] : (myIdx < 0 && top.length > 0 ? top[top.length - 1] : null);

    return {
      ok: true,
      type,
      periodKey,
      top,
      me,
      nextRival
    };
  }

  async function handleGetDailyCosmos(db, event, now) {
    const dateKey = String((event && event.dateKey) || '').trim();
    try {
      const col = db.collection('daily_cosmos');
      if (dateKey) {
        const exact = await col.where({ dateKey }).limit(1).get();
        if (exact && Array.isArray(exact.data) && exact.data.length > 0) {
          return { ok: true, entry: Object.assign({}, exact.data[0], { fromCloud: true }) };
        }
      }
      const pinned = await col.where({ pinned: true }).orderBy('updatedAt', 'desc').limit(1).get();
      if (pinned && Array.isArray(pinned.data) && pinned.data.length > 0) {
        return { ok: true, entry: Object.assign({}, pinned.data[0], { fromCloud: true }) };
      }
      return { ok: true, entry: null };
    } catch (_) {
      return { ok: true, entry: null };
    }
  }

  return async function main(event = {}) {
    const action = typeof event.action === 'string' ? event.action.trim() : '';
    if (!action) {
      return { ok: false, error: 'missing_action' };
    }

    const wxContext = typeof cloud.getWXContext === 'function' ? cloud.getWXContext() : {};
    const openid = String((wxContext && (wxContext.OPENID || wxContext.openid)) || '').trim();
    if (!openid) {
      return { ok: false, error: 'missing_openid' };
    }

    const db = getDb();
    const now = nowFn();

    try {
      switch (action) {
        case 'loginOrUpdateProfile':
          return await handleLoginOrUpdateProfile(db, openid, event, now);
        case 'createRoom':
          return await handleCreateRoom(db, openid, event, now);
        case 'joinRoom':
          return await handleJoinRoom(db, openid, event, now);
        case 'leaveRoom':
          return await handleLeaveRoom(db, openid, event, now);
        case 'updateRoomName':
        case 'updateName':
          return await handleUpdateRoomName(db, openid, event, now);
        case 'updateRoomConfig':
          return await handleUpdateRoomConfig(db, openid, event, now);
        case 'setSeatAI':
          return await handleSetSeatAI(db, openid, event, now);
        case 'startRandomMatch':
          return await handleStartRandomMatch(db, openid, event, now);
        case 'pollRandomMatch':
          return await handlePollRandomMatch(db, openid, event, now);
        case 'cancelRandomMatch':
          return await handleCancelRandomMatch(db, openid, event, now);
        case 'startMatch':
          return await handleStartMatch(db, openid, event, now);
        case 'roll':
          return await handleMatchAction(db, openid, event, 'roll', now);
        case 'move':
          return await handleMatchAction(db, openid, event, 'move', now);
        case 'matchAction':
          return await handleMatchAction(db, openid, event, 'matchAction', now);
        case 'submitScore':
          return await handleSubmitScore(db, openid, event, now);
        case 'getLeaderboard':
          return await handleGetLeaderboard(db, openid, event, now);
        case 'getDailyCosmos':
          return await handleGetDailyCosmos(db, event, now);
        default:
          return { ok: false, error: 'unknown_action' };
      }
    } catch (err) {
      console.error(`[starGame] action=${action} error:`, err);
      return { ok: false, error: (err && err.message) || 'internal_error' };
    }
  };
}

let defaultMain = null;
exports.main = async (event, context) => {
  if (!defaultMain) {
    const cloud = require('wx-server-sdk');
    cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
    defaultMain = createStarGameHandler({ cloud, engine: DefaultEngine });
  }
  return defaultMain(event, context);
};

exports.createStarGameHandler = createStarGameHandler;
exports.WAITING_ROOM_TTL_MS = WAITING_ROOM_TTL_MS;
exports.PLAYING_ROOM_TTL_MS = PLAYING_ROOM_TTL_MS;
exports.MATCH_TICKET_TTL_MS = MATCH_TICKET_TTL_MS;
exports.MATCH_AI_FALLBACK_MS = MATCH_AI_FALLBACK_MS;
exports.STAR_LEVEL_TIERS = STAR_LEVEL_TIERS;
exports.getLevelInfoFromRating = getLevelInfoFromRating;
exports.getMatchTolerance = getMatchTolerance;
