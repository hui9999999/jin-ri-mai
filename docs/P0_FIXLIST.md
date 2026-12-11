# P0 安全修复清单（v2 · 开工前已对齐）

> 项目：price-ledger（商品比价个人助手）
> 整理：2026-12-10 ｜ v2 修订：融入 6 条实操补充 + 代码复核新发现的暗坑，**本版为唯一执行依据**
> 基线：`npm run typecheck` ✅ ／ `npm test` 91 项全绿 ✅ ／ `npm run build` ✅ ／ **尚未 `git init`**
> 全局验收：`npm run typecheck && npm test && npm run build`
> 目标：P0 全修完后再进入 Electron / Windows 公开发布打包，让桌面版直接继承这套安全底座

---

## 一、动手前必读：鉴权改动会联动的调用方（v2 已补全）

不能只改 `server/index.ts`。以下位置都向本地服务发请求：

| 位置 | 调用方式 | 需要的改动 |
| --- | --- | --- |
| `client/src/api.ts:33` `request()` | 同源 `fetch('/api/...')` | 走 Cookie 通道，无需手抄 token |
| **`client/src/api.ts:413` `streamBuyingGuide()`** | **绕过 `request()` 直接 `fetch('/api/ai/guide/stream')` 做 SSE** | **独立同步改，否则 AI 助手直接 401**；SSE 401 需返回 JSON 而非 HTML |
| `server/bookmarklet.ts:89` | 电商页面跨域 POST `/api/ingest` | **定稿：改走同源 `openFallback`**，见第三节 |
| `extension/background.js:965, 1087, 1426, 1467` | service worker 跨域 fetch | 4 处加 token header |
| `extension/popup.js:161` | popup `fetch('/api/ingest')` | 加 token header；保留手动粘贴/轮换入口 |
| **`tests/api.test.ts:11`、`tests/logistics.test.ts:23`、`tests/weather.test.ts:21`** | **三份各自实现的 `inject()`**，共 **21 处** `createApp(db)`（17 / 3 / 1） | 建议抽 `tests/helpers/inject.ts` 共用，或让 `createApp(db, { authToken })` 支持测试注入 |
| `client/src/components/SettingsDrawer.tsx:120` | 整份 `form` 原样 PATCH | 掩码保存坑，见 P0-1 |

**核心原则**：不能简单地把 CORS 从 `origin: true` 收成「只允许 5173」——书签跨域 POST、扩展 service worker 跨域 fetch 都会立刻失效。主防线是**鉴权 + 只监听回环地址**，CORS 只是第二层。

---

## 二、凭证方案定稿（面向公开发布，替换 v1 的「打印 64 位 token」）

采用**双通道**，用户完全无感：

1. **同源网页 / 桌面端**：本地服务在访问首页时自动下发 `HttpOnly; SameSite=Strict; Path=/` Cookie（或同源启动态凭证），同源请求天然携带，跨站恶意网页拿不到。
2. **浏览器扩展**：用户打开「今日买」主界面 → 「采集通道」点一次**「一键授权扩展连接」**，由受信任的 `bridge.js` 把 token 写入 `chrome.storage.local`；popup 保留手动粘贴与轮换入口。

**为什么扩展必须单独走 token**：扩展 origin 是 `chrome-extension://<id>`，对 `localhost` 属于跨站；即使 `credentials: 'include'`，`SameSite=Strict` 也不会发送该 Cookie。一键授权不是体验优化，是必需通道。

**三个必须同时加的护栏**（v1 未覆盖，公开发布前硬要求）：

- [ ] **Host header 白名单（防 DNS rebinding）**：只监听回环 + Cookie 仍不够——恶意域名解析到 `127.0.0.1` 后浏览器视为同源，Cookie 会被自动带上。中间件需校验 `Host` 严格等于 `localhost:<port>` / `127.0.0.1:<port>`，其余返回 403。当前 `server/` 中**无任何 Host 校验**（唯一用到 `req.get('host')` 的是 `index.ts:2046` 生成书签）。
- [ ] **一键授权通道本身要防**：`bridge.js` 现只检查 `event.source === window`、不校验 `event.origin`，且注入所有 localhost 端口。授权消息若任何本地页面都能触发，等于把 token 送给恶意本地页。必须由应用白名单 Origin 触发，bridge 校验 `location.origin` + 消息类型白名单，与 P0-4 合并做。
- [ ] **CSRF 双保险**：对 `POST/PATCH/DELETE` 校验 `Origin` 或 `Sec-Fetch-Site: same-origin`，不单靠 `SameSite=Strict`。

端口范围：`npm start` 生产在 **3456**（同时提供静态前端，同源请求不触发 CORS），Vite 开发在 **5173**（跨域到 3456，需 CORS 放行）。桌面版若端口顺延 3456~3465，注意 **Chrome match pattern 不支持端口范围写法**，只能逐条列 10 条，或保留 `http://localhost/*` 通配 + 在 `bridge.js` 内做 `location.origin` 白名单校验（推荐后者，更灵活）。建议把允许的 Origin/端口抽成单一配置 `APP_ORIGINS`，避免散落在 CORS、manifest、bridge、popup 四处。

---

## 三、P0-1 · 本地服务零鉴权 + CORS 全开

**证据**

- `server/index.ts:306-317`：`cors({ origin: true })` + 主动设置 `Access-Control-Allow-Private-Network: true`。
- 全服务端无 `Authorization` / token / CSRF / Host 校验，约 70 个端点裸奔。
- `server/index.ts:2119`：`app.listen(port, ...)` 未绑定 host。
- `index.ts:1981` `GET /api/settings` 明文返回三个 Key；`index.ts:2054` + `db.ts:2367` `GET /api/backup/export` 默认 `includeSecrets=true`。
- `index.ts:2086 / 2091 / 2060`：reset / clear / import 可远程清空或覆盖数据。

**⚠️ 掩码保存坑（v2 新增，最容易改出 Bug）**

`SettingsDrawer.tsx:120` 把整个 `form` 原样 `PATCH /api/settings`，而 `db.ts:2190` 用 `{ ...current, ...patch }` **无条件覆盖所有字段**。若 `GET /api/settings` 返回 `sk-****abcd`，用户只改「常驻城市」再保存，就会把三个真实 Key（`llmApiKey` / `webSearchApiKey` / `logisticsApiKey`）全部覆盖成掩码字符串。此外 `SettingsDrawer.tsx:102-106` 的 `handleTestLlm` 会把掩码当 Key 直接发给服务商。

**修复步骤**

- [ ] `app.listen(port, '127.0.0.1', ...)`。
- [ ] 实现第二节的 Cookie + 扩展 token 双通道；token 用 `crypto.randomBytes(32)`，写入 `data/auth-token` 并加入 `.gitignore`，比较用 `crypto.timingSafeEqual`；支持轮换（扩展侧同步更新）。
- [ ] 鉴权中间件：`/api/health` 与首页静态资源放行，其余校验凭证，失败返回 **401 JSON**（SSE 端点尤其不能返回 HTML）。
- [ ] **Host 白名单 + Origin / `Sec-Fetch-Site` 校验**（第二节三个护栏）。
- [ ] `createApp(db, options?: { authToken?: string })` 可注入，供 21 处测试调用平滑兼容。
- [ ] CORS 白名单函数：`http://localhost:5173`、`http://127.0.0.1:5173`、`chrome-extension://<扩展ID>`；移除 `Access-Control-Allow-Private-Network`；OPTIONS 预检只放行白名单 Origin。（3456 为同源，无需 CORS 放行，但要在 manifest / 授权白名单里。）
- [ ] `GET /api/settings` 三字段掩码 + 返回 `secretsMasked: true` 元数据；`exportBackup` 默认 `includeSecrets = false`。
- [ ] **掩码防覆盖双保险**：① 前端密钥输入框未被用户改动时，PATCH **完全不带该字段**（主方案，不依赖字符串猜测）；② 后端 `updateSettings` 对掩码占位符 / `secretsMasked` 标记做兜底，识别到就不覆盖原值。
- [ ] **`client/src/api.ts:413` `streamBuyingGuide()` 同步带凭证**，并确认 401 时 SSE 解析不崩溃。
- [ ] **书签定稿：改走同源 `openFallback`**，去掉跨域 fetch，彻底消除「书签内嵌 token = 分享即泄露」。前端解析链路**已存在**：`App.tsx:402-411` 会读 `?import=` → `decodeBookmarkletPayload` → `setImportPrefill` / `setImportOpen` → `history.replaceState`，所以只需改 `server/bookmarklet.ts`，前端零改动。注意补两点：URL 长度上限（长标题 / 长图片 URL 的 base64 载荷）与 `window.open` 被拦截时的用户提示。
- [ ] `/api/demo/clear`、`/api/demo/reset`、`/api/backup/import`（replace）改为需二次确认参数，导入前自动写本地快照。

**验收**

- [ ] 无凭证请求 `/api/settings`、`/api/backup/export`、`/api/demo/clear` 均 401 且数据未变；错误 token 401；正确凭证 200。
- [ ] 外部 Origin 无 `Access-Control-Allow-Origin`；伪造 `Host: evil.example` 返回 403。
- [ ] **只改「常驻城市」保存后，三个真实 Key 均未被覆盖**；导出与设置响应无完整密钥。
- [ ] AI 助手流式对话可用，401 时给出明确错误而非解析崩溃。
- [ ] 书签导入在长标题载荷下仍成功；前端 / 书签 / 扩展 popup / passive 四条链路各回归一次。

---

## 四、P0-2 · SSRF 与凭据外泄

**证据**

- `index.ts:195-212`：`SettingsPatchSchema` 允许任意 `llmBaseUrl` / `webhookUrl`。
- `services/aiService.ts` 至少 8 处以 `Authorization: Bearer ${apiKey}` 请求 `chatEndpoint(baseUrl)`；`index.ts:1995` `fetch-models`、`:2005` `test-llm`、`:1861` **`ai/web-search/test`** 都会把请求体里的地址与库中真实 Key 混用。
- `services/notifier.ts:43`、`index.ts:2020` `test-webhook` 向任意 URL POST。
- `adapters/directUrl.ts:44-56`：`/^https?:\/\//` 之外无限制，`redirect: 'follow'`、无内网黑名单、无响应体上限。入口为 `index.ts:673` `/api/parse?fetchMetadata` 与 `:557` `refresh-detail`；`webSearch.ts:409` 的 DeepSeek 端点解析也受 `baseUrl` 影响。

**修复步骤**

- [ ] 抽统一 `safeFetch(url, init)`：仅 `https:`（本地模型 `http://localhost` 走单独白名单），拒绝 `127/8`、`10/8`、`172.16/12`、`192.168/16`、`169.254/16`、`::1`、`localhost` 与云元数据域名；逐跳校验重定向；保留 8s 超时；响应体累计上限 2MB。
- [ ] `llmBaseUrl` / `webhookUrl` 增加协议与域名白名单，设置页标注「仅可信服务商」并二次确认。
- [ ] **混用拒绝覆盖 3 个端点**：`fetch-models`、`test-llm`、`ai/web-search/test`。规则：请求体带了自定义 `baseUrl` 就必须同时带**新填的 Key**；若 Key 为掩码 / 空 / 未提供，直接拒绝，绝不回退到库中旧 Key。这一条同时堵死 P0-2 钓 Key 与 P0-1 掩码误发。
- [ ] `/api/parse` 与 `refresh-detail` 改为按商品平台域名白名单抓取；非白名单直接返回「需登录态，请用扩展采集」。
- [ ] 密钥只进 `Authorization` header，不拼进 URL（检查 `notifier.ts:25` bark 分支）。

**验收**

- [ ] 内网 IP、`169.254.169.254`、重定向到内网均被拒绝且不发请求。
- [ ] 自定义 baseUrl + 掩码/空 Key 的三个测试端点全部拒绝，本地 mock server 收不到真实 Key。
- [ ] 超大响应被截断并返回明确错误。

---

## 五、P0-3 · 敏感数据未隔离 / 仓库未初始化

**证据（v2 已复核）**

- `data/browser-profile/` **166MB** 含真实登录态；`data/price-ledger.db` 1.4MB 含个人消费记录。
- `.gitignore` 仅忽略 `data/*.db` 等，**未忽略 `data/` 与 `browser-profile/`**；项目尚无 `.git`。
- **该目录是早期 Playwright 遗留**：全局检索 `server/`、`client/`、`shared/`、`extension/`、`tests/`、配置与 `package.json`，无任何 `browser-profile` / `userDataDir` 引用，也无 playwright 依赖；命中的 `playwright` 仅是数据枚举值（`OfferSource`、`engine` 字段）。**v1 中「迁移目录 + `BROWSER_PROFILE_DIR` 环境变量」属过度设计，已删除。**

**修复步骤**

- [ ] **先**改 `.gitignore`（顺序不能反）：加入 `data/`、`.env*`、`*.local`；保留 `!data/.gitkeep` 如需空目录。
- [ ] 遗留目录直接忽略即可；如确认无用，经用户确认后删除（**删除前需用户明确同意**，按个人文件安全规则先列路径、说明风险）。
- [ ] **再** `git init`；`git add .` 后用 `git status --short` / `git ls-files data` 确认 `data/` 下无文件被跟踪。
- [ ] 确认 `data/auth-token` 同样被忽略。若曾误提交过，用 `git filter-repo` 清理历史并轮换所有密钥与电商登录态。

**验收**

- [ ] `git ls-files data` 为空；`.git` 体积不含百 MB 缓存。

---

## 六、P0-4 · 扩展消息桥无来源校验

**证据**

- `manifest.json:29-30`：`bridge.js` 注入**所有** `http://localhost/*` / `http://127.0.0.1/*`（不限端口）。
- `bridge.js:37-102`：只查 `channel` / `reqId`，不校验 `event.origin`，任意 `type/payload` 原样转发，且 `postMessage(..., '*')` 回传。
- `background.js:1502` `onMessage` 完全不校验 `sender`；`OPEN_FOREGROUND_TAB`(`:1571`) 可开任意 URL，`SEARCH_PLATFORMS` / `FETCH_DETAIL` / `SELECT_SKU` 会带三大平台真实登录态开页抓取。
- `popup.js:109-115`：`serverOrigin` 可任意填写并存入 storage。

**修复步骤**

- [ ] `background.js` 的 `onMessage` 开头统一校验 `sender.tab?.url` / `sender.id`，只接受扩展自身页面与应用白名单 Origin。
- [ ] 消息类型白名单 + 逐 handler 校验 `payload`；`OPEN_FOREGROUND_TAB` 用 `new URL()` 解析后匹配电商域名白名单，拒绝 `javascript:`、`file:`、内网地址。
- [ ] `bridge.js`：`postMessage` 目标从 `'*'` 改为明确 `location.origin`；转发前校验 `data.type`；**校验 `event.origin` 与 `document.location.origin` 是否在 `APP_ORIGINS` 白名单内**（含 3456 / 5173 / 桌面端口）。
- [ ] 「一键授权扩展连接」复用上述白名单校验，确保非应用页面无法骗到 token。
- [ ] manifest matches 收窄到实际端口，或保留通配 + bridge 内做 Origin 白名单（因 match pattern 不支持端口范围，推荐后者）；桌面版端口顺延统一由 `APP_ORIGINS` 配置驱动。
- [ ] `serverOrigin` 合法性校验：只允许 `http://localhost:<port>` / `http://127.0.0.1:<port>`。

**验收**

- [ ] 非白名单端口本地页面发 `SEARCH_PLATFORMS` / `OPEN_FOREGROUND_TAB` / 授权请求，全部被拒且不开页、不发请求、不返回 token。
- [ ] `OPEN_FOREGROUND_TAB` 传 `https://evil.example`、`javascript:...`、内网 IP 时被拒。
- [ ] 应用页面（**3456 与 5173 都测**）与 popup 的采集、一键授权流程回归通过。

---

## 七、v2 新增暗坑汇总（代码复核产出）

| # | 暗坑 | 证据 | 归属 |
| --- | --- | --- | --- |
| A | 掩码被整份 form 回写覆盖，**影响 3 个密钥字段**，`handleTestLlm` 也会误发掩码 | `SettingsDrawer.tsx:120, 102-106`；`db.ts:2190` | P0-1 |
| B | `streamBuyingGuide()` 绕过 `request()` 独立 fetch，SSE 401 需 JSON 错误 | `api.ts:413` | P0-1 |
| C | Cookie 方案必须配 Host 白名单防 DNS rebinding，当前零 Host 校验 | `server/index.ts` 全文 | P0-1 / 方案 |
| D | 扩展 origin 拿不到 `SameSite=Strict` Cookie，一键授权是必需通道；且授权通道自身要防 | `manifest.json`、`bridge.js:37` | P0-1 / P0-4 |
| E | 混用拒绝要覆盖 **3 个**测试端点（含 `ai/web-search/test`），非 2 个 | `index.ts:1861, 1995, 2005` | P0-2 |
| F | 三份独立 `inject()`、21 处 `createApp`；Chrome match pattern 不支持端口范围 | `tests/*.test.ts:11/23/21`、`manifest.json` | 测试 / P0-4 |
| G | 书签改同源方案**前端零改动**：`?import=` 解析链路已存在 | `App.tsx:402-411` | P0-1（利好） |
| H | `browser-profile` 无任何代码引用，无需迁移 | 全局检索 | P0-3（简化） |

---

## 八、执行顺序（有依赖，不要并行乱改）

1. **P0-3**：改 `.gitignore` → `git init` → 确认 `data/` 干净。
2. **P0-1 骨架**：只监听回环 + Host 白名单 + Cookie/token 双通道 + 鉴权中间件 + `createApp` 可注入 → 先让 **91 项测试（21 处 createApp / 3 份 inject）** 恢复全绿。
3. **P0-1 联动方**：`api.ts` 两处（含 SSE）→ 设置页掩码不回写 → 书签同源化 → 扩展 token 注入 → 一键授权。每步跑一次端到端导入。
4. **P0-2**：抽 `safeFetch` 替换所有外部请求点，三个测试端点加混用拒绝。
5. **P0-4**：与 P0-1 扩展改动合并做，统一 `APP_ORIGINS`、sender/origin 校验、一键授权防护。
6. 新增 `tests/security.test.ts`：401 / CORS / Host 伪造 / SSRF / 脱敏 / 掩码防覆盖 / 二次确认 / 消息来源。
7. 全局验收 → 之后才进入 Electron Windows 打包。

## 全局验收清单

- [ ] `npm run typecheck` 通过 ／ `npm test` 全绿（含安全用例）／ `npm run build` 通过
- [ ] 前端普通请求、AI 流式、书签导入、扩展 popup、扩展 passive 采集、一键授权，六条链路手工回归通过
- [ ] 只改非密钥字段保存后，三个真实 Key 不变
- [ ] `git ls-files data` 为空
- [ ] 外部 Origin / 伪造 Host / 无凭证请求全部被拒，响应中无密钥明文
- [ ] 桌面版端口顺延场景（3460 等）在 `APP_ORIGINS` 中可配置并回归通过

---

## 九、实施记录（2026-12-10）

P0-3 → P0-1 → P0-2 → P0-4 已全部落地。**验证**：`npm run typecheck` ✅ ／ `npm test` **100 项全绿**（原 91 + 新增 9 项安全回归）✅ ／ `npm run build` ✅ ／ 真实 HTTP 冒烟 **14/14** ✅ ／ `git ls-files data` 为空 ✅。

### 主要改动文件

| 文件 | 改动 |
| --- | --- |
| `server/security.ts` | 新增：token 生成/轮换、Host 白名单、CORS 白名单、CSRF 校验、Cookie 无感配对、API 鉴权、`assertSafeExternalUrl` / `safeFetch` / `readTextLimited` |
| `server/index.ts` | `createApp(db, options)` 可注入；`GET /api/settings` 脱敏；掩码防回写；改 baseUrl 必须提供新 Key；3 个测试端点拒绝混用旧 Key；导出默认脱敏；破坏性端点二次确认；书签 origin 校验；新增 `/api/auth/token`、`/api/auth/rotate`；生产只监听 `127.0.0.1` |
| `server/db.ts` | `exportBackup` 默认 `false`；`updateSettings` 掩码兜底 |
| `server/bookmarklet.ts` | 改走同源 `?import=`（前端解析链路已存在），去掉跨域 fetch |
| `server/services/aiService.ts` | 10 处请求统一走 `safeChatFetch`；`chatEndpoint` 加地址校验 |
| `server/adapters/webSearch.ts` | `fetchWithTimeout → safeWebFetch`；DeepSeek 端点非法时回落官方地址 |
| `server/adapters/directUrl.ts` / `smzdm.ts` / `services/notifier.ts` / `logisticsService.ts` | 全部出站请求收口到 `safeFetch`，页面抓取加响应体上限 |
| `client/src/api.ts` | `request()` 与 `streamBuyingGuide()` 两处 `credentials: 'include'`；破坏性调用带确认；新增授权/轮换接口 |
| `client/src/main.tsx` | 首屏先 ping `/api/health` 完成无感配对再挂载应用 |
| `client/src/components/SettingsDrawer.tsx` | 密钥脏值跟踪、保存不回传掩码；新增「一键授权扩展连接 / 轮换凭证」 |
| `client/src/extBridge.ts` | 新增 `authorizeExtension()`；`postMessage` 目标与来源收紧 |
| `extension/background.js` | token 注入 4 处 fetch；sender 校验、消息白名单、`SET_AUTH_TOKEN`、URL 白名单、`serverOrigin` 校验 |
| `extension/bridge.js` | 应用端口白名单、`event.origin` 校验、消息类型白名单、`postMessage` 目标收窄 |
| `extension/popup.js` / `popup.html` | 凭证手动保存入口、401 提示、`serverOrigin` 白名单、请求带 token |
| `tests/*.test.ts` | 21 处 `createApp` 改为显式 `{ authToken: null }`；破坏性调用补确认；书签断言更新 |
| `tests/security.test.ts` | 新增 9 项：401 / Host 伪造 / 外部 Origin / Cookie 配对 / 脱敏 / 掩码防覆盖 / 二次确认 / 混用拒绝 / SSRF / 书签同源化 |
| `.gitignore` | `data/`、`.env.*`、`*.local`、`.workbuddy/`；已执行 `git init` |

### 已知边界与待人工验证

- **未做实机验证**：扩展一键授权、popup 手动 token、passive 采集、书签导入、Electron 打包与桌面端口 3460 顺延——这些需要在浏览器/桌面端手工回归。
- **`APP_ORIGINS` 未抽成单一配置文件**：`background.js` 与 `bridge.js` 各自定义了相同端口规则（3456~3465 + 5173），当前取值一致；桌面版改端口需同步两处。
- **`weatherService.ts`** 使用硬编码第三方 URL 与可注入的 mock fetch，非用户可控主机名，未纳入本轮 `safeFetch` 收口。
- **`data/browser-profile/`（166MB 遗留）** 已忽略但**未删除**，按约定需你明确确认后才清理。
- 构建产物仍是单 chunk（523KB，gzip 160KB），属 P2 优化项，未在本轮处理。
