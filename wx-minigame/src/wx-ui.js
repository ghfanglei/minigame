'use strict';

const wxFont = require('./wx-font.js');

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r || 0, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function drawCard(ctx, x, y, w, h, opts = {}) {
  const isNight = Boolean(opts.isNight);
  const r = opts.radius != null ? opts.radius : 18;
  ctx.save();

  if (opts.img && !isNight) {
    ctx.drawImage(opts.img, x, y, w, h);
    ctx.restore();
    return;
  }

  // Soft diffused ambient shadow (no hard outlines)
  if (opts.shadow !== false) {
    ctx.save();
    roundRectPath(ctx, x, y + 6, w, h, r);
    ctx.fillStyle = isNight ? 'rgba(4, 8, 16, 0.34)' : 'rgba(116, 96, 74, 0.10)';
    ctx.fill();
    roundRectPath(ctx, x, y + 2, w, h, r);
    ctx.fillStyle = isNight ? 'rgba(4, 8, 16, 0.18)' : 'rgba(116, 96, 74, 0.06)';
    ctx.fill();
    ctx.restore();
  }

  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = opts.fill || (isNight ? 'rgba(29, 39, 54, 0.94)' : 'rgba(250, 246, 238, 0.96)');
  ctx.fill();

  // Only draw border when explicitly requested
  if (opts.border === true && opts.stroke && opts.stroke !== 'transparent') {
    ctx.strokeStyle = opts.stroke;
    ctx.lineWidth = opts.lineWidth != null ? opts.lineWidth : 1;
    ctx.stroke();
  }
  ctx.restore();
}

function drawWatercolorPill(ctx, x, y, w, h, text, opts = {}) {
  const isNight = Boolean(opts.isNight);
  const variant = opts.variant || (opts.active ? 'gold' : 'outline');
  const r = opts.radius != null ? opts.radius : h / 2;
  const disabled = Boolean(opts.disabled);

  ctx.save();
  if (disabled) ctx.globalAlpha = 0.52;

  if (opts.img && !isNight) {
    ctx.drawImage(opts.img, x, y, w, h);
  } else if (variant === 'gold') {
    // Soft feathered cotton-paper watercolor bleed underneath primary CTA
    ctx.save();
    roundRectPath(ctx, x - 2, y + 1, w + 4, h + 3, r + 2);
    ctx.fillStyle = isNight ? 'rgba(206, 156, 68, 0.09)' : 'rgba(196, 140, 48, 0.10)';
    ctx.fill();
    roundRectPath(ctx, x - 0.8, y + 1.5, w + 1.6, h + 1.6, r + 0.8);
    ctx.fillStyle = isNight ? 'rgba(206, 156, 68, 0.14)' : 'rgba(196, 140, 48, 0.15)';
    ctx.fill();
    ctx.restore();

    // Even, soft warm golden-ochre watercolor wash
    roundRectPath(ctx, x, y, w, h, r);
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    if (isNight) {
      grad.addColorStop(0, '#D2A65A');
      grad.addColorStop(0.5, '#DBB266');
      grad.addColorStop(1, '#C7984E');
    } else {
      grad.addColorStop(0, '#EBC97C');
      grad.addColorStop(0.5, '#E4BC66');
      grad.addColorStop(1, '#E7C270');
    }
    ctx.fillStyle = opts.fill || grad;
    ctx.fill();

    // Feathered radial pigment diffusion (zero hard ellipse cut edges)
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    const lightR = Math.max(w * 0.56, h * 1.15);
    const lightGrad = ctx.createRadialGradient(x + w * 0.34, y + h * 0.32, 0, x + w * 0.34, y + h * 0.32, lightR);
    lightGrad.addColorStop(0, isNight ? 'rgba(255, 240, 196, 0.10)' : 'rgba(255, 250, 232, 0.18)');
    lightGrad.addColorStop(0.65, isNight ? 'rgba(255, 240, 196, 0.03)' : 'rgba(255, 250, 232, 0.06)');
    lightGrad.addColorStop(1, 'rgba(255, 250, 232, 0)');
    ctx.fillStyle = lightGrad;
    ctx.fillRect(x, y, w, h);

    const poolR = Math.max(w * 0.50, h * 1.05);
    const poolGrad = ctx.createRadialGradient(x + w * 0.74, y + h * 0.72, 0, x + w * 0.74, y + h * 0.72, poolR);
    poolGrad.addColorStop(0, isNight ? 'rgba(152, 98, 34, 0.10)' : 'rgba(192, 136, 48, 0.08)');
    poolGrad.addColorStop(1, 'rgba(192, 136, 48, 0)');
    ctx.fillStyle = poolGrad;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  } else {
    // Borderless soft translucent secondary pill (day: 7% warm brown, night: 10% warm white)
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = opts.fill || (isNight ? 'rgba(255, 250, 238, 0.10)' : 'rgba(92, 76, 58, 0.075)');
    ctx.fill();
  }

  ctx.fillStyle = opts.textColor || (variant === 'gold'
    ? (isNight ? '#241B10' : '#4A3822')
    : (isNight ? '#F4E8C1' : '#4A3F35'));
  ctx.font = opts.font || '600 15px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text || ''), x + w / 2, y + h / 2 + (opts.subText ? -7 : 0.5));

  if (opts.subText) {
    ctx.fillStyle = opts.subColor || (variant === 'gold'
      ? (isNight ? 'rgba(36,27,16,0.78)' : 'rgba(74,56,34,0.76)')
      : (isNight ? '#9AA5B4' : '#7C7065'));
    ctx.font = opts.subFont || '11px sans-serif';
    ctx.fillText(String(opts.subText), x + w / 2, y + h / 2 + 11);
  }
  ctx.restore();
}

function drawPill(ctx, x, y, w, h, text, opts = {}) {
  if (opts.watercolor || opts.variant === 'gold' || opts.variant === 'outline') {
    return drawWatercolorPill(ctx, x, y, w, h, text, opts);
  }
  const isNight = Boolean(opts.isNight);
  const r = opts.radius != null ? opts.radius : h / 2;
  const active = Boolean(opts.active);
  const disabled = Boolean(opts.disabled);
  ctx.save();
  if (disabled) ctx.globalAlpha = 0.48;
  if (opts.shadow) {
    ctx.save();
    roundRectPath(ctx, x, y + 4, w, h, r);
    ctx.fillStyle = isNight ? 'rgba(4, 8, 16, 0.28)' : 'rgba(116, 96, 74, 0.12)';
    ctx.fill();
    ctx.restore();
  }
  roundRectPath(ctx, x, y, w, h, r);
  if (opts.fill) {
    ctx.fillStyle = opts.fill;
  } else if (active) {
    ctx.fillStyle = opts.activeFill || (isNight ? '#D99B52' : '#E3BA62');
  } else {
    ctx.fillStyle = isNight ? 'rgba(255, 250, 238, 0.10)' : 'rgba(92, 76, 58, 0.075)';
  }
  ctx.fill();

  // Borderless by default; only draw stroke if explicitly opted in with opts.border === true
  if (opts.border === true && opts.stroke && opts.stroke !== 'transparent') {
    ctx.strokeStyle = opts.stroke;
    ctx.lineWidth = opts.lineWidth || 1.2;
    ctx.stroke();
  }

  ctx.fillStyle = opts.textColor || (active
    ? (isNight ? '#241B10' : '#4A3822')
    : (isNight ? '#F4E8C1' : '#4A3F35'));
  ctx.font = opts.font || '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text || ''), x + w / 2, y + h / 2 + (opts.subText ? -6 : 0.5));

  if (opts.subText) {
    ctx.fillStyle = opts.subColor || (active ? 'rgba(74,56,34,0.78)' : (isNight ? '#9AA5B4' : '#8C827A'));
    ctx.font = opts.subFont || '10.5px sans-serif';
    ctx.fillText(String(opts.subText), x + w / 2, y + h / 2 + 10);
  }
  ctx.restore();
}

function drawPostageStamp(ctx, cx, cy, w, h, opts = {}) {
  const angle = opts.angle || 0;
  const isNight = Boolean(opts.isNight);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(angle);

  if (opts.img && !isNight) {
    ctx.drawImage(opts.img, -w / 2, -h / 2, w, h);
  } else {
    // Borderless soft terracotta badge
    roundRectPath(ctx, -w / 2, -h / 2, w, h, Math.min(10, h / 2));
    ctx.fillStyle = opts.innerFill || (isNight ? 'rgba(217, 134, 102, 0.34)' : 'rgba(217, 134, 102, 0.28)');
    ctx.fill();
  }

  if (opts.text) {
    ctx.fillStyle = opts.textColor || (isNight ? '#F4E8C1' : '#6A3E2A');
    ctx.font = opts.font || '600 10.5px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(opts.text, 0, 0.5);
  }
  ctx.restore();
}

function drawPostmark(ctx, cx, cy, radius, text, opts = {}) {
  const isNight = Boolean(opts.isNight);
  const color = opts.color || (isNight ? 'rgba(228, 152, 118, 0.72)' : 'rgba(196, 118, 86, 0.78)');
  ctx.save();
  ctx.translate(cx, cy);
  if (opts.angle) ctx.rotate(opts.angle);

  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(0, 0, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.arc(0, 0, radius - 5, 0, Math.PI * 2);
  ctx.stroke();

  // Wavy cancellation lines to the right
  if (opts.waves !== false) {
    ctx.lineWidth = 1.2;
    for (let i = -1; i <= 1; i++) {
      const wy = i * 7;
      ctx.beginPath();
      ctx.moveTo(radius - 2, wy);
      ctx.quadraticCurveTo(radius + 10, wy - 3, radius + 20, wy);
      ctx.quadraticCurveTo(radius + 30, wy + 3, radius + 38, wy);
      ctx.stroke();
    }
  }

  ctx.fillStyle = color;
  ctx.font = opts.font || `600 ${Math.round(radius * 0.46)}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text || ''), 0, 0.5);
  ctx.restore();
}

function drawWashiTape(ctx, x, y, w, h, angleRad, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad || 0);
  const grad = ctx.createLinearGradient(-w / 2, 0, w / 2, 0);
  if (fill) {
    ctx.fillStyle = fill;
  } else {
    grad.addColorStop(0, 'rgba(232, 184, 198, 0.56)');
    grad.addColorStop(0.5, 'rgba(244, 218, 168, 0.54)');
    grad.addColorStop(1, 'rgba(182, 206, 228, 0.56)');
    ctx.fillStyle = grad;
  }
  ctx.fillRect(-w / 2, -h / 2, w, h);

  // Tiny stars on the washi tape
  ctx.fillStyle = 'rgba(255, 255, 255, 0.65)';
  const count = Math.max(3, Math.floor(w / 24));
  for (let i = 0; i < count; i++) {
    const sx = -w / 2 + 12 + (i / Math.max(1, count - 1)) * (w - 24);
    const sy = (i % 2 === 0 ? -1 : 1) * (h * 0.16);
    ctx.beginPath();
    ctx.arc(sx, sy, 2, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function drawHourglassStampIcon(ctx, cx, cy, size, isNight) {
  const w = size;
  const h = size * 1.1;
  drawPostageStamp(ctx, cx, cy, w, h, {
    isNight,
    pad: 5,
    innerFill: isNight ? 'rgba(244, 232, 193, 0.08)' : 'rgba(245, 236, 218, 0.72)',
    innerStroke: isNight ? 'rgba(244,232,193,0.3)' : 'rgba(130, 108, 86, 0.42)'
  });

  ctx.save();
  ctx.translate(cx, cy);
  const s = size * 0.24;
  ctx.strokeStyle = isNight ? '#F4E8C1' : '#5B4C3E';
  ctx.lineWidth = 1.6;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Top & bottom bars
  ctx.beginPath();
  ctx.moveTo(-s * 1.05, -s * 1.25);
  ctx.lineTo(s * 1.05, -s * 1.25);
  ctx.moveTo(-s * 1.05, s * 1.25);
  ctx.lineTo(s * 1.05, s * 1.25);
  ctx.stroke();

  // Glass bulbs
  ctx.beginPath();
  ctx.moveTo(-s * 0.85, -s * 1.2);
  ctx.quadraticCurveTo(-s * 0.8, -s * 0.15, 0, 0);
  ctx.quadraticCurveTo(s * 0.8, -s * 0.15, s * 0.85, -s * 1.2);
  ctx.moveTo(-s * 0.85, s * 1.2);
  ctx.quadraticCurveTo(-s * 0.8, s * 0.15, 0, 0);
  ctx.quadraticCurveTo(s * 0.8, s * 0.15, s * 0.85, s * 1.2);
  ctx.stroke();

  // Golden sand
  ctx.fillStyle = isNight ? 'rgba(232, 190, 104, 0.75)' : 'rgba(222, 174, 82, 0.78)';
  ctx.beginPath();
  ctx.moveTo(-s * 0.55, -s * 0.65);
  ctx.lineTo(s * 0.55, -s * 0.65);
  ctx.lineTo(0, -s * 0.08);
  ctx.closePath();
  ctx.fill();
  ctx.beginPath();
  ctx.moveTo(-s * 0.62, s * 1.15);
  ctx.lineTo(s * 0.62, s * 1.15);
  ctx.lineTo(0, s * 0.55);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawStarBulbIcon(ctx, cx, cy, size, isNight) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = size * 0.42;

  // Soft warm glow behind star bulb
  const glow = ctx.createRadialGradient(0, -4, 2, 0, -4, r * 1.45);
  glow.addColorStop(0, isNight ? 'rgba(255, 224, 130, 0.34)' : 'rgba(244, 206, 108, 0.32)');
  glow.addColorStop(1, 'rgba(255, 224, 130, 0)');
  ctx.fillStyle = glow;
  ctx.beginPath();
  ctx.arc(0, -4, r * 1.45, 0, Math.PI * 2);
  ctx.fill();

  // Star-shaped bulb body
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? r : r * 0.58;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad - 4;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = isNight ? '#F7DC88' : '#FCE293';
  ctx.fill();
  ctx.strokeStyle = isNight ? '#5C4B32' : '#5B4C3E';
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // Filament curl
  ctx.beginPath();
  ctx.moveTo(-4, 4);
  ctx.quadraticCurveTo(-5, -6, -1, -6);
  ctx.quadraticCurveTo(2, -6, 1, -2);
  ctx.quadraticCurveTo(4, -6, 5, -2);
  ctx.lineTo(3, 4);
  ctx.strokeStyle = '#6B5842';
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // Screw base
  roundRectPath(ctx, -r * 0.34, r * 0.42, r * 0.68, r * 0.36, 4);
  ctx.fillStyle = isNight ? '#B8A890' : '#D5C7B2';
  ctx.fill();
  ctx.strokeStyle = '#5B4C3E';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();
}

function drawPauseIcon(ctx, cx, cy, size, isNight) {
  ctx.save();
  ctx.strokeStyle = isNight ? 'rgba(244, 232, 193, 0.85)' : '#5B4C3E';
  ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.2)' : 'rgba(91, 76, 62, 0.14)';
  ctx.lineWidth = 1.5;
  const bw = size * 0.24;
  const bh = size * 0.72;
  const gap = size * 0.18;
  roundRectPath(ctx, cx - gap / 2 - bw, cy - bh / 2, bw, bh, 2);
  ctx.fill();
  ctx.stroke();
  roundRectPath(ctx, cx + gap / 2, cy - bh / 2, bw, bh, 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawThemeIcon(ctx, cx, cy, size, isNight) {
  ctx.save();
  ctx.translate(cx, cy);
  const r = size * 0.36;
  if (isNight) {
    // Glowing sun icon in night mode
    ctx.fillStyle = '#F7D774';
    ctx.strokeStyle = '#F7D774';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.68, 0, Math.PI * 2);
    ctx.fill();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * r * 0.95, Math.sin(a) * r * 0.95);
      ctx.lineTo(Math.cos(a) * r * 1.28, Math.sin(a) * r * 1.28);
      ctx.stroke();
    }
  } else {
    // Hand-drawn crescent moon in day mode
    ctx.strokeStyle = '#5B4C3E';
    ctx.fillStyle = 'rgba(91, 76, 62, 0.12)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(0, 0, r, 0.45, Math.PI * 1.72, false);
    ctx.quadraticCurveTo(-r * 0.15, -r * 0.1, Math.cos(0.45) * r, Math.sin(0.45) * r);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawLuggageTag(ctx, x, y, w, h, topText, bottomText, isNight) {
  ctx.save();
  roundRectPath(ctx, x, y, w, h, Math.min(14, h / 2));
  ctx.fillStyle = isNight ? 'rgba(255, 250, 238, 0.10)' : 'rgba(92, 76, 58, 0.075)';
  ctx.fill();

  ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.72)' : '#8A7E72';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '10px "PingFang SC", sans-serif';
  ctx.fillText(topText, x + w * 0.5, y + h * 0.32);
  ctx.fillStyle = isNight ? '#F4E8C1' : '#4A3F35';
  ctx.font = '600 13.5px "PingFang SC", sans-serif';
  ctx.fillText(bottomText, x + w * 0.5, y + h * 0.70);
  ctx.restore();
}

function drawDashedStar(ctx, cx, cy, r, isNight, label) {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rad = i % 2 === 0 ? r : r * 0.56;
    const px = Math.cos(a) * rad;
    const py = Math.sin(a) * rad;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.setLineDash([4, 4]);
  ctx.strokeStyle = isNight ? 'rgba(244, 232, 193, 0.36)' : 'rgba(120, 108, 96, 0.52)';
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.setLineDash([]);

  if (label) {
    ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.6)' : '#8A7E72';
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = String(label).split('\n');
    lines.forEach((line, idx) => {
      ctx.fillText(line, 0, (idx - (lines.length - 1) / 2) * 15);
    });
  }
  ctx.restore();
}

function drawDiePips(ctx, cx, cy, size, value, color) {
  const half = size * 0.5;
  ctx.save();
  roundRectPath(ctx, cx - half, cy - half, size, size, size * 0.22);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  ctx.stroke();

  if (value === 'done') {
    ctx.beginPath();
    ctx.moveTo(cx - size * 0.24, cy + size * 0.02);
    ctx.lineTo(cx - size * 0.04, cy + size * 0.22);
    ctx.lineTo(cx + size * 0.26, cy - size * 0.2);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.restore();
    return;
  }

  const off = size * 0.23;
  const coords = {
    1: [[0, 0]],
    2: [[-off, -off], [off, off]],
    3: [[-off, -off], [0, 0], [off, off]],
    4: [[-off, -off], [off, -off], [-off, off], [off, off]],
    5: [[-off, -off], [off, -off], [0, 0], [-off, off], [off, off]],
    6: [[-off, -off * 1.15], [off, -off * 1.15], [-off, 0], [off, 0], [-off, off * 1.15], [off, off * 1.15]]
  };

  if (typeof value === 'number' && value >= 1 && value <= 6) {
    ctx.fillStyle = color;
    for (const [dx, dy] of coords[value]) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, Math.max(1.5, size * 0.085), 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (typeof value === 'number' && value > 6) {
    ctx.fillStyle = color;
    ctx.font = `600 ${Math.round(size * 0.5)}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(String(value), cx, cy + 0.5);
  } else if (value === 'idle') {
    ctx.fillStyle = color;
    ctx.font = `600 ${Math.round(size * 0.52)}px "PingFang SC", sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('?', cx, cy + 1);
  } else {
    ctx.fillStyle = color;
    for (const [dx, dy] of [[-off * 0.85, -off * 0.85], [0, 0], [off * 0.85, off * 0.85]]) {
      ctx.beginPath();
      ctx.arc(cx + dx, cy + dy, Math.max(1.4, size * 0.07), 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

const DICE_ANIM_TIMING = {
  rollMs: 880,
  settleMs: 380,
  holdMs: 560
};

function drawRollingDieOverlay(ctx, cx, cy, anim, now, isNight) {
  if (!anim) return;
  const elapsed = now - anim.startedAt;
  const rollMs = Number(anim.rollMs) > 0 ? Number(anim.rollMs) : DICE_ANIM_TIMING.rollMs;
  const settleMs = Number(anim.settleMs) > 0 ? Number(anim.settleMs) : DICE_ANIM_TIMING.settleMs;
  const holdMs = Number(anim.holdMs) > 0 ? Number(anim.holdMs) : DICE_ANIM_TIMING.holdMs;
  const isPending = Boolean(anim.pending || !(anim.value > 0));
  const settleStart = anim.settledAt != null ? Math.max(anim.startedAt + rollMs, anim.settledAt) : (anim.startedAt + rollMs);
  const totalEnd = settleStart + settleMs + holdMs;
  if (elapsed < 0) return;
  if (!isPending && now > totalEnd) return;
  if (isPending && elapsed > 6000) return;

  const isPlayer = anim.isMe !== undefined ? Boolean(anim.isMe) : (anim.seat === 1);
  const rollerName = anim.rollerName || (isPlayer ? '你' : 'AI');
  const accent = isPlayer
    ? (isNight ? '#F4E8C1' : '#C78A3B')
    : (isNight ? '#9CC4E4' : '#5E86A6');
  const cardFill = isNight ? '#243040' : '#FBF7EF';
  const cardBorder = isPlayer
    ? (isNight ? 'rgba(244, 232, 193, 0.48)' : 'rgba(199, 138, 59, 0.42)')
    : (isNight ? 'rgba(156, 196, 228, 0.45)' : 'rgba(94, 134, 166, 0.40)');

  const seed = Number(anim.seed) || 7;
  const dir = (seed & 1) ? 1 : -1;
  let offsetX = 0;
  let jumpY = 0;
  let angle = 0;
  let scaleX = 1;
  let scaleY = 1;
  let alpha = 1;
  let settleRingP = -1;
  let shownValue = anim.value || 1;
  const inRollPhase = isPending || now < settleStart;

  if (inRollPhase) {
    const rollSpan = Math.max(1, settleStart - anim.startedAt);
    const overPending = isPending && elapsed > rollMs * 0.85;
    if (!overPending) {
      const u = Math.max(0, Math.min(1, elapsed / (isPending ? rollMs : rollSpan)));
      // Physically damped 3-bounce parabolic gravity trajectory
      if (u < 0.48) {
        const t = u / 0.48;
        jumpY = -66 * (4 * t * (1 - t));
      } else if (u < 0.78) {
        const t = (u - 0.48) / 0.30;
        jumpY = -28 * (4 * t * (1 - t));
      } else {
        const t = (u - 0.78) / 0.22;
        jumpY = -9 * (4 * t * (1 - t));
      }
      // Friction-decelerating horizontal glide into center
      offsetX = -dir * 32 * Math.pow(1 - u, 2.2);
      // Angular velocity decays smoothly to upright (multiple of 2*PI) at landing
      angle = dir * Math.PI * 4 * (1 - Math.pow(1 - u, 2.6));
      // Perspective lift while airborne + subtle squash at bounce contacts
      const lift = 1 + Math.min(0.16, (-jumpY / 66) * 0.15);
      const impact1 = Math.exp(-Math.pow((u - 0.48) / 0.042, 2));
      const impact2 = Math.exp(-Math.pow((u - 0.78) / 0.042, 2)) * 0.6;
      const squash = Math.max(impact1, impact2);
      scaleX = lift * (1 + squash * 0.075);
      scaleY = lift * (1 - squash * 0.065);
      // Decelerating pip-face flips (fast at toss, slowing visibly before final face)
      const flipStep = Math.floor(8.5 * (1 - Math.pow(1 - u, 2.2)));
      if (!isPending && u >= 0.90 && anim.value > 0) {
        shownValue = anim.value;
      } else {
        shownValue = ((flipStep * 5 + seed) % 6) + 1;
      }
    } else {
      // Waiting on slow network response: gentle continuous low roll
      const extraElapsed = elapsed - rollMs * 0.85;
      const extraT = (extraElapsed % 420) / 420;
      jumpY = -18 * (4 * extraT * (1 - extraT));
      offsetX = Math.sin(extraElapsed * 0.008) * 5 * dir;
      angle = dir * (Math.PI * 3.8 + (extraElapsed / 420) * Math.PI * 1.2);
      const lift = 1 + (-jumpY / 66) * 0.12;
      scaleX = lift;
      scaleY = lift;
      const tick = Math.floor(extraElapsed / 130);
      shownValue = ((tick * 5 + seed + 3) % 6) + 1;
    }
  } else if (now < settleStart + settleMs) {
    const q = Math.max(0, Math.min(1, (now - settleStart) / settleMs));
    const damp = Math.pow(1 - q, 2);
    // Damped landing micro-rocking and elastic rest
    jumpY = -Math.sin(q * Math.PI) * 3.5 * damp;
    angle = dir * Math.sin(q * Math.PI * 2.2) * 0.14 * damp;
    const squash = Math.sin(q * Math.PI * 2) * 0.065 * damp;
    scaleX = 1 + squash;
    scaleY = 1 - squash;
    shownValue = anim.value;
    if (q < 0.78) settleRingP = q / 0.78;
  } else {
    const r = Math.max(0, Math.min(1, (now - settleStart - settleMs) / holdMs));
    alpha = r > 0.60 ? Math.max(0, 1 - (r - 0.60) / 0.40) : 1;
    shownValue = anim.value;
  }

  ctx.save();
  ctx.globalAlpha = alpha;

  // Ground shadow follows die horizontal glide and shrinks as die rises
  const shadowScale = Math.max(0.42, 1 + jumpY / 105);
  const shadowAlpha = isNight ? (0.46 * shadowScale) : (0.24 * shadowScale);
  ctx.fillStyle = isNight
    ? `rgba(0, 0, 0, ${shadowAlpha.toFixed(3)})`
    : `rgba(74, 64, 54, ${shadowAlpha.toFixed(3)})`;
  ctx.beginPath();
  ctx.ellipse(cx + offsetX, cy + 34, 28 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle landing shimmer ring once die settles
  if (settleRingP >= 0) {
    const ringEase = 1 - Math.pow(1 - settleRingP, 2.5);
    const ringR = 26 + ringEase * 24;
    ctx.save();
    ctx.globalAlpha = alpha * (1 - settleRingP) * 0.55;
    ctx.strokeStyle = accent;
    ctx.lineWidth = 1.6 * (1 - settleRingP * 0.5);
    ctx.beginPath();
    ctx.arc(cx, cy, ringR, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // Tactile tumbling die body
  const dieSize = 58;
  ctx.save();
  ctx.translate(cx + offsetX, cy + jumpY);
  ctx.rotate(angle);
  ctx.scale(scaleX, scaleY);

  roundRectPath(ctx, -dieSize / 2, -dieSize / 2, dieSize, dieSize, 14);
  ctx.fillStyle = cardFill;
  ctx.fill();
  ctx.strokeStyle = cardBorder;
  ctx.lineWidth = 1.4;
  ctx.stroke();

  // Subtle inner rim highlight to accentuate tumble angle
  roundRectPath(ctx, -dieSize / 2 + 2.5, -dieSize / 2 + 2.5, dieSize - 5, dieSize - 5, 11.5);
  ctx.strokeStyle = isNight ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.65)';
  ctx.lineWidth = 0.9;
  ctx.stroke();

  drawDiePips(ctx, 0, 0, dieSize - 10, shownValue, accent);
  ctx.restore();

  // Label pill once settled (or rolling)
  const label = inRollPhase
    ? (isPlayer ? (anim.viaShake ? '摇一摇掷骰中…' : '摇步数中…') : `${rollerName} 摇步数中…`)
    : (anim.skipped
      ? (isPlayer ? `摇出 ${anim.value} 步 · 跳过` : `${rollerName} 摇出 ${anim.value} 步 · 跳过`)
      : (isPlayer ? `你摇出 ${anim.value} 步` : `${rollerName} 摇出 ${anim.value} 步`));
  const pillW = Math.max(128, Math.min(184, label.length * 13 + 32));
  drawPill(ctx, cx - pillW / 2, cy + 48, pillW, 28, label, {
    isNight,
    radius: 14,
    shadow: true,
    fill: isNight ? 'rgba(26, 35, 48, 0.92)' : 'rgba(251, 247, 239, 0.94)',
    textColor: isNight ? '#F4E8C1' : '#4A4036',
    font: '600 13px "PingFang SC", sans-serif'
  });

  ctx.restore();
}

function drawToast(ctx, viewW, y, text, isNight) {
  if (!text) return;
  ctx.save();
  ctx.font = '12.5px sans-serif';
  const metrics = typeof ctx.measureText === 'function' ? ctx.measureText(text) : { width: text.length * 12 };
  const tw = Math.min(viewW - 40, Math.max(100, metrics.width + 32));
  const th = 32;
  const tx = (viewW - tw) / 2;
  roundRectPath(ctx, tx, y, tw, th, 16);
  ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.94)' : 'rgba(74, 62, 50, 0.94)';
  ctx.fill();
  ctx.fillStyle = isNight ? '#1B222C' : '#FAF8F5';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, viewW / 2, y + th / 2 + 0.5);
  ctx.restore();
}

class HitRegistry {
  constructor() {
    this.regions = [];
  }
  clear() {
    this.regions.length = 0;
  }
  addRect(id, x, y, w, h, onTap, layer = 0) {
    this.regions.push({ kind: 'rect', id, x, y, w, h, onTap, layer });
  }
  addCircle(id, cx, cy, r, onTap, layer = 0) {
    this.regions.push({ kind: 'circle', id, cx, cy, r, onTap, layer });
  }
  hitTest(px, py) {
    for (let i = this.regions.length - 1; i >= 0; i--) {
      const reg = this.regions[i];
      if (reg.kind === 'rect') {
        if (px >= reg.x && px <= reg.x + reg.w && py >= reg.y && py <= reg.y + reg.h) {
          return reg;
        }
      } else if (reg.kind === 'circle') {
        if (Math.hypot(px - reg.cx, py - reg.cy) <= reg.r) {
          return reg;
        }
      }
    }
    return null;
  }
}

function drawGlowCard(ctx, x, y, w, h, opts = {}) {
  const mode = opts.mode || (opts.isNight ? 'versus' : 'solo');
  const r = opts.radius != null ? opts.radius : 22;
  ctx.save();
  if (opts.shadow !== false) {
    ctx.save();
    roundRectPath(ctx, x, y + 8, w, h, r);
    ctx.fillStyle = mode === 'versus'
      ? 'rgba(4, 8, 20, 0.36)'
      : (mode === 'couple' ? 'rgba(148, 86, 102, 0.12)' : 'rgba(124, 98, 66, 0.10)');
    ctx.fill();
    roundRectPath(ctx, x, y + 3, w, h, r);
    ctx.fillStyle = mode === 'versus'
      ? 'rgba(4, 8, 20, 0.18)'
      : (mode === 'couple' ? 'rgba(148, 86, 102, 0.06)' : 'rgba(124, 98, 66, 0.05)');
    ctx.fill();
    ctx.restore();
  }
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = opts.fill || (
    mode === 'versus'
      ? 'rgba(28, 38, 64, 0.72)'
      : (mode === 'couple' ? 'rgba(255, 248, 246, 0.78)' : 'rgba(255, 251, 244, 0.82)')
  );
  ctx.fill();

  // Subtle inner luminous top highlight (borderless)
  ctx.save();
  roundRectPath(ctx, x, y, w, h, r);
  ctx.clip();
  const hi = ctx.createLinearGradient(x, y, x, y + h * 0.45);
  hi.addColorStop(0, mode === 'versus' ? 'rgba(244, 232, 193, 0.10)' : 'rgba(255, 255, 255, 0.38)');
  hi.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = hi;
  ctx.fillRect(x, y, w, h * 0.45);
  ctx.restore();
  ctx.restore();
}

function drawFallbackIcon(ctx, key, cx, cy, size, opts = {}) {
  const isNight = Boolean(opts.isNight);
  const color = opts.color || (isNight ? '#F4E8C1' : '#5B4C3E');
  const r = size * 0.4;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = Math.max(1.6, size * 0.075);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (key === 'iconRank') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.8, r * 0.45);
    ctx.lineTo(-r * 0.9, -r * 0.35);
    ctx.lineTo(-r * 0.3, r * 0.05);
    ctx.lineTo(0, -r * 0.55);
    ctx.lineTo(r * 0.3, r * 0.05);
    ctx.lineTo(r * 0.9, -r * 0.35);
    ctx.lineTo(r * 0.8, r * 0.45);
    ctx.closePath();
    ctx.stroke();
  } else if (key === 'iconJournal') {
    roundRectPath(ctx, -r * 0.65, -r * 0.72, r * 1.3, r * 1.44, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-r * 0.32, -r * 0.72);
    ctx.lineTo(-r * 0.32, r * 0.72);
    ctx.stroke();
  } else if (key === 'iconSoundOn' || key === 'iconSoundOff') {
    ctx.beginPath();
    ctx.arc(-r * 0.25, r * 0.42, r * 0.26, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(0, r * 0.42);
    ctx.lineTo(0, -r * 0.62);
    ctx.lineTo(r * 0.55, -r * 0.42);
    ctx.stroke();
    if (key === 'iconSoundOff') {
      ctx.strokeStyle = '#D96B5C';
      ctx.beginPath();
      ctx.moveTo(-r * 0.75, -r * 0.65);
      ctx.lineTo(r * 0.75, r * 0.65);
      ctx.stroke();
    }
  } else if (key === 'iconBack') {
    ctx.lineWidth = opts.lineWidth != null ? opts.lineWidth : Math.max(1.5, size * 0.072);
    ctx.beginPath();
    ctx.moveTo(r * 0.28, -r * 0.68);
    ctx.lineTo(-r * 0.34, 0);
    ctx.lineTo(r * 0.28, r * 0.68);
    ctx.stroke();
  } else if (key === 'iconPause') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.3, -r * 0.55);
    ctx.lineTo(-r * 0.3, r * 0.55);
    ctx.moveTo(r * 0.3, -r * 0.55);
    ctx.lineTo(r * 0.3, r * 0.55);
    ctx.stroke();
  } else if (key === 'iconShare') {
    ctx.beginPath();
    ctx.moveTo(-r * 0.75, 0);
    ctx.lineTo(r * 0.75, -r * 0.6);
    ctx.lineTo(r * 0.25, r * 0.65);
    ctx.lineTo(-r * 0.08, r * 0.12);
    ctx.closePath();
    ctx.stroke();
  } else if (key === 'iconSave') {
    roundRectPath(ctx, -r * 0.78, -r * 0.45, r * 1.56, r * 1.05, 4);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(0, r * 0.08, r * 0.32, 0, Math.PI * 2);
    ctx.stroke();
  } else if (key === 'iconModeSolo') {
    ctx.fillStyle = '#E5B454';
    ctx.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const rad = i % 2 === 0 ? r * 0.92 : r * 0.48;
      if (i === 0) ctx.moveTo(Math.cos(a) * rad, Math.sin(a) * rad);
      else ctx.lineTo(Math.cos(a) * rad, Math.sin(a) * rad);
    }
    ctx.closePath();
    ctx.fill();
  } else if (key === 'iconModeVersus') {
    ctx.fillStyle = '#F06A62';
    ctx.beginPath(); ctx.arc(-r * 0.36, -r * 0.14, r * 0.38, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#4AD4CF';
    ctx.beginPath(); ctx.arc(r * 0.36, r * 0.18, r * 0.38, 0, Math.PI * 2); ctx.fill();
  } else if (key === 'iconModeCouple') {
    ctx.strokeStyle = 'rgba(228, 132, 139, 0.75)';
    ctx.beginPath();
    ctx.moveTo(-r * 0.4, 0);
    ctx.quadraticCurveTo(0, -r * 0.4, r * 0.4, 0);
    ctx.stroke();
    ctx.fillStyle = '#E4848B';
    ctx.beginPath(); ctx.arc(-r * 0.42, 0, r * 0.34, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#9F8BC4';
    ctx.beginPath(); ctx.arc(r * 0.42, 0, r * 0.34, 0, Math.PI * 2); ctx.fill();
  } else if (key === 'iconDice') {
    roundRectPath(ctx, -r * 0.7, -r * 0.7, r * 1.4, r * 1.4, 6);
    ctx.fillStyle = '#E8BE67';
    ctx.fill();
    ctx.fillStyle = '#5C4322';
    ctx.beginPath(); ctx.arc(-r * 0.25, -r * 0.25, r * 0.12, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(0, 0, r * 0.12, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(r * 0.25, r * 0.25, r * 0.12, 0, Math.PI * 2); ctx.fill();
  }
  ctx.restore();
}

function drawWatercolorBrushPill(ctx, x, y, w, h, text, opts = {}) {
  const palette = opts.palette || 'apricot';
  const disabled = Boolean(opts.disabled);
  const r = opts.radius != null ? opts.radius : h * 0.48;
  const seed = Number(opts.seed) || 17;

  const PRESETS = {
    apricot: { c0: '#F7D7A5', c1: '#F3CB8F', c2: '#F6D9AC', bloom: 'rgba(255, 249, 234, 0.16)', pool: 'rgba(218, 158, 82, 0.08)', edgeOuter: 'rgba(222, 168, 92, 0.08)', edgeInner: 'rgba(222, 168, 92, 0.14)', text: '#2E2A26' },
    indigo: { c0: '#525E6D', c1: '#5C697A', c2: '#4B5665', bloom: 'rgba(182, 198, 222, 0.10)', pool: 'rgba(34, 42, 54, 0.12)', edgeOuter: 'rgba(42, 50, 62, 0.10)', edgeInner: 'rgba(42, 50, 62, 0.16)', text: '#FFFFFF' },
    cream: { c0: '#F5F0E4', c1: '#F1EAD9', c2: '#F4EFE3', bloom: 'rgba(255, 254, 250, 0.18)', pool: 'rgba(190, 176, 154, 0.07)', edgeOuter: 'rgba(196, 184, 164, 0.07)', edgeInner: 'rgba(196, 184, 164, 0.12)', text: '#2E2A26' },
    gold: { c0: '#ECD5A2', c1: '#E2C58A', c2: '#E9CF9B', bloom: 'rgba(255, 250, 232, 0.16)', pool: 'rgba(184, 144, 78, 0.08)', edgeOuter: 'rgba(184, 148, 86, 0.08)', edgeInner: 'rgba(184, 148, 86, 0.14)', text: '#241F1A' },
    rose: { c0: '#F3C5C1', c1: '#ECB4AF', c2: '#F4CAC6', bloom: 'rgba(255, 246, 244, 0.16)', pool: 'rgba(204, 130, 126, 0.08)', edgeOuter: 'rgba(206, 134, 130, 0.08)', edgeInner: 'rgba(206, 134, 130, 0.14)', text: '#4A363D' },
    mutedDark: { c0: 'rgba(255, 250, 238, 0.12)', c1: 'rgba(255, 250, 238, 0.09)', c2: 'rgba(255, 250, 238, 0.11)', bloom: 'rgba(255, 255, 255, 0.04)', pool: 'rgba(255, 250, 238, 0.02)', edgeOuter: 'rgba(255, 250, 238, 0.04)', edgeInner: 'rgba(255, 250, 238, 0.07)', text: '#E6DFCE' },
    mutedLight: { c0: 'rgba(124, 102, 92, 0.09)', c1: 'rgba(124, 102, 92, 0.07)', c2: 'rgba(124, 102, 92, 0.09)', bloom: 'rgba(255, 255, 255, 0.08)', pool: 'rgba(124, 102, 92, 0.03)', edgeOuter: 'rgba(124, 102, 92, 0.04)', edgeInner: 'rgba(124, 102, 92, 0.07)', text: '#5B494E' }
  };
  const pal = PRESETS[palette] || PRESETS.apricot;

  ctx.save();
  if (disabled) ctx.globalAlpha = opts.disabledAlpha != null ? opts.disabledAlpha : 0.46;

  // Gentle organic cotton-paper watercolor silhouette (subtle hand-soaked edge)
  const drawWavyPill = (ox, oy, expand) => {
    const px = x + ox - expand;
    const py = y + oy - expand;
    const pw = w + expand * 2;
    const ph = h + expand * 2;
    const pr = Math.min(r + expand, ph / 2);
    const w1 = Math.sin(seed * 1.3) * 0.85;
    const w2 = Math.cos(seed * 2.1) * 0.80;
    ctx.beginPath();
    ctx.moveTo(px + pr, py + w1);
    ctx.quadraticCurveTo(px + pw * 0.34, py - 0.8 + w2, px + pw * 0.68, py + 0.5 - w1);
    ctx.quadraticCurveTo(px + pw - pr * 0.5, py + 0.3, px + pw - pr, py);
    ctx.quadraticCurveTo(px + pw + 0.7, py, px + pw + 0.5, py + ph * 0.5);
    ctx.quadraticCurveTo(px + pw + 0.4, py + ph, px + pw - pr, py + ph - w2 * 0.5);
    ctx.quadraticCurveTo(px + pw * 0.62, py + ph + 0.8, px + pw * 0.30, py + ph - 0.5 + w1);
    ctx.quadraticCurveTo(px + pr * 0.5, py + ph, px + pr, py + ph);
    ctx.quadraticCurveTo(px - 0.7, py + ph, px - 0.5, py + ph * 0.5);
    ctx.quadraticCurveTo(px - 0.4, py, px + pr, py + w1);
    ctx.closePath();
  };

  // Multi-pass soft feathered watercolor bleed edge
  drawWavyPill(0, 1.4, 2.8);
  ctx.fillStyle = pal.edgeOuter;
  ctx.fill();
  drawWavyPill(0, 0.8, 1.3);
  ctx.fillStyle = pal.edgeInner;
  ctx.fill();

  // Main even watercolor wash fill
  drawWavyPill(0, 0, 0);
  if (opts.fill) {
    ctx.fillStyle = opts.fill;
  } else {
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    grad.addColorStop(0, pal.c0);
    grad.addColorStop(0.52, pal.c1);
    grad.addColorStop(1, pal.c2);
    ctx.fillStyle = grad;
  }
  ctx.fill();

  // Feathered radial pigment diffusion inside pill (no hard diagonal or elliptical cuts)
  ctx.save();
  drawWavyPill(0, 0, 0);
  ctx.clip();
  const bloomR = Math.max(w * 0.58, h * 1.2);
  const bloomGrad = ctx.createRadialGradient(x + w * 0.32, y + h * 0.34, 0, x + w * 0.32, y + h * 0.34, bloomR);
  bloomGrad.addColorStop(0, pal.bloom);
  bloomGrad.addColorStop(0.65, 'rgba(255, 255, 255, 0)');
  bloomGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = bloomGrad;
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);

  const poolR = Math.max(w * 0.52, h * 1.1);
  const poolGrad = ctx.createRadialGradient(x + w * 0.76, y + h * 0.68, 0, x + w * 0.76, y + h * 0.68, poolR);
  poolGrad.addColorStop(0, pal.pool);
  poolGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = poolGrad;
  ctx.fillRect(x - 2, y - 2, w + 4, h + 4);
  ctx.restore();

  if (text) {
    ctx.fillStyle = opts.textColor || pal.text;
    ctx.font = opts.font || wxFont.font(17, 400);
    ctx.textAlign = opts.textAlign || 'center';
    ctx.textBaseline = 'middle';
    const tx = opts.textX != null ? opts.textX : (x + w / 2);
    ctx.fillText(String(text), tx, y + h / 2 + 0.5);
  }
  ctx.restore();
}

function drawWatercolorCircle(ctx, cx, cy, r, opts = {}) {
  const mode = opts.mode || 'solo';
  const disabled = Boolean(opts.disabled);
  const lockedNeutral = Boolean(opts.lockedNeutral);
  const PAL = {
    solo: { c0: '#F8D89E', c1: '#F1C27A', edgeOuter: 'rgba(218, 162, 78, 0.10)', edgeInner: 'rgba(218, 162, 78, 0.16)', bloom: 'rgba(255, 250, 232, 0.18)' },
    versus: { c0: '#D8BE8C', c1: '#BFA16E', edgeOuter: 'rgba(232, 200, 134, 0.09)', edgeInner: 'rgba(232, 200, 134, 0.15)', bloom: 'rgba(255, 248, 224, 0.14)' },
    couple: { c0: '#F4C5C2', c1: '#E7A7A3', edgeOuter: 'rgba(216, 138, 136, 0.10)', edgeInner: 'rgba(216, 138, 136, 0.16)', bloom: 'rgba(255, 246, 246, 0.18)' }
  };
  let pal = PAL[mode] || PAL.solo;
  if (lockedNeutral) {
    pal = mode === 'versus'
      ? { c0: 'rgba(138, 148, 168, 0.34)', c1: 'rgba(104, 114, 134, 0.28)', edgeOuter: 'rgba(130, 140, 160, 0.06)', edgeInner: 'rgba(130, 140, 160, 0.10)', bloom: 'rgba(255, 255, 255, 0.06)' }
      : { c0: 'rgba(176, 168, 158, 0.38)', c1: 'rgba(154, 146, 138, 0.30)', edgeOuter: 'rgba(140, 132, 124, 0.06)', edgeInner: 'rgba(140, 132, 124, 0.10)', bloom: 'rgba(255, 255, 255, 0.10)' };
  } else if (opts.accentRgb) {
    pal = {
      c0: `rgba(${opts.accentRgb}, ${mode === 'versus' ? 0.92 : 0.88})`,
      c1: `rgba(${opts.accentRgb}, ${mode === 'versus' ? 0.74 : 0.72})`,
      edgeOuter: `rgba(${opts.accentRgb}, 0.11)`,
      edgeInner: `rgba(${opts.accentRgb}, 0.18)`,
      bloom: 'rgba(255, 252, 244, 0.22)'
    };
  }

  ctx.save();
  if (disabled) ctx.globalAlpha = opts.disabledAlpha != null ? opts.disabledAlpha : (lockedNeutral ? 0.72 : 0.58);

  // Soft multi-pass feathered outer watercolor edge
  ctx.fillStyle = pal.edgeOuter;
  ctx.beginPath();
  ctx.arc(cx, cy + 1.2, r + 3.0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = pal.edgeInner;
  ctx.beginPath();
  ctx.arc(cx, cy + 0.8, r + 1.4, 0, Math.PI * 2);
  ctx.fill();

  // Main watercolor wash disc
  const grad = ctx.createRadialGradient(cx - r * 0.24, cy - r * 0.24, r * 0.1, cx, cy, r * 1.05);
  grad.addColorStop(0, pal.c0);
  grad.addColorStop(1, pal.c1);
  ctx.fillStyle = opts.fill || grad;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();

  // Feathered radial pigment glow (no hard ellipse edge)
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.clip();
  const bloomGrad = ctx.createRadialGradient(cx - r * 0.22, cy - r * 0.26, 0, cx - r * 0.22, cy - r * 0.26, r * 0.92);
  bloomGrad.addColorStop(0, pal.bloom);
  bloomGrad.addColorStop(1, 'rgba(255, 255, 255, 0)');
  ctx.fillStyle = bloomGrad;
  ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
  ctx.restore();

  ctx.restore();
}

module.exports = {
  roundRectPath,
  drawCard,
  drawGlowCard,
  drawFallbackIcon,
  drawWatercolorPill,
  drawWatercolorBrushPill,
  drawWatercolorCircle,
  drawPill,
  drawPostageStamp,
  drawPostmark,
  drawWashiTape,
  drawHourglassStampIcon,
  drawStarBulbIcon,
  drawPauseIcon,
  drawThemeIcon,
  drawLuggageTag,
  drawDashedStar,
  drawDiePips,
  DICE_ANIM_TIMING,
  drawRollingDieOverlay,
  drawToast,
  HitRegistry
};
