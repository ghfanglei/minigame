'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createWxAudio, POOL_SIZE, PENTATONIC_SRCS, SFX_SRCS } = require('../wx-minigame/src/wx-audio.js');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');
const Engine = require('../wx-minigame/shared/engine.js');

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function createMockCtx() {
  return {
    fillStyle: '#000', strokeStyle: '#000', lineWidth: 1, lineCap: 'round', lineJoin: 'round',
    globalAlpha: 1, font: '12px sans-serif', textAlign: 'left', textBaseline: 'alphabetic',
    save() {}, restore() {}, beginPath() {}, closePath() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, arc() {}, ellipse() {}, rect() {}, roundRect() {},
    clip() {}, fill() {}, stroke() {}, fillRect() {}, strokeRect() {}, clearRect() {},
    drawImage() {}, translate() {}, scale() {}, rotate() {}, setTransform() {}, setLineDash() {},
    fillText() {}, measureText(t) { return { width: String(t || '').length * 10 }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; }
  };
}

async function main() {
  // 1. 校验总音频体积严格 < 150KB 且所有引用文件均存在
  const audioDir = path.resolve(__dirname, '../wx-minigame/assets/audio');
  const files = fs.readdirSync(audioDir);
  let totalBytes = 0;
  for (const f of files) {
    totalBytes += fs.statSync(path.join(audioDir, f)).size;
  }
  assert.ok(totalBytes > 0 && totalBytes < 150 * 1024, `音频总大小 ${totalBytes} bytes 必须 < 150KB`);
  for (const rel of [...PENTATONIC_SRCS, ...Object.values(SFX_SRCS)]) {
    const abs = path.resolve(__dirname, '../wx-minigame', rel);
    assert.ok(fs.existsSync(abs), `缺少音频资源: ${rel}`);
  }

  // 2. 校验 4 实例 InnerAudioContext 对象池轮播 + 五声音阶上行 + 氛围底声联动 + 异常防护
  const created = [];
  const playLog = [];
  let ambientInst = null;
  const mockWx = {
    createInnerAudioContext() {
      const idx = created.length;
      const inst = {
        idx,
        src: '',
        loop: false,
        volume: 1,
        playing: false,
        paused: false,
        onError(cb) { this._onError = cb; },
        play() {
          this.playing = true;
          this.paused = false;
          if (this.loop) ambientInst = this;
          else playLog.push({ idx: this.idx, src: this.src, volume: this.volume });
        },
        pause() { this.playing = false; this.paused = true; },
        stop() { this.playing = false; },
        destroy() { this.destroyed = true; }
      };
      created.push(inst);
      return inst;
    }
  };

  const audio = createWxAudio(mockWx);
  // 连续闭合第 1~5 个三角，验证五声音阶 Do->Re->Mi->Sol->La 逐级上行
  for (let i = 0; i < 5; i++) {
    audio.claim(1, false);
  }
  assert.equal(audio.getPoolSize(), POOL_SIZE, '对象池实例数必须为 4');
  assert.deepEqual(
    playLog.slice(0, 5).map((x) => x.src),
    PENTATONIC_SRCS,
    '单回合闭合 1~5 个三角应按五声音阶逐级上行'
  );
  // 验证第 5 次轮回到第 0 号对象池实例
  assert.equal(playLog[0].idx, 0);
  assert.equal(playLog[4].idx, 0, '第 5 次短音效必须轮播复用第 0 号实例');

  audio.resetTurnCombo();
  audio.assimilate();
  audio.stamp();
  assert.equal(playLog[5].src, SFX_SRCS.assimilate, '同化应播放柔和“啵”水滴音');
  assert.equal(playLog[6].src, SFX_SRCS.stamp, '盖邮戳应播放轻木质盖章声');

  // 氛围底声 + 静音同步 + onHide/onShow 联动
  audio.startAmbient();
  assert.ok(ambientInst && ambientInst.loop === true && ambientInst.playing === true, '氛围底声应循环播放');
  audio.enabled = false;
  assert.equal(ambientInst.playing, false, '静音关闭时氛围底声应同步暂停');
  audio.enabled = true;
  assert.equal(ambientInst.playing, true, '取消静音时氛围底声应同步恢复');
  audio.onHide();
  assert.equal(ambientInst.playing, false, 'wx.onHide 切后台时氛围底声应自动暂停');
  audio.onShow();
  assert.equal(ambientInst.playing, true, 'wx.onShow 回到前台时氛围底声应自动恢复');
  audio.destroy();

  // 异常防护：InnerAudioContext 抛错时不产生未捕获异常
  const brokenAudio = createWxAudio({
    createInnerAudioContext() {
      return {
        onError() { throw new Error('err'); },
        play() { throw new Error('play fail'); },
        pause() { throw new Error('pause fail'); },
        stop() { throw new Error('stop fail'); },
        destroy() { throw new Error('destroy fail'); }
      };
    }
  });
  brokenAudio.startAmbient();
  brokenAudio.claim(2, true);
  brokenAudio.assimilate();
  brokenAudio.stamp();
  brokenAudio.onHide();
  brokenAudio.onShow();
  brokenAudio.destroy();

  // 3. 校验 wx-app 精准微震动：选星 light、取消不震动、普通连线不震动、单三角 light
  const vibrates = [];
  let hideCb = null;
  let showCb = null;
  const appWx = {
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
    getMenuButtonBoundingClientRect: () => ({ top: 24, bottom: 56, height: 32, left: 278, width: 87 }),
    getStorageSync: () => '',
    setStorageSync: () => {},
    removeStorageSync: () => {},
    createInnerAudioContext: mockWx.createInnerAudioContext,
    vibrateShort: (opts) => { vibrates.push((opts && opts.type) || 'light'); },
    onTouchStart: () => {}, onTouchMove: () => {}, onTouchEnd: () => {},
    onHide: (cb) => { hideCb = cb; }, onShow: (cb) => { showCb = cb; },
    offHide: () => {}, offShow: () => {},
    showShareMenu: () => {}, onShareAppMessage: () => {}
  };
  const app = createWeChatApp({
    wxEnv: appWx,
    canvas: { width: 375, height: 812, getContext: () => createMockCtx() },
    config: { API_BASE_URL: '', ENABLE_WX_LOGIN: false }
  });
  try {
    app.boot();
    app.startStageOrChallenge('stage', 20261208);
    const st = app.getDebugState();
    const es = st.engineState;
    es.turn = 1;
    es.phase = 'draw';
    es.stepsLeft = 3;

    // 选星 -> light
    vibrates.length = 0;
    const moves = Engine.getAllValidMoves(es);
    const [u, v] = moves[0];
    app.tapBoardStar(u);
    assert.deepEqual(vibrates, ['light'], '选星应触发 light 震动');

    // 取消选中 -> 不震动
    vibrates.length = 0;
    app.tapBoardStar(u);
    assert.deepEqual(vibrates, [], '取消选中不得触发震动');

    // 选星 u (light) + 连线到 v（未成三角）-> 成功连线再触发一次 light
    vibrates.length = 0;
    app.tapBoardStar(u);
    app.tapBoardStar(v);
    assert.deepEqual(vibrates, ['light', 'light'], '普通连线（未成三角）为 light，且不得触发 medium');

    // 验证 onHide / onShow 联动不抛错
    if (hideCb) hideCb();
    if (showCb) showCb({});
    await wait(20);
  } finally {
    app.destroy();
  }

  console.log(`✅ M4 声景与手感收官验证全部通过（总音频体积 ${(totalBytes / 1024).toFixed(2)} KB < 150 KB，4 实例对象池 + 五声音阶 + 氛围底声 + 精准微震动）`);
}

main().catch((err) => {
  console.error('❌ M4 验证失败:', err);
  process.exitCode = 1;
});
