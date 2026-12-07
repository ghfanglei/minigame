# 第三颗星 · 微信小游戏工程（`wx-minigame`）

本目录为《第三颗星 · The Third Star》的纯 Canvas 2D 微信小游戏独立运行包，与仓库根路径的 Web 版共享全部核心引擎、AI 算法、数值校准、水彩渲染器、图鉴配置与跨端适配器，严禁额外第三方 NPM 依赖，主包体积控制远低于 **2.2 MB**（微信小游戏主包上限 4 MB）。

---

## 1. 同步共享核心与校验主包体积

在仓库根目录执行：

```bash
npm run build:wx
```

该脚本会将最新共享模块（`engine.js`、`streak-config.js`、`collection-catalog.js`、`adapter.js`、`ad-manager.js`、`watercolor-renderer.js`）及 `assets/icon-144.png` / `icon-512.png` 同步到 `wx-minigame/shared/` 与 `wx-minigame/assets/`，并自动核算总包体是否 ≤ 2.2 MB。

---

## 2. 使用微信开发者工具打开

1. 打开「微信开发者工具」→ 选择 **导入项目**。
2. 项目目录选择本仓库下的 `wx-minigame/`。
3. `wx-minigame/project.config.json` 已预设小游戏 AppID `wxac127ac896ffd930`（注意：`WX_APPSECRET` 仅可在后端服务器环境变量中配置，切勿提交到仓库代码）。
4. 开发联调时如需跳过域名校验，可在工具右上角「详情 → 本地设置」勾选 **不校验合法域名**；正式上线前必须配置微信公众平台 request 合法域名为标准 **HTTPS 443 端口** 域名（例如通过 Nginx / Caddy 反代 `server.js`，微信不允许非 443 端口如 `:8443`）。

---

## 3. 生产环境变量与广告位对接

1. **服务端静默登录配置**（在运行 `node server.js` 的服务器环境变量中设置）：
   ```bash
   export WX_APPID="你的小游戏AppID"
   export WX_APPSECRET="你的小游戏AppSecret"
   ```
   - `POST /api/wx/login` 在检测到 `WX_APPID` 与 `WX_APPSECRET` 时会自动调用微信官方 `sns/jscode2session` 换取 `openid`；未配置时自动降级为确定性开发调试 ID（`wx_dev_*`），便于本地与自动化测试。
2. **客户端接口地址与流量主广告位**：
   - 编辑 `wx-minigame/src/config.js`：
     - `API_BASE_URL`：指向你的 HTTPS 服务端地址（如 `https://star.qingningji.cn:8443`）。
     - `AD_UNIT_IDS.default`：填入微信流量主审核通过后的激励视频广告单元 ID。
     - `AD_UNIT_IDS.interstitial`：填入插屏广告单元 ID（留空则安全跳过）。

---

## 4. GitHub Actions 自动部署到 Lightsail

仓库已包含 `.github/workflows/deploy-lightsail.yml`，配置完成后每次推送 `main` 分支都会自动拉取代码并重启 `thirdstar`：

1. 打开 GitHub 仓库的 **Settings → Secrets and variables → Actions → New repository secret**：
   - `LIGHTSAIL_SSH_KEY` 或 `AMZ_LIGHTSAIL_JP`（**必填**）：Lightsail 登录用的 `.pem` SSH 私钥全文。
   - `WX_APPSECRET`（推荐）：微信小游戏 AppSecret；填写后部署时会自动安全写入服务端 `/etc/systemd/system/thirdstar.service.d/wx.conf`（权限 `600`）。
   - `LIGHTSAIL_HOST`（可选，默认 `175.41.228.193`）、`LIGHTSAIL_APP_DIR`（可选，默认自动读取 `WorkingDirectory`）。
2. 配好 Secret 后，进入仓库 **Actions → Deploy to Lightsail → Run workflow** 即可立即触发首次远程部署。

---

## 5. 提审上线检查清单

- [ ] 执行 `npm run build:wx` 与 `npm test`，确保全部单测与微信模拟链路测试通过。
- [ ] 在微信公众平台配置 request / uploadFile / downloadFile 合法域名（标准 HTTPS 443）。
- [ ] 已上传 `assets/icon-144.png` / `assets/icon-512.png` 与审核隐私指引声明（无内购纯 IAA 小游戏无需版号，完成 ICP 小游戏备案与软著即可提审）。
- [ ] 真机预览验证：胶囊避让、`wx.login` 静默建号、激励视频 7 个点位 + `1004` 每日一次温暖兜底、开放数据域好友榜与 5:4 战书分享卡片。
