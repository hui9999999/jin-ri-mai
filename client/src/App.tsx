import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Bot,
  ChevronDown,
  ChevronUp,
  MoreHorizontal,
  NotebookPen,
  RefreshCw,
  ShieldCheck,
  ShoppingBag,
} from 'lucide-react';
import { analyzePriceHistory } from '@shared/analytics';
import {
  isGarbageProductTitle,
  sanitizeProductTitle,
  sanitizeShopName,
} from '@shared/parser';
import {
  PLATFORM_LABELS,
  type AlertRecord,
  type GroupDetail,
  type GroupSummary,
  type LiveSearchItem,
  type LogisticsStatus,
  type OfferSkuGroup,
  type OfferSkuOption,
  type Platform,
  type PlatformHealthMap,
  type PlatformOffer,
  type PlatformSearchResult,
  type SearchHistoryEntry,
  type SearchRecommendation,
  type ShipmentRecord,
  type UserMemory,
  type WatchedOfferIndexItem,
} from '@shared/types';
import { filterAndEnrichSearchItems } from '@shared/searchFilter';
import { api } from './api';
import {
  clearExtCacheViaExtension,
  detectExtension,
  enrichSyncedSearchResult,
  fetchDetailViaExtension,
  fetchSkusViaExtension,
  getPlatformStatusViaExtension,
  openForegroundTabViaExtension,
  resetPlatformStatusViaExtension,
  searchViaExtension,
  searchViaDesktop,
  openPlatformLogin,
  isDesktopApp,
  collectOrdersViaDesktop,
  getPlatformLoginState,
  openOrderLoginViaDesktop,
  selectSkuViaExtension,
  setPassiveSyncViaExtension,
  subscribeExtEvents,
  syncOpenOrderTabsViaExtension,
  type ExtCacheStats,
  type ExtGovernanceState,
  type PassiveSyncEventPayload,
  type SearchResultSyncedPayload,
} from './extBridge';
import { SideNav, type AppPage } from './components/SideNav';
import { TopBar } from './components/TopBar';
import { WatchlistRail, type RailFilter } from './components/WatchlistRail';
import { LogisticsCard } from './components/LogisticsCard';
import { NetPriceMatrix } from './components/NetPriceMatrix';
import { OfferComparisonPanel } from './components/OfferComparisonPanel';
import { PriceHistoryChart } from './components/PriceHistoryChart';
import type { ImportPrefill } from './components/QuickImportModal';
import { Onboarding } from './components/Onboarding';
import { UpdatePrompt } from './components/UpdatePrompt';
import { formatYuan } from './components/PlatformBadge';

const LogisticsCenterView = lazy(() =>
  import('./components/LogisticsCenterView').then((m) => ({
    default: m.LogisticsCenterView,
  }))
);
const LiveSearchView = lazy(() =>
  import('./components/LiveSearchView').then((m) => ({
    default: m.LiveSearchView,
  }))
);
const AiAssistantDrawer = lazy(() =>
  import('./components/AiAssistantDrawer').then((m) => ({
    default: m.AiAssistantDrawer,
  }))
);
const QuickImportModal = lazy(() =>
  import('./components/QuickImportModal').then((m) => ({
    default: m.QuickImportModal,
  }))
);
const BookmarkletModal = lazy(() =>
  import('./components/BookmarkletModal').then((m) => ({
    default: m.BookmarkletModal,
  }))
);
const AlertsDrawer = lazy(() =>
  import('./components/AlertsDrawer').then((m) => ({
    default: m.AlertsDrawer,
  }))
);
const SettingsDrawer = lazy(() =>
  import('./components/SettingsDrawer').then((m) => ({
    default: m.SettingsDrawer,
  }))
);

function decodeBookmarkletPayload(b64: string): ImportPrefill | null {
  try {
    const json = decodeURIComponent(escape(atob(b64)));
    const data = JSON.parse(json) as Record<string, unknown>;
    return {
      platform: typeof data.platform === 'string' ? (data.platform as Platform) : 'other',
      title: typeof data.title === 'string' ? data.title : '',
      price: typeof data.price === 'number' ? data.price : null,
      url: typeof data.url === 'string' ? data.url : '',
      shopName: typeof data.shopName === 'string' ? data.shopName : '',
      skuLabel: typeof data.skuLabel === 'string' ? data.skuLabel : '',
      imageUrl: typeof data.imageUrl === 'string' ? data.imageUrl : '',
      source: 'bookmarklet',
    };
  } catch {
    return null;
  }
}

export function App() {
  const [groups, setGroups] = useState<GroupSummary[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const [detail, setDetail] = useState<GroupDetail | null>(null);
  const [sortBy, setSortBy] = useState<'netPrice' | 'unitPrice'>('netPrice');
  const sortByRef = useRef<'netPrice' | 'unitPrice'>(sortBy);
  sortByRef.current = sortBy;
  const [filter, setFilter] = useState<RailFilter>('watching');
  const [stalledThresholdHours, setStalledThresholdHours] = useState<number>(48);
  const [shipments, setShipments] = useState<ShipmentRecord[]>([]);

  const [alerts, setAlerts] = useState<AlertRecord[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);

  const [purchasedPriceInput, setPurchasedPriceInput] = useState('');
  const [purchasedPlatformInput, setPurchasedPlatformInput] = useState<Platform>('jd');
  const [checkingPrices, setCheckingPrices] = useState(false);
  const [bannerNotice, setBannerNotice] = useState<string | null>(null);

  // Extension & Live Search state
  const [extensionReady, setExtensionReady] = useState(false);
  const [extPlatformStatus, setExtPlatformStatus] = useState<PlatformHealthMap | null>(null);
  const [passiveSyncEnabled, setPassiveSyncEnabled] = useState(true);
  const [extCacheStats, setExtCacheStats] = useState<ExtCacheStats | null>(null);
  const [activePage, setActivePage] = useState<AppPage>('ledger');
  const activePageRef = useRef<AppPage>(activePage);
  activePageRef.current = activePage;
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('pl_sidebar_collapsed') === '1';
    } catch {
      return false;
    }
  });
  const [quickAskRequest, setQuickAskRequest] = useState<{
    groupId: string;
    seq: number;
    prompt?: string;
  } | null>(null);
  const handleConsumeQuickAsk = useCallback(() => setQuickAskRequest(null), []);
  const [liveKeyword, setLiveKeyword] = useState('');
  const liveKeywordRef = useRef(liveKeyword);
  liveKeywordRef.current = liveKeyword;
  const [liveResults, setLiveResults] = useState<PlatformSearchResult[]>([]);
  const [liveSearching, setLiveSearching] = useState(false);
  const [loadingPlatforms, setLoadingPlatforms] = useState<Platform[]>([]);
  const [liveElapsedMs, setLiveElapsedMs] = useState<number | null>(null);
  const [liveCacheInfo, setLiveCacheInfo] = useState<{
    fromCache: boolean;
    updatedAt: string;
  } | null>(null);
  const [liveExtNotice, setLiveExtNotice] = useState<string | null>(null);
  const searchSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const skuPrefetchInFlightRef = useRef<Set<string>>(new Set());
  const [prefetchingSkuOfferIds, setPrefetchingSkuOfferIds] = useState<string[]>([]);
  const [searchHistory, setSearchHistory] = useState<SearchHistoryEntry[]>([]);
  const [recommendations, setRecommendations] = useState<SearchRecommendation[]>([]);
  const [watchedOfferIndex, setWatchedOfferIndex] = useState<WatchedOfferIndexItem[]>([]);
  const [userMemories, setUserMemories] = useState<UserMemory[]>([]);
  const [modelFilter, setModelFilter] = useState<string>('__ALL__');
  const [notesOpen, setNotesOpen] = useState(false);
  const [notesDraft, setNotesDraft] = useState('');
  const [savingNotes, setSavingNotes] = useState(false);
  const [headerMenuOpen, setHeaderMenuOpen] = useState(false);
  const headerMenuRef = useRef<HTMLDivElement | null>(null);
  const [backfillingImages, setBackfillingImages] = useState(false);

  // Quick Import Modal
  const [importOpen, setImportOpen] = useState(false);
  const [importPrefill, setImportPrefill] = useState<ImportPrefill | null>(null);

  const refreshAlerts = useCallback(async () => {
    const res = await api.listAlerts();
    setAlerts(res.alerts);
    setUnreadCount(res.unreadCount);
  }, []);

  const refreshShipments = useCallback(async () => {
    const res = await api.listShipments().catch(() => ({ shipments: [] as ShipmentRecord[] }));
    setShipments(res.shipments);
  }, []);

  const refreshGroups = useCallback(async (preferId?: string | null) => {
    const [res, idxRes] = await Promise.all([
      api.listGroups(),
      api.getWatchedOfferIndex().catch(() => ({ items: [] as WatchedOfferIndexItem[] })),
    ]);
    setGroups(res.groups);
    setWatchedOfferIndex(idxRes.items);
    setSelectedId((prev) => {
      if (preferId && res.groups.some((g) => g.id === preferId)) return preferId;
      if (prev && res.groups.some((g) => g.id === prev)) return prev;
      return (
        res.groups.find((g) => g.status === 'watching')?.id ??
        res.groups.find((g) => g.status !== 'archived')?.id ??
        res.groups[0]?.id ??
        null
      );
    });
  }, []);

  const refreshMemories = useCallback(async () => {
    const memRes = await api.listUserMemories().catch(() => ({ memories: [] as UserMemory[] }));
    setUserMemories(memRes.memories);
  }, []);

  const refreshHistory = useCallback(async () => {
    const [histRes, recRes] = await Promise.all([
      api.getSearchHistory(),
      api.getSearchRecommendations(),
    ]);
    setSearchHistory(histRes.history);
    setRecommendations(recRes.recommendations);
  }, []);

  const loadDetail = useCallback(async (id: string, sort: 'netPrice' | 'unitPrice') => {
    const seq = ++detailSeqRef.current;
    const d = await api.getGroupDetail(id, sort);
    if (detailSeqRef.current !== seq || selectedIdRef.current !== id) return;
    setDetail(d);
    setNotesDraft(d.group.notes || '');
    setPurchasedPriceInput(
      d.group.purchasedPrice !== null
        ? String(d.group.purchasedPrice)
        : d.offers[0]
          ? String(d.offers[0].breakdown.netPrice)
          : ''
    );
    setPurchasedPlatformInput(
      d.group.purchasedPlatform ?? d.offers[0]?.platform ?? 'jd'
    );
  }, []);

  useEffect(() => {
    setModelFilter('__ALL__');
    setNotesOpen(false);
    setHeaderMenuOpen(false);
  }, [selectedId]);

  useEffect(() => {
    if (!headerMenuOpen) return;
    const onDocDown = (e: MouseEvent) => {
      if (headerMenuRef.current && !headerMenuRef.current.contains(e.target as Node)) {
        setHeaderMenuOpen(false);
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setHeaderMenuOpen(false);
    };
    document.addEventListener('mousedown', onDocDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('mousedown', onDocDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [headerMenuOpen]);

  useEffect(() => {
    if (!bannerNotice) return;
    const delayMs =
      bannerNotice.length > 42 || /失败|错误|受限|请先/.test(bannerNotice)
        ? 5500
        : 3500;
    const timer = setTimeout(() => {
      setBannerNotice(null);
    }, delayMs);
    return () => clearTimeout(timer);
  }, [bannerNotice]);

  const didMountPageEffectRef = useRef(false);
  useEffect(() => {
    if (!didMountPageEffectRef.current) {
      didMountPageEffectRef.current = true;
      return;
    }
    if (activePage === 'ledger') {
      void refreshMemories();
    }
    if (activePage === 'logistics') {
      void refreshShipments();
    }
    if (activePage !== 'settings') {
      void api
        .getSettings()
        .then((res) => setStalledThresholdHours(res.settings.logisticsStalledHours || 48))
        .catch(() => {});
    }
  }, [activePage, refreshMemories, refreshShipments]);

  useEffect(() => {
    void refreshGroups();
    void refreshAlerts();
    const secondaryTimer = setTimeout(() => {
      void refreshShipments();
      void refreshHistory();
      void refreshMemories();
      void api
        .getSettings()
        .then((res) => setStalledThresholdHours(res.settings.logisticsStalledHours || 48))
        .catch(() => {});
    }, 350);

    void detectExtension().then((ready) => {
      setExtensionReady(ready);
      if (ready) {
        void getPlatformStatusViaExtension().then((st) => {
          if (st) {
            setExtPlatformStatus(st.platforms);
            setPassiveSyncEnabled(st.passiveSyncEnabled);
            setExtCacheStats(st.cacheStats);
          }
        });
      }
    });

    const onReadyMsg = (ev: MessageEvent) => {
      if (ev.data?.channel === 'PRICE_LEDGER_EXT_READY') {
        setExtensionReady(true);
        void getPlatformStatusViaExtension().then((st) => {
          if (st) {
            setExtPlatformStatus(st.platforms);
            setPassiveSyncEnabled(st.passiveSyncEnabled);
            setExtCacheStats(st.cacheStats);
          }
        });
      }
    };
    window.addEventListener('message', onReadyMsg);

    const unsubscribeExt = subscribeExtEvents((eventName, payload) => {
      if (eventName === 'PLATFORM_STATUS_CHANGED' && payload) {
        const st = payload as ExtGovernanceState;
        if (st.platforms) setExtPlatformStatus(st.platforms);
        if (typeof st.passiveSyncEnabled === 'boolean') {
          setPassiveSyncEnabled(st.passiveSyncEnabled);
        }
        if (st.cacheStats) setExtCacheStats(st.cacheStats);
      } else if (eventName === 'PASSIVE_SYNC_EVENT' && payload) {
        const ev = payload as PassiveSyncEventPayload;
        void refreshGroups(selectedIdRef.current);
        void refreshAlerts();
        if (ev.type === 'logistics_updated') {
          void refreshShipments();
          const hit = ev.updatedGroups?.some((u) => u.groupId === selectedIdRef.current);
          if (hit && selectedIdRef.current) {
            void loadDetail(selectedIdRef.current, sortByRef.current);
          }
          const summary = (ev.updatedGroups ?? [])
            .map((u) => {
              const track = u.trackingNo
                ? `（${u.carrierName ? `${u.carrierName} ` : ''}${u.trackingNo}）`
                : '';
              return `「${u.groupName}」${track}`;
            })
            .join('、');
          setBannerNotice(
            `订单页自动同步：已更新 ${ev.matchedCount ?? 1} 条物流进度${summary ? `：${summary}` : ''}。`
          );
          return;
        }
        if (selectedIdRef.current && ev.groupId === selectedIdRef.current) {
          void loadDetail(ev.groupId, sortByRef.current);
        }
        if (ev.type === 'switched') {
          setBannerNotice(
            `已切换「${ev.groupName || ev.title || ''}」盯盘型号为「${ev.skuLabel || '新规格'}」（¥${ev.price ?? '-'}）`
          );
          return;
        }
        if (ev.type === 'created_variant') {
          setBannerNotice(
            `已将新规格「${ev.skuLabel || '新规格'}」（¥${ev.price ?? '-'}）另存到「${ev.groupName || ''}」对比账本`
          );
          return;
        }
        const diffText =
          typeof ev.priceDiff === 'number' && ev.priceDiff < -0.01
            ? `，降价 ¥${Math.abs(ev.priceDiff)}`
            : typeof ev.priceDiff === 'number' && ev.priceDiff > 0.01
              ? `，涨价 ¥${ev.priceDiff}`
              : '';
        setBannerNotice(
          `浏览自动同步：「${ev.groupName || ev.title || ''}」最新价 ¥${ev.price ?? '-'}${diffText}（已更新账本）`
        );
      } else if (eventName === 'SEARCH_RESULT_SYNCED' && payload) {
        const ev = payload as SearchResultSyncedPayload;
        const syncedKw = (ev.keyword || '').trim();
        const currentKw = liveKeywordRef.current.trim();
        const kwMatched =
          Boolean(syncedKw) &&
          ((Boolean(currentKw) && syncedKw.toLowerCase() === currentKw.toLowerCase()) ||
            (!currentKw && activePageRef.current === 'search'));
        if (!kwMatched || !ev.result) return;
        if (!currentKw) {
          setLiveKeyword(syncedKw);
        }
        const enriched = enrichSyncedSearchResult(syncedKw, ev.result);
        setLiveResults((prev) => {
          const merged = mergePlatformResults(prev, [enriched]);
          void api.saveSearchCache({
            keyword: currentKw || syncedKw,
            engine: 'extension',
            results: merged,
            elapsedMs: 0,
          });
          return merged;
        });
        setLoadingPlatforms((prev) => {
          const rest = prev.filter((p) => p !== ev.platform);
          if (rest.length === 0) setLiveSearching(false);
          return rest;
        });
        setLiveExtNotice(null);
        setBannerNotice(
          `已从前台页面同步${PLATFORM_LABELS[ev.platform] ?? ev.platform} ${enriched.items.length} 条结果（0 额外后台请求）`
        );
      }
    });

    const params = new URLSearchParams(window.location.search);
    const importB64 = params.get('import');
    if (importB64) {
      const decoded = decodeBookmarkletPayload(importB64);
      if (decoded) {
        setImportPrefill(decoded);
        setImportOpen(true);
      }
      window.history.replaceState({}, '', window.location.pathname);
    }

    return () => {
      clearTimeout(secondaryTimer);
      window.removeEventListener('message', onReadyMsg);
      unsubscribeExt();
    };
  }, [refreshGroups, refreshAlerts, refreshShipments, refreshHistory, refreshMemories, loadDetail]);

  useEffect(() => {
    if (!selectedId) {
      detailSeqRef.current++;
      setDetail(null);
      return;
    }
    void loadDetail(selectedId, sortBy);
  }, [selectedId, sortBy, loadDetail]);

  const mergePlatformResults = (
    base: PlatformSearchResult[],
    incoming: PlatformSearchResult[]
  ): PlatformSearchResult[] => {
    const next = [...base];
    for (const item of incoming) {
      const idx = next.findIndex(
        (r) => r.platform === item.platform || (item.platform === 'taobao' && r.platform === 'tmall')
      );
      if (idx >= 0) next[idx] = item;
      else next.push(item);
    }
    return next;
  };

  const handleLiveSearch = async (
    keyword: string,
    forceRefresh = false
  ) => {
    const clean = keyword.trim();
    if (!clean) return;
    const seq = ++searchSeqRef.current;
    const platforms: Platform[] = ['jd', 'taobao', 'pdd'];

    setActivePage('search');
    setLiveKeyword(clean);
    setLiveCacheInfo(null);
    setLiveExtNotice(null);
    setLiveElapsedMs(null);
    const start = Date.now();

    try {
      let seededResults: PlatformSearchResult[] = [];
      let platformsToFetch: Platform[] = platforms;

      if (!forceRefresh) {
        const cacheRes = await api
          .getSearchCache(clean)
          .catch(() => ({ hit: false, cache: null }));
        if (searchSeqRef.current !== seq) return;

        if (cacheRes.hit && cacheRes.cache && cacheRes.cache.results.length > 0) {
          seededResults = cacheRes.cache.results;
          setLiveResults(seededResults);
          setLiveElapsedMs(cacheRes.cache.elapsedMs);
          setLiveCacheInfo({
            fromCache: true,
            updatedAt: cacheRes.cache.updatedAt,
          });

          const missing = platforms.filter((p) => {
            const hit = seededResults.find(
              (r) => r.platform === p || (p === 'taobao' && r.platform === 'tmall')
            );
            return !hit || hit.status !== 'ok' || hit.items.length === 0;
          });

          if (missing.length === 0) {
            setLiveSearching(false);
            setLoadingPlatforms([]);
            return;
          }
          platformsToFetch = missing;
        }
      }

      // 桌面端由主进程隐藏窗口采集，不依赖浏览器扩展，无需此项检查
      if (!extensionReady && !isDesktopApp()) {
        if (seededResults.length === 0) {
          setLiveResults([]);
        }
        setLiveExtNotice(
          '采集扩展尚未就绪。请先点击「浏览器扩展 · 去安装/启用」加载扩展，或刷新页面后重试。'
        );
        return;
      }

      if (seededResults.length === 0) {
        setLiveResults([]);
      }
      setLiveSearching(true);
      setLoadingPlatforms(platformsToFetch);

      let workingResults = [...seededResults];
      let anyOk = false;
      const extErrors: string[] = [];

      await Promise.all(
        platformsToFetch.map(async (plat) => {
          // 桌面端优先用主进程隐藏窗口采集（Electron 无 chrome.tabs.create）
          const deskRes = await searchViaDesktop(plat, clean).catch(() => ({
            ok: false as const,
            error: '桌面采集异常',
          }));
          if (searchSeqRef.current !== seq) return;

          if (deskRes.ok && deskRes.result) {
            const r = deskRes.result;
            const mappedStatus = (r.status === 'tmall' ? 'ok' : r.status) as PlatformSearchResult['status'];
            // 桌面采集拿到任何明确结论（有结果 / 需登录 / 空）都以其为准，
            // 不再回退到浏览器扩展，避免「拒绝来自非授信页面」这类无效报错。
            workingResults = mergePlatformResults(workingResults, [
              {
                platform: plat,
                status: mappedStatus,
                searchUrl: r.searchUrl,
                message: r.message,
                items: filterAndEnrichSearchItems(clean, r.items as never),
              },
            ]);
            setLiveResults(workingResults);
            if (mappedStatus === 'ok') anyOk = true;
            else if (r.message) extErrors.push(r.message);
            setLoadingPlatforms((prev) => prev.filter((p) => p !== plat));
            return;
          }

          // 桌面采集不可用（非桌面环境或通道异常）时才走浏览器扩展
          const extRes = await searchViaExtension(clean, [plat], forceRefresh);
          if (searchSeqRef.current !== seq) return;
          if (extRes.ok && extRes.results[0]) {
            anyOk = true;
            const platResult = extRes.results[0];
            workingResults = mergePlatformResults(workingResults, [platResult]);
            setLiveResults(workingResults);
          } else if (extRes.error) {
            extErrors.push(extRes.error);
          } else if (deskRes.error) {
            extErrors.push(deskRes.error);
          }
          setLoadingPlatforms((prev) => prev.filter((p) => p !== plat));
        })
      );

      if (searchSeqRef.current !== seq) return;
      if (anyOk) {
        const totalElapsed = Date.now() - start;
        const totalCount = workingResults.reduce((s, r) => s + r.items.length, 0);
        setLiveElapsedMs(totalElapsed);
        if (seededResults.length === 0) {
          setLiveCacheInfo(null);
        }
        if (workingResults.some((r) => r.status === 'ok' && r.items.length > 0)) {
          void api.saveSearchCache({
            keyword: clean,
            engine: 'extension',
            results: workingResults,
            elapsedMs: totalElapsed,
          });
        }
        void api.recordSearchHistory(clean, 'extension', totalCount).then(refreshHistory);
        return;
      }

      if (
        extErrors.some((e) => /context invalidated|扩展已重新加载|扩展响应超时/i.test(e))
      ) {
        setLiveExtNotice(
          '浏览器扩展刚刚更新或重载，当前页面桥接已断开。请点击右侧「刷新页面」恢复扩展连接后再搜。'
        );
        return;
      }

      // 桌面端采集已给出各平台结论（如需登录），错误信息已展示在对应平台卡里。
      // 「拒绝来自非授信页面的请求」属于扩展未配对产生的噪音，桌面端不再横幅提示。
      if (isDesktopApp()) {
        const meaningful = extErrors.find(
          (e) => !/拒绝来自非授信页面|扩展响应超时|未检测到/i.test(e)
        );
        if (meaningful) setLiveExtNotice(meaningful);
        return;
      }

      setLiveExtNotice(
        extErrors[0] || '未能从浏览器扩展获取搜索结果，请确认扩展已启用后重试。'
      );
    } catch (err) {
      if (searchSeqRef.current === seq) {
        setLiveExtNotice(
          `搜索请求异常：${err instanceof Error ? err.message : '请求失败'}。请确认扩展状态后重试。`
        );
      }
    } finally {
      if (searchSeqRef.current === seq) {
        setLiveSearching(false);
        setLoadingPlatforms([]);
      }
    }
  };

  /** 桌面端：弹平台登录窗口，登录成功后自动重搜当前关键词 */
  const handleLoginAndRetry = async (platform: Platform) => {
    const clean = liveKeyword.trim();
    if (!clean) return;
    const res = await openPlatformLogin(platform, clean);
    if (!res.ok) {
      setLiveExtNotice(res.error || '无法打开登录窗口');
      return;
    }
    if (!res.loggedIn) {
      setLiveExtNotice('登录窗口已关闭，未检测到登录完成。可再次点击「登录后自动重试」。');
      return;
    }
    await handleLiveSearch(clean, true);
  };

  const handleRetryPlatform = async (platform: Platform, resetGateFirst = false) => {
    const clean = liveKeyword.trim();
    if (!clean) return;
    if (!extensionReady) {
      // 桌面端内置采集不依赖浏览器扩展，直接重搜
      if ((window as unknown as { plDesktop?: { isDesktop?: boolean } }).plDesktop?.isDesktop) {
        await handleLiveSearch(clean, true);
        return;
      }
      setLiveExtNotice('未检测到浏览器扩展，请先加载并启用扩展后再重试。');
      return;
    }
    const seq = searchSeqRef.current;

    setLiveSearching(true);
    setLoadingPlatforms((prev) => Array.from(new Set([...prev, platform])));

    try {
      if (resetGateFirst) {
        const gateKey = platform === 'tmall' ? 'taobao' : platform;
        if (gateKey === 'jd' || gateKey === 'taobao' || gateKey === 'pdd') {
          const st = await resetPlatformStatusViaExtension(gateKey);
          if (st) {
            setExtPlatformStatus(st.platforms);
            setPassiveSyncEnabled(st.passiveSyncEnabled);
            setExtCacheStats(st.cacheStats);
          }
        }
      }

      let newResult: PlatformSearchResult | null = null;
      const extRes = await searchViaExtension(clean, [platform], true);
      if (extRes.ok && extRes.results[0]) {
        newResult = extRes.results[0];
      } else if (
        extRes.error &&
        /context invalidated|扩展已重新加载|扩展响应超时/i.test(extRes.error)
      ) {
        setLiveExtNotice(
          '浏览器扩展刚刚更新或重载，当前页面桥接已断开。请点击右侧「刷新页面」恢复扩展连接后再重试。'
        );
        return;
      } else if (extRes.error) {
        setLiveExtNotice(extRes.error);
      }
      if (searchSeqRef.current !== seq || !newResult) return;

      setLiveResults((prev) => {
        const merged = mergePlatformResults(prev, [newResult!]);
        if (merged.some((r) => r.status === 'ok' && r.items.length > 0)) {
          void api.saveSearchCache({
            keyword: clean,
            engine: 'extension',
            results: merged,
            elapsedMs: liveElapsedMs ?? 0,
          });
        }
        return merged;
      });
      setLiveCacheInfo(null);
    } catch (err) {
      if (searchSeqRef.current === seq) {
        setLiveExtNotice(
          `平台重试异常：${err instanceof Error ? err.message : '请求失败'}`
        );
      }
    } finally {
      if (searchSeqRef.current === seq) {
        setLoadingPlatforms((prev) => {
          const rest = prev.filter((p) => p !== platform);
          if (rest.length === 0) setLiveSearching(false);
          return rest;
        });
      }
    }
  };

  const prefetchOfferSkusInBackground = useCallback(
    async (
      targets: Array<{
        offerId: string;
        groupId: string;
        url: string;
        hasSkuLabel?: boolean;
      }>
    ) => {
      if (!extensionReady || targets.length === 0) return;
      const freshTargets = targets.filter(
        (t) => Boolean(t.url) && !skuPrefetchInFlightRef.current.has(t.offerId)
      );
      if (freshTargets.length === 0) return;

      for (const t of freshTargets) skuPrefetchInFlightRef.current.add(t.offerId);
      setPrefetchingSkuOfferIds((prev) => [
        ...new Set([...prev, ...freshTargets.map((t) => t.offerId)]),
      ]);

      try {
        for (const target of freshTargets) {
          try {
            const res = await fetchSkusViaExtension(target.url, { source: 'prefetch' });
            if (res.ok && (res.groups.length > 0 || res.options.length > 0)) {
              const updated = await api.updateOffer(target.offerId, {
                skuGroups: res.groups,
                skuOptions: res.options,
                ...(res.selectedLabel && !target.hasSkuLabel
                  ? { skuLabel: res.selectedLabel }
                  : {}),
              });
              if (selectedIdRef.current === target.groupId) {
                setDetail(updated.detail);
              }
            }
          } catch {
            // Silent background failure; user can retry inside「选型号」
          }
        }
      } finally {
        for (const t of freshTargets) skuPrefetchInFlightRef.current.delete(t.offerId);
        setPrefetchingSkuOfferIds((prev) =>
          prev.filter((id) => !freshTargets.some((t) => t.offerId === id))
        );
      }
    },
    [extensionReady]
  );

  const handleMergeItems = async ({
    items,
    targetGroupId,
    newGroupName,
    syncDetail,
  }: {
    items: LiveSearchItem[];
    targetGroupId: string | null;
    newGroupName: string;
    syncDetail: boolean;
  }) => {
    let gid = targetGroupId;
    if (!gid) {
      const created = await api.createGroup({ name: newGroupName });
      gid = created.group.id;
    }

    const offerIdsToSync: Array<{ offerId: string; url: string }> = [];
    const skuPrefetchTargets: Array<{
      offerId: string;
      groupId: string;
      url: string;
      hasSkuLabel?: boolean;
    }> = [];

    for (const item of items) {
      let price = item.price;
      let title = item.title;
      let shopName = item.shopName;
      let skuLabel: string | undefined;
      let skuGroups: OfferSkuGroup[] | undefined;
      let skuOptions: OfferSkuOption[] | undefined;

      if (syncDetail && extensionReady && item.url) {
        const d = await fetchDetailViaExtension(item.url);
        if (d.ok) {
          if (d.price && d.price > 0) price = d.price;
          if (d.title) title = d.title;
          if (d.shopName) shopName = d.shopName;
          if (d.skuLabel) skuLabel = d.skuLabel;
          if (d.skuGroups && d.skuGroups.length > 0) skuGroups = d.skuGroups;
          if (d.skuOptions && d.skuOptions.length > 0) skuOptions = d.skuOptions;
        }
      }

      const ingested = await api.ingestOffer({
        groupId: gid,
        platform: item.platform,
        shopName,
        title,
        url: item.url,
        ...(skuLabel ? { skuLabel } : {}),
        ...(skuGroups ? { skuGroups } : {}),
        ...(skuOptions ? { skuOptions } : {}),
        specQty: item.specQty,
        specUnit: item.specUnit,
        listPrice: price,
        isOfficial: item.isOfficial,
        imageUrl: item.imageUrl,
        source: 'extension',
      });

      if (syncDetail && !extensionReady && item.url) {
        offerIdsToSync.push({ offerId: ingested.offer.id, url: item.url });
      }
      if (
        extensionReady &&
        item.url &&
        (ingested.offer.skuGroups?.length ?? 0) === 0 &&
        (ingested.offer.skuOptions?.length ?? 0) === 0
      ) {
        skuPrefetchTargets.push({
          offerId: ingested.offer.id,
          groupId: gid,
          url: item.url,
          hasSkuLabel: Boolean(ingested.offer.skuLabel),
        });
      }
    }

    for (const entry of offerIdsToSync) {
      await api.refreshOfferDetail(entry.offerId).catch(() => {});
    }

    await refreshGroups(gid);
    selectedIdRef.current = gid;
    setSelectedId(gid);
    await loadDetail(gid, sortBy);
    await refreshAlerts();
    setActivePage('ledger');
    if (skuPrefetchTargets.length > 0) {
      setBannerNotice(
        `已合并 ${items.length} 个平台商品到比价账本，正在后台同步可选型号（点击「选型号」可直接使用）。`
      );
      void prefetchOfferSkusInBackground(skuPrefetchTargets);
    } else {
      setBannerNotice(`已合并 ${items.length} 个平台商品到比价账本。`);
    }
  };

  const handleUpdateGroupTargetPrice = async (groupId: string, nextVal: number | null) => {
    if (nextVal !== null && (!Number.isFinite(nextVal) || nextVal <= 0)) return;
    const res = await api.updateGroup(groupId, { targetPrice: nextVal });
    if (selectedIdRef.current === groupId) {
      setDetail(res.detail);
    }
    await refreshGroups(selectedIdRef.current);
    await refreshAlerts();
    setBannerNotice(
      nextVal !== null
        ? `已将「${res.detail.group.name}」心理目标价设为 ¥${nextVal}`
        : `已清除「${res.detail.group.name}」的心理目标价`
    );
  };

  const handleMarkPurchased = async (
    days: number | null,
    override?: { price: number; platform: Platform }
  ) => {
    if (!detail) return;
    const paid = override ? override.price : Number(purchasedPriceInput);
    const validPaid = Number.isFinite(paid) && paid > 0 ? paid : null;
    const effectivePlatform = override ? override.platform : purchasedPlatformInput;
    if (days !== null && validPaid === null) {
      setBannerNotice('开启价保前请先填写有效的入手实付价格');
      return;
    }
    if (override) {
      setPurchasedPriceInput(validPaid !== null ? String(validPaid) : '');
      setPurchasedPlatformInput(effectivePlatform);
    }
    const now = new Date();
    const until =
      days !== null ? new Date(now.getTime() + days * 86400_000).toISOString() : null;
    const res = await api.updateGroup(detail.group.id, {
      status: 'purchased',
      purchasedPrice: validPaid,
      purchasedPlatform: effectivePlatform,
      purchasedAt: detail.group.purchasedAt ?? now.toISOString(),
      priceProtectUntil: until,
    });
    setDetail(res.detail);
    setFilter('purchased');
    await refreshGroups(detail.group.id);
    await refreshAlerts();
    setBannerNotice(
      days !== null
        ? `已开启 ${days} 天价保盯盘（实付价 ¥${validPaid}）。`
        : validPaid !== null
          ? `已标记为「已购买」（实付价 ¥${validPaid}），可在下方直接补开价保或填写运单。`
          : '已标记为「已购买」，可在下方填写实付价、价保或物流单号。'
    );
  };

  const handleSavePurchasedMeta = async (nextPlatform?: Platform) => {
    if (!detail || detail.group.status !== 'purchased') return;
    const raw = purchasedPriceInput.trim();
    const paid = raw === '' ? null : Number(raw);
    if (paid !== null && (!Number.isFinite(paid) || paid <= 0)) {
      setPurchasedPriceInput(
        detail.group.purchasedPrice !== null ? String(detail.group.purchasedPrice) : ''
      );
      return;
    }
    const plat = nextPlatform ?? purchasedPlatformInput;
    if (
      paid === detail.group.purchasedPrice &&
      plat === detail.group.purchasedPlatform
    ) {
      return;
    }
    const res = await api.updateGroup(detail.group.id, {
      purchasedPrice: paid,
      purchasedPlatform: plat,
    });
    setDetail(res.detail);
    await refreshGroups(detail.group.id);
    await refreshAlerts();
  };

  const handleUpdatePurchasedPrice = async (groupId: string, price: number | null) => {
    const res = await api.updateGroup(groupId, { purchasedPrice: price });
    if (selectedIdRef.current === groupId) {
      setDetail(res.detail);
      setPurchasedPriceInput(price !== null ? String(price) : '');
    }
    await refreshGroups(selectedIdRef.current);
    await refreshAlerts();
    setBannerNotice(
      price !== null
        ? `已更新「${res.detail.group.name}」实付价为 ${formatYuan(price)}（价保差额已重算）。`
        : `已清空「${res.detail.group.name}」实付价。`
    );
  };

  const handleDisablePriceProtect = async () => {
    if (!detail) return;
    const res = await api.updateGroup(detail.group.id, {
      status: 'watching',
      purchasedPrice: null,
      purchasedPlatform: null,
      purchasedAt: null,
      priceProtectUntil: null,
    });
    setDetail(res.detail);
    setFilter('watching');
    await refreshGroups(detail.group.id);
    await refreshAlerts();
    setBannerNotice('已恢复为正常盯盘中状态。');
  };

  const handleSaveShipmentForGroup = async (
    groupId: string,
    payload: {
      platform: Platform;
      trackingNo: string;
      carrierCode: string;
      phoneLast4: string;
      orderUrl: string;
      status: LogisticsStatus;
      latestTrace?: string;
    }
  ) => {
    const res = await api.upsertShipment(groupId, {
      ...payload,
      source: 'manual',
    });
    if (selectedIdRef.current === groupId) {
      setDetail(res.detail);
    }
    await Promise.all([
      refreshGroups(selectedIdRef.current),
      refreshShipments(),
      refreshAlerts(),
    ]);
    setBannerNotice(
      res.alertsCreated.length > 0
        ? `已保存物流信息 · ${res.alertsCreated[0].title}`
        : '物流信息已保存。'
    );
  };

  const handleCreatePurchasedWithShipment = async (payload: {
    groupName: string;
    platform: Platform;
    purchasedPrice: number | null;
    trackingNo: string;
    carrierCode: string;
    phoneLast4: string;
    status: LogisticsStatus;
    latestTrace?: string;
    orderUrl?: string;
  }) => {
    const created = await api.createGroup({
      name: payload.groupName.trim().slice(0, 160),
    });
    const gid = created.group.id;
    await api.updateGroup(gid, {
      status: 'purchased',
      purchasedPrice: payload.purchasedPrice,
      purchasedPlatform: payload.platform,
      purchasedAt: created.group.purchasedAt ?? new Date().toISOString(),
      priceProtectUntil: null,
    });
    await api.upsertShipment(gid, {
      platform: payload.platform,
      trackingNo: payload.trackingNo,
      carrierCode: payload.carrierCode,
      phoneLast4: payload.phoneLast4,
      orderUrl: payload.orderUrl ?? '',
      status: payload.status,
      latestTrace: payload.latestTrace,
      source: 'manual',
    });
    await Promise.all([refreshGroups(gid), refreshShipments(), refreshAlerts()]);
    setBannerNotice(`已登记「${created.group.name}」并开始物流跟踪。`);
  };

  const formatSyncedGroupSummary = (
    updatedGroups: Array<{
      groupName: string;
      trackingNo?: string;
      carrierName?: string;
    }>
  ) =>
    updatedGroups
      .map((u) => {
        const track = u.trackingNo
          ? `（${u.carrierName ? `${u.carrierName} ` : ''}${u.trackingNo}）`
          : '';
        return `「${u.groupName}」${track}`;
      })
      .join('、');

  const handleSyncFromOpenOrderTabs = async () => {
    if (!extensionReady) {
      setBannerNotice('未检测到今日买浏览器扩展，请先加载/刷新扩展后再试。');
      return;
    }
    const syncRes = await syncOpenOrderTabsViaExtension();
    await Promise.all([refreshGroups(selectedIdRef.current), refreshShipments(), refreshAlerts()]);
    if (selectedIdRef.current) {
      await loadDetail(selectedIdRef.current, sortByRef.current);
    }
    if (!syncRes.ok) {
      setBannerNotice(syncRes.error || '扫描已打开订单页失败，请先刷新订单页。');
      return;
    }
    if (syncRes.matchedCount > 0) {
      const summary = formatSyncedGroupSummary(syncRes.updatedGroups);
      setBannerNotice(
        `已从已打开的订单/物流页自动同步 ${syncRes.matchedCount} 条包裹${summary ? `（${summary}）` : ''}。`
      );
    } else if (syncRes.openOrderTabCount === 0) {
      setBannerNotice(
        '未检测到已打开的京东/淘宝/拼多多订单或物流页，请先点击右侧「京东订单 / 淘宝订单 / 拼多多订单」并打开物流详情页。'
      );
    } else if (syncRes.sleepingTabCount > 0 && syncRes.scannedTabs === 0) {
      setBannerNotice(
        `检测到 ${syncRes.sleepingTabCount} 个订单/物流标签页处于浏览器休眠状态，请先切到「淘宝网 - 物流详情」等订单标签页激活一下，再点「同步已开订单页」。`
      );
    } else if (syncRes.sleepingTabCount > 0 && syncRes.scannedTabs > 0) {
      setBannerNotice(
        `已扫描 ${syncRes.scannedTabs} 个活跃订单页（另有 ${syncRes.sleepingTabCount} 个订单标签页处于休眠状态未读取），暂未匹配到新的物流进度；请切到「淘宝网 - 物流详情」激活后再同步。`
      );
    } else {
      setBannerNotice(
        `已扫描 ${syncRes.scannedTabs || syncRes.openOrderTabCount} 个订单页，暂未匹配到账本中的已购商品（请进入具体订单的「查看物流」详情页，或确认商品已标记为已购）。`
      );
    }
  };

  const handleRefreshShipmentForGroup = async (groupId: string) => {
    let extMatchedGroup = false;
    let extUpdatedGroups: Array<{
      groupId: string;
      groupName: string;
      trackingNo?: string;
      carrierName?: string;
    }> = [];
    if (extensionReady) {
      const syncRes = await syncOpenOrderTabsViaExtension();
      if (syncRes.ok && syncRes.matchedCount > 0) {
        extUpdatedGroups = syncRes.updatedGroups;
        extMatchedGroup = syncRes.updatedGroups.some((u) => u.groupId === groupId);
      }
    }

    const res = await api.refreshShipment(groupId);
    if (selectedIdRef.current === groupId) {
      setDetail(res.detail);
    }
    await Promise.all([
      refreshGroups(selectedIdRef.current),
      refreshShipments(),
      refreshAlerts(),
    ]);
    if (res.alertsCreated.length > 0) {
      setBannerNotice(res.alertsCreated[0].title);
    } else if (extMatchedGroup) {
      const summary = formatSyncedGroupSummary(
        extUpdatedGroups.filter((u) => u.groupId === groupId)
      );
      setBannerNotice(`已从浏览器订单/物流页同步最新进度${summary ? `：${summary}` : ''}。`);
    } else if (res.warning) {
      setBannerNotice(res.warning);
    } else {
      setBannerNotice(res.updated ? '已拉取最新物流轨迹。' : '当前物流暂无新轨迹。');
    }
  };

  const handleRefreshAllShipments = async () => {
    let extSyncRes: Awaited<ReturnType<typeof syncOpenOrderTabsViaExtension>> | null = null;
    let desktopSynced = 0;
    let desktopNeedsLogin: string[] = [];
    let desktopNoTarget = false;

    // 桌面端：主进程后台打开相关平台订单页采集（仅同步已有已购商品/运单的平台，或已登录平台，避免弹窗打扰）
    if (isDesktopApp()) {
      const normalizeSyncPlat = (p?: Platform | null): 'jd' | 'taobao' | 'pdd' | null => {
        if (p === 'jd') return 'jd';
        if (p === 'taobao' || p === 'tmall') return 'taobao';
        if (p === 'pdd') return 'pdd';
        return null;
      };
      const platSet = new Set<'jd' | 'taobao' | 'pdd'>();
      for (const g of groups) {
        if (g.status === 'purchased') {
          const np = normalizeSyncPlat(g.purchasedPlatform);
          if (np) platSet.add(np);
        }
      }
      for (const s of shipments) {
        const np = normalizeSyncPlat(s.platform);
        if (np) platSet.add(np);
      }
      let targetPlatforms = Array.from(platSet);
      if (targetPlatforms.length === 0) {
        const loginState = await getPlatformLoginState().catch(() => null);
        if (loginState) {
          targetPlatforms = (['jd', 'taobao', 'pdd'] as const).filter((p) => loginState[p]);
        }
      }

      if (targetPlatforms.length === 0) {
        desktopNoTarget = true;
      } else {
        const results = await collectOrdersViaDesktop(targetPlatforms).catch(() => null);
        if (results) {
          for (const r of results) {
            if (r.needsLogin) {
              desktopNeedsLogin.push(r.platform);
              continue;
            }
            if (r.orders && r.orders.length > 0) {
              const sync = await api.passiveLogisticsSync(r.platform, r.orders).catch(() => null);
              if (sync?.matchedCount) desktopSynced += sync.matchedCount;
            }
          }
        }
      }
    } else if (extensionReady) {
      extSyncRes = await syncOpenOrderTabsViaExtension();
    }

    const res = await api.refreshAllShipments();
    setShipments(res.shipments);
    await Promise.all([refreshGroups(selectedIdRef.current), refreshAlerts()]);
    if (selectedIdRef.current) {
      await loadDetail(selectedIdRef.current, sortByRef.current);
    }

    if (desktopSynced > 0) {
      setBannerNotice(`已从订单页同步 ${desktopSynced} 条物流进度。`);
    } else if (desktopNeedsLogin.length > 0) {
      const labels = desktopNeedsLogin
        .map((p) => PLATFORM_LABELS[p as 'jd'] ?? p)
        .join('、');
      setBannerNotice(`订单同步需要登录：${labels}。正在打开登录窗口…`);
      const loggedInPlatforms: Array<'jd' | 'taobao' | 'pdd'> = [];
      for (const p of desktopNeedsLogin) {
        const plat = p as 'jd' | 'taobao' | 'pdd';
        const r = await openOrderLoginViaDesktop(plat).catch(() => null);
        if (r?.loggedIn) loggedInPlatforms.push(plat);
      }
      if (loggedInPlatforms.length === 0) {
        setBannerNotice(`已关闭登录窗口，${labels} 的订单同步需登录后才能使用。`);
        return;
      }
      const retry = await collectOrdersViaDesktop(loggedInPlatforms).catch(() => null);
      let synced = 0;
      if (retry) {
        for (const r of retry) {
          if (!r.needsLogin && r.orders?.length) {
            const sync = await api.passiveLogisticsSync(r.platform, r.orders).catch(() => null);
            if (sync?.matchedCount) synced += sync.matchedCount;
          }
        }
      }
      const after = await api.refreshAllShipments();
      setShipments(after.shipments);
      await Promise.all([refreshGroups(selectedIdRef.current), refreshAlerts()]);
      setBannerNotice(
        synced > 0
          ? `登录完成，已同步 ${synced} 条物流进度。`
          : '登录完成，但暂未从订单页匹配到在途物流。'
      );
      return;
    } else if (res.alertsCreated.length > 0) {
      setBannerNotice(
        `已巡检 ${res.checkedCount} 个在途运单，新增 ${res.alertsCreated.length} 条物流提醒（如：${res.alertsCreated[0].title}）。`
      );
    } else if (extSyncRes && extSyncRes.ok && extSyncRes.matchedCount > 0) {
      const summary = formatSyncedGroupSummary(extSyncRes.updatedGroups);
      setBannerNotice(
        `已从已打开的订单/物流页同步 ${extSyncRes.matchedCount} 条物流进度${summary ? `（${summary}）` : ''}。`
      );
    } else if (res.checkedCount === 0) {
      setBannerNotice(
        desktopNoTarget
          ? '当前没有已购平台或已登录的订单通道，可先点击右侧「京东订单 / 淘宝订单 / 拼多多订单」登录一次后再同步。'
          : '当前没有需要查询的在途运单。'
      );
    } else if (res.warnings.length > 0 && res.updatedCount === 0) {
      setBannerNotice(res.warnings[0]);
    } else {
      setBannerNotice(
        `已完成 ${res.checkedCount} 个在途运单巡检，更新 ${res.updatedCount} 条轨迹。`
      );
    }
  };

  const handleDeleteShipmentForGroup = async (groupId: string) => {
    const res = await api.deleteShipment(groupId);
    if (selectedIdRef.current === groupId) {
      setDetail(res.detail);
    }
    await Promise.all([refreshGroups(selectedIdRef.current), refreshShipments()]);
    setBannerNotice('已清除物流跟踪记录。');
  };

  const jumpToGroupWithFilter = (gid: string) => {
    const target = groups.find((g) => g.id === gid);
    if (target) {
      if (target.status === 'purchased') setFilter('purchased');
      else if (target.status === 'archived') setFilter('archived');
      else setFilter('watching');
    }
    setActivePage('ledger');
    setSelectedId(gid);
  };

  const handleUpdateOffer = async (offerId: string, patch: Partial<PlatformOffer>) => {
    const res = await api.updateOffer(offerId, patch);
    setDetail(res.detail);
    await refreshGroups(res.detail.group.id);
    await refreshAlerts();
    if (res.alertsCreated.length > 0) {
      setBannerNotice(res.alertsCreated[0].title);
    }
  };

  const handleRefreshOffer = async (offerId: string) => {
    if (!detail) return;
    const offer = detail.offers.find((o) => o.id === offerId);
    if (!offer || !offer.url) return;

    if (extensionReady) {
      const ext = await fetchDetailViaExtension(offer.url, true);
      if (ext.ok && ext.price && ext.price > 0) {
        const cleanedExtTitle = ext.title ? sanitizeProductTitle(ext.title) : '';
        const nextTitle =
          cleanedExtTitle && !isGarbageProductTitle(cleanedExtTitle)
            ? cleanedExtTitle
            : offer.title;
        const cleanedExtShop = ext.shopName ? sanitizeShopName(ext.shopName) : '';
        const isCurrentShopGeneric =
          !offer.shopName ||
          /^(?:京东渠道|京东店铺|淘宝店铺|拼多多渠道|线上渠道)$/.test(offer.shopName) ||
          offer.shopName !== sanitizeShopName(offer.shopName);
        const isExtShopGeneric = /^(?:京东渠道|京东店铺|淘宝店铺|拼多多渠道|线上渠道)$/.test(
          cleanedExtShop
        );
        const nextShop =
          cleanedExtShop && (!isExtShopGeneric || isCurrentShopGeneric)
            ? cleanedExtShop
            : undefined;

        const res = await api.updateOffer(offerId, {
          listPrice: ext.price,
          title: nextTitle,
          ...(nextShop ? { shopName: nextShop } : {}),
          ...(ext.imageUrl ? { imageUrl: ext.imageUrl } : {}),
          ...(ext.skuGroups && ext.skuGroups.length > 0
            ? { skuGroups: ext.skuGroups }
            : {}),
          ...(ext.skuOptions && ext.skuOptions.length > 0
            ? { skuOptions: ext.skuOptions }
            : {}),
        });
        setDetail(res.detail);
        await refreshGroups(res.detail.group.id);
        await refreshAlerts();
        setBannerNotice(`已通过浏览器扩展精准刷新 ${PLATFORM_LABELS[offer.platform]} 标价：¥${ext.price}`);
        return;
      }
      if (ext.priceMasked || ext.fromCooldown || ext.blocked || ext.rateLimited || ext.needsLogin) {
        setBannerNotice(
          ext.error || `${PLATFORM_LABELS[offer.platform]} 当前处于风控冷却或需登录确认，已暂停自动请求。`
        );
        return;
      }
    }

    const res = await api.refreshOfferDetail(offerId);
    setDetail(res.detail);
    await refreshGroups(res.detail.group.id);
    await refreshAlerts();
    if (res.ok && res.price) {
      setBannerNotice(`已精准刷新 ${PLATFORM_LABELS[offer.platform]} 标价：¥${res.price}`);
    } else if (res.error) {
      setBannerNotice(res.error);
    }
  };

  const handleFetchOfferSkus = async (
    offerId: string
  ): Promise<{
    ok: boolean;
    groups?: OfferSkuGroup[];
    options?: OfferSkuOption[];
    error?: string;
  }> => {
    if (!detail) return { ok: false, error: '当前未选中商品组' };
    const offer = detail.offers.find((o) => o.id === offerId);
    if (!offer || !offer.url) {
      return { ok: false, error: '该报价暂无商品原链接，可先在「公式试算」补录链接或手动输入型号' };
    }
    if (!extensionReady) {
      return { ok: false, error: '需要安装并启用配套 Edge/Chrome 扩展才能读取详情页 SKU 型号' };
    }
    const res = await fetchSkusViaExtension(offer.url);
    if (!res.ok) {
      return { ok: false, error: res.error || '未能提取到可选型号' };
    }
    if (res.groups.length > 0 || res.options.length > 0) {
      const updated = await api.updateOffer(offerId, {
        skuGroups: res.groups,
        skuOptions: res.options,
        ...(res.selectedLabel && !offer.skuLabel ? { skuLabel: res.selectedLabel } : {}),
      });
      setDetail(updated.detail);
    }
    return { ok: true, groups: res.groups, options: res.options };
  };

  const handleSelectOfferSku = async (
    offerId: string,
    payload: {
      label: string;
      skuId?: string;
      price?: number | null;
      selections?: Array<{ groupName: string; value: string }>;
    }
  ) => {
    if (!detail) return;
    const offer = detail.offers.find((o) => o.id === offerId);
    if (!offer) return;

    let nextPrice = payload.price && payload.price > 0 ? payload.price : offer.listPrice;
    let nextTitle = offer.title;
    let nextUrl = offer.url;
    let resolvedLabel = payload.label;
    let selNoticeError = '';

    if (extensionReady && offer.url) {
      const sel = await selectSkuViaExtension({
        url: offer.url,
        platform: offer.platform,
        label: payload.label,
        skuId: payload.skuId,
        selections: payload.selections,
      });
      if (sel.ok) {
        if (sel.price && sel.price > 0) nextPrice = sel.price;
        if (sel.title && !isGarbageProductTitle(sel.title)) {
          nextTitle = sanitizeProductTitle(sel.title) || sel.title;
        }
        if (sel.url) nextUrl = sel.url;
        if (sel.label) resolvedLabel = sel.label;
      } else if (sel.error) {
        selNoticeError = sel.error;
      }
    }

    let nextGroups = offer.skuGroups;
    if (offer.skuGroups && offer.skuGroups.length > 0 && payload.selections && payload.selections.length > 0) {
      const selMap = new Map(payload.selections.map((s) => [s.groupName, s.value]));
      nextGroups = offer.skuGroups.map((g) => {
        const picked = selMap.get(g.name);
        if (!picked) return g;
        return {
          ...g,
          options: g.options.map((opt) => ({
            ...opt,
            selected: opt.value === picked,
          })),
        };
      });
    }

    const res = await api.updateOffer(offerId, {
      skuLabel: resolvedLabel,
      skuGroups: nextGroups,
      listPrice: nextPrice,
      title: nextTitle,
      url: nextUrl,
    });
    setDetail(res.detail);
    await refreshGroups(res.detail.group.id);
    await refreshAlerts();
    setBannerNotice(
      selNoticeError
        ? `已保存配置「${resolvedLabel}」（提示：${selNoticeError}）`
        : `已切换配置「${resolvedLabel}」，最新页面标价 ¥${nextPrice}。`
    );
  };

  const handleDeleteOffer = async (offerId: string) => {
    const res = await api.deleteOffer(offerId);
    setDetail(res.detail);
    await refreshGroups(res.detail.group.id);
  };

  const handleCheckGroup = async () => {
    if (!detail) return;
    const targetGroupId = detail.group.id;
    const targetOffers = detail.offers;
    setCheckingPrices(true);
    setBannerNotice(null);
    try {
      if (extensionReady) {
        const urlOffers = targetOffers.filter(
          (o) => Boolean(o.url && /^https?:\/\//i.test(o.url))
        );
        if (urlOffers.length === 0) {
          setBannerNotice('当前比价组内的报价均无商品链接，无法自动巡检。');
          return;
        }
        let checkedCount = 0;
        let updatedCount = 0;
        let skippedCount = 0;

        for (const offer of urlOffers) {
          checkedCount++;
          const ext = await fetchDetailViaExtension(offer.url, true);
          if (ext.ok && ext.price && ext.price > 0) {
            if (Math.abs(ext.price - offer.listPrice) >= 0.01) {
              const cleanedExtTitle = ext.title ? sanitizeProductTitle(ext.title) : '';
              const nextTitle =
                cleanedExtTitle && !isGarbageProductTitle(cleanedExtTitle)
                  ? cleanedExtTitle
                  : offer.title;
              await api.updateOffer(offer.id, {
                listPrice: ext.price,
                title: nextTitle,
                ...(ext.imageUrl ? { imageUrl: ext.imageUrl } : {}),
                lastCheckedAt: new Date().toISOString(),
              });
              updatedCount++;
            } else {
              await api.updateOffer(offer.id, {
                lastCheckedAt: new Date().toISOString(),
              });
            }
          } else if (ext.fromCooldown || ext.blocked || ext.rateLimited || ext.needsLogin) {
            skippedCount++;
          }
        }

        if (selectedIdRef.current === targetGroupId) {
          await loadDetail(targetGroupId, sortByRef.current);
        }
        await refreshGroups(selectedIdRef.current);
        await refreshAlerts();
        const skipNote = skippedCount > 0 ? `（跳过 ${skippedCount} 个冷却/需登录渠道）` : '';
        if (updatedCount > 0) {
          setBannerNotice(`已通过扩展巡检 ${checkedCount} 个渠道，更新 ${updatedCount} 条报价${skipNote}。`);
        } else {
          setBannerNotice(`已通过扩展核对 ${checkedCount} 个渠道，当前价格无变化${skipNote}。`);
        }
        return;
      }

      const res = await api.checkGroupPrices(targetGroupId);
      if (selectedIdRef.current === targetGroupId) {
        setDetail(res.detail);
      }
      await refreshGroups(selectedIdRef.current);
      await refreshAlerts();
      if (res.updatedCount > 0) {
        setBannerNotice(`已巡检 ${res.checkedCount} 个渠道，更新 ${res.updatedCount} 条报价。`);
      } else if (res.warnings.length > 0) {
        setBannerNotice(
          `已巡检 ${res.checkedCount} 个渠道：部分页面受登录墙限制，可在加载扩展后点击「立即巡检」或单行「精准刷新」。`
        );
      } else {
        setBannerNotice(`已核对 ${res.checkedCount} 个渠道，当前价格无变化。`);
      }
    } finally {
      setCheckingPrices(false);
    }
  };

  const handleUpdateSnapshot = async (snapshotId: string, netPrice: number) => {
    const res = await api.updateSnapshot(snapshotId, { netPrice });
    setDetail(res.detail);
    await refreshGroups(res.detail.group.id);
  };

  const handleDeleteSnapshot = async (snapshotId: string) => {
    const res = await api.deleteSnapshot(snapshotId);
    setDetail(res.detail);
    await refreshGroups(res.detail.group.id);
  };

  const handleDeleteGroupById = async (groupId: string, groupName?: string) => {
    const name = groupName || groups.find((g) => g.id === groupId)?.name || '该比价组';
    if (!confirm(`确定删除比价组「${name}」及其所有报价和历史价格吗？`)) {
      return;
    }
    await api.deleteGroup(groupId);
    if (selectedIdRef.current === groupId) {
      setDetail(null);
      await refreshGroups(null);
    } else {
      await refreshGroups(selectedIdRef.current);
    }
    await refreshAlerts();
    setBannerNotice(`已删除比价组「${name}」。`);
  };

  const handleToggleArchiveGroup = async () => {
    if (!detail) return;
    const isArchived = detail.group.status === 'archived';
    const restoreStatus = detail.group.purchasedPrice ? 'purchased' : 'watching';
    const nextStatus = isArchived ? restoreStatus : 'archived';
    const res = await api.updateGroup(detail.group.id, { status: nextStatus });
    setDetail(res.detail);
    if (isArchived) {
      setFilter(restoreStatus);
    }
    await refreshGroups(isArchived ? detail.group.id : null);
    setBannerNotice(
      isArchived
        ? `已将「${detail.group.name}」恢复到「${restoreStatus === 'purchased' ? '已购买' : '盯盘中'}」清单。`
        : `已归档「${detail.group.name}」，可随时在左侧「归档」标签页找回。`
    );
  };

  const handleSaveNotes = async () => {
    if (!detail) return;
    setSavingNotes(true);
    try {
      const res = await api.updateGroup(detail.group.id, { notes: notesDraft });
      setDetail(res.detail);
      setBannerNotice('选购笔记已保存。');
    } finally {
      setSavingNotes(false);
    }
  };

  const handleSaveAiConclusionToGroup = async (groupId: string, noteText: string) => {
    const existingDetail =
      detail?.group.id === groupId ? detail : await api.getGroupDetail(groupId, sortBy);
    const prevNotes = (existingDetail.group.notes || '').trim();
    const combined = (prevNotes ? `${prevNotes}\n\n${noteText}` : noteText).slice(0, 8000);
    const res = await api.updateGroup(groupId, { notes: combined });
    if (selectedIdRef.current === groupId) {
      setDetail(res.detail);
      setNotesDraft(res.detail.group.notes || '');
      setNotesOpen(true);
    }
    setBannerNotice(`已将 AI 结论存入「${res.detail.group.name}」的选购笔记。`);
  };

  const handleCreateGroupWithAiConclusion = async (
    groupName: string,
    noteText: string
  ): Promise<{ groupId: string; groupName: string }> => {
    const cleanName = groupName.trim().slice(0, 160);
    const created = await api.createGroup({
      name: cleanName,
      notes: noteText.slice(0, 8000),
    });
    if (created.merged) {
      await handleSaveAiConclusionToGroup(created.group.id, noteText);
    }
    await refreshGroups(created.group.id);
    if (!created.merged) {
      setBannerNotice(`已新建商品组「${created.group.name}」并存入 AI 选购笔记。`);
    }
    return { groupId: created.group.id, groupName: created.group.name };
  };

  const watchedOfferMap = useMemo(() => {
    const map = new Map<string, WatchedOfferIndexItem>();
    for (const item of watchedOfferIndex) {
      if (item.canonicalKey && !map.has(item.canonicalKey)) {
        map.set(item.canonicalKey, item);
      }
    }
    return map;
  }, [watchedOfferIndex]);

  const missingImageOffers = useMemo(() => {
    const missingGroupIds = new Set(
      groups.filter((g) => !g.imageUrl && g.status !== 'archived').map((g) => g.id)
    );
    return watchedOfferIndex.filter(
      (item) =>
        Boolean(item.url && /^https?:\/\//i.test(item.url)) &&
        (!item.imageUrl || missingGroupIds.has(item.groupId))
    );
  }, [groups, watchedOfferIndex]);

  const missingImageGroupCount = useMemo(() => {
    const ids = new Set(missingImageOffers.map((o) => o.groupId));
    return ids.size;
  }, [missingImageOffers]);

  const handleQuickAddSearchItem = async (item: LiveSearchItem) => {
    const targetName = liveKeyword.trim() || item.title.slice(0, 60);
    const matchedGroup = groups.find(
      (g) => g.status !== 'archived' && g.name.trim().toLowerCase() === targetName.toLowerCase()
    );
    const ingested = await api.ingestOffer({
      ...(matchedGroup ? { groupId: matchedGroup.id } : { groupName: targetName }),
      platform: item.platform,
      shopName: item.shopName,
      title: item.title,
      url: item.url,
      specQty: item.specQty,
      specUnit: item.specUnit,
      listPrice: item.price,
      isOfficial: item.isOfficial,
      imageUrl: item.imageUrl,
      source: 'extension',
    });
    await refreshGroups(ingested.group.id);
    if (selectedIdRef.current === ingested.group.id) {
      await loadDetail(ingested.group.id, sortBy);
    }
    await refreshAlerts();
    if (
      extensionReady &&
      item.url &&
      (ingested.offer.skuGroups?.length ?? 0) === 0 &&
      (ingested.offer.skuOptions?.length ?? 0) === 0
    ) {
      void prefetchOfferSkusInBackground([
        {
          offerId: ingested.offer.id,
          groupId: ingested.group.id,
          url: item.url,
          hasSkuLabel: Boolean(ingested.offer.skuLabel),
        },
      ]);
    }
  };

  const handleBackfillMissingImages = async () => {
    if (backfillingImages) return;
    if (!extensionReady) {
      setBannerNotice('请先在左侧「采集通道」安装并启用浏览器扩展，才能自动补抓商品封面图。');
      return;
    }
    if (missingImageOffers.length === 0) {
      setBannerNotice('当前所有带链接商品组均已有封面图。');
      return;
    }

    setBackfillingImages(true);
    let updatedCount = 0;
    let skippedCount = 0;

    try {
      for (const item of missingImageOffers) {
        const ext = await fetchDetailViaExtension(item.url, false);
        if (ext.ok && ext.imageUrl) {
          await api.updateOffer(item.offerId, {
            imageUrl: ext.imageUrl,
            ...(ext.price && ext.price > 0 ? { listPrice: ext.price } : {}),
            lastCheckedAt: new Date().toISOString(),
          });
          updatedCount++;
        } else if (ext.fromCooldown || ext.blocked || ext.rateLimited || ext.needsLogin) {
          skippedCount++;
        }
      }

      await refreshGroups(selectedIdRef.current);
      if (selectedIdRef.current) {
        await loadDetail(selectedIdRef.current, sortByRef.current);
      }
      const skipNote = skippedCount > 0 ? `（跳过 ${skippedCount} 个冷却/需登录通道）` : '';
      setBannerNotice(
        updatedCount > 0
          ? `补图完成：已为 ${updatedCount} 个渠道同步封面图${skipNote}。`
          : `本次未获取到新的商品封面图${skipNote}，可能部分商品页面需要登录后浏览一次。`
      );
    } finally {
      setBackfillingImages(false);
    }
  };

  const chartContext = useMemo(() => {
    if (!detail) return null;
    if (modelFilter === '__ALL__') {
      return {
        snapshots: detail.snapshots,
        health: detail.health,
        activeModelLabel: null as string | null,
      };
    }
    const matchingOffers = detail.offers.filter(
      (o) => ((o.skuLabel || '').trim() || '标准版') === modelFilter
    );
    const matchingIds = new Set(matchingOffers.map((o) => o.id));
    const filteredSnaps = detail.snapshots.filter((s) => matchingIds.has(s.offerId));
    const inStock = matchingOffers.filter((o) => o.inStock);
    const lowest =
      inStock.length > 0 ? Math.min(...inStock.map((o) => o.breakdown.netPrice)) : null;
    return {
      snapshots: filteredSnaps,
      health: analyzePriceHistory(filteredSnaps, lowest, detail.group.targetPrice),
      activeModelLabel: modelFilter,
    };
  }, [detail, modelFilter]);

  const toggleSidebarCollapsed = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('pl_sidebar_collapsed', next ? '1' : '0');
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
  };

  const inTransitShipments = useMemo(
    () => shipments.filter((s) => s.status !== 'delivered').length,
    [shipments]
  );
  const stalledShipments = useMemo(
    () =>
      groups.filter((g) => g.status === 'purchased' && g.shipmentStalled).length,
    [groups]
  );

  return (
    <div className="app-shell">
      <SideNav
        activePage={activePage}
        collapsed={sidebarCollapsed}
        groupCount={groups.filter((g) => g.status !== 'archived').length}
        unreadAlerts={unreadCount}
        inTransitShipments={inTransitShipments}
        stalledShipments={stalledShipments}
        extensionReady={extensionReady}
        platformStatus={extPlatformStatus}
        onSelectPage={(page) => {
          setBannerNotice(null);
          setActivePage(page);
        }}
        onToggleCollapse={toggleSidebarCollapsed}
      />

      <div className="app-main-col">
        <TopBar
          history={searchHistory}
          recommendations={recommendations}
          groups={groups}
          onQuickImport={(rawText) => {
            setImportPrefill({ rawText });
            setImportOpen(true);
          }}
          onLiveSearch={(kw) => void handleLiveSearch(kw)}
          onDeleteHistory={async (id) => {
            await api.deleteSearchHistory(id);
            await refreshHistory();
          }}
          onClearHistory={async () => {
            await api.clearSearchHistory();
            await refreshHistory();
          }}
          onSelectGroup={jumpToGroupWithFilter}
        />

        <div
          className={`app-page-body ${activePage === 'ai' || activePage === 'ledger' ? 'is-locked-scroll' : ''}`}
        >
          <Suspense fallback={null}>
            {activePage === 'search' && (
            <LiveSearchView
              keyword={liveKeyword}
              results={liveResults}
              searching={liveSearching}
              loadingPlatforms={loadingPlatforms}
              elapsedMs={liveElapsedMs}
              cacheInfo={liveCacheInfo}
              extNotice={liveExtNotice}
              extensionReady={extensionReady}
              platformStatus={extPlatformStatus}
              passiveSyncEnabled={passiveSyncEnabled}
              groups={groups}
              history={searchHistory}
              recommendations={recommendations}
              watchedOfferMap={watchedOfferMap}
              onSearch={(kw, force) => void handleLiveSearch(kw, force)}
              onRetryPlatform={(plat, resetGate) => void handleRetryPlatform(plat, resetGate)}
              onQuickAddItem={handleQuickAddSearchItem}
              onJumpToGroup={(gid) => {
                setActivePage('ledger');
                setSelectedId(gid);
              }}
              onResetPlatformStatus={async (plat) => {
                const st = await resetPlatformStatusViaExtension(plat);
                if (st) {
                  setExtPlatformStatus(st.platforms);
                  setPassiveSyncEnabled(st.passiveSyncEnabled);
                  setExtCacheStats(st.cacheStats);
                }
              }}
              onTogglePassiveSync={async (next) => {
                const st = await setPassiveSyncViaExtension(next);
                if (st) {
                  setExtPlatformStatus(st.platforms);
                  setPassiveSyncEnabled(st.passiveSyncEnabled);
                  setExtCacheStats(st.cacheStats);
                }
              }}
              onOpenPlatformTab={async (url) => {
                const ok = await openForegroundTabViaExtension(url);
                if (!ok) window.open(url, '_blank', 'noreferrer');
              }}
              onLoginAndRetry={handleLoginAndRetry}
              onBack={() => setActivePage('ledger')}
              onOpenExtensionGuide={() => setActivePage('extension')}
              onMergeItems={handleMergeItems}
            />
          )}

          {activePage === 'ledger' && (
            <div className="workspace">
              <WatchlistRail
                groups={groups}
                selectedId={selectedId}
                filter={filter}
                missingImageCount={extensionReady ? missingImageGroupCount : 0}
                backfillingImages={backfillingImages}
                onFilterChange={setFilter}
                onSelect={(id) => {
                  setBannerNotice(null);
                  setSelectedId(id);
                }}
                onCreateGroup={() => {
                  setImportPrefill({});
                  setImportOpen(true);
                }}
                onBackfillImages={() => void handleBackfillMissingImages()}
                onUpdateTargetPrice={handleUpdateGroupTargetPrice}
                onDeleteGroup={(g) => void handleDeleteGroupById(g.id, g.name)}
              />

              <main className="stage">
                {!detail ? (
                  <div className="panel empty-state">
                    <h2 style={{ margin: '0 0 8px', color: 'var(--ink-primary)' }}>
                      欢迎使用今日买
                    </h2>
                    <p style={{ margin: '0 0 16px' }}>
                      在顶部搜索框直接输入商品名称，即可一键把京东、淘宝/天猫、拼多多的商品并排展示比价；也可以粘贴商品链接、分享口令或购物车截图录入。
                    </p>
                    <button
                      type="button"
                      className="btn btn-primary"
                      onClick={() => {
                        setImportPrefill({});
                        setImportOpen(true);
                      }}
                    >
                      录入第一件商品
                    </button>
                  </div>
                ) : (
                  <>
                    {/* 已购买状态条（支持随时修改实付价/平台、补开价保或恢复盯盘） */}
                    {detail.group.status === 'purchased' && (
                      <div className="protect-strip">
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}>
                          <ShieldCheck size={15} color="var(--accent-deal)" />
                          <span>入手实付 ¥</span>
                          <input
                            type="number"
                            step="0.01"
                            placeholder="选填"
                            value={purchasedPriceInput}
                            onChange={(e) => setPurchasedPriceInput(e.target.value)}
                            onBlur={() => void handleSavePurchasedMeta()}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') e.currentTarget.blur();
                            }}
                            style={{
                              width: 80,
                              padding: '3px 6px',
                              border: '1px solid var(--border)',
                              borderRadius: 5,
                            }}
                          />
                          <select
                            value={purchasedPlatformInput}
                            onChange={(e) => {
                              const nextPlat = e.target.value as Platform;
                              setPurchasedPlatformInput(nextPlat);
                              void handleSavePurchasedMeta(nextPlat);
                            }}
                            style={{
                              padding: '3px 6px',
                              border: '1px solid var(--border)',
                              borderRadius: 5,
                            }}
                          >
                            <option value="jd">京东</option>
                            <option value="tmall">天猫</option>
                            <option value="taobao">淘宝</option>
                            <option value="pdd">拼多多</option>
                            <option value="other">其他</option>
                          </select>
                          {detail.group.purchasedAt && (
                            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                              {detail.group.purchasedAt.slice(0, 10)} 已购
                            </span>
                          )}
                          {detail.group.priceProtectUntil ? (
                            detail.priceProtect.isExpired ? (
                              <span className="pill pill-neutral">价保已到期</span>
                            ) : (
                              <span className="pill pill-neutral num">
                                价保剩余 {detail.priceProtect.daysLeft ?? '—'} 天
                              </span>
                            )
                          ) : (
                            <span className="pill pill-neutral">未开价保</span>
                          )}
                          {detail.priceProtect.claimableAmount && detail.priceProtect.claimableAmount > 0 ? (
                            <span className="pill pill-deal num">
                              可退差 {formatYuan(detail.priceProtect.claimableAmount)}
                            </span>
                          ) : null}
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          {!detail.group.priceProtectUntil &&
                            [7, 15, 30].map((d) => (
                              <button
                                key={d}
                                type="button"
                                className="btn btn-sm"
                                onClick={() => void handleMarkPurchased(d)}
                              >
                                {d}天价保
                              </button>
                            ))}
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void handleDisablePriceProtect()}
                          >
                            恢复盯盘
                          </button>
                        </div>
                      </div>
                    )}

                    {detail.group.status === 'purchased' && (
                      <LogisticsCard
                        key={detail.group.id}
                        groupId={detail.group.id}
                        groupName={detail.group.name}
                        purchasedPlatform={detail.group.purchasedPlatform}
                        shipment={detail.shipment}
                        stalledThresholdHours={stalledThresholdHours}
                        onSaveShipment={(payload) =>
                          handleSaveShipmentForGroup(detail.group.id, payload)
                        }
                        onRefreshShipment={() =>
                          handleRefreshShipmentForGroup(detail.group.id)
                        }
                        onDeleteShipment={() =>
                          handleDeleteShipmentForGroup(detail.group.id)
                        }
                        onOpenOrderSyncPage={async (url) => {
                          const ok = await openForegroundTabViaExtension(url);
                          if (!ok) window.open(url, '_blank', 'noreferrer');
                        }}
                      />
                    )}

                    {bannerNotice && (
                      <div
                        style={{
                          padding: '10px 14px',
                          borderRadius: 10,
                          background: 'var(--bg-surface)',
                          border: '1px solid var(--border-strong)',
                          fontSize: 13,
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 12,
                        }}
                      >
                        <span>{bannerNotice}</span>
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setBannerNotice(null)}
                        >
                          关闭
                        </button>
                      </div>
                    )}

                    <NetPriceMatrix
                      groupName={detail.group.name}
                      groupImageUrl={detail.group.imageUrl}
                      groupStatus={detail.group.status}
                      statusBadgeText={
                        detail.group.status === 'purchased'
                          ? detail.group.priceProtectUntil && !detail.priceProtect.isExpired
                            ? '已购买 · 价保中'
                            : '已购买'
                          : detail.group.status === 'archived'
                            ? '已归档'
                            : null
                      }
                      offers={detail.offers}
                      sortBy={sortBy}
                      extensionReady={extensionReady}
                      prefetchingSkuIds={prefetchingSkuOfferIds}
                      modelFilter={modelFilter}
                      userMemories={userMemories}
                      onModelFilterChange={setModelFilter}
                      onSortChange={setSortBy}
                      onUpdateOffer={handleUpdateOffer}
                      onRefreshOffer={handleRefreshOffer}
                      onDeleteOffer={handleDeleteOffer}
                      onMarkOfferPurchased={(offer) =>
                        void handleMarkPurchased(null, {
                          price: offer.breakdown.netPrice,
                          platform: offer.platform,
                        })
                      }
                      onSearchModel={(kw) => void handleLiveSearch(kw)}
                      onFetchOfferSkus={handleFetchOfferSkus}
                      onSelectOfferSku={handleSelectOfferSku}
                      onAddOfferClick={() => {
                        setImportPrefill({ targetGroupId: detail.group.id });
                        setImportOpen(true);
                      }}
                      headerExtraActions={
                        <>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setQuickAskRequest((prev) => ({
                                groupId: detail.group.id,
                                seq: (prev?.seq ?? 0) + 1,
                              }));
                              setActivePage('ai');
                            }}
                            title="带着当前商品组去 AI 选购助手深度分析"
                          >
                            <Bot size={13} color="var(--accent-deal)" />
                            问 AI
                          </button>

                          <div className="stage-more-wrap" ref={headerMenuRef}>
                            <button
                              type="button"
                              className="btn btn-sm btn-ghost"
                              aria-expanded={headerMenuOpen}
                              aria-label="更多商品组操作"
                              title="更多操作（刷新/合并/归档）"
                              onClick={() => setHeaderMenuOpen((v) => !v)}
                            >
                              <MoreHorizontal size={15} />
                            </button>
                            {headerMenuOpen && (
                              <div className="stage-more-menu" role="menu">
                                {detail.offers.length > 1 && (
                                  <button
                                    type="button"
                                    className="btn btn-sm btn-ghost"
                                    style={{ justifyContent: 'flex-start', width: '100%' }}
                                    disabled={checkingPrices}
                                    onClick={() => {
                                      setHeaderMenuOpen(false);
                                      void handleCheckGroup();
                                    }}
                                  >
                                    <RefreshCw size={14} color="var(--ink-muted)" />
                                    {checkingPrices ? '巡检中...' : '全部刷新价格'}
                                  </button>
                                )}
                                {detail.group.status === 'watching' &&
                                  detail.offers.length === 0 && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-ghost"
                                      style={{ justifyContent: 'flex-start', width: '100%' }}
                                      onClick={() => {
                                        setHeaderMenuOpen(false);
                                        void handleMarkPurchased(null);
                                      }}
                                    >
                                      <ShoppingBag size={14} color="var(--accent-deal)" />
                                      标记已购
                                    </button>
                                  )}
                                {groups.length > 1 && (
                                  <select
                                    className="btn btn-sm"
                                    style={{ width: '100%', textAlign: 'left' }}
                                    aria-label="合并到其他比价组"
                                    value=""
                                    onChange={async (e) => {
                                      const targetId = e.target.value;
                                      if (!targetId) return;
                                      setHeaderMenuOpen(false);
                                      const res = await api.mergeGroups(
                                        detail.group.id,
                                        targetId
                                      );
                                      setGroups(res.groups);
                                      setSelectedId(res.targetGroup.id);
                                      setDetail(res.detail);
                                      await refreshAlerts();
                                      setBannerNotice(
                                        `已合并到「${res.targetGroup.name}」对比账本。`
                                      );
                                    }}
                                  >
                                    <option value="">合并到其他组…</option>
                                    {groups
                                      .filter((g) => g.id !== detail.group.id)
                                      .map((g) => {
                                        const shortName =
                                          g.name.length > 16
                                            ? `${g.name.slice(0, 16)}…`
                                            : g.name;
                                        return (
                                          <option key={g.id} value={g.id} title={g.name}>
                                            并入：{shortName}
                                          </option>
                                        );
                                      })}
                                  </select>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  style={{ justifyContent: 'flex-start', width: '100%' }}
                                  onClick={() => {
                                    setHeaderMenuOpen(false);
                                    void handleToggleArchiveGroup();
                                  }}
                                >
                                  {detail.group.status === 'archived' ? (
                                    <>
                                      <ArchiveRestore size={14} color="var(--accent-deal)" />
                                      恢复到关注清单
                                    </>
                                  ) : (
                                    <>
                                      <Archive size={14} color="var(--ink-muted)" />
                                      归档此商品组
                                    </>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>
                        </>
                      }
                    />

                    <OfferComparisonPanel
                      groupName={detail.group.name}
                      category={detail.group.category}
                      offers={detail.offers}
                      onAskAiCompare={(prompt) => {
                        setQuickAskRequest((prev) => ({
                          groupId: detail.group.id,
                          seq: (prev?.seq ?? 0) + 1,
                          prompt,
                        }));
                        setActivePage('ai');
                      }}
                    />

                    {/* 可折叠选购笔记 / 避坑记录 */}
                    {!notesOpen && !detail.group.notes ? (
                      <button
                        type="button"
                        className="notes-empty-trigger"
                        onClick={() => setNotesOpen(true)}
                      >
                        <NotebookPen size={14} color="var(--ink-muted)" />
                        <span>添加选购笔记 / AI 结论备忘</span>
                      </button>
                    ) : (
                      <section className="panel notes-panel">
                        <div
                          className="panel-header"
                          style={{ cursor: 'pointer', borderBottom: notesOpen ? '1px solid var(--border)' : 'none' }}
                          onClick={() => setNotesOpen((v) => !v)}
                        >
                          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <NotebookPen size={15} color="var(--accent-deal)" />
                            <span className="panel-title">我的选购笔记 / AI 结论备忘</span>
                            {detail.group.notes && (
                              <span className="pill pill-neutral" style={{ fontSize: 11 }}>
                                已有记录
                              </span>
                            )}
                          </div>
                          <button type="button" className="btn btn-ghost btn-sm">
                            {notesOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            {notesOpen ? '收起' : '展开编辑'}
                          </button>
                        </div>
                        {!notesOpen && detail.group.notes && (
                          <div className="notes-preview">{detail.group.notes}</div>
                        )}
                        {notesOpen && (
                          <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
                            <textarea
                              rows={5}
                              className="notes-textarea"
                              value={notesDraft}
                              onChange={(e) => setNotesDraft(e.target.value)}
                              placeholder="记录自己的型号对比要点、避坑提醒，或在 AI 选购助手回复底部点击「存入商品组笔记」一键保存结论…"
                            />
                            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={savingNotes || notesDraft === (detail.group.notes || '')}
                                onClick={() => void handleSaveNotes()}
                              >
                                {savingNotes ? '保存中...' : '保存笔记'}
                              </button>
                            </div>
                          </div>
                        )}
                      </section>
                    )}

                    <PriceHistoryChart
                      snapshots={chartContext ? chartContext.snapshots : detail.snapshots}
                      health={chartContext ? chartContext.health : detail.health}
                      targetPrice={detail.group.targetPrice}
                      activeModelLabel={chartContext?.activeModelLabel}
                      onUpdateSnapshot={handleUpdateSnapshot}
                      onDeleteSnapshot={handleDeleteSnapshot}
                    />
                  </>
                )}
              </main>
            </div>
          )}

          {activePage === 'ai' && (
            <AiAssistantDrawer
              open={activePage === 'ai'}
              mode="page"
              groups={groups}
              activeGroupId={detail?.group.id ?? null}
              activeGroupName={detail?.group.name ?? null}
              quickAskRequest={quickAskRequest}
              onConsumeQuickAsk={handleConsumeQuickAsk}
              onSearchKeyword={(kw) => void handleLiveSearch(kw)}
              onOpenSettings={() => setActivePage('settings')}
              onSaveConclusionToGroup={handleSaveAiConclusionToGroup}
              onCreateGroupWithConclusion={handleCreateGroupWithAiConclusion}
              onSelectGroup={jumpToGroupWithFilter}
            />
          )}

          {activePage === 'alerts' && (
            <AlertsDrawer
              open={activePage === 'alerts'}
              mode="page"
              alerts={alerts}
              groups={groups}
              onSelectGroup={jumpToGroupWithFilter}
              onMarkRead={async (id) => {
                await api.markAlertRead(id);
                await refreshAlerts();
              }}
              onMarkAllRead={async () => {
                await api.markAllAlertsRead();
                await refreshAlerts();
              }}
              onDeleteAlert={async (id) => {
                await api.deleteAlert(id);
                await refreshAlerts();
              }}
              onClearAlerts={async (mode) => {
                await api.clearAlerts(mode);
                await refreshAlerts();
              }}
            />
          )}

          {activePage === 'logistics' && (
            <LogisticsCenterView
              groups={groups}
              shipments={shipments}
              stalledThresholdHours={stalledThresholdHours}
              extAvailable={extensionReady}
              notice={bannerNotice}
              onDismissNotice={() => setBannerNotice(null)}
              onSelectGroup={jumpToGroupWithFilter}
              onSaveShipment={handleSaveShipmentForGroup}
              onCreatePurchasedWithShipment={handleCreatePurchasedWithShipment}
              onRefreshShipment={handleRefreshShipmentForGroup}
              onRefreshAllShipments={handleRefreshAllShipments}
              onSyncOpenOrderTabs={handleSyncFromOpenOrderTabs}
              onDeleteShipment={handleDeleteShipmentForGroup}
              onUpdatePurchasedPrice={handleUpdatePurchasedPrice}
              onOpenOrderPage={async (url) => {
                const ok = await openForegroundTabViaExtension(url);
                if (!ok) window.open(url, '_blank', 'noreferrer');
              }}
            />
          )}

          {activePage === 'extension' && (
            <BookmarkletModal
              open={activePage === 'extension'}
              mode="page"
              extensionReady={extensionReady}
              platformStatus={extPlatformStatus}
              passiveSyncEnabled={passiveSyncEnabled}
              cacheStats={extCacheStats}
              missingImageCount={missingImageGroupCount}
              backfillingImages={backfillingImages}
              onBackfillImages={() => void handleBackfillMissingImages()}
              onResetPlatformStatus={async (plat) => {
                const st = await resetPlatformStatusViaExtension(plat);
                if (st) {
                  setExtPlatformStatus(st.platforms);
                  setPassiveSyncEnabled(st.passiveSyncEnabled);
                  setExtCacheStats(st.cacheStats);
                }
              }}
              onTogglePassiveSync={async (next) => {
                const st = await setPassiveSyncViaExtension(next);
                if (st) {
                  setExtPlatformStatus(st.platforms);
                  setPassiveSyncEnabled(st.passiveSyncEnabled);
                  setExtCacheStats(st.cacheStats);
                }
              }}
              onClearCache={async () => {
                const st = await clearExtCacheViaExtension();
                if (st) {
                  setExtPlatformStatus(st.platforms);
                  setPassiveSyncEnabled(st.passiveSyncEnabled);
                  setExtCacheStats(st.cacheStats);
                }
              }}
              onOpenPlatformTab={async (url) => {
                const ok = await openForegroundTabViaExtension(url);
                if (!ok) window.open(url, '_blank', 'noreferrer');
              }}
            />
          )}

          {activePage === 'settings' && (
            <SettingsDrawer
              open={activePage === 'settings'}
              mode="page"
              onDemoChanged={async () => {
                await refreshGroups(null);
                await refreshAlerts();
              }}
            />
          )}
          </Suspense>
        </div>
      </div>

      <Suspense fallback={null}>
        <QuickImportModal
        open={importOpen}
        groups={groups}
        prefill={importPrefill}
        onClose={() => setImportOpen(false)}
        onImported={async (gid, createdOffer) => {
          await refreshGroups(gid);
          setActivePage('ledger');
          selectedIdRef.current = gid;
          setSelectedId(gid);
          await loadDetail(gid, sortBy);
          await refreshAlerts();
          if (
            extensionReady &&
            createdOffer?.url &&
            (createdOffer.skuGroups?.length ?? 0) === 0 &&
            (createdOffer.skuOptions?.length ?? 0) === 0
          ) {
            void prefetchOfferSkusInBackground([
              {
                offerId: createdOffer.id,
                groupId: gid,
                url: createdOffer.url,
                hasSkuLabel: Boolean(createdOffer.skuLabel),
              },
            ]);
          }
        }}
        />
      </Suspense>

      <Onboarding />
      <UpdatePrompt />
    </div>
  );
}
