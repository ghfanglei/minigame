#!/usr/bin/env node
'use strict';

const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const WX_DIR = path.join(ROOT_DIR, 'wx-minigame');
const MAX_MAIN_PACKAGE_BYTES = Math.floor(2.2 * 1024 * 1024);

const COPY_MANIFEST = [
  ['engine.js', 'shared/engine.js'],
  ['engine.js', 'cloudfunctions/starGame/shared/engine.js'],
  ['src/core/streak-config.js', 'shared/streak-config.js'],
  ['src/data/collection-catalog.js', 'shared/collection-catalog.js'],
  ['src/platform/adapter.js', 'shared/adapter.js'],
  ['src/platform/ad-manager.js', 'shared/ad-manager.js'],
  ['src/render/watercolor-renderer.js', 'shared/watercolor-renderer.js'],
  ['assets/icon-144.png', 'assets/icon-144.png'],
  ['assets/icon-512.png', 'assets/icon-512.png']
];

function walkSizes(dirPath, rootBase = dirPath, entries = []) {
  if (!fs.existsSync(dirPath)) return entries;
  const items = fs.readdirSync(dirPath, { withFileTypes: true });
  for (const item of items) {
    if (item.name === '.DS_Store' || item.name === 'node_modules' || item.name === 'cloudfunctions') continue;
    const fullPath = path.join(dirPath, item.name);
    if (item.isDirectory()) {
      walkSizes(fullPath, rootBase, entries);
    } else if (item.isFile()) {
      const st = fs.statSync(fullPath);
      entries.push({
        file: path.relative(rootBase, fullPath).replace(/\\/g, '/'),
        bytes: st.size
      });
    }
  }
  return entries;
}

function syncWxMinigame(opts = {}) {
  const quiet = Boolean(opts.quiet);
  const wxDir = opts.wxDir || WX_DIR;
  const copied = [];

  for (const [srcRel, destRel] of COPY_MANIFEST) {
    const srcAbs = path.join(ROOT_DIR, srcRel);
    const destAbs = path.join(wxDir, destRel);
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Missing shared source file: ${srcRel}`);
    }
    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcAbs, destAbs);
    copied.push(destRel);
  }

  const files = walkSizes(wxDir).sort((a, b) => b.bytes - a.bytes);
  const totalBytes = files.reduce((sum, f) => sum + f.bytes, 0);
  const totalKB = (totalBytes / 1024).toFixed(1);
  const totalMB = (totalBytes / (1024 * 1024)).toFixed(3);
  const withinBudget = totalBytes <= MAX_MAIN_PACKAGE_BYTES;

  if (!quiet) {
    console.log(`[sync-wx-minigame] Synced ${copied.length} shared assets into wx-minigame/`);
    for (const f of files) {
      console.log(`  - ${f.file}: ${(f.bytes / 1024).toFixed(1)} KB`);
    }
    console.log(`[sync-wx-minigame] Total main package: ${totalKB} KB (${totalMB} MB / limit 2.200 MB)`);
  }

  if (!withinBudget) {
    throw new Error(`wx-minigame package size ${totalBytes} exceeds limit ${MAX_MAIN_PACKAGE_BYTES}`);
  }

  return {
    copied,
    files,
    totalBytes,
    withinBudget,
    limitBytes: MAX_MAIN_PACKAGE_BYTES
  };
}

if (require.main === module) {
  try {
    syncWxMinigame();
  } catch (err) {
    console.error(`[sync-wx-minigame] FAILED: ${err.message}`);
    process.exit(1);
  }
}

module.exports = {
  COPY_MANIFEST,
  MAX_MAIN_PACKAGE_BYTES,
  syncWxMinigame,
  walkSizes
};
