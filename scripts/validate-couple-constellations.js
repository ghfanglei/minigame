#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');
const Engine = require('../engine.js');

const ROOT = path.resolve(__dirname, '..');
const REQUIRED_KEYS = ['classic', 'couple_heart', 'couple_moon', 'couple_twin', 'couple_infinity'];
const MIN_STARS = 10;
const MAX_STARS = 14;
const MIN_PAIR_DIST = 56.0;
const MIN_TRIPLE_ALTITUDE = 4.0;

function dist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function cross(a, b, c) {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function validateConstellation(key, tpl) {
  const errors = [];
  if (!tpl || !Array.isArray(tpl.coords)) {
    return { key, ok: false, errors: ['missing coords'] };
  }
  const pts = tpl.coords;
  if (pts.length < MIN_STARS || pts.length > MAX_STARS) {
    errors.push(`star count ${pts.length} out of [${MIN_STARS}, ${MAX_STARS}]`);
  }

  for (let i = 0; i < pts.length; i++) {
    const [x, y] = pts[i];
    if (x < 40 || x > 320 || y < 56 || y > 424) {
      errors.push(`star #${i} (${x}, ${y}) out of safe canonical bounds`);
    }
  }

  let minDist = Infinity;
  let minAlt = Infinity;
  for (let i = 0; i < pts.length; i++) {
    for (let j = i + 1; j < pts.length; j++) {
      const d = dist(pts[i], pts[j]);
      if (d < minDist) minDist = d;
      if (d < MIN_PAIR_DIST) {
        errors.push(`pair (${i}, ${j}) too close: ${d.toFixed(1)}px < ${MIN_PAIR_DIST}px`);
      }
      for (let k = j + 1; k < pts.length; k++) {
        const area2 = Math.abs(cross(pts[i], pts[j], pts[k]));
        const maxSide = Math.max(dist(pts[i], pts[j]), dist(pts[j], pts[k]), dist(pts[k], pts[i]));
        const alt = maxSide > 0 ? area2 / maxSide : 0;
        if (alt < minAlt) minAlt = alt;
        if (alt < MIN_TRIPLE_ALTITUDE) {
          errors.push(`triple (${i}, ${j}, ${k}) near-collinear: altitude ${alt.toFixed(2)}px < ${MIN_TRIPLE_ALTITUDE}px`);
        }
      }
    }
  }

  // Verify frontend local couple & cloud room match states stay identical
  const localMatch = Engine.createMatchState({ mode: 'couple', presetKey: key, playerCount: 2, seed: 42 });
  const roomMatch = Engine.createMatchState({ mode: 'room', presetKey: key, playerCount: 2, seed: 42 });
  if (localMatch.stars.length !== pts.length || roomMatch.stars.length !== pts.length) {
    errors.push('createMatchState star count mismatch');
  }
  for (let i = 0; i < pts.length; i++) {
    if (localMatch.stars[i].x !== roomMatch.stars[i].x || localMatch.stars[i].y !== roomMatch.stars[i].y) {
      errors.push(`local vs room coordinate mismatch at star #${i}`);
      break;
    }
  }
  const moves = Engine.getAllValidMoves(localMatch);
  if (!moves || moves.length < pts.length) {
    errors.push(`insufficient initial valid moves: ${moves ? moves.length : 0}`);
  }

  return {
    key,
    name: tpl.name,
    count: pts.length,
    minDist,
    minAlt,
    validMoves: moves.length,
    ok: errors.length === 0,
    errors
  };
}

function runValidation() {
  const results = [];
  let allOk = true;

  for (const key of REQUIRED_KEYS) {
    const res = validateConstellation(key, Engine.COUPLE_CONSTELLATIONS && Engine.COUPLE_CONSTELLATIONS[key]);
    results.push(res);
    if (!res.ok) allOk = false;
  }

  // Verify engine sync between root, wx-minigame/shared, and cloudfunctions/starGame/shared
  const rootBuf = fs.readFileSync(path.join(ROOT, 'engine.js'));
  const wxSharedBuf = fs.readFileSync(path.join(ROOT, 'wx-minigame/shared/engine.js'));
  const cloudBuf = fs.readFileSync(path.join(ROOT, 'wx-minigame/cloudfunctions/starGame/shared/engine.js'));
  const synced = rootBuf.equals(wxSharedBuf) && rootBuf.equals(cloudBuf);
  if (!synced) allOk = false;

  if (require.main === module) {
    console.log('[validate-couple-constellations] Checking 4 romantic constellations...');
    for (const r of results) {
      const status = r.ok ? 'PASS' : 'FAIL';
      console.log(`  [${status}] ${r.key} (${r.name}): ${r.count} stars, minDist=${r.minDist.toFixed(1)}px, minAlt=${r.minAlt.toFixed(1)}px, validMoves=${r.validMoves}`);
      for (const e of r.errors) console.error(`    - ${e}`);
    }
    console.log(`  [${synced ? 'PASS' : 'FAIL'}] engine.js byte-identical across root / wx-minigame/shared / cloudfunctions/starGame/shared`);
    process.exit(allOk ? 0 : 1);
  }

  return { allOk, synced, results };
}

if (require.main === module) {
  runValidation();
}

module.exports = { validateConstellation, runValidation };
