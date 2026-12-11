'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const wxFlavor = require('../wx-minigame/src/wx-flavor.js');

function createDummyCtx() {
  const texts = [];
  return {
    texts,
    textAlign: 'center',
    measureText(s) { return { width: String(s || '').length * 10 }; },
    fillText(s) { texts.push(String(s)); }
  };
}

test('wx-flavor AI chatter respects turn cooldown and returns faded render state', () => {
  const chatter = wxFlavor.createAiChatter();
  const t0 = 10_000;

  const first = chatter.trigger('steal', t0, 1);
  assert.ok(first && typeof first.text === 'string');

  // Cooldown active: should not emit immediately on next call
  const second = chatter.trigger('steal', t0 + 100, 2);
  assert.equal(second, null);

  const stMid = chatter.getRenderState(t0 + 400);
  assert.ok(stMid && stMid.text === first.text && stMid.alpha > 0.9);

  // Expired after BUBBLE_TOTAL_MS
  const stEnd = chatter.getRenderState(t0 + wxFlavor.BUBBLE_TOTAL_MS + 10);
  assert.equal(stEnd, null);

  // Advance turns past cooldown
  for (let i = 0; i < wxFlavor.BUBBLE_COOLDOWN_TURNS; i++) {
    chatter.onTurnAdvance();
  }
  const third = chatter.trigger('steal', t0 + wxFlavor.BUBBLE_TOTAL_MS + 500, 3);
  assert.ok(third && typeof third.text === 'string');
});

test('wx-flavor starWhisper, spacedText, meteorScheduler, and Stage 3 chapterTint work deterministically', () => {
  const w1 = wxFlavor.pickStarWhisper({ mode: 'streak', myTris: 5, streak: 2, won: true });
  assert.ok(typeof w1 === 'string' && w1.includes('2'));
  const wCouple = wxFlavor.pickStarWhisper({ mode: 'couple', myTris: 7, won: true });
  assert.ok(wCouple.includes('交汇'));

  const ctx = createDummyCtx();
  wxFlavor.drawSpacedText(ctx, '星河微光', 180, 100, 2);
  assert.deepEqual(ctx.texts, ['星', '河', '微', '光']);

  const tint1 = wxFlavor.getChapterTint(1);
  const tint4 = wxFlavor.getChapterTint(4);
  assert.ok(tint1 && tint1.rgba && tint1.accent);
  assert.ok(tint4 && tint4.rgba && tint4.accent);
  assert.notEqual(tint1.key, tint4.key);

  const meteor = wxFlavor.createMeteorScheduler(() => 0.5);
  meteor.reset(1000);
  assert.equal(meteor.update(5000, 390, 96), null);
  const active = meteor.update(20000, 390, 96);
  assert.ok(active && typeof active.alpha === 'number');
});
