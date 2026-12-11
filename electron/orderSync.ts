import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow } from 'electron';

/**
 * 桌面端订单/物流采集。
 *
 * 扩展版的物流同步靠 chrome.tabs.query 扫描「用户已打开的订单页标签」，
 * Electron 不支持该 API，因此改为主进程后台打开各平台订单页采集。
 * 与搜索共用 persist:pl-commerce 分区，登录态一次打通。
 */

const ORDER_URLS: Record<'jd' | 'taobao' | 'pdd', string> = {
  jd: 'https://order.jd.com/center/list.action',
  taobao: 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
  pdd: 'https://mobile.yangkeduo.com/orders.html',
};

/** 各平台订单页登录地址 */
const ORDER_LOGIN_HOSTS: Record<'jd' | 'taobao' | 'pdd', RegExp> = {
  jd: /passport\.jd\.com|plogin/i,
  taobao: /login\.taobao\.com|login\.tmall\.com|havanaone/i,
  pdd: /login\.html|yangkeduo\.com\/login/i,
};

const ORDER_LOGIN_URLS: Record<'jd' | 'taobao' | 'pdd', string> = {
  jd: 'https://passport.jd.com/new/login.aspx',
  taobao: 'https://login.taobao.com/',
  pdd: 'https://mobile.yangkeduo.com/login.html',
};

/**
 * 打开订单页的登录窗口（可见）。
 *
 * 电商平台的「订单域」与「搜索域」登录态并不完全互通：
 * 淘宝 s.taobao.com 已登录时 buyertrade.taobao.com 仍可能要求重新登录。
 * 因此订单同步需要单独在这套分区里完成一次订单域登录。
 */
export async function openOrderLogin(
  platform: 'jd' | 'taobao' | 'pdd',
  partition: string
): Promise<{ ok: boolean; loggedIn: boolean; error?: string }> {
  const loginUrl = ORDER_LOGIN_URLS[platform];
  const win = new BrowserWindow({
    width: 1080,
    height: 820,
    title:
      platform === 'jd'
        ? '登录京东（订单页）'
        : platform === 'taobao'
          ? '登录淘宝（订单页）'
          : '登录拼多多（订单页）',
    autoHideMenuBar: true,
    webPreferences: {
      partition,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  return new Promise((resolve) => {
    let settled = false;
    const finish = (r: { ok: boolean; loggedIn: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      if (!win.isDestroyed()) win.destroy();
      resolve(r);
    };

    // 离开登录页并进入业务域 → 视为登录完成
    const check = () => {
      if (settled) return;
      const cur = win.webContents.getURL();
      if (!cur.startsWith('http')) return;
      if (/login|passport|havanaone/i.test(cur)) return;
      setTimeout(() => finish({ ok: true, loggedIn: true }), 1500);
    };
    win.webContents.on('did-navigate', check);
    win.webContents.on('did-navigate-in-page', check);
    win.on('closed', () => {
      if (settled) return;
      settled = true;
      resolve({ ok: true, loggedIn: false });
    });

    win.loadURL(loginUrl).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (/ERR_ABORTED/i.test(msg)) return;
      finish({ ok: false, loggedIn: false, error: msg });
    });
  });
}

let orderSyncSource: string | null = null;

function loadOrderSyncSource(extensionDir: string): string {
  if (orderSyncSource) return orderSyncSource;
  orderSyncSource = fs.readFileSync(path.join(extensionDir, 'orderSync.js'), 'utf8');
  return orderSyncSource;
}

export interface OrderSyncOutcome {
  platform: 'jd' | 'taobao' | 'pdd';
  ok: boolean;
  needsLogin: boolean;
  orders: unknown[];
  error?: string;
}

/**
 * 后台打开某平台订单页并采集订单。
 * orderSync.js 是 content script 包装，内部函数通过
 * globalThis.__priceLedgerOrderSyncTestHooks 暴露，可直接调用 collectOrders()。
 */
export async function collectOrdersInBackground(
  platform: 'jd' | 'taobao' | 'pdd',
  extensionDir: string,
  partition: string
): Promise<OrderSyncOutcome> {
  const source = loadOrderSyncSource(extensionDir);
  const url = ORDER_URLS[platform];

  const win = new BrowserWindow({
    show: false,
    width: 1400,
    height: 1000,
    webPreferences: {
      offscreen: true,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition,
    },
  });

  try {
    // 先注入采集脚本（它自己会注册到 globalThis，不会自动触发同步）
    await win.loadURL('about:blank').catch(() => {});
    await win.webContents.executeJavaScript(source, true).catch(() => {});

    // 再加载订单页；站内跳转中断按正常处理
    try {
      await win.loadURL(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/ERR_ABORTED|ERR_FAILED|ERR_EMPTY_RESPONSE/i.test(msg)) {
        return { platform, ok: false, needsLogin: false, orders: [], error: msg };
      }
    }

    // 页面内容异步渲染，且 orderSync.js 在导航后需要重新注入
    await new Promise((r) => setTimeout(r, 2500));
    await win.webContents.executeJavaScript(source, true).catch(() => {});
    await new Promise((r) => setTimeout(r, 1500));

    const current = win.webContents.getURL();
    if (ORDER_LOGIN_HOSTS[platform].test(current)) {
      return { platform, ok: true, needsLogin: true, orders: [] };
    }

    // 多次尝试：订单列表可能分片加载
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const res = await win.webContents
        .executeJavaScript(
          `(() => {
            try {
              const hooks = globalThis.__priceLedgerOrderSyncTestHooks;
              if (!hooks || typeof hooks.collectOrders !== 'function') {
                return { error: '采集脚本未就绪', orders: [] };
              }
              const payload = hooks.collectOrders();
              return { platform: payload && payload.platform, orders: (payload && payload.orders) || [] };
            } catch (e) {
              return { error: e && e.message ? e.message : String(e), orders: [] };
            }
          })()`,
          true
        )
        .catch((err) => ({ error: err instanceof Error ? err.message : String(err), orders: [] }));

      if (res?.orders?.length) {
        return { platform, ok: true, needsLogin: false, orders: res.orders };
      }
      if (attempt < 2) await new Promise((r) => setTimeout(r, 2000));
    }

    return { platform, ok: true, needsLogin: false, orders: [] };
  } catch (err) {
    return {
      platform,
      ok: false,
      needsLogin: false,
      orders: [],
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}
