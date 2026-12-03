const test = require('node:test');
const assert = require('node:assert/strict');
const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { createAppServer } = require('../server.js');

function waitForMsg(ws, predicate, timeoutMs = 3000) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('WS timeout')), timeoutMs);
    const onMsg = (ev) => {
      const data = JSON.parse(typeof ev.data === 'string' ? ev.data : Buffer.from(ev.data).toString());
      if (predicate(data)) {
        clearTimeout(t);
        ws.removeEventListener('message', onMsg);
        resolve(data);
      }
    };
    ws.addEventListener('message', onMsg);
  });
}

test('HTTP static files, path traversal guard, daily leaderboard API, and 4P large-frame WebSocket sync + reconnect', async () => {
  const tmpLb = path.join(os.tmpdir(), `ts-lb-${Date.now()}.json`);
  const app = createAppServer({ leaderboardFile: tmpLb, tickIntervalMs: 50 });
  await new Promise(res => app.server.listen(0, '127.0.0.1', res));
  const { port } = app.server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const htmlRes = await fetch(`${base}/`);
    assert.equal(htmlRes.status, 200);
    const badRes = await fetch(`${base}/../etc/passwd`);
    assert.ok(badRes.status === 403 || badRes.status === 404);

    // Daily leaderboard POST + GET + file persistence
    const postLb = await fetch(`${base}/api/daily-leaderboard`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ dateKey: '2026-12-02', name: '星旅者', score: 19, seed: 777 })
    }).then(r => r.json());
    assert.equal(postLb.top10[0].score, 19);
    assert.equal(fs.existsSync(tmpLb), true);

    // 2 WebSocket clients + 2 AI seats (20-star payload > 1500 bytes exercises 16-bit WS frame length 126)
    const ws1 = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await Promise.all([
      new Promise(r => ws1.addEventListener('open', r)),
      new Promise(r => ws2.addEventListener('open', r))
    ]);

    const createdP = waitForMsg(ws1, m => m.type === 'room_state' && m.mySeat === 1);
    ws1.send(JSON.stringify({ type: 'create_room', clientId: 'c1', name: '房主_' + '长名字测试'.repeat(25), maxPlayers: 4, presetKey: 'nebula' }));
    const created = await createdP;
    const code = created.room.code;

    const joinedP = waitForMsg(ws2, m => m.type === 'room_state' && m.mySeat === 2);
    ws2.send(JSON.stringify({ type: 'join_room', clientId: 'c2', name: '好友二号', code }));
    await joinedP;

    ws1.send(JSON.stringify({ type: 'set_seat_ai', clientId: 'c1', code, seat: 3, enabled: true }));
    ws1.send(JSON.stringify({ type: 'set_seat_ai', clientId: 'c1', code, seat: 4, enabled: true }));
    await waitForMsg(ws1, m => m.type === 'room_state' && m.room.seats.filter(s => s.type === 'ai').length === 2);

    const startP2 = waitForMsg(ws2, m => m.type === 'room_state' && m.room.status === 'playing');
    ws1.send(JSON.stringify({ type: 'start_match', clientId: 'c1', code, seed: 424242 }));
    const started2 = await startP2;
    assert.equal(started2.room.match.stars.length, 20);

    // Roll action synced to ws2
    const rollP2 = waitForMsg(ws2, m => m.type === 'room_state' && m.room.match.phase === 'draw');
    ws1.send(JSON.stringify({ type: 'match_action', clientId: 'c1', code, action: { type: 'roll' } }));
    await rollP2;

    // Disconnect ws2 and reconnect as ws2b with clientId 'c2'
    ws2.close();
    const ws2b = new WebSocket(`ws://127.0.0.1:${port}/ws`);
    await new Promise(r => ws2b.addEventListener('open', r));
    const recP = waitForMsg(ws2b, m => m.type === 'room_state' && m.mySeat === 2 && m.room.status === 'playing');
    ws2b.send(JSON.stringify({ type: 'join_room', clientId: 'c2', name: '好友二号', code }));
    const rec = await recP;
    assert.equal(rec.room.match.phase, 'draw');

    ws1.close();
    ws2b.close();
  } finally {
    await app.close();
    fs.rmSync(tmpLb, { force: true });
  }
});
