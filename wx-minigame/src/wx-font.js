'use strict';

/**
 * Unified Young Minimalist Hand-Drawn Typography for The Third Star (v3).
 * Supports wx.loadFont() when a custom font file is bundled, with a clean,
 * light, minimalist fallback font stack across iOS / Android / DevTools / Node.
 */
const DEFAULT_STACK = '"PingFang SC", "Hiragino Sans GB", "Microsoft YaHei UI", "Microsoft YaHei", sans-serif';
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
  const base = variant === 'hand' ? HAND_STACK : DEFAULT_STACK;
  if (loadedFamily) {
    return `"${loadedFamily}", ${base}`;
  }
  return base;
}

function font(sizePx, weight = 400, variant = 'ui') {
  const sz = Math.max(9, Number(sizePx) || 14);
  const w = weight === 'bold' ? 600 : (weight === 'light' ? 300 : (Number(weight) || 400));
  return `${w} ${sz}px ${getFamily(variant)}`;
}

module.exports = {
  DEFAULT_STACK,
  HAND_STACK,
  init,
  getFamily,
  font
};
