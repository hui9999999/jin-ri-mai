import { useMemo, useState, type MouseEvent } from 'react';
import { Check, Image as ImageIcon, Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { LOGISTICS_STATUS_LABELS, type GroupSummary } from '@shared/types';
import { PlatformBadge, formatYuan } from './PlatformBadge';
import { ProductThumb } from './ProductThumb';

export type RailFilter = 'watching' | 'target' | 'purchased' | 'fake' | 'archived';
export type RailSort = 'updated' | 'price_asc' | 'target_gap';

interface WatchlistRailProps {
  groups: GroupSummary[];
  selectedId: string | null;
  filter: RailFilter;
  missingImageCount?: number;
  backfillingImages?: boolean;
  onFilterChange: (f: RailFilter) => void;
  onSelect: (id: string) => void;
  onCreateGroup: () => void;
  onBackfillImages?: () => void;
  onUpdateTargetPrice?: (groupId: string, targetPrice: number | null) => Promise<void> | void;
  onDeleteGroup?: (group: GroupSummary) => Promise<void> | void;
}

function MiniSparkline({ values, alert }: { values: number[]; alert: boolean }) {
  if (values.length < 2) return null;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const w = 64;
  const h = 20;
  const points = values
    .map((v, idx) => {
      const x = (idx / (values.length - 1)) * w;
      const y = h - ((v - min) / span) * (h - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(' ');

  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true">
      <polyline
        fill="none"
        stroke={alert ? 'var(--accent-alert)' : 'var(--accent-deal)'}
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
        points={points}
      />
    </svg>
  );
}

export function WatchlistRail({
  groups,
  selectedId,
  filter,
  missingImageCount = 0,
  backfillingImages = false,
  onFilterChange,
  onSelect,
  onCreateGroup,
  onBackfillImages,
  onUpdateTargetPrice,
  onDeleteGroup,
}: WatchlistRailProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortMode, setSortMode] = useState<RailSort>('updated');
  const [editingTargetId, setEditingTargetId] = useState<string | null>(null);
  const [editingTargetDraft, setEditingTargetDraft] = useState('');
  const [savingTargetId, setSavingTargetId] = useState<string | null>(null);

  const startEditTarget = (g: GroupSummary, e: MouseEvent) => {
    e.stopPropagation();
    setEditingTargetId(g.id);
    setEditingTargetDraft(g.targetPrice !== null ? String(g.targetPrice) : '');
  };

  const cancelEditTarget = () => {
    setEditingTargetId(null);
    setEditingTargetDraft('');
  };

  const commitEditTarget = async (g: GroupSummary) => {
    if (!onUpdateTargetPrice || savingTargetId === g.id) return;
    const raw = editingTargetDraft.trim();
    const nextVal = raw === '' ? null : Number(raw);
    if (nextVal !== null && (!Number.isFinite(nextVal) || nextVal <= 0)) {
      cancelEditTarget();
      return;
    }
    if (nextVal === g.targetPrice) {
      cancelEditTarget();
      return;
    }
    setSavingTargetId(g.id);
    try {
      await onUpdateTargetPrice(g.id, nextVal);
      setEditingTargetId(null);
      setEditingTargetDraft('');
    } finally {
      setSavingTargetId(null);
    }
  };

  const watchingGroups = useMemo(
    () => groups.filter((g) => g.status === 'watching'),
    [groups]
  );
  const purchasedGroups = useMemo(
    () => groups.filter((g) => g.status === 'purchased'),
    [groups]
  );
  const targetCount = watchingGroups.filter((g) => g.targetReached).length;
  const fakeCount = watchingGroups.filter((g) => g.fakeDiscountDetected).length;
  const archivedCount = groups.filter((g) => g.status === 'archived').length;

  const filtered = useMemo(() => {
    const kw = searchQuery.trim().toLowerCase();
    const list = groups.filter((g) => {
      if (filter === 'archived') {
        if (g.status !== 'archived') return false;
      } else if (filter === 'purchased') {
        if (g.status !== 'purchased') return false;
      } else {
        if (g.status !== 'watching') return false;
        if (filter === 'target' && !g.targetReached) return false;
        if (filter === 'fake' && !g.fakeDiscountDetected) return false;
      }
      if (!kw) return true;
      return (
        g.name.toLowerCase().includes(kw) ||
        g.category.toLowerCase().includes(kw) ||
        g.specSummary.toLowerCase().includes(kw)
      );
    });

    if (sortMode === 'price_asc') {
      return [...list].sort(
        (a, b) =>
          (a.lowestNetPrice ?? Number.POSITIVE_INFINITY) -
          (b.lowestNetPrice ?? Number.POSITIVE_INFINITY)
      );
    }
    if (sortMode === 'target_gap') {
      const gapRatio = (g: GroupSummary) => {
        if (!g.targetPrice || g.lowestNetPrice === null || g.targetPrice <= 0) {
          return Number.POSITIVE_INFINITY;
        }
        return (g.lowestNetPrice - g.targetPrice) / g.targetPrice;
      };
      return [...list].sort((a, b) => gapRatio(a) - gapRatio(b));
    }
    return list;
  }, [groups, filter, searchQuery, sortMode]);

  return (
    <aside className="rail">
      <div className="rail-header">
        <div className="rail-title-row">
          <span className="rail-title">
            关注清单（{watchingGroups.length + purchasedGroups.length}）
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
            {missingImageCount > 0 && onBackfillImages && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={backfillingImages}
                onClick={onBackfillImages}
                title={`有 ${missingImageCount} 个商品缺封面图，点击温和节流补抓`}
                style={{ padding: '4px 7px', fontSize: 11.5 }}
              >
                {backfillingImages ? (
                  <Loader2 size={12} className="spin" />
                ) : (
                  <ImageIcon size={12} />
                )}
                {backfillingImages ? '补图中' : `补图(${missingImageCount})`}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              onClick={onCreateGroup}
              title="新建关注商品组 / 录入报价"
            >
              <Plus size={14} />
              新建
            </button>
          </div>
        </div>

        <div className="rail-search-row">
          <div className="rail-search-input-wrap">
            <Search size={13} color="var(--ink-muted)" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="筛选商品..."
              aria-label="筛选关注清单"
            />
            {searchQuery && (
              <button
                type="button"
                className="btn-icon-xs"
                aria-label="清除筛选"
                onClick={() => setSearchQuery('')}
              >
                <X size={11} />
              </button>
            )}
          </div>
          <select
            className="rail-sort-select"
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as RailSort)}
            aria-label="关注清单排序"
          >
            <option value="updated">最近更新</option>
            <option value="price_asc">最低到手价</option>
            <option value="target_gap">最接近目标价</option>
          </select>
        </div>

        <div className="filter-tabs" role="tablist">
          <button
            type="button"
            className={`filter-tab ${filter === 'watching' ? 'active' : ''}`}
            onClick={() => onFilterChange('watching')}
          >
            盯盘({watchingGroups.length})
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'target' ? 'active' : ''}`}
            onClick={() => onFilterChange('target')}
          >
            达标({targetCount})
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'purchased' ? 'active' : ''}`}
            onClick={() => onFilterChange('purchased')}
          >
            已购({purchasedGroups.length})
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'fake' ? 'active' : ''}`}
            onClick={() => onFilterChange('fake')}
          >
            防坑({fakeCount})
          </button>
        </div>
      </div>

      <div className="rail-list">
        {filtered.length === 0 ? (
          <div className="empty-state" style={{ padding: '32px 16px', fontSize: 13 }}>
            当前筛选下暂无商品组
          </div>
        ) : (
          filtered.map((g) => (
            <div
              key={g.id}
              role="button"
              tabIndex={0}
              className={`rail-item ${g.id === selectedId ? 'selected' : ''}`}
              onClick={() => onSelect(g.id)}
              onKeyDown={(e) => {
                if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
                  e.preventDefault();
                  onSelect(g.id);
                }
              }}
            >
              <div className="rail-item-layout">
                <ProductThumb src={g.imageUrl} alt={g.name} size={48} />
                <div className="rail-item-content">
                  <div className="rail-item-top">
                    <span className="rail-item-name">{g.name}</span>
                    <span className="rail-item-top-right">
                      {g.cheapestPlatform && <PlatformBadge platform={g.cheapestPlatform} />}
                      {onDeleteGroup && (
                        <button
                          type="button"
                          className="rail-delete-btn"
                          title="删除此比价组"
                          aria-label={`删除 ${g.name}`}
                          onClick={(e) => {
                            e.stopPropagation();
                            void onDeleteGroup(g);
                          }}
                        >
                          <Trash2 size={12} />
                        </button>
                      )}
                    </span>
                  </div>

                  <div className="rail-item-price-row">
                    <span className="rail-price num">
                      {formatYuan(g.lowestNetPrice)}
                    </span>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                      {(() => {
                        if (g.sparkline.length >= 2 && g.lowestNetPrice !== null) {
                          const prev = g.sparkline[g.sparkline.length - 2];
                          const delta = Math.round((g.lowestNetPrice - prev) * 100) / 100;
                          const minSpark = Math.min(...g.sparkline);
                          const maxSpark = Math.max(...g.sparkline);
                          if (delta <= -1) {
                            return (
                              <span className="rail-delta is-down num" title="较上次记录下降">
                                ↓{formatYuan(Math.abs(delta))}
                              </span>
                            );
                          }
                          if (delta >= 1) {
                            return (
                              <span className="rail-delta is-up num" title="较上次记录上涨">
                                ↑{formatYuan(delta)}
                              </span>
                            );
                          }
                          if (g.lowestNetPrice <= minSpark && maxSpark > minSpark) {
                            return (
                              <span className="pill pill-deal" style={{ padding: '0 5px', fontSize: 10 }}>
                                近低
                              </span>
                            );
                          }
                        }
                        return null;
                      })()}
                      <MiniSparkline
                        values={g.sparkline}
                        alert={g.fakeDiscountDetected}
                      />
                    </div>
                  </div>

                  <div className="rail-meta-row">
                    <span>
                      {g.offerCount} 个渠道
                      {g.lowestUnitPrice !== null &&
                      g.lowestUnitLabel &&
                      (g.lowestUnitLabel !== '元/件' ||
                        g.lowestUnitPrice !== g.lowestNetPrice)
                        ? ` · ${g.lowestUnitPrice}${g.lowestUnitLabel}`
                        : ''}
                    </span>
                    <span className="rail-meta-right">
                      {g.status === 'purchased' ? (
                        <>
                          {g.shipmentStalled ? (
                            <span className="pill pill-alert">
                              滞留 {g.shipmentStalledHours ?? 48}h
                            </span>
                          ) : g.shipmentStatus ? (
                            <span
                              className={`pill ${
                                g.shipmentStatus === 'delivered' ||
                                g.shipmentStatus === 'out_for_delivery'
                                  ? 'pill-deal'
                                  : 'pill-neutral'
                              }`}
                            >
                              {LOGISTICS_STATUS_LABELS[g.shipmentStatus]}
                            </span>
                          ) : null}
                          {g.priceProtectClaimable && g.priceProtectClaimable > 0 ? (
                            <span className="pill pill-deal">可退差 {formatYuan(g.priceProtectClaimable)}</span>
                          ) : g.priceProtectDaysLeft !== null && g.priceProtectDaysLeft > 0 ? (
                            <span className="pill pill-neutral">价保剩 {g.priceProtectDaysLeft} 天</span>
                          ) : !g.shipmentStatus ? (
                            <span className="pill pill-neutral">已购买</span>
                          ) : null}
                          {onUpdateTargetPrice && (
                            <button
                              type="button"
                              className="rail-target-trigger"
                              onClick={(e) => startEditTarget(g, e)}
                              title="点击设置或修改心理目标价"
                            >
                              <Pencil size={10} className="rail-target-edit-icon" />
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          {g.fakeDiscountDetected && (
                            <span className="pill pill-alert">防坑</span>
                          )}
                          {onUpdateTargetPrice ? (
                            <button
                              type="button"
                              className="rail-target-trigger"
                              onClick={(e) => startEditTarget(g, e)}
                              title="点击设置或修改心理目标价"
                            >
                              {g.targetReached && g.targetPrice ? (
                                <span className="pill pill-deal">
                                  已达目标 {formatYuan(g.targetPrice)}
                                </span>
                              ) : g.targetPrice ? (
                                <span className="num">目标 {formatYuan(g.targetPrice)}</span>
                              ) : (
                                <span>未设目标价</span>
                              )}
                              <Pencil size={10} className="rail-target-edit-icon" />
                            </button>
                          ) : g.fakeDiscountDetected ? (
                            <span className="pill pill-alert">警惕先涨后降</span>
                          ) : g.targetReached ? (
                            <span className="pill pill-deal">已达目标价</span>
                          ) : g.targetPrice ? (
                            <span className="num">目标 {formatYuan(g.targetPrice)}</span>
                          ) : (
                            <span>未设目标价</span>
                          )}
                        </>
                      )}
                    </span>
                  </div>

                  {editingTargetId === g.id && (
                    <div
                      className="rail-target-editor"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <span style={{ fontSize: 11, color: 'var(--ink-muted)', flexShrink: 0 }}>
                        目标价 ¥
                      </span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        autoFocus
                        value={editingTargetDraft}
                        placeholder="留空清除"
                        disabled={savingTargetId === g.id}
                        aria-label={`设置 ${g.name} 心理目标价`}
                        onChange={(e) => setEditingTargetDraft(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void commitEditTarget(g);
                          } else if (e.key === 'Escape') {
                            e.preventDefault();
                            cancelEditTarget();
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="btn-icon-xs"
                        title="保存目标价"
                        disabled={savingTargetId === g.id}
                        onClick={() => void commitEditTarget(g)}
                      >
                        <Check size={12} color="var(--accent-deal)" />
                      </button>
                      <button
                        type="button"
                        className="btn-icon-xs"
                        title="取消"
                        disabled={savingTargetId === g.id}
                        onClick={cancelEditTarget}
                      >
                        <X size={12} />
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          ))
        )}
      </div>
      {(archivedCount > 0 || filter === 'archived') && (
        <div className="rail-footer">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            style={{ width: '100%', justifyContent: 'center', fontSize: 12, color: 'var(--ink-muted)' }}
            onClick={() => onFilterChange(filter === 'archived' ? 'watching' : 'archived')}
          >
            {filter === 'archived'
              ? '← 返回盯盘列表'
              : `查看已归档（${archivedCount}）`}
          </button>
        </div>
      )}
    </aside>
  );
}
