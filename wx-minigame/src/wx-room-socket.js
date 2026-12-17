'use strict';

function createWxRoomSocket({
  wxEnv,
  cloudFunctionName = 'starGame',
  getPlayerName,
  onRoomState,
  onError,
  onStatus
}) {
  let watcher = null;
  let watchedRoomId = null;
  let watcherOpen = false;
  let currentRoomId = null;
  let currentCode = null;
  let currentOpenid = null;
  let lastVersion = 0;
  let inRoom = false;
  let reconnectTimer = null;
  let reconnecting = false;
  let actionQueue = Promise.resolve();

  function resolvePlayerName(explicitName) {
    if (typeof explicitName === 'string' && explicitName.trim()) {
      return explicitName.trim();
    }
    const raw = typeof getPlayerName === 'function' ? getPlayerName() : '';
    return String(raw || '').trim() || '星旅人';
  }

  function emitStatus(status) {
    if (typeof onStatus === 'function') onStatus(status);
  }

  function emitError(errCode) {
    if (typeof onError === 'function' && errCode) onError(errCode);
  }

  function clearReconnectTimer() {
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
  }

  function closeWatcher() {
    clearReconnectTimer();
    const prev = watcher;
    watcher = null;
    watchedRoomId = null;
    watcherOpen = false;
    if (prev && typeof prev.close === 'function') {
      try {
        prev.close();
      } catch (_) {}
    }
  }

  function hasCloud() {
    return Boolean(wxEnv && wxEnv.cloud && typeof wxEnv.cloud.callFunction === 'function');
  }

  function callCloud(action, payload = {}) {
    if (!hasCloud()) {
      return Promise.resolve({ ok: false, error: 'cloud_unavailable' });
    }
    const data = Object.assign({}, payload, { action });
    return new Promise((resolve) => {
      let settled = false;
      const done = (out) => {
        if (settled) return;
        settled = true;
        resolve(out);
      };
      try {
        const maybePromise = wxEnv.cloud.callFunction({
          name: cloudFunctionName,
          data,
          success: (res) => {
            const result = (res && res.result && typeof res.result === 'object')
              ? res.result
              : { ok: false, error: 'invalid_cloud_response' };
            done(result);
          },
          fail: (err) => {
            done({ ok: false, error: (err && err.errMsg) || 'cloud_call_failed' });
          }
        });
        if (maybePromise && typeof maybePromise.then === 'function') {
          maybePromise.then(
            (res) => {
              const result = (res && res.result && typeof res.result === 'object')
                ? res.result
                : { ok: false, error: 'invalid_cloud_response' };
              done(result);
            },
            (err) => {
              done({ ok: false, error: (err && (err.errMsg || err.message)) || 'cloud_call_failed' });
            }
          );
        }
      } catch (err) {
        done({ ok: false, error: (err && err.message) || 'cloud_call_error' });
      }
    });
  }

  function resolveMySeat(room, explicitSeat) {
    if (explicitSeat) return explicitSeat;
    if (room && room.mySeat) return room.mySeat;
    if (room && Array.isArray(room.seats) && currentOpenid) {
      const found = room.seats.find((s) => s && s.type === 'human' && s.openid === currentOpenid);
      if (found) return found.seat;
    }
    return null;
  }

  function deliverRoomState(room, opts = {}) {
    if (!room || typeof room !== 'object') return;
    const roomId = room.roomId || room._id || currentRoomId;
    const version = Number(room.version) || 0;
    const sameRoom = Boolean(roomId && currentRoomId && roomId === currentRoomId);
    if (sameRoom && version > 0 && version < lastVersion) {
      return;
    }
    if (sameRoom && version > 0 && version === lastVersion && !opts.force) {
      return;
    }

    if (roomId) currentRoomId = roomId;
    if (room.code) currentCode = String(room.code).trim().toUpperCase();
    if (version > 0) lastVersion = version;
    inRoom = true;

    const mySeat = resolveMySeat(room, opts.mySeat);
    const formatted = Object.assign({}, room, {
      roomId: currentRoomId,
      mySeat: mySeat || room.mySeat || null
    });
    const events = Array.isArray(opts.events)
      ? opts.events
      : (Array.isArray(room.lastEvents) ? room.lastEvents : []);

    if (typeof onRoomState === 'function') {
      onRoomState({
        type: 'room_state',
        room: formatted,
        mySeat: formatted.mySeat,
        events,
        version: version || lastVersion,
        source: opts.source || 'sync',
        force: Boolean(opts.force)
      });
    }
  }

  function scheduleWatchReconnect() {
    clearReconnectTimer();
    if (!inRoom || (!currentRoomId && !currentCode)) return;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (inRoom) {
        ensureConnected();
      }
    }, 1500);
    if (reconnectTimer && typeof reconnectTimer.unref === 'function') {
      reconnectTimer.unref();
    }
  }

  function startWatch(roomId) {
    if (!roomId || !wxEnv || !wxEnv.cloud || typeof wxEnv.cloud.database !== 'function') {
      return false;
    }
    if (watcher && watchedRoomId === roomId && watcherOpen) {
      return true;
    }
    closeWatcher();
    watchedRoomId = roomId;
    emitStatus('connecting');
    try {
      const db = wxEnv.cloud.database();
      const nextWatcher = db.collection('rooms').doc(roomId).watch({
        onChange: (snapshot) => {
          if (watcher !== nextWatcher) return;
          watcherOpen = true;
          emitStatus('connected');
          const docs = snapshot && Array.isArray(snapshot.docs) ? snapshot.docs : [];
          const doc = docs[0] || (snapshot && Array.isArray(snapshot.docChanges) && snapshot.docChanges[0] && snapshot.docChanges[0].doc) || null;
          if (!doc) {
            if (inRoom && snapshot && snapshot.type !== 'init') {
              closeWatcher();
              inRoom = false;
              emitError('room_not_found');
            }
            return;
          }
          deliverRoomState(doc, { events: Array.isArray(doc.lastEvents) ? doc.lastEvents : [], source: 'watch' });
        },
        onError: () => {
          if (watcher !== nextWatcher) return;
          closeWatcher();
          emitStatus('error');
          scheduleWatchReconnect();
        }
      });
      watcher = nextWatcher;
      watcherOpen = true;
      emitStatus('connected');
      return true;
    } catch (_) {
      closeWatcher();
      emitStatus('error');
      scheduleWatchReconnect();
      return false;
    }
  }

  async function createRoom(name, maxPlayers = 2, presetKey = 'classic', roomMode = 'versus') {
    closeWatcher();
    inRoom = true;
    currentRoomId = null;
    currentCode = null;
    lastVersion = 0;
    emitStatus('connecting');

    const res = await callCloud('createRoom', {
      nickname: resolvePlayerName(name),
      maxPlayers,
      presetKey,
      roomMode
    });
    if (!res || !res.ok || !res.room) {
      inRoom = false;
      emitStatus('error');
      emitError((res && res.error) || 'create_room_failed');
      return res;
    }
    if (res.openid) currentOpenid = res.openid;
    currentRoomId = res.roomId || res.room._id || null;
    currentCode = String(res.room.code || '').trim().toUpperCase();
    deliverRoomState(res.room, { mySeat: res.mySeat, force: true });
    if (currentRoomId) startWatch(currentRoomId);
    return res;
  }

  async function joinRoom(code, name, roomIdOverride) {
    const cleanCode = String(code || '').trim().toUpperCase();
    const targetRoomId = roomIdOverride || (cleanCode === currentCode ? currentRoomId : null);
    if (!cleanCode && !targetRoomId) return { ok: false, error: 'room_not_found' };

    if (cleanCode && cleanCode !== currentCode) {
      closeWatcher();
      currentRoomId = null;
      lastVersion = 0;
    }
    currentCode = cleanCode || currentCode;
    inRoom = true;
    emitStatus('connecting');

    const res = await callCloud('joinRoom', {
      code: currentCode,
      roomId: targetRoomId || undefined,
      nickname: resolvePlayerName(name)
    });
    if (!res || !res.ok || !res.room) {
      emitStatus('error');
      if (res && res.error === 'room_not_found') {
        closeWatcher();
        inRoom = false;
      }
      emitError((res && res.error) || 'join_room_failed');
      return res;
    }
    if (res.openid) currentOpenid = res.openid;
    currentRoomId = res.roomId || res.room._id || targetRoomId;
    currentCode = String(res.room.code || currentCode || '').trim().toUpperCase();
    deliverRoomState(res.room, { mySeat: res.mySeat, force: true });
    if (currentRoomId) startWatch(currentRoomId);
    return res;
  }

  async function ensureConnected(nameOverride) {
    if (!inRoom || (!currentRoomId && !currentCode)) return false;
    if (reconnecting) return true;
    reconnecting = true;
    try {
      const res = await callCloud('joinRoom', {
        roomId: currentRoomId || undefined,
        code: currentCode || undefined,
        nickname: resolvePlayerName(nameOverride)
      });
      if (!inRoom) return false;
      if (res && res.ok && res.room) {
        if (res.openid) currentOpenid = res.openid;
        currentRoomId = res.roomId || res.room._id || currentRoomId;
        currentCode = String(res.room.code || currentCode || '').trim().toUpperCase();
        deliverRoomState(res.room, { mySeat: res.mySeat, force: !watcherOpen });
        if (currentRoomId && (!watcher || watchedRoomId !== currentRoomId || !watcherOpen)) {
          startWatch(currentRoomId);
        } else if (watcherOpen) {
          emitStatus('connected');
        }
        return true;
      }
      if (res && res.error === 'room_not_found') {
        closeWatcher();
        inRoom = false;
        emitError('room_not_found');
        return false;
      }
      return false;
    } finally {
      reconnecting = false;
    }
  }

  async function setSeatAI(seat, enabled) {
    if (!currentRoomId && !currentCode) return { ok: false, error: 'room_not_found' };
    const res = await callCloud('setSeatAI', {
      roomId: currentRoomId || undefined,
      code: currentCode || undefined,
      seat,
      enabled
    });
    if (res && res.ok && res.room) {
      deliverRoomState(res.room);
    } else if (res && res.error) {
      emitError(res.error);
    }
    return res;
  }

  async function updateName(name) {
    if (!currentRoomId && !currentCode) return { ok: false, error: 'room_not_found' };
    const res = await callCloud('updateRoomName', {
      roomId: currentRoomId || undefined,
      code: currentCode || undefined,
      nickname: resolvePlayerName(name)
    });
    if (res && res.ok && res.room) {
      deliverRoomState(res.room);
    }
    return res;
  }

  async function updateRoomConfig(cfg = {}) {
    if (!currentRoomId && !currentCode) return { ok: false, error: 'room_not_found' };
    const payload = {
      roomId: currentRoomId || undefined,
      code: currentCode || undefined
    };
    if (cfg.roomMode) payload.roomMode = cfg.roomMode;
    if (cfg.presetKey) payload.presetKey = cfg.presetKey;
    const res = await callCloud('updateRoomConfig', payload);
    if (res && res.ok && res.room) {
      deliverRoomState(res.room);
    } else if (res && res.error) {
      emitError(res.error);
    }
    return res;
  }

  async function startRandomMatch(name, opts = {}) {
    const previousRoomId = opts.previousRoomId || currentRoomId || undefined;
    closeWatcher();
    inRoom = true;
    currentRoomId = null;
    currentCode = null;
    lastVersion = 0;
    emitStatus('connecting');

    const res = await callCloud('startRandomMatch', {
      nickname: resolvePlayerName(name),
      previousRoomId,
      presetKey: 'classic',
      roomMode: 'versus',
      seed: opts.seed !== undefined ? opts.seed : undefined
    });
    if (!res || !res.ok || !res.room) {
      inRoom = false;
      emitStatus('error');
      emitError((res && res.error) || 'start_random_match_failed');
      return res;
    }
    if (res.openid) currentOpenid = res.openid;
    currentRoomId = res.roomId || res.ticketRoomId || res.room._id || null;
    currentCode = String(res.room.code || '').trim().toUpperCase();
    deliverRoomState(res.room, { mySeat: res.mySeat, force: true });
    if (currentRoomId) startWatch(currentRoomId);
    return res;
  }

  async function pollRandomMatch(opts = {}) {
    const ticketRoomId = opts.ticketRoomId || currentRoomId;
    if (!ticketRoomId) return { ok: false, error: 'match_ticket_expired' };
    const res = await callCloud('pollRandomMatch', {
      ticketRoomId,
      allowAiFallback: opts.allowAiFallback !== undefined ? opts.allowAiFallback : true,
      seed: opts.seed !== undefined ? opts.seed : undefined
    });
    if (res && res.ok && res.matched && res.room) {
      if (res.openid) currentOpenid = res.openid;
      const nextRoomId = res.roomId || res.room._id || ticketRoomId;
      const switched = nextRoomId && nextRoomId !== currentRoomId;
      if (switched) {
        closeWatcher();
        lastVersion = 0;
      }
      currentRoomId = nextRoomId;
      currentCode = String(res.room.code || currentCode || '').trim().toUpperCase();
      inRoom = true;
      deliverRoomState(res.room, { mySeat: res.mySeat, force: true });
      if (currentRoomId && (!watcher || watchedRoomId !== currentRoomId || !watcherOpen)) {
        startWatch(currentRoomId);
      }
    }
    return res;
  }

  async function cancelRandomMatch(ticketRoomId) {
    const targetId = ticketRoomId || currentRoomId;
    if (!targetId) {
      close();
      return { ok: true, cancelled: true };
    }
    const res = await callCloud('cancelRandomMatch', { ticketRoomId: targetId });
    if (res && res.ok && res.matched && res.room) {
      if (res.openid) currentOpenid = res.openid;
      currentRoomId = res.roomId || res.room._id || targetId;
      currentCode = String(res.room.code || currentCode || '').trim().toUpperCase();
      inRoom = true;
      deliverRoomState(res.room, { mySeat: res.mySeat, force: true });
      if (currentRoomId && (!watcher || watchedRoomId !== currentRoomId || !watcherOpen)) {
        startWatch(currentRoomId);
      }
      return res;
    }
    close();
    return res || { ok: true, cancelled: true };
  }

  async function startMatch(seed, presetKey, roomMode) {
    if (!currentRoomId && !currentCode) return { ok: false, error: 'room_not_found' };
    const payload = {
      roomId: currentRoomId || undefined,
      code: currentCode || undefined
    };
    if (seed !== undefined && seed !== null) payload.seed = seed;
    if (presetKey) payload.presetKey = presetKey;
    if (roomMode) payload.roomMode = roomMode;
    const res = await callCloud('startMatch', payload);
    if (res && res.ok && res.room) {
      deliverRoomState(res.room, { mySeat: res.mySeat });
    } else if (res && res.error) {
      emitError(res.error);
    }
    return res;
  }

  function sendAction(action, opts = {}) {
    if ((!currentRoomId && !currentCode) || !action || typeof action !== 'object') {
      return Promise.resolve({ ok: false, error: 'invalid_action' });
    }
    const run = async () => {
      if (!currentRoomId && !currentCode) {
        return { ok: false, error: 'room_not_found' };
      }
      let cloudAction = 'matchAction';
      const payload = {
        roomId: currentRoomId || undefined,
        code: currentCode || undefined,
        expectedVersion: lastVersion || undefined
      };
      if (action.type === 'roll') {
        cloudAction = 'roll';
      } else if (action.type === 'edge') {
        cloudAction = 'move';
        payload.a = action.a;
        payload.b = action.b;
      } else {
        payload.matchAction = action;
      }

      const res = await callCloud(cloudAction, payload);
      if (res && res.ok && res.room) {
        deliverRoomState(res.room, { events: res.events, source: 'action' });
      } else if (res && res.error) {
        if (res.error === 'version_conflict') {
          if (res.room) {
            deliverRoomState(res.room, { events: res.room.lastEvents || [], source: 'conflict_sync', force: true });
          } else {
            ensureConnected();
          }
        } else if (!opts.silentError) {
          emitError(res.error);
        }
      }
      return res;
    };

    const next = actionQueue.then(run, run);
    actionQueue = next.catch(() => {});
    return next;
  }

  function close() {
    closeWatcher();
    currentRoomId = null;
    currentCode = null;
    lastVersion = 0;
    inRoom = false;
    emitStatus('closed');
  }

  function leaveRoom() {
    const leavingRoomId = currentRoomId;
    const leavingCode = currentCode;
    close();
    if (leavingRoomId || leavingCode) {
      callCloud('leaveRoom', {
        roomId: leavingRoomId || undefined,
        code: leavingCode || undefined
      }).catch(() => {});
    }
  }

  return {
    connect: () => ensureConnected(),
    close,
    ensureConnected,
    rejoin: ensureConnected,
    isConnected: () => Boolean(watcher && watcherOpen && inRoom),
    getCurrentCode: () => currentCode,
    getCurrentRoomId: () => currentRoomId,
    getLastVersion: () => lastVersion,
    createRoom,
    joinRoom,
    startRandomMatch,
    pollRandomMatch,
    cancelRandomMatch,
    setSeatAI,
    updateName,
    updateRoomConfig,
    startMatch,
    sendAction,
    rematch: (presetKey, roomMode) => startMatch(null, presetKey, roomMode),
    leaveRoom
  };
}

module.exports = { createWxRoomSocket };
