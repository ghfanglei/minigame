const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');
const { createAppServer } = require('../server.js');

test('UI smoke: 3P online room sync, 375x812 no-overflow HUD, stage & daily modes with 0 pageerror', async () => {
  const tmpLb = path.join(os.tmpdir(), `ts-ui-lb-${Date.now()}.json`);
  const app = createAppServer({ leaderboardFile: tmpLb, tickIntervalMs: 100 });
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res));
  const { port } = app.server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  const pyScript = `
import sys, json, time
from playwright.sync_api import sync_playwright

base_url = sys.argv[1]
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True, executable_path='/usr/bin/google-chrome')
    ctx1 = browser.new_context(viewport={'width': 375, 'height': 812})
    ctx2 = browser.new_context(viewport={'width': 375, 'height': 812})
    p1 = ctx1.new_page()
    p2 = ctx2.new_page()
    p1.on('pageerror', lambda e: (print('P1_PAGEERROR:', e, flush=True), errors.append(f'p1 pageerror: {e}')))
    p2.on('pageerror', lambda e: (print('P2_PAGEERROR:', e, flush=True), errors.append(f'p2 pageerror: {e}')))

    # 1. 首页显示「多人对弈」，点击打开 #lobbyOverlay
    p1.goto(base_url, wait_until='networkidle')
    pvp_text = p1.locator('#btnPvP').inner_text()
    assert '多人对弈' in pvp_text, f'Expected 多人对弈 in #btnPvP, got {pvp_text!r}'
    p1.click('#btnPvP')
    p1.wait_for_selector('#lobbyOverlay:not(.hidden)', timeout=3000)

    # 2. 窗口 1 创建 3 人房间
    p1.click('[data-lobby-count="3"]')
    p1.wait_for_timeout(250)
    p1.click('#btnLobbyCreate')
    p1.wait_for_selector('#lobbyCodeText', timeout=5000)
    p1.wait_for_function("() => /^[A-Z0-9]{4}$/.test((document.querySelector('#lobbyCodeText')?.textContent || '').trim())", timeout=5000)
    room_code = p1.locator('#lobbyCodeText').inner_text().strip()

    # 窗口 2 通过 ?room=XXXX 自动入座 mySeat === 2
    p2.goto(f'{base_url}/?room={room_code}', wait_until='networkidle')
    p2.wait_for_selector('#lobbyOverlay:not(.hidden)', timeout=5000)
    try:
        p2.wait_for_function("() => document.querySelectorAll('#lobbySeats .seat-pill.occupied').length >= 2", timeout=5000)
    except Exception as ex:
        print('P2_DEBUG:', p2.evaluate("() => ({ code: document.querySelector('#lobbyCodeText')?.textContent, seats: document.querySelector('#lobbySeats')?.innerHTML, coach: document.querySelector('#coachBar')?.textContent })"), flush=True)
        raise ex

    # 窗口 1 将第 3 席设为 AI 并开局
    p1.click('#lobbySeats [data-seat="3"] [data-toggle-ai]')
    p1.wait_for_function("() => document.querySelectorAll('#lobbySeats .seat-pill.occupied').length === 3", timeout=5000)
    p1.click('#btnLobbyStart')
    p1.wait_for_selector('#gameScreen:not(.hidden)', timeout=5000)
    p2.wait_for_selector('#gameScreen:not(.hidden)', timeout=5000)

    # 3. .score-strip 渲染 3 个单行胶囊且无横向溢出，整个 #app 无纵向溢出
    metrics = p1.evaluate("""() => {
      const strip = document.querySelector('.score-strip');
      const pills = strip.querySelectorAll('.score-card');
      const app = document.querySelector('#app');
      return {
        pillCount: pills.length,
        stripScrollW: strip.scrollWidth,
        stripClientW: strip.clientWidth,
        appScrollH: app.scrollHeight,
        appClientH: app.clientHeight
      };
    }""")
    assert metrics['pillCount'] == 3, f"Expected 3 score pills, got {metrics['pillCount']}"
    assert metrics['stripScrollW'] <= metrics['stripClientW'], f"score-strip horizontal overflow: {metrics}"
    assert metrics['appScrollH'] <= metrics['appClientH'] + 1, f"#app vertical overflow: {metrics}"

    # 4. 窗口 2 在非自己回合时 #btnOrb.disabled === True；窗口 1 摇点并连线后，窗口 2 同步更新
    p2_disabled = p2.locator('#btnOrb').is_disabled()
    assert p2_disabled is True, 'Expected p2 #btnOrb to be disabled when not its turn'

    p1.click('#btnOrb')
    try:
        p1.wait_for_function("() => window.__tsDebug && window.__tsDebug.getState().phase === 'draw'", timeout=3000)
    except Exception as ex:
        print('P1_ROLL_DEBUG:', p1.evaluate("() => ({ phase: window.__tsDebug?.getState().phase, turn: window.__tsDebug?.getState().turn, mySeat: window.__tsDebug?.getState().mySeat, coach: document.querySelector('#coachBar')?.textContent })"), flush=True)
        raise ex
    # Use engine's valid move on p1 canvas via screen coordinates
    move_pts = p1.evaluate("""() => {
      const st = window.__tsDebug.getState();
      const move = window.ThirdStarEngine.getAllValidMoves(st)[0];
      const aIdx = Array.isArray(move) ? move[0] : move.a;
      const bIdx = Array.isArray(move) ? move[1] : move.b;
      const tf = window.ThirdStarEngine.computeViewportTransform(st.w, st.h);
      const a = window.ThirdStarEngine.logicalToScreen(st.stars[aIdx].x, st.stars[aIdx].y, tf);
      const b = window.ThirdStarEngine.logicalToScreen(st.stars[bIdx].x, st.stars[bIdx].y, tf);
      const rect = document.querySelector('#gameCanvas').getBoundingClientRect();
      return {
        x1: rect.left + a.x, y1: rect.top + a.y,
        x2: rect.left + b.x, y2: rect.top + b.y
      };
    }""")
    p1.mouse.move(move_pts['x1'], move_pts['y1'])
    p1.mouse.down()
    p1.mouse.move(move_pts['x2'], move_pts['y2'], steps=6)
    p1.mouse.up()

    p2.wait_for_function("() => window.__tsDebug && window.__tsDebug.getState().edges.length >= 1", timeout=5000)

    # 5. 单人「第一章 · 初识」与「每日同图挑战」正常进入
    p1.goto(base_url, wait_until='domcontentloaded')
    p1.click('#btnStartJourney')
    p1.wait_for_selector('#gameScreen:not(.hidden)', timeout=3000)

    p1.goto(base_url, wait_until='domcontentloaded')
    p1.click('#btnDaily')
    p1.wait_for_selector('#gameScreen:not(.hidden)', timeout=3000)

    assert len(errors) == 0, f'Page errors occurred: {errors}'
    browser.close()
print('ALL_UI_SMOKE_PASSED', flush=True)
print('PAGE_ERRORS:', errors, flush=True)
`;

  try {
    const out = await new Promise((resolve, reject) => {
      const child = spawn('python3', ['-c', pyScript, baseUrl], {
        stdio: ['ignore', 'pipe', 'pipe']
      });
      let stdout = '';
      let stderr = '';
      const timer = setTimeout(() => {
        child.kill('SIGKILL');
        reject(new Error(`Playwright timed out.\nstdout: ${stdout}\nstderr: ${stderr}`));
      }, 45000);
      child.stdout.on('data', (d) => { stdout += d.toString(); });
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      child.on('close', (code) => {
        clearTimeout(timer);
        if (code !== 0) {
          reject(new Error(`Playwright exited with ${code}.\nstdout: ${stdout}\nstderr: ${stderr}`));
        } else {
          resolve(stdout);
        }
      });
    });
    assert.match(out, /ALL_UI_SMOKE_PASSED/);
  } finally {
    await app.close();
    fs.rmSync(tmpLb, { force: true });
  }
});
