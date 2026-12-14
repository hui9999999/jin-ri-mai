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

/** 各平台登录凭证所在的 cookie 域 */
const LOGIN_COOKIE_DOMAIN: Record<'jd' | 'taobao' | 'pdd', string> = {
  jd: 'jd.com',
  taobao: 'taobao.com',
  pdd: 'yangkeduo.com',
};

/**
 * 各平台「只有登录后才会出现」的凭证 cookie。
 * 实测未登录状态下各站点都会写一批标识 cookie（京东 __jdu/cud/QRCodeKey、
 * 淘宝 cookie2/_tb_token_、拼多多 api_uid/dilx 等），这些绝不能作判据。
 */
const LOGIN_COOKIE_NAMES: Record<'jd' | 'taobao' | 'pdd', string[]> = {
  jd: ['thor', 'pin', 'pt_key', 'pt_pin', 'pwdt_id'],
  taobao: ['_l_g_', 'unb', 'sgcookie', 'lgc'],
  pdd: ['PDDAccessToken', 'pdd_user_id', 'pdd_user_uin', 'dilx_pdd'],
};

/** 各平台登录后的页面强信号 */
const LOGGED_IN_PAGE_MARKERS: Record<'jd' | 'taobao' | 'pdd', RegExp> = {
  jd: /我的订单|我的京东|退出登录|京东会员|我的关注/,
  taobao: /我的淘宝|已买到的宝贝|退出登录/,
  pdd: /我的订单|个人中心|退出登录/,
};

/** 各平台未登录的页面特征（优先否决） */
const LOGGED_OUT_PAGE_MARKERS: Record<'jd' | 'taobao' | 'pdd', RegExp> = {
  jd: /请登录|扫码登录|密码登录|短信登录|立即注册/,
  taobao: /亲，请登录|请先登录|免费注册/,
  pdd: /手机登录|扫码登录|发送验证码|同意服务协议/,
};

let extractorSource: string | null = null;

/** 读取随包解析脚本源码（打包态在 resources/parsers/） */
export function loadExtractorSource(parsersDir: string): string {
  if (extractorSource) return extractorSource;
  const file = path.join(parsersDir, 'extractors.js');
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
  parsersDir: string;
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
  const source = loadExtractorSource(opts.parsersDir);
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
    if (settled && settled !== url) {
      let onLoginPath = false;
      let settledHost = '';
      try {
        const u = new URL(settled);
        settledHost = u.hostname;
        onLoginPath =
          LOGIN_HOSTS[platform].some((h) => settled.includes(h)) ||
          /passport|login/i.test(u.hostname + u.pathname);
      } catch {
        onLoginPath = /passport|login/i.test(settled);
      }
      if (onLoginPath) {
        return {
          status: 'needs_login',
          message: `当前平台跳转至登录页（${settledHost || '登录页'}），请登录后重试。`,
          items: [],
          searchUrl: url,
          loggedIn: false,
        };
      }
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

  const cookieNames = LOGIN_COOKIE_NAMES[platform];
  const initialCookies = await commerceSession()
    .cookies.get({ domain: LOGIN_COOKIE_DOMAIN[platform] })
    .catch(() => []);
  const initialCookieValues = new Map<string, string>();
  for (const c of initialCookies) {
    if (cookieNames.includes(c.name)) {
      initialCookieValues.set(c.name, c.value);
    }
  }

  return new Promise((resolve) => {
    let settled = false;
    let sawLoginPage = false;
    let verifying = false;
    let successTimer: NodeJS.Timeout | null = null;
    let poller: NodeJS.Timeout | null = null;

    const finish = (result: { ok: boolean; loggedIn: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      if (successTimer) clearTimeout(successTimer);
      if (poller) clearInterval(poller);
      if (!win.isDestroyed()) win.destroy();
      resolve(result);
    };

    /**
     * 淘宝/拼多多/京东登录都可能是「同页弹层」，URL 不一定会变化。
     * 用页面特征 + cookie 双重判定：
     * 1) 页面显式出现未登录/扫码提示时直接否决（避免过期 cookie 导致秒关）；
     * 2) 页面出现已登录强信号，或写入了新的/变化的登录凭证 cookie 时判定成功。
     */
    const pageLooksLoggedIn = async (): Promise<boolean> => {
      if (win.isDestroyed()) return false;
      const cur = win.webContents.getURL();
      if (!cur.startsWith('http')) return false;
      if (loginHosts.some((h) => cur.includes(h)) || RISK_PATTERNS.test(cur)) {
        return false;
      }
      // 1) 页面：先否决未登录特征，再看已登录强信号
      let hasLoggedInDom = false;
      try {
        const domCheck = (await win.webContents.executeJavaScript(
          `(() => {
            const body = document.body ? document.body.innerText : '';
            if (${LOGGED_OUT_PAGE_MARKERS[platform]}.test(body)) return 'out';
            if (
              ${LOGGED_IN_PAGE_MARKERS[platform]}.test(body) ||
              !!document.querySelector('a[href*="logout"], [class*="logout"]')
            ) return 'in';
            return 'unknown';
          })()`,
          true
        )) as 'out' | 'in' | 'unknown';
        if (domCheck === 'out') return false;
        hasLoggedInDom = domCheck === 'in';
      } catch {
        /* 忽略，继续看 cookie */
      }
      if (hasLoggedInDom) return true;
      // 2) cookie：只有本轮新写入或值发生变化的登录凭证才算数
      try {
        const ck = await commerceSession().cookies.get({ domain: LOGIN_COOKIE_DOMAIN[platform] });
        if (
          ck.some(
            (c) =>
              cookieNames.includes(c.name) &&
              initialCookieValues.get(c.name) !== c.value
          )
        ) {
          return true;
        }
      } catch {
        /* 忽略 */
      }
      return false;
    };

    // 轮询检测登录态：比监听 URL 更可靠，弹层登录也能感知
    poller = setInterval(async () => {
      if (settled || verifying || win.isDestroyed()) return;
      const current = win.webContents.getURL();
      if (!current.startsWith('http')) return;
      if (loginHosts.some((h) => current.includes(h)) || RISK_PATTERNS.test(current)) {
        sawLoginPage = true;
        return;
      }
      verifying = true;
      try {
        if (await pageLooksLoggedIn()) {
          // cookie 已落盘即可关闭；但先留一点时间让商品列表开始渲染，
          // 后续隐藏窗口直接加载时能更快出数据
          await new Promise((r) => setTimeout(r, 1200));
          if (settled || win.isDestroyed()) return;
          const afterUrl = win.webContents.getURL();
          if (loginHosts.some((h) => afterUrl.includes(h)) || RISK_PATTERNS.test(afterUrl)) {
            sawLoginPage = true;
            return;
          }
          clearPlatformCooldown(platform);
          finish({ ok: true, loggedIn: true });
        }
      } finally {
        verifying = false;
      }
    }, 1500);

    // 离开登录/风控页并停在业务页时，再补一次检测（兜底）
    const checkNavigated = () => {
      if (settled || win.isDestroyed()) return;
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
      // 只有确实经历过登录/风控页，才在回到业务页后做延迟确认
      if (sawLoginPage && !successTimer) {
        successTimer = setTimeout(() => {
          successTimer = null;
          if (settled || win.isDestroyed()) return;
          void pageLooksLoggedIn().then((ok) => {
            if (ok) {
              clearPlatformCooldown(platform);
              clearPlatformCooldown(platform);
          finish({ ok: true, loggedIn: true });
            }
          });
        }, 1500);
      }
    };

    win.webContents.on('did-navigate', checkNavigated);
    win.webContents.on('did-navigate-in-page', checkNavigated);
    win.on('closed', () => {
      if (settled) return;
      settled = true;
      if (successTimer) clearTimeout(successTimer);
      if (poller) clearInterval(poller);
      // 手动关闭登录窗口时，未通过登录判定则视为未完成登录
      resolve({ ok: true, loggedIn: false });
    });

    win.loadURL(startUrl).catch((err) => {
      const msg = err instanceof Error ? err.message : String(err);
      // 站内重定向中断不算失败
      if (/ERR_ABORTED/i.test(msg)) return;
      finish({ ok: false, loggedIn: false, error: msg });
    });
  });
}

/** 根据商品链接识别所属平台（用于登录引导和后台巡检门控） */
export function detectCommercePlatformFromUrl(
  rawUrl: string
): 'jd' | 'taobao' | 'pdd' | null {
  try {
    const h = new URL(rawUrl).hostname.toLowerCase();
    if (h.includes('jd.com') || h.includes('jd.hk') || h === '3.cn') return 'jd';
    if (h.includes('taobao.com') || h.includes('tmall.com') || h.includes('tmall.hk')) {
      return 'taobao';
    }
    if (h.includes('yangkeduo.com') || h.includes('pinduoduo.com')) return 'pdd';
  } catch {
    /* ignore */
  }
  return null;
}

/** 串行队列：详情页 / SKU 后台提取同一时刻最多运行 1 个隐藏窗口，避免并发吃内存和触发风控 */
let extractorQueue: Promise<unknown> = Promise.resolve();

type CommercePlatformKey = 'jd' | 'taobao' | 'pdd';

const PLATFORM_NAMES_ZH: Record<CommercePlatformKey, string> = {
  jd: '京东',
  taobao: '淘宝 / 天猫',
  pdd: '拼多多',
};

/** 平台级频控冷却熔断状态 */
const platformCooldownMap = new Map<
  CommercePlatformKey,
  { until: number; strikes: number; lastHitAt: number }
>();

/** 同平台最后一次后台详情/SKU 提取结束时间，用于最小间隔节流 */
const platformLastDoneAt = new Map<CommercePlatformKey, number>();

/** 同链接短时结果缓存（避免短时间反复开隐藏窗口） */
const extractorResultCache = new Map<string, { expiresAt: number; value: unknown }>();
const DETAIL_CACHE_TTL_MS = 3 * 60_000;
const SKUS_CACHE_TTL_MS = 10 * 60_000;
const COOLDOWN_STRIKE_WINDOW_MS = 30 * 60_000;
const TRACKING_PARAMS = new Set([
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'spm',
  'scm',
  'pvid',
  'refer',
  'cu_id',
  '_t',
  '__t',
]);

function formatRemainingZh(ms: number): string {
  const sec = Math.max(1, Math.ceil(ms / 1000));
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return mins > 0 ? `${mins}分${rem}秒` : `${rem}秒`;
}

export function getPlatformCooldownRemainingMs(platform: CommercePlatformKey): number {
  const entry = platformCooldownMap.get(platform);
  if (!entry) return 0;
  const rem = entry.until - Date.now();
  return rem > 0 ? rem : 0;
}

export function clearPlatformCooldown(platform: CommercePlatformKey): void {
  platformCooldownMap.delete(platform);
}

function recordPlatformRateLimit(platform: CommercePlatformKey): number {
  const now = Date.now();
  const prev = platformCooldownMap.get(platform);
  const strikes =
    prev && now - prev.lastHitAt <= COOLDOWN_STRIKE_WINDOW_MS
      ? Math.min(3, prev.strikes + 1)
      : 1;
  const durationMs =
    strikes >= 3 ? 15 * 60_000 : strikes === 2 ? 10 * 60_000 : 5 * 60_000;
  platformCooldownMap.set(platform, {
    until: now + durationMs,
    strikes,
    lastHitAt: now,
  });
  return durationMs;
}

function recordPlatformSuccess(platform: CommercePlatformKey): void {
  platformCooldownMap.delete(platform);
}

function normalizeExtractorCacheKey(kind: 'detail' | 'skus', rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    u.hash = '';
    for (const k of Array.from(u.searchParams.keys())) {
      if (TRACKING_PARAMS.has(k.toLowerCase())) {
        u.searchParams.delete(k);
      }
    }
    u.searchParams.sort();
    return `${kind}:${u.toString()}`;
  } catch {
    return `${kind}:${rawUrl}`;
  }
}

function getCachedExtractorResult<T>(key: string): T | null {
  const entry = extractorResultCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    extractorResultCache.delete(key);
    return null;
  }
  return entry.value as T;
}

function setCachedExtractorResult(key: string, value: unknown, ttlMs: number): void {
  const now = Date.now();
  if (extractorResultCache.size >= 120) {
    for (const [k, v] of extractorResultCache.entries()) {
      if (v.expiresAt <= now) extractorResultCache.delete(k);
    }
    if (extractorResultCache.size >= 120) {
      const oldestKey = extractorResultCache.keys().next().value;
      if (oldestKey) extractorResultCache.delete(oldestKey);
    }
  }
  extractorResultCache.set(key, { expiresAt: now + ttlMs, value });
}

function enqueueExtractor<T>(task: () => Promise<T>): Promise<T> {
  const next = extractorQueue.then(task, task);
  extractorQueue = next.catch(() => {});
  return next;
}

async function loadUrlWithTimeout(
  win: BrowserWindow,
  url: string,
  timeoutMs = 15_000
): Promise<void> {
  let timer: NodeJS.Timeout | null = null;
  try {
    await Promise.race([
      win.loadURL(url),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`页面加载超时（${Math.round(timeoutMs / 1000)}s）`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function executeJsWithTimeout<T>(
  win: BrowserWindow,
  code: string,
  timeoutMs = 12_000
): Promise<T> {
  let timer: NodeJS.Timeout | null = null;
  try {
    return await Promise.race([
      win.webContents.executeJavaScript(code, true) as Promise<T>,
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error(`脚本执行超时（${Math.round(timeoutMs / 1000)}s）`)),
          timeoutMs
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/** 在隐藏窗口里加载商品详情页并执行指定提取脚本（串行排队 + 平台冷却 + 节流 + 超时保护） */
async function runExtractorOnUrl<T>(
  url: string,
  parsersDir: string,
  scriptCall: string,
  fallbackError: T
): Promise<T> {
  return enqueueExtractor(async () => {
    const source = loadExtractorSource(parsersDir);
    const detectedPlatform = detectCommercePlatformFromUrl(url) ?? undefined;

    if (detectedPlatform) {
      const cooldownRem = getPlatformCooldownRemainingMs(detectedPlatform);
      if (cooldownRem > 0) {
        return {
          ...(fallbackError as object),
          ok: false,
          rateLimited: true,
          platform: detectedPlatform,
          error: `${PLATFORM_NAMES_ZH[detectedPlatform]}处于频控冷却保护中（剩余 ${formatRemainingZh(cooldownRem)}），已暂停后台请求避免加重限流。`,
        } as T;
      }

      const lastDone = platformLastDoneAt.get(detectedPlatform) ?? 0;
      const minGap =
        detectedPlatform === 'jd'
          ? 4200 + Math.floor(Math.random() * 1800)
          : 3000 + Math.floor(Math.random() * 1500);
      const waitMs = lastDone > 0 ? minGap - (Date.now() - lastDone) : 0;
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
    }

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
      try {
        await loadUrlWithTimeout(win, url, 15_000);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (!/ERR_ABORTED|ERR_FAILED|ERR_EMPTY_RESPONSE/i.test(msg)) {
          return {
            ...(fallbackError as object),
            platform: detectedPlatform,
            error: msg,
          } as T;
        }
      }
      const isPdd = /yangkeduo\.com|pinduoduo\.com/i.test(url);
      await new Promise((r) => setTimeout(r, isPdd ? 2400 : 1800));
      const settled = win.webContents.getURL();
      const settledTitle = win.webContents.getTitle() || '';
      if (detectedPlatform === 'jd' && /频控/i.test(settledTitle)) {
        const durationMs = recordPlatformRateLimit('jd');
        return {
          ...(fallbackError as object),
          ok: false,
          rateLimited: true,
          platform: 'jd',
          error: `京东触发了临时访问频控（PC频控页），已自动冷却 ${Math.round(durationMs / 60_000)} 分钟避免加重限流。`,
        } as T;
      }
      if (settled) {
        try {
          const u = new URL(settled);
          if (/passport|login/i.test(u.hostname + u.pathname)) {
            return {
              ...(fallbackError as object),
              ok: false,
              needsLogin: true,
              platform: detectedPlatform,
              error: `目标商品页跳转至登录页（${u.hostname}），请登录后重试。`,
            } as T;
          }
        } catch {
          /* ignore */
        }
      }
      const res = await executeJsWithTimeout<T | null>(
        win,
        `(async () => {
          ${source}
          return await (${scriptCall});
        })()`,
        12_000
      );
      if (res && typeof res === 'object') {
        const resObj = res as { ok?: boolean; rateLimited?: boolean };
        if (detectedPlatform) {
          if (resObj.rateLimited) {
            recordPlatformRateLimit(detectedPlatform);
          } else if (resObj.ok) {
            recordPlatformSuccess(detectedPlatform);
          }
        }
        return {
          ...(res as object),
          ...(detectedPlatform ? { platform: detectedPlatform } : {}),
        } as T;
      }
      return { ...(fallbackError as object), platform: detectedPlatform } as T;
    } catch (err) {
      return {
        ...(fallbackError as object),
        platform: detectedPlatform,
        error: err instanceof Error ? err.message : String(err),
      } as T;
    } finally {
      if (detectedPlatform) {
        platformLastDoneAt.set(detectedPlatform, Date.now());
      }
      if (!win.isDestroyed()) win.destroy();
    }
  });
}

export async function fetchDetailInBackgroundWindow(
  url: string,
  opts: BackgroundSearchOptions
): Promise<{
  ok: boolean;
  price?: number | null;
  title?: string;
  shopName?: string;
  skuLabel?: string;
  skuGroups?: unknown[];
  skuOptions?: unknown[];
  imageUrl?: string;
  blocked?: boolean;
  rateLimited?: boolean;
  needsLogin?: boolean;
  priceMasked?: boolean;
  error?: string;
}> {
  const cacheKey = normalizeExtractorCacheKey('detail', url);
  const cached = getCachedExtractorResult<{
    ok: boolean;
    price?: number | null;
    title?: string;
    shopName?: string;
    skuLabel?: string;
    skuGroups?: unknown[];
    skuOptions?: unknown[];
    imageUrl?: string;
  }>(cacheKey);
  if (cached) return cached;

  const result = await runExtractorOnUrl(url, opts.parsersDir, 'priceLedgerExtractDetail()', {
    ok: false,
    error: '未能读取商品详情页价格',
  });
  if (result.ok) {
    setCachedExtractorResult(cacheKey, result, DETAIL_CACHE_TTL_MS);
  }
  return result;
}

export async function fetchSkusInBackgroundWindow(
  url: string,
  opts: BackgroundSearchOptions
): Promise<{
  ok: boolean;
  groups: unknown[];
  options: unknown[];
  selectedLabel?: string;
  price?: number | null;
  blocked?: boolean;
  rateLimited?: boolean;
  needsLogin?: boolean;
  error?: string;
}> {
  const cacheKey = normalizeExtractorCacheKey('skus', url);
  const cached = getCachedExtractorResult<{
    ok: boolean;
    groups: unknown[];
    options: unknown[];
    selectedLabel?: string;
    price?: number | null;
  }>(cacheKey);
  if (cached) return cached;

  const result = await runExtractorOnUrl(url, opts.parsersDir, 'priceLedgerExtractSkus()', {
    ok: false,
    groups: [],
    options: [],
    error: '未能读取商品页可选型号列表',
  });
  if (result.ok) {
    setCachedExtractorResult(cacheKey, result, SKUS_CACHE_TTL_MS);
  }
  return result;
}

export async function selectSkuInBackgroundWindow(
  params: {
    url: string;
    label: string;
    selections?: Array<{ groupName: string; value: string }>;
  },
  opts: BackgroundSearchOptions
): Promise<{
  ok: boolean;
  label?: string;
  price?: number | null;
  title?: string;
  url?: string;
  blocked?: boolean;
  rateLimited?: boolean;
  needsLogin?: boolean;
  priceMasked?: boolean;
  error?: string;
}> {
  const call = `priceLedgerSelectSku(${JSON.stringify(params.selections ?? [])}, ${JSON.stringify(params.label ?? '')})`;
  const result = await runExtractorOnUrl<{
    ok: boolean;
    label?: string;
    price?: number | null;
    title?: string;
    url?: string;
    blocked?: boolean;
    rateLimited?: boolean;
    needsLogin?: boolean;
    priceMasked?: boolean;
    error?: string;
  }>(params.url, opts.parsersDir, call, {
    ok: false,
    error: '切换商品型号失败',
  });
  if (result.ok) {
    extractorResultCache.delete(normalizeExtractorCacheKey('detail', params.url));
    if (result.url) {
      extractorResultCache.delete(normalizeExtractorCacheKey('detail', result.url));
    }
  }
  return result;
}

/** 查询某个平台分区里是否已有登录 cookie（与 LOGIN_COOKIE_NAMES 对齐） */
export async function hasPlatformCookies(platform: 'jd' | 'taobao' | 'pdd'): Promise<boolean> {
  const ses = commerceSession();
  const names = LOGIN_COOKIE_NAMES[platform];
  try {
    const cookies = await ses.cookies.get({ domain: LOGIN_COOKIE_DOMAIN[platform] });
    return cookies.some((c) => names.includes(c.name));
  } catch {
    return false;
  }
}

const CLEAR_COOKIE_DOMAINS: Record<'jd' | 'taobao' | 'pdd', string[]> = {
  jd: ['jd.com', 'jd.hk', '3.cn'],
  taobao: ['taobao.com', 'tmall.com', 'tmall.hk', 'alibaba.com', 'mmstat.com', 'alipay.com'],
  pdd: ['yangkeduo.com', 'pinduoduo.com'],
};

/** 清除指定平台的全部登录 Cookie，便于在「系统设置」里切换账号或退出登录 */
export async function clearPlatformCookies(
  platform: 'jd' | 'taobao' | 'pdd'
): Promise<{ ok: boolean; removed: number; error?: string }> {
  const ses = commerceSession();
  const targets = CLEAR_COOKIE_DOMAINS[platform] ?? [];
  let removed = 0;
  try {
    const all = await ses.cookies.get({});
    for (const c of all) {
      const domain = (c.domain || '').replace(/^\./, '').toLowerCase();
      if (!domain) continue;
      if (!targets.some((t) => domain === t || domain.endsWith(`.${t}`))) continue;
      const cookieUrl = `http${c.secure ? 's' : ''}://${domain}${c.path || '/'}`;
      await ses.cookies.remove(cookieUrl, c.name).catch(() => {});
      removed += 1;
    }
    ses.flushStorageData();
    return { ok: true, removed };
  } catch (err) {
    return {
      ok: false,
      removed,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
