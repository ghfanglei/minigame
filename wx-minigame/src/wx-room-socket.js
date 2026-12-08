'use strict';

function toWsUrl(apiBaseUrl) {
  const base = String(apiBaseUrl || 'https://star.qingningji.cn').replace(/\/+$/, '');
  if (base.startsWith('https://')) return 'wss://' + base.slice(8) + '/ws';
  if (base.startsWith('http://')) return 'ws://' + base.slice(7) + '/ws';
  return base + '/ws';
}

function createWxRoomSocket({ wxEnv, apiBaseUrl, getClientId, onRoomState, onError, onStatus }) {
  let task = null;
  let open = false;
  let connecting = false;
  let queue = [];
  let currentCode = null;

  function emitStatus(status) {
    if (typeof onStatus === 'function') onStatus(status);
  }

  function flushQueue() {
    if (!task || !open) return;
    while (queue.length > 0) {
      const payload = queue.shift();
      try {
        task.send({ data: JSON.stringify(payload) });
      } catch (_) {}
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
      task = wxEnv.connectSocket({ url });
      if (!task) {
        connecting = false;
        emitStatus('offline');
        return;
      }
      if (typeof task.onOpen === 'function') {
        task.onOpen(() => {
          connecting = false;
          open = true;
          emitStatus('connected');
          flushQueue();
        });
      }
      if (typeof task.onMessage === 'function') {
        task.onMessage((res) => {
          let msg = null;
          try {
            msg = typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
          } catch (_) {
            return;
          }
          if (!msg || typeof msg !== 'object') return;
          if (msg.type === 'room_state' && msg.room) {
            currentCode = msg.room.code || currentCode;
            if (typeof onRoomState === 'function') onRoomState(msg);
          } else if (msg.type === 'error' && msg.message) {
            if (typeof onError === 'function') onError(msg.message);
          }
        });
      }
      if (typeof task.onError === 'function') {
        task.onError(() => {
          connecting = false;
          open = false;
          emitStatus('error');
        });
      }
      if (typeof task.onClose === 'function') {
        task.onClose(() => {
          connecting = false;
          open = false;
          task = null;
          emitStatus('closed');
        });
      }
    } catch (_) {
      connecting = false;
      open = false;
      emitStatus('error');
    }
  }

  function send(msg) {
    const clientId = typeof getClientId === 'function' ? getClientId() : 'wx_guest';
    const full = Object.assign({ clientId, code: currentCode }, msg);
    if (open && task) {
      try {
        task.send({ data: JSON.stringify(full) });
      } catch (_) {}
    } else {
      queue.push(full);
      connect();
    }
  }

  function close() {
    queue = [];
    currentCode = null;
    if (task && typeof task.close === 'function') {
      try { task.close({ code: 1000, reason: 'leave' }); } catch (_) {}
    }
    task = null;
    open = false;
    connecting = false;
  }

  return {
    connect,
    close,
    isConnected: () => open,
    createRoom: (name, maxPlayers = 4, presetKey = 'pulsar') => send({ type: 'create_room', name, maxPlayers, presetKey }),
    joinRoom: (code, name) => {
      currentCode = String(code || '').trim().toUpperCase();
      send({ type: 'join_room', code: currentCode, name });
    },
    setSeatAI: (seat, enabled) => send({ type: 'set_seat_ai', seat, enabled }),
    startMatch: () => send({ type: 'start_match' }),
    sendAction: (action) => send({ type: 'action', action }),
    rematch: () => send({ type: 'rematch' }),
    leaveRoom: () => {
      if (currentCode) send({ type: 'leave_room' });
      close();
    }
  };
}

module.exports = { createWxRoomSocket, toWsUrl };
