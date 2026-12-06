/**
 * 第三颗星 · The Third Star — "我的星空" 6 Watercolor Collection Themes & 24-Star Constellations
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarCollection` in browsers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarCollection = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarCollection = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  function buildConstellation(seedOffset, centerBiasY) {
    const stars = [];
    for (let i = 0; i < 24; i++) {
      const ring = i < 8 ? 0.17 : (i < 16 ? 0.28 : 0.39);
      const baseAngle = ((i % 8) / 8) * Math.PI * 2 + (i >= 8 && i < 16 ? 0.22 : 0.08) + seedOffset * 0.35;
      const jitterR = Math.sin(i * 12.7 + seedOffset * 5.3) * 0.035;
      const r = ring + jitterR;
      const x = Math.max(0.11, Math.min(0.89, 0.5 + Math.cos(baseAngle) * r));
      const y = Math.max(0.12, Math.min(0.88, (centerBiasY || 0.5) + Math.sin(baseAngle) * r * 0.88));
      stars.push({
        idx: i,
        x: Number(x.toFixed(3)),
        y: Number(y.toFixed(3))
      });
    }
    const lines = [];
    for (let i = 0; i < 23; i++) {
      lines.push([i, (i + 1) % 24]);
      if (i % 4 === 0 && i + 8 < 24) {
        lines.push([i, i + 8]);
      }
    }
    return { stars, lines };
  }

  const COLLECTION_THEMES = [
    Object.assign({
      id: 'spring_kite',
      title: '春日纸鸢',
      subtitle: '暖黄与嫩绿，微风拂动质感',
      accentHex: '#D9A75A',
      washRgb: '217, 167, 90',
      boardPaperHex: '#FBF7EA',
      nightPaperHex: '#1D252E',
      frameName: '微风纸鸢框'
    }, buildConstellation(1, 0.48)),
    Object.assign({
      id: 'summer_firefly',
      title: '夏夜萤火',
      subtitle: '暗草绿与金色碎屑，带有静谧光点',
      accentHex: '#7B9E87',
      washRgb: '123, 158, 135',
      boardPaperHex: '#F4F7F2',
      nightPaperHex: '#182421',
      frameName: '萤火夏夜框'
    }, buildConstellation(2, 0.5)),
    Object.assign({
      id: 'autumn_wheat',
      title: '秋分麦浪',
      subtitle: '柔和赤陶与麦芽金，丰收温暖质感',
      accentHex: '#D97D64',
      washRgb: '217, 125, 100',
      boardPaperHex: '#FAF3EC',
      nightPaperHex: '#251E22',
      frameName: '麦浪秋分框'
    }, buildConstellation(3, 0.52)),
    Object.assign({
      id: 'winter_hearth',
      title: '冬日暖炉',
      subtitle: '焦糖色与炭灰纸纹，暖炉火苗与红晕',
      accentHex: '#C87E5B',
      washRgb: '200, 126, 91',
      boardPaperHex: '#F7F1EB',
      nightPaperHex: '#221E24',
      frameName: '壁炉暖光框'
    }, buildConstellation(4, 0.5)),
    Object.assign({
      id: 'seaside_beacon',
      title: '海边灯塔',
      subtitle: '天青水蓝与雾白，灯塔微光破晓',
      accentHex: '#7FAAC2',
      washRgb: '127, 170, 194',
      boardPaperHex: '#F3F8FA',
      nightPaperHex: '#17222D',
      frameName: '破晓灯塔框'
    }, buildConstellation(5, 0.47)),
    Object.assign({
      id: 'cloud_cat',
      title: '云端猫星',
      subtitle: '浅丁香紫与棉花糖白，云朵上蜷缩的猫星',
      accentHex: '#9B8EA9',
      washRgb: '155, 142, 169',
      boardPaperHex: '#F8F5FA',
      nightPaperHex: '#201E2C',
      frameName: '云朵猫星框'
    }, buildConstellation(6, 0.5))
  ];

  function getThemeById(id) {
    return COLLECTION_THEMES.find(function (t) { return t.id === id; }) || COLLECTION_THEMES[0];
  }

  function calcStardustFromTriangles(triCount, doubled) {
    const base = Math.floor(Math.max(0, Number(triCount) || 0) / 3);
    return doubled ? base * 2 : base;
  }

  return {
    COLLECTION_THEMES,
    getThemeById,
    calcStardustFromTriangles
  };
});
