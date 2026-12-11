# Step 1 · 服务端入口重构 变更说明（v2 · 定稿待确认）

> 项目：price-ledger（今日买） ｜ 阶段：1a 第 1 步 ｜ 状态：**方案已定稿，等待确认后执行**
> 关联：`docs/P0_FIXLIST.md`（P0 已全部落地）、1a 实施步骤
> 基线：`typecheck` ✅ ／ `npm test` 100 项 ✅ ／ `npm run build` ✅
> v2 修订：三个待确认点已拍板；并入 3 个实施细节；**修正 v1 第 4 节的双重 `resolveSecurity` 隐患**

---

## 0. 决策记录

| 项 | 结论 | 影响 |
| --- | --- | --- |
| 6.1 入口形态 | **方案 A：库 / CLI 分离**。`index.ts` 纯库无副作用，新增 `server/cli.ts`，改 `start` / `dev` / `dev:server` 三个 tsx 目标（命令名不变） | 彻底摆脱 `import.meta.url` 与 `process.argv` 猜测，esbuild 打 CJS 安全 |
| 6.2 端口顺延 | **`maxPortTries` 开关**：`startServer` 默认 **1**（CLI / `npm start` 固定 3456，占用即明确报错）；Electron 主进程显式传 **20** 开启顺延 | `vite.config.ts:17` 的 `proxy.target:3456` 不用改，开发期不错位 |
| 6.3 白名单简化 | **一并做**：`defaultPorts` 收紧为 `[port, 5173]`；`isAllowedHost` 只校验 hostname（`localhost` / `127.0.0.1` / `::1`），不再校验端口 | 顺延到任意端口都不用猜范围；DNS rebinding 防护仍由域名白名单保证 |

**v2 新增的三个实施细节**：① 端口占位法消除白名单竞态；② `stop()` 加 `closeIdleConnections()`；③ `authToken` 透传 + 启动前 `mkdirSync(dataDir)`。详见第 6 节。

---

## 1. 变更目标

把「只能作为 CLI 进程启动」的 `server/index.ts` 拆成**可被调用的纯库**（`createApp`）+ **可复用的启动器**（`startServer`），让 Electron 主进程能在自己的进程内拉起 Express，同时：

- 支持自定义数据目录（`%APPDATA%`）与自定义静态目录（打包后的 `dist/client`）
- 支持端口冲突自动顺延，**且安全白名单拿到的一定是最终端口**
- 支持跳过演示数据灌入（公开发版默认空账本）
- 彻底移除 `import.meta.url`，避免 esbuild 打 CJS 时入口判断失效
- 不改变任何 API 契约、路由、Schema、数据库结构与安全中间件行为

---

## 2. 影响范围

### 文件清单

| 文件 | 动作 | 说明 |
| --- | --- | --- |
| `server/start.ts` | 新增 | `startServer()` / `listenWithFallback()`（占位法，不再需要 `findAvailablePort` 探测函数） |
| `server/cli.ts` | 新增 | `npm start` 薄 CLI 入口，负责日志、SIGINT/SIGTERM 与 `process.exit` |
| `server/index.ts` | 修改 | 删除 `3` 行 `pathToFileURL` import、删除 `2276-2306` 整段入口；`createApp` 增加 `clientDist` 选项 |
| `server/security.ts` | 修改 | `defaultPorts` 收紧；`isAllowedHost` 改为只校验 hostname；`installSecurity` 调用同步 |
| `package.json` | 修改 | `start` / `dev` / `dev:server` 的 tsx 目标改为 `server/cli.ts` |
| `tests/security.test.ts` | 修改 | `isAllowedHost` 三处调用去掉第二参数 |
| `server/db.ts` | 不改 | 构造已支持 `dbPath`，且自带 `mkdirSync(path.dirname(resolved))` |
| 其余 `tests/*.test.ts` | 不改 | 只调 `createApp(db, { authToken: null })` |
| API 路由 / Zod Schema / DB Schema / 安全中间件逻辑 | 不改 | 仅入口层与白名单参数化 |

### 调用方矩阵

| 调用方 | 现状 | 变更后 |
| --- | --- | --- |
| `npm start` | `tsx server/index.ts` → `isEntrypoint` | `tsx server/cli.ts` → `startServer()`，固定 3456 |
| `npm run dev` / `dev:server` | `tsx watch server/index.ts` | `tsx watch server/cli.ts`，固定 3456 |
| `npm test` | `createApp(db, { authToken: null })` | 完全不变 |
| `npm run build` | Vite | 完全不变 |
| `electron/main.ts`（Step 3） | 不存在 | `startServer({ ..., maxPortTries: 20 })` |
| 当前 3456 旧进程（PID 18104） | 运行旧代码 | 不受改动影响，重启后才生效 |

---

## 3. 现状（精确到行）

`server/index.ts:2264-2273` 静态目录写死 `process.cwd()`：

```ts
const clientDist = path.resolve(process.cwd(), 'dist', 'client');
if (fs.existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(clientDist, 'index.html'));
  });
}
return app;
```

`server/index.ts:2276-2306` 唯一进程入口，强耦合 CLI 生命周期（含 `import.meta.url`、`process.exit(0)`、无条件 `seedIfEmpty()`、固定端口、不可注入路径）。

`server/index.ts:357-359` 现状（v2 修正的依据）：

```ts
const app = express();
const sec = resolveSecurity(options);   // createApp 内部已经解析一次
installSecurity(app, sec);
```

`server/security.ts:141-153` 的 `resolveSecurity` 关键判定：

```ts
const token = options.authToken === undefined ? getOrCreateAuthToken(dataDir) : options.authToken;
return { enabled: token !== null, token: token ?? '', ... };
```

---

## 4. 变更后的接口设计（v2）

### 4.1 `server/start.ts`

```ts
export interface StartServerOptions {
  dataDir?: string;         // 默认 path.resolve(process.cwd(), 'data')
  clientDist?: string;      // 默认 path.resolve(process.cwd(), 'dist', 'client')
  skipSeed?: boolean;       // 默认 false（保持 npm start 现行为）
  port?: number;            // 起始端口，默认 3456
  maxPortTries?: number;    // 默认 1（固定，占用即报错）；Electron 传 20
  authToken?: string | null; // undefined=自动生成/读取；null=禁用安全（仅测试）；string=固定
}

export interface RunningServer {
  port: number;                        // 最终实际端口
  app: express.Express;
  server: import('node:http').Server;
  db: PriceLedgerDB;
  stop: () => Promise<void>;
}

export async function startServer(opts?: StartServerOptions): Promise<RunningServer>;
```

### 4.2 `server/index.ts` 签名

```ts
export interface AppOptions extends CreateAppOptions { clientDist?: string }
export function createApp(db: PriceLedgerDB, options: AppOptions = {}): express.Express;

const clientDist = options.clientDist ?? path.resolve(process.cwd(), 'dist', 'client');
```

### 4.3 关键修正：删除 `startServer` 内的 `resolveSecurity`

v1 第 4 节让 `startServer` 自己算 `sec` 再把 `sec.token` 传给 `createApp`。**这会出 bug**：

- `createApp` 内部（`index.ts:358`）本来就调 `resolveSecurity(options)`，外部再算一次是重复；
- 更严重：`startServer({ authToken: null })`（测试模式）时，外部 `sec.token` 是 `''`；把它作为 `authToken: ''` 传进 `createApp`，会命中 `enabled: token !== null` → **安全被启用且 token 为空字符串**，所有 API 恒 401，测试模式彻底失效。

**正解**：`startServer` 不调 `resolveSecurity`，把参数原样交给 `createApp`，由内部统一解析：

```ts
const app = createApp(db, {
  port: actualPort,          // 占位法拿到的最终端口
  dataDir,
  clientDist,
  authToken: opts.authToken, // undefined / null / string 三种语义原样透传
});
```

`createApp` 内部会自动算出 `allowedPorts = defaultPorts(actualPort)`、`allowedOrigins = defaultOrigins(...)`、`token = getOrCreateAuthToken(dataDir)`。`/api/auth/token`、`/api/auth/rotate` 与鉴权中间件共用同一个 `sec`，不存在两份状态。

> 这也顺带满足了「`authToken` 别漏透传」的细节要求——不是补一次调用，而是删掉多余的那次。

### 4.4 启动顺序（v2 占位法）

1. `fs.mkdirSync(dataDir, { recursive: true })` — 放最前，避免端口已占用但目录创建失败时泄漏 server
2. `const db = new PriceLedgerDB(path.join(dataDir, 'price-ledger.db'))`；`if (!skipSeed) db.seedIfEmpty()`；`const stopScheduler = startMonitorScheduler(db)` — **不依赖端口，放前面缩短「已监听但 app 未挂载」的窗口**
3. `const server = http.createServer()`；`const actualPort = await listenWithFallback(server, startPort, maxTries, '127.0.0.1')`
4. `const app = createApp(db, { port: actualPort, ... })` — 同步（仅含读 token 文件的同步 IO）
5. `server.on('request', app)` — 同步
6. 返回 `{ port: actualPort, app, server, db, stop }`

**为什么无竞态**：步骤 3 的 `listen` 回调触发后，4、5 全是同步代码，Node 事件循环在此期间不会处理新连接；`http.createServer()` 无 listener 时到达的请求只会挂起，注册后由 Express 接管。等价于 `app.listen()` 内部的 `http.createServer(this)`。

`listenWithFallback` 在**同一个 server 实例**上捕获 `EADDRINUSE` 后 `listen(p+1)` 重试（每次移除旧 error listener），最多 `maxTries` 次；全失败抛明确错误。**错误路径必须清理** `stopScheduler()` + `db.close()` + `server.close()`。

### 4.5 `stop()`

```ts
stop: async () => {
  stopScheduler();
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeIdleConnections();   // Node 18.2+ / Node 22 原生
  });
  db.close();
}
```

SIGINT / SIGTERM 注册与 `process.exit` 移到 `server/cli.ts`；库层不碰进程生命周期。

### 4.6 `server/cli.ts`（方案 A）

```ts
import { startServer } from './start.js';
const running = await startServer();        // 默认 maxPortTries: 1，固定 3456
console.log(`今日买服务已启动: http://localhost:${running.port}（仅本机 127.0.0.1 可访问）`);
const shutdown = () => { void running.stop().then(() => process.exit(0)); };
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
```

`package.json` 三个脚本：`"start": "tsx server/cli.ts"`、`"dev:server": "tsx watch server/cli.ts"`、`"dev"` 内 concurrently 的第一条同步替换。**命令名、端口、日志、seed 行为全部不变。**

---

## 5. 逐项变更明细（v2）

| # | 变更 | 位置 | 影响 |
| --- | --- | --- | --- |
| 1 | 删除 `import.meta.url` / `pathToFileURL` import | `index.ts:3, 2276-2278` | esbuild CJS 安全 |
| 2 | 删除整段 `if (isEntrypoint)` | `index.ts:2280-2306` | `index.ts` 变纯库，import 无副作用 |
| 3 | 新增 `server/cli.ts`，改 3 个 npm script | `package.json` | 方案 A 落地，外部命令名不变 |
| 4 | `createApp` 增加 `AppOptions.clientDist` | `index.ts:353, 2265` | 打包后能定位 `dist/client` |
| 5 | 新增 `startServer()` + `listenWithFallback()` 占位法 | `start.ts` | 端口确定后才构造安全白名单 |
| 6 | `db` 路径由 `dataDir` 决定 + 启动前 `mkdirSync` | 替代 `index.ts:2282` | 数据落 `%APPDATA%` |
| 7 | `seedIfEmpty()` 由 `skipSeed` 控制 | 替代 `index.ts:2283` | 公开发版默认空账本 |
| 8 | **删除 `startServer` 内的 `resolveSecurity`**，`authToken` 原样透传 | 替代 `index.ts:2285-2291` | 避免 `authToken: ''` 导致测试模式全 401 |
| 9 | `defaultPorts` → `[port, 5173]`；`isAllowedHost` 只校验 hostname | `security.ts:95, 116` + `installSecurity` | 任意顺延端口自动合法 |
| 10 | `stop()` = `stopScheduler` + `close` + `closeIdleConnections` + `db.close` | 替代 `index.ts:2297-2305` | Electron 退出不卡顿 |
| 11 | `tests/security.test.ts` 三处 `isAllowedHost` 去第二参数 | `279-281` | 类型与新签名一致 |

---

## 6. 三个实施细节的核对结论

### 6.1 端口占位消除白名单竞态 ✅ 认可，并优化了顺序

占位法成立：Express 5 的 `app` 本身就是 `(req,res)=>void` 的 request listener，`server.on('request', app)` 与 `app.listen()` 内部的 `http.createServer(this)` 等价。相比 v1 的「探测 → 关闭 → 再监听」，彻底消除了 TOCTOU 与「sec 停留在旧端口」。

补充两点：把 DB 初始化 + monitor 移到 listen **之前**（它们不依赖端口），让「已监听但 app 未挂载」的窗口只剩纯同步的 `createApp`；以及端口全部占用时的错误路径必须回滚 `stopScheduler` / `db.close` / `server.close`，否则 Electron 启动失败会残留定时器和文件句柄。

### 6.2 `closeIdleConnections()` ✅ 认可

Node 22 原生支持。`server.close()` 在 Keep-Alive 空闲连接上确实会等到超时（常见 5s），SSE 结束后的连接正是这类。加上后 `stop()` 应瞬间完成。

注意它只关闭**空闲**连接，正在传输的 SSE 不会被误杀（行为正确）。建议再加一个 Electron 关窗兜底：`stop()` 超过 2s 未完成则 `server.closeAllConnections()` 强制收尾（可放 Step 3 做，本步先留接口）。

### 6.3 `authToken` 透传 + `mkdirSync` ✅ 认可，但改用「删调用」而非「补参数」

如 4.3 所述，v1 文档里 `startServer` 自己调 `resolveSecurity` 是多余的，且把 `sec.token` 往下传会在 `authToken: null` 时退化成空 token 导致全 401。**直接把 `opts.authToken` 原样交给 `createApp`** 才是正解，也更简洁。

`fs.mkdirSync(dataDir, { recursive: true })` 放第一步认可。`PriceLedgerDB` 构造与 `getOrCreateAuthToken` 内已有 mkdir 兜底，属于防御性冗余，但能让 `startServer` 在错误路径上更可预测。

---

## 7. 兼容性保证

- **API 契约零变化**：路由、Zod Schema、响应结构、鉴权/CORS/Host/Cookie 中间件逻辑不动 → 100 项测试不受影响（仅 `security.test.ts` 三处调用签名调整）。
- **CLI 外部行为零变化**：`npm start` 仍默认 3456、仍 `seedIfEmpty()`、仍只监听 `127.0.0.1`、仍打印同一行日志、仍响应 SIGINT/SIGTERM。
- **开发期零错位**：CLI 固定 3456 → `vite.config.ts:17` 的 proxy 不用改；顺延只在 Electron 显式开启。
- **现有数据零迁移**：默认 `dataDir` 仍是 `process.cwd()/data`，`price-ledger.db` 与 `auth-token` 原样复用；schema 不变。
- **静态产物零变化**：默认 `clientDist` 仍是 `process.cwd()/dist/client`；`npm run build` 不变。
- **安全默认不变**：`createApp` 默认启用全部防护，测试显式 `{ authToken: null }` 禁用的约定保持。

---

## 8. 风险与回滚

| 风险 | 缓解 |
| --- | --- |
| 端口全占用时残留 DB/定时器 | 错误路径统一 try/catch 清理 |
| `http.createServer()` 无 listener 期间到达的请求 | listen 回调后同步挂 app，窗口仅含同步代码；可加单测验证 |
| 活跃 SSE 导致 `stop()` 等待 | `closeIdleConnections()` 处理空闲连接；Step 3 加 `closeAllConnections()` 超时兜底 |
| `isAllowedHost` 放宽端口后误信非回环地址 | 仍严格校验 hostname 白名单（DNS rebinding 防护不变） |
| 脚本改动影响开发习惯 | 命令名不变，仅内部 tsx 目标 |

**回滚**：纯重构，无数据迁移、无 schema 变更。恢复 `index.ts` 入口段与 `package.json` 三处脚本、回退 `security.ts` 两处、删除 `start.ts` / `cli.ts` 即可。实施前建议复制一份 `data/price-ledger.db` 作保险。

---

## 9. 验收清单（v2）

- [ ] `npm run typecheck` 通过
- [ ] `npm test` **100 项全绿**（含 `security.test.ts` 调整后的 `isAllowedHost` 断言）
- [ ] `npm run build` 通过
- [ ] `npm start`：日志正常；`netstat -ano | findstr :3456` 只有 `127.0.0.1`；`/api/health` 200；设置页可打开
- [ ] 占住 3456 跑 `npm start`：**明确报错而非顺延**（验证 `maxPortTries: 1`）
- [ ] `npm run dev`：Vite 5173 代理转发 API 正常
- [ ] `startServer({ maxPortTries: 20 })` 顺延场景：占住 3456 后自动到 3457；页面仍加载；`/api/settings` 带 Cookie 200；`GET /api/auth/token` 的 `origin` 是实际端口；CORS 白名单含新端口
- [ ] `startServer({ authToken: null, ... })`：安全禁用生效，API 正常 200（验证 4.3 的空 token bug 未复现）
- [ ] 新增单测：`startServer({ dataDir: 临时目录, clientDist: 临时目录, skipSeed: true, port: 3462 })` → 空账本、端口可访问、`stop()` 后端口释放且**不触发 `process.exit`**
- [ ] Keep-Alive 退出测试：建立一条空闲长连接后调用 `stop()`，完成时间 < 1s
- [ ] 库层验证：`import { createApp } from './server/index.js'` 不产生任何监听或定时器

---

## 10. 不在本步范围

扩展侧配对 origin 改造（Step 2 可延后部分）、Electron 主进程与单实例锁（Step 3）、esbuild / electron-builder 配置（Step 4）、`closeAllConnections()` 超时兜底（Step 3）、托盘 / 开机自启 / 原生通知 IPC、WebSocket 桥接、首次启动引导、图标、应用内更新、`APP_ORIGINS` 抽成单一配置。

---

## 11. 执行前置（尚未完成）

**Step 0 的 `node:sqlite` 冒烟还没做**（`electron` 依赖尚未安装）。它不是已完成的前置条件，而是**动工后的第一件事**：装好 Electron 后先跑最小冒烟，验证内置 Node 能 `new DatabaseSync(':memory:')`；不通过就先定退路，再开始本步。

> 顺序：`npm test` 基线 → Step 0 冒烟 → 本变更说明落地 → 跑一次 `npm test` → 进 Step 3。

---

## 12. 实施结果（2026-12-10 已完成）

### Step 0 冒烟 ✅

`electron@35.7.5` 已安装至 devDependencies。Electron 主进程实测结果：

```
OK node=22.16.0 electron=35.7.5 sqlite_row=42
```

`node:sqlite` 在 Electron 35 内置 Node 22.16.0 下**原生可用，无需实验 flag**，退路方案（换版本 / `sql.js` / `better-sqlite3`）暂不需要。

### Step 1 已落地

| 文件 | 状态 |
| --- | --- |
| `server/start.ts` | 新增：`StartServerOptions` / `RunningServer` / `bindServer()` 占位法 / `startServer()` / `stop()`（含 `closeIdleConnections`） |
| `server/cli.ts` | 新增：薄 CLI 入口，负责日志、SIGINT/SIGTERM、`process.exit` |
| `server/index.ts` | 删除 `import.meta.url` / `pathToFileURL` 与 `2276-2306` 入口段；导出 `AppOptions`；`clientDist` 注入；保持纯库语义 |
| `server/security.ts` | `defaultPorts` → `[port, 5173]`；`isAllowedHost(host)` 只校验 hostname；`installSecurity` 调用同步 |
| `tests/security.test.ts` | 三处 `isAllowedHost` 去第二参数，并新增「任意端口合法」断言 |
| `package.json` | `dev` / `dev:server` / `start` 三个 tsx 目标改为 `server/cli.ts` |
| `tests/startServer.test.ts` | 新增 5 项：空账本与嵌套目录创建、`authToken:null` 不失效、`maxPortTries:1` 占用报错、`maxPortTries:3` 顺延且白名单跟随、Keep-Alive 下 `stop()` 快速退出 |

### 实施中补的两处（v2 文档未写）

1. **恢复 `PORT` 环境变量兼容**：`startServer` 的 `startPort` 改为 `opts.port ?? (Number(process.env.PORT) || 3456)`，保持原有 `PORT=xxxx npm start` 行为。
2. **`resolveSecurity` 只删 `startServer` 那次，不能删 `createApp` 内的**——`index.ts` 的 `createApp` 仍依赖它解析安全配置；v2 的 4.3 指的是删启动器里的重复调用，不是删库内调用。

### 验证结果

| 检查 | 结果 |
| --- | --- |
| `npm run typecheck` | ✅ |
| `npm test` | ✅ **105 项全绿**（原 100 + 新增 5） |
| `npm run build` | ✅ |
| `PORT=3477 npm start` 真实 HTTP 冒烟 | ✅ `/api/health` 200 + `HttpOnly; SameSite=Strict` Cookie；首页静态产物 200；无凭证 `/api/settings` 401；Cookie 配对 200；伪造 Host 403 |
| `git ls-files data` | ✅ 为空 |
| 临时冒烟文件 | ✅ 已清理 |

### 注意事项

- **`tsx server/index.ts` 不再启动服务**（方案 A 的预期结果）：`index.ts` 已是纯库，必须用 `npm start` / `npm run dev:server` / `npm run dev`，或在 Electron 里调 `startServer()`。
- `npm install -D electron@35` 带来 **7 条 npm audit 告警**（4 moderate / 3 high），来自 Electron 传递依赖；不在本步处理，Step 4 配打包时再评估。
- 3456 端口当前有一个服务进程在运行（PID 3792，已绑 `127.0.0.1`）；若它是旧入口启动的，重启后才会走 `server/cli.ts`。
