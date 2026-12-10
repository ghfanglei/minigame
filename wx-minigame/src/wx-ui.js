'use strict';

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

  // Optional stacked-paper shadow underneath (hand-drawn postcard feel)
  if (opts.stacked) {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(opts.stackAngle || -0.015);
    roundRectPath(ctx, -w / 2 - 4, -h / 2 + 4, w + 8, h + 2, r);
    ctx.fillStyle = isNight ? 'rgba(18, 25, 36, 0.72)' : 'rgba(218, 198, 170, 0.55)';
    ctx.fill();
    ctx.restore();
  }

  if (opts.shadow !== false) {
    ctx.save();
    roundRectPath(ctx, x, y + 3, w, h, r);
    ctx.fillStyle = isNight ? 'rgba(0, 0, 0, 0.28)' : 'rgba(130, 112, 92, 0.12)';
    ctx.fill();
    ctx.restore();
  }

  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = opts.fill || (isNight ? '#212C3B' : '#FAF6EE');
  ctx.fill();

  // Hand-drawn double pencil border
  ctx.strokeStyle = opts.stroke || (isNight ? 'rgba(244,232,193,0.22)' : 'rgba(92,80,68,0.34)');
  ctx.lineWidth = opts.lineWidth != null ? opts.lineWidth : 1.3;
  ctx.stroke();

  if (opts.handDrawn !== false) {
    ctx.save();
    ctx.globalAlpha = 0.45;
    roundRectPath(ctx, x + 0.8, y + 0.6, w - 1.6, h - 1.2, Math.max(2, r - 1));
    ctx.strokeStyle = opts.stroke || (isNight ? 'rgba(244,232,193,0.14)' : 'rgba(92,80,68,0.22)');
    ctx.lineWidth = 0.8;
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
}

function drawWatercolorPill(ctx, x, y, w, h, text, opts = {}) {
  const isNight = Boolean(opts.isNight);
  const variant = opts.variant || (opts.active ? 'gold' : 'outline');
  const r = opts.radius != null ? opts.radius : h / 2;
  const disabled = Boolean(opts.disabled);

  ctx.save();
  if (disabled) ctx.globalAlpha = 0.48;

  if (opts.img) {
    ctx.drawImage(opts.img, x, y, w, h);
  } else {
  // Soft warm paper shadow
  ctx.save();
  roundRectPath(ctx, x, y + 3, w, h, r);
  ctx.fillStyle = isNight ? 'rgba(0,0,0,0.32)' : 'rgba(140, 118, 92, 0.16)';
  ctx.fill();
  ctx.restore();

  if (variant === 'gold') {
    // Outer cream sticker rim (matches concept art 05 / 03 / 04 / 08)
    roundRectPath(ctx, x - 3, y - 3, w + 6, h + 6, r + 3);
    ctx.fillStyle = isNight ? 'rgba(42, 52, 66, 0.82)' : 'rgba(253, 249, 242, 0.96)';
    ctx.fill();

    // Warm golden-ochre watercolor wash
    roundRectPath(ctx, x, y, w, h, r);
    const grad = ctx.createLinearGradient(x, y, x + w, y + h);
    if (isNight) {
      grad.addColorStop(0, '#C89B4F');
      grad.addColorStop(0.5, '#D8AD5E');
      grad.addColorStop(1, '#B9873E');
    } else {
      grad.addColorStop(0, '#E8C574');
      grad.addColorStop(0.45, '#DFB257');
      grad.addColorStop(1, '#E5BC64');
    }
    ctx.fillStyle = opts.fill || grad;
    ctx.fill();

    // Subtle organic watercolor bloom inside pill
    ctx.save();
    roundRectPath(ctx, x, y, w, h, r);
    ctx.clip();
    ctx.fillStyle = isNight ? 'rgba(255, 232, 170, 0.14)' : 'rgba(255, 246, 214, 0.32)';
    ctx.beginPath();
    ctx.ellipse(x + w * 0.28, y + h * 0.35, w * 0.32, h * 0.45, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = isNight ? 'rgba(158, 102, 34, 0.22)' : 'rgba(196, 140, 48, 0.22)';
    ctx.beginPath();
    ctx.ellipse(x + w * 0.78, y + h * 0.72, w * 0.3, h * 0.42, 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Hand-drawn ink outline
    roundRectPath(ctx, x, y, w, h, r);
    ctx.strokeStyle = isNight ? 'rgba(244, 224, 170, 0.48)' : 'rgba(116, 86, 46, 0.62)';
    ctx.lineWidth = 1.4;
    ctx.stroke();
  } else {
    // Outline paper pill (matches "递给朋友", "预览纸纹", "发给微信好友")
    roundRectPath(ctx, x, y, w, h, r);
    ctx.fillStyle = opts.fill || (isNight ? 'rgba(33, 44, 59, 0.92)' : '#FAF6EE');
    ctx.fill();
    ctx.strokeStyle = opts.stroke || (isNight ? 'rgba(244, 232, 193, 0.34)' : 'rgba(92, 80, 68, 0.56)');
    ctx.lineWidth = opts.lineWidth || 1.3;
    ctx.stroke();
    ctx.save();
    ctx.globalAlpha = 0.4;
    roundRectPath(ctx, x + 1, y + 0.8, w - 2, h - 1.6, Math.max(2, r - 1));
    ctx.stroke();
    ctx.restore();
  }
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
  roundRectPath(ctx, x, y, w, h, r);
  if (opts.fill) {
    ctx.fillStyle = opts.fill;
  } else if (active) {
    ctx.fillStyle = opts.activeFill || (isNight ? '#D99B52' : '#E3BA62');
  } else {
    ctx.fillStyle = isNight ? 'rgba(35, 45, 59, 0.92)' : 'rgba(250, 246, 238, 0.95)';
  }
  ctx.fill();

  if (opts.stroke || !active) {
    ctx.strokeStyle = opts.stroke || (isNight ? 'rgba(244,232,193,0.28)' : 'rgba(92,80,68,0.34)');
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

  if (opts.img) {
    ctx.drawImage(opts.img, -w / 2, -h / 2, w, h);
  } else {
  // Outer stamp paper with scalloped notches
  ctx.fillStyle = opts.paperFill || (isNight ? '#283344' : '#FBF7EE');
  ctx.strokeStyle = opts.borderColor || (isNight ? 'rgba(244,232,193,0.4)' : 'rgba(116,96,78,0.55)');
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.rect(-w / 2, -h / 2, w, h);
  ctx.fill();
  ctx.stroke();

  // Inner colored stamp frame
  const pad = opts.pad != null ? opts.pad : 4;
  ctx.fillStyle = opts.innerFill || (isNight ? 'rgba(217, 134, 102, 0.32)' : 'rgba(217, 148, 114, 0.42)');
  ctx.fillRect(-w / 2 + pad, -h / 2 + pad, w - pad * 2, h - pad * 2);
  ctx.strokeStyle = opts.innerStroke || (isNight ? 'rgba(244,232,193,0.35)' : 'rgba(128,88,66,0.55)');
  ctx.lineWidth = 0.9;
  ctx.strokeRect(-w / 2 + pad, -h / 2 + pad, w - pad * 2, h - pad * 2);
  }

  if (opts.text) {
    ctx.fillStyle = opts.textColor || (isNight ? '#F4E8C1' : '#5E3A26');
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
  ctx.beginPath();
  ctx.moveTo(x + 12, y);
  ctx.lineTo(x + w, y);
  ctx.lineTo(x + w, y + h);
  ctx.lineTo(x + 12, y + h);
  ctx.lineTo(x, y + h / 2);
  ctx.closePath();
  ctx.fillStyle = isNight ? 'rgba(206, 134, 96, 0.32)' : 'rgba(216, 152, 118, 0.45)';
  ctx.fill();
  ctx.strokeStyle = isNight ? 'rgba(244, 232, 193, 0.45)' : 'rgba(130, 86, 62, 0.65)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  // Eyelet hole
  ctx.beginPath();
  ctx.arc(x + 11, y + h / 2, 3, 0, Math.PI * 2);
  ctx.fillStyle = isNight ? '#1B2432' : '#FAF6EE';
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = isNight ? '#F4E8C1' : '#5A3A28';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '10px sans-serif';
  ctx.fillText(topText, x + w * 0.58, y + h * 0.33);
  ctx.font = '600 13px sans-serif';
  ctx.fillText(bottomText, x + w * 0.58, y + h * 0.7);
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

function drawRollingDieOverlay(ctx, cx, cy, anim, now, isNight) {
  if (!anim) return;
  const elapsed = now - anim.startedAt;
  const rollMs = 460;
  const settleMs = 260;
  const holdMs = 360;
  const totalMs = rollMs + settleMs + holdMs;
  if (elapsed < 0 || elapsed > totalMs) return;

  const isPlayer = anim.isMe !== undefined ? Boolean(anim.isMe) : (anim.seat === 1);
  const rollerName = anim.rollerName || (isPlayer ? '你' : 'AI');
  const accent = isPlayer
    ? (isNight ? '#F4E8C1' : '#C78A3B')
    : (isNight ? '#9CC4E4' : '#5E86A6');
  const cardFill = isNight ? '#243040' : '#FBF7EF';

  let jumpY = 0;
  let angle = 0;
  let scale = 1;
  let alpha = 1;
  let shownValue = anim.value;

  if (elapsed < rollMs) {
    const p = elapsed / rollMs;
    jumpY = -Math.sin(p * Math.PI) * 56;
    angle = p * Math.PI * 2.4;
    scale = 0.88 + Math.sin(p * Math.PI) * 0.24;
    const tick = Math.floor(elapsed / 65);
    shownValue = ((tick * 5 + anim.seed) % 6) + 1;
  } else if (elapsed < rollMs + settleMs) {
    const q = (elapsed - rollMs) / settleMs;
    jumpY = -Math.sin(q * Math.PI) * 12 * (1 - q);
    angle = (1 - q) * 0.18;
    scale = 1 + Math.sin(q * Math.PI) * 0.18;
    shownValue = anim.value;
  } else {
    const r = (elapsed - rollMs - settleMs) / holdMs;
    alpha = r > 0.55 ? Math.max(0, 1 - (r - 0.55) / 0.45) : 1;
    shownValue = anim.value;
  }

  ctx.save();
  ctx.globalAlpha = alpha;

  // Ground shadow
  const shadowScale = Math.max(0.45, 1 + jumpY / 110);
  ctx.fillStyle = isNight ? 'rgba(0,0,0,0.45)' : 'rgba(74, 64, 54, 0.22)';
  ctx.beginPath();
  ctx.ellipse(cx, cy + 34, 28 * shadowScale, 8 * shadowScale, 0, 0, Math.PI * 2);
  ctx.fill();

  // 3D-feel tumbling die body
  const dieSize = 58;
  ctx.save();
  ctx.translate(cx, cy + jumpY);
  ctx.rotate(angle);
  ctx.scale(scale, scale);

  roundRectPath(ctx, -dieSize / 2, -dieSize / 2, dieSize, dieSize, 13);
  ctx.fillStyle = cardFill;
  ctx.fill();
  ctx.strokeStyle = accent;
  ctx.lineWidth = 2.6;
  ctx.stroke();

  // Inner highlight rim
  roundRectPath(ctx, -dieSize / 2 + 3, -dieSize / 2 + 3, dieSize - 6, dieSize - 6, 10);
  ctx.strokeStyle = isNight ? 'rgba(255,255,255,0.12)' : 'rgba(255,255,255,0.75)';
  ctx.lineWidth = 1.2;
  ctx.stroke();

  drawDiePips(ctx, 0, 0, dieSize - 10, shownValue, accent);
  ctx.restore();

  // Label pill once settled (or rolling)
  const label = elapsed < rollMs
    ? (isPlayer ? '掷骰中…' : `${rollerName} 掷骰中…`)
    : (isPlayer ? `你掷出 ${anim.value} 点` : `${rollerName} 掷出 ${anim.value} 点`);
  drawPill(ctx, cx - 64, cy + 48, 128, 28, label, {
    isNight,
    radius: 14,
    fill: isNight ? 'rgba(26, 35, 48, 0.92)' : 'rgba(251, 247, 239, 0.94)',
    stroke: accent,
    lineWidth: 1.4,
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

module.exports = {
  roundRectPath,
  drawCard,
  drawWatercolorPill,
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
  drawRollingDieOverlay,
  drawToast,
  HitRegistry
};
