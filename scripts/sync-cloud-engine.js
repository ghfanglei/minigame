#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const SOURCE_ENGINE = path.join(ROOT_DIR, 'engine.js');
const TARGETS = [
  path.join(ROOT_DIR, 'wx-minigame', 'shared', 'engine.js'),
  path.join(ROOT_DIR, 'wx-minigame', 'cloudfunctions', 'starGame', 'shared', 'engine.js')
];

function syncCloudEngine(opts = {}) {
  const quiet = Boolean(opts.quiet);
  const srcPath = opts.source || SOURCE_ENGINE;
  const targets = opts.targets || TARGETS;

  if (!fs.existsSync(srcPath)) {
    throw new Error(`Missing source engine file: ${srcPath}`);
  }

  const content = fs.readFileSync(srcPath);
  const synced = [];
  for (const dest of targets) {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
    synced.push(path.relative(ROOT_DIR, dest).replace(/\\/g, '/'));
  }

  if (!quiet) {
    console.log(`[sync-cloud-engine] Synced engine.js (${content.length} bytes) -> ${synced.join(', ')}`);
  }

  return { bytes: content.length, synced };
}

if (require.main === module) {
  try {
    syncCloudEngine();
  } catch (err) {
    console.error(`[sync-cloud-engine] FAILED: ${err.message}`);
    process.exit(1);
  }
}

module.exports = { syncCloudEngine, SOURCE_ENGINE, TARGETS };
