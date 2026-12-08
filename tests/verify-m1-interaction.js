'use strict';

const assert = require('node:assert/strict');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');
const Engine = require('../wx-minigame/shared/engine.js');
const RealRenderer = require('../wx-minigame/shared/watercolor-renderer.js');

function createMockCtx() {
  return {
    fillStyle: '#000',
    strokeStyle: '#000',
    lineWidth: 1,
    lineCap: 'round',
    lineJoin: 'round',
    globalAlpha: 1,
    font: '12px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    save() {},
    restore() {},
    beginPath() {},
    closePath() {},
    moveTo() {},
    lineTo() {},
    quadraticCurveTo() {},
    bezierCurveTo() {},
    arc() {},
    ellipse() {},
    rect() {},
    roundRect() {},
    clip() {},
    fill() {},
    stroke() {},
    fillRect() {},
    strokeRect() {},
    clearRect() {},
    drawImage() {},
    translate() {},
    scale() {},
    rotate() {},
    setTransform() {},
    setLineDash() {},
    fillText() {},
    measureText(txt) { return { width: String(txt || '').length * 10 }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; }
  };
}

function createMockWxEnv() {
  const store = new Map();
  const ad = {
    _onClose: null,
    onLoad() {},
    onError() {},
    onClose(cb) { this._onClose = cb; },
    load() { return Promise.resolve(); },
    show() {
      setTimeout(() => { if (this._onClose) this._onClose({ isEnded: true }); }, 10);
      return Promise.resolve();
    }
  };
  return {
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
    getMenuButtonBoundingClientRect: () => ({ top: 24, bottom: 56, height: 32, left: 278, width: 87 }),
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, String(v)); },
    removeStorageSync: (k) => { store.delete(k); },
    createRewardedVideoAd: () => ad,
    vibrateShort: () => {},
    onTouchStart: () => {},
    onTouchMove: () => {},
    onTouchEnd: () => {},
    onHide: () => {},
    onShow: () => {},
    offHide: () => {},
    offShow: () => {},
    showShareMenu: () => {},
    onShareAppMessage: () => {}
  };
}

async function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findRegion(regions, id) {
  const r = regions.find((x) => x.id === id);
  assert.ok(r, `未找到热区: ${id}`);
  return r;
}

function starToScreen(app, star) {
  const rect = app.getBoardRect();
  const vp = Engine.computeViewportTransform(rect.w, rect.h);
  const pt = Engine.logicalToScreen(star.x, star.y, vp);
  return { x: rect.x + pt.x, y: rect.y + pt.y };
}

async function main() {
  const drawnTriangles = [];
  const spyRenderer = Object.assign({}, RealRenderer, {
    drawWatercolorTriangle(ctx, A, B, C, rgb, progress, isNight, seed, washImg) {
      drawnTriangles.push({ A, B, C, rgb, progress, isNight, seed });
      return RealRenderer.drawWatercolorTriangle(ctx, A, B, C, rgb, progress, isNight, seed, washImg);
    }
  });

  // 模拟后台 startStreak 延迟 120ms 返回，验证 pendingInitPromise 不会卡死或覆盖摇步数
  const mockTransport = {
    async wxLogin() { return { userId: 'u_m1', user: { nickname: '测试星旅人' } }; },
    async fetchProfile() { return { user: { nickname: '测试星旅人' } }; },
    async fetchDailyPuzzle() { return null; },
    async fetchLeaderboard() { return { top: [], me: { rank: -1, bestScore: 0, totalPlayers: 0 }, nextRival: null }; },
    async startStreak() {
      await wait(120);
      return {
        ok: true,
        data: { runId: 'run_m1', stageNum: 1, seed: 20261208, totalScore: 0, rerolledInStage: 0, revivedInStage: 0 }
      };
    },
    async saveStreakSnapshot() { return { ok: true }; }
  };

  const canvas = { width: 375, height: 812, getContext: () => createMockCtx() };
  const app = createWeChatApp({
    wxEnv: createMockWxEnv(),
    canvas,
    config: { API_BASE_URL: '', ENABLE_WX_LOGIN: false, AD_UNIT_IDS: { default: 'adunit-test-m1' } },
    modules: {
      Renderer: spyRenderer,
      createWxTransport: () => mockTransport
    }
  });

  try {
    // 1. 开始连胜（此时 pendingInitPromise 正在飞行中）
    const initP = app.startStreakMatch({ restart: true });
    const st = app.getDebugState();
    assert.equal(st.screen, 'game', '应已进入对局界面');
    assert.equal(st.mode, 'streak', '应为连胜模式');
    assert.ok(st.pendingInitPromise, '后台初始化应处于 pending 状态');

    // 校验顶部与底部热区尺寸 (>=48x48) 及不重叠
    const regions = app.getHitRegions();
    const rBack = findRegion(regions, 'game_back');
    const rSound = findRegion(regions, 'game_sound');
    const rTheme = findRegion(regions, 'game_theme');
    const rRewind = findRegion(regions, 'game_rewind');
    const rHint = findRegion(regions, 'game_hint');
    const rOrb = findRegion(regions, 'game_orb');
    const rOrbLabel = findRegion(regions, 'game_orb_label');

    for (const r of [rBack, rSound, rTheme, rRewind, rHint]) {
      assert.ok(r.w >= 48 && r.h >= 48, `热区 ${r.id} 尺寸 ${r.w}x${r.h} 小于 48x48`);
    }
    assert.ok(rOrb.r * 2 >= 48, `圆骰子热区直径 ${rOrb.r * 2} 小于 48`);
    assert.ok(rSound.x + rSound.w <= rTheme.x + 1e-6, '顶部暂停与月亮热区不得重叠');

    // 测试点击顶部月亮按钮与暂停按钮的视觉中心
    const soundCenterX = 375 - 34 - 36;
    const themeCenterX = 375 - 34;
    const utilCenterY = rSound.y + rSound.h / 2;
    assert.ok(soundCenterX >= rSound.x && soundCenterX <= rSound.x + rSound.w, '暂停图标中心须落在 game_sound 热区内');
    assert.ok(themeCenterX >= rTheme.x && themeCenterX <= rTheme.x + rTheme.w, '月亮图标中心须落在 game_theme 热区内');

    // 2. 在 pendingInitPromise 未完成时点击“摇出步数”
    assert.equal(st.engineState.phase, 'roll', '初始阶段应为 roll');
    app.tapAt(rOrb.cx, rOrb.cy);
    assert.equal(st.engineState.phase, 'draw', '点击摇出步数后应立即进入 draw 阶段，不被 pendingInitPromise 卡死');
    assert.ok(st.engineState.stepsLeft >= 1, '摇出步数后 stepsLeft 应 >= 1');

    // 等待后台 startStreak 返回，验证不会重置掉已摇出的 draw 状态
    await initP;
    assert.equal(st.pendingInitPromise, null, '初始化完成后 pendingInitPromise 应清理为 null');
    assert.equal(st.engineState.phase, 'draw', '后台初始化返回后不得覆盖已摇出的 draw 状态');

    // 同时验证点击“摇出步数”文字标签热区在 roll 阶段也有效（先保留测试对象结构）
    assert.ok(rOrbLabel.w >= 48, '摇出步数标签热区宽度应合理');

    // 3. 验证选中星 A 后点击不可连的星 B，若 B 自身有合法连线，平滑切换到 B
    const es = st.engineState;
    let pairInvalid = null;
    for (let a = 0; a < es.stars.length && !pairInvalid; a++) {
      for (let b = 0; b < es.stars.length && !pairInvalid; b++) {
        if (a === b) continue;
        if (!Engine.isValidEdge(es, a, b)) {
          const bHasValid = es.stars.some((s) => s.id !== b && Engine.isValidEdge(es, b, s.id));
          if (bHasValid) pairInvalid = [a, b];
        }
      }
    }
    if (pairInvalid) {
      const [a, b] = pairInvalid;
      const pA = starToScreen(app, es.stars[a]);
      const pB = starToScreen(app, es.stars[b]);
      app.tapAt(pA.x, pA.y);
      assert.equal(st.selectedStar, a, '应选中星 A');
      app.tapAt(pB.x, pB.y);
      assert.equal(st.selectedStar, b, '点到不可连但自身可连的星 B 时应平滑切换选中到 B');
      // 取消选中
      app.tapAt(pB.x, pB.y);
      assert.equal(st.selectedStar, null, '再次点击星 B 应取消选中');
    }

    // 4. 选星连线 → 成三角 → 验证 drawWatercolorTriangle 立即渲染不漏画
    // 找一个可闭合的空心三角形 (i, j, k)
    let triTriple = null;
    for (let i = 0; i < es.stars.length && !triTriple; i++) {
      for (let j = i + 1; j < es.stars.length && !triTriple; j++) {
        if (!Engine.isValidEdge(es, i, j)) continue;
        for (let k = j + 1; k < es.stars.length && !triTriple; k++) {
          if (!Engine.isValidEdge(es, i, k) || !Engine.isValidEdge(es, j, k)) continue;
          const simEdges = es.edges.concat([{ a: i, b: j }, { a: i, b: k }]);
          if (Engine.findNewTriangles(es, j, k, simEdges).length > 0) {
            triTriple = [i, j, k];
          }
        }
      }
    }
    assert.ok(triTriple, '当前棋盘应至少存在一组可围成的空心三角形');
    const [t0, t1, t2] = triTriple;
    const edgesToDraw = [[t0, t1], [t0, t2], [t1, t2]];

    for (const [u, v] of edgesToDraw) {
      // 确保处于我方 draw 阶段（若回合切走，直接推进到我方 roll 并摇步数）
      if (st.engineState.turn !== 1) {
        st.engineState.turn = 1;
        st.engineState.phase = 'roll';
      }
      if (st.engineState.phase === 'roll') {
        const curOrb = findRegion(app.getHitRegions(), 'game_orb');
        app.tapAt(curOrb.cx, curOrb.cy);
      }
      assert.equal(st.engineState.phase, 'draw', '连线前应处于 draw 阶段');
      const pU = starToScreen(app, st.engineState.stars[u]);
      const pV = starToScreen(app, st.engineState.stars[v]);
      app.tapAt(pU.x, pU.y);
      assert.equal(st.selectedStar, u, `应选中星 ${u}`);
      app.tapAt(pV.x, pV.y);
    }

    assert.ok(st.engineState.triangles.length >= 1, '完成三条边后应至少闭合 1 个三角形');

    // 立即在同一毫秒渲染，验证每个已闭合三角形都调用了 drawWatercolorTriangle 且 progress > 0.005
    drawnTriangles.length = 0;
    app.renderFrame(Date.now());
    assert.equal(
      drawnTriangles.length,
      st.engineState.triangles.length,
      'es.triangles 中的每个已闭合三角形都必须调用 drawWatercolorTriangle，不能漏画'
    );
    for (const call of drawnTriangles) {
      assert.ok(call.progress >= 0.1, `水彩三角形首帧 progress=${call.progress} 过小，可能导致被提前 return 漏画`);
    }

    // 5. 点击“灵感星光”与“星光回溯”
    if (st.engineState.turn !== 1) {
      st.engineState.turn = 1;
      st.engineState.phase = 'roll';
    }
    if (st.engineState.phase === 'roll') {
      const curOrb = findRegion(app.getHitRegions(), 'game_orb');
      app.tapAt(curOrb.cx, curOrb.cy);
    }
    const hintsBefore = st.hintsLeft;
    const hintReg = findRegion(app.getHitRegions(), 'game_hint');
    app.tapAt(hintReg.x + hintReg.w / 2, hintReg.y + hintReg.h / 2);
    await wait(40);
    assert.equal(st.hintsLeft, hintsBefore - 1, '点击灵感星光后 hintsLeft 应减 1');
    assert.ok(st.hintEdge && Number.isInteger(st.hintEdge.a), '点击灵感星光后应标出推荐连线 hintEdge');

    // 确认有回溯检查点后点击“星光回溯”
    assert.ok(st.engineState._rewindCheckpoint, '连线后应存在回溯检查点');
    const rewindReg = findRegion(app.getHitRegions(), 'game_rewind');
    app.tapAt(rewindReg.x + rewindReg.w / 2, rewindReg.y + rewindReg.h / 2);
    await wait(40);
    assert.equal(st.engineState.rewindsUsed, 1, '点击星光回溯后 rewindsUsed 应为 1');

    // 6. 点击顶部返回按钮回到首页
    const backReg = findRegion(app.getHitRegions(), 'game_back');
    app.tapAt(backReg.x + backReg.w / 2, backReg.y + backReg.h / 2);
    assert.equal(st.screen, 'home', '点击顶部返回按钮后应回到首页');

    console.log('✅ M1 交互底座验证全部通过：开始连胜 → 摇步数(含 pendingInitPromise 并发) → 选星平滑切换/连线 → 成三角水彩渲染 → 灵感星光 → 星光回溯 → 返回首页');
  } finally {
    app.destroy();
  }
}

main().catch((err) => {
  console.error('❌ M1 验证失败:', err);
  process.exitCode = 1;
});
