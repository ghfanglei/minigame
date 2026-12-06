# **《第三颗星》技术开发实施文档（前后端架构与代码骨架）**

版本：v1.0 ｜ 日期：2026-12-06 ｜ 状态：正式实施标准

# **一、文档索引与工程约束**

## **1.1 配套设计文档索引**

本工程实施文档为技术落地的核心规范，业务规则与视觉呈现必须严格对齐以下两份顶层设计规范：

* 主商业化策划文档：[《第三颗星》2.0 商业化设计文档（纯 IAA 微信小游戏版）](https://docs.google.com/document/d/1gRZaxQdUPDlC0UjZ3A_OTo20_nWtmzrUKuqc5P6TzYM/edit?usp=drivesdk&ouid=100617917543262348750)  
* 视觉交互规范手册：[《第三颗星》UI、交互与手感设计规范手册](https://docs.google.com/document/d/1CRR6V_Yl5aXA8RWqAHh17UBKxX6DN0uPJs5mD_hDNUE/edit?usp=drivesdk&ouid=100617917543262348750)

## **1.2 工程现状与硬性技术约束**

* **代码仓库**：托管于 `https://github.com/ghfanglei/minigame`，主开发与发布分支为 `main`。  
* **部署基础设施**：AWS Lightsail 实例（`ubuntu@175.41.228.193`），运行 Node.js 22 LTS。应用由 systemd 管理（服务名 `thirdstar.service`），绑定本地环回端口 `127.0.0.1:8173`。  
* **网络与反向代理约束**：外网接入层采用 Caddy 反向代理，监听公网 HTTPS `:8443` 端口并转发至 `:8173`。宿主机标准 `:443` 端口由系统级 sing-box 进程独占，禁止篡改、监听或重启该端口。  
* **运行时依赖约束**：服务端严格保持零外部第三方 NPM 运行时依赖，持久化存储使用 Node 22 原生内置的 `node:sqlite` 模块驱动；前端渲染使用浏览器及微信宿主的原生 Canvas 2D 上下文，杜绝引入 PixiJS、Phaser、Cocos 等重型游戏引擎。  
* **包体与性能红线**：微信小游戏主包体积严格控制在 2.2MB 以内（音频、星空集图等大素材移至子包或 CDN 预加载）；在弱网环境（2G/3G 及弱 4G 模拟）下首屏就绪耗时（TTI）必须低于或等于 2.0 秒。

# **二、前后端共享内核目录结构**

项目采用单仓（Monorepo）同构模式组织前后端代码，确保核心博弈推演规则与计分公式在客户端与服务端之间严格共用，根除逻辑分叉隐患。  
minigame/  
├── package.json                   \# 工程元数据（零外部生产依赖）  
├── game.json                      \# 微信小游戏配置（横竖屏、分包结构）  
├── project.config.json            \# 微信开发者工具工程配置  
├── src/  
│   ├── core/  
│   │   ├── engine.js              \# 纯确定性落子、连线闭合判定与 AI 核心算法（三端共用）  
│   │   └── streak-config.js       \# 连胜闯星 AI 难度阶段梯度表与冻结计分公式（三端共用）  
│   ├── render/  
│   │   └── watercolor-renderer.js \# 暖纸星绘双层离屏 Canvas、水彩积色边与微颤铅笔线渲染器  
│   └── platform/  
│       ├── adapter.js             \# Web 与微信小游戏 API 桥接层（Storage、震动、胶囊布局）  
│       └── ad-manager.js          \# 统一纯 IAA 广告抽象层（Web Mock / 微信流量主 \+ 温情兜底）  
├── server/  
│   ├── server.js                  \# Node.js 22 原生 HTTP/WebSocket 服务入口  
│   ├── routes/  
│   │   └── game-api.js            \# 闯星推进、每日星图、排行榜与数据埋点 REST API  
│   ├── services/  
│   │   └── replay-verifier.js     \# 确定性种子整局动作回放校验防作弊服务  
│   └── repo/  
│       └── sqlite-repo.js         \# 基于 node:sqlite 的 WAL 模式仓储层（预留后续平滑迁移抽象）  
└── subpackages/  
├── collection/                \# 分包：我的星空（6 套解锁插画高品质静态资源）  
└── multiplayer/               \# 分包：好友联机对战房间扩展模块

# **三、前端核心模块代码骨架**

## **3.1 前后端共用计分与难度配置（`src/core/streak-config.js`）**

```js
/**
 * src/core/streak-config.js
 * 前后端同构：计分公式、AI 梯度阶段配置
 */

export const SCORE_RULES = {
  BASE_TRIANGLE_SCORE: 100, // 成三角基础分
  ASSIMILATION_SCORE: 50,    // 同化每个独立三角得分（固定加分，不参与连击翻倍）
  WIN_BASE_BONUS: 500,       // 获胜基础额外奖励分

  // 计算当局获胜难度系数：第 1 局为 1.0，每增加 1 局递增 0.25
  getStageMultiplier(stageNum) {
    const s = Math.max(1, Math.floor(stageNum));
    return 1 + 0.25 * (s - 1);
  },

  // 计算闭合成三角得分（第 combo 连击：基础分 * combo）
  calcComboScore(comboCount) {
    const c = Math.max(1, Math.floor(comboCount));
    return this.BASE_TRIANGLE_SCORE * c;
  },

  // 计算结算整局胜场得分
  calcWinBonus(stageNum) {
    return Math.round(this.WIN_BASE_BONUS * this.getStageMultiplier(stageNum));
  }
};

export const AI_DIFFICULTY_TIERS = {
  GLIMMER: {
    key: 'glimmer',
    name: '微光',
    thinkDelayMs: 650,
    searchDepth: 1,
    randomFlawRate: 0.35,
    mechanismCount: 0
  },
  STARLIGHT: {
    key: 'starlight',
    name: '星芒',
    thinkDelayMs: 500,
    searchDepth: 2,
    randomFlawRate: 0.15,
    mechanismCount: 1
  },
  STAR: {
    key: 'star',
    name: '繁星',
    thinkDelayMs: 420,
    searchDepth: 3,
    randomFlawRate: 0.05,
    mechanismCount: 2
  },
  NEBULA: {
    key: 'nebula',
    name: '星云',
    thinkDelayMs: 350,
    searchDepth: 4,
    randomFlawRate: 0.0,
    mechanismCount: 2
  }
};

export function getStageProfile(stageNum) {
  const stage = Math.max(1, Math.floor(stageNum));
  if (stage <= 2) {
    return { stage, ...AI_DIFFICULTY_TIERS.GLIMMER };
  } else if (stage <= 4) {
    return { stage, ...AI_DIFFICULTY_TIERS.STARLIGHT };
  } else if (stage <= 7) {
    return { stage, ...AI_DIFFICULTY_TIERS.STAR };
  }
  return { stage, ...AI_DIFFICULTY_TIERS.NEBULA };
}
```

## **3.2 暖纸星绘双层离屏渲染器（`src/render/watercolor-renderer.js`）**

```js
/**
 * src/render/watercolor-renderer.js
 * 暖纸星绘渲染器：双层离屏缓存、DPR 自适应、水彩积色边缘与微颤铅笔线
 */

export const PALETTE = {
  light: {
    paperBg: '#FAF8F5',
    pencilLine: '#4A443F',
    gridDot: '#D5CFC9',
    goldAccent: '#E2B45A',
    players: ['#D97D64', '#7B9E87', '#9B8EA9', '#7FAAC2']
  },
  dark: {
    paperBg: '#1B222C',
    pencilLine: '#F4E8C1',
    gridDot: '#3E4959',
    goldAccent: '#EAC574',
    players: ['#E68E77', '#8EB49B', '#B0A2BF', '#93BED6']
  }
};

export class WatercolorRenderer {
  constructor(mainCanvas, options = {}) {
    this.canvas = mainCanvas;
    this.ctx = mainCanvas.getContext('2d');

    this.theme = options.theme || 'light';

    this.maxDpr = options.maxDpr || 2;
    this.dpr = Math.min(window.devicePixelRatio || 1, this.maxDpr);

    this.offscreenCanvas = null;
    this.offscreenCtx = null;

    this.logicalWidth = 0;
    this.logicalHeight = 0;
  }

  resize(width, height) {
    this.logicalWidth = width;
    this.logicalHeight = height;

    this.canvas.width = Math.round(width * this.dpr);
    this.canvas.height = Math.round(height * this.dpr);
    this.canvas.style.width = `${width}px`;
    this.canvas.style.height = `${height}px`;
    this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);

    // 初始化/同步背景离屏 Canvas 尺寸
    if (typeof OffscreenCanvas !== 'undefined') {
      this.offscreenCanvas = new OffscreenCanvas(this.canvas.width, this.canvas.height);
    } else {
      this.offscreenCanvas = document.createElement('canvas');
      this.offscreenCanvas.width = this.canvas.width;
      this.offscreenCanvas.height = this.canvas.height;
    }
    this.offscreenCtx = this.offscreenCanvas.getContext('2d');
    this.offscreenCtx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
  }

  // 伪随机确定性扰动哈希（保证重绘抖动一致）
  _seededOffset(seed, index) {
    const val = Math.sin(seed * 997 + index * 37.1) * 43758.5453;
    return (val - Math.floor(val) - 0.5) * 2; // 返回 [-1, 1]
  }

  // 绘制水彩浸润效果的闭合三角形
  drawWatercolorTriangle(ctx, p1, p2, p3, baseColorHex, seed = 1) {
    const cx = (p1.x + p2.x + p3.x) / 3;
    const cy = (p1.y + p2.y + p3.y) / 3;
    const r = Math.max(
      Math.hypot(p1.x - cx, p1.y - cy),
      Math.hypot(p2.x - cx, p2.y - cy),
      Math.hypot(p3.x - cx, p3.y - cy)
    );

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(p1.x, p1.y);
    ctx.lineTo(p2.x, p2.y);
    ctx.lineTo(p3.x, p3.y);
    ctx.closePath();

    // 内部剪裁保证水彩积色沿物理边缘堆积
    ctx.clip();

    const grad = ctx.createRadialGradient(cx, cy, r * 0.1, cx, cy, r * 1.15);
    grad.addColorStop(0, `${baseColorHex}33`); // 中心淡显
    grad.addColorStop(0.7, `${baseColorHex}66`);
    grad.addColorStop(1, `${baseColorHex}B8`);  // 边缘积色加深

    ctx.fillStyle = grad;
    ctx.fill();

    // 积色边缘内描边
    ctx.lineWidth = 2.5;
    ctx.strokeStyle = `${baseColorHex}7F`;
    ctx.stroke();

    ctx.restore();
  }

  // 绘制具象手绘微颤铅笔线（支持 growth 动效，progress: 0 ~ 1）
  drawPencilLine(ctx, from, to, progress = 1.0, seed = 42) {
    const currentTo = {
      x: from.x + (to.x - from.x) * progress,
      y: from.y + (to.y - from.y) * progress
    };
    const dist = Math.hypot(currentTo.x - from.x, currentTo.y - from.y);
    const steps = Math.max(2, Math.floor(dist / 14));
    const themePalette = PALETTE[this.theme];

    ctx.save();
    ctx.beginPath();
    ctx.strokeStyle = themePalette.pencilLine;
    ctx.lineWidth = 1.8;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    ctx.moveTo(from.x, from.y);
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const nx = from.x + (currentTo.x - from.x) * t;
      const ny = from.y + (currentTo.y - from.y) * t;
      // 微颤扰动：终点不扰动，保证拓扑对齐
      const jitter = (i === steps) ? 0 : this._seededOffset(seed, i) * 0.75;
      const perpX = -(to.y - from.y) / (dist || 1);
      const perpY = (to.x - from.x) / (dist || 1);

      ctx.lineTo(nx + perpX * jitter, ny + perpY * jitter);
    }
    ctx.stroke();
    ctx.restore();
  }

  // 渲染底层静态纸纹与完成的色块
  renderBackground(staticTriangles = []) {
    const ctx = this.offscreenCtx;
    const themePalette = PALETTE[this.theme];

    ctx.fillStyle = themePalette.paperBg;
    ctx.fillRect(0, 0, this.logicalWidth, this.logicalHeight);

    for (let i = 0; i < staticTriangles.length; i++) {
      const t = staticTriangles[i];
      this.drawWatercolorTriangle(ctx, t.p1, t.p2, t.p3, t.color, i + 1);
    }
  }

  // 合成顶层动态交互线并刷入主屏
  compositeFrame(activeLines = []) {
    this.ctx.clearRect(0, 0, this.logicalWidth, this.logicalHeight);
    // 1. 刷入预渲染离屏层
    this.ctx.drawImage(this.offscreenCanvas, 0, 0, this.logicalWidth, this.logicalHeight);

    // 2. 绘制活动层手绘线条
    for (const line of activeLines) {
      this.drawPencilLine(this.ctx, line.from, line.to, line.progress ?? 1.0, line.seed || 101);
    }
  }
}
```

## **3.3 纯 IAA 统一广告抽象层（`src/platform/ad-manager.js`）**

```js
/**
 * src/platform/ad-manager.js
 * 纯 IAA 激励广告调度管理器（双端同构，微信真实组件与 Web 模拟无缝降级）
 */

export const AD_PLACEMENTS = {
  REWIND: 'rewind',           // 悔棋
  REVIVE: 'revive',           // 连胜断点复活
  HINT: 'hint',               // 灵感提示
  REROLL: 'reroll',           // 刷新星轨盘面
  DAILY_RETRY: 'daily_retry', // 每日星图额外挑战
  DOUBLE_STAR: 'double_star', // 结算星尘双倍
  SKIN_TRY: 'skin_try'        // 限定画风试用
};

export class AdManager {
  constructor(options = {}) {
    this.isWeChat = typeof wx !== 'undefined' && Boolean(wx.createRewardedVideoAd);
    this.adUnitIdMap = options.adUnitIdMap || {};
    this.onEventTrack = options.onEventTrack || (() => {});

    this.rewardedAdInstance = null;
    this.busy = false;
    this.currentContext = null;
    this.adTimeoutTimer = null;
  }

  init() {
    if (!this.isWeChat) return;
    const defaultUnitId = this.adUnitIdMap.default || '';
    if (!defaultUnitId) return;

    this.rewardedAdInstance = wx.createRewardedVideoAd({
      adUnitId: defaultUnitId,
      multitask: false
    });

    this.rewardedAdInstance.onError((err) => {
      this._handleAdError(err);
    });

    this.rewardedAdInstance.onClose((res) => {
      this._handleAdClose(res);
    });
  }

  // 判断并消耗今日首次无填充兜底权益
  _consumeDailyFallbackQuota() {
    const today = new Date().toISOString().slice(0, 10);
    const key = `fallback_ad_quota_${today}`;
    const used = localStorage.getItem(key);
    if (!used) {
      localStorage.setItem(key, '1');
      return true;
    }
    return false;
  }

  // 广告展示核心对外统一入口
  async showRewardAd(placement) {
    if (this.busy) {
      return { success: false, reason: 'BUSY', rewarded: false };
    }
    this.busy = true;

    return new Promise((resolve) => {
      this.currentContext = { placement, resolve };
      this.onEventTrack('ad_requested', { placement });

      if (!this.isWeChat) {
        // Web 研发环境 Mock 模式（1.2 秒模拟观看时延）
        setTimeout(() => {
          this.onEventTrack('ad_completed', { placement, mock: true });
          this.busy = false;
          resolve({ success: true, reason: 'OK_MOCK', rewarded: true });
        }, 1200);
        return;
      }

      // 微信环境：设置 3000ms 超时保护，避免黑屏悬挂
      this.adTimeoutTimer = setTimeout(() => {
        this._fallbackWarmHearted('TIMEOUT');
      }, 3000);

      this.rewardedAdInstance.load()
        .then(() => {
          clearTimeout(this.adTimeoutTimer);
          return this.rewardedAdInstance.show();
        })
        .catch((loadErr) => {
          clearTimeout(this.adTimeoutTimer);
          this._fallbackWarmHearted(loadErr?.errMsg || 'LOAD_FAILED');
        });
    });
  }

  _fallbackWarmHearted(reason) {
    const canWarmHeart = this._consumeDailyFallbackQuota();
    this.onEventTrack('ad_failed', {
      placement: this.currentContext?.placement,
      reason,
      fallbackGranted: canWarmHeart
    });

    const ctx = this.currentContext;
    this.busy = false;
    this.currentContext = null;

    if (canWarmHeart) {
      // 触发温情兜底赠予
      if (typeof wx !== 'undefined' && wx.showToast) {
        wx.showToast({ title: '星光护佑：本次免费赠予', icon: 'none', duration: 2200 });
      }
      ctx?.resolve({ success: true, reason: 'FALLBACK_WARM_HEARTED', rewarded: true });
    } else {
      ctx?.resolve({ success: false, reason, rewarded: false });
    }
  }

  _handleAdClose(res) {
    clearTimeout(this.adTimeoutTimer);
    const ctx = this.currentContext;
    this.busy = false;
    this.currentContext = null;

    if (!ctx) return;

    if (res && res.isEnded) {
      this.onEventTrack('ad_reward_granted', { placement: ctx.placement });
      ctx.resolve({ success: true, reason: 'WATCH_COMPLETE', rewarded: true });
    } else {
      this.onEventTrack('ad_aborted', { placement: ctx.placement });
      // 中途退出不发放奖励，不扣除当局使用限额
      ctx.resolve({ success: false, reason: 'SKIPPED_BY_USER', rewarded: false });
    }
  }

  _handleAdError(err) {
    clearTimeout(this.adTimeoutTimer);
    if (this.currentContext) {
      this._fallbackWarmHearted(err?.errMsg || 'WX_AD_ERROR');
    }
  }
}
```

# **四、服务端 API 契约与 `node:sqlite` 实现骨架**

## **4.1 HTTP API 接口契约规范**

| 接口路由与方法 | 协议 | 核心入参（Request Body） | 核心返回载荷（Response Data） | 错误码与防作弊处理 |
| :---- | :---- | :---- | :---- | :---- |
| `POST /api/streak/start` | HTTPS | `{ userId, restart?: boolean }` | `{ runId, stageNum, seed, totalScore, snapshot }` | `RUN_CONFLICT`：已有活动局且未声明强制重开 |
| `POST /api/streak/settle` | HTTPS | `{ userId, runId, stageNum, moves, usedProps, snapshot }` | `{ valid, won, verifiedScore, totalScore, nextSeed?, rankPreview? }` | `REPLAY_CHECK_FAILED`：重放动作不合法或得分作弊 |
| `GET /api/daily-puzzle` | HTTPS | Query: `userId` | `{ dateKey, seed, freeUsed, extraUsed, bestScore }` | `CHALLENGE_EXHAUSTED`：今日次数已耗尽 |
| `POST /api/daily-puzzle/settle` | HTTPS | `{ userId, dateKey, moves, usedProps }` | `{ valid, verifiedScore, bestScore, beatPercent }` | `ILLEGAL_MOVE_SEQUENCE`：拓扑落子轨迹非法 |
| `GET /api/leaderboard` | HTTPS | Query: `type, userId` | `{ periodKey, top: [{ rank, nickName, avatarUrl, score }], me: { rank, bestScore, totalPlayers } }` | `INVALID_PERIOD_TYPE`：周期参数格式不合法 |
| `POST /api/events` | HTTPS | `{ userId, events: [{ name, params, ts }] }` | `{ accepted: number }` | `PAYLOAD_OVERSIZE`：批量数组超过 50 条上限 |

## **4.2 SQLite 仓储层与北京时间周期键（`server/repo/sqlite-repo.js`）**

/\*\*

* server/repo/sqlite-repo.js  
* 基于 Node 22 原生 node:sqlite 实现的仓储层（WAL 模式）  
  \*/

import { DatabaseSync } from 'node:sqlite';

export function getBjtPeriodKeys(now \= new Date()) {  
// 转换至北京时间 (UTC+8)  
const bjtOffsetMs \= 8 \* 60 \* 60 \* 1000;  
const bjtDate \= new Date(now.getTime() \+ bjtOffsetMs);

const y \= bjtDate.getUTCFullYear();  
const m \= String(bjtDate.getUTCMonth() \+ 1).padStart(2, '0');  
const d \= String(bjtDate.getUTCDate()).padStart(2, '0');  
const dailyKey \= `${y}-${m}-${d}`;

// 计算 ISO 8601 周键（以周一 00:00 为分界点）  
const target \= new Date(bjtDate.getTime());  
const dayNr \= (bjtDate.getUTCDay() \+ 6\) % 7; // 周一为 0  
target.setUTCDate(target.getUTCDate() \- dayNr \+ 3);  
const firstThursday \= target.getTime();  
target.setUTCMonth(0, 1);  
if (target.getUTCDay() \!== 4\) {  
target.setUTCMonth(0, 1 \+ ((4 \- target.getUTCDay()) \+ 7\) % 7);  
}  
const weekNum \= 1 \+ Math.ceil((firstThursday \- target.getTime()) / 604800000);  
const weeklyKey \= `${y}-W${String(weekNum).padStart(2, '0')}`;

return { dailyKey, weeklyKey };  
}

export class SqliteGameRepo {  
constructor(dbFilePath) {  
this.db \= new DatabaseSync(dbFilePath);  
this.initPragmas();  
this.createTables();  
}

initPragmas() {  
this.db.exec(\`  
PRAGMA journal\_mode \= WAL;  
PRAGMA synchronous \= NORMAL;  
PRAGMA foreign\_keys \= ON;  
PRAGMA temp\_store \= MEMORY;  
PRAGMA cache\_size \= \-64000;  
\`);  
}

createTables() {  
this.db.exec(\`  
CREATE TABLE IF NOT EXISTS users (  
user\_id TEXT PRIMARY KEY,  
nickname TEXT,  
avatar\_url TEXT,  
created\_at INTEGER NOT NULL,  
last\_login\_at INTEGER NOT NULL  
);

```
  CREATE TABLE IF NOT EXISTS streak_runs (
    run_id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    stage_num INTEGER NOT NULL,
    current_seed INTEGER NOT NULL,
    accumulated_score INTEGER NOT NULL,
    is_active INTEGER NOT NULL,
    revived_in_stage INTEGER DEFAULT 0,
    snapshot_json TEXT,
    started_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id)
  );

  CREATE TABLE IF NOT EXISTS leaderboard_scores (
    period_key TEXT NOT NULL,
    type TEXT NOT NULL,
    user_id TEXT NOT NULL,
    best_score INTEGER NOT NULL,
    achieved_at INTEGER NOT NULL,
    PRIMARY KEY (period_key, type, user_id),
    FOREIGN KEY (user_id) REFERENCES users(user_id)
  );

  CREATE TABLE IF NOT EXISTS analytics_events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    event_name TEXT NOT NULL,
    params_json TEXT,
    created_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_streak_user_active ON streak_runs(user_id, is_active);
  CREATE INDEX IF NOT EXISTS idx_lb_period_score ON leaderboard_scores(period_key, type, best_score DESC);
  CREATE INDEX IF NOT EXISTS idx_events_name_time ON analytics_events(event_name, created_at);
`);
```

}

getActiveRun(userId) {  
const stmt \= this.db.prepare(\`  
SELECT run\_id AS runId, stage\_num AS stageNum, current\_seed AS currentSeed,  
accumulated\_score AS totalScore, revived\_in\_stage AS revivedInStage,  
snapshot\_json AS snapshotJson  
FROM streak\_runs  
WHERE user\_id \= ? AND is\_active \= 1  
LIMIT 1  
\`);  
const row \= stmt.get(userId);  
if (\!row) return null;  
return {  
...row,  
snapshot: row.snapshotJson ? JSON.parse(row.snapshotJson) : null  
};  
}

upsertLeaderboardScore(periodKey, type, userId, score) {  
const now \= Date.now();  
const stmt \= this.db.prepare(\`  
INSERT INTO leaderboard\_scores (period\_key, type, user\_id, best\_score, achieved\_at)  
VALUES (?, ?, ?, ?, ?)  
ON CONFLICT(period\_key, type, user\_id) DO UPDATE SET  
best\_score \= MAX(leaderboard\_scores.best\_score, excluded.best\_score),  
achieved\_at \= CASE WHEN excluded.best\_score \> leaderboard\_scores.best\_score THEN excluded.achieved\_at ELSE leaderboard\_scores.achieved\_at END  
\`);  
stmt.run(periodKey, type, userId, score, now);  
}

getLeaderboard(periodKey, type, currentUserId, limit \= 50\) {  
const listStmt \= this.db.prepare(\`  
SELECT l.best\_score AS score, u.user\_id AS userId, u.nickname, u.avatar\_url AS avatarUrl  
FROM leaderboard\_scores l  
LEFT JOIN users u ON l.user\_id \= u.user\_id  
WHERE l.period\_key \= ? AND l.type \= ?  
ORDER BY l.best\_score DESC, l.achieved\_at ASC  
LIMIT ?  
\`);  
const topRows \= listStmt.all(periodKey, type, limit);  
const top \= topRows.map((r, idx) \=\> ({ rank: idx \+ 1, ...r }));

```
// 获取自身排位与分数
const meScoreStmt = this.db.prepare(`
  SELECT best_score FROM leaderboard_scores WHERE period_key = ? AND type = ? AND user_id = ?
`);
const meRow = meScoreStmt.get(periodKey, type, currentUserId);

let me = { rank: -1, bestScore: 0, totalPlayers: 0 };
if (meRow) {
  const rankStmt = this.db.prepare(`
    SELECT COUNT(1) AS betterCount FROM leaderboard_scores
    WHERE period_key = ? AND type = ? AND best_score > ?
  `);
  const rankInfo = rankStmt.get(periodKey, type, meRow.best_score);
  me.rank = (rankInfo?.betterCount || 0) + 1;
  me.bestScore = meRow.best_score;
}

const countStmt = this.db.prepare(`
  SELECT COUNT(1) AS total FROM leaderboard_scores WHERE period_key = ? AND type = ?
`);
me.totalPlayers = countStmt.get(periodKey, type)?.total || 0;

return { periodKey, top, me };
```

}

// 超过 24 小时未操作的主动失效判定  
settleExpiredRuns(expirationHours \= 24\) {  
const threshold \= Date.now() \- expirationHours \* 3600 \* 1000;  
const stmt \= this.db.prepare(\`  
UPDATE streak\_runs  
SET is\_active \= 0, updated\_at \= ?  
WHERE is\_active \= 1 AND updated\_at \< ?  
\`);  
return stmt.run(Date.now(), threshold);  
}

// 批量埋点事件事务插入  
insertEvents(userId, events \= \[\]) {  
if (\!events.length) return 0;  
this.db.exec('BEGIN IMMEDIATE');  
try {  
const stmt \= this.db.prepare(`INSERT INTO analytics_events (user_id, event_name, params_json, created_at) VALUES (?, ?, ?, ?)`);  
for (const e of events) {  
stmt.run(userId, e.name, JSON.stringify(e.params \|\| {}), e.ts \|\| Date.now());  
}  
this.db.exec('COMMIT');  
return events.length;  
} catch (err) {  
this.db.exec('ROLLBACK');  
throw err;  
}  
}  
}

## **4.3 整局确定性重放防作弊服务（`server/services/replay-verifier.js`）**

```js
/**
 * server/services/replay-verifier.js
 * 确定性重放校验服务：杜绝客户端篡改胜负状态与分数
 */

import { SCORE_RULES, getStageProfile } from '../../src/core/streak-config.js';
// 导入与客户端完全同构的纯函数逻辑核心
import { Engine } from '../../src/core/engine.js';

export class ReplayVerifier {
  /**
   * 校验当局回放轨迹
   * @param {Object} param0
   * @param {number} param0.seed 当局固定随机种子
   * @param {number} param0.stageNum 关卡序号
   * @param {Array} param0.moves 落子步数数组 [{ p1, p2, player: 1|2 }]
   * @param {Object} param0.usedProps 道具消耗计数 { rewind: number, reroll: number }
   * @param {number} param0.reportedScore 客户端上报分数
   */
  static verifyStageReplay({ seed, stageNum, moves, usedProps = {}, reportedScore }) {
    // 1. 道具硬限制校验：单局悔棋 <= 1，重掷 <= 1
    const rewindCount = Number(usedProps.rewind) || 0;
    const rerollCount = Number(usedProps.reroll) || 0;
    if (rewindCount > 1 || rerollCount > 1) {
      return { valid: false, reason: 'PROP_LIMIT_EXCEEDED', verifiedScore: 0 };
    }

    const stageConfig = getStageProfile(stageNum);
    const simEngine = new Engine({
      seed,
      boardType: 'triangle',
      difficulty: stageConfig.key
    });

    let simulatedScore = 0;
    let consecutiveTriangles = 0;

    // 2. 逐步回放棋步
    for (let i = 0; i < moves.length; i++) {
      const step = moves[i];
      const moveResult = simEngine.applyMove(step.p1, step.p2, step.player);
      if (!moveResult.success) {
        return { valid: false, reason: `ILLEGAL_MOVE_AT_STEP_${i}`, verifiedScore: 0 };
      }

      // 仅当玩家（player === 1）落子并形成有效结构时计分
      if (step.player === 1) {
        if (moveResult.formedTriangles > 0) {
          consecutiveTriangles += moveResult.formedTriangles;
          simulatedScore += SCORE_RULES.calcComboScore(consecutiveTriangles);
        } else {
          consecutiveTriangles = 0;
        }

        if (moveResult.assimilatedCount > 0) {
          simulatedScore += moveResult.assimilatedCount * SCORE_RULES.ASSIMILATION_SCORE;
        }
      }
    }

    // 3. 终局状态与加分结算
    const isGameOver = simEngine.isFinished();
    if (!isGameOver) {
      return { valid: false, reason: 'GAME_NOT_TERMINATED', verifiedScore: 0 };
    }

    const won = simEngine.getWinner() === 1;
    if (won) {
      simulatedScore += SCORE_RULES.calcWinBonus(stageNum);
    }

    // 4. 严格校验分数一致性
    if (Math.abs(simulatedScore - reportedScore) > 0) {
      return {
        valid: false,
        reason: 'SCORE_MISMATCH',
        verifiedScore: simulatedScore,
        reportedScore
      };
    }

    return {
      valid: true,
      won,
      verifiedScore: simulatedScore
    };
  }
}
```

# **五、微信小游戏分包配置与 Lightsail 运维备份**

## **5.1 微信 `game.json` 分包配置**

为确保首屏资源处于极佳加载状态，游戏主包移除非首屏非核心代码与静态资源。

```
{
  "deviceOrientation": "portrait",
  "showStatusBar": false,
  "networkTimeout": {
    "request": 6000,
    "connectSocket": 6000
  },
  "subpackages": [
    {
      "name": "collection",
      "root": "subpackages/collection/",
      "pages": []
    },
    {
      "name": "multiplayer",
      "root": "subpackages/multiplayer/",
      "pages": []
    }
  ],
  "preloadRule": {
    "pages/index": {
      "network": "all",
      "packages": ["collection"]
    }
  }
}
```

## **5.2 Lightsail 每日安全热备与运维手册**

SQLite 在高并发 WAL 模式下，直接使用系统 `cp` 命令复制正在写入的 `.db` 文件极易导致页面校验损坏。必须调用 SQLite 官方 `.backup` API 安全导出快照。

```
# 1. 每日定时备份脚本与 Crontab（北京时间凌晨 03:00，即 UTC 19:00 执行）
# 在 ubuntu 宿主机执行 crontab -e 追加以下任务：
0 19 * * * /usr/bin/sqlite3 /home/ubuntu/minigame/server/data/thirdstar.db ".backup '/home/ubuntu/backups/thirdstar-$(date +\%Y\%m\%d).db'" && find /home/ubuntu/backups/ -name "thirdstar-*.db" -mtime +14 -delete

# 2. 核心 systemd 服务维护常用指令
sudo systemctl daemon-reload
sudo systemctl restart thirdstar.service
sudo systemctl status thirdstar.service

# 3. 生产实时日志排查
journalctl -u thirdstar.service -n 100 --no-pager
journalctl -u thirdstar.service -f -o cat
```

# **六、上线前工程自测 Checklist**

## **6.1 数值与防作弊验证**

- [ ] **千局自动化回归**：执行 `node tests/sim-1000-games.js`，运行 1,000 局自动化模拟，前 10 局玩家连胜得分分布平均值必须收敛于设计区间（第 1 局约 950–1,200 分，第 5 局约 3,800–4,600 分），无得分死循环异常。  
- [ ] **恶意数据拦截**：使用 Postman 模拟篡改 `settle` 请求中的上报分数（虚增 500 分）与道具次数（上报 `rewind: 2`），验证服务端 `verifyStageReplay` 正确拦截并记录 `REPLAY_CHECK_FAILED`。  
- [ ] **防作弊黑名单处置**：验证发生校验失败后，当前 Run 立即标记失效，连胜进度归零，且异常行为上报埋点。

## **6.2 广告与异常态验证**

- [ ] **弱网温情降级**：通过手机设置或 Charles 断网、无填充（模拟错误码 1004），确认触发每日首次「星光护佑」免费发奖机制，当日第 2 次触发时能够正确弹窗提示「星光暂歇」且不扣除当局复活机会。  
- [ ] **中途退出不发奖**：观看激励视频过程中点击左上角关闭（`res.isEnded === false`），确认游戏不发放道具、不重置盘面，并且不计入该局广告使用上限。  
- [ ] **前后台切入切出保护**：在对局关键落子帧执行 `wx.onHide` 将游戏切至后台 30 秒，切回（`wx.onShow`）后 Canvas 渲染上下文、离屏背景缓冲层与连胜计时器无白屏、无重置、状态零丢失。

## **6.3 性能与适配验证**

- [ ] **低端机帧率稳定性**：在 Redmi 9A 等入门级测试机上连续对局 15 分钟，在复杂三角同化积色粒子爆发时，渲染帧率不低于 58 fps，手机背板无剧烈发烫。  
- [ ] **异形屏胶囊适配**：在 iPhone 15 Pro（灵动岛）与主流挖孔屏安卓真机上实测，顶部金币、星尘及放弃按钮完全落在系统胶囊安全区下方（`safeArea.top + 8px`），无任何 UI 重叠遮挡。  
- [ ] **首屏加载时延**：构建后的主包体积严格控制在 2.05MB（≤ 2.2MB 红线），在 Chrome DevTools 模拟 3G 弱网环境下，从点击小游戏图标到主界面完全就绪可点击耗时 ≤ 1.95 秒。

## **6.4 微信平台合规验证**

- [ ] **诱导分享排查**：全局扫描代码，严禁出现「分享后获得提示」、「转发至 3 个群解锁」等文案与逻辑，仅允许主动点击的结算分享。  
- [ ] **隐私保护弹窗**：首次启动游戏时，微信 `wx.onNeedPrivacyAuthorization` 隐私保护指引弹窗弹出顺畅，用户点击「拒绝」退出游戏，点击「同意」后正常初始化本地缓存。  
- [ ] **内容安全校验**：玩家修改昵称时，服务端同步调用微信小游戏后台 `security.msgSecCheck` 接口，对于色情、违禁涉政关键词进行拦截。  
- [ ] **版号与备案信息公示**：在主界面设置面板与加载底部显著位置，标明小游戏软件著作权登记号与备案号。

