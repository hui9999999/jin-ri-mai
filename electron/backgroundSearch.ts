import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, session } from 'electron';

/**
 * 桌面端后台采集：Electron 不支持 chrome.tabs.create（官方明确排除），
 * 扩展的搜索流程无法在应用内运行。这里用隐藏 BrowserWindow 做同样的事：
 * 打开搜索页 → 等加载 → 注入解析脚本 → 读取结果 → 销毁窗口。
 *
 * 登录态：三类采集共用一个持久化分区（persist:pl-commerce）。首次遇到
 * needs_login 时弹出对应平台登录窗口，登录完成后重试；cookie 留在该分区，
 * 后续搜索直接复用，用户只需登录一次。
 */

/** 采集分区名：固定不变，保证登录态长期有效 */
const PARTITION = 'persist:pl-commerce';

/** 登录页地址（与各平台 needs_login 判定对齐） */
const LOGIN_URLS: Record<'jd' | 'taobao' | 'pdd', string> = {
  jd: 'https://passport.jd.com/new/login.aspx',
  taobao: 'https://login.taobao.com/',
  pdd: 'https://mobile.yangkeduo.com/login.html',
};

/** 判定是否仍在登录页（URL 命中即认为未登录完成） */
const LOGIN_HOSTS: Record<'jd' | 'taobao' | 'pdd', string[]> = {
  jd: ['passport.jd.com', 'plogin.m.jd.com'],
  taobao: ['login.taobao.com', 'login.tmall.com'],
  pdd: ['mobile.yangkeduo.com/login', 'mobile.yangkeduo.com/login.html'],
};

/** 风控 / 人机验证页：仍需用户手动处理后才能离开 */
const RISK_PATTERNS = /risk_handler|privatedomain|punish|captcha|baxia|verify|安全验证|人机验证/;

let extractorSource: string | null = null;

/** 读取随包解析脚本源码（打包态在 resources/extension/parsers/） */
export function loadExtractorSource(extensionDir: string): string {
  if (extractorSource) return extractorSource;
  const file = path.join(extensionDir, 'parsers', 'extractors.js');
  extractorSource = fs.readFileSync(file, 'utf8');
  return extractorSource;
}

/** 搜索页地址：与扩展里的构造逻辑保持一致 */
export function buildSearchUrl(platform: 'jd' | 'taobao' | 'pdd', keyword: string): string {
  const kw = encodeURIComponent(keyword);
  if (platform === 'jd') return `https://search.jd.com/Search?keyword=${kw}&enc=utf-8`;
  if (platform === 'taobao') return `https://s.taobao.com/search?q=${kw}`;
  return `https://mobile.yangkeduo.com/search_result.html?search_key=${kw}`;
}

export function commerceSession() {
  return session.fromPartition(PARTITION);
}

export interface BackgroundSearchOptions {
  extensionDir: string;
  timeoutMs?: number;
  maxAttempts?: number;
}

export interface BackgroundSearchResult {
  status: string;
  message?: string;
  items: unknown[];
  searchUrl: string;
  /** 该平台是否已登录（needs_login 时为 false，用于决定是否弹登录窗） */
  loggedIn: boolean;
}

/**
 * 在隐藏窗口里打开搜索页并执行解析脚本。
 * 全程不显示窗口，用户无感知；需要登录时返回 needs_login 交回上层。
 */
export async function searchInBackgroundWindow(
  platform: 'jd' | 'taobao' | 'pdd',
  keyword: string,
  url: string,
  opts: BackgroundSearchOptions
): Promise<BackgroundSearchResult> {
  const source = loadExtractorSource(opts.extensionDir);
  const maxAttempts = opts.maxAttempts ?? (platform === 'jd' ? 4 : 3);

  const win = new BrowserWindow({
    show: false,
    width: 1280,
    height: 900,
    webPreferences: {
      offscreen: true,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      partition: PARTITION,
    },
  });

  try {
    // 京东等站点会在加载中做站内跳转/风控重定向，loadURL 可能以 ERR_ABORTED 中断。
    // 这类中断不代表页面不可用，忽略后继续尝试注入解析脚本。
    try {
      await win.loadURL(url);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (!/ERR_ABORTED|ERR_FAILED|ERR_EMPTY_RESPONSE/i.test(msg)) {
        return {
          status: 'error',
          message: msg,
          items: [],
          searchUrl: url,
          loggedIn: true,
        };
      }
    }

    // 等页面稳定（含跳转后的最终页）
    await new Promise((r) => setTimeout(r, platform === 'pdd' ? 2500 : 1800));
    const settled = win.webContents.getURL();
    if (settled && settled !== url && /passport|login/i.test(settled)) {
      return {
        status: 'needs_login',
        message: `当前平台跳转至登录页（${new URL(settled).hostname}），请登录后重试。`,
        items: [],
        searchUrl: url,
        loggedIn: false,
      };
    }

    let payload: { status?: string; message?: string; items?: unknown[] } | null = null;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const res = await win.webContents.executeJavaScript(
          `(async () => {
            ${source}
            return await priceLedgerExtractSearch(${JSON.stringify(platform)}, undefined);
          })()`,
          true
        );
        payload = res ?? null;
      } catch (err) {
        payload = {
          status: 'error',
          message: err instanceof Error ? err.message : String(err),
          items: [],
        };
      }
      if (payload && payload.status === 'ok' && (payload.items?.length ?? 0) > 0) break;
      if (payload && (payload.status === 'needs_login' || payload.status === 'captcha')) break;
      if (attempt < maxAttempts - 1) {
        await new Promise((r) => setTimeout(r, platform === 'pdd' ? 1800 : 1400));
      }
    }

    if (!payload) {
      return {
        status: 'error',
        message: '未能从页面读取到商品数据',
        items: [],
        searchUrl: url,
        loggedIn: true,
      };
    }
    const status = payload.status ?? 'error';
    return {
      status,
      message: payload.message,
      items: payload.items ?? [],
      searchUrl: url,
      loggedIn: status !== 'needs_login',
    };
  } catch (err) {
    return {
      status: 'error',
      message: err instanceof Error ? err.message : String(err),
      items: [],
      searchUrl: url,
      loggedIn: true,
    };
  } finally {
    if (!win.isDestroyed()) win.destroy();
  }
}

/**
 * 弹出平台登录窗口（可见）。登录完成后关闭并返回结果。
 * 登录态写入共享分区，之后的隐藏采集窗口自动带上 cookie。
 *
 * 若传入 searchUrl，窗口先打开搜索页：未登录会被站点自动带到登录/风控页，
 * 用户在同一窗口内完成登录或滑块验证，成功后自然回到搜索结果页。
 */
export async function openPlatformLogin(
  platform: 'jd' | 'taobao' | 'pdd',
  parent?: BrowserWindow | null,
  searchUrl?: string
): Promise<{ ok: boolean; loggedIn: boolean; error?: string }> {
  const loginHosts = LOGIN_HOSTS[platform];
  const startUrl = searchUrl && /^https?:/.test(searchUrl) ? searchUrl : LOGIN_URLS[platform];

  const win = new BrowserWindow({
    width: 1080,
    height: 820,
    title:
      platform === 'jd' ? '登录京东' : platform === 'taobao' ? '登录淘宝 / 天猫' : '登录拼多多',
    parent: parent ?? undefined,
    modal: false,
    autoHideMenuBar: true,
    webPreferences: {
      partition: PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });

  return new Promise((resolve) => {
    let settled = false;
    let sawLoginPage = false;
    let successTimer: NodeJS.Timeout | null = null;

    const finish = (result: { ok: boolean; loggedIn: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      if (successTimer) clearTimeout(successTimer);
      if (!win.isDestroyed()) win.destroy();
      resolve(result);
    };

    // 离开登录/风控页并停留在业务页 → 视为登录成功
    const checkNavigated = () => {
      if (settled) return;
      const current = win.webContents.getURL();
      if (!current.startsWith('http')) return;
      const onLogin = loginHosts.some((h) => current.includes(h));
      const onRisk = RISK_PATTERNS.test(current);
      if (onLogin || onRisk) {
        sawLoginPage = true;
        if (successTimer) {
          clearTimeout(successTimer);
          successTimer = null;
        }
        return;
      }
      // 只在「确实经历过登录/风控页」后回到业务页才判定成功，
      // 避免把最初的搜索页加载误判为登录完成
      if (sawLoginPage && !successTimer) {
        successTimer = setTimeout(() => finish({ ok: true, loggedIn: true }), 1800);
      }
    };

    win.webContents.on('did-navigate', checkNavigated);
    win.webContents.on('did-navigate-in-page', checkNavigated);
    win.on('closed', () => {
      if (settled) return;
      settled = true;
      if (successTimer) clearTimeout(successTimer);
      resolve({ ok: true, loggedIn: sawLoginPage });
    });

    win.loadURL(startUrl).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      // 站内重定向中断不算失败
      if (/ERR_ABORTED/i.test(msg)) return;
      finish({ ok: false, loggedIn: false, error: msg });
    });
  });
}

/** 查询某个平台分区里是否已有登录 cookie（粗略判断，用于提示） */
export async function hasPlatformCookies(platform: 'jd' | 'taobao' | 'pdd'): Promise<boolean> {
  const ses = commerceSession();
  const domains: Record<'jd' | 'taobao' | 'pdd', string> = {
    jd: 'jd.com',
    taobao: 'taobao.com',
    pdd: 'yangkeduo.com',
  };
  try {
    const cookies = await ses.cookies.get({ domain: domains[platform] });
    return cookies.some((c) => /passport|login|_l_g_|cookie2|PDDAccessToken/i.test(c.name));
  } catch {
    return false;
  }
}
