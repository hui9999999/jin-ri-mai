import { filterAndEnrichSearchItems } from '@shared/searchFilter';
import type {
  LiveSearchItem,
  OfferSkuGroup,
  OfferSkuOption,
  Platform,
  PlatformHealthMap,
  PlatformSearchResult,
} from '@shared/types';

export interface ExtCacheStats {
  searchCount: number;
  detailCount: number;
  skuCount: number;
}

export interface ExtGovernanceState {
  ok: boolean;
  platforms: PlatformHealthMap;
  passiveSyncEnabled: boolean;
  cacheStats: ExtCacheStats;
}

export interface PassiveSyncEventPayload {
  type: 'updated' | 'created' | 'switched' | 'created_variant' | 'logistics_updated';
  platform: Platform;
  title?: string;
  price?: number;
  skuLabel?: string;
  groupId?: string;
  groupName?: string;
  offerId?: string;
  oldNetPrice?: number;
  newNetPrice?: number;
  priceDiff?: number;
  matchedCount?: number;
  updatedGroups?: Array<{
    groupId: string;
    groupName: string;
    trackingNo?: string;
    carrierName?: string;
    status?: string;
  }>;
}

export interface SearchResultSyncedPayload {
  keyword: string;
  platform: Platform;
  result: {
    platform: Platform;
    status: PlatformSearchResult['status'];
    searchUrl: string;
    message?: string;
    fromCooldown?: boolean;
    cooldownUntil?: number;
    cached?: boolean;
    cachedAt?: string;
    fromForegroundSync?: boolean;
    items: Array<
      Omit<
        LiveSearchItem,
        'specQty' | 'specUnit' | 'unitPrice' | 'unitLabel' | 'isAccessory' | 'filterReason'
      >
    >;
  };
}

export function enrichSyncedSearchResult(
  keyword: string,
  raw: SearchResultSyncedPayload['result']
): PlatformSearchResult {
  return {
    platform: raw.platform,
    status: raw.status,
    searchUrl: raw.searchUrl,
    message: raw.message,
    fromCooldown: raw.fromCooldown,
    cooldownUntil: raw.cooldownUntil,
    cached: raw.cached,
    cachedAt: raw.cachedAt,
    fromForegroundSync: Boolean(raw.fromForegroundSync),
    items: filterAndEnrichSearchItems(keyword, raw.items || []),
  };
}

/**
 * 桌面应用窗口是 Electron webContents，不会加载 Edge 扩展的 content script（bridge.js）。
 * 因此扩展授权必须在浏览器的本地页面里完成，不能直接在桌面窗口内点。
 */
export function isDesktopApp(): boolean {
  const bridge = (
    window as unknown as { plDesktop?: { isDesktop?: boolean } }
  ).plDesktop;
  return Boolean(bridge?.isDesktop);
}

/** 从桌面应用拉起系统浏览器打开本地 Web UI，供用户在浏览器页面里完成扩展授权 */
export async function openExtensionAuthInBrowser(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        openExternal?: (url: string) => Promise<{ ok: boolean; error?: string }>;
      };
    }
  ).plDesktop;
  if (!bridge?.openExternal) {
    return {
      ok: false,
      error: '当前环境无法拉起浏览器，请手动用 Edge 打开本地页面',
    };
  }
  return bridge.openExternal(window.location.origin);
}

/**
 * 桌面端后台采集：Electron 不支持 chrome.tabs.create，
 * 由主进程用隐藏窗口打开搜索页并注入解析脚本，用户全程无感知。
 */
export interface DesktopSearchResult {
  status: string;
  message?: string;
  items: PlatformSearchResult['items'];
  searchUrl: string;
}

export async function searchViaDesktop(
  platform: Platform,
  keyword: string
): Promise<{ ok: boolean; result?: DesktopSearchResult; error?: string }> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        searchInBackground?: (p: {
          platform: Platform;
          keyword: string;
        }) => Promise<{ ok: boolean; result?: DesktopSearchResult; error?: string }>;
      };
    }
  ).plDesktop;
  if (!bridge?.searchInBackground) return { ok: false, error: '当前环境不支持后台采集' };
  const key = (platform === 'tmall' ? 'taobao' : platform) as 'jd' | 'taobao' | 'pdd';
  return bridge.searchInBackground({ platform: key, keyword });
}

/** 弹出平台登录窗口（桌面端），完成后调用方重新搜索 */
export async function openPlatformLogin(
  platform: Platform,
  keyword?: string
): Promise<{ ok: boolean; loggedIn: boolean; error?: string }> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        openPlatformLogin?: (p: {
          platform: Platform;
          keyword?: string;
        }) => Promise<{ ok: boolean; loggedIn: boolean; error?: string }>;
      };
    }
  ).plDesktop;
  if (!bridge?.openPlatformLogin) {
    return { ok: false, loggedIn: false, error: '当前环境不支持应用内登录' };
  }
  const key = (platform === 'tmall' ? 'taobao' : platform) as 'jd' | 'taobao' | 'pdd';
  return bridge.openPlatformLogin({ platform: key, keyword });
}

export interface DesktopOrderSyncOutcome {
  platform: 'jd' | 'taobao' | 'pdd';
  ok: boolean;
  needsLogin: boolean;
  orders: unknown[];
  error?: string;
}

/**
 * 桌面端订单采集：主进程后台打开订单页，替代扩展的 chrome.tabs.query。
 * 不支持的平台（如纯网页环境）返回 null 由调用方回退扩展。
 */
export async function collectOrdersViaDesktop(
  platforms?: Array<'jd' | 'taobao' | 'pdd'>
): Promise<DesktopOrderSyncOutcome[] | null> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        collectOrders?: (p?: {
          platforms?: string[];
        }) => Promise<{ ok: boolean; results: DesktopOrderSyncOutcome[] }>;
      };
    }
  ).plDesktop;
  if (!bridge?.collectOrders) return null;
  const res = await bridge.collectOrders(platforms?.length ? { platforms } : undefined);
  return res?.results ?? null;
}

/** 打开某平台订单页登录窗口（订单域登录态与搜索域不互通） */
export async function openOrderLoginViaDesktop(
  platform: 'jd' | 'taobao' | 'pdd'
): Promise<{ ok: boolean; loggedIn: boolean; error?: string }> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        openOrderLogin?: (p: {
          platform: string;
        }) => Promise<{ ok: boolean; loggedIn: boolean; error?: string }>;
      };
    }
  ).plDesktop;
  if (!bridge?.openOrderLogin) {
    return { ok: false, loggedIn: false, error: '当前环境不支持订单页登录' };
  }
  return bridge.openOrderLogin({ platform });
}

/** 各平台是否已登录（依据采集分区里的 cookie） */export async function getPlatformLoginState(): Promise<{
  jd: boolean;
  taobao: boolean;
  pdd: boolean;
} | null> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        platformLoginState?: () => Promise<{ jd: boolean; taobao: boolean; pdd: boolean }>;
      };
    }
  ).plDesktop;
  if (!bridge?.platformLoginState) return null;
  return bridge.platformLoginState();
}

let reqCounter = 1;

function sendExtMessage<T = unknown>(
  type: string,
  payload: Record<string, unknown> = {},
  timeoutMs = 15000
): Promise<{ ok: boolean; data?: T; error?: string }> {
  return new Promise((resolve) => {
    const reqId = `pl_ext_${Date.now()}_${reqCounter++}`;
    let finished = false;

    const timer = setTimeout(() => {
      if (finished) return;
      finished = true;
      window.removeEventListener('message', onMsg);
      resolve({ ok: false, error: '扩展响应超时' });
    }, timeoutMs);

    function onMsg(event: MessageEvent) {
      if (event.source !== window) return;
      if (event.origin && event.origin !== window.location.origin) return;
      const msg = event.data as {
        channel?: string;
        reqId?: string;
        ok?: boolean;
        data?: T;
        error?: string;
      };
      if (!msg || msg.channel !== 'PRICE_LEDGER_EXT_RES' || msg.reqId !== reqId) {
        return;
      }
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      window.removeEventListener('message', onMsg);
      resolve({
        ok: Boolean(msg.ok),
        data: msg.data,
        error: msg.error,
      });
    }

    window.addEventListener('message', onMsg);
    window.postMessage(
      {
        channel: 'PRICE_LEDGER_EXT_REQ',
        reqId,
        type,
        payload,
      },
      window.location.origin
    );
  });
}

export async function detectExtension(): Promise<boolean> {
  const res = await sendExtMessage<{ ok: boolean }>('PING', {}, 700);
  return res.ok;
}

/** 「一键授权扩展连接」：把本地服务凭证交给扩展写入 chrome.storage.local */
export async function authorizeExtension(
  payload: { token: string; origin: string }
): Promise<{ ok: boolean; error?: string }> {
  const res = await sendExtMessage<{ ok: boolean }>(
    'SET_AUTH_TOKEN',
    payload,
    5000
  );
  return { ok: res.ok, error: res.error };
}

export async function getPlatformStatusViaExtension(): Promise<ExtGovernanceState | null> {
  const res = await sendExtMessage<ExtGovernanceState>('GET_PLATFORM_STATUS', {}, 2500);
  if (!res.ok || !res.data) return null;
  return res.data;
}

export async function resetPlatformStatusViaExtension(
  platform: 'jd' | 'taobao' | 'pdd' | 'all' = 'all'
): Promise<ExtGovernanceState | null> {
  const res = await sendExtMessage<ExtGovernanceState>(
    'RESET_PLATFORM_STATUS',
    { platform },
    2500
  );
  if (!res.ok || !res.data) return null;
  return res.data;
}

export async function setPassiveSyncViaExtension(
  enabled: boolean
): Promise<ExtGovernanceState | null> {
  const res = await sendExtMessage<ExtGovernanceState>('SET_PASSIVE_SYNC', { enabled }, 2500);
  if (!res.ok || !res.data) return null;
  return res.data;
}

export async function clearExtCacheViaExtension(): Promise<ExtGovernanceState | null> {
  const res = await sendExtMessage<ExtGovernanceState>('CLEAR_EXT_CACHE', {}, 2500);
  if (!res.ok || !res.data) return null;
  return res.data;
}

export async function openForegroundTabViaExtension(url: string): Promise<boolean> {
  const res = await sendExtMessage<{ ok: boolean }>('OPEN_FOREGROUND_TAB', { url }, 3000);
  return res.ok;
}

export async function syncOpenOrderTabsViaExtension(): Promise<{
  ok: boolean;
  openOrderTabCount: number;
  sleepingTabCount: number;
  scannedTabs: number;
  matchedCount: number;
  updatedGroups: Array<{
    groupId: string;
    groupName: string;
    trackingNo?: string;
    carrierName?: string;
    status?: string;
  }>;
  error?: string;
}> {
  const res = await sendExtMessage<{
    ok: boolean;
    openOrderTabCount?: number;
    sleepingTabCount?: number;
    scannedTabs?: number;
    matchedCount?: number;
    updatedGroups?: Array<{
      groupId: string;
      groupName: string;
      trackingNo?: string;
      carrierName?: string;
      status?: string;
    }>;
    error?: string;
  }>('SYNC_OPEN_ORDER_TABS', {}, 15000);

  if (!res.ok || !res.data) {
    let errMsg = res.error || '扩展同步订单页失败';
    if (/message port closed|receiving end does not exist/i.test(errMsg)) {
      errMsg = '扩展尚未重载到最新版本，请到 edge://extensions/ 点击「重新加载」后再刷新本页重试';
    }
    return {
      ok: false,
      openOrderTabCount: 0,
      sleepingTabCount: 0,
      scannedTabs: 0,
      matchedCount: 0,
      updatedGroups: [],
      error: errMsg,
    };
  }

  return {
    ok: Boolean(res.data.ok),
    openOrderTabCount: res.data.openOrderTabCount ?? 0,
    sleepingTabCount: res.data.sleepingTabCount ?? 0,
    scannedTabs: res.data.scannedTabs ?? 0,
    matchedCount: res.data.matchedCount ?? 0,
    updatedGroups: res.data.updatedGroups ?? [],
    error: res.data.error,
  };
}

export function subscribeExtEvents(
  handler: (
    event: 'PLATFORM_STATUS_CHANGED' | 'PASSIVE_SYNC_EVENT' | 'SEARCH_RESULT_SYNCED',
    payload: unknown
  ) => void
): () => void {
  const onMsg = (ev: MessageEvent) => {
    if (ev.source !== window) return;
    const data = ev.data as {
      channel?: string;
      event?: 'PLATFORM_STATUS_CHANGED' | 'PASSIVE_SYNC_EVENT' | 'SEARCH_RESULT_SYNCED';
      payload?: unknown;
    };
    if (!data || data.channel !== 'PRICE_LEDGER_EXT_EVENT' || !data.event) return;
    handler(data.event, data.payload);
  };
  window.addEventListener('message', onMsg);
  return () => window.removeEventListener('message', onMsg);
}

export async function searchViaExtension(
  keyword: string,
  platforms: Platform[] = ['jd', 'taobao', 'pdd'],
  force = false
): Promise<{ ok: boolean; results: PlatformSearchResult[]; error?: string }> {
  const res = await sendExtMessage<{
    ok: boolean;
    results?: Array<{
      platform: Platform;
      status: PlatformSearchResult['status'];
      searchUrl: string;
      message?: string;
      fromCooldown?: boolean;
      cooldownUntil?: number;
      cached?: boolean;
      cachedAt?: string;
      items: Array<
        Omit<
          LiveSearchItem,
          'specQty' | 'specUnit' | 'unitPrice' | 'unitLabel' | 'isAccessory' | 'filterReason'
        >
      >;
    }>;
    error?: string;
  }>('SEARCH_PLATFORMS', { keyword, platforms, force }, 32000);

  if (!res.ok || !res.data?.results) {
    return {
      ok: false,
      results: [],
      error: res.error || '未能从浏览器扩展获取搜索结果',
    };
  }

  const enriched: PlatformSearchResult[] = res.data.results.map((r) => ({
    platform: r.platform,
    status: r.status,
    searchUrl: r.searchUrl,
    message: r.message,
    fromCooldown: r.fromCooldown,
    cooldownUntil: r.cooldownUntil,
    cached: r.cached,
    cachedAt: r.cachedAt,
    items: filterAndEnrichSearchItems(keyword, r.items || []),
  }));

  return { ok: true, results: enriched };
}

export async function fetchDetailViaExtension(
  url: string,
  force = false
): Promise<{
  ok: boolean;
  price?: number | null;
  title?: string;
  shopName?: string;
  skuLabel?: string;
  skuGroups?: OfferSkuGroup[];
  skuOptions?: OfferSkuOption[];
  imageUrl?: string;
  blocked?: boolean;
  fromCooldown?: boolean;
  cooldownUntil?: number;
  rateLimited?: boolean;
  needsLogin?: boolean;
  priceMasked?: boolean;
  cached?: boolean;
  error?: string;
}> {
  const res = await sendExtMessage<{
    ok: boolean;
    price?: number | null;
    title?: string;
    shopName?: string;
    skuLabel?: string;
    skuGroups?: OfferSkuGroup[];
    skuOptions?: OfferSkuOption[];
    imageUrl?: string;
    blocked?: boolean;
    fromCooldown?: boolean;
    cooldownUntil?: number;
    rateLimited?: boolean;
    needsLogin?: boolean;
    priceMasked?: boolean;
    cached?: boolean;
    error?: string;
  }>('FETCH_DETAIL', { url, force }, 25000);

  if (!res.data) {
    return { ok: false, error: res.error || '扩展抓取详情失败' };
  }
  return {
    ...res.data,
    ok: Boolean(res.ok && res.data.ok !== false),
    error: res.data.error || res.error,
  };
}

export async function fetchSkusViaExtension(
  url: string,
  opts: { force?: boolean; source?: 'prefetch' | 'manual' } = {}
): Promise<{
  ok: boolean;
  groups: OfferSkuGroup[];
  options: OfferSkuOption[];
  selectedLabel?: string;
  price?: number | null;
  blocked?: boolean;
  fromCooldown?: boolean;
  cooldownUntil?: number;
  rateLimited?: boolean;
  needsLogin?: boolean;
  cached?: boolean;
  error?: string;
}> {
  const res = await sendExtMessage<{
    ok: boolean;
    groups?: OfferSkuGroup[];
    options?: OfferSkuOption[];
    selectedLabel?: string;
    price?: number | null;
    blocked?: boolean;
    fromCooldown?: boolean;
    cooldownUntil?: number;
    rateLimited?: boolean;
    needsLogin?: boolean;
    cached?: boolean;
    error?: string;
  }>(
    'FETCH_SKUS',
    { url, force: Boolean(opts.force), source: opts.source ?? 'manual' },
    25000
  );

  if (!res.data) {
    return {
      ok: false,
      groups: [],
      options: [],
      error: res.error || '扩展未能读取商品页可选型号列表',
    };
  }
  return {
    ok: Boolean(res.ok && res.data.ok),
    groups: res.data.groups ?? [],
    options: res.data.options ?? [],
    selectedLabel: res.data.selectedLabel,
    price: res.data.price,
    blocked: res.data.blocked,
    fromCooldown: res.data.fromCooldown,
    cooldownUntil: res.data.cooldownUntil,
    rateLimited: res.data.rateLimited,
    needsLogin: res.data.needsLogin,
    cached: res.data.cached,
    error: res.data.error || res.error,
  };
}

export async function selectSkuViaExtension(params: {
  url: string;
  platform: Platform;
  label: string;
  skuId?: string;
  selections?: Array<{ groupName: string; value: string }>;
}): Promise<{
  ok: boolean;
  label?: string;
  price?: number | null;
  title?: string;
  url?: string;
  blocked?: boolean;
  fromCooldown?: boolean;
  cooldownUntil?: number;
  rateLimited?: boolean;
  needsLogin?: boolean;
  priceMasked?: boolean;
  error?: string;
}> {
  const res = await sendExtMessage<{
    ok: boolean;
    label?: string;
    price?: number | null;
    title?: string;
    url?: string;
    blocked?: boolean;
    fromCooldown?: boolean;
    cooldownUntil?: number;
    rateLimited?: boolean;
    needsLogin?: boolean;
    priceMasked?: boolean;
    error?: string;
  }>('SELECT_SKU', params, 25000);

  if (!res.data) {
    return { ok: false, error: res.error || '扩展切换型号失败' };
  }
  return {
    ...res.data,
    ok: Boolean(res.ok && res.data.ok !== false),
    error: res.data.error || res.error,
  };
}
