/**
 * 第三颗星 · The Third Star — 6 Real Constellation Collection Scrolls (24 Stars Each)
 * Preserves legacy theme IDs for 100% save compatibility while upgrading every scroll
 * to authentic astronomical constellation silhouettes (major stars + companion starfield).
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

  function buildRealConstellation(majorPts, majorLines, companionPts) {
    const stars = [];
    majorPts.forEach(function (pt, idx) {
      stars.push({
        idx: idx,
        x: Number(pt[0].toFixed(3)),
        y: Number(pt[1].toFixed(3)),
        major: true
      });
    });
    const base = majorPts.length;
    companionPts.forEach(function (pt, i) {
      if (stars.length >= 24) return;
      stars.push({
        idx: base + i,
        x: Number(pt[0].toFixed(3)),
        y: Number(pt[1].toFixed(3)),
        major: false
      });
    });
    // Guarantee exactly 24 stars
    while (stars.length < 24) {
      const k = stars.length;
      const ang = (k / 24) * Math.PI * 2 + 0.4;
      stars.push({
        idx: k,
        x: Number((0.5 + Math.cos(ang) * 0.36).toFixed(3)),
        y: Number((0.5 + Math.sin(ang) * 0.34).toFixed(3)),
        major: false
      });
    }
    return { stars: stars, lines: majorLines };
  }

  const COLLECTION_THEMES = [
    // 1. 猎户座 · ORION (Betelgeuse, Bellatrix, Belt x3, Saiph, Rigel, Head, Club/Bow)
    Object.assign({
      id: 'spring_kite',
      title: '猎户座',
      latinName: 'ORION',
      seasonTag: '冬夜星图',
      subtitle: '参宿四与猎户腰带三星，守望深海静夜',
      accentHex: '#E8B86D',
      washRgb: '232, 184, 109',
      boardPaperHex: '#0E1A2B',
      nightPaperHex: '#0E1A2B',
      frameName: '猎户星盘框'
    }, buildRealConstellation(
      [
        [0.34, 0.24], // 0 Betelgeuse (参宿四)
        [0.64, 0.27], // 1 Bellatrix (参宿五)
        [0.49, 0.16], // 2 Meissa (觜宿一 头)
        [0.43, 0.49], // 3 Alnitak (腰带左)
        [0.50, 0.47], // 4 Alnilam (腰带中)
        [0.57, 0.45], // 5 Mintaka (腰带右)
        [0.36, 0.77], // 6 Saiph (参宿六)
        [0.66, 0.74], // 7 Rigel (参宿七)
        [0.76, 0.36], // 8 盾弓上
        [0.79, 0.46], // 9 盾弓中
        [0.75, 0.56], // 10 盾弓下
        [0.24, 0.16]  // 11 举臂
      ],
      [
        [2, 0], [2, 1], [0, 1], [0, 3], [1, 5],
        [3, 4], [4, 5], [3, 6], [5, 7], [6, 7],
        [1, 8], [8, 9], [9, 10], [0, 11]
      ],
      [
        [0.48, 0.56], [0.49, 0.61], [0.22, 0.32], [0.18, 0.52],
        [0.26, 0.66], [0.52, 0.84], [0.80, 0.24], [0.84, 0.66],
        [0.36, 0.12], [0.64, 0.14], [0.16, 0.76], [0.86, 0.80]
      ]
    )),

    // 2. 天鹅座 · CYGNUS (Northern Cross: Deneb, Sadr, Albireo, Gienah, Fawaris)
    Object.assign({
      id: 'summer_firefly',
      title: '天鹅座',
      latinName: 'CYGNUS',
      seasonTag: '夏夜星图',
      subtitle: '天津四领航北十字，沿银河舒展双翼',
      accentHex: '#8FBCD8',
      washRgb: '143, 188, 216',
      boardPaperHex: '#0E1C28',
      nightPaperHex: '#0E1C28',
      frameName: '银河天鹅框'
    }, buildRealConstellation(
      [
        [0.50, 0.16], // 0 Deneb (天津四 尾)
        [0.50, 0.44], // 1 Sadr (天津一 胸)
        [0.50, 0.82], // 2 Albireo (辇道增七 首)
        [0.31, 0.38], // 3 左翼内
        [0.16, 0.48], // 4 左翼尖
        [0.69, 0.38], // 5 右翼内
        [0.84, 0.48], // 6 右翼尖
        [0.50, 0.62], // 7 颈中
        [0.24, 0.28], // 8 左羽梢
        [0.76, 0.28]  // 9 右羽梢
      ],
      [
        [0, 1], [1, 7], [7, 2],
        [1, 3], [3, 4], [3, 8],
        [1, 5], [5, 6], [5, 9]
      ],
      [
        [0.38, 0.20], [0.62, 0.20], [0.20, 0.64], [0.80, 0.64],
        [0.35, 0.72], [0.65, 0.72], [0.14, 0.34], [0.86, 0.34],
        [0.42, 0.54], [0.58, 0.54], [0.30, 0.84], [0.70, 0.84],
        [0.44, 0.30], [0.56, 0.30]
      ]
    )),

    // 3. 仙后座 · CASSIOPEIA (Iconic W crown in northern sky)
    Object.assign({
      id: 'autumn_wheat',
      title: '仙后座',
      latinName: 'CASSIOPEIA',
      seasonTag: '秋夜星图',
      subtitle: '北天最明晰的 W 形星冠，静悬极夜',
      accentHex: '#E0A678',
      washRgb: '224, 166, 120',
      boardPaperHex: '#141A29',
      nightPaperHex: '#141A29',
      frameName: '仙后星冠框'
    }, buildRealConstellation(
      [
        [0.16, 0.38], // 0 Caph (王良一)
        [0.33, 0.62], // 1 Schedar (王良四)
        [0.51, 0.44], // 2 Gamma Cas (策星)
        [0.68, 0.64], // 3 Ruchbah (阁道三)
        [0.84, 0.36], // 4 Segin (阁道二)
        [0.51, 0.24], // 5 冠顶辅星
        [0.26, 0.24], // 6 左星辉
        [0.75, 0.22]  // 7 右星辉
      ],
      [
        [0, 1], [1, 2], [2, 3], [3, 4],
        [0, 6], [2, 5], [4, 7]
      ],
      [
        [0.18, 0.58], [0.82, 0.58], [0.42, 0.76], [0.60, 0.76],
        [0.38, 0.28], [0.64, 0.28], [0.22, 0.76], [0.78, 0.76],
        [0.50, 0.84], [0.14, 0.20], [0.86, 0.20], [0.34, 0.44],
        [0.66, 0.44], [0.50, 0.62], [0.26, 0.50], [0.74, 0.50]
      ]
    )),

    // 4. 大熊座 · URSA MAJOR (The Big Dipper / 北斗七星)
    Object.assign({
      id: 'winter_hearth',
      title: '大熊座',
      latinName: 'URSA MAJOR',
      seasonTag: '北天星图',
      subtitle: '北斗七星勺柄指归，在寒夜里轻悬微光',
      accentHex: '#D9A76A',
      washRgb: '217, 167, 106',
      boardPaperHex: '#111D2B',
      nightPaperHex: '#111D2B',
      frameName: '北斗星轨框'
    }, buildRealConstellation(
      [
        [0.15, 0.44], // 0 Alkaid (摇光)
        [0.27, 0.38], // 1 Mizar (开阳)
        [0.39, 0.43], // 2 Alioth (玉衡)
        [0.51, 0.49], // 3 Megrez (天权)
        [0.56, 0.65], // 4 Phecda (天玑)
        [0.76, 0.62], // 5 Merak (天璇)
        [0.79, 0.42], // 6 Dubhe (天枢)
        [0.86, 0.28], // 7 极星指引
        [0.64, 0.78]  // 8 熊足
      ],
      [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 3],
        [6, 7], [4, 8]
      ],
      [
        [0.20, 0.24], [0.36, 0.22], [0.54, 0.24], [0.70, 0.22],
        [0.18, 0.66], [0.34, 0.72], [0.46, 0.82], [0.84, 0.74],
        [0.28, 0.56], [0.42, 0.60], [0.66, 0.48], [0.88, 0.48],
        [0.14, 0.80], [0.76, 0.84], [0.50, 0.14]
      ]
    )),

    // 5. 天琴座 · LYRA (Vega + crisp parallelogram harp)
    Object.assign({
      id: 'seaside_beacon',
      title: '天琴座',
      latinName: 'LYRA',
      seasonTag: '海角星图',
      subtitle: '织女星如海角灯塔，轻拨夜空里的微光琴弦',
      accentHex: '#7FB0D6',
      washRgb: '127, 176, 214',
      boardPaperHex: '#0D1C2C',
      nightPaperHex: '#0D1C2C',
      frameName: '织女星琴框'
    }, buildRealConstellation(
      [
        [0.54, 0.20], // 0 Vega (织女一)
        [0.42, 0.34], // 1 Epsilon Lyr
        [0.52, 0.40], // 2 Zeta Lyr
        [0.37, 0.56], // 3 Delta Lyr
        [0.62, 0.54], // 4 Beta Lyr (渐台二)
        [0.46, 0.76], // 5 Gamma Lyr (渐台三)
        [0.69, 0.72]  // 6 Sulafat
      ],
      [
        [0, 1], [0, 2], [1, 2],
        [2, 3], [2, 4], [3, 5], [4, 6], [5, 6]
      ],
      [
        [0.24, 0.22], [0.76, 0.24], [0.20, 0.44], [0.82, 0.44],
        [0.22, 0.68], [0.82, 0.68], [0.34, 0.84], [0.68, 0.86],
        [0.36, 0.16], [0.70, 0.14], [0.28, 0.36], [0.74, 0.38],
        [0.50, 0.58], [0.16, 0.82], [0.86, 0.82], [0.56, 0.86],
        [0.44, 0.12]
      ]
    )),

    // 6. 双鱼座 · PISCES (Graceful V-shaped twin ribbons & circlet)
    Object.assign({
      id: 'cloud_cat',
      title: '双鱼座',
      latinName: 'PISCES',
      seasonTag: '柔夜星图',
      subtitle: '两道星光丝带于深空相系，温柔游弋云端',
      accentHex: '#B6A2CE',
      washRgb: '182, 162, 206',
      boardPaperHex: '#151829',
      nightPaperHex: '#151829',
      frameName: '双鱼星带框'
    }, buildRealConstellation(
      [
        [0.52, 0.78], // 0 Alrescha (外屏七 V底节点)
        [0.38, 0.66], // 1 左带1
        [0.26, 0.54], // 2 左带2
        [0.20, 0.40], // 3 西鱼环左
        [0.28, 0.30], // 4 西鱼环上
        [0.36, 0.40], // 5 西鱼环右
        [0.64, 0.62], // 6 右带1
        [0.74, 0.44], // 7 右带2
        [0.78, 0.26], // 8 北鱼上
        [0.68, 0.22], // 9 北鱼左
        [0.84, 0.34]  // 10 北鱼右
      ],
      [
        [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 2],
        [0, 6], [6, 7], [7, 8], [8, 9], [8, 10], [7, 10]
      ],
      [
        [0.48, 0.48], [0.54, 0.34], [0.46, 0.20], [0.14, 0.66],
        [0.32, 0.82], [0.72, 0.80], [0.86, 0.60], [0.16, 0.22],
        [0.60, 0.16], [0.40, 0.52], [0.62, 0.46], [0.22, 0.78],
        [0.84, 0.74]
      ]
    ))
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
