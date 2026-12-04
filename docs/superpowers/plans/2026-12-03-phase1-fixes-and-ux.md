# Phase 1: Multiplayer White-Screen Fix & Selection UX Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the multiplayer white-screen bug, make star selection/cancellation effortless, and polish interaction details so Phase 1 can be deployed to `star.qingningji.cn:8443` immediately.

**Architecture:** All changes stay within the existing zero-dependency web stack ([`game.js`](file:///home/antigravity/ghfanglei/minigame/game.js), [`room-core.js`](file:///home/antigravity/ghfanglei/minigame/room-core.js), [`style.css`](file:///home/antigravity/ghfanglei/minigame/style.css)) and its Node test suite (`tests/`). We add a defensive screen/state guard so any malformed or mid-reconnect room payload renders a visible fallback banner instead of a blank screen, and we extract/update the pointer-selection state machine so re-clicking, tapping a cancel bubble, or tapping an invalid target all give clear, non-destructive feedback.

**Architecture Diagram:**

```mermaid
graph TD
    subgraph "Multiplayer State Sync"
        WS[transport.js / room-core.js] -->|room_state / reconnect| Guard[applyRoomStateSafe in game.js]
        Guard -->|valid state| Render[renderGameScreen / renderWaitingRoom]
        Guard -->|missing/invalid state| Fallback[Visible Error Banner + Return Home]
    end
    subgraph "Selection UX"
        Tap[onDown / onUp in game.js] -->|same star| Deselect[Clear selectedStar]
        Tap -->|cancel bubble ×| Deselect
        Tap -->|invalid target| Shake[Shake + Reason Toast, keep or switch cleanly]
        Tap -->|valid target| Commit[commitEdge]
    end
```

**Tech Stack:** Vanilla JS (ES5/ES6 IIFE + UMD), HTML5 Canvas, CSS, Node.js 22 built-in `node:test`.

**Spec:** [2026-12-03-cozy-redesign-design.md](file:///home/antigravity/ghfanglei/minigame/docs/superpowers/specs/2026-12-03-cozy-redesign-design.md) (Sections 5.8, 5.9, 6).

## Global Constraints
- Runtime zero external dependencies; Node 22 built-ins only for tests/server.
- Maintain documentation integrity; preserve unrelated comments.
- Portrait mobile-first, one-handed usability.
- Never allow a white/blank screen on any error or reconnect state.

## Review Focus
- **Reconnect with stale/partial room payload:** `room_state` arrives before `stars` or `seats` are populated, or `mySeat` is `null` — must render a visible recovery banner, never throw or leave all screens hidden.
- **All screens hidden simultaneously:** If `state.screen` is set to an unknown value or DOM class toggling fails — must fall back to `#homeScreen` with a toast.
- **Re-clicking the already-selected star:** Must deselect (`selectedStar = null`) instead of re-selecting or triggering `sfx.select()`.
- **Tapping the `×` cancel bubble:** Must intercept pointer down/up before star hit-testing so it doesn't accidentally select a nearby star.
- **Tapping an unreachable star while one is selected:** Must show a brief shake + reason toast (e.g. "距离不够" / "已被连线" / "不可穿越") rather than silently switching selection.

---

### Task 1: Multiplayer White-Screen Fix & Fallback Guard

**Files:**
- Modify: `game.js` (room state application, screen switching, global error fallback)
- Test: `tests/ui-smoke.test.js`

**Interfaces:**
- Produces: `ensureVisibleScreen(screenName)` and `applyRoomStateSafe(payload)` in `game.js` (and exported/testable helper or verified via `ui-smoke.test.js`).

- [ ] **Step 1: Write failing test in `tests/ui-smoke.test.js`**

Add a test `multiplayer white-screen guard: invalid/partial room_state never hides all screens` that verifies `game.js` contains `ensureVisibleScreen` and `applyRoomStateSafe`, and that `window.addEventListener('error', ...)` / `unhandledrejection` fallback exists to prevent silent white screens.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/ui-smoke.test.js`
Expected: FAIL (missing `ensureVisibleScreen` / `applyRoomStateSafe`).

- [ ] **Step 3: Implement `ensureVisibleScreen` and `applyRoomStateSafe` in `game.js`**

1. Add `ensureVisibleScreen(target)` that guarantees at least one `.screen.active` is visible (defaults to `homeScreen` if `target` is invalid).
2. Wrap `room_state` / `game_start` / reconnect handling in `applyRoomStateSafe(payload)` with `try/catch`; if `payload` lacks valid `stars` or `seats` during `playing` phase, show a visible recovery banner ("房间状态同步异常，正在重连…") and keep the current or home screen visible.
3. Add a lightweight global `error` / `unhandledrejection` listener that ensures `#homeScreen` or an error toast is visible if an uncaught exception occurs during multiplayer rendering.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/engine.test.js tests/room-core.test.js tests/server.test.js tests/ui-smoke.test.js`
Expected: PASS (all tests green).

- [ ] **Step 5: Commit**

```bash
git add game.js tests/ui-smoke.test.js
git commit -m "fix: prevent multiplayer white-screen on partial state or uncaught errors"
```

---

### Task 2: Star Selection, Cancel Bubble, & Invalid-Target Feedback

**Files:**
- Modify: `game.js` (`onDown`, `onUp`, `drawBoard`, `state.pointer` / `state.invalidTargetAnim`)
- Test: `tests/ui-smoke.test.js`

**Interfaces:**
- Consumes: `starHit(x, y)`, `isValidEdge(a, b)`, `commitEdge(a, b)` in `game.js`.
- Produces: `cancelBubbleHit(x, y)` and `getInvalidEdgeReason(a, b)` in `game.js`.

- [ ] **Step 1: Write failing test in `tests/ui-smoke.test.js`**

Add a test `selection UX: re-click deselects, cancel bubble hit-test, and invalid target feedback` checking that `game.js` implements:
- `state.selectedStar === hit` -> sets `state.selectedStar = null`
- `cancelBubbleHit` check before `starHit`
- `getInvalidEdgeReason` returning non-empty Chinese reason strings.

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test tests/ui-smoke.test.js`
Expected: FAIL.

- [ ] **Step 3: Implement selection & cancel UX in `game.js`**

1. In `drawBoard`, when `state.selectedStar !== null`, draw a small circular `×` cancel bubble (`r = 12`) offset `(22, -22)` from the selected star (clamped inside canvas).
2. Add `cancelBubbleHit(x, y)` and check it first in `onDown`: if hit, set `state.selectedStar = null`, `state.pointer.dragging = false`, `refreshHUD()`, return.
3. In `onDown`, if `hit === state.selectedStar`, set `state.selectedStar = null`, `state.pointer.dragging = false`, `refreshHUD()`, return.
4. In `onDown`, if `state.selectedStar !== null && hit !== state.selectedStar && !isValidEdge(state.selectedStar, hit)`: trigger a brief shake animation on `hit` (`state.invalidTargetAnim = { starId: hit, until: performance.now() + 320 }`) and show `getInvalidEdgeReason(state.selectedStar, hit)` in `coachBar` / toast instead of silently switching `selectedStar`.

- [ ] **Step 4: Run tests to verify pass**

Run: `node --test tests/engine.test.js tests/room-core.test.js tests/server.test.js tests/ui-smoke.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add game.js tests/ui-smoke.test.js
git commit -m "feat: add re-click deselect, cancel bubble, and invalid-target feedback"
```

---

### Task 3: Detail Polish & Full Verification

**Files:**
- Modify: `style.css` (touch-action / tap highlight / toast polish)
- Modify: `game.js` (ensure `touch-action: none` on canvas, clean cursor/tap feedback)
- Test: `tests/ui-smoke.test.js`

- [ ] **Step 1: Polish mobile tap & canvas CSS in `style.css`**

Ensure `#gameCanvas` has `touch-action: none; -webkit-tap-highlight-color: transparent; user-select: none;` and recovery/toast banners have high contrast and readable sizing on mobile.

- [ ] **Step 2: Run full test suite**

Run: `node --test tests/engine.test.js tests/room-core.test.js tests/server.test.js tests/ui-smoke.test.js`
Expected: 100% PASS.

- [ ] **Step 3: Commit**

```bash
git add style.css game.js
git commit -m "polish: mobile touch-action and tap feedback"
```
