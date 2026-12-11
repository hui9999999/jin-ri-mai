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

const ORDER_LOGIN_HOSTS: Record<'jd' | 'taobao' | 'pdd', RegExp> = {
  jd: /passport\.jd\.com|plogin/i,
  taobao: /login\.taobao\.com|login\.tmall\.com/i,
  pdd: /login\.html|mobile\.yangkeduo\.com\/login/i,
};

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
