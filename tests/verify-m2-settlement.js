'use strict';

const assert = require('node:assert/strict');
const { createWeChatApp } = require('../wx-minigame/src/wx-app.js');
const StreakConfig = require('../wx-minigame/shared/streak-config.js');
const Engine = require('../wx-minigame/shared/engine.js');
const RealRenderer = require('../wx-minigame/shared/watercolor-renderer.js');

function createMockCtx(texts) {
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
    fillText(t) { texts.push(String(t)); },
    measureText(t) { return { width: String(t || '').length * 10 }; },
    createRadialGradient() { return { addColorStop() {} }; },
    createLinearGradient() { return { addColorStop() {} }; }
  };
}

function wait(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function main() {
  // 1. 验证 4 个阶段的绘本角色对手与胜/负留话
  const stagesExpected = [
    [1, '爱打盹的小猫头鹰'],
    [2, '爱打盹的小猫头鹰'],
    [3, '迷路的小狐狸'],
    [4, '迷路的小狐狸'],
    [5, '守灯塔的老人'],
    [7, '守灯塔的老人'],
    [8, '云端织星猫'],
    [12, '云端织星猫']
  ];
  for (const [stg, expectedName] of stagesExpected) {
    const wq = StreakConfig.formatRivalQuote(stg, true, 123);
    const lq = StreakConfig.formatRivalQuote(stg, false, 123);
    assert.equal(wq.name, expectedName, `第 ${stg} 局对手名不匹配`);
    assert.equal(lq.name, expectedName, `第 ${stg} 局失败对手名不匹配`);
    assert.notEqual(wq.quote, lq.quote, `第 ${stg} 局胜/负留话应区分`);
  }
  assert.match(StreakConfig.formatConstellationTitle(2026), /^《今夜 · .+》$/);

  // 2. 端到端验证：打完一局 → 450ms 停顿 → 观星明信片滑出 → 真实星图微缩绘制 + 成就邮戳 + 音效/震动 + 进度条
  const store = new Map();
  let stampAudioCount = 0;
  let vibrateCount = 0;
  const texts = [];
  let miniTriDrawCount = 0;

  const spyRenderer = Object.assign({}, RealRenderer, {
    drawWatercolorTriangle(ctx, A, B, C, rgb, progress, isNight, seed, washImg) {
      miniTriDrawCount++;
      return RealRenderer.drawWatercolorTriangle(ctx, A, B, C, rgb, progress, isNight, seed, washImg);
    }
  });

  const mockWxEnv = {
    getSystemInfoSync: () => ({ windowWidth: 375, windowHeight: 812, pixelRatio: 2 }),
    getMenuButtonBoundingClientRect: () => ({ top: 24, bottom: 56, height: 32, left: 278, width: 87 }),
    getStorageSync: (k) => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, String(v)); },
    removeStorageSync: (k) => { store.delete(k); },
    vibrateShort: () => { vibrateCount++; },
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

  const mockAudio = {
    enabled: true,
    select() {},
    line() {},
    claim() {},
    assimilate() {},
    cancel() {},
    finish() {},
    stamp() { stampAudioCount++; }
  };

  const mockTransport = {
    async startStreak() {
      return { ok: true, data: { runId: 'run_m2', stageNum: 3, seed: 20261208, totalScore: 900, rerolledInStage: 0, revivedInStage: 0 } };
    },
    async settleStreak() {
      return {
        ok: true,
        data: {
          runId: 'run_m2',
          verifiedScore: 1400,
          totalScore: 2300,
          earnedStardust: 3,
          nextStageNum: 4,
          nextSeed: 99999,
          collection: { stardust: 5, litByTheme: { spring_kite: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] }, selectedTheme: 'spring_kite', skinTrials: {} }
        }
      };
    },
    async fetchLeaderboard() { return { top: [], me: { rank: -1, bestScore: 0, totalPlayers: 0 }, nextRival: null }; },
    async fetchProfile() { return null; }
  };

  const canvas = { width: 375, height: 812, getContext: () => createMockCtx(texts) };
  const app = createWeChatApp({
    wxEnv: mockWxEnv,
    canvas,
    config: { API_BASE_URL: '', ENABLE_WX_LOGIN: false },
    modules: {
      Renderer: spyRenderer,
      createWxAudio: () => mockAudio,
      createWxTransport: () => mockTransport
    }
  });

  try {
    await app.startStreakMatch({ restart: true });
    const st = app.getDebugState();
    st.matchHighlights = { maxComboInMove: 2, maxAssimilateInMove: 1 };

    // 模拟至少连成 1 个三角形并完成对局，由玩家最后一步落笔触发 onMatchEnded
    const es = st.engineState;
    es.turn = 1;
    es.phase = 'draw';
    es.stepsLeft = 1;
    const moves = Engine.getAllValidMoves(es);
    assert.ok(moves.length >= 1);
    // 填满直到只剩最后一步或直接走完所有合法步，验证最后一步落笔后 450ms 停顿
    while (es.phase !== 'ended') {
      if (es.phase === 'roll') {
        Engine.applyAction(es, { type: 'roll', seat: es.turn });
      }
      const mvs = Engine.getAllValidMoves(es);
      if (!mvs.length) {
        Engine.finalizeMatch(es);
        break;
      }
      if (mvs.length === 1) {
        // 让最后一步通过玩家点击落子触发 onMatchEnded
        es.turn = 1;
        es.phase = 'draw';
        es.stepsLeft = 1;
        es.scores[1] = Math.max(es.scores[1] || 0, (es.scores[2] || 0) + 3);
        const [u, v] = mvs[0];
        app.tapBoardStar(u);
        app.tapBoardStar(v);
        break;
      }
      Engine.applyAction(es, { type: 'edge', seat: es.turn, a: mvs[0][0], b: mvs[0][1] });
    }

    // 刚结束时应处于 450ms 停顿期，尚未弹出 result modal
    assert.equal(st.engineState.phase, 'ended', '对局应已结束');
    assert.equal(st.modal, null, '450ms 停顿期间不应立刻弹出结算明信片');
    // 在停顿期渲染一帧（验证孤立星点淡出路径无报错）
    app.renderFrame(Date.now());

    // 等待 450ms 停顿 + 180ms 邮戳盖章
    await wait(700);
    assert.equal(st.modal, 'result', '停顿 450ms 后应弹出观星明信片');
    assert.ok(st.resultInfo.constellationTitle.startsWith('《今夜 · '), '应生成诗意星图名');
    assert.match(st.resultInfo.highlightText, /高光：一笔同化 1 处星域/);
    assert.equal(st.resultInfo.rivalName, '迷路的小狐狸', '第 3 局应为迷路的小狐狸');
    assert.ok(st.resultInfo.achievementStamp, '应触发新达成成就纪念邮戳');
    assert.ok(stampAudioCount >= 1, '新成就邮戳应触发 audio.stamp()');
    assert.ok(vibrateCount >= 1, '新成就邮戳应触发轻震动');

    // 验证明信片渲染：真实水彩微缩作品 + 进度条 12/24 + 星尘飞入跳字
    texts.length = 0;
    miniTriDrawCount = 0;
    st.resultOpenedAt = Date.now() - 320;
    app.renderFrame(Date.now());
    assert.ok(miniTriDrawCount >= st.engineState.triangles.length, '明信片应按等比微缩调用 drawWatercolorTriangle 绘制真实星图');
    assert.ok(texts.some((t) => t.includes('12/24')), '明信片应展示我的星空 12/24 进度条');
    assert.ok(texts.some((t) => t.includes('+3 星尘')), '明信片应展示星尘飞入跳字动效');
    assert.ok(texts.some((t) => t.includes(st.resultInfo.achievementStamp.label)), '明信片右上角应绘制成就纪念邮戳');

    // 验证成就已持久化到 storage
    const saved = JSON.parse(store.get('ts_wx_progress_v2'));
    assert.equal(saved.achievements.first_assimilate_win, true, '成就应持久化到 localStorage');
    assert.equal(saved.achievements.first_double_combo, true, '一笔双响成就应持久化');
    assert.equal(saved.achievements.streak_3, true, '三连星辉成就应持久化');

    console.log('✅ M2 结算仪式感与情绪价值验证全部通过');
  } finally {
    app.destroy();
  }
}

main().catch((err) => {
  console.error('❌ M2 验证失败:', err);
  process.exitCode = 1;
});
