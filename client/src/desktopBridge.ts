import type {
  OfferSkuGroup,
  OfferSkuOption,
  Platform,
  PlatformSearchResult,
} from '@shared/types';

/** 是否运行在 Electron 桌面应用窗口内 */
export function isDesktopApp(): boolean {
  const bridge = (
    window as unknown as { plDesktop?: { isDesktop?: boolean } }
  ).plDesktop;
  return Boolean(bridge?.isDesktop);
}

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
  if (!bridge?.searchInBackground) return { ok: false, error: '当前环境不支持桌面端后台采集' };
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

/** 桌面端订单采集：主进程后台打开订单页 */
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

/** 打开某平台订单页登录窗口 */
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

/** 各平台是否已有登录 cookie */
export async function getPlatformLoginState(): Promise<{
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

/** 清除指定平台的登录 Cookie（支持切换账号或退出登录） */
export async function clearPlatformCookies(
  platform: 'jd' | 'taobao' | 'pdd'
): Promise<{ ok: boolean; removed: number; error?: string }> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        clearPlatformCookies?: (p: {
          platform: string;
        }) => Promise<{ ok: boolean; removed: number; error?: string }>;
      };
    }
  ).plDesktop;
  if (!bridge?.clearPlatformCookies) {
    return { ok: false, removed: 0, error: '当前仅支持在桌面端清除平台登录态' };
  }
  return bridge.clearPlatformCookies({ platform });
}

/** 发送一条测试桌面原生通知 */
export async function testDesktopNotification(): Promise<{
  ok: boolean;
  error?: string;
}> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        testNotification?: () => Promise<{ ok: boolean; error?: string }>;
      };
    }
  ).plDesktop;
  if (!bridge?.testNotification) {
    return { ok: false, error: '当前仅支持在桌面端发送系统通知' };
  }
  return bridge.testNotification();
}

/** 订阅“点击桌面通知跳转指定商品组”事件 */
export function onNavigateGroup(cb: (groupId: string) => void): () => void {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        onNavigateGroup?: (fn: (groupId: string) => void) => () => void;
      };
    }
  ).plDesktop;
  if (!bridge?.onNavigateGroup) return () => {};
  return bridge.onNavigateGroup(cb);
}

/** 订阅“电商子窗口一键收录商品”事件 */
export function onCommerceIngested(
  cb: (payload: { groupId: string; groupName: string; price: number; action: string }) => void
): () => void {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        onCommerceIngested?: (
          fn: (payload: {
            groupId: string;
            groupName: string;
            price: number;
            action: string;
          }) => void
        ) => () => void;
      };
    }
  ).plDesktop;
  if (!bridge?.onCommerceIngested) return () => {};
  return bridge.onCommerceIngested(cb);
}

export async function fetchDetailViaDesktop(
  url: string
): Promise<{
  ok: boolean;
  price?: number | null;
  title?: string;
  shopName?: string;
  skuLabel?: string;
  skuGroups?: OfferSkuGroup[];
  skuOptions?: OfferSkuOption[];
  imageUrl?: string;
  platform?: 'jd' | 'taobao' | 'pdd';
  blocked?: boolean;
  rateLimited?: boolean;
  needsLogin?: boolean;
  priceMasked?: boolean;
  error?: string;
}> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        fetchDetail?: (p: { url: string }) => Promise<{
          ok: boolean;
          price?: number | null;
          title?: string;
          shopName?: string;
          skuLabel?: string;
          skuGroups?: OfferSkuGroup[];
          skuOptions?: OfferSkuOption[];
          imageUrl?: string;
          platform?: 'jd' | 'taobao' | 'pdd';
          blocked?: boolean;
          rateLimited?: boolean;
          needsLogin?: boolean;
          priceMasked?: boolean;
          error?: string;
        }>;
      };
    }
  ).plDesktop;
  if (!bridge?.fetchDetail) {
    return { ok: false, error: '当前仅支持在桌面端读取商品详情' };
  }
  return bridge.fetchDetail({ url });
}

export async function fetchSkusViaDesktop(
  url: string
): Promise<{
  ok: boolean;
  groups: OfferSkuGroup[];
  options: OfferSkuOption[];
  selectedLabel?: string;
  price?: number | null;
  platform?: 'jd' | 'taobao' | 'pdd';
  blocked?: boolean;
  rateLimited?: boolean;
  needsLogin?: boolean;
  error?: string;
}> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        fetchSkus?: (p: { url: string }) => Promise<{
          ok: boolean;
          groups?: OfferSkuGroup[];
          options?: OfferSkuOption[];
          selectedLabel?: string;
          price?: number | null;
          platform?: 'jd' | 'taobao' | 'pdd';
          blocked?: boolean;
          rateLimited?: boolean;
          needsLogin?: boolean;
          error?: string;
        }>;
      };
    }
  ).plDesktop;
  if (!bridge?.fetchSkus) {
    return {
      ok: false,
      groups: [],
      options: [],
      error: '当前仅支持在桌面端读取商品可选型号列表',
    };
  }
  const res = await bridge.fetchSkus({ url });
  return {
    ok: Boolean(res?.ok),
    groups: res?.groups ?? [],
    options: res?.options ?? [],
    selectedLabel: res?.selectedLabel,
    price: res?.price,
    platform: res?.platform,
    blocked: res?.blocked,
    rateLimited: res?.rateLimited,
    needsLogin: res?.needsLogin,
    error: res?.error,
  };
}

export async function selectSkuViaDesktop(params: {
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
  platform?: 'jd' | 'taobao' | 'pdd';
  blocked?: boolean;
  rateLimited?: boolean;
  needsLogin?: boolean;
  priceMasked?: boolean;
  error?: string;
}> {
  const bridge = (
    window as unknown as {
      plDesktop?: {
        selectSku?: (p: {
          url: string;
          label: string;
          selections?: Array<{ groupName: string; value: string }>;
        }) => Promise<{
          ok: boolean;
          label?: string;
          price?: number | null;
          title?: string;
          url?: string;
          platform?: 'jd' | 'taobao' | 'pdd';
          blocked?: boolean;
          rateLimited?: boolean;
          needsLogin?: boolean;
          priceMasked?: boolean;
          error?: string;
        }>;
      };
    }
  ).plDesktop;
  if (!bridge?.selectSku) {
    return { ok: false, error: '当前仅支持在桌面端切换商品型号' };
  }
  return bridge.selectSku({
    url: params.url,
    label: params.label,
    selections: params.selections,
  });
}
