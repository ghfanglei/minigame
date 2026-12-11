/**
 * 第三颗星 · The Third Star — Cozy Watercolor Renderer (Shared Web & WeChat Mini Game)
 * UMD module: exports `module.exports` in Node.js and `globalThis.ThirdStarRenderer` in browsers.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.ThirdStarRenderer = api;
  }
  if (typeof globalThis !== 'undefined') {
    globalThis.ThirdStarRenderer = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function () {
  'use strict';

  const PALETTE = {
    light: {
      paperBg: '#FAF8F5',
      vignette: 'rgba(58, 47, 40, 0.08)',
      pencilLine: '#4A443F',
      gridDot: 'rgba(130, 114, 96, 0.14)',
      goldAccent: '#E2B45A',
      players: [
        { hex: '#D97D64', rgb: '217, 125, 100' },
        { hex: '#7B9E87', rgb: '123, 158, 135' },
        { hex: '#9B8EA9', rgb: '155, 142, 169' },
        { hex: '#7FAAC2', rgb: '127, 170, 194' }
      ]
    },
    dark: {
      paperBg: '#1B222C',
      vignette: 'rgba(8, 12, 18, 0.34)',
      pencilLine: '#F4E8C1',
      gridDot: 'rgba(244, 232, 193, 0.065)',
      goldAccent: '#EAC574',
      players: [
        { hex: '#E68E77', rgb: '230, 142, 119' },
        { hex: '#8EB49B', rgb: '142, 180, 155' },
        { hex: '#B0A2BF', rgb: '176, 162, 191' },
        { hex: '#93BED6', rgb: '147, 190, 214' }
      ]
    }
  };

  const MODE_PALETTES = {
    solo: {
      isNight: false,
      paperBg: '#FAF4E8',
      inkMain: '#4A3F35',
      inkMuted: '#85776A',
      goldAccent: '#DFB158',
      players: [
        { hex: '#D97D64', rgb: '217, 125, 100' },
        { hex: '#7B9E87', rgb: '123, 158, 135' },
        { hex: '#9B8EA9', rgb: '155, 142, 169' },
        { hex: '#7FAAC2', rgb: '127, 170, 194' }
      ]
    },
    versus: {
      isNight: true,
      paperBg: '#141B2D',
      inkMain: '#F4E8C1',
      inkMuted: '#A7B4CC',
      goldAccent: '#F0CA74',
      players: [
        { hex: '#F06A62', rgb: '240, 106, 98' },
        { hex: '#4AD4CF', rgb: '74, 212, 207' },
        { hex: '#C694F2', rgb: '198, 148, 242' },
        { hex: '#F2C166', rgb: '242, 193, 102' }
      ]
    },
    couple: {
      isNight: false,
      paperBg: '#F9ECEC',
      inkMain: '#543D44',
      inkMuted: '#8D727B',
      goldAccent: '#E4A89B',
      players: [
        { hex: '#E4848B', rgb: '228, 132, 139' },
        { hex: '#9F8BC4', rgb: '159, 139, 196' },
        { hex: '#DF9B86', rgb: '223, 155, 134' },
        { hex: '#8FA7CE', rgb: '143, 167, 206' }
      ]
    }
  };

  function getSeatColorForMode(seat, visualMode) {
    const modePal = MODE_PALETTES[visualMode] || MODE_PALETTES.solo;
    const list = modePal.players;
    const idx = ((Math.max(1, Number(seat) || 1) - 1) % list.length + list.length) % list.length;
    return list[idx];
  }

  function clamp01(t) {
    return t <= 0 ? 0 : (t >= 1 ? 1 : t);
  }

  function easeOutCubic(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const u = clamp01(t);
    return 1 - Math.pow(1 - u, 3);
  }

  function easeOutBack(t) {
    if (t <= 0) return 0;
    if (t >= 1) return 1;
    const u = clamp01(t);
    const c1 = 1.70158;
    const c3 = c1 + 1;
    return 1 + c3 * Math.pow(u - 1, 3) + c1 * Math.pow(u - 1, 2);
  }

  function getSeatColor(seat, isNight) {
    const list = (isNight ? PALETTE.dark : PALETTE.light).players;
    const idx = ((Math.max(1, Number(seat) || 1) - 1) % list.length + list.length) % list.length;
    return list[idx];
  }

  function seededHash(seed, index) {
    const val = Math.sin(seed * 997 + index * 37.13) * 43758.5453;
    return val - Math.floor(val);
  }

  function seededOffset(seed, index) {
    return (seededHash(seed, index) - 0.5) * 2;
  }

  let backdropCache = { key: null, canvas: null };

  function paintBackdropToCtx(c, w, h, isNight) {
    const pal = isNight ? PALETTE.dark : PALETTE.light;
    c.fillStyle = pal.paperBg;
    c.fillRect(0, 0, w, h);

    // Subtle seeded cotton-paper speckles
    const speckleCount = Math.min(240, Math.round((w * h) / 720));
    for (let i = 0; i < speckleCount; i++) {
      const x = seededHash(17, i * 3 + 1) * w;
      const y = seededHash(31, i * 3 + 2) * h;
      const alpha = (isNight ? 0.035 : 0.04) * seededHash(47, i * 3 + 3);
      c.fillStyle = isNight ? `rgba(244, 232, 193, ${alpha})` : `rgba(92, 74, 58, ${alpha})`;
      c.fillRect(x, y, 1.3, 1.3);
    }

    // Soft inner vignette
    const cx = w * 0.5, cy = h * 0.5;
    const maxR = Math.max(10, Math.hypot(cx, cy));
    const vig = c.createRadialGradient(cx, cy, maxR * 0.38, cx, cy, maxR);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(1, pal.vignette);
    c.fillStyle = vig;
    c.fillRect(0, 0, w, h);

    // 28px drafting grid dots
    c.fillStyle = pal.gridDot;
    const step = 28;
    for (let gx = step; gx < w; gx += step) {
      for (let gy = step; gy < h; gy += step) {
        c.fillRect(gx, gy, 1.25, 1.25);
      }
    }
  }

  function renderPaperBackdrop(ctx, w, h, dpr, isNight) {
    if (!ctx || w <= 0 || h <= 0) return;
    const scale = Math.max(1, dpr || 1);
    const key = `${w}x${h}x${scale}x${!!isNight}`;

    if (backdropCache.key !== key) {
      let off = null;
      const pw = Math.round(w * scale);
      const ph = Math.round(h * scale);
      if (typeof OffscreenCanvas !== 'undefined') {
        off = new OffscreenCanvas(pw, ph);
      } else if (typeof document !== 'undefined' && document.createElement) {
        off = document.createElement('canvas');
        off.width = pw;
        off.height = ph;
      } else if (typeof wx !== 'undefined' && typeof wx.createCanvas === 'function') {
        off = wx.createCanvas();
        off.width = pw;
        off.height = ph;
      }
      if (off) {
        const oc = off.getContext('2d');
        if (oc) {
          oc.setTransform(scale, 0, 0, scale, 0, 0);
          paintBackdropToCtx(oc, w, h, isNight);
          backdropCache = { key, canvas: off };
        }
      }
    }

    if (backdropCache.canvas && backdropCache.key === key && typeof ctx.drawImage === 'function') {
      ctx.drawImage(backdropCache.canvas, 0, 0, w, h);
    } else {
      paintBackdropToCtx(ctx, w, h, isNight);
    }
  }

  function drawWatercolorTriangle(ctx, A, B, C, rgb, progress, isNight, seed, washImg) {
    const p = easeOutCubic(progress == null ? 1 : progress);
    if (p <= 0.005) return;

    const cx = (A.x + B.x + C.x) / 3;
    const cy = (A.y + B.y + C.y) / 3;
    const maxR = Math.max(
      12,
      Math.hypot(A.x - cx, A.y - cy),
      Math.hypot(B.x - cx, B.y - cy),
      Math.hypot(C.x - cx, C.y - cy)
    );
    const washR = Math.max(6, maxR * (0.25 + 0.9 * p));
    const jit = seed != null ? seededOffset(seed, 1) * 0.8 : 0;

    // Gentle inset toward centroid creates airy paper breathing room between neighboring facets
    const insetPt = (pt) => {
      const dx = cx - pt.x;
      const dy = cy - pt.y;
      const d = Math.hypot(dx, dy) || 1;
      const shift = Math.min(3.4, d * 0.075);
      return { x: pt.x + (dx / d) * shift, y: pt.y + (dy / d) * shift };
    };
    const Ai = insetPt(A);
    const Bi = insetPt(B);
    const Ci = insetPt(C);

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(Ai.x, Ai.y);
    ctx.lineTo(Bi.x, Bi.y);
    ctx.lineTo(Ci.x, Ci.y);
    ctx.closePath();
    ctx.clip();

    if (washImg) {
      const minX = Math.min(Ai.x, Bi.x, Ci.x);
      const minY = Math.min(Ai.y, Bi.y, Ci.y);
      const bw = Math.max(10, Math.max(Ai.x, Bi.x, Ci.x) - minX);
      const bh = Math.max(10, Math.max(Ai.y, Bi.y, Ci.y) - minY);
      ctx.save();
      ctx.globalAlpha = (isNight ? 0.24 : 0.32) * p;
      ctx.drawImage(washImg, minX - 4, minY - 4, bw + 8, bh + 8);
      ctx.restore();
    }

    const grad = ctx.createRadialGradient(cx + jit, cy - jit, Math.max(1, washR * 0.08), cx, cy, washR);
    grad.addColorStop(0, `rgba(${rgb}, ${(isNight ? 0.18 : 0.14) * p})`);
    grad.addColorStop(0.68, `rgba(${rgb}, ${(isNight ? 0.26 : 0.21) * p})`);
    grad.addColorStop(1, `rgba(${rgb}, ${(isNight ? 0.36 : 0.28) * p})`);
    ctx.fillStyle = grad;
    ctx.fill();

    // Delicate inner watercolor pigment edge
    ctx.lineWidth = 1.4;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = `rgba(${rgb}, ${(isNight ? 0.36 : 0.26) * p})`;
    ctx.stroke();

    ctx.restore();
  }

  function drawPencilLine(ctx, from, to, color, progress, seed, lineWidth) {
    const p = easeOutCubic(progress == null ? 1 : progress);
    if (p <= 0.002) return;

    const curX = from.x + (to.x - from.x) * p;
    const curY = from.y + (to.y - from.y) * p;
    const dx = curX - from.x;
    const dy = curY - from.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 0.5) return;

    const steps = Math.max(2, Math.floor(dist / 14));
    const fullDx = to.x - from.x;
    const fullDy = to.y - from.y;
    const fullDist = Math.hypot(fullDx, fullDy) || 1;
    const perpX = -fullDy / fullDist;
    const perpY = fullDx / fullDist;
    const sSeed = seed == null ? 42 : seed;

    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth || 2.1;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(from.x, from.y);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const nx = from.x + dx * t;
      const ny = from.y + dy * t;
      const jitter = (i === steps) ? 0 : seededOffset(sSeed, i) * 0.75;
      ctx.lineTo(nx + perpX * jitter, ny + perpY * jitter);
    }
    ctx.stroke();
    ctx.restore();
  }

  function drawChubbyStar(ctx, x, y, baseR, opts) {
    const o = opts || {};
    const mood = o.mood || 'idle';
    const isNight = !!o.isNight;
    const t = o.t || 0;
    const phase = o.phase || 0;
    const bounceT = o.bounceT == null ? 0.5 : o.bounceT;

    let scale = 1.0;
    if (mood === 'awake') {
      scale = 1.15;
    } else if (mood === 'happy') {
      scale = 1.0 + 0.16 * Math.sin(clamp01(bounceT) * Math.PI);
    } else if (mood === 'sad') {
      scale = 0.86;
    } else if (mood === 'idle') {
      scale = 1.0 + 0.03 * Math.sin(t * 0.0026 + phase);
    }

    const r = Math.max(3, baseR * scale);
    ctx.save();
    if (mood === 'dim') {
      ctx.globalAlpha = (ctx.globalAlpha != null ? ctx.globalAlpha : 1) * 0.45;
    }
    ctx.translate(x, y);

    // Warm golden glow halo for awake stars
    if (mood === 'awake') {
      const halo = ctx.createRadialGradient(0, 0, r * 0.4, 0, 0, r * 1.85);
      halo.addColorStop(0, isNight ? 'rgba(255, 224, 130, 0.42)' : 'rgba(244, 206, 108, 0.38)');
      halo.addColorStop(1, 'rgba(255, 224, 130, 0)');
      ctx.fillStyle = halo;
      ctx.beginPath();
      ctx.arc(0, 0, r * 1.85, 0, Math.PI * 2);
      ctx.fill();
    }

    if (o.spriteImg) {
      const sz = r * 2.45;
      ctx.drawImage(o.spriteImg, -sz / 2, -sz / 2, sz, sz);
      ctx.restore();
      return;
    }

    // Plump curved 5-petal body
    const pts = [];
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const rr = k % 2 === 0 ? r * 1.16 : r * 0.58;
      pts.push({ x: Math.cos(a) * rr, y: Math.sin(a) * rr });
    }
    ctx.beginPath();
    ctx.moveTo((pts[9].x + pts[0].x) * 0.5, (pts[9].y + pts[0].y) * 0.5);
    for (let k = 0; k < 10; k++) {
      const p = pts[k];
      const next = pts[(k + 1) % 10];
      ctx.quadraticCurveTo(p.x, p.y, (p.x + next.x) * 0.5, (p.y + next.y) * 0.5);
    }
    ctx.closePath();

    const grad = ctx.createRadialGradient(-r * 0.18, -r * 0.25, Math.max(0.5, r * 0.1), 0, 0, Math.max(2, r * 1.05));
    if (o.color && typeof o.color.r === 'number') {
      const cr = o.color.r, cg = o.color.g, cb = o.color.b;
      const lr = Math.min(255, cr + 38), lg = Math.min(255, cg + 38), lb = Math.min(255, cb + 38);
      grad.addColorStop(0, `rgb(${lr}, ${lg}, ${lb})`);
      grad.addColorStop(1, `rgb(${cr}, ${cg}, ${cb})`);
    } else if (mood === 'awake' || mood === 'happy') {
      grad.addColorStop(0, '#fff7cf');
      grad.addColorStop(1, '#ffd76b');
    } else if (isNight) {
      grad.addColorStop(0, '#f4df9e');
      grad.addColorStop(1, '#dfbe64');
    } else {
      grad.addColorStop(0, '#fff2bf');
      grad.addColorStop(1, '#f6d77d');
    }

    // Lightweight soft drop shadow (avoids expensive per-frame GPU/CPU shadowBlur on mobile)
    ctx.save();
    ctx.translate(0, 1.8);
    ctx.fillStyle = isNight ? 'rgba(8, 12, 18, 0.24)' : 'rgba(135, 92, 42, 0.11)';
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = grad;
    ctx.fill();

    ctx.lineWidth = Math.max(1.1, r * 0.11);
    ctx.lineJoin = 'round';
    ctx.strokeStyle = isNight ? 'rgba(74, 54, 28, 0.8)' : 'rgba(118, 80, 38, 0.65)';
    ctx.stroke();

    // Rosy cheeks
    ctx.fillStyle = mood === 'sad' ? 'rgba(230, 130, 125, 0.4)' : 'rgba(242, 140, 130, 0.55)';
    if (typeof ctx.ellipse === 'function') {
      ctx.beginPath(); ctx.ellipse(-r * 0.38, r * 0.13, r * 0.16, r * 0.095, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(r * 0.38, r * 0.13, r * 0.16, r * 0.095, 0, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.beginPath(); ctx.arc(-r * 0.38, r * 0.13, r * 0.12, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(r * 0.38, r * 0.13, r * 0.12, 0, Math.PI * 2); ctx.fill();
    }

    // Expressions
    ctx.strokeStyle = ctx.fillStyle = '#5a3b20';
    ctx.lineWidth = Math.max(1.0, r * 0.095);
    ctx.lineCap = 'round';
    const blink = ((t + phase * 1300) % 5200) < 85;

    if (mood === 'awake') {
      if (blink) {
        ctx.beginPath(); ctx.arc(-r * 0.22, -r * 0.05, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        ctx.beginPath(); ctx.arc(r * 0.22, -r * 0.05, r * 0.1, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(-r * 0.22, -r * 0.06, r * 0.095, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(r * 0.22, -r * 0.06, r * 0.095, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#fffaf0';
        ctx.beginPath(); ctx.arc(-r * 0.24, -r * 0.09, r * 0.034, 0, Math.PI * 2); ctx.fill();
        ctx.beginPath(); ctx.arc(r * 0.20, -r * 0.09, r * 0.034, 0, Math.PI * 2); ctx.fill();
      }
      ctx.beginPath(); ctx.arc(0, r * 0.09, r * 0.13, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    } else if (mood === 'happy') {
      // Cheerful upturned ^ ^ crescent eyes + wider smile
      ctx.beginPath(); ctx.arc(-r * 0.23, -r * 0.02, r * 0.11, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.arc(r * 0.23, -r * 0.02, r * 0.11, 1.15 * Math.PI, 1.85 * Math.PI); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, r * 0.06, r * 0.17, 0.1 * Math.PI, 0.9 * Math.PI); ctx.stroke();
    } else if (mood === 'sad') {
      // Cute pinched > < eyes + downturned mouth
      ctx.beginPath();
      ctx.moveTo(-r * 0.30, -r * 0.14); ctx.lineTo(-r * 0.16, -r * 0.06); ctx.lineTo(-r * 0.30, r * 0.02);
      ctx.moveTo(r * 0.30, -r * 0.14); ctx.lineTo(r * 0.16, -r * 0.06); ctx.lineTo(r * 0.30, r * 0.02);
      ctx.stroke();
      ctx.beginPath(); ctx.arc(0, r * 0.21, r * 0.11, 1.18 * Math.PI, 1.82 * Math.PI); ctx.stroke();
    } else {
      // idle or dim: calm squinted resting eyes (with async blink flicker)
      if (blink && mood === 'idle') {
        ctx.beginPath();
        ctx.moveTo(-r * 0.31, -r * 0.07); ctx.lineTo(-r * 0.13, -r * 0.07);
        ctx.moveTo(r * 0.13, -r * 0.07); ctx.lineTo(r * 0.31, -r * 0.07);
        ctx.stroke();
      } else {
        ctx.beginPath(); ctx.arc(-r * 0.22, -r * 0.1, r * 0.11, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
        ctx.beginPath(); ctx.arc(r * 0.22, -r * 0.1, r * 0.11, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
      }
      ctx.beginPath(); ctx.arc(0, r * 0.09, r * 0.125, 0.15 * Math.PI, 0.85 * Math.PI); ctx.stroke();
    }

    ctx.restore();
  }

  function drawGoldenHaloRipple(ctx, x, y, now, opts) {
    const o = opts || {};
    const isNight = !!o.isNight;
    const baseR = o.baseR || 14;
    const maxR = o.maxR || 46;
    const periodMs = o.periodMs || 2800;
    const opacity = o.opacity == null ? 1 : clamp01(o.opacity);
    if (opacity <= 0.005) return;

    const rgb = isNight ? '234, 197, 116' : '226, 180, 90';
    ctx.save();

    // Soft breathing core aura
    const breathe = 0.5 + 0.5 * Math.sin((now || 0) * 0.0022);
    const auraR = baseR * (1.8 + 0.35 * breathe);
    const aura = ctx.createRadialGradient(x, y, baseR * 0.35, x, y, auraR);
    aura.addColorStop(0, `rgba(${rgb}, ${(isNight ? 0.24 : 0.20) * opacity})`);
    aura.addColorStop(0.55, `rgba(${rgb}, ${(isNight ? 0.10 : 0.08) * opacity})`);
    aura.addColorStop(1, `rgba(${rgb}, 0)`);
    ctx.fillStyle = aura;
    ctx.beginPath();
    ctx.arc(x, y, auraR, 0, Math.PI * 2);
    ctx.fill();

    // Two staggered, gentle golden ripple rings
    for (let i = 0; i < 2; i++) {
      const phase = (((now || 0) + i * (periodMs * 0.5)) % periodMs) / periodMs;
      const p = easeOutCubic(phase);
      const r = baseR * 0.95 + (maxR - baseR * 0.95) * p;
      const fadeIn = clamp01(phase / 0.16);
      const fadeOut = 1 - phase;
      const alpha = fadeIn * fadeOut * (isNight ? 0.38 : 0.34) * opacity;
      if (alpha <= 0.004) continue;
      ctx.strokeStyle = `rgba(${rgb}, ${alpha})`;
      ctx.lineWidth = Math.max(0.8, 1.8 * (1 - 0.45 * p));
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.stroke();
    }

    ctx.restore();
  }

  function drawHandDrawnGuideArrow(ctx, from, to, now, opts) {
    if (!from || !to) return;
    const o = opts || {};
    const alpha = o.alpha == null ? 1 : clamp01(o.alpha);
    if (alpha <= 0.005) return;

    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const dist = Math.hypot(dx, dy);
    if (dist < 28) return;

    const ux = dx / dist;
    const uy = dy / dist;
    const padStart = o.padStart == null ? 20 : o.padStart;
    const padEnd = o.padEnd == null ? 22 : o.padEnd;
    if (dist <= padStart + padEnd + 6) return;

    const sx = from.x + ux * padStart;
    const sy = from.y + uy * padStart;
    const ex = to.x - ux * padEnd;
    const ey = to.y - uy * padEnd;
    const segLen = Math.hypot(ex - sx, ey - sy);
    const perpX = -uy;
    const perpY = ux;
    const isNight = !!o.isNight;
    const colorRgb = o.colorRgb || (isNight ? '234, 197, 116' : '122, 108, 94');
    const seed = o.seed == null ? 91 : o.seed;
    const pulse = 0.82 + 0.18 * Math.sin((now || 0) * 0.0036);
    const strokeAlpha = alpha * 0.72 * pulse;

    ctx.save();
    ctx.strokeStyle = `rgba(${colorRgb}, ${strokeAlpha})`;
    ctx.lineWidth = o.lineWidth || 1.75;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Hand-drawn subtle dashed segments with gentle organic wobble
    const dashLen = 7;
    const gapLen = 6;
    const stride = dashLen + gapLen;
    const flowOffset = (((now || 0) * 0.014) % stride);
    let idx = 0;
    for (let d = flowOffset - stride; d < segLen - 4; d += stride) {
      const a = Math.max(0, d);
      const b = Math.min(segLen - 4, d + dashLen);
      if (b - a < 2) {
        idx++;
        continue;
      }
      const mid = (a + b) * 0.5;
      const j1 = seededOffset(seed, idx * 3 + 1) * 0.7;
      const j2 = seededOffset(seed, idx * 3 + 2) * 0.9;
      const j3 = seededOffset(seed, idx * 3 + 3) * 0.7;
      ctx.beginPath();
      ctx.moveTo(sx + ux * a + perpX * j1, sy + uy * a + perpY * j1);
      ctx.quadraticCurveTo(
        sx + ux * mid + perpX * j2,
        sy + uy * mid + perpY * j2,
        sx + ux * b + perpX * j3,
        sy + uy * b + perpY * j3
      );
      ctx.stroke();
      idx++;
    }

    // Hand-drawn small arrowhead at the target end
    const headLen = 9.5;
    const angle = Math.atan2(uy, ux);
    const wingA = angle + Math.PI * 0.78;
    const wingB = angle - Math.PI * 0.78;
    ctx.strokeStyle = `rgba(${colorRgb}, ${alpha * 0.85 * pulse})`;
    ctx.beginPath();
    ctx.moveTo(ex + Math.cos(wingA) * headLen, ey + Math.sin(wingA) * headLen);
    ctx.lineTo(ex, ey);
    ctx.lineTo(ex + Math.cos(wingB) * headLen, ey + Math.sin(wingB) * headLen);
    ctx.stroke();

    ctx.restore();
  }

  return {
    PALETTE,
    MODE_PALETTES,
    getSeatColor,
    getSeatColorForMode,
    easeOutCubic,
    easeOutBack,
    renderPaperBackdrop,
    drawWatercolorTriangle,
    drawPencilLine,
    drawChubbyStar,
    drawGoldenHaloRipple,
    drawHandDrawnGuideArrow
  };
});
