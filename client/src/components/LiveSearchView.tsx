import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  ExternalLink,
  Filter,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { canonicalOfferKey, resolveProductOpenUrl } from '@shared/parser';
import {
  PLATFORM_LABELS,
  type GroupSummary,
  type LiveSearchItem,
  type Platform,
  type PlatformHealthMap,
  type PlatformSearchResult,
  type SearchHistoryEntry,
  type SearchRecommendation,
  type WatchedOfferIndexItem,
} from '@shared/types';
import { PlatformBadge, formatYuan } from './PlatformBadge';

interface LiveSearchViewProps {
  keyword: string;
  results: PlatformSearchResult[];
  searching: boolean;
  loadingPlatforms: Platform[];
  elapsedMs: number | null;
  cacheInfo: { fromCache: boolean; updatedAt: string } | null;
  extNotice: string | null;
  extensionReady: boolean;
  platformStatus: PlatformHealthMap | null;
  passiveSyncEnabled: boolean;
  groups: GroupSummary[];
  history: SearchHistoryEntry[];
  recommendations?: SearchRecommendation[];
  watchedOfferMap?: Map<string, WatchedOfferIndexItem>;
  onSearch: (keyword: string, forceRefresh?: boolean) => void;
  onRetryPlatform: (platform: Platform, resetGateFirst?: boolean) => void;
  onResetPlatformStatus: (platform: 'jd' | 'taobao' | 'pdd' | 'all') => Promise<void>;
  onTogglePassiveSync: (enabled: boolean) => Promise<void>;
  onOpenPlatformTab: (url: string) => Promise<void>;
  /** 桌面端：弹出平台登录窗口，成功后自动重试该平台 */
  onLoginAndRetry: (platform: Platform) => Promise<void>;
  onBack?: () => void;
  onOpenExtensionGuide: () => void;
  onQuickAddItem?: (item: LiveSearchItem) => Promise<void>;
  onJumpToGroup?: (groupId: string) => void;
  onMergeItems: (payload: {
    items: LiveSearchItem[];
    targetGroupId: string | null;
    newGroupName: string;
    syncDetail: boolean;
  }) => Promise<void>;
}

const COLUMN_ORDER: Array<{ key: Platform; label: string }> = [
  { key: 'jd', label: '京东' },
  { key: 'taobao', label: '淘宝 / 天猫' },
  { key: 'pdd', label: '拼多多' },
];

function getSearchTips(keyword: string): string[] {
  const kw = keyword.trim();
  if (/笔记本|电脑|轻薄本|游戏本|小新|华硕|a豆|thinkbook|macbook/i.test(kw)) {
    return [
      '比价提示：同一型号 16G 与 32G 差价常仅 300~500 元，轻薄本大多板载不可升级，建议勾选同配置对比。',
      '补贴核对：京东与天猫自营部分机型可叠加 15%~20% 国家补贴，拼多多百亿补贴通常直接减在页面价里。',
      '防坑提醒：搜索结果中低价保护膜、拓展坞、定金链接已为你自动折叠。',
    ];
  }
  if (/充电宝|移动电源|毫安/i.test(kw)) {
    return [
      '合规提醒：乘飞机/高铁务必认准商品详情标注「3C 认证」且额定能量 ≤ 100Wh。',
      '容量换算：10000mAh 与 20000mAh 经常混排在同一关键词下，加入比价账本后可对比具体规格。',
      '防坑提醒：数据线、收纳包等低价配件杂项将自动折叠，方便直看主机实价。',
    ];
  }
  if (/耳机|降噪|airpods|sony|xm5/i.test(kw)) {
    return [
      '渠道差价：拼多多百亿补贴与京东自营常有 100~300 元价差，收货建议录制开箱视频并官网查序列号。',
      '防坑提醒：硅胶保护套、替换耳塞等低价配件会自动折叠到每列底部。',
    ];
  }
  if (/吹风机|戴森|徕芬/i.test(kw)) {
    return [
      '版本差异：单吹风机与多风嘴礼盒版差价可达数百元，勾选对比时请留意套装规格。',
      '渠道提示：百亿补贴与官方旗舰店常相差赠品折价，可在账本中用「公式试算」扣除赠品估值。',
    ];
  }
  return [
    '并排对比：拼多多仅采集首屏且缓存 60 分钟；如遇风控，点「打开前台页面处理」刷出商品后会自动同步回来（0 额外后台请求）。',
    '防坑折叠：远低于均价的定金、配件和保护壳会自动折叠到每列底部，避免干扰比低价。',
    '多选合并：等结果出现后，可跨平台勾选几款同规格商品一键合并到比价账本，继续跟踪历史低价。',
  ];
}

function SkeletonCardList({ count = 5 }: { count?: number }) {
  return (
    <div>
      {Array.from({ length: count }).map((_, idx) => (
        <div key={idx} className="skeleton-card">
          <div className="skeleton-thumb shimmer" />
          <div className="skeleton-lines">
            <div className="skeleton-bar shimmer" style={{ width: '92%', height: 13 }} />
            <div className="skeleton-bar shimmer" style={{ width: '68%', height: 13 }} />
            <div className="skeleton-bar shimmer" style={{ width: '36%', height: 16, marginTop: 2 }} />
            <div className="skeleton-bar shimmer" style={{ width: '54%', height: 11 }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function formatCooldownClock(untilMs: number, nowMs: number): string {
  const sec = Math.max(1, Math.ceil((untilMs - nowMs) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

const DEFAULT_VISIBLE_LIMIT = 6;

const DEFAULT_PLATFORM_URLS: Record<'jd' | 'taobao' | 'pdd', string> = {
  jd: 'https://www.jd.com/',
  taobao: 'https://www.taobao.com/',
  pdd: 'https://mobile.yangkeduo.com/',
};

export function LiveSearchView({
  keyword,
  results,
  searching,
  loadingPlatforms,
  elapsedMs,
  cacheInfo,
  extNotice,
  extensionReady,
  platformStatus,
  passiveSyncEnabled,
  groups,
  history,
  recommendations = [],
  watchedOfferMap,
  onSearch,
  onRetryPlatform,
  onResetPlatformStatus,
  onTogglePassiveSync,
  onOpenPlatformTab,
  onLoginAndRetry,
  onBack,
  onOpenExtensionGuide,
  onQuickAddItem,
  onJumpToGroup,
  onMergeItems,
}: LiveSearchViewProps) {
  const [viewMode, setViewMode] = useState<'columns' | 'mixed_price' | 'mixed_unit'>('columns');
  const [sortOrder, setSortOrder] = useState<'price_asc' | 'price_desc' | 'default'>('price_asc');
  const [hideAccessories, setHideAccessories] = useState(true);
  const [officialOnly, setOfficialOnly] = useState(false);
  const [showFilteredMap, setShowFilteredMap] = useState<Record<string, boolean>>({});
  const [expandedColMap, setExpandedColMap] = useState<Record<string, boolean>>({});
  const [selectedMap, setSelectedMap] = useState<Record<string, LiveSearchItem>>({});

  const isDesktopEnv = Boolean(
    (window as unknown as { plDesktop?: { isDesktop?: boolean } }).plDesktop?.isDesktop
  );

  useEffect(() => {
    setExpandedColMap({});
  }, [keyword]);

  const [mergeMode, setMergeMode] = useState<'new' | 'existing'>('new');
  const [targetGroupId, setTargetGroupId] = useState(groups[0]?.id ?? '');
  const [newGroupName, setNewGroupName] = useState(keyword);
  const [syncDetail, setSyncDetail] = useState(true);
  const [merging, setMerging] = useState(false);
  const [liveClockMs, setLiveClockMs] = useState(0);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [tipIndex, setTipIndex] = useState(0);
  const [heroKw, setHeroKw] = useState('');
  const [quickAddingId, setQuickAddingId] = useState<string | null>(null);
  const [justAddedMap, setJustAddedMap] = useState<Record<string, boolean>>({});
  const lastAutoMatchKwRef = useRef<string | null>(null);

  const handleQuickAddSingle = async (item: LiveSearchItem) => {
    if (!onQuickAddItem || quickAddingId) return;
    setQuickAddingId(item.id);
    try {
      await onQuickAddItem(item);
      setJustAddedMap((prev) => ({ ...prev, [item.id]: true }));
    } finally {
      setQuickAddingId(null);
    }
  };

  useEffect(() => {
    const platMax = platformStatus
      ? Math.max(
          ...(['jd', 'taobao', 'pdd'] as const).map((k) =>
            platformStatus[k]?.status === 'cooldown' ? platformStatus[k].cooldownUntil : 0
          )
        )
      : 0;
    const resMax = results.reduce((m, r) => Math.max(m, r.cooldownUntil ?? 0), 0);
    const maxCooldownUntil = Math.max(platMax, resMax);
    if (maxCooldownUntil <= Date.now()) return;
    setNowTick(Date.now());
    const t = setInterval(() => {
      const now = Date.now();
      setNowTick(now);
      if (now >= maxCooldownUntil) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [platformStatus, results]);

  useEffect(() => {
    if (!searching) {
      setLiveClockMs(0);
      return;
    }
    const start = Date.now();
    setLiveClockMs(0);
    setTipIndex(0);
    const clockTimer = setInterval(() => {
      setLiveClockMs(Date.now() - start);
    }, 100);
    const tipTimer = setInterval(() => {
      setTipIndex((i) => i + 1);
    }, 3200);
    return () => {
      clearInterval(clockTimer);
      clearInterval(tipTimer);
    };
  }, [searching, keyword]);

  const tips = useMemo(() => getSearchTips(keyword), [keyword]);
  const doneCount = COLUMN_ORDER.filter(({ key }) =>
    results.some((r) => r.platform === key || (key === 'taobao' && r.platform === 'tmall'))
  ).length;
  const progressPct = searching
    ? Math.min(95, Math.max(12, Math.round((doneCount / 3) * 72 + (liveClockMs / 6500) * 24)))
    : 100;

  useEffect(() => {
    const cleanKw = keyword.trim().toLowerCase();
    const keywordChanged = lastAutoMatchKwRef.current !== cleanKw;
    if (keywordChanged) {
      lastAutoMatchKwRef.current = cleanKw;
      setNewGroupName(keyword);
      const matched = groups.find((g) => g.name.trim().toLowerCase() === cleanKw);
      if (matched) {
        setMergeMode('existing');
        setTargetGroupId(matched.id);
        return;
      }
    }
    setTargetGroupId((prev) => {
      if (prev && groups.some((g) => g.id === prev)) return prev;
      return groups[0]?.id ?? '';
    });
  }, [keyword, groups]);

  const selectedItems = Object.values(selectedMap);

  const toggleSelect = (item: LiveSearchItem) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      if (next[item.id]) {
        delete next[item.id];
      } else {
        next[item.id] = item;
      }
      return next;
    });
  };

  const applyItemFilters = (items: LiveSearchItem[]) => {
    const visible: LiveSearchItem[] = [];
    const hidden: LiveSearchItem[] = [];
    for (const item of items) {
      if (officialOnly && !item.isOfficial && !item.tags.includes('百亿补贴')) {
        continue;
      }
      if (hideAccessories && item.isAccessory) {
        hidden.push(item);
      } else {
        visible.push(item);
      }
    }
    if (sortOrder === 'price_asc') {
      visible.sort((a, b) => a.price - b.price);
    } else if (sortOrder === 'price_desc') {
      visible.sort((a, b) => b.price - a.price);
    }
    return { visible, hidden };
  };

  const mixedItems = useMemo(() => {
    const all = results.flatMap((r) => applyItemFilters(r.items).visible);
    if (viewMode === 'mixed_unit') {
      return [...all].sort((a, b) => {
        const ua = a.unitPrice ?? Number.POSITIVE_INFINITY;
        const ub = b.unitPrice ?? Number.POSITIVE_INFINITY;
        if (ua !== ub) return ua - ub;
        return a.price - b.price;
      });
    }
    if (sortOrder === 'price_desc') {
      return [...all].sort((a, b) => b.price - a.price);
    }
    return [...all].sort((a, b) => a.price - b.price);
  }, [results, viewMode, sortOrder, hideAccessories, officialOnly]);

  const cacheAgeLabel = useMemo(() => {
    if (!cacheInfo?.fromCache) return null;
    const ms = Math.max(0, Date.now() - Date.parse(cacheInfo.updatedAt));
    const mins = Math.floor(ms / 60000);
    return mins <= 0 ? '刚刚缓存' : `${mins} 分钟前缓存`;
  }, [cacheInfo]);

  const handleMergeSubmit = async () => {
    if (selectedItems.length === 0) return;
    setMerging(true);
    try {
      await onMergeItems({
        items: selectedItems,
        targetGroupId: mergeMode === 'existing' ? targetGroupId : null,
        newGroupName: newGroupName.trim() || keyword,
        syncDetail,
      });
      setSelectedMap({});
    } finally {
      setMerging(false);
    }
  };

  return (
    <div className="live-search-page">
      <div className="live-sticky-controls">
        <div
          className="live-toolbar"
          style={{ padding: '10px 18px', justifyContent: 'space-between' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
            <div className="segmented" role="group" aria-label="展示视图">
              <button
                type="button"
                className={viewMode === 'columns' ? 'active' : ''}
                onClick={() => setViewMode('columns')}
              >
                <Layers size={12} style={{ marginRight: 4 }} />
                三平台并排对照
              </button>
              <button
                type="button"
                className={viewMode === 'mixed_price' ? 'active' : ''}
                onClick={() => setViewMode('mixed_price')}
              >
                混合按低价排序
              </button>
              <button
                type="button"
                className={viewMode === 'mixed_unit' ? 'active' : ''}
                onClick={() => setViewMode('mixed_unit')}
              >
                混合按换算单价排序
              </button>
            </div>

            <div className="segmented" role="group" aria-label="价格排序">
              <button
                type="button"
                className={sortOrder === 'price_asc' ? 'active' : ''}
                onClick={() => setSortOrder('price_asc')}
              >
                价格从低到高
              </button>
              <button
                type="button"
                className={sortOrder === 'price_desc' ? 'active' : ''}
                onClick={() => setSortOrder('price_desc')}
              >
                价格从高到低
              </button>
              <button
                type="button"
                className={sortOrder === 'default' ? 'active' : ''}
                onClick={() => setSortOrder('default')}
              >
                平台原序
              </button>
            </div>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={hideAccessories}
                onChange={(e) => setHideAccessories(e.target.checked)}
              />
              <Filter size={13} color="var(--ink-muted)" />
              自动过滤保护壳/定金等配件杂项
            </label>

            <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12.5 }}>
              <input
                type="checkbox"
                checked={officialOnly}
                onChange={(e) => setOfficialOnly(e.target.checked)}
              />
              仅看自营 / 旗舰店 / 百亿补贴
            </label>
          </div>

          {(history.length > 0 || (!(extensionReady && platformStatus) && keyword)) && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', fontSize: 12 }}>
              {history.length > 0 && (
                <>
                  <span style={{ color: 'var(--ink-muted)' }}>最近搜过：</span>
                  {history.slice(0, 5).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      className="btn btn-sm"
                      style={{ padding: '2px 8px', fontSize: 11.5 }}
                      onClick={() => {
                        setNewGroupName(h.keyword);
                        onSearch(h.keyword);
                      }}
                    >
                      {h.keyword}
                    </button>
                  ))}
                </>
              )}
              {!(extensionReady && platformStatus) && keyword && (
                <button
                  type="button"
                  className="btn btn-primary btn-sm"
                  disabled={searching}
                  onClick={() => onSearch(keyword, true)}
                >
                  <RefreshCw size={12} />
                  {searching ? '并发抓取中...' : cacheAgeLabel ? '刷新最新价' : '重新搜索'}
                </button>
              )}
            </div>
          )}
        </div>

        {extensionReady && platformStatus && (
          <div className="platform-health-bar">
            <div className="platform-health-left">
              <span className="platform-health-label">三平台通道状态：</span>
              {(['jd', 'taobao', 'pdd'] as const).map((platKey) => {
                const item = platformStatus[platKey];
                const isCooling =
                  item?.status === 'cooldown' && item.cooldownUntil > nowTick;
                const isLogin = item?.status === 'needs_login';
                const statusClass = isCooling
                  ? 'cooldown'
                  : isLogin
                    ? 'needs_login'
                    : 'ok';
                const platName = platKey === 'jd' ? '京东' : platKey === 'taobao' ? '淘宝/天猫' : '拼多多';
                const openUrl = item?.lastUrl || DEFAULT_PLATFORM_URLS[platKey];

                return (
                  <div key={platKey} className={`health-chip is-${statusClass}`}>
                    <span className={`health-dot ${statusClass}`} />
                    <span>{platName}</span>
                    <span className="num" style={{ fontWeight: 600 }}>
                      {isCooling
                        ? `冷却中 ${formatCooldownClock(item.cooldownUntil, nowTick)}`
                        : isLogin
                          ? '需登录'
                          : '正常'}
                    </span>
                    {(isCooling || isLogin) && (
                      <>
                        <button
                          type="button"
                          className="health-mini-btn"
                          onClick={() => void onOpenPlatformTab(openUrl)}
                        >
                          去平台页
                        </button>
                        <button
                          type="button"
                          className="health-mini-btn"
                          onClick={() => void onResetPlatformStatus(platKey)}
                        >
                          已恢复
                        </button>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="platform-health-right">
              {cacheAgeLabel && !searching && (
                <span className="pill pill-deal" style={{ fontSize: 11.5 }}>
                  ⚡ {cacheAgeLabel}
                </span>
              )}
              {keyword && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={searching}
                  onClick={() => onSearch(keyword, true)}
                  title="强制重新抓取三平台最新报价；如只需刷新单个平台，请点对应列右上角的「刷新」按钮"
                >
                  <RefreshCw size={12} />
                  {searching ? '并发抓取中...' : results.length > 0 ? '全部刷新' : '重新搜索'}
                </button>
              )}
              <button
                type="button"
                className={`btn btn-sm ${passiveSyncEnabled ? 'btn-primary' : ''}`}
                style={{ fontSize: 12 }}
                onClick={() => void onTogglePassiveSync(!passiveSyncEnabled)}
                title="浏览京东/淘宝/拼多多商品详情页时，自动读取已打开页面同步账本价格，0 额外请求"
              >
                浏览自动同步：{passiveSyncEnabled ? '开' : '关'}
              </button>
            </div>
          </div>
        )}
      </div>

      {extNotice && (
        <div
          className="live-toolbar"
          style={{
            background: 'var(--accent-amber-soft)',
            borderColor: 'var(--accent-amber)',
            color: 'var(--accent-amber)',
            padding: '10px 16px',
          }}
        >
          <span style={{ fontSize: 13, fontWeight: 600 }}>{extNotice}</span>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {extNotice.includes('刷新页面') ? (
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={() => window.location.reload()}
              >
                <RefreshCw size={13} />
                立即刷新页面
              </button>
            ) : (
              <>
                {!extensionReady && (
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    onClick={onOpenExtensionGuide}
                  >
                    安装/启用浏览器扩展
                  </button>
                )}
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => onSearch(keyword, true)}
                >
                  <RefreshCw size={13} />
                  重试
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {searching && (
        <div className="live-loading-banner">
          <div className="live-loading-top">
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <Loader2 size={15} className="spin" color="var(--accent-deal)" />
              <span style={{ fontWeight: 600, fontSize: 13.5 }}>
                {doneCount > 0
                  ? `已就绪 ${doneCount}/3 平台，正在同步剩余渠道…`
                  : `正在并发采集「${keyword}」三平台实时报价…`}
              </span>
              <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                已耗时 {(liveClockMs / 1000).toFixed(1)}s
              </span>
            </div>

            <div className="live-platform-pills">
              {COLUMN_ORDER.map(({ key, label }) => {
                const col = results.find(
                  (r) => r.platform === key || (key === 'taobao' && r.platform === 'tmall')
                );
                const stillLoading = !col && loadingPlatforms.includes(key);
                return (
                  <span
                    key={key}
                    className={`live-platform-pill ${col ? 'is-done' : stillLoading ? 'is-loading' : ''}`}
                  >
                    {col ? (
                      <>
                        <Check size={11} />
                        {label} · {col.items.length}条
                      </>
                    ) : (
                      <>
                        <Loader2 size={11} className="spin" />
                        {label} 采集中
                      </>
                    )}
                  </span>
                );
              })}
            </div>
          </div>

          <div className="live-progress-track" aria-hidden="true">
            <div className="live-progress-fill" style={{ width: `${progressPct}%` }} />
          </div>

          <div className="live-tip-strip">
            <Sparkles size={13} color="var(--accent-deal)" style={{ flexShrink: 0 }} />
            <span>{tips[tipIndex % tips.length]}</span>
          </div>
        </div>
      )}

      {!keyword && results.length === 0 && !searching ? (
        <div className="panel search-empty-home">
          <div style={{ maxWidth: 680, margin: '0 auto', display: 'flex', flexDirection: 'column', gap: 16 }}>
            <div style={{ textAlign: 'center' }}>
              <h2 style={{ margin: '0 0 6px', fontSize: 18 }}>一搜三平台，并排比低价</h2>
              <p style={{ margin: 0, fontSize: 13, color: 'var(--ink-muted)' }}>
                复用日常 Edge 登录态实时检索京东、淘宝/天猫与拼多多首屏商品，自动折叠保护壳、定金等杂项，并支持换算单价排序与跨平台一键建组。
              </p>
            </div>

            <form
              className="omnibox"
              style={{ maxWidth: '100%', padding: '6px 8px 6px 14px' }}
              onSubmit={(e) => {
                e.preventDefault();
                const clean = heroKw.trim();
                if (clean) onSearch(clean);
              }}
            >
              <Search size={16} color="var(--ink-muted)" />
              <input
                type="text"
                value={heroKw}
                onChange={(e) => setHeroKw(e.target.value)}
                placeholder="输入你想比价的商品名称、品牌或具体型号，如：徕芬 SE 吹风机..."
              />
              <button type="submit" className="btn btn-primary">
                开始三平台搜索
              </button>
            </form>

            {history.length > 0 && (
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 8 }}>
                  最近搜索记录
                </div>
                <div className="history-chips">
                  {history.slice(0, 10).map((h) => (
                    <button
                      key={h.id}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => onSearch(h.keyword)}
                    >
                      {h.keyword}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {recommendations.length > 0 && (
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)', marginBottom: 8, display: 'flex', alignItems: 'center', gap: 5 }}>
                  <Sparkles size={13} color="var(--accent-deal)" />
                  猜你想比 · 点击直接搜索
                </div>
                <div className="rec-grid">
                  {recommendations.map((rec) => (
                    <button
                      key={rec.keyword}
                      type="button"
                      className="rec-card"
                      onClick={() => onSearch(rec.keyword)}
                    >
                      <div className="rec-card-top">
                        <span className="rec-card-title">{rec.keyword}</span>
                        <span className="pill pill-deal" style={{ padding: '1px 6px', fontSize: 11 }}>
                          {rec.tag}
                        </span>
                      </div>
                      <div className="rec-card-reason">{rec.reason}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      ) : viewMode === 'columns' ? (
        <div className="columns-3">
          {COLUMN_ORDER.map(({ key, label }) => {
            const col = results.find(
              (r) =>
                r.platform === key ||
                (key === 'taobao' && r.platform === 'tmall')
            );
            const isColLoading = loadingPlatforms.includes(key) || (!col && searching);
            const rawItems = col?.items ?? [];
            const { visible, hidden } = applyItemFilters(rawItems);
            const showHidden = Boolean(showFilteredMap[key]);
            const isExpanded = Boolean(expandedColMap[key]);
            const shownItems = isExpanded ? visible : visible.slice(0, DEFAULT_VISIBLE_LIMIT);
            const extraCount = Math.max(0, visible.length - shownItems.length);
            const platGateKey = key === 'tmall' ? 'taobao' : key;
            const platHealthItem =
              platGateKey === 'jd' || platGateKey === 'taobao' || platGateKey === 'pdd'
                ? platformStatus?.[platGateKey]
                : undefined;
            const isColCooling =
              Boolean(col?.fromCooldown) ||
              Boolean(col?.cooldownUntil && col.cooldownUntil > nowTick) ||
              Boolean(platHealthItem?.status === 'cooldown' && platHealthItem.cooldownUntil > nowTick);

            return (
              <div key={key} className="platform-col">
                <div className="platform-col-head">
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <PlatformBadge platform={key} />
                    <span style={{ fontWeight: 700 }}>{label}</span>
                    {isColLoading ? (
                      <span
                        className="num"
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: 4,
                          fontSize: 12,
                          color: 'var(--accent-deal)',
                        }}
                      >
                        <Loader2 size={11} className="spin" />
                        采集中...
                      </span>
                    ) : (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                          {visible.length} 条
                        </span>
                        {col?.fromForegroundSync ? (
                          <span className="pill pill-deal" style={{ padding: '0 5px', fontSize: 10.5 }}>
                            前台同步
                          </span>
                        ) : (
                          col?.cached && (
                            <span className="pill pill-neutral" style={{ padding: '0 5px', fontSize: 10.5 }}>
                              缓存
                            </span>
                          )
                        )}
                      </span>
                    )}
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    {keyword && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        style={{ padding: '3px 8px', fontSize: 11.5 }}
                        disabled={isColLoading}
                        onClick={() => onRetryPlatform(key, isColCooling)}
                        title={`仅刷新${label}最新报价（不重复请求其他平台）`}
                      >
                        <RefreshCw size={11} className={isColLoading ? 'spin' : undefined} />
                        刷新
                      </button>
                    )}
                    {col?.searchUrl &&
                      (extensionReady ? (
                        <button
                          type="button"
                          className="btn btn-sm"
                          style={{ padding: '3px 8px', fontSize: 11.5 }}
                          onClick={() => void onOpenPlatformTab(col.searchUrl)}
                        >
                          去平台页
                          <ExternalLink size={11} />
                        </button>
                      ) : (
                        <a
                          href={col.searchUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                          style={{ padding: '3px 8px', fontSize: 11.5 }}
                        >
                          去平台页
                          <ExternalLink size={11} />
                        </a>
                      ))}
                  </div>
                </div>

                {isColLoading ? (
                  <SkeletonCardList count={5} />
                ) : !col ? (
                  <div
                    className="empty-state"
                    style={{
                      padding: '28px 14px',
                      fontSize: 12.5,
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      gap: 10,
                    }}
                  >
                    <span>{searching ? '等待检索...' : '该平台暂未返回结果'}</span>
                    {!searching && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onRetryPlatform(key)}
                      >
                        <RefreshCw size={12} />
                        重试{label}
                      </button>
                    )}
                  </div>
                ) : col.status === 'needs_login' || col.status === 'captcha' || col.status === 'error' ? (
                  (() => {
                    const isCoolingDown =
                      Boolean(col.fromCooldown) ||
                      Boolean(col.cooldownUntil && col.cooldownUntil > nowTick);
                    return (
                      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div
                          style={{
                            padding: '10px 12px',
                            borderRadius: 8,
                            background: 'var(--accent-amber-soft)',
                            color: 'var(--accent-amber)',
                            fontSize: 12.5,
                            lineHeight: 1.5,
                          }}
                        >
                          <div>{col.message || '该平台暂不可用'}</div>
                          {col.cooldownUntil && col.cooldownUntil > nowTick && (
                            <div className="num" style={{ marginTop: 4, fontWeight: 600 }}>
                              剩余冷却时间：{formatCooldownClock(col.cooldownUntil, nowTick)}（已暂停自动重试以保护账号）
                            </div>
                          )}
                        </div>
                        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                          {isDesktopEnv && col.status === 'needs_login' ? (
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={() => void onLoginAndRetry(key)}
                            >
                              登录{label}后自动重试
                            </button>
                          ) : (
                            col.searchUrl &&
                            (extensionReady ? (
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => void onOpenPlatformTab(col.searchUrl)}
                              >
                                打开前台页面处理
                                <ExternalLink size={12} />
                              </button>
                            ) : (
                              <a
                                href={col.searchUrl}
                                target="_blank"
                                rel="noreferrer"
                                className="btn btn-primary btn-sm"
                              >
                                {col.message?.includes('访问频控') ? '去平台页确认' : '前往完成登录/验证'}
                                <ExternalLink size={12} />
                              </a>
                            ))
                          )}
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => onRetryPlatform(key, isCoolingDown)}
                          >
                            <RefreshCw size={12} />
                            {isCoolingDown ? `确认已恢复并重试${label}` : `重试${label}`}
                          </button>
                        </div>
                        {extensionReady && col.searchUrl && (
                          <div style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                            提示：在前台页正常刷出商品后会自动同步回此处，无需再点重试。
                          </div>
                        )}
                      </div>
                    );
                  })()
                ) : visible.length === 0 ? (
                  <div className="empty-state" style={{ padding: '28px 14px', fontSize: 12.5, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10 }}>
                    <span>{col.message || '未匹配到符合筛选条件的商品'}</span>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => onRetryPlatform(key)}
                      >
                        <RefreshCw size={12} />
                        重试{label}
                      </button>
                      {col.searchUrl && (
                        <a
                          href={col.searchUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="btn btn-sm"
                        >
                          去平台页
                          <ExternalLink size={11} />
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <div>
                    {shownItems.map((item) => {
                      const isChecked = Boolean(selectedMap[item.id]);
                      const cKey = item.url ? canonicalOfferKey(item.platform, item.url) : '';
                      const watched = cKey ? watchedOfferMap?.get(cKey) : undefined;
                      const isAddingThis = quickAddingId === item.id;
                      const isAddedJustNow = Boolean(justAddedMap[item.id]);
                      const openTarget = resolveProductOpenUrl(item.platform, item.url, item.title);
                      return (
                        <div
                          key={item.id}
                          className={`search-card ${isChecked ? 'checked' : ''}`}
                        >
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelect(item)}
                            aria-label={`选择 ${item.title}`}
                            style={{ marginTop: 4 }}
                          />
                          <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
                            <a
                              href={openTarget.href}
                              target="_blank"
                              rel="noreferrer"
                              className="search-card-link"
                              title={
                                openTarget.isPddSearchFallback
                                  ? '拼多多限制外链直看价格，点击将在拼多多站内精准定位此商品'
                                  : '点击打开商品详情页'
                              }
                            >
                              {item.imageUrl && (
                                <img
                                  src={item.imageUrl}
                                  alt=""
                                  className="search-thumb"
                                  loading="lazy"
                                  referrerPolicy="no-referrer"
                                />
                              )}
                              <div className="search-card-body">
                                <div className="search-card-title">{item.title}</div>
                                <div style={{ display: 'flex', alignItems: 'baseline', gap: 8, flexWrap: 'wrap' }}>
                                  <span
                                    className="num"
                                    style={{ fontSize: 16, fontWeight: 700, color: 'var(--accent-deal)' }}
                                  >
                                    {formatYuan(item.price)}
                                  </span>
                                  {item.unitPrice !== null && item.unitLabel && (
                                    <span className="num" style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                                      约 {item.unitPrice.toFixed(2)} {item.unitLabel}
                                    </span>
                                  )}
                                </div>
                                <div
                                  style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 6,
                                    flexWrap: 'wrap',
                                    fontSize: 11.5,
                                    color: 'var(--ink-muted)',
                                  }}
                                >
                                  <span>{item.shopName}</span>
                                  {item.isOfficial && (
                                    <span className="pill pill-neutral" style={{ padding: '0 5px', fontSize: 11 }}>
                                      <ShieldCheck size={10} />
                                      官方/自营
                                    </span>
                                  )}
                                  {item.tags.slice(0, 2).map((t, idx) => (
                                    <span key={idx} className="pill pill-deal" style={{ padding: '0 5px', fontSize: 11 }}>
                                      {t}
                                    </span>
                                  ))}
                                  {item.salesText && <span>{item.salesText}</span>}
                                  <span
                                    style={{
                                      marginLeft: 'auto',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: 2,
                                      color: 'var(--accent-deal)',
                                    }}
                                  >
                                    {openTarget.isPddSearchFallback ? '站内详情' : '详情'}
                                    <ExternalLink size={11} />
                                  </span>
                                </div>
                              </div>
                            </a>

                            <div className="search-quick-actions">
                              {watched ? (
                                <button
                                  type="button"
                                  className="pill pill-deal"
                                  style={{ border: 'none', cursor: 'pointer', fontSize: 11 }}
                                  onClick={() => onJumpToGroup?.(watched.groupId)}
                                  title={`已在「${watched.groupName}」对比账本中，点击前往查看`}
                                >
                                  已在账本 · {formatYuan(watched.netPrice)}
                                </button>
                              ) : onQuickAddItem ? (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{ padding: '2px 8px', fontSize: 11 }}
                                  disabled={Boolean(quickAddingId) || isAddedJustNow}
                                  onClick={() => void handleQuickAddSingle(item)}
                                >
                                  {isAddingThis ? (
                                    <Loader2 size={11} className="spin" />
                                  ) : isAddedJustNow ? (
                                    <Check size={11} />
                                  ) : (
                                    <Plus size={11} />
                                  )}
                                  {isAddingThis ? '加入中' : isAddedJustNow ? '已加入' : '加入账本'}
                                </button>
                              ) : null}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {visible.length > DEFAULT_VISIBLE_LIMIT && (
                      <div style={{ padding: '8px 14px', borderTop: '1px solid var(--border)' }}>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          style={{ width: '100%', justifyContent: 'center', color: 'var(--accent-deal)' }}
                          onClick={() =>
                            setExpandedColMap((prev) => ({ ...prev, [key]: !isExpanded }))
                          }
                        >
                          {isExpanded
                            ? `收起，仅看前 ${DEFAULT_VISIBLE_LIMIT} 条`
                            : `展开其余 ${extraCount} 条（共 ${visible.length} 条）`}
                        </button>
                      </div>
                    )}
                  </div>
                )}

                {hidden.length > 0 && (
                  <div style={{ padding: '8px 14px', borderTop: '1px solid var(--border)', background: 'var(--bg-canvas)' }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      style={{ width: '100%', justifyContent: 'space-between' }}
                      onClick={() =>
                        setShowFilteredMap((prev) => ({ ...prev, [key]: !showHidden }))
                      }
                    >
                      <span>已折叠 {hidden.length} 条疑似配件/低价杂项</span>
                      <span>{showHidden ? '收起' : '展开查看'}</span>
                    </button>
                    {showHidden && (
                      <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 6 }}>
                        {hidden.map((h) => (
                          <div
                            key={h.id}
                            style={{
                              fontSize: 12,
                              display: 'flex',
                              justifyContent: 'space-between',
                              gap: 8,
                              color: 'var(--ink-muted)',
                            }}
                          >
                            <a
                              href={h.url}
                              target="_blank"
                              rel="noreferrer"
                              style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}
                            >
                              {h.title}
                            </a>
                            <span className="num" style={{ flexShrink: 0 }}>
                              {formatYuan(h.price)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      ) : (
        <section className="panel">
          <div className="table-wrap">
            <table className="ledger-table">
              <thead>
                <tr>
                  <th style={{ width: 40 }}>选择</th>
                  <th>平台与店铺</th>
                  <th>商品标题</th>
                  <th>展示价格</th>
                  <th>换算单价</th>
                  <th>链接</th>
                </tr>
              </thead>
              <tbody>
                {mixedItems.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="empty-state">
                      {searching ? '正在等待首个平台返回商品报价…' : '没有匹配的实时搜索商品'}
                    </td>
                  </tr>
                ) : (
                  mixedItems.map((item) => {
                    const isChecked = Boolean(selectedMap[item.id]);
                    const cKey = item.url ? canonicalOfferKey(item.platform, item.url) : '';
                    const watched = cKey ? watchedOfferMap?.get(cKey) : undefined;
                    const isAddingThis = quickAddingId === item.id;
                    const isAddedJustNow = Boolean(justAddedMap[item.id]);
                    const openTarget = resolveProductOpenUrl(item.platform, item.url, item.title);
                    return (
                      <tr key={item.id} className={isChecked ? 'ledger-row-best' : ''}>
                        <td>
                          <input
                            type="checkbox"
                            checked={isChecked}
                            onChange={() => toggleSelect(item)}
                          />
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <PlatformBadge platform={item.platform} />
                            <span style={{ fontSize: 12.5 }}>{item.shopName}</span>
                          </div>
                        </td>
                        <td>
                          <a
                            href={openTarget.href}
                            target="_blank"
                            rel="noreferrer"
                            className="search-card-title"
                            style={{ fontWeight: 600, maxWidth: 420 }}
                            title={
                              openTarget.isPddSearchFallback
                                ? '拼多多限制外链直看价格，点击将在拼多多站内精准定位此商品'
                                : '点击打开商品详情页'
                            }
                          >
                            {item.title}
                          </a>
                        </td>
                        <td className="num" style={{ fontWeight: 700, fontSize: 15, color: 'var(--accent-deal)' }}>
                          {formatYuan(item.price)}
                        </td>
                        <td className="num">
                          {item.unitPrice !== null && item.unitLabel
                            ? `${item.unitPrice.toFixed(2)} ${item.unitLabel}`
                            : '—'}
                        </td>
                        <td>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            {watched ? (
                              <button
                                type="button"
                                className="pill pill-deal"
                                style={{ border: 'none', cursor: 'pointer', fontSize: 11 }}
                                onClick={() => onJumpToGroup?.(watched.groupId)}
                              >
                                已在账本
                              </button>
                            ) : onQuickAddItem ? (
                              <button
                                type="button"
                                className="btn btn-sm"
                                disabled={Boolean(quickAddingId) || isAddedJustNow}
                                onClick={() => void handleQuickAddSingle(item)}
                              >
                                {isAddingThis ? '加入中' : isAddedJustNow ? '已加入' : '+ 加入'}
                              </button>
                            ) : null}
                            <a
                              href={openTarget.href}
                              target="_blank"
                              rel="noreferrer"
                              className="btn btn-sm"
                              title={
                                openTarget.isPddSearchFallback
                                  ? '拼多多限制外链直看价格，点击将在拼多多站内精准定位此商品'
                                  : '打开商品详情页'
                              }
                            >
                              {openTarget.isPddSearchFallback ? '站内详情' : '打开'}
                              <ExternalLink size={12} />
                            </a>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
                {searching && loadingPlatforms.length > 0 && (
                  <tr>
                    <td colSpan={6} style={{ padding: '10px 14px', color: 'var(--ink-muted)', fontSize: 12.5 }}>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <Loader2 size={13} className="spin" color="var(--accent-deal)" />
                        其余平台结果到达后将自动混排插入…
                      </span>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {selectedItems.length > 0 && (
        <div className="sticky-merge-bar">
          <span className="num" style={{ fontWeight: 700 }}>
            已选 {selectedItems.length} 件（
            {Array.from(new Set(selectedItems.map((i) => PLATFORM_LABELS[i.platform]))).join(' / ')}）
          </span>

          <select
            value={mergeMode}
            onChange={(e) => setMergeMode(e.target.value as 'new' | 'existing')}
          >
            <option value="new">合并新建比价组</option>
            {groups.length > 0 && <option value="existing">并入已有比价组</option>}
          </select>

          {mergeMode === 'new' ? (
            <input
              value={newGroupName}
              onChange={(e) => setNewGroupName(e.target.value)}
              placeholder="比价组名称"
              style={{ width: 190 }}
            />
          ) : (
            <select
              value={targetGroupId}
              onChange={(e) => setTargetGroupId(e.target.value)}
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name}
                </option>
              ))}
            </select>
          )}

          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12 }}>
            <input
              type="checkbox"
              checked={syncDetail}
              onChange={(e) => setSyncDetail(e.target.checked)}
            />
            入库后同步详情页精准价
          </label>

          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={merging}
            onClick={() => void handleMergeSubmit()}
          >
            <Check size={14} />
            {merging ? '合并中...' : '确认加入比价账本'}
          </button>
        </div>
      )}
    </div>
  );
}
