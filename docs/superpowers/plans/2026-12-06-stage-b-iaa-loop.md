# Stage B（单人 IAA 商业闭环）实现总结

**日期**：2026-12-06  
**分支**：`main`  
**规范参考**：`docs/specs/2.0-commercial-design.md`、`docs/specs/tech-implementation-spec.md`、`docs/specs/ui-ux-feel-spec.md`

---

## 1. 核心架构与模块清单

### 1.1 共享确定性引擎（Client & Server 同构 UMD）
- [`src/core/streak-config.js`](../../../src/core/streak-config.js)：
  - 商业计分规则 `SCORE_RULES`：单步连续成角阶梯分（`100 * combo`）、孤立被围同化加成（`+50`）、局末胜出系数加成（`500 * (1 + 0.25 * (stage - 1))`）。
  - AI 难度梯度表 `AI_DIFFICULTY_TIERS`、机制标签 `MECHANISM_LABELS`、温柔结束语 `GENTLE_ENDINGS` / `formatGentleEnding`、周榜荣誉称号 `HONOR_TITLES`、`getStageProfile` 与 `rollReplacementSeed`。
- [`src/core/engine.js`](../../../src/core/engine.js) & [`engine.js`](../../../engine.js)：
  - 扩展 `resolveConfig`、`createMatchState`、`finalizeMatch`、`advanceTurn`、`applyAction`、`chooseBestMove`。
  - 支持 `streak`（动态 AI 阶梯难度与随机机制组合，第 1–2 局 AI 步数上限与首轮引导保护）与 3 步固定牌局 `tutorial` 模式。
  - 新增 `rewind` 检查点快照与单局 1 次回溯撤销能力，配合确定性按座位随机骰子序列供服务端重放验算。

### 1.2 跨端平台层与水彩图鉴目录
- [`src/platform/adapter.js`](../../../src/platform/adapter.js)：Web 与微信小游戏统一适配（用户 ID/昵称持久化、`localStorage`/`wx.getStorageSync`、`onHide`/`onShow` 生命周期、BJT 日期键、14 个商业化埋点事件批量队列与上报）。
- [`src/platform/ad-manager.js`](../../../src/platform/ad-manager.js)：统一 Pure IAA `AdManager`（7 个激励视频广告位 `rewind` / `revive` / `hint` / `reroll` / `daily_retry` / `double_star` / `skin_try`、Web 模拟激励、微信 3s 超时与 `1004` 每日一次温暖兜底、`busy` 互斥锁、180s 插屏冷却与首日保护）。
- [`src/data/collection-catalog.js`](../../../src/data/collection-catalog.js)：「我的星空」6 套主题水彩星座图鉴（每套 24 颗星坐标与连线）及三角形转星尘换算 `calcStardustFromTriangles`。

### 1.3 Node 22 SQLite 持久化与服务端防作弊
- [`server/repo/sqlite-repo.js`](../../../server/repo/sqlite-repo.js)：基于 Node 22 内置 `node:sqlite`（WAL 模式，`UserRepository`、`ScoreRepository`、`LeaderboardRepository`），含北京时间 UTC+8 日/周榜键 `getBjtPeriodKeys`、昵称敏感词过滤、广告一次性 `adToken` 核销、24 小时过期连胜自动结算入榜。
- [`server/services/replay-verifier.js`](../../../server/services/replay-verifier.js)：`ReplayVerifier.verifyStageReplay` 确定性全量操作重放校验，校验分数、道具次数与胜负结论，拦截异常上报并记录 `replay_check_failed`。
- [`server/routes/game-api.js`](../../../server/routes/game-api.js) & [`server.js`](../../../server.js)：挂载档案、连胜启停/快照/换星象/挽留复活/结算/认领、每日挑战 v2、日/周榜、星空图鉴、埋点上报接口与 10 分钟定时过期清理，并保留原有 `/api/daily-leaderboard` 与 `/ws` 多人联机。

### 1.4 前端交互与视觉表现
- [`index.html`](../../../index.html) & [`style.css`](../../../style.css)：首页模式切换栏（连胜闯星 / 新手 3 关 / 章节练习）、称号与星尘徽章、对局内「星象预览/换图」「回溯/灵感」悬浮按钮、`#rivalCapsule` 超越提醒、`#rescueOverlay` 温柔挽留弹窗、和纸胶带明信片结算卡片、UTC+8 星光排行榜弹窗、24 星点亮画集与海报导出。
- [`transport.js`](../../../transport.js)：Stage B 全套 REST 客户端封装与静态离线 `localStorage` 降级兜底。
- [`game.js`](../../../game.js)：统一 `360x480` 规范坐标系渲染与命中计算，接入 `Engine` 商业模式运行器、`onHide` 自动保存进度、8 秒思考光晕与金色辅助线、水彩主题纸纹叠加与图鉴星点涟漪动画、5:4 同图战书及 `?seed=` 参数分享、9:16 图鉴纪念海报生成，保持全界面零禁词温柔文案。

---

## 2. 数值模拟校准与测试验证

- **蒙特卡洛校准（[`tests/sim-1000-games.js`](../../../tests/sim-1000-games.js)）**：
  - 按 `PLAYER_SKILL = 0.85` 模拟 1000 局（首局与多局连胜分布），校准第 1–2 局 AI 步数上限与星点数量梯度。
- **单元测试与接口集成测试**：
  - [`tests/engine.test.js`](../../../tests/engine.test.js) & [`tests/streak-engine.test.js`](../../../tests/streak-engine.test.js)：引擎核心规则、连胜积分与重放状态、3 步引导通关与回溯测试。
  - [`tests/platform-ad.test.js`](../../../tests/platform-ad.test.js)：跨端存储、BJT 周期计算、`AdManager` 激励互斥锁、冷却与 `1004` 兜底策略测试。
  - [`tests/server.test.js`](../../../tests/server.test.js) & [`tests/stage-b-api.test.js`](../../../tests/stage-b-api.test.js)：HTTP/WS 多人房间与 Stage B SQLite 仓储、防作弊校验、挽留复活、日/周榜及星空图鉴 API 测试。
- **Playwright 端到端 UI 测试（`375x812`）**：
  - [`tests/ui-smoke.test.js`](../../../tests/ui-smoke.test.js) & [`tests/stage-b-ui.test.js`](../../../tests/stage-b-ui.test.js)：验证首页零溢出、3 步教学自动衔接连胜首局、骰子抽取与灵感/回溯 Web Mock 广告流程、排行榜切换与昵称敏感词拦截、星空图鉴试穿与主题应用、零 `pageerror` 及零禁用词。
