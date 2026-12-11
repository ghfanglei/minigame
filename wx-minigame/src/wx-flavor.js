'use strict';

const BUBBLE_COOLDOWN_TURNS = 3;
const BUBBLE_FADE_IN_MS = 300;
const BUBBLE_HOLD_MS = 2200;
const BUBBLE_FADE_OUT_MS = 400;
const BUBBLE_TOTAL_MS = BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS + BUBBLE_FADE_OUT_MS;

const AI_LINES = {
  open: ['一起画张星图吧', '今晚手感不错哦', '慢慢连，不着急'],
  steal: ['哇，这步好妙！', '哎呀被抢先了', '好漂亮的一笔！'],
  tight: ['最后几步好紧张', '好接近呀…'],
  aiLose: ['甘拜下风啦~', '这幅星图真美'],
  aiWin: ['险胜一筹！', '下局再一起绘星']
};

function pickFrom(list, seed) {
  if (!Array.isArray(list) || !list.length) return '';
  const idx = Math.abs(Math.floor(Number(seed) || 0)) % list.length;
  return list[idx];
}

function createAiChatter() {
  let _turnCount = 0;
  let _lastTriggerTurn = -999;
  let _tightUsed = false;
  let _active = null; // { text, startAt, event }

  return {
    reset() {
      _turnCount = 0;
      _lastTriggerTurn = -999;
      _tightUsed = false;
      _active = null;
    },
    onTurnAdvance() {
      _turnCount++;
    },
    trigger(event, now = Date.now(), seed = 0) {
      const pool = AI_LINES[event];
      if (!pool) return null;
      const isBypass = event === 'open' || event === 'aiLose' || event === 'aiWin';
      if (event === 'tight') {
        if (_tightUsed) return null;
      }
      if (!isBypass && (_turnCount - _lastTriggerTurn) < BUBBLE_COOLDOWN_TURNS) {
        return null;
      }
      if (event === 'tight') _tightUsed = true;
      _lastTriggerTurn = _turnCount;
      const text = pickFrom(pool, seed + _turnCount);
      _active = { text, startAt: now, event };
      return _active;
    },
    getRenderState(now = Date.now()) {
      if (!_active) return null;
      const elapsed = now - _active.startAt;
      if (elapsed < 0 || elapsed >= BUBBLE_TOTAL_MS) {
        _active = null;
        return null;
      }
      let alpha = 1;
      if (elapsed < BUBBLE_FADE_IN_MS) {
        alpha = elapsed / BUBBLE_FADE_IN_MS;
      } else if (elapsed > BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS) {
        alpha = 1 - (elapsed - BUBBLE_FADE_IN_MS - BUBBLE_HOLD_MS) / BUBBLE_FADE_OUT_MS;
      }
      return {
        text: _active.text,
        event: _active.event,
        alpha: Math.max(0, Math.min(1, alpha))
      };
    }
  };
}

function createMeteorScheduler(rngFn) {
  const rand = typeof rngFn === 'function' ? rngFn : Math.random;
  let _nextAt = 0;
  let _active = null;

  function scheduleNext(now) {
    const interval = 15000 + Math.floor(rand() * 7000); // 15~22s
    _nextAt = now + interval;
  }

  return {
    reset(now = Date.now()) {
      _active = null;
      scheduleNext(now);
    },
    update(now = Date.now(), viewW = 390, topY = 96) {
      if (_nextAt === 0) scheduleNext(now);
      if (!_active && now >= _nextAt) {
        const startX = viewW * (0.58 + rand() * 0.34);
        const startY = topY + rand() * 44;
        const len = 76 + rand() * 48;
        _active = {
          startAt: now,
          duration: 700,
          x0: startX,
          y0: startY,
          dx: -len * 0.92,
          dy: len * 0.38
        };
        scheduleNext(now + 700);
      }
      if (!_active) return null;
      const t = (now - _active.startAt) / _active.duration;
      if (t >= 1) {
        _active = null;
        return null;
      }
      const alpha = Math.sin(t * Math.PI) * 0.5;
      return {
        x0: _active.x0 + _active.dx * Math.max(0, t - 0.25),
        y0: _active.y0 + _active.dy * Math.max(0, t - 0.25),
        x1: _active.x0 + _active.dx * t,
        y1: _active.y0 + _active.dy * t,
        alpha
      };
    }
  };
}

function pickStarWhisper(info = {}) {
  const mode = info.mode || 'streak';
  const count = Math.max(0, Math.floor(Number(info.myTris || info.starsLit || 0)));
  const streak = Math.max(1, Math.floor(Number(info.streak || 1)));
  const won = Boolean(info.won);
  const diff = Math.abs(Number(info.scoreDiff) || 0);

  if (mode === 'couple') {
    return count >= 6
      ? '两颗星的轨迹，今晚恰好温柔交汇'
      : '并肩落笔的星夜，每颗星都在轻声回应';
  }
  if (mode === 'versus' || mode === 'room') {
    if (diff <= 1) return '险胜一线的星夜，步步皆是心有灵犀';
    return won
      ? '星夜棋逢对手，一笔一划皆星光'
      : '满天星火未歇，下一局再赴星约';
  }
  if (won && streak >= 2) {
    return `静心连星，已连续点亮 ${streak} 场星夜`;
  }
  return `微风与暖纸，今夜点亮 ${count} 处星域`;
}

function drawSpacedText(ctx, text, cx, y, spacing = 1.2) {
  const str = String(text || '');
  if (!str || !ctx) return;
  if (!spacing || typeof ctx.measureText !== 'function') {
    ctx.fillText(str, cx, y);
    return;
  }
  const chars = Array.from(str);
  const widths = chars.map((ch) => (ctx.measureText(ch).width || 10));
  const totalW = widths.reduce((a, b) => a + b, 0) + spacing * Math.max(0, chars.length - 1);
  let x = cx - totalW / 2;
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + spacing;
  }
  ctx.textAlign = prevAlign;
}

function getChapterTint(stageNum) {
  const stage = Math.max(1, Math.floor(Number(stageNum) || 1));
  if (stage <= 2) {
    return { key: 'glimmer', label: '微光', rgba: 'rgba(246, 206, 152, 0.14)', accent: '#C98A4B' };
  }
  if (stage <= 4) {
    return { key: 'starlight', label: '星芒', rgba: 'rgba(146, 198, 204, 0.14)', accent: '#5A959E' };
  }
  if (stage <= 7) {
    return { key: 'star', label: '恒星', rgba: 'rgba(188, 162, 214, 0.14)', accent: '#836AA8' };
  }
  if (stage <= 11) {
    return { key: 'nebula', label: '星云', rgba: 'rgba(132, 154, 206, 0.16)', accent: '#526B9E' };
  }
  return { key: 'cosmos', label: '星海', rgba: 'rgba(104, 134, 192, 0.18)', accent: '#3D568C' };
}

module.exports = {
  BUBBLE_COOLDOWN_TURNS,
  BUBBLE_TOTAL_MS,
  AI_LINES,
  createAiChatter,
  createMeteorScheduler,
  pickStarWhisper,
  drawSpacedText,
  getChapterTint
};
