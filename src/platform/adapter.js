/**
 * 第三颗星 · The Third Star — Cross-Platform Adapter (Web & WeChat Mini Game)
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarAdapter` in browsers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarAdapter = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarAdapter = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const USER_ID_KEY = 'third_star_user_id_v2';
  const NICKNAME_KEY = 'third_star_nickname_v2';
  const EVENTS_QUEUE_KEY = 'third_star_events_queue_v1';

  const EVENT_NAMES = [
    'app_launch',
    'first_screen_ready',
    'tutorial_step',
    'run_start',
    'stage_end',
    'run_end',
    'daily_start',
    'daily_end',
    'ad_icon_show',
    'ad_click',
    'ad_complete',
    'ad_load_fail',
    'share_click',
    'share_enter'
  ];

  const memoryFallbackMap = new Map();

  function isWeChatMiniGame(wxEnv) {
    const w = wxEnv || (typeof wx !== 'undefined' ? wx : null);
    return Boolean(w && typeof w.getSystemInfoSync === 'function');
  }

  function createMemoryStorage(backingMap) {
    const map = backingMap || new Map();
    return {
      getItem: function (key) {
        return map.has(key) ? map.get(key) : null;
      },
      setItem: function (key, val) {
        map.set(key, String(val));
      },
      removeItem: function (key) {
        map.delete(key);
      }
    };
  }

  function getDefaultStorage(customStorage, wxEnv) {
    if (customStorage) return customStorage;
    if (isWeChatMiniGame(wxEnv)) {
      const w = wxEnv || wx;
      return {
        getItem: function (key) {
          try {
            const v = w.getStorageSync(key);
            return v === '' || v == null ? null : String(v);
          } catch (_) {
            return null;
          }
        },
        setItem: function (key, val) {
          try { w.setStorageSync(key, String(val)); } catch (_) {}
        },
        removeItem: function (key) {
          try { w.removeStorageSync(key); } catch (_) {}
        }
      };
    }
    if (typeof localStorage !== 'undefined') {
      return localStorage;
    }
    return createMemoryStorage(memoryFallbackMap);
  }

  function getStorage(key, fallback, customStorage) {
    const store = getDefaultStorage(customStorage);
    try {
      const raw = store.getItem(key);
      if (raw == null || raw === '') return fallback;
      return JSON.parse(raw);
    } catch (_) {
      return fallback;
    }
  }

  function setStorage(key, val, customStorage) {
    const store = getDefaultStorage(customStorage);
    try {
      store.setItem(key, JSON.stringify(val));
      return true;
    } catch (_) {
      return false;
    }
  }

  function generateUserId() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return 'u_' + crypto.randomUUID().replace(/-/g, '').slice(0, 16);
    }
    return 'u_' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
  }

  function getOrCreateUser(customStorage) {
    const store = getDefaultStorage(customStorage);
    let userId = null;
    try {
      userId = store.getItem(USER_ID_KEY);
    } catch (_) {}
    if (!userId) {
      userId = generateUserId();
      try { store.setItem(USER_ID_KEY, userId); } catch (_) {}
    }
    let nickname = '星旅人';
    try {
      const nick = store.getItem(NICKNAME_KEY);
      if (nick && nick.trim()) nickname = nick.trim();
    } catch (_) {}
    return { userId, nickname };
  }

  function setNickname(name, customStorage) {
    const store = getDefaultStorage(customStorage);
    const clean = String(name || '').trim().slice(0, 12) || '星旅人';
    try {
      store.setItem(NICKNAME_KEY, clean);
    } catch (_) {}
    return clean;
  }

  function getBjtDateKey(nowMs) {
    const ts = typeof nowMs === 'number' ? nowMs : Date.now();
    const bjt = new Date(ts + 8 * 3600 * 1000);
    const y = bjt.getUTCFullYear();
    const m = String(bjt.getUTCMonth() + 1).padStart(2, '0');
    const d = String(bjt.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  function getSafeTopInset(wxEnv) {
    const w = wxEnv || (typeof wx !== 'undefined' ? wx : null);
    if (w && typeof w.getMenuButtonBoundingClientRect === 'function') {
      try {
        const rect = w.getMenuButtonBoundingClientRect();
        if (rect && typeof rect.top === 'number' && typeof rect.height === 'number') {
          return Math.max(0, Math.round(rect.top + rect.height * 0.5));
        }
      } catch (_) {}
    }
    return 0;
  }

  function vibrate(level, wxEnv) {
    const type = level === 'medium' ? 'medium' : 'light';
    try {
      const w = wxEnv || (typeof wx !== 'undefined' ? wx : null);
      if (w && typeof w.vibrateShort === 'function') {
        w.vibrateShort({ type });
      } else if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(type === 'medium' ? 18 : 10);
      }
    } catch (_) {}
  }

  function onHide(cb, wxEnv) {
    if (typeof cb !== 'function') return function () {};
    const w = wxEnv || (typeof wx !== 'undefined' ? wx : null);
    if (w && typeof w.onHide === 'function') {
      w.onHide(cb);
      return function () {
        if (typeof w.offHide === 'function') w.offHide(cb);
      };
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const visHandler = function () {
        if (document.visibilityState === 'hidden') cb();
      };
      document.addEventListener('visibilitychange', visHandler);
      if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
        window.addEventListener('pagehide', cb);
      }
      return function () {
        document.removeEventListener('visibilitychange', visHandler);
        if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
          window.removeEventListener('pagehide', cb);
        }
      };
    }
    return function () {};
  }

  function onShow(cb, wxEnv) {
    if (typeof cb !== 'function') return function () {};
    const w = wxEnv || (typeof wx !== 'undefined' ? wx : null);
    if (w && typeof w.onShow === 'function') {
      w.onShow(cb);
      return function () {
        if (typeof w.offShow === 'function') w.offShow(cb);
      };
    }
    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      const visHandler = function () {
        if (document.visibilityState === 'visible') cb();
      };
      document.addEventListener('visibilitychange', visHandler);
      return function () {
        document.removeEventListener('visibilitychange', visHandler);
      };
    }
    return function () {};
  }

  function createEventTracker(opts = {}) {
    const storage = getDefaultStorage(opts.storage, opts.wxEnv);
    const wxObj = opts.wxEnv || (typeof wx !== 'undefined' ? wx : null);
    const baseUrl = String(opts.apiBaseUrl || '').replace(/\/+$/, '');
    const getUserId = typeof opts.userId === 'function'
      ? opts.userId
      : function () { return opts.userId || getOrCreateUser(storage).userId; };
    const sender = typeof opts.sender === 'function'
      ? opts.sender
      : async function (events, userId) {
          if (wxObj && typeof wxObj.request === 'function' && (isWeChatMiniGame(wxObj) || typeof fetch !== 'function')) {
            return new Promise((resolve) => {
              wxObj.request({
                url: `${baseUrl}/api/events`,
                method: 'POST',
                header: { 'Content-Type': 'application/json' },
                data: { userId, events },
                success: function (res) {
                  const sc = res && res.statusCode ? res.statusCode : 200;
                  resolve({ ok: sc >= 200 && sc < 300 });
                },
                fail: function () {
                  resolve({ ok: false });
                }
              });
            });
          }
          if (typeof fetch !== 'function') return { ok: false };
          const res = await fetch(`${baseUrl}/api/events`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId, events })
          });
          return { ok: res.ok };
        };

    let queue = getStorage(EVENTS_QUEUE_KEY, [], storage);
    if (!Array.isArray(queue)) queue = [];
    let flushing = false;

    function persist() {
      setStorage(EVENTS_QUEUE_KEY, queue.slice(-200), storage);
    }

    function track(name, params) {
      if (EVENT_NAMES.indexOf(name) === -1) {
        return false;
      }
      queue.push({
        name,
        params: params && typeof params === 'object' ? params : {},
        ts: Date.now()
      });
      if (queue.length > 200) {
        queue = queue.slice(-200);
      }
      persist();
      return true;
    }

    async function flush() {
      if (flushing || queue.length === 0) return { sent: 0 };
      flushing = true;
      let totalSent = 0;
      const uid = getUserId();
      try {
        while (queue.length > 0) {
          const batch = queue.slice(0, 50);
          const res = await sender(batch, uid);
          if (!res || res.ok === false) break;
          queue = queue.slice(batch.length);
          totalSent += batch.length;
          persist();
        }
      } catch (_) {
        // Keep remaining items in queue for next retry
      } finally {
        flushing = false;
      }
      return { sent: totalSent };
    }

    return {
      track,
      flush,
      getPendingCount: function () { return queue.length; }
    };
  }

  function getLocalMinutes(date) {
    const d = date instanceof Date ? date : new Date(date == null ? Date.now() : date);
    return d.getHours() * 60 + d.getMinutes();
  }

  function getAutoThemeForTime(date) {
    const mins = getLocalMinutes(date);
    return (mins >= 22 * 60 || mins < 5 * 60 + 30) ? 'night' : 'dawn';
  }

  function getTimeGreeting(date) {
    const mins = getLocalMinutes(date);
    if (mins >= 5 * 60 + 30 && mins < 9 * 60) {
      return '早安，连几颗晨星醒醒神吧';
    }
    if (mins >= 12 * 60 && mins < 16 * 60) {
      return '午后阳光正好，慢慢画一局';
    }
    if (mins >= 17 * 60 && mins < 19 * 60 + 30) {
      return '日落时分，收下今日的星光';
    }
    if (mins >= 22 * 60 || mins < 5 * 60 + 30) {
      return '夜深了，连几颗星再睡吧';
    }
    return '';
  }

  return {
    EVENT_NAMES,
    isWeChatMiniGame,
    createMemoryStorage,
    getStorage,
    setStorage,
    getOrCreateUser,
    setNickname,
    getBjtDateKey,
    getAutoThemeForTime,
    getTimeGreeting,
    getSafeTopInset,
    vibrate,
    onHide,
    onShow,
    createEventTracker
  };
});
