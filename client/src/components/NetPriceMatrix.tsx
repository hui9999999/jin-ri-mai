import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  Calculator,
  Check,
  ChevronDown,
  ExternalLink,
  Loader2,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShoppingBag,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import { calculateNetPrice, enrichAndRankOffers } from '@shared/pricing';
import { resolveProductOpenUrl } from '@shared/parser';
import type {
  EnrichedOffer,
  OfferSkuGroup,
  OfferSkuOption,
  Platform,
  PlatformOffer,
  PriceHealthReport,
  PromoRules,
  UserMemory,
} from '@shared/types';
import { PlatformBadge, formatYuan } from './PlatformBadge';
import { ProductThumb } from './ProductThumb';

function formatOfferFreshness(iso?: string): { label: string; isStale: boolean; fullTime: string } | null {
  if (!iso) return null;
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return null;
  const diffMs = Math.max(0, Date.now() - ts);
  const mins = Math.floor(diffMs / 60_000);
  const fullTime = new Date(ts).toLocaleString();
  if (mins < 1) return { label: '刚刚更新', isStale: false, fullTime };
  if (mins < 60) return { label: `${mins}分钟前`, isStale: false, fullTime };
  const hours = Math.floor(mins / 60);
  if (hours < 24) return { label: `${hours}小时前`, isStale: false, fullTime };
  const days = Math.floor(hours / 24);
  return { label: `${days}天前`, isStale: true, fullTime };
}

function cleanSkuSearchTokens(label: string): string {
  return label
    .replace(/[\u2460-\u2473\u3251-\u325f\u24ea]/g, '')
    .replace(/[·/|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function buildInitialDimSelection(groups: OfferSkuGroup[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const g of groups) {
    const selectedOpt = g.options.find((o) => o.selected);
    const firstStockOpt = g.options.find((o) => o.inStock !== false);
    const fallbackOpt = selectedOpt || firstStockOpt || g.options[0];
    if (fallbackOpt) {
      map[g.name] = fallbackOpt.value;
    }
  }
  return map;
}

interface NetPriceMatrixProps {
  groupName: string;
  groupImageUrl?: string;
  groupStatus?: 'watching' | 'purchased' | 'archived';
  statusBadgeText?: string | null;
  offers: EnrichedOffer[];
  sortBy: 'netPrice' | 'unitPrice';
  desktopReady: boolean;
  prefetchingSkuIds?: string[];
  modelFilter?: string;
  userMemories?: UserMemory[];
  health?: PriceHealthReport | null;
  targetPrice?: number | null;
  checkingPrices?: boolean;
  headerExtraActions?: ReactNode;
  onModelFilterChange?: (next: string) => void;
  onSortChange: (sort: 'netPrice' | 'unitPrice') => void;
  onRenameGroup?: (nextName: string) => Promise<void> | void;
  onUpdateTargetPrice?: (nextVal: number | null) => Promise<void> | void;
  onCheckAllOffers?: () => void;
  onUpdateOffer: (offerId: string, patch: Partial<PlatformOffer>) => Promise<void>;
  onRefreshOffer: (offerId: string) => Promise<void>;
  onDeleteOffer: (offerId: string) => Promise<void>;
  onMarkOfferPurchased?: (offer: EnrichedOffer) => Promise<void> | void;
  onAddOfferClick: () => void;
  onSearchModel: (keyword: string) => void;
  onFetchOfferSkus: (
    offerId: string
  ) => Promise<{
    ok: boolean;
    groups?: OfferSkuGroup[];
    options?: OfferSkuOption[];
    error?: string;
  }>;
  onSelectOfferSku: (
    offerId: string,
    payload: {
      label: string;
      skuId?: string;
      price?: number | null;
      selections?: Array<{ groupName: string; value: string }>;
    }
  ) => Promise<void>;
}

interface DraftState {
  title: string;
  url: string;
  shopName: string;
  skuLabel: string;
  specQty: string;
  specUnit: string;
  listPrice: string;
  fullReduction: string;
  coupon: string;
  subsidy: string;
  cashback: string;
  shippingFee: string;
  isOfficial: boolean;
  inStock: boolean;
  platform: Platform;
  promoRules: PromoRules;
}

function buildPlatformSearchUrl(platform: Platform, title: string, shopName: string): string {
  const kw = title.replace(/[…\.]+$/, '').trim() || shopName.trim();
  const q = encodeURIComponent(kw);
  if (platform === 'jd') return `https://search.jd.com/Search?keyword=${q}&enc=utf-8`;
  if (platform === 'taobao' || platform === 'tmall') return `https://s.taobao.com/search?q=${q}`;
  if (platform === 'pdd') return `https://mobile.yangkeduo.com/search_result.html?search_key=${q}`;
  return `https://www.bing.com/search?q=${q}`;
}

function makeDraft(o: EnrichedOffer): DraftState {
  return {
    platform: o.platform,
    title: o.title,
    url: o.url,
    shopName: o.shopName,
    skuLabel: o.skuLabel,
    specQty: String(o.specQty),
    specUnit: o.specUnit,
    listPrice: String(o.listPrice),
    fullReduction: String(o.fullReduction),
    coupon: String(o.coupon),
    subsidy: String(o.subsidy),
    cashback: String(o.cashback),
    shippingFee: String(o.shippingFee),
    isOfficial: o.isOfficial,
    inStock: o.inStock,
    promoRules: { ...(o.promoRules ?? {}) },
  };
}

export function NetPriceMatrix({
  groupName,
  groupImageUrl,
  groupStatus,
  statusBadgeText,
  offers,
  sortBy,
  desktopReady,
  prefetchingSkuIds = [],
  modelFilter: controlledModelFilter,
  userMemories = [],
  health,
  targetPrice,
  checkingPrices = false,
  headerExtraActions,
  onModelFilterChange,
  onSortChange,
  onRenameGroup,
  onUpdateTargetPrice,
  onCheckAllOffers,
  onUpdateOffer,
  onRefreshOffer,
  onDeleteOffer,
  onMarkOfferPurchased,
  onAddOfferClick,
  onSearchModel,
  onFetchOfferSkus,
  onSelectOfferSku,
}: NetPriceMatrixProps) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);

  const [renamingGroup, setRenamingGroup] = useState(false);
  const [groupNameDraft, setGroupNameDraft] = useState(groupName);
  const [savingGroupName, setSavingGroupName] = useState(false);

  const [editingTarget, setEditingTarget] = useState(false);
  const [targetDraft, setTargetDraft] = useState('');
  const [savingTarget, setSavingTarget] = useState(false);

  const [internalModelFilter, setInternalModelFilter] = useState<string>('__ALL__');
  const modelFilter = controlledModelFilter ?? internalModelFilter;
  const setModelFilter = (next: string) => {
    if (onModelFilterChange) onModelFilterChange(next);
    else setInternalModelFilter(next);
  };
  const [skuEditingId, setSkuEditingId] = useState<string | null>(null);
  const [manualSkuOpenId, setManualSkuOpenId] = useState<string | null>(null);
  const [customSkuInput, setCustomSkuInput] = useState('');
  const [fetchingSkusId, setFetchingSkusId] = useState<string | null>(null);
  const [selectingSkuKey, setSelectingSkuKey] = useState<string | null>(null);
  const [skuNoticeMap, setSkuNoticeMap] = useState<Record<string, string>>({});
  const [pendingDimsMap, setPendingDimsMap] = useState<Record<string, Record<string, string>>>({});
  const [autoFetchedIds, setAutoFetchedIds] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setRenamingGroup(false);
    setGroupNameDraft(groupName);
    setEditingTarget(false);
    setTargetDraft(targetPrice ? String(targetPrice) : '');
    setManualSkuOpenId(null);
  }, [groupName, targetPrice]);

  const commitRenameGroup = async () => {
    if (!onRenameGroup || savingGroupName) {
      setRenamingGroup(false);
      return;
    }
    const clean = groupNameDraft.trim();
    if (!clean || clean === groupName.trim()) {
      setRenamingGroup(false);
      setGroupNameDraft(groupName);
      return;
    }
    setSavingGroupName(true);
    try {
      await onRenameGroup(clean);
      setRenamingGroup(false);
    } finally {
      setSavingGroupName(false);
    }
  };

  const commitTargetEdit = async () => {
    if (!onUpdateTargetPrice || savingTarget) {
      setEditingTarget(false);
      return;
    }
    const raw = targetDraft.trim();
    const nextVal = raw === '' ? null : Number(raw);
    if (nextVal !== null && (!Number.isFinite(nextVal) || nextVal <= 0)) {
      setEditingTarget(false);
      return;
    }
    if (nextVal === (targetPrice ?? null)) {
      setEditingTarget(false);
      return;
    }
    setSavingTarget(true);
    try {
      await onUpdateTargetPrice(nextVal);
      setEditingTarget(false);
    } finally {
      setSavingTarget(false);
    }
  };

  const modelCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const o of offers) {
      const label = (o.skuLabel || '').trim() || '标准版';
      counts.set(label, (counts.get(label) ?? 0) + 1);
    }
    return Array.from(counts.entries());
  }, [offers]);

  useEffect(() => {
    if (
      modelFilter !== '__ALL__' &&
      !modelCounts.some(([label]) => label === modelFilter)
    ) {
      setModelFilter('__ALL__');
    }
  }, [modelCounts, modelFilter]);

  const displayedOffers = useMemo(() => {
    if (modelFilter === '__ALL__') return offers;
    const filtered = offers.filter(
      (o) => ((o.skuLabel || '').trim() || '标准版') === modelFilter
    );
    return enrichAndRankOffers(filtered, sortBy);
  }, [offers, modelFilter, sortBy]);

  const toggleSkuEditor = (offer: EnrichedOffer) => {
    if (skuEditingId === offer.id) {
      setSkuEditingId(null);
      return;
    }
    setEditingId(null);
    setDraft(null);
    setSkuEditingId(offer.id);
    setCustomSkuInput(offer.skuLabel || '');
    const existingGroups = offer.skuGroups ?? [];
    const existingOptions = offer.skuOptions ?? [];
    if (existingGroups.length > 0) {
      setPendingDimsMap((prev) => ({
        ...prev,
        [offer.id]: buildInitialDimSelection(existingGroups),
      }));
    } else if (existingOptions.length > 0) {
      // Already cached flat SKU options in DB — open without re-fetching
    } else if (
      !autoFetchedIds[offer.id] &&
      !prefetchingSkuIds.includes(offer.id) &&
      offer.url &&
      desktopReady &&
      fetchingSkusId !== offer.id
    ) {
      setAutoFetchedIds((prev) => ({ ...prev, [offer.id]: true }));
      void handleFetchSkus(offer);
    }
  };

  const handleFetchSkus = async (offer: EnrichedOffer) => {
    setFetchingSkusId(offer.id);
    setSkuNoticeMap((prev) => ({ ...prev, [offer.id]: '' }));
    try {
      const res = await onFetchOfferSkus(offer.id);
      if (!res.ok) {
        setSkuNoticeMap((prev) => ({
          ...prev,
          [offer.id]: res.error || '未能读取该页面可选型号（请先打开商品页或在「系统设置 → 账号与桌面」完成平台登录）',
        }));
      } else if (res.groups && res.groups.length > 0) {
        setPendingDimsMap((prev) => ({
          ...prev,
          [offer.id]: buildInitialDimSelection(res.groups!),
        }));
        setSkuNoticeMap((prev) => ({
          ...prev,
          [offer.id]: `已读取 ${res.groups!.length} 个配置维度，请选择对应参数后点击「确认此配置并实时查价」：`,
        }));
      } else if (!res.options || res.options.length === 0) {
        setSkuNoticeMap((prev) => ({
          ...prev,
          [offer.id]: '该商品页暂无额外可选 SKU，或可在下方手动输入型号名称。',
        }));
      } else {
        setSkuNoticeMap((prev) => ({
          ...prev,
          [offer.id]: `已拉取 ${res.options!.length} 个可选型号，点击任意型号即可切换并拉取最新报价：`,
        }));
      }
    } finally {
      setFetchingSkusId(null);
    }
  };

  const toggleEditor = (offer: EnrichedOffer) => {
    if (editingId === offer.id) {
      setEditingId(null);
      setDraft(null);
    } else {
      setSkuEditingId(null);
      setEditingId(offer.id);
      setDraft(makeDraft(offer));
    }
  };

  const handleSave = async (offerId: string) => {
    if (!draft) return;
    setSaving(true);
    try {
      await onUpdateOffer(offerId, {
        platform: draft.platform,
        title: draft.title.trim() || undefined,
        url: draft.url.trim(),
        shopName: draft.shopName,
        skuLabel: draft.skuLabel,
        specQty: Number(draft.specQty) || 1,
        specUnit: draft.specUnit || '件',
        listPrice: Number(draft.listPrice) || 0,
        fullReduction: Number(draft.fullReduction) || 0,
        coupon: Number(draft.coupon) || 0,
        subsidy: Number(draft.subsidy) || 0,
        cashback: Number(draft.cashback) || 0,
        shippingFee: Number(draft.shippingFee) || 0,
        promoRules: draft.promoRules,
        isOfficial: draft.isOfficial,
        inStock: draft.inStock,
      });
      setEditingId(null);
      setDraft(null);
    } finally {
      setSaving(false);
    }
  };

  const updateRule = (patch: Partial<PromoRules>) => {
    if (!draft) return;
    setDraft({
      ...draft,
      promoRules: { ...draft.promoRules, ...patch },
    });
  };

  const draftPreview = draft
    ? calculateNetPrice({
        listPrice: Number(draft.listPrice) || 0,
        fullReduction: Number(draft.fullReduction) || 0,
        coupon: Number(draft.coupon) || 0,
        subsidy: Number(draft.subsidy) || 0,
        cashback: Number(draft.cashback) || 0,
        shippingFee: Number(draft.shippingFee) || 0,
        specQty: Number(draft.specQty) || 1,
        specUnit: draft.specUnit || '件',
        promoRules: draft.promoRules,
      })
    : null;

  return (
    <section className="panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
          <ProductThumb
            src={groupImageUrl || offers.find((o) => Boolean(o.imageUrl))?.imageUrl}
            alt={groupName}
            size={28}
          />
          {renamingGroup ? (
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flex: 1, minWidth: 0 }}>
              <input
                type="text"
                autoFocus
                className="group-title-inline-input"
                value={groupNameDraft}
                disabled={savingGroupName}
                onChange={(e) => setGroupNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    void commitRenameGroup();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setRenamingGroup(false);
                    setGroupNameDraft(groupName);
                  }
                }}
              />
              <button
                type="button"
                className="btn-icon-xs"
                title="保存组名"
                disabled={savingGroupName}
                onClick={() => void commitRenameGroup()}
              >
                <Check size={13} color="var(--accent-deal)" />
              </button>
              <button
                type="button"
                className="btn-icon-xs"
                title="取消"
                disabled={savingGroupName}
                onClick={() => {
                  setRenamingGroup(false);
                  setGroupNameDraft(groupName);
                }}
              >
                <X size={13} />
              </button>
            </div>
          ) : (
            <h2 className="panel-title" style={{ minWidth: 0, flexWrap: 'wrap' }}>
              {onRenameGroup ? (
                <button
                  type="button"
                  className="group-title-edit-trigger"
                  onClick={() => {
                    setGroupNameDraft(groupName);
                    setRenamingGroup(true);
                  }}
                  title="点击重命名商品组"
                >
                  <span>{groupName}</span>
                  <Pencil size={12} className="group-title-edit-icon" />
                </button>
              ) : (
                <span>{groupName}</span>
              )}
              {offers.length > 0 && (
                <span style={{ fontSize: 12.5, fontWeight: 500, color: 'var(--ink-muted)' }}>
                  ({offers.length})
                </span>
              )}
              {statusBadgeText && (
                <span
                  className={groupStatus === 'purchased' ? 'pill pill-deal' : 'pill pill-neutral'}
                  style={{ fontSize: 11 }}
                >
                  {statusBadgeText}
                </span>
              )}
            </h2>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {offers.length > 1 && (
            <div className="segmented" role="group" aria-label="排序方式">
              <button
                type="button"
                className={sortBy === 'netPrice' ? 'active' : ''}
                onClick={() => onSortChange('netPrice')}
              >
                按到手价
              </button>
              <button
                type="button"
                className={sortBy === 'unitPrice' ? 'active' : ''}
                onClick={() => onSortChange('unitPrice')}
              >
                按单价
              </button>
            </div>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onSearchModel(groupName)}
            title="用当前商品名称去三平台搜同款补渠道"
          >
            <Search size={12} />
            搜同款
          </button>
          {offers.length > 1 && onCheckAllOffers && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={checkingPrices}
              onClick={onCheckAllOffers}
              title="依次刷新本组全部可采集渠道的最新价格"
            >
              <RefreshCw size={12} className={checkingPrices ? 'spin' : undefined} />
              {checkingPrices ? '巡检中...' : '刷新全部'}
            </button>
          )}
          <button type="button" className="btn btn-primary btn-sm" onClick={onAddOfferClick}>
            <Plus size={14} />
            添加报价
          </button>
          {headerExtraActions}
        </div>
      </div>

      {offers.length > 0 && health && (
        <div className="group-kpi-bar">
          <div className="group-kpi-item">
            <span className="group-kpi-label">当前最低</span>
            <div className="group-kpi-value-row">
              <strong className="num">{formatYuan(health.currentLowest)}</strong>
              {health.gapToAllTimeLow !== null && (
                health.gapToAllTimeLow <= 0 ? (
                  <span className="pill pill-deal" style={{ padding: '0 5px', fontSize: 10.5 }}>
                    当前史低
                  </span>
                ) : (
                  <span className="group-kpi-sub num">
                    距史低 +{formatYuan(health.gapToAllTimeLow)}
                  </span>
                )
              )}
            </div>
          </div>

          <div className="group-kpi-item">
            <span className="group-kpi-label">历史最低</span>
            <div className="group-kpi-value-row">
              <strong className="num">{formatYuan(health.allTimeLow)}</strong>
              {health.median90d !== null && (
                <span className="group-kpi-sub num">
                  90天中位 {formatYuan(health.median90d)}
                </span>
              )}
            </div>
          </div>

          <div className="group-kpi-item">
            <span className="group-kpi-label">心理目标价</span>
            {editingTarget ? (
              <div className="kpi-target-editor">
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  autoFocus
                  value={targetDraft}
                  placeholder="留空清除"
                  disabled={savingTarget}
                  aria-label="设置心理目标价"
                  onChange={(e) => setTargetDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void commitTargetEdit();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      setEditingTarget(false);
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn-icon-xs"
                  title="保存目标价"
                  disabled={savingTarget}
                  onClick={() => void commitTargetEdit()}
                >
                  <Check size={12} color="var(--accent-deal)" />
                </button>
                <button
                  type="button"
                  className="btn-icon-xs"
                  title="取消"
                  disabled={savingTarget}
                  onClick={() => setEditingTarget(false)}
                >
                  <X size={12} />
                </button>
              </div>
            ) : onUpdateTargetPrice ? (
              <button
                type="button"
                className="kpi-target-btn"
                onClick={() => {
                  setTargetDraft(targetPrice ? String(targetPrice) : '');
                  setEditingTarget(true);
                }}
                title="点击直接设置或修改心理目标价"
              >
                <strong
                  className="num"
                  style={{
                    color: health.targetReached ? 'var(--accent-deal)' : 'var(--ink-primary)',
                  }}
                >
                  {targetPrice ? formatYuan(targetPrice) : '点击设置'}
                </strong>
                {targetPrice ? (
                  <span
                    className={`group-kpi-sub num ${health.targetReached ? 'is-deal' : ''}`}
                  >
                    {health.targetReached
                      ? `已低 ${formatYuan(Math.abs(health.gapToTarget ?? 0))}`
                      : `差 ${formatYuan(health.gapToTarget)}`}
                  </span>
                ) : null}
                <Pencil size={11} className="kpi-target-edit-icon" />
              </button>
            ) : (
              <div className="group-kpi-value-row">
                <strong className="num">{targetPrice ? formatYuan(targetPrice) : '未设'}</strong>
              </div>
            )}
          </div>

          <div className="group-kpi-item">
            <span className="group-kpi-label">促销检测</span>
            <div className="group-kpi-value-row">
              <strong
                style={{
                  color: health.fakeDiscountDetected
                    ? 'var(--accent-alert)'
                    : 'var(--accent-deal)',
                }}
              >
                {health.fakeDiscountDetected ? '疑似先涨后降' : '正常'}
              </strong>
              {health.baselinePrice !== null && (
                <span className="group-kpi-sub num">
                  常态约 {formatYuan(health.baselinePrice)}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {offers.length === 0 ? (
        <div className="empty-state">
          暂无平台报价，点击右上角「添加平台报价」或使用顶部三平台搜索录入对比。
        </div>
      ) : (
        <>
          {(modelCounts.length > 1 || modelFilter !== '__ALL__') && (
            <div className="model-filter-bar">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)' }}>
                  按具体型号比价：
                </span>
                <button
                  type="button"
                  className={`preset-chip ${modelFilter === '__ALL__' ? 'active' : ''}`}
                  onClick={() => setModelFilter('__ALL__')}
                >
                  全部型号 ({offers.length})
                </button>
                {modelCounts.map(([label, cnt]) => (
                  <button
                    key={label}
                    type="button"
                    className={`preset-chip ${modelFilter === label ? 'active' : ''}`}
                    title={`${label} (${cnt})`}
                    onClick={() => setModelFilter(label)}
                  >
                    {label} ({cnt})
                  </button>
                ))}
              </div>

              {modelFilter !== '__ALL__' && (
                <button
                  type="button"
                  className="btn btn-sm"
                  style={{
                    borderColor: 'var(--accent-deal)',
                    color: 'var(--accent-deal)',
                    background: 'var(--accent-deal-soft)',
                  }}
                  onClick={() =>
                    onSearchModel(
                      `${groupName} ${modelFilter.replace(/·/g, ' ')}`.trim()
                    )
                  }
                >
                  <Search size={12} />
                  按此型号搜三平台比价
                </button>
              )}
            </div>
          )}

          <div className="offer-list">
            {displayedOffers.map((offer) => {
              const isEditing = editingId === offer.id;
              const isSkuEditing = skuEditingId === offer.id;
              const b = offer.breakdown;
              const isTrivialSingleUnit = offer.specQty === 1 && offer.specUnit === '件';
              const skuOptions = offer.skuOptions ?? [];
              const skuGroups = offer.skuGroups ?? [];
              const isPrefetchingSkus = prefetchingSkuIds.includes(offer.id);
              const activeDims =
                pendingDimsMap[offer.id] ||
                (skuGroups.length > 0 ? buildInitialDimSelection(skuGroups) : {});
              const selectedDimList = skuGroups
                .map((g) => ({
                  groupName: g.name,
                  value: activeDims[g.name] || '',
                }))
                .filter((item) => Boolean(item.value));
              const pendingComboLabel = selectedDimList.map((s) => s.value).join(' · ');
              const showListPriceMeta =
                b.totalDiscount > 0 || Math.abs(b.listPrice - b.netPrice) >= 0.01;
              const openTarget = resolveProductOpenUrl(offer.platform, offer.url, offer.title);
              const freshness = formatOfferFreshness(offer.lastCheckedAt || offer.updatedAt);

              return (
                <div
                  key={offer.id}
                  className={`offer-card ${offer.isLowestNet ? 'is-best' : ''}`}
                >
                  <div className="offer-card-main">
                    <div className="offer-card-info">
                      {offer.url ? (
                        <a
                          href={openTarget.href}
                          target="_blank"
                          rel="noreferrer"
                          title={
                            openTarget.isPddSearchFallback
                              ? '拼多多限制外链直看价格，点击将在拼多多站内精准定位此商品'
                              : '打开商品详情页'
                          }
                          style={{ flexShrink: 0 }}
                        >
                          <ProductThumb
                            src={offer.imageUrl || groupImageUrl}
                            alt={offer.title}
                            size={56}
                          />
                        </a>
                      ) : (
                        <ProductThumb
                          src={offer.imageUrl || groupImageUrl}
                          alt={offer.title}
                          size={56}
                        />
                      )}

                      <div className="offer-card-text">
                        <div className="offer-card-head">
                          <PlatformBadge platform={offer.platform} />
                          <span className="offer-card-shop">
                            {offer.shopName || offer.title}
                          </span>
                          {offer.isOfficial && (
                            <span className="pill pill-neutral" title="官方/自营渠道">
                              <ShieldCheck size={12} />
                              官方/自营
                            </span>
                          )}
                          {!offer.inStock && (
                            <span className="pill pill-alert">无货</span>
                          )}
                          {offer.url ? (
                            <a
                              href={openTarget.href}
                              target="_blank"
                              rel="noreferrer"
                              className="offer-card-ext-link"
                              title={
                                openTarget.isPddSearchFallback
                                  ? '拼多多限制外链直看价格，点击将在拼多多站内精准定位此商品'
                                  : '打开商品详情页'
                              }
                            >
                              {openTarget.isPddSearchFallback ? '站内直达' : '直达'}
                              <ExternalLink size={11} />
                            </a>
                          ) : (
                            <a
                              href={buildPlatformSearchUrl(offer.platform, offer.title, offer.shopName)}
                              target="_blank"
                              rel="noreferrer"
                              title="该报价暂无原始链接（如截图识别/手动录入），点此去平台搜索，或在右侧「公式试算」补录商品链接"
                              className="offer-card-ext-link is-muted"
                            >
                              去平台搜
                              <ExternalLink size={11} />
                            </a>
                          )}
                          {freshness && (
                            <span
                              className={`offer-freshness ${freshness.isStale ? 'is-stale' : ''}`}
                              title={`上次更新：${freshness.fullTime}${freshness.isStale ? '（已超过24小时，建议刷新核价）' : ''}`}
                            >
                              {freshness.label}
                            </span>
                          )}
                        </div>

                        <div className="offer-card-title" title={offer.title}>
                          {offer.title}
                        </div>

                        <div className="offer-card-tags">
                          <span className="offer-card-sku">{offer.skuLabel || '标准版'}</span>
                          <button
                            type="button"
                            className={`preset-chip ${isSkuEditing ? 'active' : ''}`}
                            style={{ padding: '1px 8px', fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 3 }}
                            onClick={() => toggleSkuEditor(offer)}
                            title={
                              isPrefetchingSkus
                                ? '正在后台同步该商品页的可选型号，完成后点击可直接选择'
                                : '读取商品页所有可选型号并切换比价'
                            }
                          >
                            {isPrefetchingSkus ? (
                              <Loader2 size={10} className="spin" />
                            ) : (
                              <SlidersHorizontal size={10} />
                            )}
                            {isPrefetchingSkus ? '同步型号中' : '选型号'}
                            <ChevronDown size={10} />
                          </button>
                          {!isTrivialSingleUnit && (
                            <span className="offer-card-spec num">
                              {offer.specQty} {offer.specUnit}
                            </span>
                          )}
                          {b.promoSteps.map((st, idx) => (
                            <span key={idx} className="discount-chip num">
                              {st.label} {st.amount < 0 ? st.amount : st.amount > 0 ? `+${st.amount}` : ''}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="offer-card-side">
                      <div className="offer-card-price-block">
                        <div className="offer-card-price-row num">
                          <span className={`net-price-main ${offer.isLowestNet ? 'is-best' : ''}`}>
                            {formatYuan(b.netPrice)}
                          </span>
                          {displayedOffers.length > 1 && offer.isLowestNet ? (
                            <span className="pill pill-deal">最低到手</span>
                          ) : offer.diffFromLowestNet > 0 ? (
                            <span className="offer-card-diff">
                              +{formatYuan(offer.diffFromLowestNet)}
                            </span>
                          ) : null}
                          {offer.isLowestUnit && (sortBy === 'unitPrice' || !offer.isLowestNet) && (
                            <span className="pill pill-deal">单价最优</span>
                          )}
                        </div>
                        {(() => {
                          const showUnitMeta =
                            b.unitPrice !== null &&
                            b.unitLabel &&
                            !(isTrivialSingleUnit && b.unitLabel === '元/件');
                          if (!showListPriceMeta && !showUnitMeta) return null;
                          return (
                            <div className="offer-card-price-meta num">
                              {showListPriceMeta && (
                                <span>
                                  标价 {formatYuan(b.listPrice)}
                                  {b.totalDiscount > 0 ? `（省 ${formatYuan(b.totalDiscount)}）` : ''}
                                </span>
                              )}
                              {showListPriceMeta && showUnitMeta && (
                                <span style={{ opacity: 0.45 }}>·</span>
                              )}
                              {showUnitMeta && (
                                <span>
                                  {b.unitPrice!.toFixed(2)} {b.unitLabel}
                                </span>
                              )}
                            </div>
                          );
                        })()}
                      </div>

                      <div className="offer-card-actions">
                        {groupStatus === 'watching' && onMarkOfferPurchased && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => void onMarkOfferPurchased(offer)}
                            title="按此渠道到手价标记为已购买"
                          >
                            <ShoppingBag size={12} />
                            标记已购
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => toggleEditor(offer)}
                          title="展开优惠与凑单公式试算"
                        >
                          <Calculator size={13} />
                          {isEditing ? '收起' : '试算'}
                        </button>
                        {offer.url && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={refreshingId === offer.id}
                            onClick={async () => {
                              setRefreshingId(offer.id);
                              try {
                                await onRefreshOffer(offer.id);
                              } finally {
                                setRefreshingId(null);
                              }
                            }}
                            title="精准刷新该链接最新详情价"
                          >
                            <RefreshCw size={12} />
                            {refreshingId === offer.id ? '同步中' : '刷新'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          aria-label="删除报价"
                          onClick={() => {
                            if (confirm(`确认删除「${offer.shopName || offer.title}」报价吗？`)) {
                              void onDeleteOffer(offer.id);
                            }
                          }}
                        >
                          <Trash2 size={14} color="var(--ink-muted)" />
                        </button>
                      </div>
                    </div>
                  </div>

                    {isSkuEditing && (
                      <div className="offer-card-drawer sku-drawer-row">
                        <div>
                          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 10 }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                              <span style={{ fontSize: 12.5, fontWeight: 700 }}>
                                选择具体型号 / SKU
                              </span>
                              {offer.url && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  disabled={
                                    fetchingSkusId === offer.id ||
                                    isPrefetchingSkus ||
                                    !desktopReady
                                  }
                                  onClick={() => void handleFetchSkus(offer)}
                                  title={
                                    desktopReady
                                      ? '后台打开详情页读取所有可选颜色/容量/配置 SKU'
                                      : '当前仅支持在桌面端读取可选型号'
                                  }
                                >
                                  {fetchingSkusId === offer.id || isPrefetchingSkus ? (
                                    <Loader2 size={12} className="spin" />
                                  ) : (
                                    <RefreshCw size={12} />
                                  )}
                                  {isPrefetchingSkus
                                    ? '后台加载型号中...'
                                    : fetchingSkusId === offer.id
                                      ? '读取页面配置中...'
                                      : skuGroups.length > 0 || skuOptions.length > 0
                                        ? '重新读取页面配置'
                                        : '从商品页读取可选型号'}
                                </button>
                              )}
                              {skuGroups.length === 0 && (
                                <button
                                  type="button"
                                  className="btn btn-sm"
                                  style={{
                                    borderColor: 'var(--accent-deal)',
                                    color: 'var(--accent-deal)',
                                    background: 'var(--accent-deal-soft)',
                                  }}
                                  onClick={() =>
                                    onSearchModel(
                                      `${groupName} ${cleanSkuSearchTokens(customSkuInput || offer.skuLabel || '')}`.trim()
                                    )
                                  }
                                >
                                  <Search size={12} />
                                  按此型号搜三平台比价
                                </button>
                              )}
                            </div>

                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              {(skuGroups.length === 0 && skuOptions.length === 0) ||
                              manualSkuOpenId === offer.id ? (
                                <>
                                  <input
                                    value={customSkuInput}
                                    placeholder="手动输入型号，如 20000mAh 22.5W"
                                    style={{
                                      border: '1px solid var(--border-strong)',
                                      borderRadius: 'var(--radius-sm)',
                                      padding: '4px 8px',
                                      fontSize: 12,
                                      width: 220,
                                    }}
                                    onChange={(e) => setCustomSkuInput(e.target.value)}
                                  />
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    onClick={async () => {
                                      const nextLabel = customSkuInput.trim();
                                      await onUpdateOffer(offer.id, { skuLabel: nextLabel });
                                      setModelFilter(nextLabel || '__ALL__');
                                      setSkuNoticeMap((prev) => ({
                                        ...prev,
                                        [offer.id]: `已保存型号「${nextLabel || '标准版'}」`,
                                      }));
                                    }}
                                  >
                                    保存型号
                                  </button>
                                  {(skuGroups.length > 0 || skuOptions.length > 0) && (
                                    <button
                                      type="button"
                                      className="btn btn-sm btn-ghost"
                                      onClick={() => setManualSkuOpenId(null)}
                                    >
                                      收起
                                    </button>
                                  )}
                                </>
                              ) : (
                                <button
                                  type="button"
                                  className="btn btn-sm btn-ghost"
                                  onClick={() => {
                                    setCustomSkuInput(offer.skuLabel || '');
                                    setManualSkuOpenId(offer.id);
                                  }}
                                >
                                  <Pencil size={11} />
                                  手动输入型号
                                </button>
                              )}
                            </div>
                          </div>

                          {skuNoticeMap[offer.id] && (
                            <div style={{ marginTop: 8, fontSize: 12, color: 'var(--ink-secondary)' }}>
                              {skuNoticeMap[offer.id]}
                            </div>
                          )}

                          {skuGroups.length > 0 ? (
                            <>
                              <div className="sku-group-list">
                                {skuGroups.map((group) => {
                                  const selectedVal = activeDims[group.name] || '';
                                  return (
                                    <div key={group.name} className="sku-group-row">
                                      <div className="sku-group-name">{group.name}</div>
                                      <div className="sku-group-options">
                                        {group.options.map((opt) => {
                                          const isSelected = selectedVal === opt.value;
                                          return (
                                            <button
                                              key={opt.value}
                                              type="button"
                                              disabled={opt.inStock === false || Boolean(selectingSkuKey)}
                                              className={`sku-chip ${isSelected ? 'active' : ''}`}
                                              onClick={() => {
                                                setPendingDimsMap((prev) => ({
                                                  ...prev,
                                                  [offer.id]: {
                                                    ...activeDims,
                                                    [group.name]: opt.value,
                                                  },
                                                }));
                                              }}
                                            >
                                              <span>{opt.value}</span>
                                              {opt.inStock === false && <span>(无货)</span>}
                                            </button>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>

                              <div className="sku-confirm-bar">
                                <div className="sku-selected-summary">
                                  已选组合：<strong>{pendingComboLabel || offer.skuLabel || '未选择'}</strong>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                  <button
                                    type="button"
                                    className="btn btn-primary btn-sm"
                                    disabled={!pendingComboLabel || Boolean(selectingSkuKey)}
                                    onClick={async () => {
                                      if (!pendingComboLabel) return;
                                      setSelectingSkuKey(offer.id);
                                      setCustomSkuInput(pendingComboLabel);
                                      try {
                                        await onSelectOfferSku(offer.id, {
                                          label: pendingComboLabel,
                                          selections: selectedDimList,
                                        });
                                        setModelFilter(pendingComboLabel);
                                      } finally {
                                        setSelectingSkuKey(null);
                                      }
                                    }}
                                  >
                                    {selectingSkuKey === offer.id && (
                                      <Loader2 size={12} className="spin" />
                                    )}
                                    {selectingSkuKey === offer.id
                                      ? '正在页面切换配置并查价...'
                                      : '确认此配置并实时查价'}
                                  </button>
                                  <button
                                    type="button"
                                    className="btn btn-sm"
                                    style={{
                                      borderColor: 'var(--accent-deal)',
                                      color: 'var(--accent-deal)',
                                      background: 'var(--accent-deal-soft)',
                                    }}
                                    disabled={!pendingComboLabel && !offer.skuLabel}
                                    onClick={() =>
                                      onSearchModel(
                                        `${groupName} ${cleanSkuSearchTokens(pendingComboLabel || offer.skuLabel || '')}`.trim()
                                      )
                                    }
                                  >
                                    <Search size={12} />
                                    按此配置搜三平台比价
                                  </button>
                                </div>
                              </div>
                            </>
                          ) : skuOptions.length > 0 ? (
                            <div className="sku-chip-grid">
                              {skuOptions.map((opt) => {
                                const key = `${offer.id}:${opt.label}`;
                                const isActive =
                                  (offer.skuLabel || '').trim() === opt.label.trim();
                                const isSwitching = selectingSkuKey === key;
                                return (
                                  <button
                                    key={opt.label}
                                    type="button"
                                    disabled={opt.inStock === false || Boolean(selectingSkuKey)}
                                    className={`sku-chip ${isActive ? 'active' : ''}`}
                                    onClick={async () => {
                                      setSelectingSkuKey(key);
                                      setCustomSkuInput(opt.label);
                                      try {
                                        await onSelectOfferSku(offer.id, opt);
                                        setModelFilter(opt.label);
                                      } finally {
                                        setSelectingSkuKey(null);
                                      }
                                    }}
                                  >
                                    <span>{opt.label}</span>
                                    {opt.price !== undefined && opt.price !== null && opt.price > 0 && (
                                      <span className="num" style={{ opacity: 0.85 }}>
                                        ¥{opt.price}
                                      </span>
                                    )}
                                    {opt.inStock === false && <span>(无货)</span>}
                                    {isSwitching && <Loader2 size={11} className="spin" />}
                                  </button>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                      </div>
                    )}

                    {isEditing && draft && draftPreview && (
                      <div className="offer-card-drawer calc-drawer-row">
                        <div>
                          {(() => {
                            const memTexts = userMemories
                              .filter((m) => m.enabled)
                              .map((m) => m.content)
                              .join(' ');
                            const has88Vip =
                              /88vip/i.test(memTexts) &&
                              (offer.platform === 'taobao' || offer.platform === 'tmall') &&
                              draft.promoRules.memberDiscountRate !== 0.95;
                            const hasPlus =
                              /plus/i.test(memTexts) &&
                              offer.platform === 'jd' &&
                              draft.promoRules.memberDiscountRate !== 0.95;
                            const hasGovSub =
                              /国补|国家补贴|以旧换新/.test(memTexts) &&
                              !draft.promoRules.govSubsidyRate;
                            if (!has88Vip && !hasPlus && !hasGovSub) return null;
                            return (
                              <div className="memory-hint-bar">
                                <span style={{ fontWeight: 600 }}>AI 记忆智能提示：</span>
                                {has88Vip && (
                                  <button
                                    type="button"
                                    className="preset-chip active"
                                    onClick={() => updateRule({ memberDiscountRate: 0.95 })}
                                  >
                                    你有 88VIP → 一键套用 95 折
                                  </button>
                                )}
                                {hasPlus && (
                                  <button
                                    type="button"
                                    className="preset-chip active"
                                    onClick={() => updateRule({ memberDiscountRate: 0.95 })}
                                  >
                                    你有京东 PLUS → 一键套用 95 折
                                  </button>
                                )}
                                {hasGovSub && (
                                  <button
                                    type="button"
                                    className="preset-chip active"
                                    onClick={() =>
                                      updateRule({ govSubsidyRate: 0.15, govSubsidyCap: 2000 })
                                    }
                                  >
                                    关注国补 → 一键套用 15% 国补
                                  </button>
                                )}
                              </div>
                            );
                          })()}
                          <div style={{ marginBottom: 8, fontSize: 12, fontWeight: 600, color: 'var(--ink-muted)' }}>
                            快捷促销公式（点击一键叠加/取消）
                          </div>
                          <div className="promo-presets">
                            <button
                              type="button"
                              className={`preset-chip ${
                                draft.promoRules.everyFullThreshold === 300 &&
                                draft.promoRules.everyFullMinus === 50
                                  ? 'active'
                                  : ''
                              }`}
                              onClick={() => {
                                const on =
                                  draft.promoRules.everyFullThreshold === 300 &&
                                  draft.promoRules.everyFullMinus === 50;
                                updateRule(
                                  on
                                    ? { everyFullThreshold: 0, everyFullMinus: 0 }
                                    : { everyFullThreshold: 300, everyFullMinus: 50 }
                                );
                              }}
                            >
                              每满300减50
                            </button>

                            <button
                              type="button"
                              className={`preset-chip ${draft.promoRules.allowCoudanProrate ? 'active' : ''}`}
                              onClick={() =>
                                updateRule({ allowCoudanProrate: !draft.promoRules.allowCoudanProrate })
                              }
                            >
                              允许凑单按比例分摊
                            </button>

                            <button
                              type="button"
                              className={`preset-chip ${
                                draft.promoRules.memberDiscountRate === 0.95 ? 'active' : ''
                              }`}
                              onClick={() =>
                                updateRule({
                                  memberDiscountRate:
                                    draft.promoRules.memberDiscountRate === 0.95 ? 1 : 0.95,
                                })
                              }
                            >
                              88VIP / PLUS 95折
                            </button>

                            <button
                              type="button"
                              className={`preset-chip ${
                                draft.promoRules.govSubsidyRate === 0.15 ? 'active' : ''
                              }`}
                              onClick={() =>
                                updateRule({
                                  govSubsidyRate:
                                    draft.promoRules.govSubsidyRate === 0.15 ? 0 : 0.15,
                                  govSubsidyCap: 2000,
                                })
                              }
                            >
                              国补 15%（封顶2000）
                            </button>

                            <button
                              type="button"
                              className={`preset-chip ${
                                draft.promoRules.govSubsidyRate === 0.2 ? 'active' : ''
                              }`}
                              onClick={() =>
                                updateRule({
                                  govSubsidyRate:
                                    draft.promoRules.govSubsidyRate === 0.2 ? 0 : 0.2,
                                  govSubsidyCap: 2000,
                                })
                              }
                            >
                              国补 20%（封顶2000）
                            </button>

                            <button
                              type="button"
                              className={`preset-chip ${
                                draft.promoRules.bundleBuyQty === 2 &&
                                draft.promoRules.bundleDiscountRate === 0.8
                                  ? 'active'
                                  : ''
                              }`}
                              onClick={() => {
                                const on =
                                  draft.promoRules.bundleBuyQty === 2 &&
                                  draft.promoRules.bundleDiscountRate === 0.8;
                                updateRule(
                                  on
                                    ? { bundleBuyQty: 1, bundleDiscountRate: 1 }
                                    : { bundleBuyQty: 2, bundleDiscountRate: 0.8 }
                                );
                              }}
                            >
                              拍2件8折
                            </button>
                          </div>

                          <div className="calc-grid">
                            <div className="field" style={{ gridColumn: '1 / -1' }}>
                              <label>商品标题/描述</label>
                              <input
                                value={draft.title}
                                placeholder="输入商品完整标题描述"
                                onChange={(e) => setDraft({ ...draft, title: e.target.value })}
                              />
                            </div>
                            <div className="field" style={{ gridColumn: '1 / -1' }}>
                              <label>商品链接 (URL)</label>
                              <input
                                value={draft.url}
                                placeholder="粘贴京东/淘宝/拼多多商品链接后，即可开启「直达」与「精准刷新」"
                                onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>平台</label>
                              <select
                                value={draft.platform}
                                onChange={(e) =>
                                  setDraft({ ...draft, platform: e.target.value as Platform })
                                }
                              >
                                <option value="jd">京东</option>
                                <option value="tmall">天猫</option>
                                <option value="taobao">淘宝</option>
                                <option value="pdd">拼多多</option>
                                <option value="other">其他</option>
                              </select>
                            </div>
                            <div className="field">
                              <label>店铺名称</label>
                              <input
                                value={draft.shopName}
                                onChange={(e) => setDraft({ ...draft, shopName: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>页面标价 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.listPrice}
                                onChange={(e) => setDraft({ ...draft, listPrice: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>手动满减 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.fullReduction}
                                onChange={(e) =>
                                  setDraft({ ...draft, fullReduction: e.target.value })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>店铺/品类券 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.coupon}
                                onChange={(e) => setDraft({ ...draft, coupon: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>百亿/平台补贴 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.subsidy}
                                onChange={(e) => setDraft({ ...draft, subsidy: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>确认返现/京豆 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.cashback}
                                onChange={(e) => setDraft({ ...draft, cashback: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>赠品折价抵扣 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.promoRules.giftValueDeduction ?? 0}
                                onChange={(e) =>
                                  updateRule({ giftValueDeduction: Number(e.target.value) || 0 })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>运费 (¥)</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.shippingFee}
                                onChange={(e) =>
                                  setDraft({ ...draft, shippingFee: e.target.value })
                                }
                              />
                            </div>
                            <div className="field">
                              <label>净含量/数量</label>
                              <input
                                type="number"
                                step="0.01"
                                value={draft.specQty}
                                onChange={(e) => setDraft({ ...draft, specQty: e.target.value })}
                              />
                            </div>
                            <div className="field">
                              <label>规格单位</label>
                              <input
                                value={draft.specUnit}
                                onChange={(e) => setDraft({ ...draft, specUnit: e.target.value })}
                              />
                            </div>
                          </div>

                          <div
                            style={{
                              marginTop: 12,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'space-between',
                              flexWrap: 'wrap',
                              gap: 12,
                            }}
                          >
                            <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 13, flexWrap: 'wrap' }}>
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <input
                                  type="checkbox"
                                  checked={draft.isOfficial}
                                  onChange={(e) =>
                                    setDraft({ ...draft, isOfficial: e.target.checked })
                                  }
                                />
                                官方/自营
                              </label>
                              <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                                <input
                                  type="checkbox"
                                  checked={draft.inStock}
                                  onChange={(e) =>
                                    setDraft({ ...draft, inStock: e.target.checked })
                                  }
                                />
                                有货
                              </label>
                              <span className="num" style={{ fontWeight: 700, color: 'var(--accent-deal)' }}>
                                公式试算到手：{formatYuan(draftPreview.netPrice)}
                                {draftPreview.unitPrice !== null && draftPreview.unitLabel
                                  ? `（${draftPreview.unitPrice.toFixed(2)} ${draftPreview.unitLabel}）`
                                  : ''}
                              </span>
                            </div>

                            <div style={{ display: 'flex', gap: 8 }}>
                              <button
                                type="button"
                                className="btn btn-sm"
                                onClick={() => {
                                  setEditingId(null);
                                  setDraft(null);
                                }}
                              >
                                取消
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                disabled={saving}
                                onClick={() => void handleSave(offer.id)}
                              >
                                {saving ? '保存中...' : '保存并记录价格快照'}
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
}
