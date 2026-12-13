'use strict';

const DefaultEngine = require('./shared/engine.js');

const WAITING_ROOM_TTL_MS = 15 * 60 * 1000;
const PLAYING_ROOM_TTL_MS = 30 * 60 * 1000;
const MAX_SCORE_VALUE = 999999;

function sanitizeNickname(raw, fallback = '星旅人') {
  const clean = typeof raw === 'string' ? raw.trim().slice(0, 12) : '';
  if (!clean) return fallback;
  return clean;
}

function isCustomNickname(raw) {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  return Boolean(clean && clean !== '微信用户' && clean !== '星旅人');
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
    aiLevel: 0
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
    ? doc.seats.map((s) => ({
        seat: s.seat,
        type: s.type,
        openid: s.openid || null,
        name: s.name || '',
        customName: Boolean(s.customName),
        offline: Boolean(s.offline),
        wins: Number(s.wins) || 0,
        aiLevel: Number(s.aiLevel) || 0,
        isMe: Boolean(openid && s.type === 'human' && s.openid === openid)
      }))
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
    hostSeat: doc.hostSeat,
    seats,
    match: doc.match ? clonePlain(doc.match) : null,
    standings: doc.standings ? clonePlain(doc.standings) : null,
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
    const userDoc = await safeGetDoc(db.collection('users'), openid);
    const storedNick = userDoc && isCustomNickname(userDoc.nickname) ? sanitizeNickname(userDoc.nickname) : '';
    if (isCustomNickname(preferred)) {
      const cleanPref = sanitizeNickname(preferred);
      if (cleanPref === storedNick) return cleanPref;
      const sec = await verifyTextSecurity(openid, cleanPref, 1);
      if (sec.ok) return cleanPref;
      return storedNick || '星旅人';
    }
    if (storedNick) {
      return storedNick;
    }
    return sanitizeNickname(preferred, '星旅人');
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
    if (!room || !room.match || !Array.isArray(room.standings)) return;
    const usersCol = db.collection('users');
    for (const seatObj of room.seats) {
      if (!seatObj || seatObj.type !== 'human' || !seatObj.openid) continue;
      const standing = room.standings.find((st) => st.seat === seatObj.seat);
      const won = Boolean(standing && standing.rank === 1);
      const score = Number((room.match.scores && room.match.scores[seatObj.seat]) || 0);
      try {
        const existing = await safeGetDoc(usersCol, seatObj.openid);
        if (existing) {
          await usersCol.doc(seatObj.openid).update({
            data: {
              wins: (Number(existing.wins) || 0) + (won ? 1 : 0),
              totalGames: (Number(existing.totalGames) || 0) + 1,
              bestScore: Math.max(Number(existing.bestScore) || 0, score),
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

  async function handleLoginOrUpdateProfile(db, openid, event, now) {
    const usersCol = db.collection('users');
    const existing = await safeGetDoc(usersCol, openid);
    const incomingNick = typeof event.nickname === 'string' ? event.nickname.trim().slice(0, 12) : '';
    if (incomingNick && isCustomNickname(incomingNick)) {
      const sec = await verifyTextSecurity(openid, incomingNick, 1);
      if (!sec.ok) return sec;
    }

    if (!existing) {
      const nickname = isCustomNickname(incomingNick) ? incomingNick : '星旅人';
      const userDoc = {
        openid,
        nickname,
        wins: 0,
        totalGames: 0,
        bestScore: 0,
        collection: { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
        honors: { dailyBadge: null, weeklyTitle: null, weeklyFrame: null },
        createdAt: now,
        updatedAt: now
      };
      await usersCol.doc(openid).set({ data: userDoc });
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
          bestScore: 0
        },
        collection: userDoc.collection,
        honors: userDoc.honors
      };
    }

    const patch = { updatedAt: now };
    let nextNickname = existing.nickname || '星旅人';
    if (isCustomNickname(incomingNick) && incomingNick !== existing.nickname) {
      nextNickname = incomingNick;
      patch.nickname = nextNickname;
    }
    if (event.collection && typeof event.collection === 'object') {
      patch.collection = Object.assign(
        { stardust: 0, litByTheme: {}, selectedTheme: 'default', skinTrials: {} },
        existing.collection || {},
        event.collection
      );
    }
    await usersCol.doc(openid).update({ data: patch });
    if (patch.nickname) {
      try {
        const scoresCol = db.collection('scores');
        for (const t of ['daily', 'weekly']) {
          const pKey = getPeriodKey(t, now, '');
          const sId = `${t}_${pKey}_${openid}`;
          const sDoc = await safeGetDoc(scoresCol, sId);
          if (sDoc) {
            await scoresCol.doc(sId).update({ data: { nickname: patch.nickname, updatedAt: now } });
          }
        }
      } catch (_) {}
    }

    const finalCollection = patch.collection || existing.collection || {
      stardust: 0,
      litByTheme: {},
      selectedTheme: 'default',
      skinTrials: {}
    };
    const finalHonors = existing.honors || { dailyBadge: null, weeklyTitle: null, weeklyFrame: null };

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
        bestScore: Number(existing.bestScore) || 0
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
          aiLevel: 0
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
          aiLevel: item.type === 'ai' ? (item.aiLevel || 0.8) : 0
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

    const top = rows.map((row, idx) => ({
      rank: idx + 1,
      openid: row.openid,
      userId: row.openid,
      nickname: LOCAL_BLOCKED_RE.test(String(row.nickname || '')) ? '星旅人' : sanitizeNickname(row.nickname, '星旅人'),
      score: Number(row.score) || 0,
      stageNum: Number(row.stageNum) || 1,
      isMe: row.openid === openid
    }));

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
