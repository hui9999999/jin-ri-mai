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
const ORDER_LOGIN_OR_RISK_RE =
  /login|passport|havanaone|risk_handler|privatedomain|punish|captcha|baxia|verify/i;
const ORDER_LOGIN_FORM_RE =
  /扫码登录|密码登录|手机登录|发送验证码|请先登录|亲，请登录/;

export async function openOrderLogin(
  platform: 'jd' | 'taobao' | 'pdd',
  partition: string,
  _parent?: BrowserWindow | null
): Promise<{ ok: boolean; loggedIn: boolean; error?: string }> {
  // 直接打开订单页而不是裸登录页，让站点自动带上 ReturnUrl / redirectURL，
  // 登录后直接跳回订单域并写入完整的订单域会话 Cookie。
  const startUrl = ORDER_URLS[platform] || ORDER_LOGIN_URLS[platform];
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
    let sawLoginOrRisk = false;
    let verifying = false;
    let successTimer: NodeJS.Timeout | null = null;
    let poller: NodeJS.Timeout | null = null;

    const finish = (r: { ok: boolean; loggedIn: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      if (successTimer) {
        clearTimeout(successTimer);
        successTimer = null;
      }
      if (poller) {
        clearInterval(poller);
        poller = null;
      }
      if (!win.isDestroyed()) win.destroy();
      resolve(r);
    };

    const pageLooksOrderReady = async (): Promise<boolean> => {
      if (win.isDestroyed()) return false;
      const cur = win.webContents.getURL();
      if (!cur.startsWith('http') || ORDER_LOGIN_OR_RISK_RE.test(cur)) {
        sawLoginOrRisk = true;
        return false;
      }
      const r = await win.webContents
        .executeJavaScript(
          `(() => {
            const body = document.body ? document.body.innerText : '';
            const hasOrderId = /(?:订单号|订单编号)[：:\\s]*\\d{8,}/.test(body);
            const hasUser = /我的淘宝|已买到的宝贝|我的订单|我的京东|个人中心|退出登录|全部订单|待付款|待收货/.test(body);
            const hasLoginForm = ${ORDER_LOGIN_FORM_RE}.test(body);
            return { hasOrderId, hasUser, hasLoginForm };
          })()`,
          true
        )
        .catch(() => ({ hasOrderId: false, hasUser: false, hasLoginForm: false }));
      if (r.hasLoginForm) {
        sawLoginOrRisk = true;
        return false;
      }
      if (r.hasOrderId || r.hasUser) return true;
      return sawLoginOrRisk;
    };

    poller = setInterval(async () => {
      if (settled || verifying || win.isDestroyed()) return;
      const cur = win.webContents.getURL();
      if (!cur.startsWith('http')) return;
      if (ORDER_LOGIN_OR_RISK_RE.test(cur)) {
        sawLoginOrRisk = true;
        return;
      }
      verifying = true;
      try {
        if (await pageLooksOrderReady()) {
          await new Promise((r) => setTimeout(r, 1200));
          if (settled || win.isDestroyed()) return;
          if (await pageLooksOrderReady()) {
            finish({ ok: true, loggedIn: true });
          }
        }
      } finally {
        verifying = false;
      }
    }, 1500);

    // 离开登录/风控页并稳定留在业务域 → 视为登录完成；若中途跳回登录/二次验证则取消计时
    const check = () => {
      if (settled || win.isDestroyed()) return;
      const cur = win.webContents.getURL();
      if (!cur.startsWith('http')) return;
      if (ORDER_LOGIN_OR_RISK_RE.test(cur)) {
        sawLoginOrRisk = true;
        if (successTimer) {
          clearTimeout(successTimer);
          successTimer = null;
        }
        return;
      }
      if (sawLoginOrRisk && !successTimer) {
        successTimer = setTimeout(() => {
          successTimer = null;
          if (settled || win.isDestroyed()) return;
          void pageLooksOrderReady().then((ok) => {
            if (ok) finish({ ok: true, loggedIn: true });
          });
        }, 1500);
      }
    };
    win.webContents.on('did-navigate', check);
    win.webContents.on('did-navigate-in-page', check);
    win.on('closed', () => {
      if (settled) return;
      settled = true;
      if (successTimer) {
        clearTimeout(successTimer);
        successTimer = null;
      }
      if (poller) {
        clearInterval(poller);
        poller = null;
      }
      resolve({ ok: true, loggedIn: false });
    });

    win.loadURL(startUrl).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      if (/ERR_ABORTED/i.test(msg)) return;
      finish({ ok: false, loggedIn: false, error: msg });
    });
  });
}

let orderSyncSource: string | null = null;

function loadOrderSyncSource(parsersDir: string): string {
  if (orderSyncSource) return orderSyncSource;
  orderSyncSource = fs.readFileSync(path.join(parsersDir, 'orderSync.js'), 'utf8');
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
  parsersDir: string,
  partition: string
): Promise<OrderSyncOutcome> {
  const source = loadOrderSyncSource(parsersDir);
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
    // 加载订单页（带 20s 超时保护，避免卡死）；站内跳转中断按正常处理
    let loadTimer: NodeJS.Timeout | null = null;
    try {
      await Promise.race([
        win.loadURL(url),
        new Promise<never>((_resolve, reject) => {
          loadTimer = setTimeout(() => reject(new Error('订单页加载超时（20s）')), 20_000);
        }),
      ]);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/ERR_ABORTED|ERR_FAILED|ERR_EMPTY_RESPONSE/i.test(msg)) {
        return { platform, ok: false, needsLogin: false, orders: [], error: msg };
      }
    } finally {
      if (loadTimer) clearTimeout(loadTimer);
    }

    // 等页面异步渲染与重定向稳定
    await new Promise((r) => setTimeout(r, 2500));
    await win.webContents.executeJavaScript(source, true).catch(() => {});
    // 等页面充分渲染后再判定，避免重定向中途误判
    await new Promise((r) => setTimeout(r, 1500));

    // 判定逻辑：
    //  1) 先看页面是否真的呈现登录态（有订单号/用户名/订单列表）—— 这是最强信号
    //  2) 再看 URL 是否停在登录域或页面出现登录表单 —— 覆盖同页弹层登录
    const probe = async (): Promise<{
      loggedIn: boolean;
      hasLoginForm: boolean;
      orderCount: number;
      url: string;
    }> => {
      const curUrl = win.webContents.getURL();
      const r = await win.webContents
        .executeJavaScript(
          `(() => {
            const body = document.body ? document.body.innerText : '';
            const hasOrderId = /(?:订单号|订单编号)[：:\\s]*\\d{8,}/.test(body);
            const hasUser = /我的淘宝|已买到的宝贝|我的订单|我的京东|个人中心|退出登录|全部订单|待付款|待收货/.test(body);
            const hasLoginForm = ${ORDER_LOGIN_FORM_RE}.test(body);
            return { hasOrderId, hasUser, hasLoginForm, len: body.length };
          })()`,
          true
        )
        .catch(() => ({ hasOrderId: false, hasUser: false, hasLoginForm: false, len: 0 }));
      return {
        loggedIn: Boolean(r.hasOrderId || (r.hasUser && !ORDER_LOGIN_HOSTS[platform].test(curUrl))),
        hasLoginForm: Boolean(r.hasLoginForm),
        orderCount: r.hasOrderId ? 1 : 0,
        url: curUrl,
      };
    };

    let p = await probe();
    // 若既无登录态又停在登录域或呈现登录框，再等一轮给重定向留时间
    if (!p.loggedIn && (ORDER_LOGIN_HOSTS[platform].test(p.url) || p.hasLoginForm)) {
      await new Promise((r) => setTimeout(r, 2500));
      p = await probe();
    }
    if (!p.loggedIn && (ORDER_LOGIN_HOSTS[platform].test(p.url) || p.hasLoginForm)) {
      return { platform, ok: true, needsLogin: true, orders: [] };
    }

    // 多次尝试：订单列表可能分片加载；若期间发生重定向导致 hooks 丢失则补注一次
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const hasHooks = await win.webContents
        .executeJavaScript(`Boolean(globalThis.__priceLedgerOrderSyncTestHooks)`, true)
        .catch(() => false);
      if (!hasHooks) {
        await win.webContents.executeJavaScript(source, true).catch(() => {});
      }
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
