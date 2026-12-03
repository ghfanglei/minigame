/**
 * 第三颗星 · The Third Star — Dual-Mode Transport Layer
 * Prefers same-origin WebSocket (/ws, 800ms timeout) and falls back to BroadcastChannel('third_star_room_v1')
 * with an in-memory RoomManager host authority for pure static hosting.
 */
(function (root) {
  'use strict';

  const CLIENT_ID_KEY = 'third_star_client_id_v1';
  const DAILY_LB_KEY = 'third_star_daily_lb_v1';
  const CHANNEL_NAME = 'third_star_room_v1';
  const WS_TIMEOUT_MS = 800;

  function generateClientId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return 'c_' + crypto.randomUUID().replace(/-/g, '').slice(0, 12);
    }
    return 'c_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function getClientId() {
    try {
      if (typeof localStorage !== 'undefined') {
        let id = localStorage.getItem(CLIENT_ID_KEY);
        if (!id) {
          id = generateClientId();
          localStorage.setItem(CLIENT_ID_KEY, id);
        }
        return id;
      }
    } catch (_) {}
    return generateClientId();
  }

  function loadLocalLeaderboard() {
    const RoomCore = root.ThirdStarRoomCore;
    try {
      const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(DAILY_LB_KEY) : null;
      const data = raw ? JSON.parse(raw) : undefined;
      return new RoomCore.DailyLeaderboard(data);
    } catch (_) {
      return new RoomCore.DailyLeaderboard();
    }
  }

  function saveLocalLeaderboard(lb) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(DAILY_LB_KEY, JSON.stringify(lb.toJSON()));
      }
    } catch (_) {}
  }

  async function fetchDailyTop(dateKey) {
    try {
      const res = await fetch(`/api/daily-leaderboard?dateKey=${encodeURIComponent(dateKey || '')}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.top10)) return data.top10;
      }
    } catch (_) {}
    const lb = loadLocalLeaderboard();
    return lb.getTop(dateKey);
  }

  async function submitDailyScore(entry) {
    try {
      const res = await fetch('/api/daily-leaderboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(entry)
      });
      if (res.ok) {
        return await res.json();
      }
    } catch (_) {}
    const lb = loadLocalLeaderboard();
    const result = lb.submit(entry);
    saveLocalLeaderboard(lb);
    return result;
  }

  function createRoomClient(opts = {}) {
    const onRoomState = typeof opts.onRoomState === 'function' ? opts.onRoomState : () => {};
    const onError = typeof opts.onError === 'function' ? opts.onError : () => {};
    const onModeChange = typeof opts.onModeChange === 'function' ? opts.onModeChange : () => {};

    let mode = 'ws';
    let ws = null;
    let bc = null;
    let closed = false;
    let hostManager = null;
    let hostCode = null;
    let hostTickTimer = null;
    let currentCode = null;
    const myClientId = getClientId();

    function stopHost() {
      if (hostTickTimer) {
        clearInterval(hostTickTimer);
        hostTickTimer = null;
      }
      hostManager = null;
      hostCode = null;
    }

    function deliverStateToLocal(room, clientId, extra = {}) {
      if (!room) return;
      const seatObj = room.seats.find((s) => s.clientId === clientId);
      const mySeat = seatObj ? seatObj.seat : null;
      onRoomState({
        type: 'room_state',
        room,
        mySeat,
        events: extra.events,
        toast: extra.toast
      });
    }

    function broadcastFromHost(code, extra = {}) {
      if (!hostManager || !bc) return;
      const room = hostManager.getPublicRoom(code);
      if (!room) return;
      deliverStateToLocal(room, myClientId, extra);
      bc.postMessage({
        type: 'bc_room_state',
        room,
        events: extra.events,
        toast: extra.toast
      });
    }

    function handleHostCommand(msg) {
      if (!hostManager) return;
      const clientId = msg.clientId;
      let res;
      let code = msg.code || hostCode;

      switch (msg.type) {
        case 'join_room':
          res = hostManager.joinRoom({ code: msg.code, clientId, name: msg.name });
          break;
        case 'configure_room':
          res = hostManager.configureRoom({ code, clientId, maxPlayers: msg.maxPlayers, presetKey: msg.presetKey });
          break;
        case 'set_seat_ai':
          res = hostManager.setSeatAI({ code, clientId, seat: msg.seat, enabled: msg.enabled });
          break;
        case 'start_match':
          res = hostManager.startMatch({ code, clientId, seed: msg.seed });
          break;
        case 'match_action':
          res = hostManager.submitAction({ code, clientId, action: msg.action });
          break;
        case 'leave_room':
          res = hostManager.leaveRoom({ code, clientId });
          break;
        default:
          return;
      }

      if (res && res.error) {
        if (clientId === myClientId) {
          onError(res.error);
        } else if (bc) {
          bc.postMessage({ type: 'bc_error', targetClientId: clientId, message: res.error });
        }
        return;
      }

      if (code) {
        broadcastFromHost(code, { events: res && res.events, toast: res && res.toast });
      }
    }

    function startBroadcastMode() {
      mode = 'broadcast';
      onModeChange(mode);
      if (typeof BroadcastChannel === 'undefined') {
        onError('当前浏览器不支持 BroadcastChannel');
        return;
      }
      bc = new BroadcastChannel(CHANNEL_NAME);
      bc.onmessage = (ev) => {
        const data = ev.data;
        if (!data || typeof data !== 'object') return;
        if (data.type === 'bc_room_state') {
          if (currentCode && data.room && data.room.code !== currentCode) return;
          deliverStateToLocal(data.room, myClientId, { events: data.events, toast: data.toast });
        } else if (data.type === 'bc_error') {
          if (data.targetClientId === myClientId) {
            onError(data.message);
          }
        } else if (data.type === 'bc_cmd') {
          if (hostManager && (!data.msg.code || data.msg.code === hostCode)) {
            handleHostCommand(data.msg);
          }
        }
      };
    }

    function connect() {
      closed = false;
      return new Promise((resolve) => {
        if (typeof WebSocket === 'undefined' || typeof location === 'undefined' || location.protocol === 'file:') {
          startBroadcastMode();
          resolve('broadcast');
          return;
        }

        const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
        const url = `${proto}//${location.host}/ws`;
        let settled = false;

        try {
          ws = new WebSocket(url);
        } catch (_) {
          startBroadcastMode();
          resolve('broadcast');
          return;
        }

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { ws.close(); } catch (_) {}
          ws = null;
          startBroadcastMode();
          resolve('broadcast');
        }, WS_TIMEOUT_MS);

        ws.addEventListener('open', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          mode = 'ws';
          onModeChange('ws');
          resolve('ws');
        });

        ws.addEventListener('message', (ev) => {
          try {
            const data = JSON.parse(ev.data);
            if (data.type === 'room_state') {
              if (data.room && data.room.code) currentCode = data.room.code;
              onRoomState(data);
            } else if (data.type === 'error') {
              onError(data.message || '请求失败');
            }
          } catch (_) {}
        });

        ws.addEventListener('error', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          ws = null;
          startBroadcastMode();
          resolve('broadcast');
        });

        ws.addEventListener('close', () => {
          if (!closed && settled && mode === 'ws') {
            onError('与服务器连接已断开');
          }
        });
      });
    }

    function send(msg) {
      const payload = Object.assign({}, msg, { clientId: msg.clientId || myClientId });
      if (mode === 'ws') {
        if (ws && ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(payload));
        } else {
          onError('WebSocket 尚未连接');
        }
        return;
      }

      // BroadcastChannel mode
      if (payload.type === 'create_room') {
        stopHost();
        const RoomCore = root.ThirdStarRoomCore;
        hostManager = new RoomCore.RoomManager();
        const res = hostManager.createRoom({
          clientId: payload.clientId,
          name: payload.name,
          maxPlayers: payload.maxPlayers,
          presetKey: payload.presetKey
        });
        if (res.error) {
          onError(res.error);
          return;
        }
        hostCode = res.room.code;
        currentCode = hostCode;
        hostTickTimer = setInterval(() => {
          if (!hostManager || !hostCode) return;
          const updates = hostManager.tick(Date.now());
          if (Array.isArray(updates)) {
            for (const u of updates) {
              if (u && u.code === hostCode) {
                broadcastFromHost(hostCode, { events: u.events, toast: u.toast });
              }
            }
          }
        }, 200);
        broadcastFromHost(hostCode, { events: res.events, toast: res.toast });
        return;
      }

      if (payload.type === 'join_room' && payload.code) {
        currentCode = payload.code;
      }

      if (hostManager && (!payload.code || payload.code === hostCode)) {
        handleHostCommand(payload);
      } else if (bc) {
        bc.postMessage({ type: 'bc_cmd', msg: payload });
      }
    }

    function getMode() {
      return mode;
    }

    function close() {
      closed = true;
      stopHost();
      if (ws) {
        try { ws.close(); } catch (_) {}
        ws = null;
      }
      if (bc) {
        try { bc.close(); } catch (_) {}
        bc = null;
      }
    }

    return { connect, send, getMode, close };
  }

  const api = {
    getClientId,
    createRoomClient,
    fetchDailyTop,
    submitDailyScore
  };

  root.ThirdStarTransport = api;
})(typeof window !== 'undefined' ? window : globalThis);
