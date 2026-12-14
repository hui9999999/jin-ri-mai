import fs from 'node:fs';
import path from 'node:path';
import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  Notification,
  session,
  shell,
  Tray,
} from 'electron';
import { startServer, type RunningServer } from '../server/start.js';
import {
  buildSearchUrl,
  clearPlatformCookies,
  detectCommercePlatformFromUrl,
  fetchDetailInBackgroundWindow,
  fetchSkusInBackgroundWindow,
  hasPlatformCookies,
  loadExtractorSource,
  openPlatformLogin,
  searchInBackgroundWindow,
  selectSkuInBackgroundWindow,
} from './backgroundSearch.js';
import { collectOrdersInBackground, openOrderLogin, type OrderSyncOutcome } from './orderSync.js';

const START_PORT = 3456;
const MAX_PORT_TRIES = 20;
/** 无头自检模式：不显示窗口，页面加载完成后自动关窗，走完整的清理流程 */
const SMOKE = process.env.PL_SMOKE === '1';

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let running: RunningServer | null = null;
let shuttingDown = false;
let forceQuit = false;
let shownTrayHint = false;
let activeOrderCollect: Promise<{ ok: boolean; results: OrderSyncOutcome[] }> | null = null;

function trayIconPath(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'tray.png')
    : path.join(__dirname, '..', 'build', 'tray.png');
}

function showMainWindow(): void {
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  if (running && !shuttingDown) {
    const win = createMainWindow();
    void win.loadURL(`http://127.0.0.1:${running.port}/`);
  }
}

function showDesktopNotification(
  title: string,
  body: string,
  groupId?: string
): boolean {
  if (SMOKE || !Notification.isSupported()) return false;
  try {
    const iconFile = trayIconPath();
    const icon = fs.existsSync(iconFile) ? nativeImage.createFromPath(iconFile) : undefined;
    const n = new Notification({
      title,
      body,
      ...(icon && !icon.isEmpty() ? { icon } : {}),
    });
    n.on('click', () => {
      showMainWindow();
      if (groupId && mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('pl:navigate-group', { groupId });
      }
    });
    n.show();
    return true;
  } catch {
    return false;
  }
}

function ensureTray(): void {
  if (SMOKE || tray) return;
  const iconFile = trayIconPath();
  if (!fs.existsSync(iconFile)) return;
  const icon = nativeImage.createFromPath(iconFile);
  tray = new Tray(icon);
  tray.setToolTip('今日买 · 个人商品比价助手');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开今日买', click: () => showMainWindow() },
      { label: '立即巡检价格与物流', click: () => void running?.triggerMonitorNow() },
      { type: 'separator' },
      {
        label: '退出今日买',
        click: () => {
          forceQuit = true;
          void shutdown();
        },
      },
    ])
  );
  tray.on('click', () => showMainWindow());
  tray.on('double-click', () => showMainWindow());
}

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

/** 记录实际端口与页面加载状态，便于诊断 */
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

/** 随包内置页面解析脚本目录（打包态在 resources/parsers，开发态在 electron/parsers） */
function parsersFolder(): string {
  return app.isPackaged
    ? path.join(process.resourcesPath, 'parsers')
    : path.join(__dirname, '..', 'electron', 'parsers');
}

/** 桌面端后台采集单个平台。 */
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
        parsersDir: parsersFolder(),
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

ipcMain.handle('pl:fetch-detail', async (_event, payload: { url?: string }) => {
  const rawUrl = String(payload?.url ?? '').trim();
  if (!/^https?:\/\//i.test(rawUrl)) {
    return { ok: false, error: '无效的商品链接' };
  }
  return fetchDetailInBackgroundWindow(rawUrl, { parsersDir: parsersFolder() });
});

ipcMain.handle('pl:fetch-skus', async (_event, payload: { url?: string }) => {
  const rawUrl = String(payload?.url ?? '').trim();
  if (!/^https?:\/\//i.test(rawUrl)) {
    return { ok: false, groups: [], options: [], error: '无效的商品链接' };
  }
  return fetchSkusInBackgroundWindow(rawUrl, { parsersDir: parsersFolder() });
});

ipcMain.handle(
  'pl:select-sku',
  async (
    _event,
    payload: {
      url?: string;
      label?: string;
      selections?: Array<{ groupName: string; value: string }>;
    }
  ) => {
    const rawUrl = String(payload?.url ?? '').trim();
    if (!/^https?:\/\//i.test(rawUrl)) {
      return { ok: false, error: '无效的商品链接' };
    }
    return selectSkuInBackgroundWindow(
      {
        url: rawUrl,
        label: String(payload?.label ?? ''),
        selections: Array.isArray(payload?.selections) ? payload.selections : undefined,
      },
      { parsersDir: parsersFolder() }
    );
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
        const r = await collectOrdersInBackground(platform, parsersFolder(), 'persist:pl-commerce');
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

/** 查询各平台是否已有登录 cookie，用于界面提示 */
ipcMain.handle('pl:platform-login-state', async () => {
  const [jd, taobao, pdd] = await Promise.all([
    hasPlatformCookies('jd'),
    hasPlatformCookies('taobao'),
    hasPlatformCookies('pdd'),
  ]);
  return { jd, taobao, pdd };
});

/** 清除某平台的登录 Cookie（切换账号/退出登录） */
ipcMain.handle(
  'pl:clear-platform-cookies',
  async (_event, payload: { platform?: 'jd' | 'taobao' | 'pdd' }) => {
    const platform = payload?.platform;
    if (!platform || !['jd', 'taobao', 'pdd'].includes(platform)) {
      return { ok: false, removed: 0, error: '不支持的平台' };
    }
    return clearPlatformCookies(platform);
  }
);

/** 发送一条测试桌面原生通知 */
ipcMain.handle('pl:test-notification', async () => {
  const ok = showDesktopNotification(
    '今日买桌面提醒已就绪',
    '降价、价保退差与物流变动将实时弹窗提醒。'
  );
  return ok
    ? { ok: true }
    : { ok: false, error: '当前系统不支持桌面通知或处于无头自检模式' };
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

/** 同步 Windows 隐藏标题栏右上角控制按钮颜色，随应用深浅主题切换 */
ipcMain.handle(
  'pl:set-titlebar-theme',
  (_event, payload: { color?: string; symbolColor?: string }) => {
    if (
      process.platform === 'win32' &&
      mainWindow &&
      !mainWindow.isDestroyed() &&
      typeof mainWindow.setTitleBarOverlay === 'function'
    ) {
      try {
        mainWindow.setTitleBarOverlay({
          color: payload?.color || '#00000000',
          symbolColor: payload?.symbolColor || '#14221C',
          height: 48,
        });
      } catch {
        /* ignore */
      }
    }
    return { ok: true };
  }
);

async function shutdown(): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  forceQuit = true;
  if (tray) {
    tray.destroy();
    tray = null;
  }
  for (const w of BrowserWindow.getAllWindows()) {
    if (!w.isDestroyed()) w.destroy();
  }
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

async function captureFromCommerceWindow(child: BrowserWindow): Promise<void> {
  if (child.isDestroyed() || !running) return;
  const curUrl = child.webContents.getURL();
  if (!/^https?:\/\//i.test(curUrl)) {
    showDesktopNotification('无法收录该页面', '请先打开具体电商商品详情页后再收录。');
    return;
  }
  try {
    const source = loadExtractorSource(parsersFolder());
    const ext = (await child.webContents.executeJavaScript(
      `(async () => {
        ${source}
        return await priceLedgerExtractDetail();
      })()`,
      true
    )) as {
      ok?: boolean;
      price?: number | null;
      title?: string;
      shopName?: string;
      skuLabel?: string;
      skuGroups?: unknown[];
      skuOptions?: unknown[];
      imageUrl?: string;
      url?: string;
      error?: string;
    } | null;

    if (!ext?.ok || !ext.price || ext.price <= 0) {
      showDesktopNotification(
        '未识别到商品价格',
        ext?.error || '请进入具体商品详情页并确保价格已显示后重试。'
      );
      return;
    }

    let platform: 'jd' | 'tmall' | 'taobao' | 'pdd' | 'other' = 'other';
    try {
      const host = new URL(curUrl).hostname.toLowerCase();
      if (host.includes('tmall.com') || host.includes('tmall.hk')) {
        platform = 'tmall';
      } else {
        platform = detectCommercePlatformFromUrl(curUrl) ?? 'other';
      }
    } catch {
      platform = detectCommercePlatformFromUrl(curUrl) ?? 'other';
    }

    const res = await fetch(`http://127.0.0.1:${running.port}/api/ingest`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(running.authToken ? { 'x-pl-token': running.authToken } : {}),
      },
      body: JSON.stringify({
        platform,
        title: (ext.title || child.getTitle() || '未命名商品').trim(),
        url: ext.url || curUrl,
        price: ext.price,
        shopName: ext.shopName || '',
        skuLabel: ext.skuLabel || '',
        skuGroups: Array.isArray(ext.skuGroups) ? ext.skuGroups : [],
        skuOptions: Array.isArray(ext.skuOptions) ? ext.skuOptions : [],
        imageUrl: ext.imageUrl || '',
        source: 'desktop',
      }),
    });
    if (!res.ok) {
      showDesktopNotification('收录失败', `本地服务返回状态 ${res.status}，请稍后重试。`);
      return;
    }
    const payload = (await res.json()) as {
      action: string;
      group: { id: string; name: string };
    };
    const groupId = payload.group.id;
    const groupName = payload.group.name;
    const origTitle = child.getTitle();
    if (!child.isDestroyed()) {
      child.setTitle(`✅ 已收录 · ${origTitle}`);
      setTimeout(() => {
        if (!child.isDestroyed()) child.setTitle(origTitle);
      }, 2200);
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('pl:commerce-ingested', {
        groupId,
        groupName,
        price: ext.price,
        action: payload.action,
      });
    }
    showDesktopNotification(
      payload.action === 'updated' ? '已更新关注商品报价' : '已加入关注商品',
      `${groupName}（¥${ext.price}）`,
      groupId
    );
  } catch (err) {
    showDesktopNotification(
      '收录商品失败',
      err instanceof Error ? err.message : '解析页面数据时出错'
    );
  }
}

function openCommerceWindow(url: string): void {
  const child = new BrowserWindow({
    width: 1180,
    height: 840,
    autoHideMenuBar: false,
    webPreferences: {
      partition: COMMERCE_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  child.setMenu(
    Menu.buildFromTemplate([
      {
        label: '📌 加入关注商品',
        click: () => void captureFromCommerceWindow(child),
      },
      {
        label: '后退',
        click: () => {
          if (!child.isDestroyed() && child.webContents.canGoBack()) {
            child.webContents.goBack();
          }
        },
      },
      {
        label: '前进',
        click: () => {
          if (!child.isDestroyed() && child.webContents.canGoForward()) {
            child.webContents.goForward();
          }
        },
      },
      {
        label: '刷新',
        click: () => {
          if (!child.isDestroyed()) child.webContents.reload();
        },
      },
    ])
  );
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
    ...(process.platform === 'win32'
      ? {
          titleBarStyle: 'hidden' as const,
          titleBarOverlay: {
            color: '#00000000',
            symbolColor: '#14221C',
            height: 48,
          },
        }
      : {}),
    show: !SMOKE,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'preload.cjs'),
    },
  });
  attachWindowOpenHandler(win);
  win.on('close', (event) => {
    if (
      !forceQuit &&
      !SMOKE &&
      !shuttingDown &&
      running?.db.getSettings().minimizeToTray
    ) {
      event.preventDefault();
      win.hide();
      if (!shownTrayHint) {
        shownTrayHint = true;
        showDesktopNotification(
          '今日买已在后台运行',
          '窗口已最小化到系统托盘并保持后台盯盘，点击托盘图标可重新打开。'
        );
      }
    }
  });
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
      writeRuntimeState(true);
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
  if (process.platform === 'win32') {
    app.setAppUserModelId('com.jinrimai.app');
  }

  app.on('second-instance', () => {
    showMainWindow();
  });

  app.on('before-quit', (event) => {
    forceQuit = true;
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

      running = await startServer({
        dataDir: dataDir(),
        clientDist: clientDist(),
        skipSeed: true,
        port: START_PORT,
        maxPortTries: MAX_PORT_TRIES,
        monitorHooks: {
          fetchDetail: async (targetUrl: string) => {
            const plat = detectCommercePlatformFromUrl(targetUrl);
            if (plat && !(await hasPlatformCookies(plat))) {
              return {
                ok: false,
                needsLogin: true,
                error: '该平台尚未登录，后台定时巡检已跳过',
              };
            }
            return fetchDetailInBackgroundWindow(targetUrl, {
              parsersDir: parsersFolder(),
            });
          },
          collectOrders: async (platforms) => {
            if (activeOrderCollect) return [];
            const loggedInPlatforms: Array<'jd' | 'taobao' | 'pdd'> = [];
            for (const p of platforms) {
              if (await hasPlatformCookies(p)) loggedInPlatforms.push(p);
            }
            if (loggedInPlatforms.length === 0) return [];
            activeOrderCollect = (async () => {
              const results: OrderSyncOutcome[] = [];
              for (const p of loggedInPlatforms) {
                const r = await collectOrdersInBackground(
                  p,
                  parsersFolder(),
                  COMMERCE_PARTITION
                );
                results.push(r);
              }
              return { ok: true, results };
            })();
            try {
              const out = await activeOrderCollect;
              return out.results;
            } finally {
              activeOrderCollect = null;
            }
          },
        },
        onAlertCreated: (alert, settings) => {
          if (settings.desktopNotifications !== false) {
            showDesktopNotification(alert.title, alert.message, alert.groupId);
          }
        },
      });

      ensureTray();
      const win = createMainWindow();
      writeRuntimeState(false);
      // 必须走同源 HTTP，不能用 file://：同源 Cookie 配对与 Host/CORS 白名单都依赖 http://127.0.0.1:<port>
      await win.loadURL(`http://127.0.0.1:${running.port}/`);
    } catch (err) {
      console.error('今日买启动失败', err);
      await shutdown();
    }
  });

  app.on('window-all-closed', () => {
    if (forceQuit || SMOKE || !running?.db.getSettings().minimizeToTray) {
      void shutdown();
    }
  });
}
