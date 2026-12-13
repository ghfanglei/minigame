'use strict';

const ASSET_MANIFEST = {
  // Art v3: home hill & lighthouse pure wallpaper + 3 mode wallpapers (750x1334)
  bgHome: 'assets/wallpapers/bg_home.jpg',
  bgSolo: 'assets/wallpapers/bg_solo.jpg',
  bgVersus: 'assets/wallpapers/bg_versus.jpg',
  bgCouple: 'assets/wallpapers/bg_couple.jpg',

  // Art v2: 12 hand-drawn watercolor icons (128x128 transparent PNG)
  iconModeSolo: 'assets/icons/icon_mode_solo.png',
  iconModeVersus: 'assets/icons/icon_mode_versus.png',
  iconModeCouple: 'assets/icons/icon_mode_couple.png',
  iconDice: 'assets/icons/icon_dice.png',
  iconRank: 'assets/icons/icon_rank.png',
  iconJournal: 'assets/icons/icon_journal.png',
  iconSoundOn: 'assets/icons/icon_sound_on.png',
  iconSoundOff: 'assets/icons/icon_sound_off.png',
  iconBack: 'assets/icons/icon_back.png',
  iconPause: 'assets/icons/icon_pause.png',
  iconShare: 'assets/icons/icon_share.png',
  iconSave: 'assets/icons/icon_save.png',

  // Retained shared textures & collection illustrations
  bgPaperDay: 'assets/ui/bg-paper-day.jpg',
  bgPaperNight: 'assets/ui/bg-paper-night.jpg',
  stampTerracotta: 'assets/ui/stamp-terracotta.png',
  starCoral: 'assets/ui/star-coral.png',
  starSage: 'assets/ui/star-sage.png',
  starLavender: 'assets/ui/star-lavender.png',
  starSky: 'assets/ui/star-sky.png',
  starGoldSelected: 'assets/ui/star-gold-selected.png',
  watercolorWash: 'assets/ui/watercolor-wash.png',
  colSpringKite: 'assets/ui/screens/col-spring-kite.jpg',
  colSummerFirefly: 'assets/ui/screens/col-summer-firefly.jpg',
  colAutumnWheat: 'assets/ui/screens/col-autumn-wheat.jpg',
  colWinterHearth: 'assets/ui/screens/col-winter-hearth.jpg',
  colLighthouse: 'assets/ui/screens/col-lighthouse.jpg',
  colCloudCat: 'assets/ui/screens/col-cloud-cat.jpg',
  postcardSketch: 'assets/ui/screens/postcard-sketch.jpg',
  minigameQrCode: 'assets/ui/minigame-qrcode.jpg'
};

const CORE_PRELOAD_KEYS = [
  'bgHome', 'bgSolo', 'bgVersus', 'bgCouple',
  'iconModeSolo', 'iconModeVersus', 'iconModeCouple', 'iconDice',
  'iconRank', 'iconJournal', 'iconSoundOn', 'iconSoundOff',
  'iconBack', 'iconPause', 'iconShare', 'iconSave',
  'watercolorWash', 'minigameQrCode'
];

const WALLPAPER_BY_MODE = {
  home: 'bgHome',
  solo: 'bgSolo',
  versus: 'bgVersus',
  couple: 'bgCouple'
};

const SOLID_FALLBACK_BY_MODE = {
  home: '#FAF8F5',
  solo: '#FAF8F5',
  versus: '#1A212E',
  couple: '#FDF2F2'
};

const SEAT_STAR_KEYS = ['starCoral', 'starCoral', 'starSky', 'starSage', 'starLavender'];

function createOffscreenCanvas(wxEnv, width, height) {
  try {
    if (wxEnv && typeof wxEnv.createCanvas === 'function') {
      const c = wxEnv.createCanvas();
      c.width = width;
      c.height = height;
      return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') {
      return new OffscreenCanvas(width, height);
    }
    if (typeof document !== 'undefined' && document.createElement) {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      return c;
    }
  } catch (_) {}
  return null;
}

function paintModeFallbackWallpaper(c, modeKey, w, h) {
  if (modeKey === 'versus') {
    const grad = c.createLinearGradient(0, 0, w * 0.35, h);
    grad.addColorStop(0, '#10182B');
    grad.addColorStop(0.5, '#192542');
    grad.addColorStop(1, '#111829');
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);

    const glow1 = c.createRadialGradient(w * 0.22, h * 0.22, 8, w * 0.22, h * 0.22, w * 0.65);
    glow1.addColorStop(0, 'rgba(92, 134, 212, 0.22)');
    glow1.addColorStop(1, 'rgba(92, 134, 212, 0)');
    c.fillStyle = glow1;
    c.fillRect(0, 0, w, h);

    const glow2 = c.createRadialGradient(w * 0.82, h * 0.78, 8, w * 0.82, h * 0.78, w * 0.55);
    glow2.addColorStop(0, 'rgba(218, 132, 114, 0.14)');
    glow2.addColorStop(1, 'rgba(218, 132, 114, 0)');
    c.fillStyle = glow2;
    c.fillRect(0, 0, w, h);

    for (let i = 0; i < 48; i++) {
      const sx = ((i * 73 + 19) % 100) * 0.01 * w;
      const sy = ((i * 41 + 11) % 100) * 0.01 * h;
      const sr = 0.8 + (i % 3) * 0.55;
      const sa = 0.18 + ((i * 17) % 50) * 0.01;
      c.fillStyle = `rgba(244, 232, 193, ${sa.toFixed(2)})`;
      c.beginPath();
      c.arc(sx, sy, sr, 0, Math.PI * 2);
      c.fill();
    }
    return;
  }

  if (modeKey === 'couple') {
    const grad = c.createLinearGradient(0, 0, w * 0.25, h);
    grad.addColorStop(0, '#FBECE8');
    grad.addColorStop(0.48, '#F6DCE0');
    grad.addColorStop(1, '#E9D6E6');
    c.fillStyle = grad;
    c.fillRect(0, 0, w, h);

    const blush1 = c.createRadialGradient(w * 0.24, h * 0.22, 10, w * 0.24, h * 0.22, w * 0.7);
    blush1.addColorStop(0, 'rgba(242, 168, 164, 0.34)');
    blush1.addColorStop(1, 'rgba(242, 168, 164, 0)');
    c.fillStyle = blush1;
    c.fillRect(0, 0, w, h);

    const blush2 = c.createRadialGradient(w * 0.78, h * 0.76, 10, w * 0.78, h * 0.76, w * 0.65);
    blush2.addColorStop(0, 'rgba(182, 156, 214, 0.30)');
    blush2.addColorStop(1, 'rgba(182, 156, 214, 0)');
    c.fillStyle = blush2;
    c.fillRect(0, 0, w, h);

    // Subtle warm bokeh spots
    const bokeh = [
      [0.18, 0.16, 28, 0.16],
      [0.82, 0.24, 34, 0.13],
      [0.74, 0.66, 40, 0.12],
      [0.22, 0.78, 30, 0.14]
    ];
    for (const [bx, by, br, ba] of bokeh) {
      const bg = c.createRadialGradient(w * bx, h * by, 2, w * bx, h * by, br);
      bg.addColorStop(0, `rgba(255, 244, 232, ${ba})`);
      bg.addColorStop(1, 'rgba(255, 244, 232, 0)');
      c.fillStyle = bg;
      c.beginPath();
      c.arc(w * bx, h * by, br, 0, Math.PI * 2);
      c.fill();
    }
    return;
  }

  // Default: solo morning warm watercolor paper
  const grad = c.createLinearGradient(0, 0, 0, h);
  grad.addColorStop(0, '#FCF8EE');
  grad.addColorStop(0.55, '#F8F0DF');
  grad.addColorStop(1, '#F2E6D0');
  c.fillStyle = grad;
  c.fillRect(0, 0, w, h);

  const sun = c.createRadialGradient(w * 0.5, h * 0.22, 12, w * 0.5, h * 0.22, w * 0.85);
  sun.addColorStop(0, 'rgba(248, 224, 174, 0.34)');
  sun.addColorStop(1, 'rgba(248, 224, 174, 0)');
  c.fillStyle = sun;
  c.fillRect(0, 0, w, h);
}

function drawCoverImage(c, img, w, h) {
  const iw = img.naturalWidth || img.width || 750;
  const ih = img.naturalHeight || img.height || 1334;
  if (!iw || !ih) {
    c.drawImage(img, 0, 0, w, h);
    return;
  }
  const scale = Math.max(w / iw, h / ih);
  const dw = iw * scale;
  const dh = ih * scale;
  const ox = (w - dw) / 2;
  const oy = (h - dh) / 2;
  c.drawImage(img, ox, oy, dw, dh);
}

function createWxAssets(wxEnv) {
  const images = {};
  const ready = {};
  const promises = {};
  const wallpaperCache = {};

  function makeImage() {
    if (wxEnv && typeof wxEnv.createImage === 'function') {
      return wxEnv.createImage();
    }
    if (typeof Image === 'function') {
      return new Image();
    }
    return null;
  }

  function invalidateWallpaperCacheForKey(key) {
    if (key === 'bgHome' || key === 'bgSolo' || key === 'bgVersus' || key === 'bgCouple' || key === 'bgPaperDay' || key === 'bgPaperNight') {
      for (const ck of Object.keys(wallpaperCache)) {
        delete wallpaperCache[ck];
      }
    }
  }

  function loadOne(key, src) {
    if (promises[key]) return promises[key];
    promises[key] = new Promise((resolve) => {
      try {
        const img = makeImage();
        if (!img) {
          ready[key] = false;
          resolve(null);
          return;
        }
        img.onload = () => {
          ready[key] = true;
          invalidateWallpaperCacheForKey(key);
          resolve(img);
        };
        img.onerror = () => {
          ready[key] = false;
          resolve(null);
        };
        img.src = src;
        images[key] = img;
      } catch (_) {
        ready[key] = false;
        resolve(null);
      }
    });
    return promises[key];
  }

  // Prioritize core art-v2 assets first, then remaining catalog illustrations
  for (const key of CORE_PRELOAD_KEYS) {
    if (ASSET_MANIFEST[key]) loadOne(key, ASSET_MANIFEST[key]);
  }
  for (const [key, src] of Object.entries(ASSET_MANIFEST)) {
    if (!promises[key]) loadOne(key, src);
  }

  function resolveWallpaperImg(modeKey) {
    const primaryKey = WALLPAPER_BY_MODE[modeKey] || 'bgSolo';
    if (ready[primaryKey] && images[primaryKey]) return images[primaryKey];
    if (modeKey === 'home' && ready.bgSolo && images.bgSolo) return images.bgSolo;
    if ((modeKey === 'solo' || modeKey === 'home') && ready.bgPaperDay && images.bgPaperDay) return images.bgPaperDay;
    if (modeKey === 'versus' && ready.bgPaperNight && images.bgPaperNight) return images.bgPaperNight;
    return null;
  }

  function drawCoverWallpaper(ctx, modeKey, viewW, viewH, dpr) {
    if (!ctx || viewW <= 0 || viewH <= 0) return;
    const mode = (modeKey === 'home' || modeKey === 'versus' || modeKey === 'couple') ? modeKey : 'solo';
    const scale = Math.max(1, Math.min(2, Number(dpr) || 1));

    // Always fill solid mode base color FIRST so light text never overlaps a light background
    ctx.fillStyle = SOLID_FALLBACK_BY_MODE[mode] || '#FAF8F5';
    ctx.fillRect(0, 0, viewW, viewH);

    const img = resolveWallpaperImg(mode);
    const cacheKey = `${mode}_${Math.round(viewW)}x${Math.round(viewH)}x${scale}_${img ? 'img' : 'fb'}`;

    let cached = wallpaperCache[cacheKey];
    if (!cached) {
      const off = createOffscreenCanvas(wxEnv, Math.round(viewW * scale), Math.round(viewH * scale));
      if (off) {
        const oc = off.getContext('2d');
        if (oc) {
          oc.setTransform(scale, 0, 0, scale, 0, 0);
          oc.fillStyle = SOLID_FALLBACK_BY_MODE[mode] || '#FAF8F5';
          oc.fillRect(0, 0, viewW, viewH);
          if (img) {
            drawCoverImage(oc, img, viewW, viewH);
          } else {
            paintModeFallbackWallpaper(oc, mode, viewW, viewH);
          }
          cached = off;
          wallpaperCache[cacheKey] = cached;
        }
      }
    }

    if (cached && typeof ctx.drawImage === 'function') {
      ctx.drawImage(cached, 0, 0, viewW, viewH);
    } else if (img) {
      drawCoverImage(ctx, img, viewW, viewH);
    } else {
      paintModeFallbackWallpaper(ctx, mode, viewW, viewH);
    }
  }

  function drawIcon(ctx, key, cx, cy, size, fallbackFn) {
    const img = ready[key] ? images[key] : null;
    if (img && typeof ctx.drawImage === 'function') {
      ctx.drawImage(img, cx - size / 2, cy - size / 2, size, size);
      return true;
    }
    if (typeof fallbackFn === 'function') {
      fallbackFn(ctx, cx, cy, size);
    }
    return false;
  }

  return {
    get(key) {
      return ready[key] ? images[key] : null;
    },
    isReady(key) {
      return Boolean(ready[key]);
    },
    preload(keys) {
      const list = Array.isArray(keys) && keys.length ? keys : CORE_PRELOAD_KEYS;
      return Promise.all(list.map((k) => (ASSET_MANIFEST[k] ? loadOne(k, ASSET_MANIFEST[k]) : Promise.resolve(null))));
    },
    drawCoverWallpaper,
    drawIcon,
    getStarForSeat(seat, selected) {
      if (selected) return ready.starGoldSelected ? images.starGoldSelected : null;
      const key = SEAT_STAR_KEYS[seat] || 'starCoral';
      return ready[key] ? images[key] : null;
    }
  };
}

module.exports = {
  ASSET_MANIFEST,
  CORE_PRELOAD_KEYS,
  WALLPAPER_BY_MODE,
  SOLID_FALLBACK_BY_MODE,
  createWxAssets
};
