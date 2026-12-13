'use strict';

/**
 * Quiet Celestial Typography System for The Third Star (v4 - Deep-Sea Starry Night).
 * Pairs editorial Songti/serif display titles with airy light-weight sans body text
 * so every screen breathes naturally against the watercolor night sky.
 */
const DEFAULT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
const SERIF_STACK = '"Songti SC", "STSong", "Noto Serif SC", "Source Han Serif SC", "PingFang SC", serif';
const HAND_STACK = '"PingFang SC", "Hiragino Sans GB", "STYuanti-SC", "YouYuan", "Microsoft YaHei UI", sans-serif';

let loadedFamily = null;
let initAttempted = false;

function init(wxEnv, fontPath) {
  if (initAttempted) return loadedFamily;
  initAttempted = true;
  if (!wxEnv || typeof wxEnv.loadFont !== 'function' || !fontPath) {
    return null;
  }
  try {
    const fam = wxEnv.loadFont(fontPath);
    if (typeof fam === 'string' && fam.trim()) {
      loadedFamily = fam.trim();
      return loadedFamily;
    }
  } catch (_) {}
  return null;
}

function getFamily(variant = 'ui') {
  const base = variant === 'serif'
    ? SERIF_STACK
    : (variant === 'hand' ? HAND_STACK : DEFAULT_STACK);
  if (loadedFamily && variant !== 'serif') {
    return `"${loadedFamily}", ${base}`;
  }
  return base;
}

function font(sizePx, weight = 400, variant = 'ui') {
  const sz = Math.max(9, Number(sizePx) || 14);
  const w = weight === 'bold'
    ? 600
    : (weight === 'medium' ? 500 : (weight === 'light' ? 300 : (Number(weight) || 400)));
  return `${w} ${sz}px ${getFamily(variant)}`;
}

module.exports = {
  DEFAULT_STACK,
  SERIF_STACK,
  HAND_STACK,
  init,
  getFamily,
  font
};
