'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createAppServer } = require('../server.js');

const PYTHON_E2E_SCRIPT = String.raw`
import json
import re
import sys
from playwright.sync_api import sync_playwright

base_url = sys.argv[1]
BANNED_RE = re.compile(r"(失败|GAME OVER|挑战结束|你输了|请重新挑战)")

def click_star(page, idx):
    pt = page.evaluate("""(idx) => {
        const dbg = window.__tsDebug;
        const st = dbg.getState();
        const star = st.stars[idx];
        const rect = document.getElementById('gameCanvas').getBoundingClientRect();
        const vp = window.ThirdStarEngine.computeViewportTransform(st.w, st.h);
        return {
            x: rect.left + vp.offsetX + star.x * vp.scale,
            y: rect.top + vp.offsetY + star.y * vp.scale
        };
    }""", idx)
    page.mouse.click(pt["x"], pt["y"])

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='/usr/bin/google-chrome')
    context = browser.new_context(viewport={"width": 375, "height": 812})
    page = context.new_page()
    page_errors = []
    page.on("pageerror", lambda err: page_errors.append(str(err)))

    page.goto(base_url, wait_until="networkidle")

    # 1. Home metrics & zero vertical overflow & zero banned words
    home_metrics = page.evaluate("""() => {
        const appEl = document.getElementById('app');
        const tabsEl = document.getElementById('homeModeTabs');
        return {
            appScrollH: appEl.scrollHeight,
            appClientH: appEl.clientHeight,
            tabsScrollW: tabsEl.scrollWidth,
            tabsClientW: tabsEl.clientWidth,
            pickerHidden: document.getElementById('stagePicker').classList.contains('hidden'),
            homeVisible: !document.getElementById('homeScreen').classList.contains('hidden'),
            bodyText: document.body.innerText
        };
    }""")
    assert home_metrics["homeVisible"], "homeScreen should be visible on boot"
    assert home_metrics["pickerHidden"], "stagePicker should be hidden by default"
    assert home_metrics["appScrollH"] <= home_metrics["appClientH"] + 1, f"Home overflow: {home_metrics}"
    assert home_metrics["tabsScrollW"] <= home_metrics["tabsClientW"] + 1, f"Tabs overflow: {home_metrics}"
    assert not BANNED_RE.search(home_metrics["bodyText"]), "Home contains banned copy"

    # 2. Complete 3-step guided tutorial and transition automatically into streak Stage 1
    page.click('[data-home-mode="tutorial"]')
    page.click('#btnStartJourney')
    page.wait_for_function("""() => {
        const st = window.__tsDebug.getState();
        const sb = window.__tsDebug.getStageB();
        return st.screen === 'game' && st.mode === 'tutorial' && sb.tutorialStep === 1 && st.phase === 'draw';
    }""")
    click_star(page, 0)
    click_star(page, 2)

    page.wait_for_function("""() => {
        const st = window.__tsDebug.getState();
        const sb = window.__tsDebug.getStageB();
        return st.mode === 'tutorial' && sb.tutorialStep === 2 && st.phase === 'draw';
    }""")
    click_star(page, 1)
    click_star(page, 3)

    page.wait_for_function("""() => {
        const st = window.__tsDebug.getState();
        const sb = window.__tsDebug.getStageB();
        return st.mode === 'tutorial' && sb.tutorialStep === 3 && st.phase === 'draw';
    }""")
    click_star(page, 0)
    click_star(page, 1)

    page.wait_for_function("""() => {
        const st = window.__tsDebug.getState();
        const sb = window.__tsDebug.getStageB();
        return st.mode === 'streak' && sb.stageNum === 1 && Boolean(sb.runId) && st.phase === 'roll';
    }""")

    # 3. Roll dice, test Hint Web mock ad + BUSY lock, draw edge, then test Rewind
    page.locator('#btnOrb').click(force=True)
    page.wait_for_function("""() => {
        const st = window.__tsDebug.getState();
        return st.mode === 'streak' && st.turn === 1 && st.phase === 'draw' && st.stepsLeft >= 1;
    }""")

    page.click('#btnHint')
    busy_while_ad = page.evaluate("() => Boolean(window.__tsDebug.adManager && window.__tsDebug.adManager.busy)")
    assert busy_while_ad, "AdManager should enter busy lock while mock ad plays"

    page.wait_for_function("""() => {
        const sb = window.__tsDebug.getStageB();
        return sb.hintsLeft === 1 && Boolean(sb.hintEdge);
    }""")
    hint_move = page.evaluate("() => window.__tsDebug.getStageB().hintEdge")
    click_star(page, hint_move["a"])
    click_star(page, hint_move["b"])
    page.wait_for_function("() => window.__tsDebug.getState().edges.length === 1")

    page.click('#btnRewind')
    page.wait_for_function("""() => {
        const sb = window.__tsDebug.getStageB();
        return sb.engineState && sb.engineState.rewindsUsed === 1 && window.__tsDebug.getState().edges.length === 0;
    }""")

    game_text = page.evaluate("() => document.body.innerText")
    assert not BANNED_RE.search(game_text), "Gameplay screen contains banned copy"

    page.click('#btnBackHome')
    page.wait_for_selector('#homeScreen:not(.hidden)')

    # 4. Leaderboard modal: daily/weekly switch + blocked nickname + valid nickname
    page.click('#btnLeaderboard')
    page.wait_for_selector('#leaderboardOverlay:not(.hidden)')

    page.click('[data-lb-type="weekly"]')
    page.wait_for_function("""() => {
        const tab = document.querySelector('[data-lb-type="weekly"]');
        return tab && tab.classList.contains('active') && window.__tsDebug.getStageB().lbType === 'weekly';
    }""")

    page.click('[data-lb-type="daily"]')
    page.fill('#inpLbNick', '加微123')
    page.click('#btnSaveNick')
    page.wait_for_function("""() => {
        const bar = document.getElementById('lbMeBar');
        return bar && bar.textContent.includes('受限');
    }""")

    page.fill('#inpLbNick', '观星小鹿')
    page.click('#btnSaveNick')
    page.wait_for_function("""() => {
        const bar = document.getElementById('lbMeBar');
        return bar && bar.textContent.includes('已保存');
    }""")

    page.click('#btnCloseLb')
    page.wait_for_selector('#leaderboardOverlay', state='hidden')

    # 5. Collection modal: switch theme + trial unlock + apply theme
    page.click('#btnCollection')
    page.wait_for_selector('#collectionOverlay:not(.hidden)')

    page.click('[data-theme-id="summer_firefly"]')
    page.wait_for_function("() => document.getElementById('colThemeTitle').textContent === '夏夜萤火'")

    page.click('#btnSkinTry')
    page.wait_for_function("""() => {
        const sb = window.__tsDebug.getStageB();
        return sb.collection && sb.collection.selectedTheme === 'summer_firefly';
    }""")

    apply_state = page.evaluate("""() => ({
        text: document.getElementById('btnApplyTheme').textContent,
        disabled: document.getElementById('btnApplyTheme').disabled
    })""")
    assert apply_state["text"] == "正在使用此纸纹", apply_state
    assert apply_state["disabled"] is True, apply_state

    page.click('#btnCloseCol')
    page.wait_for_selector('#collectionOverlay', state='hidden')

    final_text = page.evaluate("() => document.body.innerText")
    assert not BANNED_RE.search(final_text), "Final DOM contains banned copy"
    assert len(page_errors) == 0, f"Unexpected pageerrors: {page_errors}"
    print(json.dumps({"ok": True, "errors": page_errors}))
    browser.close()
`;

function runPythonE2E(baseUrl) {
  return new Promise((resolve, reject) => {
    const child = spawn('python3', ['-c', PYTHON_E2E_SCRIPT, baseUrl], {
      stdio: ['ignore', 'pipe', 'pipe']
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) {
        resolve(stdout);
      } else {
        reject(new Error(`Python Playwright E2E failed (exit ${code}):\n${stderr || stdout}`));
      }
    });
  });
}

test('Stage B Playwright E2E: tutorial -> streak -> hint/rewind -> leaderboard -> collection on 375x812', async (t) => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ts-stage-b-ui-'));
  const tmpLb = path.join(tmpDir, 'daily-lb.json');
  const app = createAppServer({ leaderboardFile: tmpLb, tickIntervalMs: 100 });
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  t.after(async () => {
    await app.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  const out = await runPythonE2E(baseUrl);
  const parsed = JSON.parse(out.trim().split('\n').pop());
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.errors, []);
});
