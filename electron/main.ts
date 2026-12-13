import fs from 'node:fs';
import path from 'node:path';
import { app, BrowserWindow, ipcMain, Menu, session, shell } from 'electron';
import { startServer, type RunningServer } from '../server/start.js';
import {
  buildSearchUrl,
  hasPlatformCookies,
  openPlatformLogin,
  searchInBackgroundWindow,
} from './backgroundSearch.js';
import { collectOrdersInBackground, openOrderLogin, type OrderSyncOutcome } from './orderSync.js';

const START_PORT = 3456;
const MAX_PORT_TRIES = 20;
/** 无头自检模式：不显示窗口，页面加载完成后自动关窗，走完整的清理流程 */
const SMOKE = process.env.PL_SMOKE === '1';

let mainWindow: BrowserWindow | null = null;
let running: RunningServer | null = null;
let shuttingDown = false;
let activeOrderCollect: Promise<{ ok: boolean; results: OrderSyncOutcome[] }> | null = null;
let lastExtensionLoad = 'skipped';

/** 与 appId / productName 解耦，固定英文目录名，避免升级后路径漂移 */
function dataDir(): string {
  return path.join(app.getPath('appData'), 'JinRiMai');
}

/** 编译产物布局：dist-electron/main.cjs 与 dist/client 同处项目根 */
function clientDist(): string {
  // 打包后静态产物由 extraResources 放到 resources/client（真实文件），
  // 让 express.static 直接服务，避开 asar 虚拟文件系统的兼容问题。
  return app.isPackaged
    ? path.join(process.resourcesPath, 'client')
    : path.join(__dirname, '..', 'dist', 'client');
}

/** 记录实际端口与页面加载状态，便于诊断，也为后续扩展配对提供端口来源 */
function writeRuntimeState(
  pageLoaded: boolean,
  extra?: Record<string, unknown>
): void {
  if (!running) return;
  try {
    fs.writeFileSync(
      path.join(dataDir(), 'runtime.json'),
      JSON.stringify(
        {
          port: running.port,
          pageLoaded,
          clientDist: clientDist(),
          startedAt: new Date().toISOString(),
          electron: process.versions.electron,
          ...(extra ?? {}),
        },
        null,
        2
      ),
      'utf8'
    );
  } catch (err) {
    console.error('写入运行状态失败', err);
  }
}

/** 一键打开随包附带的离线扩展目录（开发态指向项目 extension/） */
function extensionFolder(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'extension')
    : path.join(__dirname, '..', 'extension');
}

/** 供前端显示随包扩展目录的真实路径（打包态 resources/extension，开发态项目 extension/） */
ipcMain.handle('pl:get-extension-folder', () => extensionFolder());

/**
 * 桌面端后台采集单个平台。Electron 不支持 chrome.tabs.create，
 * 扩展的搜索链路在应用内跑不通，改由主进程隐藏窗口完成。
 */
ipcMain.handle(
  'pl:search-in-background',
  async (
    _event,
    payload: { platform: 'jd' | 'taobao' | 'pdd'; keyword: string }
  ) => {
    const platform = payload?.platform;
    const keyword = String(payload?.keyword ?? '').trim();
    if (!platform || !keyword) {
      return { ok: false, error: '缺少平台或关键词' };
    }
    if (!['jd', 'taobao', 'pdd'].includes(platform)) {
      return { ok: false, error: '不支持的平台' };
    }
    try {
      const url = buildSearchUrl(platform, keyword);
      const result = await searchInBackgroundWindow(platform, keyword, url, {
        extensionDir: extensionFolder(),
      });
      return { ok: true, result };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
);

/** 弹出平台登录窗口，完成后由前端触发重新搜索 */
ipcMain.handle(
  'pl:open-platform-login',
  async (
    _event,
    payload: { platform: 'jd' | 'taobao' | 'pdd'; keyword?: string }
  ) => {
    const platform = payload?.platform;
    if (!platform || !['jd', 'taobao', 'pdd'].includes(platform)) {
      return { ok: false, loggedIn: false, error: '不支持的平台' };
    }
    try {
      const searchUrl = payload.keyword
        ? buildSearchUrl(platform, String(payload.keyword))
        : undefined;
      return await openPlatformLogin(platform, mainWindow, searchUrl);
    } catch (err) {
      return {
        ok: false,
        loggedIn: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
);

/**
 * 桌面端订单/物流采集：后台打开各平台订单页，替代扩展的 chrome.tabs.query 方案。
 * 结果直接回给前端，由前端调 /api/passive-logistics-sync 落库。
 */
ipcMain.handle(
  'pl:collect-orders',
  async (_event, payload: { platforms?: Array<'jd' | 'taobao' | 'pdd'> }) => {
    if (activeOrderCollect) return activeOrderCollect;
    const list = payload?.platforms?.length
      ? payload.platforms
      : (['jd', 'taobao', 'pdd'] as const);
    activeOrderCollect = (async () => {
      const results: OrderSyncOutcome[] = [];
      for (const platform of list) {
        if (!['jd', 'taobao', 'pdd'].includes(platform)) continue;
        const r = await collectOrdersInBackground(platform, extensionFolder(), 'persist:pl-commerce');
        results.push(r);
      }
      return { ok: true, results };
    })();
    try {
      return await activeOrderCollect;
    } finally {
      activeOrderCollect = null;
    }
  }
);

/** 打开某平台订单页登录窗口（订单域与搜索域登录态不互通，需单独登录一次） */
ipcMain.handle(
  'pl:open-order-login',
  async (_event, payload: { platform: 'jd' | 'taobao' | 'pdd' }) => {
    const platform = payload?.platform;
    if (!platform || !['jd', 'taobao', 'pdd'].includes(platform)) {
      return { ok: false, loggedIn: false, error: '不支持的平台' };
    }
    try {
      return await openOrderLogin(platform, 'persist:pl-commerce', mainWindow);
    } catch (err) {
      return {
        ok: false,
        loggedIn: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }
);

/** 查询各平台是否已有登录 cookie，用于界面提示 */ipcMain.handle('pl:platform-login-state', async () => {
  const [jd, taobao, pdd] = await Promise.all([
    hasPlatformCookies('jd'),
    hasPlatformCookies('taobao'),
    hasPlatformCookies('pdd'),
  ]);
  return { jd, taobao, pdd };
});

ipcMain.handle('pl:open-extension-folder', async () => {
  const dir = extensionFolder();
  try {
    const err = await shell.openPath(dir);
    if (err) return { ok: false, error: err };
    return { ok: true, path: dir };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

/** 用系统默认浏览器打开发布页；只允许 http/https，避免被页面借道打开本地文件 */
ipcMain.handle('pl:open-external', async (_event, raw: unknown) => {
  try {
    const url = new URL(String(raw || ''));
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { ok: false, error: '不允许打开非网页链接' };
    }
    await shell.openExternal(url.toString());
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
});

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  if (running) {
    try {
      await running.stop();
    } catch (err) {
      console.error('关闭本地服务失败', err);
    }
    running = null;
  }
  app.quit();
}

const COMMERCE_PARTITION = 'persist:pl-commerce';
const COMMERCE_HOST_RE =
  /(^|\.)(jd\.com|jd\.hk|taobao\.com|tmall\.com|tmall\.hk|yangkeduo\.com|pinduoduo\.com)$/i;

function isCommerceUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return (
      (u.protocol === 'https:' || u.protocol === 'http:') &&
      COMMERCE_HOST_RE.test(u.hostname)
    );
  } catch {
    return false;
  }
}

function attachWindowOpenHandler(target: BrowserWindow): void {
  target.webContents.setWindowOpenHandler(({ url }) => {
    if (isCommerceUrl(url)) {
      openCommerceWindow(url);
      return { action: 'deny' };
    }
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        void shell.openExternal(parsed.toString());
      }
    } catch {
      /* 忽略非法 URL */
    }
    return { action: 'deny' };
  });
}

function openCommerceWindow(url: string): void {
  const child = new BrowserWindow({
    width: 1180,
    height: 840,
    autoHideMenuBar: true,
    webPreferences: {
      partition: COMMERCE_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  attachWindowOpenHandler(child);
  child.loadURL(url).catch((err) => {
    const msg = err instanceof Error ? err.message : String(err);
    if (!/ERR_ABORTED/i.test(msg)) {
      console.error('打开电商页面失败:', msg);
    }
  });
}

function createMainWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 840,
    title: '今日买',
    backgroundColor: '#f6f7f4',
    show: !SMOKE,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  attachWindowOpenHandler(win);
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) w.destroy();
    }
  });
  win.webContents.on('did-finish-load', () => {
    // Windows 下页面 <title> 会覆盖窗口标题，强制设回应用名
    win.setTitle('今日买');
    if (!SMOKE) {
      writeRuntimeState(true, { extensionLoad: lastExtensionLoad });
      return;
    }
    void (async () => {
      let probe: { visible?: boolean; onboarded?: string | null } = {};
      try {
        // React 挂载是异步的，轮询等待首次渲染提交到 DOM
        probe = (await win.webContents.executeJavaScript(`
          new Promise(function (resolve) {
            var n = 0;
            function check() {
              var el = document.querySelector('[aria-label="首次启动引导"]');
              if (el) return resolve({ visible: true, onboarded: localStorage.getItem('pl_onboarded_v1') });
              if (++n > 20) return resolve({ visible: false, onboarded: localStorage.getItem('pl_onboarded_v1') });
              setTimeout(check, 100);
            }
            check();
          })
        `)) as { visible?: boolean; onboarded?: string | null };
      } catch {
        /* 页面尚未就绪时忽略 */
      }
      writeRuntimeState(true, {
        onboardingVisible: Boolean(probe.visible),
        onboardedBefore: probe.onboarded ?? null,
        extensionLoad: lastExtensionLoad,
      });
      win.close();
    })();
  });
  mainWindow = win;
  return win;
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
      return;
    }
    if (running && !shuttingDown) {
      const win = createMainWindow();
      void win.loadURL(`http://127.0.0.1:${running.port}/`);
    }
  });

  app.on('before-quit', (event) => {
    if (!shuttingDown) {
      event.preventDefault();
      void shutdown();
    }
  });

  app.whenReady().then(async () => {
    try {
      // 移除 Electron 默认的 File/Edit/View/Window/Help 菜单栏（Windows/Linux）
      Menu.setApplicationMenu(null);

      // 剥离 UA 中的 Electron 标识，降低电商订单域触发风控和反复要求登录的概率
      const commerceSes = session.fromPartition(COMMERCE_PARTITION);
      const cleanUa = commerceSes
        .getUserAgent()
        .replace(/\s*Electron\/[^\s]+/gi, '')
        .replace(/\s*price-ledger\/[^\s]+/gi, '')
        .replace(/\s*今日买\/[^\s]+/gi, '')
        .trim();
      commerceSes.setUserAgent(
        cleanUa ||
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
      );

      // 内置扩展放到后台异步加载，不阻塞本地服务启动与首屏窗口弹出
      void session.defaultSession
        .loadExtension(extensionFolder())
        .then((ext) => {
          lastExtensionLoad = `${ext.name} (${ext.id})`;
          console.log('[今日买] 已加载内置采集扩展:', ext.name, ext.id);
        })
        .catch((err) => {
          lastExtensionLoad = `failed: ${err instanceof Error ? err.message : String(err)}`;
          console.error('[今日买] 内置采集扩展加载失败:', err);
        });

      running = await startServer({
        dataDir: dataDir(),
        clientDist: clientDist(),
        skipSeed: true,
        port: START_PORT,
        maxPortTries: MAX_PORT_TRIES,
      });

      const win = createMainWindow();
      writeRuntimeState(false, { extensionLoad: lastExtensionLoad });
      // 必须走同源 HTTP，不能用 file://：同源 Cookie 配对、Host/CORS 白名单、
      // 以及 bridge.js 的应用 Origin 判断都依赖 http://127.0.0.1:<port>
      await win.loadURL(`http://127.0.0.1:${running.port}/`);
    } catch (err) {
      console.error('今日买启动失败', err);
      await shutdown();
    }
  });

  app.on('window-all-closed', () => {
    void shutdown();
  });
}
