const test = require('node:test');
const assert = require('node:assert/strict');
const Renderer = require('../src/render/watercolor-renderer.js');

function createMockCtx() {
  const ops = [];
  const grad = {
    addColorStop(offset, color) {
      ops.push(['addColorStop', offset, color]);
    }
  };
  return {
    ops,
    globalAlpha: 1,
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: '',
    shadowBlur: 0,
    shadowOffsetY: 0,
    save() { ops.push(['save']); },
    restore() { ops.push(['restore']); },
    translate(x, y) { ops.push(['translate', x, y]); },
    beginPath() { ops.push(['beginPath']); },
    closePath() { ops.push(['closePath']); },
    clip() { ops.push(['clip']); },
    moveTo(x, y) { ops.push(['moveTo', x, y]); },
    lineTo(x, y) { ops.push(['lineTo', x, y]); },
    quadraticCurveTo(cpx, cpy, x, y) { ops.push(['quadraticCurveTo', cpx, cpy, x, y]); },
    arc(x, y, r, s, e) { ops.push(['arc', x, y, r, s, e]); },
    ellipse(x, y, rx, ry, rot, s, e) { ops.push(['ellipse', x, y, rx, ry, rot, s, e]); },
    fillRect(x, y, w, h) { ops.push(['fillRect', x, y, w, h]); },
    fill() { ops.push(['fill']); },
    stroke() { ops.push(['stroke']); },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      ops.push(['createRadialGradient', x0, y0, r0, x1, y1, r1]);
      return grad;
    }
  };
}

test('Renderer palette tokens and easing curves match cozy spec', () => {
  assert.equal(Renderer.PALETTE.light.paperBg, '#FAF8F5');
  assert.equal(Renderer.PALETTE.dark.paperBg, '#1B222C');
  assert.equal(Renderer.PALETTE.light.players.length, 4);
  assert.equal(Renderer.PALETTE.dark.players.length, 4);

  assert.equal(Renderer.getSeatColor(1, false).hex, '#D97D64');
  assert.equal(Renderer.getSeatColor(4, true).hex, '#93BED6');
  assert.equal(Renderer.getSeatColor(5, false).hex, '#D97D64');

  assert.equal(Renderer.easeOutCubic(-0.5), 0);
  assert.equal(Renderer.easeOutCubic(0), 0);
  assert.equal(Renderer.easeOutCubic(1), 1);
  assert.equal(Renderer.easeOutCubic(2), 1);
  assert.ok(Renderer.easeOutCubic(0.5) > 0.5);

  assert.equal(Renderer.easeOutBack(0), 0);
  assert.equal(Renderer.easeOutBack(1), 1);
  assert.ok(Renderer.easeOutBack(0.7) > 1);
});

test('Renderer draws watercolor triangle, pencil line, paper backdrop, and all 5 star moods', () => {
  const ctx = createMockCtx();
  Renderer.renderPaperBackdrop(ctx, 360, 480, 2, false);
  Renderer.renderPaperBackdrop(ctx, 360, 480, 2, true);

  Renderer.drawWatercolorTriangle(
    ctx,
    { x: 100, y: 100 },
    { x: 200, y: 120 },
    { x: 140, y: 220 },
    '217, 125, 100',
    0.85,
    false,
    7
  );
  assert.ok(ctx.ops.some(op => op[0] === 'clip'));
  assert.ok(ctx.ops.some(op => op[0] === 'createRadialGradient'));

  Renderer.drawPencilLine(ctx, { x: 10, y: 20 }, { x: 180, y: 140 }, '#4A443F', 0.9, 13, 2.2);
  assert.ok(ctx.ops.some(op => op[0] === 'stroke'));

  for (const mood of ['idle', 'awake', 'happy', 'sad', 'dim']) {
    for (const isNight of [false, true]) {
      assert.doesNotThrow(() => {
        Renderer.drawChubbyStar(ctx, 120, 160, 10.5, {
          mood,
          isNight,
          t: 1500,
          phase: 0.7,
          bounceT: 0.4
        });
      });
    }
  }

  assert.doesNotThrow(() => {
    Renderer.drawGoldenHaloRipple(ctx, 265, 295, 1200, { isNight: false, baseR: 15, maxR: 46 });
    Renderer.drawGoldenHaloRipple(ctx, 265, 295, 2400, { isNight: true, baseR: 15, maxR: 46 });
    Renderer.drawHandDrawnGuideArrow(ctx, { x: 180, y: 135 }, { x: 265, y: 295 }, 4500, { alpha: 0.85, isNight: false });
    Renderer.drawHandDrawnGuideArrow(ctx, { x: 180, y: 135 }, { x: 265, y: 295 }, 4500, { alpha: 0, isNight: true });
  });
});
