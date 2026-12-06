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
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = opts.fill || (isNight ? '#212A37' : '#FDFBF7');
  ctx.fill();
  ctx.strokeStyle = opts.stroke || (isNight ? 'rgba(244,232,193,0.14)' : 'rgba(120,114,106,0.18)');
  ctx.lineWidth = opts.lineWidth != null ? opts.lineWidth : 1.2;
  ctx.stroke();
  ctx.restore();
}

function drawPill(ctx, x, y, w, h, text, opts = {}) {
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
    ctx.fillStyle = opts.activeFill || (isNight ? '#D97D64' : '#4A443F');
  } else {
    ctx.fillStyle = isNight ? 'rgba(35, 45, 59, 0.92)' : 'rgba(255, 253, 249, 0.94)';
  }
  ctx.fill();

  if (opts.stroke || !active) {
    ctx.strokeStyle = opts.stroke || (isNight ? 'rgba(244,232,193,0.2)' : 'rgba(120,114,106,0.22)');
    ctx.lineWidth = opts.lineWidth || 1.1;
    ctx.stroke();
  }

  ctx.fillStyle = opts.textColor || (active
    ? '#FFFFFF'
    : (isNight ? '#F4E8C1' : '#4A443F'));
  ctx.font = opts.font || '13px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(String(text || ''), x + w / 2, y + h / 2 + (opts.subText ? -6 : 0.5));

  if (opts.subText) {
    ctx.fillStyle = opts.subColor || (active ? 'rgba(255,255,255,0.82)' : (isNight ? '#9AA5B4' : '#8C827A'));
    ctx.font = opts.subFont || '10.5px sans-serif';
    ctx.fillText(String(opts.subText), x + w / 2, y + h / 2 + 10);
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

function drawWashiTape(ctx, x, y, w, h, angleRad, fill) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angleRad || 0);
  ctx.fillStyle = fill || 'rgba(217, 167, 90, 0.34)';
  ctx.fillRect(-w / 2, -h / 2, w, h);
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
  ctx.fillStyle = isNight ? 'rgba(244, 232, 193, 0.94)' : 'rgba(74, 68, 63, 0.94)';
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
  drawPill,
  drawDiePips,
  drawWashiTape,
  drawToast,
  HitRegistry
};
