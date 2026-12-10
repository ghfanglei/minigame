'use strict';

function toWsUrl(apiBaseUrl) {
  const base = String(apiBaseUrl || 'https://star.qingningji.cn').replace(/\/+$/, '');
  if (base.startsWith('https://')) return 'wss://' + base.slice(8) + '/ws';
  if (base.startsWith('http://')) return 'ws://' + base.slice(7) + '/ws';
  return base + '/ws';
}

function createWxRoomSocket({ wxEnv, apiBaseUrl, getClientId, getPlayerName, onRoomState, onError, onStatus }) {
  let task = null;
  let open = false;
  let connecting = false;
  let queue = [];
  let currentCode = null;
  let inRoom = false;

  function resolveClientId() {
    const raw = typeof getClientId === 'function' ? getClientId() : '';
    return String(raw || '').trim() || 'wx_guest';
  }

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

  function rawSend(payload) {
    if (!task || !open) return false;
    try {
      task.send({ data: JSON.stringify(payload) });
      return true;
    } catch (_) {
      return false;
    }
  }

  function flushQueue() {
    if (!task || !open) return;
    if (inRoom && currentCode) {
      const first = queue[0];
      const alreadyJoining = first && (
        first.type === 'create_room' ||
        (first.type === 'join_room' && String(first.code || '').trim().toUpperCase() === currentCode)
      );
      if (!alreadyJoining) {
        rawSend({
          type: 'join_room',
          code: currentCode,
          clientId: resolveClientId(),
          name: resolvePlayerName()
        });
      }
    }
    while (queue.length > 0) {
      const payload = queue.shift();
      const refreshed = Object.assign({}, payload, {
        clientId: resolveClientId(),
        code: payload.code || currentCode
      });
      if (!rawSend(refreshed)) {
        queue.unshift(refreshed);
        break;
      }
    }
  }

  function connect() {
    if (open || connecting) return;
    if (!wxEnv || typeof wxEnv.connectSocket !== 'function') {
      emitStatus('offline');
      return;
    }
    connecting = true;
    emitStatus('connecting');
    const url = toWsUrl(apiBaseUrl);
    try {
      const nextTask = wxEnv.connectSocket({ url });
      if (!nextTask) {
        connecting = false;
        emitStatus('offline');
        return;
      }
      task = nextTask;
      if (typeof nextTask.onOpen === 'function') {
        nextTask.onOpen(() => {
          if (task !== nextTask) return;
          connecting = false;
          open = true;
          emitStatus('connected');
          flushQueue();
        });
      }
      if (typeof nextTask.onMessage === 'function') {
        nextTask.onMessage((res) => {
          if (task !== nextTask) return;
          let msg = null;
          try {
            msg = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          } catch (_) {
            return;
          }
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'room_state' && msg.room) {
            if (msg.room.code) {
              currentCode = String(msg.room.code).trim().toUpperCase();
              inRoom = true;
            }
            if (typeof onRoomState === 'function') onRoomState(msg);
          } else if (msg.type === 'error' && msg.message) {
            if (typeof onError === 'function') onError(msg.message);
          }
        });
      }
      if (typeof nextTask.onError === 'function') {
        nextTask.onError(() => {
          if (task !== nextTask) return;
          connecting = false;
          open = false;
          task = null;
          emitStatus('error');
        });
      }
      if (typeof nextTask.onClose === 'function') {
        nextTask.onClose(() => {
          if (task !== nextTask) return;
          connecting = false;
          open = false;
          task = null;
          emitStatus('closed');
        });
      }
    } catch (_) {
      connecting = false;
      open = false;
      task = null;
      emitStatus('error');
    }
  }

  function send(msg) {
    const clientId = resolveClientId();
    const full = Object.assign({ clientId, code: currentCode }, msg);
    if (open && task) {
      if (!rawSend(full)) {
        open = false;
        task = null;
        queue.push(full);
        connect();
      }
    } else {
      queue.push(full);
      connect();
    }
  }

  function ensureConnected(nameOverride) {
    if (!inRoom || !currentCode) return false;
    const name = resolvePlayerName(nameOverride);
    if (open && task) {
      rawSend({
        type: 'join_room',
        code: currentCode,
        clientId: resolveClientId(),
        name
      });
      return true;
    }
    connect();
    return true;
  }

  function close() {
    queue = [];
    currentCode = null;
    inRoom = false;
    const prevTask = task;
    task = null;
    open = false;
    connecting = false;
    if (prevTask && typeof prevTask.close === 'function') {
      try { prevTask.close({ code: 1000, reason: 'leave' }); } catch (_) {}
    }
  }

  return {
    connect,
    close,
    ensureConnected,
    rejoin: ensureConnected,
    isConnected: () => open,
    getCurrentCode: () => currentCode,
    createRoom: (name, maxPlayers = 4, presetKey = 'pulsar') => {
      inRoom = true;
      currentCode = null;
      send({ type: 'create_room', name: resolvePlayerName(name), maxPlayers, presetKey });
    },
    joinRoom: (code, name) => {
      currentCode = String(code || '').trim().toUpperCase();
      inRoom = Boolean(currentCode);
      send({ type: 'join_room', code: currentCode, name: resolvePlayerName(name) });
    },
    setSeatAI: (seat, enabled) => send({ type: 'set_seat_ai', seat, enabled }),
    updateName: (name) => send({ type: 'update_name', name: resolvePlayerName(name) }),
    startMatch: () => send({ type: 'start_match' }),
    sendAction: (action) => send({ type: 'match_action', action }),
    rematch: () => send({ type: 'start_match' }),
    leaveRoom: () => {
      if (currentCode && open && task) {
        rawSend({ type: 'leave_room', code: currentCode, clientId: resolveClientId() });
      }
      close();
    }
  };
}

module.exports = { createWxRoomSocket, toWsUrl };
