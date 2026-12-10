'use strict';

const StreakConfig = require('./shared/streak-config.js');
const Engine = require('./shared/engine.js');
const CollectionCatalog = require('./shared/collection-catalog.js');
const Adapter = require('./shared/adapter.js');
const AdManagerModule = require('./shared/ad-manager.js');
const Renderer = require('./shared/watercolor-renderer.js');

const Config = require('./src/config.js');
const { createWxAudio } = require('./src/wx-audio.js');
const { createWxShare, parseLaunchQuery } = require('./src/wx-share.js');
const { createWxTransport } = require('./src/wx-transport.js');
const { createWeChatApp } = require('./src/wx-app.js');

if (typeof wx !== 'undefined' && typeof wx.createCanvas === 'function') {
  if (wx.cloud && typeof wx.cloud.init === 'function') {
    wx.cloud.init({
      env: Config.CLOUD_ENV_ID,
      traceUser: true
    });
  }
  const mainCanvas = wx.createCanvas();
  const app = createWeChatApp({
    wxEnv: wx,
    canvas: mainCanvas,
    config: Config,
    modules: {
      Engine,
      StreakConfig,
      CollectionCatalog,
      Adapter,
      AdManagerModule,
      Renderer,
      createWxAudio,
      createWxShare,
      parseLaunchQuery,
      createWxTransport
    }
  });

  app.boot();

  const raf = typeof requestAnimationFrame === 'function'
    ? requestAnimationFrame
    : (cb) => setTimeout(() => cb(Date.now()), 16);

  function frame(now) {
    try {
      app.renderFrame(typeof now === 'number' ? now : Date.now());
    } catch (err) {
      console.error('[wx-minigame] render error:', err);
    }
    raf(frame);
  }
  raf(frame);
}
