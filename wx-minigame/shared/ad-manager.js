/**
 * 第三颗星 · The Third Star — Unified Pure IAA AdManager (Web Mock & WeChat Rewarded/Interstitial)
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarAdManager` in browsers.
 */
(function (root, factory) {
  let adapterDep = null;
  if (typeof module === 'object' && module.exports && typeof require === 'function') {
    try { adapterDep = require('./adapter.js'); } catch (_) {}
  }
  if (!adapterDep && root && root.ThirdStarAdapter) adapterDep = root.ThirdStarAdapter;
  if (!adapterDep && typeof globalThis !== 'undefined' && globalThis.ThirdStarAdapter) {
    adapterDep = globalThis.ThirdStarAdapter;
  }

  const api = factory(adapterDep);
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarAdManager = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarAdManager = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function (Adapter) {
  'use strict';

  const AD_PLACEMENTS = {
    REWIND: 'rewind',
    REVIVE: 'revive',
    HINT: 'hint',
    REROLL: 'reroll',
    DAILY_RETRY: 'daily_retry',
    DOUBLE_STAR: 'double_star',
    SKIN_TRY: 'skin_try'
  };

  function getBjtDate(nowMs) {
    if (Adapter && typeof Adapter.getBjtDateKey === 'function') {
      return Adapter.getBjtDateKey(nowMs);
    }
    const ts = typeof nowMs === 'number' ? nowMs : Date.now();
    const bjt = new Date(ts + 8 * 3600 * 1000);
    return bjt.toISOString().slice(0, 10);
  }

  function createAdToken(placement) {
    const rand = Math.random().toString(36).slice(2, 10);
    return `ad_${placement}_${Date.now().toString(36)}_${rand}`;
  }

  class AdManager {
    constructor(options = {}) {
      this.wxEnv = options.wxEnv || (typeof wx !== 'undefined' ? wx : null);
      this.adUnitIdMap = options.adUnitIdMap || {};
      const sysPlatform = (this.wxEnv && typeof this.wxEnv.getSystemInfoSync === 'function')
        ? ((this.wxEnv.getSystemInfoSync() || {}).platform || '')
        : '';
      const unitId = this.adUnitIdMap.default || 'adunit-thirdstar-reward';
      const isPlaceholderUnit = !unitId || unitId === 'adunit-thirdstar-reward';
      this.isWeChat = Boolean(
        this.wxEnv &&
        typeof this.wxEnv.createRewardedVideoAd === 'function' &&
        sysPlatform !== 'devtools' &&
        !isPlaceholderUnit
      );
      this.onEventTrack = typeof options.onEventTrack === 'function' ? options.onEventTrack : function () {};
      this.storage = options.storage || (Adapter ? Adapter.createMemoryStorage() : null);
      this.nowFn = typeof options.nowFn === 'function' ? options.nowFn : function () { return Date.now(); };
      this.mockDelayMs = typeof options.mockDelayMs === 'number' ? options.mockDelayMs : 1200;
      this.timeoutMs = typeof options.timeoutMs === 'number' ? options.timeoutMs : 3000;

      this.rewardedAdInstance = null;
      this.busy = false;
      this.currentContext = null;
      this.adTimeoutTimer = null;
      this.lastInterstitialAt = 0;
    }

    init() {
      if (!this.isWeChat) return;
      const defaultUnitId = this.adUnitIdMap.default || 'adunit-thirdstar-reward';
      this.rewardedAdInstance = this.wxEnv.createRewardedVideoAd({
        adUnitId: defaultUnitId,
        multitask: false
      });
      if (this.rewardedAdInstance && typeof this.rewardedAdInstance.onError === 'function') {
        this.rewardedAdInstance.onError((err) => this._handleAdError(err));
      }
      if (this.rewardedAdInstance && typeof this.rewardedAdInstance.onClose === 'function') {
        this.rewardedAdInstance.onClose((res) => this._handleAdClose(res));
      }
    }

    _readStorage(key) {
      if (!this.storage) return null;
      try { return this.storage.getItem(key); } catch (_) { return null; }
    }

    _writeStorage(key, val) {
      if (!this.storage) return;
      try { this.storage.setItem(key, String(val)); } catch (_) {}
    }

    _consumeDailyFallbackQuota() {
      const today = getBjtDate(this.nowFn());
      const key = `fallback_ad_quota_${today}`;
      if (!this._readStorage(key)) {
        this._writeStorage(key, '1');
        return true;
      }
      return false;
    }

    async showRewardAd(placement, contextMeta = {}) {
      if (this.busy) {
        return { success: false, reason: 'BUSY', rewarded: false };
      }
      this.busy = true;
      const startedAt = this.nowFn();

      this.onEventTrack('ad_click', Object.assign({ placement }, contextMeta));

      return new Promise((resolve) => {
        this.currentContext = { placement, resolve, startedAt };

        if (!this.isWeChat) {
          setTimeout(() => {
            const adToken = createAdToken(placement);
            this.onEventTrack('ad_complete', {
              placement,
              duration_watched: this.mockDelayMs,
              mock: true
            });
            this.busy = false;
            this.currentContext = null;
            resolve({
              success: true,
              reason: 'OK_MOCK',
              rewarded: true,
              adToken
            });
          }, Math.max(0, this.mockDelayMs));
          return;
        }

        if (!this.rewardedAdInstance) {
          this.init();
        }
        if (!this.rewardedAdInstance) {
          this._fallbackWarmHearted({ errCode: 1004, errMsg: 'NO_AD_INSTANCE' });
          return;
        }

        this.adTimeoutTimer = setTimeout(() => {
          this._fallbackWarmHearted({ errCode: -1, errMsg: 'TIMEOUT' });
        }, this.timeoutMs);

        Promise.resolve()
          .then(() => this.rewardedAdInstance.load())
          .then(() => {
            clearTimeout(this.adTimeoutTimer);
            return this.rewardedAdInstance.show();
          })
          .catch((loadErr) => {
            clearTimeout(this.adTimeoutTimer);
            this._fallbackWarmHearted(loadErr || { errCode: 1004, errMsg: 'LOAD_FAILED' });
          });
      });
    }

    _fallbackWarmHearted(err) {
      if (!this.currentContext) return;
      const ctx = this.currentContext;
      this.currentContext = null;
      this.busy = false;

      const errorCode = err && err.errCode != null ? err.errCode : 1004;
      const errorMsg = (err && err.errMsg) || 'LOAD_FAILED';
      const canWarmHeart = this._consumeDailyFallbackQuota();

      this.onEventTrack('ad_load_fail', {
        placement: ctx.placement,
        error_code: errorCode,
        error_msg: errorMsg,
        fallback_granted: canWarmHeart
      });

      if (canWarmHeart) {
        const toast = '一片浮云暂时遮住了星光，小胖星决定这次直接送给你啦～';
        if (this.wxEnv && typeof this.wxEnv.showToast === 'function') {
          this.wxEnv.showToast({ title: toast, icon: 'none', duration: 2400 });
        }
        ctx.resolve({
          success: true,
          reason: 'FALLBACK_WARM_HEARTED',
          rewarded: true,
          adToken: createAdToken(ctx.placement),
          toast
        });
      } else {
        const toast = '星光正在积蓄能量，请稍后再试';
        ctx.resolve({
          success: false,
          reason: 'NO_FILL_EXHAUSTED',
          rewarded: false,
          toast
        });
      }
    }

    _handleAdClose(res) {
      clearTimeout(this.adTimeoutTimer);
      const ctx = this.currentContext;
      this.currentContext = null;
      this.busy = false;
      if (!ctx) return;

      if (res && res.isEnded) {
        const watched = Math.max(0, this.nowFn() - ctx.startedAt);
        this.onEventTrack('ad_complete', {
          placement: ctx.placement,
          duration_watched: watched
        });
        ctx.resolve({
          success: true,
          reason: 'WATCH_COMPLETE',
          rewarded: true,
          adToken: createAdToken(ctx.placement)
        });
      } else {
        ctx.resolve({
          success: false,
          reason: 'SKIPPED_BY_USER',
          rewarded: false,
          toast: '需要完整看完全部星图指引，星光才会显现哦'
        });
      }
    }

    _handleAdError(err) {
      clearTimeout(this.adTimeoutTimer);
      if (this.currentContext) {
        this._fallbackWarmHearted(err || { errCode: 1004, errMsg: 'WX_AD_ERROR' });
      }
    }

    maybeShowInterstitial(opts = {}) {
      const totalGamesPlayed = Number(opts.totalGamesPlayed) || 0;
      const isFirstDay = Boolean(opts.isFirstDay);
      const now = typeof opts.now === 'number' ? opts.now : this.nowFn();

      if (isFirstDay || totalGamesPlayed < 3) {
        return { shown: false, reason: 'NEW_USER_PROTECTED' };
      }
      if (this.lastInterstitialAt > 0 && now - this.lastInterstitialAt < 180000) {
        return { shown: false, reason: 'COOLDOWN_ACTIVE' };
      }

      const today = getBjtDate(now);
      const countKey = `interstitial_count_${today}`;
      const todayCount = Number(this._readStorage(countKey)) || 0;
      if (todayCount >= 5) {
        return { shown: false, reason: 'DAILY_CAP_REACHED' };
      }

      this.lastInterstitialAt = now;
      this._writeStorage(countKey, todayCount + 1);

      if (this.isWeChat && this.wxEnv && typeof this.wxEnv.createInterstitialAd === 'function' && this.adUnitIdMap.interstitial) {
        try {
          const ad = this.wxEnv.createInterstitialAd({ adUnitId: this.adUnitIdMap.interstitial });
          ad.show().catch(function () {});
        } catch (_) {}
      }

      return { shown: true, reason: 'SHOWN' };
    }
  }

  return {
    AD_PLACEMENTS,
    AdManager
  };
});
