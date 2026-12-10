'use strict';

// 情绪价值层:AI 微气泡、星夜流星、当日星语。纯逻辑,不依赖画布,便于测试。

const AI_LINES = {
  open: ['一起画张星图吧', '今天手感不错哦', '慢慢画，不着急'],
  steal: ['哇，这步好妙！', '哎呀被抢先了', '这一手真漂亮'],
  tight: ['最后几步好紧张', '胜负就在一线间'],
  aiWin: ['险胜一筹！', '承让啦~'],
  aiLose: ['甘拜下风啦~', '这局你更胜一筹']
};

const BUBBLE_FADE_IN_MS = 300;
const BUBBLE_HOLD_MS = 2200;
const BUBBLE_FADE_OUT_MS = 400;
const BUBBLE_COOLDOWN_TURNS = 3;      // 相邻两次(非开局/终局)气泡至少间隔的回合数
const FORCE_KINDS = new Set(['open', 'aiWin', 'aiLose']);

function pickLine(kind, seed) {
  const pool = AI_LINES[kind] || [];
  if (!pool.length) return '';
  return pool[Math.abs(Math.floor(Number(seed) || 0)) % pool.length];
}

function createAiChatter() {
  const s = { text: '', start: 0, turns: 0, lastTurn: -99, tightDone: false, seed: 0, said: 0 };
  const total = BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS + BUBBLE_FADE_OUT_MS;
  return {
    reset(seed) {
      s.text = ''; s.start = 0; s.turns = 0; s.lastTurn = -99; s.tightDone = false;
      s.seed = Math.abs(Math.floor(Number(seed) || 0)); s.said = 0;
    },
    nextTurn() { s.turns++; },
    // 返回是否真的触发。open / 终局可无视冷却;其余需间隔 BUBBLE_COOLDOWN_TURNS 回合且当前无气泡
    say(kind, now, delayMs = 0) {
      if (kind === 'tight') {
        if (s.tightDone) return false;
      }
      const force = FORCE_KINDS.has(kind);
      if (!force) {
        if (s.turns - s.lastTurn < BUBBLE_COOLDOWN_TURNS) return false;
        if (s.text && now < s.start + total) return false;
      }
      const text = pickLine(kind, s.seed + s.said);
      if (!text) return false;
      if (kind === 'tight') s.tightDone = true;
      s.text = text;
      s.start = now + delayMs;
      s.lastTurn = s.turns;
      s.said++;
      return true;
    },
    // 当前应显示的气泡 { text, alpha } 或 null
    active(now) {
      if (!s.text) return null;
      const t = now - s.start;
      if (t < 0 || t >= total) return null;
      let alpha = 1;
      if (t < BUBBLE_FADE_IN_MS) alpha = t / BUBBLE_FADE_IN_MS;
      else if (t > BUBBLE_FADE_IN_MS + BUBBLE_HOLD_MS) alpha = 1 - (t - BUBBLE_FADE_IN_MS - BUBBLE_HOLD_MS) / BUBBLE_FADE_OUT_MS;
      return { text: s.text, alpha: Math.max(0, Math.min(1, alpha)) };
    }
  };
}

// 流星调度:每 15~22 秒一道,持续 700ms
const METEOR_MIN_GAP_MS = 15000;
const METEOR_MAX_GAP_MS = 22000;
const METEOR_LIFE_MS = 700;

function createMeteorScheduler(rand = Math.random) {
  let nextAt = 0;
  let meteor = null;
  const gap = () => METEOR_MIN_GAP_MS + rand() * (METEOR_MAX_GAP_MS - METEOR_MIN_GAP_MS);
  return {
    reset(now) { meteor = null; nextAt = now + 4000 + rand() * 6000; },
    // 返回当前流星 { born, r1, r2 } (r1/r2 为 0~1 随机量,由调用方映射到屏幕) 或 null
    update(now) {
      if (meteor && now - meteor.born >= METEOR_LIFE_MS) meteor = null;
      if (!meteor && now >= nextAt) {
        meteor = { born: now, r1: rand(), r2: rand() };
        nextAt = now + gap();
      }
      return meteor;
    },
    lifeMs: METEOR_LIFE_MS
  };
}

// 当日星语(12~16 字)
const WHISPERS = {
  couple: ['两颗星的轨迹，今晚恰好温柔交汇', '你我共绘一片星光，刚刚好'],
  versus: ['星夜棋逢对手，一笔一划皆星光', '险胜一线，星光仍照亮彼此'],
  soloDone: ['微风与暖纸，今夜点亮 {N} 处星域', '一笔一画，今夜点亮 {N} 处星域'],
  soloStreak: '静心连星，已连续点亮 {M} 场星夜'
};

function pickStarWhisper(o = {}) {
  const seed = Math.abs(Math.floor(Number(o.seed) || 0));
  const mode = o.resMode || 'solo';
  if (mode === 'couple') return WHISPERS.couple[seed % WHISPERS.couple.length];
  if (mode === 'versus') {
    const close = o.won && Number.isFinite(o.margin) && o.margin <= 1;
    return close ? WHISPERS.versus[1] : WHISPERS.versus[0];
  }
  const n = Math.max(1, Math.floor(Number(o.triCount) || 0));
  const m = Math.floor(Number(o.streakNum) || 0);
  if (o.isStreak && m >= 2) return WHISPERS.soloStreak.replace('{M}', String(m));
  return WHISPERS.soloDone[seed % WHISPERS.soloDone.length].replace('{N}', String(n));
}

// 带字距的居中文本(调用方负责设置 font / fillStyle / baseline)
function drawSpacedText(ctx, text, cx, y, spacing = 1) {
  const chars = Array.from(String(text || ''));
  if (!chars.length) return;
  const widths = chars.map((ch) => ctx.measureText(ch).width);
  const total = widths.reduce((a, b) => a + b, 0) + spacing * (chars.length - 1);
  const prevAlign = ctx.textAlign;
  ctx.textAlign = 'left';
  let x = cx - total / 2;
  for (let i = 0; i < chars.length; i++) {
    ctx.fillText(chars[i], x, y);
    x += widths[i] + spacing;
  }
  ctx.textAlign = prevAlign;
}

function hashString(str) {
  let h = 2166136261;
  const s = String(str || '');
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

module.exports = {
  AI_LINES,
  BUBBLE_COOLDOWN_TURNS,
  BUBBLE_HOLD_MS,
  METEOR_MIN_GAP_MS,
  METEOR_MAX_GAP_MS,
  METEOR_LIFE_MS,
  WHISPERS,
  createAiChatter,
  createMeteorScheduler,
  pickLine,
  pickStarWhisper,
  drawSpacedText,
  hashString
};
