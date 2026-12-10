/**
 * 第三颗星 · The Third Star — Authoritative Room State Machine, Turn Timers & Daily Leaderboard
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarRoomCore` in browsers.
 */
(function (root, factory) {
  const engineDep =
    (typeof module === 'object' && module.exports && typeof require === 'function'
      ? require('./engine.js')
      : null) ||
    (root && root.ThirdStarEngine) ||
    (typeof globalThis !== 'undefined' ? globalThis.ThirdStarEngine : null);

  const api = factory(engineDep);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarRoomCore = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarRoomCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (defaultEngine) {
  'use strict';

  const TURN_LIMIT_MS = 25000;
  const STEP_FLOOR_MS = 10000;
  const OFFLINE_AUTO_MS = 3000;
  const AI_STEP_MS = 480;

  function clonePlain(val) {
    if (val === null || typeof val !== 'object') return val;
    if (typeof structuredClone === 'function') {
      return structuredClone(val);
    }
    return JSON.parse(JSON.stringify(val));
  }

  function sanitizeName(raw, fallback) {
    const trimmed = typeof raw === 'string' ? raw.trim().slice(0, 200) : '';
    return trimmed.length > 0 ? trimmed : fallback;
  }

  function createEmptySeat(seat) {
    return {
      seat,
      type: 'empty',
      clientId: null,
      name: '',
      customName: false,
      offline: false,
      wins: 0,
      aiLevel: 0
    };
  }

  function defaultAiName(engine, seat) {
    const pal = engine && engine.PLAYER_PALETTE ? engine.PLAYER_PALETTE[seat] : null;
    return pal ? `AI · ${pal.name}` : `AI P${seat}`;
  }

  function defaultHumanName(engine, seat) {
    const pal = engine && engine.PLAYER_PALETTE ? engine.PLAYER_PALETTE[seat] : null;
    return pal ? pal.fullLabel : `P${seat}`;
  }

  class RoomManager {
    constructor(opts = {}) {
      this.engine = opts.engine || defaultEngine;
      if (!this.engine) {
        throw new Error('RoomManager requires ThirdStarEngine');
      }
      this.onRoomChanged = typeof opts.onRoomChanged === 'function' ? opts.onRoomChanged : null;
      this.nowFn = typeof opts.nowFn === 'function' ? opts.nowFn : () => Date.now();
      this.maxRooms = Number.isInteger(opts.maxRooms) && opts.maxRooms > 0
        ? Math.min(opts.maxRooms, 9000)
        : 9000;
      this.roomIdleTtlMs = Number.isFinite(opts.roomIdleTtlMs) && opts.roomIdleTtlMs > 0
        ? opts.roomIdleTtlMs
        : 30 * 60 * 1000;
      this.waitingRoomTtlMs = Number.isFinite(opts.waitingRoomTtlMs) && opts.waitingRoomTtlMs > 0
        ? opts.waitingRoomTtlMs
        : 15 * 60 * 1000;
      this.rooms = new Map();
      this._codeSeq = 0;
    }

    _now(now) {
      return typeof now === 'number' && Number.isFinite(now) ? now : this.nowFn();
    }

    _notify(code, meta) {
      if (this.onRoomChanged) {
        this.onRoomChanged(code, meta || {});
      }
    }

    pruneIdleRooms(now) {
      const ts = this._now(now);
      const removed = [];
      for (const [code, room] of this.rooms.entries()) {
        const lastActive = Number(room.updatedAt || room.createdAt || 0);
        const ttl = room.status === 'waiting' ? this.waitingRoomTtlMs : this.roomIdleTtlMs;
        if (ts - lastActive >= ttl) {
          this.rooms.delete(code);
          removed.push(code);
        }
      }
      return removed;
    }

    _generateCode(ts) {
      if (this.rooms.size >= this.maxRooms) {
        this.pruneIdleRooms(ts);
      }
      if (this.rooms.size >= this.maxRooms) return null;
      this._codeSeq = (this._codeSeq + 1) >>> 0;
      const base = ((Math.floor(Math.random() * 9000) + (ts >>> 0) + this._codeSeq) % 9000 + 9000) % 9000;
      for (let offset = 0; offset < 9000; offset++) {
        const code = String(1000 + ((base + offset) % 9000));
        if (!this.rooms.has(code)) return code;
      }
      return null;
    }

    _scheduleTurnTimer(room, ts) {
      if (!room || room.status !== 'playing' || !room.match || room.match.phase === 'ended') {
        room.turnDeadline = null;
        room.turnFullDeadline = null;
        room.nextAiStepAt = null;
        return;
      }

      const turnSeat = room.seats[room.match.turn - 1];
      if (!turnSeat || turnSeat.type === 'ai') {
        room.turnDeadline = null;
        room.turnFullDeadline = null;
        room.nextAiStepAt = ts + AI_STEP_MS;
        return;
      }

      room.nextAiStepAt = null;
      room.turnFullDeadline = ts + TURN_LIMIT_MS;
      room.turnDeadline = turnSeat.offline
        ? ts + OFFLINE_AUTO_MS
        : room.turnFullDeadline;
    }

    _handleMatchEnded(room, ts) {
      if (!room || !room.match) return;
      this.engine.finalizeMatch(room.match);
      room.status = 'ended';
      room.standings = this.engine.computeStandings(room.match);
      room.turnDeadline = null;
      room.turnFullDeadline = null;
      room.nextAiStepAt = null;
      room.updatedAt = ts;

      if (!room.winsAwarded) {
        room.winsAwarded = true;
        for (const item of room.standings) {
          if (item.rank === 1) {
            const seatObj = room.seats.find(s => s.seat === item.seat);
            if (seatObj && seatObj.type !== 'empty') {
              seatObj.wins = (seatObj.wins || 0) + 1;
            }
          }
        }
      }
    }

    createRoom(opts = {}) {
      const { clientId, name, maxPlayers = 3, presetKey = 'pulsar', now } = opts;
      if (typeof clientId !== 'string' || !clientId.trim()) {
        return { ok: false, error: 'invalid_client' };
      }
      if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 4) {
        return { ok: false, error: 'invalid_max_players' };
      }
      const resolvedPreset = presetKey == null ? 'pulsar' : String(presetKey);
      if (!this.engine.MULTI_PRESETS || !this.engine.MULTI_PRESETS[resolvedPreset]) {
        return { ok: false, error: 'invalid_preset' };
      }

      const ts = this._now(now);
      const code = this._generateCode(ts);
      if (!code) {
        return { ok: false, error: 'rooms_full' };
      }

      const cid = clientId.trim();
      const hasCustomName = typeof name === 'string' && name.trim().length > 0;
      const seats = [];
      for (let s = 1; s <= maxPlayers; s++) {
        if (s === 1) {
          seats.push({
            seat: 1,
            type: 'human',
            clientId: cid,
            name: sanitizeName(name, defaultHumanName(this.engine, 1)),
            customName: hasCustomName,
            offline: false,
            wins: 0,
            aiLevel: 0
          });
        } else {
          seats.push(createEmptySeat(s));
        }
      }

      const room = {
        code,
        status: 'waiting',
        maxPlayers,
        presetKey: resolvedPreset,
        hostSeat: 1,
        seats,
        match: null,
        standings: null,
        turnDeadline: null,
        turnFullDeadline: null,
        nextAiStepAt: null,
        winsAwarded: false,
        createdAt: ts,
        updatedAt: ts
      };

      this.rooms.set(code, room);
      this._notify(code, { reason: 'room_created', clientId: cid });
      return {
        ok: true,
        room: this.getPublicRoom(code, cid),
        mySeat: 1
      };
    }

    joinRoom(opts = {}) {
      const { code, clientId, name, now } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false, error: 'room_not_found' };
      }
      if (typeof clientId !== 'string' || !clientId.trim()) {
        return { ok: false, error: 'invalid_client' };
      }

      const cid = clientId.trim();
      const ts = this._now(now);

      const existing = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (existing) {
        const wasOffline = existing.offline;
        existing.offline = false;
        if (typeof name === 'string' && name.trim().length > 0) {
          existing.name = sanitizeName(name, existing.name);
          existing.customName = true;
          if (room.match && Array.isArray(room.match.seats)) {
            const ms = room.match.seats.find(x => x && x.seat === existing.seat);
            if (ms) ms.name = existing.name;
          }
        }
        if (
          wasOffline &&
          room.status === 'playing' &&
          room.match &&
          room.match.turn === existing.seat &&
          room.turnFullDeadline != null
        ) {
          room.turnDeadline = Math.max(room.turnDeadline || 0, room.turnFullDeadline);
        }
        room.updatedAt = ts;
        this._notify(cleanCode, { reason: 'reconnected', clientId: cid, seat: existing.seat });
        return {
          ok: true,
          room: this.getPublicRoom(cleanCode, cid),
          mySeat: existing.seat,
          reconnected: true
        };
      }

      if (room.status === 'playing') {
        return { ok: false, error: 'match_in_progress' };
      }

      const emptySeat = room.seats.find(s => s.type === 'empty');
      if (!emptySeat) {
        return { ok: false, error: 'room_full' };
      }

      const hasCustomName = typeof name === 'string' && name.trim().length > 0;
      emptySeat.type = 'human';
      emptySeat.clientId = cid;
      emptySeat.name = sanitizeName(name, defaultHumanName(this.engine, emptySeat.seat));
      emptySeat.customName = hasCustomName;
      emptySeat.offline = false;
      emptySeat.wins = 0;
      emptySeat.aiLevel = 0;

      const hostObj = room.seats.find(s => s.seat === room.hostSeat);
      if (!hostObj || hostObj.type !== 'human') {
        room.hostSeat = emptySeat.seat;
      }

      room.updatedAt = ts;
      this._notify(cleanCode, { reason: 'joined', clientId: cid, seat: emptySeat.seat });
      return {
        ok: true,
        room: this.getPublicRoom(cleanCode, cid),
        mySeat: emptySeat.seat,
        reconnected: false
      };
    }

    configureRoom(opts = {}) {
      const { code, clientId, maxPlayers, presetKey } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false, error: 'room_not_found' };
      }
      if (room.status !== 'waiting') {
        return { ok: false, error: 'room_not_waiting' };
      }

      const cid = typeof clientId === 'string' ? clientId.trim() : '';
      const caller = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (!caller || caller.seat !== room.hostSeat) {
        return { ok: false, error: 'not_host' };
      }

      let nextMax = room.maxPlayers;
      if (maxPlayers !== undefined) {
        if (!Number.isInteger(maxPlayers) || maxPlayers < 2 || maxPlayers > 4) {
          return { ok: false, error: 'invalid_max_players' };
        }
        if (maxPlayers < room.maxPlayers) {
          for (let s = maxPlayers + 1; s <= room.maxPlayers; s++) {
            const tailSeat = room.seats[s - 1];
            if (tailSeat && tailSeat.type === 'human') {
              return { ok: false, error: 'cannot_evict_human' };
            }
          }
        }
        nextMax = maxPlayers;
      }

      let nextPreset = room.presetKey;
      if (presetKey !== undefined) {
        const pk = String(presetKey);
        if (!this.engine.MULTI_PRESETS || !this.engine.MULTI_PRESETS[pk]) {
          return { ok: false, error: 'invalid_preset' };
        }
        nextPreset = pk;
      }

      if (nextMax < room.maxPlayers) {
        room.seats = room.seats.slice(0, nextMax);
      } else if (nextMax > room.maxPlayers) {
        for (let s = room.maxPlayers + 1; s <= nextMax; s++) {
          room.seats.push(createEmptySeat(s));
        }
      }

      room.maxPlayers = nextMax;
      room.presetKey = nextPreset;
      room.updatedAt = this._now();
      this._notify(cleanCode, { reason: 'configured', clientId: cid });
      return {
        ok: true,
        room: this.getPublicRoom(cleanCode, cid)
      };
    }

    setSeatAI(opts = {}) {
      const { code, clientId, seat, enabled } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false, error: 'room_not_found' };
      }
      if (room.status === 'playing') {
        return { ok: false, error: 'match_in_progress' };
      }

      const cid = typeof clientId === 'string' ? clientId.trim() : '';
      const caller = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (!caller || caller.seat !== room.hostSeat) {
        return { ok: false, error: 'not_host' };
      }

      if (!Number.isInteger(seat) || seat < 1 || seat > room.maxPlayers) {
        return { ok: false, error: 'invalid_seat' };
      }

      const target = room.seats[seat - 1];
      if (target.type === 'human') {
        return { ok: false, error: 'seat_occupied_by_human' };
      }

      if (enabled) {
        target.type = 'ai';
        target.clientId = null;
        target.name = defaultAiName(this.engine, seat);
        target.customName = false;
        target.offline = false;
        target.aiLevel = 0.8;
      } else {
        Object.assign(target, createEmptySeat(seat));
      }

      room.updatedAt = this._now();
      this._notify(cleanCode, { reason: 'seat_ai_updated', clientId: cid, seat, enabled: Boolean(enabled) });
      return {
        ok: true,
        room: this.getPublicRoom(cleanCode, cid)
      };
    }

    updatePlayerName(opts = {}) {
      const { code, clientId, name } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false, error: 'room_not_found' };
      }
      const cid = typeof clientId === 'string' ? clientId.trim() : '';
      const seatObj = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (!seatObj) {
        return { ok: false, error: 'seat_not_found' };
      }
      const cleanName = sanitizeName(name, seatObj.name);
      seatObj.name = cleanName;
      seatObj.customName = true;
      if (room.match && Array.isArray(room.match.seats)) {
        const ms = room.match.seats.find(s => s && s.seat === seatObj.seat);
        if (ms) ms.name = cleanName;
      }
      room.updatedAt = this._now();
      this._notify(cleanCode, { reason: 'player_renamed', clientId: cid, seat: seatObj.seat, name: cleanName });
      return {
        ok: true,
        room: this.getPublicRoom(cleanCode, cid)
      };
    }

    leaveRoom(opts = {}) {
      const { code, clientId, now } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false };
      }

      const cid = typeof clientId === 'string' ? clientId.trim() : '';
      const seatObj = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (!seatObj) {
        return { ok: false };
      }

      const ts = this._now(now);
      const leavingSeatNum = seatObj.seat;

      if (room.status === 'playing' && room.match) {
        seatObj.type = 'ai';
        seatObj.clientId = null;
        seatObj.name = defaultAiName(this.engine, leavingSeatNum);
        seatObj.customName = false;
        seatObj.offline = false;
        seatObj.aiLevel = 0.8;
        if (Array.isArray(room.match.seats)) {
          const ms = room.match.seats.find(x => x && x.seat === leavingSeatNum);
          if (ms) {
            ms.type = 'ai';
            ms.name = seatObj.name;
            ms.aiLevel = 0.8;
          }
        }
        const nextHuman = room.seats.find(s => s.type === 'human');
        if (!nextHuman) {
          this.rooms.delete(cleanCode);
          this._notify(cleanCode, { reason: 'room_closed', clientId: cid });
          return { ok: true };
        }
        if (room.hostSeat === leavingSeatNum) {
          room.hostSeat = nextHuman.seat;
        }
        if (room.match.turn === leavingSeatNum) {
          this._scheduleTurnTimer(room, ts);
        }
      } else {
        Object.assign(seatObj, createEmptySeat(leavingSeatNum));
        const nextHuman = room.seats.find(s => s.type === 'human');
        if (!nextHuman) {
          this.rooms.delete(cleanCode);
          this._notify(cleanCode, { reason: 'room_closed', clientId: cid });
          return { ok: true };
        }
        if (room.hostSeat === leavingSeatNum) {
          room.hostSeat = nextHuman.seat;
        }
      }

      room.updatedAt = ts;
      this._notify(cleanCode, { reason: 'left', clientId: cid, seat: leavingSeatNum });
      return { ok: true };
    }

    markDisconnected(opts = {}) {
      const { clientId, now } = opts;
      if (typeof clientId !== 'string' || !clientId.trim()) {
        return [];
      }
      const cid = clientId.trim();
      const ts = this._now(now);
      const affected = [];

      for (const [code, room] of this.rooms.entries()) {
        const seatObj = room.seats.find(s => s.type === 'human' && s.clientId === cid);
        if (!seatObj) continue;

        seatObj.offline = true;
        if (room.status === 'playing' && room.match && room.match.turn === seatObj.seat) {
          const offlineDeadline = ts + OFFLINE_AUTO_MS;
          room.turnDeadline = room.turnDeadline != null
            ? Math.min(room.turnDeadline, offlineDeadline)
            : offlineDeadline;
        }
        room.updatedAt = ts;
        affected.push(code);
        this._notify(code, { reason: 'disconnected', clientId: cid, seat: seatObj.seat });
      }

      return affected;
    }

    startMatch(opts = {}) {
      const { code, clientId, seed, now } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false, error: 'room_not_found' };
      }
      if (room.status === 'playing') {
        return { ok: false, error: 'match_in_progress' };
      }

      const cid = typeof clientId === 'string' ? clientId.trim() : '';
      const caller = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (!caller || caller.seat !== room.hostSeat) {
        return { ok: false, error: 'not_host' };
      }

      const occupied = room.seats.filter(s => s.type === 'human' || s.type === 'ai');
      if (occupied.length < 2) {
        return { ok: false, error: 'not_enough_players' };
      }

      const ts = this._now(now);
      const compactedSeats = [];
      let newHostSeat = 1;

      for (let i = 0; i < occupied.length; i++) {
        const item = occupied[i];
        const nextSeatNum = i + 1;
        if (item.seat === room.hostSeat) {
          newHostSeat = nextSeatNum;
        }
        let nextName = item.name;
        if (!item.customName) {
          nextName = item.type === 'ai'
            ? defaultAiName(this.engine, nextSeatNum)
            : defaultHumanName(this.engine, nextSeatNum);
        }
        compactedSeats.push({
          seat: nextSeatNum,
          type: item.type,
          clientId: item.clientId,
          name: nextName,
          customName: item.customName,
          offline: Boolean(item.offline),
          wins: item.wins || 0,
          aiLevel: item.type === 'ai' ? (item.aiLevel || 0.8) : 0
        });
      }

      for (let s = occupied.length + 1; s <= room.maxPlayers; s++) {
        compactedSeats.push(createEmptySeat(s));
      }

      room.seats = compactedSeats;
      room.hostSeat = newHostSeat;

      const resolvedSeed = seed !== undefined && seed !== null
        ? (Number(seed) >>> 0)
        : (((Math.floor(Math.random() * 0xffffffff) ^ (ts >>> 0)) >>> 0) || 1);

      const engineSeats = compactedSeats
        .slice(0, occupied.length)
        .map(s => ({
          seat: s.seat,
          name: s.name,
          type: s.type,
          aiLevel: s.type === 'ai' ? s.aiLevel : 0
        }));

      room.match = this.engine.createMatchState({
        seed: resolvedSeed,
        mode: 'room',
        playerCount: occupied.length,
        presetKey: room.presetKey,
        seats: engineSeats
      });
      room.status = 'playing';
      room.standings = null;
      room.winsAwarded = false;
      room.updatedAt = ts;
      this._scheduleTurnTimer(room, ts);

      this._notify(cleanCode, { reason: 'match_started', clientId: cid, seed: resolvedSeed });
      return {
        ok: true,
        room: this.getPublicRoom(cleanCode, cid)
      };
    }

    submitAction(opts = {}) {
      const { code, clientId, action, now } = opts;
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) {
        return { ok: false, error: 'room_not_found' };
      }
      if (room.status !== 'playing' || !room.match || room.match.phase === 'ended') {
        return { ok: false, error: 'match_not_playing' };
      }
      if (!action || typeof action !== 'object' || typeof action.type !== 'string') {
        return { ok: false, error: 'invalid_action' };
      }

      const cid = typeof clientId === 'string' ? clientId.trim() : '';
      const seatObj = room.seats.find(s => s.type === 'human' && s.clientId === cid);
      if (!seatObj) {
        return { ok: false, error: 'unauthorized_client' };
      }
      if (action.seat !== undefined && action.seat !== null && action.seat !== seatObj.seat) {
        return { ok: false, error: 'seat_mismatch' };
      }
      if (seatObj.seat !== room.match.turn) {
        return { ok: false, error: 'not_your_turn' };
      }

      const ts = this._now(now);
      const prevTurn = room.match.turn;
      const engineAction = { ...action, seat: seatObj.seat };
      const res = this.engine.applyAction(room.match, engineAction);
      if (!res.ok) {
        return { ok: false, error: res.error || 'action_rejected' };
      }

      const wasOffline = seatObj.offline;
      seatObj.offline = false;
      room.updatedAt = ts;

      if (room.match.phase === 'ended') {
        this._handleMatchEnded(room, ts);
      } else if (room.match.turn !== prevTurn) {
        this._scheduleTurnTimer(room, ts);
      } else {
        if (wasOffline && room.turnFullDeadline != null) {
          room.turnDeadline = Math.max(room.turnDeadline || 0, room.turnFullDeadline);
        }
        if (
          engineAction.type === 'edge' &&
          room.match.turn === seatObj.seat &&
          room.match.stepsLeft > 0
        ) {
          const floorDeadline = ts + STEP_FLOOR_MS;
          room.turnDeadline = Math.max(room.turnDeadline || 0, floorDeadline);
          room.turnFullDeadline = Math.max(room.turnFullDeadline || 0, room.turnDeadline);
        }
      }

      this._notify(cleanCode, {
        reason: 'action',
        clientId: cid,
        seat: seatObj.seat,
        events: res.events
      });

      return {
        ok: true,
        events: res.events,
        room: this.getPublicRoom(cleanCode, cid)
      };
    }

    _executeSingleAiStep(room) {
      const seat = room.match.turn;
      const seatObj = room.seats[seat - 1];
      const skill = seatObj && typeof seatObj.aiLevel === 'number' ? seatObj.aiLevel : 0.8;

      if (room.match.phase === 'roll') {
        const r = this.engine.applyAction(room.match, { seat, type: 'roll' });
        return r.ok ? r.events : [];
      }

      if (room.match.phase === 'draw') {
        const move = this.engine.chooseBestMove(room.match, skill);
        if (!move) {
          this.engine.finalizeMatch(room.match);
          return [{
            type: 'ended',
            nebulaWinner: room.match.nebulaWinner,
            scores: { ...room.match.scores }
          }];
        }
        let r = this.engine.applyAction(room.match, { ...move, seat });
        if (!r.ok) {
          const valid = this.engine.getAllValidMoves(room.match);
          if (valid.length === 0) {
            this.engine.finalizeMatch(room.match);
            return [{
              type: 'ended',
              nebulaWinner: room.match.nebulaWinner,
              scores: { ...room.match.scores }
            }];
          }
          const [a, b] = valid[0];
          r = this.engine.applyAction(room.match, { seat, type: 'edge', a, b });
        }
        return r.ok ? r.events : [];
      }

      return [];
    }

    _autoCompleteHumanTurn(room, seat, kind) {
      const events = [];
      let safety = 0;

      while (
        room.match.phase !== 'ended' &&
        room.match.turn === seat &&
        safety++ < 64
      ) {
        if (room.match.phase === 'roll') {
          const r = this.engine.applyAction(room.match, { seat, type: 'roll' });
          if (!r.ok) break;
          events.push(...r.events);
        } else if (room.match.phase === 'draw') {
          const move = this.engine.chooseBestMove(room.match, 0.75);
          if (!move) {
            this.engine.finalizeMatch(room.match);
            events.push({
              type: 'ended',
              nebulaWinner: room.match.nebulaWinner,
              scores: { ...room.match.scores }
            });
            break;
          }
          let r = this.engine.applyAction(room.match, { ...move, seat });
          if (!r.ok) {
            const valid = this.engine.getAllValidMoves(room.match);
            if (valid.length === 0) {
              this.engine.finalizeMatch(room.match);
              events.push({
                type: 'ended',
                nebulaWinner: room.match.nebulaWinner,
                scores: { ...room.match.scores }
              });
              break;
            }
            const [a, b] = valid[0];
            r = this.engine.applyAction(room.match, { seat, type: 'edge', a, b });
            if (!r.ok) break;
          }
          events.push(...r.events);
        } else {
          break;
        }
      }

      events.push({ type: 'auto_played', kind, seat });
      return events;
    }

    tick(now) {
      const ts = this._now(now);
      const outputs = [];

      for (const [code, room] of this.rooms.entries()) {
        if (room.status !== 'playing' || !room.match || room.match.phase === 'ended') {
          continue;
        }

        const turnSeatNum = room.match.turn;
        const seatObj = room.seats[turnSeatNum - 1];
        if (!seatObj) continue;

        if (seatObj.type === 'ai') {
          if (room.nextAiStepAt == null) {
            room.nextAiStepAt = ts + AI_STEP_MS;
            continue;
          }
          if (ts < room.nextAiStepAt) {
            continue;
          }

          const prevTurn = room.match.turn;
          const events = this._executeSingleAiStep(room);
          room.updatedAt = ts;

          if (room.match.phase === 'ended') {
            this._handleMatchEnded(room, ts);
          } else if (room.match.turn !== prevTurn) {
            this._scheduleTurnTimer(room, ts);
          } else {
            room.nextAiStepAt = ts + AI_STEP_MS;
          }

          outputs.push({ code, kind: 'ai', seat: turnSeatNum, events });
          this._notify(code, { reason: 'tick_ai', kind: 'ai', seat: turnSeatNum, events });
          continue;
        }

        if (seatObj.type === 'human' && room.turnDeadline != null && ts >= room.turnDeadline) {
          const kind = seatObj.offline ? 'offline' : 'timeout';
          const events = this._autoCompleteHumanTurn(room, turnSeatNum, kind);
          room.updatedAt = ts;

          if (room.match.phase === 'ended') {
            this._handleMatchEnded(room, ts);
          } else {
            this._scheduleTurnTimer(room, ts);
          }

          outputs.push({ code, kind, seat: turnSeatNum, events });
          this._notify(code, { reason: `tick_${kind}`, kind, seat: turnSeatNum, events });
        }
      }

      return outputs;
    }

    getPublicRoom(code, forClientId) {
      const cleanCode = String(code || '').trim();
      const room = this.rooms.get(cleanCode);
      if (!room) return null;

      const cid = typeof forClientId === 'string' && forClientId.trim() ? forClientId.trim() : null;
      const mySeatObj = cid
        ? room.seats.find(s => s.type === 'human' && s.clientId === cid)
        : null;

      const seats = room.seats.map(s => {
        const pal = this.engine.PLAYER_PALETTE ? this.engine.PLAYER_PALETTE[s.seat] : null;
        return {
          seat: s.seat,
          type: s.type,
          name: s.name,
          offline: Boolean(s.offline),
          wins: s.wins || 0,
          isHost: s.seat === room.hostSeat,
          isMe: Boolean(cid && s.type === 'human' && s.clientId === cid),
          color: pal ? pal.dawnHex : null,
          nightColor: pal ? pal.nightHex : null,
          paletteName: pal ? pal.name : `P${s.seat}`
        };
      });

      const matchCopy = room.match ? clonePlain(room.match) : null;
      const standingsCopy = room.standings
        ? clonePlain(room.standings)
        : (room.match ? clonePlain(this.engine.computeStandings(room.match)) : null);

      return {
        code: room.code,
        status: room.status,
        maxPlayers: room.maxPlayers,
        presetKey: room.presetKey,
        hostSeat: room.hostSeat,
        mySeat: mySeatObj ? mySeatObj.seat : null,
        seats,
        match: matchCopy,
        standings: standingsCopy,
        turnDeadline: room.turnDeadline,
        nextAiStepAt: room.nextAiStepAt,
        serverNow: this._now(),
        createdAt: room.createdAt,
        updatedAt: room.updatedAt
      };
    }
  }

  class DailyLeaderboard {
    constructor(initialRecords = {}) {
      this._records = {};
      if (initialRecords && typeof initialRecords === 'object') {
        for (const [dateKey, list] of Object.entries(initialRecords)) {
          if (!Array.isArray(list)) continue;
          const normalized = list
            .filter(item => item && typeof item === 'object')
            .map(item => ({
              name: sanitizeName(item.name, '匿名星旅者').slice(0, 32),
              score: Math.max(0, Math.floor(Number(item.score) || 0)),
              seed: (Number(item.seed) || 0) >>> 0,
              createdAt: typeof item.createdAt === 'number' && Number.isFinite(item.createdAt)
                ? item.createdAt
                : 0
            }));
          normalized.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return a.createdAt - b.createdAt;
          });
          this._records[String(dateKey)] = normalized.slice(0, 10);
        }
      }
    }

    submit(opts = {}) {
      const { dateKey, name, score, seed, now } = opts;
      const ts = typeof now === 'number' && Number.isFinite(now) ? now : Date.now();
      const key = typeof dateKey === 'string' && dateKey.trim()
        ? dateKey.trim()
        : new Date(ts).toISOString().slice(0, 10);

      const entry = {
        name: sanitizeName(name, '匿名星旅者').slice(0, 32),
        score: Math.max(0, Math.floor(Number(score) || 0)),
        seed: (Number(seed) || 0) >>> 0,
        createdAt: ts
      };

      const list = Array.isArray(this._records[key]) ? [...this._records[key], entry] : [entry];
      list.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        return a.createdAt - b.createdAt;
      });

      const topList = list.slice(0, 10);
      const idx = topList.indexOf(entry);
      const rank = idx >= 0 ? idx + 1 : null;

      this._records[key] = topList.map(item => ({
        name: item.name,
        score: item.score,
        seed: item.seed,
        createdAt: item.createdAt
      }));

      return {
        top10: this.getTop(key),
        rank
      };
    }

    getTop(dateKey) {
      const key = String(dateKey || '').trim();
      const list = this._records[key];
      if (!Array.isArray(list)) return [];
      return list.map((item, idx) => ({
        rank: idx + 1,
        name: item.name,
        score: item.score,
        seed: item.seed,
        createdAt: item.createdAt
      }));
    }

    toJSON() {
      const out = {};
      for (const key of Object.keys(this._records)) {
        out[key] = this.getTop(key);
      }
      return out;
    }
  }

  return {
    TURN_LIMIT_MS,
    STEP_FLOOR_MS,
    OFFLINE_AUTO_MS,
    AI_STEP_MS,
    RoomManager,
    DailyLeaderboard
  };
});
