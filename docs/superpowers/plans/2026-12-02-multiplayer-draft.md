# 《第三颗星》2–4 人本地联机与多人草稿 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在零第三方依赖前提下，为《第三颗星》实现支持 2–4 人独立视角联机（`node server.js` 局域网实时房间 + `BroadcastChannel` 纯静态自动降级）、本地同屏混战、25 秒回合倒计时托管、四色战报海报分享与今日同图 Top 10 轻榜单的完整本地草稿。

**Architecture:** 将原单文件 `game.js` 拆解为三层前后端同构零依赖架构：（1）[engine.js](file:///home/antigravity/ghfanglei/minigame/engine.js) 负责 `360×480` 标准逻辑坐标系下的 2–4 人确定性星图生成、合法边判定、计分名次与 AI 评估；（2）[room-core.js](file:///home/antigravity/ghfanglei/minigame/room-core.js) 负责权威房间生命周期、25s/10s/3s 倒计时托管、重连恢复、同房胜场统计与每日 Top 10 榜单状态机，供 [server.js](file:///home/antigravity/ghfanglei/minigame/server.js) 与浏览器 `BroadcastChannel` 房主端复用；（3）[transport.js](file:///home/antigravity/ghfanglei/minigame/transport.js) 与 [game.js](file:///home/antigravity/ghfanglei/minigame/game.js) / [index.html](file:///home/antigravity/ghfanglei/minigame/index.html) / [style.css](file:///home/antigravity/ghfanglei/minigame/style.css) 负责自适应传输层、多人大厅、四色矿物水彩 HUD 与海报导出。

**Architecture Diagram:**

```mermaid
graph TD
    subgraph "Shared Pure Core (UMD: Browser + Node.js)"
        E["engine.js<br/>360x480 Canonical Geometry, 2-4P Rules & AI"]
        R["room-core.js<br/>RoomManager, Turn Timers & DailyLeaderboard"]
        R --> E
    end

    subgraph "Node.js Local Server (Optional LAN Mode)"
        S["server.js<br/>Static HTTP + RFC 6455 /ws + /api/daily-leaderboard"]
        S --> R
    end

    subgraph "Browser Client (Zero Build)"
        UI["index.html + style.css + game.js<br/>Lobby, 2-4P HUD, Canvas & Poster"]
        T["transport.js<br/>WS Primary -> BroadcastChannel / localStorage Fallback"]
        UI --> T
        UI --> E
        T -. "ws://host/ws" .-> S
        T -. "Fallback Host Election" .-> R
    end
```

**Tech Stack:** 原生 HTML5 Canvas、CSS3（`100dvh` 响应式网格）、Vanilla ES2022 JavaScript（UMD 同构模块）、Node.js 22 内置 `http` / `crypto` / `node:test`、Playwright（仅测试验证）。

**Spec:** [docs/superpowers/specs/2026-12-02-multiplayer-draft-design.md](file:///home/antigravity/ghfanglei/minigame/docs/superpowers/specs/2026-12-02-multiplayer-draft-design.md)

## Global Constraints

- **零运行时外部依赖**：不引入 `package.json` 第三方运行时包；`node server.js` 与 `node --test` 均仅使用 Node.js 22 内置模块，`python3 -m http.server 8173` 纯静态打开亦必须完整可玩。
- **跨设备几何一致性**：所有星点生成、云雾禁区、距离防擦碰与闭合三角判定必须在 `360 × 480` 标准逻辑坐标系内完成，禁止依赖客户端实际 DOM 像素宽高做规则判定。
- **人数与星数硬指标**：支持 `2 / 3 / 4` 人；多人星数分别为 `2人: 14星 (minD=62)`、`3人: 18星 (minD=52)`、`4人: 20星 (minD=47)`，触控拾取半径上限为 `Math.min(24, minPairDist * 0.45)`。
- **四色矿物配色（晨曦 / 星夜）**：P1 赤陶 `#d46f4d` / `#e08b67`；P2 松石 `#468585` / `#63a8a8`；P3 藤紫 `#87629a` / `#b18cc4`；P4 苍苔 `#6d8a4e` / `#95b572`。
- **倒计时与托管参数**：真人回合限时 `25000ms`；落笔后若仍有剩余步数保底续至 `10000ms`；离线席位轮到行动后 `3000ms` 自动代打。
- **单机老功能零回退**：五章单人闯关（`stage`）、每日同图挑战（`daily`）与 `STAR-` 口令挑战（`challenge`）保持全部可玩。

## Review Focus

1. **越权或乱序出招注入**：非当前回合座位（如 `turn === 1` 时 `seat 2` 发来 `roll` 或 `edge`）或伪造其他客户端 `clientId` 提交动作时，`RoomManager.submitAction` 必须拒绝且不污染回合状态与倒计时（由 Task 2 测试覆盖）。
2. **多人最大连片奖并列第一判定**：3–4 人「连城」模式下若两名及以上玩家并列最大连通三角块，任何人不得获得 `+3` 奖励，仅唯一严格最大者加 `+3` 分（由 Task 1 测试覆盖）。
3. **残局剩余可连边不足时的步数截断与终局判定**：当棋盘仅剩 `1` 条合法边，玩家摇出 `5` 或触发脉冲星 `+1` 步奖励时，`stepsLeft` 必须截断至剩余合法边数，且连完最后 1 条边立即进入 `phase === 'ended'`（由 Task 1 测试覆盖）。
4. **对局中途刷新 / 断线重连与 3 秒离线托管**：玩家断线后若轮到其回合，`3000ms` 后自动代打不卡房；该标签页携带原 `clientId` 重连时自动恢复原座位号、解除离线状态并同步完整棋盘快照（由 Task 2 与 Task 3 测试覆盖）。
5. **WebSocket 超过 125 字节的 16-bit 扩展帧（`len === 126`）收发**：包含 20 颗星与多条边的 JSON 状态帧体积在 `400~3000` 字节之间，`server.js` 的 RFC 6455 帧编解码器必须正确处理 7-bit（`<126`）与 16-bit（`126`）长度及掩码拆包粘包（由 Task 3 测试覆盖）。

---

### Task 1: 标准逻辑几何与 2–4 人确定性规则引擎 (`engine.js`)

**Files:**
- Create: [engine.js](file:///home/antigravity/ghfanglei/minigame/engine.js)
- Create: [tests/engine.test.js](file:///home/antigravity/ghfanglei/minigame/tests/engine.test.js)

**Interfaces:**
- Consumes: 无（纯函数底层模块，UMD 导出 `globalThis.ThirdStarEngine` 与 `module.exports`）
- Produces:
  - `CANONICAL_W = 360`, `CANONICAL_H = 480`
  - `PLAYER_PALETTE`: `{ 1..4: { seat, name, fullLabel, dawnHex, dawnRgb, nightHex, nightRgb } }`
  - `STAGES`: 单人五章配置数组（保留原 `game.js` 5 章参数）
  - `MULTI_PRESETS`: `{ intro, gold, pulsar, mist, nebula }` 5 种多人规则预设
  - `mulberry32(seed: number): () => number`, `hashString(str: string): number`
  - `computeViewportTransform(canvasW: number, canvasH: number): { scale: number, offsetX: number, offsetY: number }`
  - `screenToLogical(x: number, y: number, vp: { scale: number, offsetX: number, offsetY: number }): { x: number, y: number }`
  - `createMatchState(opts: { seed: number, mode: 'stage'|'daily'|'challenge'|'pass'|'room', playerCount?: number, stageIdx?: number, presetKey?: string, seats?: Array<{ seat: number, name: string, type: 'human'|'ai', aiLevel?: number }> }): MatchState`
  - `isValidEdge(state: MatchState, i: number, j: number, edgesOverride?: Array<Edge>): boolean`
  - `getAllValidMoves(state: MatchState, edgesOverride?: Array<Edge>): Array<[number, number]>`
  - `findNewTriangles(state: MatchState, i: number, j: number, edgesOverride?: Array<Edge>): Array<Triangle>`
  - `computeLargestNebula(triangles: Array<Triangle>, owner: number): number`
  - `computeStandings(state: MatchState): Array<{ seat: number, name: string, score: number, rank: number, nebulaSize: number, gotNebulaBonus: boolean }>`
  - `applyAction(state: MatchState, action: { seat: number, type: 'roll'|'reroll'|'edge'|'bank', a?: number, b?: number }): { ok: boolean, error?: string, events: Array<object> }`
  - `chooseBestMove(state: MatchState, skill?: number): { type: 'edge'|'bank', a?: number, b?: number } | null`

- [ ] **Step 1: 编写 `tests/engine.test.js` 失败用例**

覆盖以下断言（使用 `node:test` 与 `node:assert/strict`）：
```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../engine.js');

test('createMatchState generates deterministic 14/18/20 stars in 360x480 canonical space with safe hitRadius', () => {
  const s3a = Engine.createMatchState({ seed: 4242, mode: 'room', playerCount: 3, presetKey: 'pulsar' });
  const s3b = Engine.createMatchState({ seed: 4242, mode: 'room', playerCount: 3, presetKey: 'pulsar' });
  assert.equal(s3a.stars.length, 18);
  assert.deepEqual(s3a.stars, s3b.stars);

  const s4 = Engine.createMatchState({ seed: 9999, mode: 'room', playerCount: 4, presetKey: 'nebula' });
  assert.equal(s4.stars.length, 20);
  let minPair = Infinity;
  for (let i = 0; i < s4.stars.length; i++) {
    assert.ok(s4.stars[i].x >= 0 && s4.stars[i].x <= 360);
    assert.ok(s4.stars[i].y >= 0 && s4.stars[i].y <= 480);
    for (let j = i + 1; j < s4.stars.length; j++) {
      minPair = Math.min(minPair, Math.hypot(s4.stars[i].x - s4.stars[j].x, s4.stars[i].y - s4.stars[j].y));
    }
  }
  assert.ok(s4.hitRadius <= Math.min(24, minPair * 0.45) + 1e-6);
});

test('3-player turn rotation, reroll, bank, and endgame move clamping', () => {
  const st = Engine.createMatchState({ seed: 2026, mode: 'pass', playerCount: 3, presetKey: 'pulsar' });
  assert.equal(st.turn, 1);
  const r1 = Engine.applyAction(st, { seat: 1, type: 'roll' });
  assert.equal(r1.ok, true);
  assert.equal(st.phase, 'draw');

  // Wrong seat rejected
  assert.equal(Engine.applyAction(st, { seat: 2, type: 'edge', a: 0, b: 1 }).ok, false);

  // Play until match ends using chooseBestMove and verify endgame clamping never leaves stuck steps
  let guard = 0;
  while (st.phase !== 'ended' && guard++ < 400) {
    if (st.phase === 'roll') {
      Engine.applyAction(st, { seat: st.turn, type: 'roll' });
    } else {
      const remain = Engine.getAllValidMoves(st).length;
      assert.ok(st.stepsLeft <= remain);
      const mv = Engine.chooseBestMove(st, 0.8);
      Engine.applyAction(st, { seat: st.turn, ...mv });
    }
  }
  assert.equal(st.phase, 'ended');
  assert.equal(Engine.getAllValidMoves(st).length, 0);
});

test('nebulaBonus awards +3 only to strictly unique largest component and standings handle ties', () => {
  const st = Engine.createMatchState({ seed: 7, mode: 'room', playerCount: 3, presetKey: 'nebula' });
  st.triangles = [
    { a: 0, b: 1, c: 2, owner: 1, points: 1 },
    { a: 1, b: 2, c: 3, owner: 1, points: 1 },
    { a: 4, b: 5, c: 6, owner: 2, points: 1 },
    { a: 5, b: 6, c: 7, owner: 2, points: 1 },
    { a: 8, b: 9, c: 10, owner: 3, points: 1 }
  ];
  st.scores = { 1: 4, 2: 4, 3: 2 };
  Engine.finalizeMatch(st); // tied nebula size 2 vs 2 -> nobody gets +3
  assert.deepEqual(st.scores, { 1: 4, 2: 4, 3: 2 });
  const standings = Engine.computeStandings(st);
  assert.deepEqual(standings.map(x => [x.seat, x.rank]), [[1, 1], [2, 1], [3, 3]]);

  // Sole leader gets +3
  const st2 = Engine.createMatchState({ seed: 7, mode: 'room', playerCount: 3, presetKey: 'nebula' });
  st2.triangles = [
    { a: 0, b: 1, c: 2, owner: 1, points: 1 },
    { a: 1, b: 2, c: 3, owner: 1, points: 1 },
    { a: 4, b: 5, c: 6, owner: 2, points: 1 }
  ];
  st2.scores = { 1: 2, 2: 3, 3: 1 };
  Engine.finalizeMatch(st2);
  assert.equal(st2.scores[1], 5);
  assert.equal(st2.nebulaWinner, 1);
});
```

- [ ] **Step 2: 运行测试确认红灯失败**

Run: `node --test tests/engine.test.js`
Expected: FAIL (`Cannot find module '../engine.js'`)

- [ ] **Step 3: 实现 `engine.js`（含 `finalizeMatch` 幂等终局结算与视口映射）**

在 [engine.js](file:///home/antigravity/ghfanglei/minigame/engine.js) 中实现上述全部导出接口：
- `PLAYER_PALETTE` 使用全局约束中的 4 套晨曦/星夜色值，名称分别为 `赤陶`、`松石`、`藤紫`、`苍苔`。
- 多人模式按 `playerCount` 生成 `14 / 18 / 20` 颗星（`minD` 为 `62 / 52 / 47`；`goldenCount` 为 `2 / 3 / 3`；`pulsarCount` 为 `2 / 2 / 3`，再按所选 `presetKey` 开关金星、脉冲星、云雾区与 `nebulaBonus`）。
- 单人 `stage`、`daily`（复用第 4 章配置）与 `challenge` 保持原 5 章规则与预设坐标兼容。
- 每个座位独立确定性骰子洗牌池 `diceRngBySeat[seat] = mulberry32(seed ^ Math.imul(seat, 0x9e3779b9))`。
- `finalizeMatch(state)` 幂等执行终局最大连片判定（唯一严格最大才加 `nebulaBonus` 并记录 `state.nebulaWinner`）并置 `state.phase = 'ended'`。

- [ ] **Step 4: 运行测试确认绿灯通过**

Run: `node --test tests/engine.test.js`
Expected: PASS（全部用例通过）

- [ ] **Step 5: 提交 Task 1**

```bash
git add engine.js tests/engine.test.js
git commit -m "feat(engine): add canonical 360x480 2-4 player geometry and rules engine"
```

---

### Task 2: 权威房间状态机、倒计时托管与今日轻榜单 (`room-core.js`)

**Files:**
- Create: [room-core.js](file:///home/antigravity/ghfanglei/minigame/room-core.js)
- Create: [tests/room-core.test.js](file:///home/antigravity/ghfanglei/minigame/tests/room-core.test.js)

**Interfaces:**
- Consumes: `ThirdStarEngine` from [engine.js](file:///home/antigravity/ghfanglei/minigame/engine.js)
- Produces: UMD 模块（`globalThis.ThirdStarRoomCore` / `module.exports`）：
  - `TURN_LIMIT_MS = 25000`, `STEP_FLOOR_MS = 10000`, `OFFLINE_AUTO_MS = 3000`, `AI_STEP_MS = 480`
  - `class RoomManager`:
    - `constructor({ engine, onRoomChanged, nowFn })`
    - `createRoom({ clientId, name, maxPlayers = 3, presetKey = 'pulsar', now }): { ok: boolean, room?: object, mySeat?: number, error?: string }`（生成不冲突的 4 位数字房号 `'1000'..'9999'`）
    - `joinRoom({ code, clientId, name, now }): { ok: boolean, room?: object, mySeat?: number, reconnected?: boolean, error?: string }`
    - `configureRoom({ code, clientId, maxPlayers, presetKey }): { ok: boolean, room?: object, error?: string }`（仅房主在 `waiting` 阶段可调；调小 `maxPlayers` 时若尾部为真人则拒绝或仅裁剪空位/AI）
    - `setSeatAI({ code, clientId, seat, enabled }): { ok: boolean, room?: object, error?: string }`
    - `leaveRoom({ code, clientId, now }): { ok: boolean }`
    - `markDisconnected({ clientId, now }): Array<string>`
    - `startMatch({ code, clientId, seed, now }): { ok: boolean, room?: object, error?: string }`（有效入座人数 ≥ 2 且调用者为房主；支持 `waiting` 开局与 `ended` 同房再来一局）
    - `submitAction({ code, clientId, action, now }): { ok: boolean, events?: Array<object>, room?: object, error?: string }`
    - `tick(now): Array<{ code: string, kind: 'ai'|'timeout'|'offline', seat: number, events: Array<object> }>`
    - `getPublicRoom(code, forClientId?): object | null`
  - `class DailyLeaderboard`:
    - `constructor(initialRecords = {})`
    - `submit({ dateKey, name, score, seed, now }): { top10: Array<object>, rank: number | null }`
    - `getTop(dateKey): Array<{ rank: number, name: string, score: number, seed: number, createdAt: number }>`
    - `toJSON(): object`

- [ ] **Step 1: 编写 `tests/room-core.test.js` 失败用例**

覆盖以下核心场景：
```javascript
const test = require('node:test');
const assert = require('node:assert/strict');
const Engine = require('../engine.js');
const { RoomManager, DailyLeaderboard, TURN_LIMIT_MS, STEP_FLOOR_MS, OFFLINE_AUTO_MS } = require('../room-core.js');

test('room lifecycle: create, join, AI seat fill, unauthorized action rejection, and rematch win tracking', () => {
  let now = 1000;
  const rm = new RoomManager({ engine: Engine, nowFn: () => now });
  const c1 = rm.createRoom({ clientId: 'tab-1', name: '阿星', maxPlayers: 3, presetKey: 'pulsar', now });
  assert.equal(c1.ok, true);
  const code = c1.room.code;
  assert.match(code, /^\d{4}$/);

  const c2 = rm.joinRoom({ code, clientId: 'tab-2', name: '小月', now });
  assert.equal(c2.mySeat, 2);
  rm.setSeatAI({ code, clientId: 'tab-1', seat: 3, enabled: true });

  const started = rm.startMatch({ code, clientId: 'tab-1', seed: 12345, now });
  assert.equal(started.ok, true);

  // Out-of-turn client rejected without mutating state
  const bad = rm.submitAction({ code, clientId: 'tab-2', action: { type: 'roll' }, now });
  assert.equal(bad.ok, false);
});

test('25s turn timeout, 10s step floor extension, and 3s disconnect auto-play + reconnect recovery', () => {
  let now = 10_000;
  const rm = new RoomManager({ engine: Engine, nowFn: () => now });
  const { room } = rm.createRoom({ clientId: 'p1', name: 'P1', maxPlayers: 2, presetKey: 'gold', now });
  rm.joinRoom({ code: room.code, clientId: 'p2', name: 'P2', now });
  rm.startMatch({ code: room.code, clientId: 'p1', seed: 888, now });

  // Advance past 25s without P1 rolling -> tick auto-plays P1's entire turn and passes turn to P2
  now += TURN_LIMIT_MS + 50;
  const evs = rm.tick(now);
  assert.ok(evs.some(e => e.kind === 'timeout' && e.seat === 1));
  assert.equal(rm.getPublicRoom(room.code).match.turn, 2);

  // P2 disconnects -> deadline shortened to OFFLINE_AUTO_MS (3s)
  rm.markDisconnected({ clientId: 'p2', now });
  now += OFFLINE_AUTO_MS + 50;
  const evs2 = rm.tick(now);
  assert.ok(evs2.some(e => e.kind === 'offline' && e.seat === 2));

  // P2 reconnects with same clientId -> reclaims seat 2 and clears offline flag
  const rec = rm.joinRoom({ code: room.code, clientId: 'p2', name: 'P2', now });
  assert.equal(rec.ok, true);
  assert.equal(rec.reconnected, true);
  assert.equal(rec.mySeat, 2);
  assert.equal(rec.room.seats.find(s => s.seat === 2).offline, false);
});

test('DailyLeaderboard keeps Top 10 sorted by score DESC then earlier timestamp ASC', () => {
  const lb = new DailyLeaderboard();
  for (let i = 1; i <= 12; i++) {
    lb.submit({ dateKey: '2026-12-02', name: `U${i}`, score: i * 2, seed: 1, now: 1000 + i });
  }
  lb.submit({ dateKey: '2026-12-02', name: 'TieLater', score: 24, seed: 1, now: 5000 });
  const top = lb.getTop('2026-12-02');
  assert.equal(top.length, 10);
  assert.equal(top[0].name, 'U12');
  assert.equal(top[1].name, 'TieLater');
});
```

- [ ] **Step 2: 运行测试确认红灯失败**

Run: `node --test tests/room-core.test.js`
Expected: FAIL (`Cannot find module '../room-core.js'`)

- [ ] **Step 3: 实现 `room-core.js`**

实现 `RoomManager` 与 `DailyLeaderboard`：
- 支持非连续空位压缩开局：开局时按已入座的真人/AI 顺序整理为连续席位 `1..N`（`2 <= N <= 4`），使引擎回合号 `1..N` 与座位严格一一对应。
- 真人每次落笔后若 `match.turn === seat && match.stepsLeft > 0`，更新 `turnDeadline = Math.max(turnDeadline, now + STEP_FLOOR_MS)`。
- `tick(now)`：若当前回合为 AI，每满 `AI_STEP_MS` 执行一步（先 `roll` 后逐步 `chooseBestMove`），保留自然落笔节奏；若真人超时或离线到期，单次自动完成本轮摇点与剩余步数并产生 `timeout` / `offline` 事件提示；对局进入 `ended` 时为 `rank === 1` 的所有席位累加 `seat.wins += 1`。

- [ ] **Step 4: 运行测试确认绿灯通过**

Run: `node --test tests/room-core.test.js`
Expected: PASS

- [ ] **Step 5: 提交 Task 2**

```bash
git add room-core.js tests/room-core.test.js
git commit -m "feat(room): add deterministic room manager, turn timers, and daily leaderboard"
```

---

### Task 3: 零依赖 `server.js` 实时房间服务与 `transport.js` 双模降级层

**Files:**
- Create: [server.js](file:///home/antigravity/ghfanglei/minigame/server.js)
- Create: [transport.js](file:///home/antigravity/ghfanglei/minigame/transport.js)
- Create: [.gitignore](file:///home/antigravity/ghfanglei/minigame/.gitignore)
- Modify: [README.md](file:///home/antigravity/ghfanglei/minigame/README.md)
- Create: [tests/server.test.js](file:///home/antigravity/ghfanglei/minigame/tests/server.test.js)

**Interfaces:**
- Consumes: [engine.js](file:///home/antigravity/ghfanglei/minigame/engine.js), [room-core.js](file:///home/antigravity/ghfanglei/minigame/room-core.js)
- Produces:
  - `server.js` CommonJS 导出：`createAppServer(opts?: { rootDir?: string, leaderboardFile?: string, tickIntervalMs?: number }): { server: http.Server, roomManager: RoomManager, leaderboard: DailyLeaderboard, close: () => Promise<void> }`；直接执行 `node server.js` 时监听 `process.env.PORT || 8173`（`0.0.0.0`）并打印本机与局域网 IPv4 访问地址。
  - WebSocket JSON 消息协议（`/ws` 与 `BroadcastChannel` 完全同构）：
    - 客户端上行：`{ type: 'create_room'|'join_room'|'configure_room'|'set_seat_ai'|'start_match'|'match_action'|'leave_room', clientId, ...payload }`
    - 服务端/权威端下行：`{ type: 'room_state', room, mySeat, events?, toast? }`、`{ type: 'error', message }`
  - `transport.js` 浏览器导出 `window.ThirdStarTransport`：
    - `getClientId(): string`
    - `createRoomClient({ onRoomState, onError, onModeChange }): { connect(): Promise<'ws'|'broadcast'>, send(msg: object): void, getMode(): string, close(): void }`
    - `fetchDailyTop(dateKey: string): Promise<Array<object>>`
    - `submitDailyScore(entry: { dateKey: string, name: string, score: number, seed: number }): Promise<{ top10: Array<object>, rank: number | null }>`

- [ ] **Step 1: 编写 `tests/server.test.js` 失败用例**

使用 Node 22 内置 `WebSocket` 与 `fetch` 验证真实多客户端联机、长帧（`> 126` 字节 20 星快照）、重连与每日榜 API：
```javascript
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
```

- [ ] **Step 2: 运行测试确认红灯失败**

Run: `node --test tests/server.test.js`
Expected: FAIL (`Cannot find module '../server.js'`)

- [ ] **Step 3: 实现 `server.js`、`transport.js`、`.gitignore` 并更新 `README.md`**

- [server.js](file:///home/antigravity/ghfanglei/minigame/server.js)：实现 RFC 6455 握手（`258EAFA5-E914-47DA-95CA-C5AB0DC85B11` SHA-1）、流式 Buffer 拆包解码器（支持 `<126`、`126` 16-bit、`127` 64-bit 负载长度、掩码解包、Ping `0x9` 自动回 Pong `0xA`、Close `0x8`）与帧编码器；关联 `socket <-> clientId` 并在 `close` 时调用 `roomManager.markDisconnected`。
- [transport.js](file:///home/antigravity/ghfanglei/minigame/transport.js)：优先连接同源 `/ws`（800ms 超时）；若不可用则切换 `BroadcastChannel('third_star_room_v1')`，建房端自动在内存挂载 `RoomManager` 实例响应同源标签页的 `join_room` / `match_action` 并每 `200ms` 执行 `tick(Date.now())`。
- [.gitignore](file:///home/antigravity/ghfanglei/minigame/.gitignore)：忽略 `.data/` 与临时日志。
- [README.md](file:///home/antigravity/ghfanglei/minigame/README.md)：补充 `node server.js` 局域网联机启动方式与 `python3 -m http.server 8173` 多标签页降级说明。

- [ ] **Step 4: 运行全量后端与引擎测试确认绿灯**

Run: `node --test tests/engine.test.js tests/room-core.test.js tests/server.test.js`
Expected: PASS

- [ ] **Step 5: 提交 Task 3**

```bash
git add server.js transport.js .gitignore README.md tests/server.test.js
git commit -m "feat(net): add zero-dep WebSocket room server and BroadcastChannel fallback"
```

---

### Task 4: 多人大厅、四色自适应 HUD、四色战报海报与多端联调验证 (`index.html`, `style.css`, `game.js`)

**Files:**
- Modify: [index.html](file:///home/antigravity/ghfanglei/minigame/index.html)
- Modify: [style.css](file:///home/antigravity/ghfanglei/minigame/style.css)
- Modify: [game.js](file:///home/antigravity/ghfanglei/minigame/game.js)
- Create: [tests/ui-smoke.test.js](file:///home/antigravity/ghfanglei/minigame/tests/ui-smoke.test.js)

**Interfaces:**
- Consumes: `window.ThirdStarEngine`, `window.ThirdStarRoomCore`, `window.ThirdStarTransport`
- Produces:
  - 完整可交互浏览器前端，兼容 `?room=XXXX` 自动进房、`?c=XXXX` 单人同图挑战、单机 5 章闯关、每日挑战 + 今日 Top 10 榜、本地 2–4 人同屏与在线 2–4 人独立视角房间。

- [ ] **Step 1: 编写 `tests/ui-smoke.test.js` 端到端多窗口 Playwright 失败测试**

验证在 `375×812` 手机视口下：
1. 首页显示「多人对弈」，点击打开 `#lobbyOverlay`；
2. 窗口 1 创建 3 人房间，窗口 2 通过 `?room=XXXX` 自动入座 `mySeat === 2`，窗口 1 将第 3 席设为 AI 并开局；
3. `.score-strip` 渲染 3 个单行胶囊且无横向溢出（`scrollWidth <= clientWidth`），整个 `#app` 无纵向溢出（`scrollHeight <= clientHeight + 1`）；
4. 窗口 2 在非自己回合时 `#btnOrb.disabled === true`；窗口 1 点击 `#btnOrb` 摇点并落笔连线后，窗口 2 的画布边数与 HUD 实时同步更新；
5. 单人「第一章 · 初识」与「每日同图挑战」正常进入，全程 `pageerror` 为空。

- [ ] **Step 2: 运行 `node --test tests/ui-smoke.test.js` 确认红灯失败**

Run: `node --test tests/ui-smoke.test.js`
Expected: FAIL（`#lobbyOverlay` 与 `?room=` 尚未接入）

- [ ] **Step 3: 更新 `index.html`、`style.css` 与 `game.js`**

1. **[index.html](file:///home/antigravity/ghfanglei/minigame/index.html)**：
   - 按顺序引入 `engine.js`、`room-core.js`、`transport.js`、`game.js`；
   - `#btnPvP` 文案更新为 `多人对弈`；
   - `.game-top .stage-title-wrap` 下方支持副状态行（3–4 人模式下展示 `剩余 X 格 · 19s`）；
   - `.score-strip` 支持动态渲染 2 列对称视图或 3–4 列 `.multi` 紧凑胶囊视图；
   - 新增 `#lobbyOverlay`（包含「创建房间 / 输入房号 / 本地同屏」切换、人数 `2/3/4` 与 5 种规则预设选择、等候室 4 位房号展示、座位列表 `+ AI 陪练`、「复制进房邀请」、「+ 新开测试窗口」与「开始对局」按钮）；
   - `#resultOverlay` 升级支持 2–4 人动态排名列表 `#resRankList`（含同房胜场 `×N 胜` 与最大连片标记）以及每日挑战模式下的 `#dailyLbBox`（昵称提交 + 今日 Top 10 列表）。
2. **[style.css](file:///home/antigravity/ghfanglei/minigame/style.css)**：
   - 新增 `--p3`（`#87629a` / 星夜 `#b18cc4`）与 `--p4`（`#6d8a4e` / 星夜 `#95b572`）及对应 `--p3-tint`、`--p4-tint` 变量；
   - 新增 `.score-strip.multi`（`grid-template-columns: repeat(var(--cols), minmax(0, 1fr))`，`gap: 6px`，`padding: 6px 8px`），确保 `375px` 屏宽下 4 席单行不换行；
   - 新增等候室房号卡片、座位胶囊、排名条与每日 Top 10 紧凑列表样式。
3. **[game.js](file:///home/antigravity/ghfanglei/minigame/game.js)**：
   - 接入 `ThirdStarEngine` 统一驱动 `stage`、`daily`、`challenge`、`pass`（2–4 人同屏）与 `room`（2–4 人独立视角联机）；
   - 画布渲染与指针拾取接入 `computeViewportTransform(state.w, state.h)` 与 `screenToLogical()`，按 `1..4` 席位矿物色绘制连线、三角水彩晕染、波纹与飘字；
   - 接入 `ThirdStarTransport.createRoomClient`，处理远端增量事件动画（新连线音效、三角闭合泛音与飘字、超时代打提示）及本地每秒刷新 `turnDeadline` 倒计时文案；
   - 升级 `exportChallengePoster()`，在多人模式下将四色星图与 `1..N` 排名比分完整绘制到 `720×1080` 纪念战报 PNG。

- [ ] **Step 4: 运行全部单元、服务与浏览器端到端测试，并重启 `node server.js` 预览验证**

Run: `node --test tests/engine.test.js tests/room-core.test.js tests/server.test.js tests/ui-smoke.test.js`
Expected: PASS（全套测试 0 失败、浏览器 0 控制台报错）

- [ ] **Step 5: 提交 Task 4**

```bash
git add index.html style.css game.js tests/ui-smoke.test.js
git commit -m "feat(ui): add 2-4P room lobby, 4-color mineral HUD, poster, and daily Top 10"
```
