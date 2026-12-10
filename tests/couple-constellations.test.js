'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../engine.js');
const { runValidation } = require('../scripts/validate-couple-constellations.js');
const { ASSET_MANIFEST, CORE_PRELOAD_KEYS } = require('../wx-minigame/src/wx-assets.js');

test('all 4 couple constellations pass strict geometry and sync validation', () => {
  const report = runValidation();
  assert.equal(report.synced, true, 'engine.js must be synced across root, wx-minigame/shared, and cloudfunctions');
  assert.equal(report.allOk, true, JSON.stringify(report.results, null, 2));
  assert.equal(report.results.length, 4);
  for (const item of report.results) {
    assert.ok(item.count >= 10 && item.count <= 14);
    assert.ok(item.minDist >= 56);
    assert.ok(item.minAlt >= 4);
  }
});

test('couple mode match supports 2 human seats and couple presets in MULTI_PRESETS', () => {
  for (const key of ['couple_heart', 'couple_moon', 'couple_twin', 'couple_infinity']) {
    assert.ok(Engine.MULTI_PRESETS[key], `missing MULTI_PRESETS.${key}`);
    assert.equal(Engine.MULTI_PRESETS[key].isCouple, true);
    const state = Engine.createMatchState({
      mode: 'couple',
      presetKey: key,
      playerCount: 2,
      seed: 101,
      seats: [
        { seat: 1, name: '我', type: 'human' },
        { seat: 2, name: 'TA', type: 'human' }
      ]
    });
    assert.equal(state.playerCount, 2);
    assert.equal(state.seats[0].type, 'human');
    assert.equal(state.seats[1].type, 'human');
    assert.equal(state.config.isCouple, true);
    assert.equal(state.config.allowReroll, false);
    assert.equal(state.config.allowBank, false);
  }
});

test('wx-assets manifest registers all 3 mode wallpapers and 12 hand-drawn icons', () => {
  const expectedKeys = [
    'bgSolo', 'bgVersus', 'bgCouple',
    'iconModeSolo', 'iconModeVersus', 'iconModeCouple', 'iconDice',
    'iconRank', 'iconJournal', 'iconSoundOn', 'iconSoundOff',
    'iconBack', 'iconPause', 'iconShare', 'iconSave'
  ];
  for (const k of expectedKeys) {
    assert.ok(ASSET_MANIFEST[k], `missing ASSET_MANIFEST.${k}`);
    assert.ok(CORE_PRELOAD_KEYS.includes(k), `missing ${k} in CORE_PRELOAD_KEYS`);
  }
});
