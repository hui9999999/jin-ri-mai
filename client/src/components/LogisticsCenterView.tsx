import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
  Truck,
  X,
} from 'lucide-react';
import { CARRIER_OPTIONS, guessCarrierFromTrackingNo } from '@shared/logistics';
import {
  LOGISTICS_STATUS_LABELS,
  type GroupSummary,
  type LogisticsStatus,
  type Platform,
  type ShipmentRecord,
} from '@shared/types';
import { PlatformBadge, formatYuan } from './PlatformBadge';
import { ProductThumb } from './ProductThumb';
import { LogisticsSummaryTable } from './LogisticsSummaryTable';

type CenterFilter = 'all' | 'in_transit' | 'out_for_delivery' | 'stalled' | 'delivered';

interface LogisticsCenterViewProps {
  groups: GroupSummary[];
  shipments: ShipmentRecord[];
  stalledThresholdHours: number;
  extAvailable?: boolean;
  notice?: string | null;
  onDismissNotice?: () => void;
  onSelectGroup: (groupId: string) => void;
  onSaveShipment: (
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
  ) => Promise<void>;
  onCreatePurchasedWithShipment: (payload: {
    groupName: string;
    platform: Platform;
    purchasedPrice: number | null;
    trackingNo: string;
    carrierCode: string;
    phoneLast4: string;
    status: LogisticsStatus;
    latestTrace?: string;
    orderUrl?: string;
  }) => Promise<void>;
  onRefreshShipment: (groupId: string) => Promise<void>;
  onRefreshAllShipments: () => Promise<void>;
  onSyncOpenOrderTabs?: () => Promise<void>;
  onDeleteShipment: (groupId: string) => Promise<void>;
  onUpdatePurchasedPrice: (groupId: string, price: number | null) => Promise<void>;
  onOpenOrderPage: (url: string) => void;
}

const DEFAULT_ORDER_URLS: Record<Platform, string> = {
  jd: 'https://order.jd.com/center/list.action',
  tmall: 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
  taobao: 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
  pdd: 'https://mobile.yangkeduo.com/orders.html',
  other: 'https://www.kuaidi100.com/',
};

interface ParcelEntry {
  group: GroupSummary;
  shipment: ShipmentRecord | null;
  isStalled: boolean;
  priority: number;
}

export function LogisticsCenterView({
  groups,
  shipments,
  stalledThresholdHours,
  extAvailable,
  notice,
  onDismissNotice,
  onSelectGroup,
  onSaveShipment,
  onCreatePurchasedWithShipment,
  onRefreshShipment,
  onRefreshAllShipments,
  onSyncOpenOrderTabs,
  onDeleteShipment,
  onUpdatePurchasedPrice,
  onOpenOrderPage,
}: LogisticsCenterViewProps) {
  const [filter, setFilter] = useState<CenterFilter>('all');
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [syncingOrderTabs, setSyncingOrderTabs] = useState(false);
  const [refreshingGroupId, setRefreshingGroupId] = useState<string | null>(null);
  const [expandedTraceMap, setExpandedTraceMap] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // Add parcel drawer state
  const purchasedGroups = useMemo(
    () => groups.filter((g) => g.status === 'purchased'),
    [groups]
  );
  const [addOpen, setAddOpen] = useState(false);
  const [addMode, setAddMode] = useState<'existing' | 'new'>(() =>
    purchasedGroups.length > 0 ? 'existing' : 'new'
  );
  const [targetGroupId, setTargetGroupId] = useState('');
  const [newName, setNewName] = useState('');
  const [newPlatform, setNewPlatform] = useState<Platform>('jd');
  const [newPaidPrice, setNewPaidPrice] = useState('');
  const [newTrackingNo, setNewTrackingNo] = useState('');
  const [newCarrierCode, setNewCarrierCode] = useState('auto');
  const [newPhoneLast4, setNewPhoneLast4] = useState('');
  const [newStatus, setNewStatus] = useState<LogisticsStatus>('in_transit');
  const [newOrderUrl, setNewOrderUrl] = useState('');
  const [adding, setAdding] = useState(false);

  // Inline card editing state
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editTrackingNo, setEditTrackingNo] = useState('');
  const [editCarrierCode, setEditCarrierCode] = useState('auto');
  const [editPhoneLast4, setEditPhoneLast4] = useState('');
  const [editStatus, setEditStatus] = useState<LogisticsStatus>('pending_ship');
  const [editLatestTrace, setEditLatestTrace] = useState('');
  const [editOrderUrl, setEditOrderUrl] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Inline purchased price editing state
  const [editingPriceGroupId, setEditingPriceGroupId] = useState<string | null>(null);
  const [editPriceDraft, setEditPriceDraft] = useState('');
  const [savingPrice, setSavingPrice] = useState(false);

  const shipmentByGroup = useMemo(
    () => new Map(shipments.map((s) => [s.groupId, s])),
    [shipments]
  );
  const groupById = useMemo(
    () => new Map(groups.map((g) => [g.id, g])),
    [groups]
  );

  const entries: ParcelEntry[] = useMemo(() => {
    const map = new Map<string, ParcelEntry>();

    const buildEntry = (g: GroupSummary, s: ShipmentRecord | null): ParcelEntry => {
      const isStalled = Boolean(
        s &&
          s.status !== 'delivered' &&
          (s.status === 'exception' ||
            (s.stalledHours !== null && s.stalledHours >= stalledThresholdHours))
      );
      let priority = 5;
      if (isStalled || s?.status === 'exception') priority = 0;
      else if (s?.status === 'out_for_delivery') priority = 1;
      else if (s?.status === 'in_transit') priority = 2;
      else if (s?.status === 'pending_ship') priority = 3;
      else if (!s) priority = 4;
      else if (s.status === 'delivered') priority = 6;
      return { group: g, shipment: s, isStalled, priority };
    };

    for (const g of purchasedGroups) {
      map.set(g.id, buildEntry(g, shipmentByGroup.get(g.id) ?? null));
    }
    for (const s of shipments) {
      if (map.has(s.groupId)) continue;
      const g = groupById.get(s.groupId);
      if (g && g.status !== 'archived') {
        map.set(g.id, buildEntry(g, s));
      }
    }

    return Array.from(map.values()).sort((a, b) => {
      if (a.priority !== b.priority) return a.priority - b.priority;
      return b.group.updatedAt.localeCompare(a.group.updatedAt);
    });
  }, [purchasedGroups, shipments, shipmentByGroup, groupById, stalledThresholdHours]);

  const counts = useMemo(() => {
    let inTransit = 0;
    let outForDelivery = 0;
    let stalled = 0;
    let delivered = 0;
    for (const e of entries) {
      if (e.isStalled) stalled++;
      if (!e.shipment) continue;
      if (e.shipment.status === 'delivered') delivered++;
      else if (e.shipment.status === 'out_for_delivery') {
        outForDelivery++;
        inTransit++;
      } else {
        inTransit++;
      }
    }
    return { all: entries.length, inTransit, outForDelivery, stalled, delivered };
  }, [entries]);

  const visibleEntries = useMemo(() => {
    if (filter === 'all') return entries;
    if (filter === 'stalled') return entries.filter((e) => e.isStalled);
    if (filter === 'delivered') return entries.filter((e) => e.shipment?.status === 'delivered');
    if (filter === 'out_for_delivery') {
      return entries.filter((e) => e.shipment?.status === 'out_for_delivery');
    }
    return entries.filter(
      (e) =>
        e.shipment &&
        e.shipment.status !== 'delivered'
    );
  }, [entries, filter]);

  const handleOpenAdd = () => {
    const nextOpen = !addOpen;
    setAddOpen(nextOpen);
    if (nextOpen) {
      setAddMode(purchasedGroups.length > 0 ? 'existing' : 'new');
      setTargetGroupId(purchasedGroups[0]?.id ?? '');
      setNewName('');
      setNewTrackingNo('');
      setNewCarrierCode('auto');
      setNewPhoneLast4('');
      setNewStatus('in_transit');
      setNewOrderUrl('');
    }
  };

  const handleNewTrackingInput = (val: string) => {
    setNewTrackingNo(val);
    const guessed = guessCarrierFromTrackingNo(val);
    if (guessed.code !== 'auto') {
      setNewCarrierCode(guessed.code);
    }
  };

  const handleEditTrackingInput = (val: string) => {
    setEditTrackingNo(val);
    const guessed = guessCarrierFromTrackingNo(val);
    if (guessed.code !== 'auto') {
      setEditCarrierCode(guessed.code);
      if (editStatus === 'pending_ship') {
        setEditStatus('in_transit');
      }
    }
  };

  const startEditEntry = (entry: ParcelEntry) => {
    const s = entry.shipment;
    setEditingGroupId(entry.group.id);
    setEditTrackingNo(s?.trackingNo ?? '');
    setEditCarrierCode(s?.carrierCode ?? 'auto');
    setEditPhoneLast4(s?.phoneLast4 ?? '');
    setEditStatus(s?.status ?? 'pending_ship');
    setEditLatestTrace(s?.latestTrace ?? '');
    setEditOrderUrl(s?.orderUrl ?? '');
  };

  const startEditPrice = (group: GroupSummary) => {
    setEditingPriceGroupId(group.id);
    setEditPriceDraft(group.purchasedPrice !== null ? String(group.purchasedPrice) : '');
  };

  const commitEditPrice = async (groupId: string) => {
    const raw = editPriceDraft.trim();
    let parsed: number | null = null;
    if (raw !== '') {
      const n = Number(raw);
      if (!Number.isFinite(n) || n <= 0) {
        return;
      }
      parsed = Math.round(n * 100) / 100;
    }
    setSavingPrice(true);
    try {
      await onUpdatePurchasedPrice(groupId, parsed);
      setEditingPriceGroupId(null);
    } finally {
      setSavingPrice(false);
    }
  };

  const handleAddSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setAdding(true);
    try {
      if (addMode === 'existing' && targetGroupId) {
        const g = groupById.get(targetGroupId);
        await onSaveShipment(targetGroupId, {
          platform: g?.purchasedPlatform ?? newPlatform,
          trackingNo: newTrackingNo.trim(),
          carrierCode: newCarrierCode,
          phoneLast4: newPhoneLast4.trim(),
          orderUrl: newOrderUrl.trim(),
          status: newStatus,
        });
      } else {
        const cleanName = newName.trim();
        if (!cleanName) return;
        const paidNum = Number(newPaidPrice);
        await onCreatePurchasedWithShipment({
          groupName: cleanName,
          platform: newPlatform,
          purchasedPrice: Number.isFinite(paidNum) && paidNum > 0 ? paidNum : null,
          trackingNo: newTrackingNo.trim(),
          carrierCode: newCarrierCode,
          phoneLast4: newPhoneLast4.trim(),
          status: newStatus,
          orderUrl: newOrderUrl.trim() || undefined,
        });
      }
      setAddOpen(false);
    } finally {
      setAdding(false);
    }
  };

  const handleSaveEdit = async (entry: ParcelEntry, e: React.FormEvent) => {
    e.preventDefault();
    setSavingEdit(true);
    try {
      await onSaveShipment(entry.group.id, {
        platform: entry.shipment?.platform || entry.group.purchasedPlatform || 'jd',
        trackingNo: editTrackingNo.trim(),
        carrierCode: editCarrierCode,
        phoneLast4: editPhoneLast4.trim(),
        orderUrl: editOrderUrl.trim(),
        status: editStatus,
        latestTrace: editLatestTrace.trim() || undefined,
      });
      setEditingGroupId(null);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCopy = async (id: string, trackingNo: string) => {
    if (!trackingNo) return;
    try {
      await navigator.clipboard.writeText(trackingNo);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Ignore clipboard failure
    }
  };

  return (
    <div className="page-container" role="region" aria-label="物流中心">
      <div className="page-card-shell">
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <Truck size={18} color="var(--accent-deal)" />
            <h3 className="modal-title">物流中心</h3>
            <span className="pill pill-neutral num">在途 {counts.inTransit}</span>
            {counts.outForDelivery > 0 && (
              <span className="pill pill-deal num">派送中 {counts.outForDelivery}</span>
            )}
            {counts.stalled > 0 && (
              <span className="pill pill-alert num">异常滞留 {counts.stalled}</span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn btn-primary btn-sm"
              disabled={refreshingAll}
              onClick={async () => {
                setRefreshingAll(true);
                try {
                  await onRefreshAllShipments();
                } finally {
                  setRefreshingAll(false);
                }
              }}
            >
              <RefreshCw size={13} className={refreshingAll ? 'spin' : undefined} />
              {refreshingAll ? '批量查询中…' : '一键刷新全部在途物流'}
            </button>
            <button type="button" className="btn btn-sm" onClick={handleOpenAdd}>
              <Plus size={13} />
              {addOpen ? '收起登记' : '登记运单'}
            </button>
          </div>
        </div>

        <div className="modal-body" style={{ padding: '14px 18px', gap: 12 }}>
          {notice && (
            <div
              style={{
                padding: '9px 12px',
                borderRadius: 8,
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border-strong)',
                fontSize: 12.5,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
              }}
            >
              <span>{notice}</span>
              {onDismissNotice && (
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={onDismissNotice}
                >
                  关闭
                </button>
              )}
            </div>
          )}

          <div className="logistics-center-toolbar">
            <div className="filter-tabs" role="tablist" style={{ minWidth: 320 }}>
              <button
                type="button"
                className={`filter-tab ${filter === 'all' ? 'active' : ''}`}
                onClick={() => setFilter('all')}
              >
                全部 ({counts.all})
              </button>
              <button
                type="button"
                className={`filter-tab ${filter === 'in_transit' ? 'active' : ''}`}
                onClick={() => setFilter('in_transit')}
              >
                在途待收 ({counts.inTransit})
              </button>
              <button
                type="button"
                className={`filter-tab ${filter === 'out_for_delivery' ? 'active' : ''}`}
                onClick={() => setFilter('out_for_delivery')}
              >
                派送中 ({counts.outForDelivery})
              </button>
              <button
                type="button"
                className={`filter-tab ${filter === 'stalled' ? 'active' : ''}`}
                onClick={() => setFilter('stalled')}
              >
                异常滞留 ({counts.stalled})
              </button>
              <button
                type="button"
                className={`filter-tab ${filter === 'delivered' ? 'active' : ''}`}
                onClick={() => setFilter('delivered')}
              >
                已签收 ({counts.delivered})
              </button>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
              <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>订单页自动同步：</span>
              {onSyncOpenOrderTabs && (
                <button
                  type="button"
                  className="btn btn-sm"
                  disabled={syncingOrderTabs || !extAvailable}
                  title={
                    extAvailable
                      ? '扫描浏览器里已打开的京东/淘宝/拼多多订单与物流详情标签页，自动抓取快递单号与轨迹'
                      : '需启用今日买浏览器扩展才能扫描已打开的订单页'
                  }
                  onClick={async () => {
                    setSyncingOrderTabs(true);
                    try {
                      await onSyncOpenOrderTabs();
                    } finally {
                      setSyncingOrderTabs(false);
                    }
                  }}
                >
                  <RefreshCw size={12} className={syncingOrderTabs ? 'spin' : undefined} />
                  {syncingOrderTabs ? '扫描同步中…' : '同步已开订单页'}
                </button>
              )}
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenOrderPage(DEFAULT_ORDER_URLS.jd)}
              >
                <ExternalLink size={12} />
                京东订单
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenOrderPage(DEFAULT_ORDER_URLS.taobao)}
              >
                <ExternalLink size={12} />
                淘宝订单
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => onOpenOrderPage(DEFAULT_ORDER_URLS.pdd)}
              >
                <ExternalLink size={12} />
                拼多多订单
              </button>
            </div>
          </div>

          {addOpen && (
            <form className="logistics-add-card" onSubmit={handleAddSubmit}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                <div className="segmented">
                  {purchasedGroups.length > 0 && (
                    <button
                      type="button"
                      className={addMode === 'existing' ? 'active' : ''}
                      onClick={() => setAddMode('existing')}
                    >
                      绑定已有已购商品
                    </button>
                  )}
                  <button
                    type="button"
                    className={addMode === 'new' ? 'active' : ''}
                    onClick={() => setAddMode('new')}
                  >
                    新建独立快递 / 已购商品
                  </button>
                </div>
                <button
                  type="button"
                  className="btn-icon-xs"
                  onClick={() => setAddOpen(false)}
                >
                  <X size={14} />
                </button>
              </div>

              <div className="logistics-form-grid">
                {addMode === 'existing' ? (
                  <div className="field" style={{ gridColumn: 'span 2' }}>
                    <label>选择已购商品</label>
                    <select
                      value={targetGroupId}
                      onChange={(e) => setTargetGroupId(e.target.value)}
                    >
                      {purchasedGroups.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.name}
                          {g.purchasedPrice ? ` (¥${g.purchasedPrice})` : ''}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <>
                    <div className="field">
                      <label>商品名称</label>
                      <input
                        required
                        value={newName}
                        onChange={(e) => setNewName(e.target.value)}
                        placeholder="如：华为WATCH D2 血压手表"
                      />
                    </div>
                    <div className="field">
                      <label>购买平台与实付 (选填)</label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <select
                          value={newPlatform}
                          onChange={(e) => setNewPlatform(e.target.value as Platform)}
                        >
                          <option value="jd">京东</option>
                          <option value="tmall">天猫</option>
                          <option value="taobao">淘宝</option>
                          <option value="pdd">拼多多</option>
                          <option value="other">其他</option>
                        </select>
                        <input
                          type="number"
                          step="0.01"
                          value={newPaidPrice}
                          onChange={(e) => setNewPaidPrice(e.target.value)}
                          placeholder="¥ 实付价"
                        />
                      </div>
                    </div>
                  </>
                )}

                <div className="field">
                  <label>快递单号</label>
                  <input
                    value={newTrackingNo}
                    onChange={(e) => handleNewTrackingInput(e.target.value)}
                    placeholder="如：SF1234567890123"
                  />
                </div>
                <div className="field">
                  <label>快递公司</label>
                  <select
                    value={newCarrierCode}
                    onChange={(e) => setNewCarrierCode(e.target.value)}
                  >
                    {CARRIER_OPTIONS.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="logistics-form-grid">
                <div className="field">
                  <label>初始物流状态</label>
                  <select
                    value={newStatus}
                    onChange={(e) => setNewStatus(e.target.value as LogisticsStatus)}
                  >
                    {(Object.keys(LOGISTICS_STATUS_LABELS) as LogisticsStatus[]).map((st) => (
                      <option key={st} value={st}>
                        {LOGISTICS_STATUS_LABELS[st]}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>收件手机后4位（顺丰/京东选填）</label>
                  <input
                    maxLength={6}
                    value={newPhoneLast4}
                    onChange={(e) => setNewPhoneLast4(e.target.value)}
                    placeholder="如：8899"
                  />
                </div>
                <div className="field" style={{ gridColumn: 'span 2' }}>
                  <label>订单/物流详情页链接（选填）</label>
                  <input
                    value={newOrderUrl}
                    onChange={(e) => setNewOrderUrl(e.target.value)}
                    placeholder="可留空"
                  />
                </div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                <button type="button" className="btn btn-sm" onClick={() => setAddOpen(false)}>
                  取消
                </button>
                <button
                  type="submit"
                  className="btn btn-primary btn-sm"
                  disabled={adding || (addMode === 'new' && !newName.trim()) || (addMode === 'existing' && !targetGroupId)}
                >
                  {adding ? '保存中…' : '保存运单'}
                </button>
              </div>
            </form>
          )}

          {visibleEntries.length === 0 ? (
            <div className="empty-state" style={{ padding: '32px 16px' }}>
              {entries.length === 0
                ? '暂无已购商品或运单记录。可点击右上角「登记运单」添加，或在「关注商品」将商品标记为已购买。'
                : '当前筛选下暂无包裹记录。'}
            </div>
          ) : (
            <div className="logistics-center-list">
              {visibleEntries.map((entry) => {
                const { group, shipment, isStalled } = entry;
                const isEditing = editingGroupId === group.id;
                const isExpanded = Boolean(expandedTraceMap[group.id]);
                const plat: Platform = shipment?.platform || group.purchasedPlatform || 'other';
                const orderUrl = shipment?.orderUrl || DEFAULT_ORDER_URLS[plat] || DEFAULT_ORDER_URLS.jd;

                return (
                  <div
                    key={group.id}
                    className={`logistics-parcel-card ${isStalled ? 'is-stalled' : ''}`}
                  >
                    <div className="logistics-parcel-top">
                      <div style={{ display: 'flex', alignItems: 'center', gap: 10, minWidth: 0, flex: 1 }}>
                        <ProductThumb src={group.imageUrl} alt={group.name} size={44} />
                        <div style={{ minWidth: 0, flex: 1 }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                            <PlatformBadge platform={plat} />
                            <strong style={{ fontSize: 13.5 }}>{group.name}</strong>
                            {editingPriceGroupId === group.id ? (
                              <span
                                style={{
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: 4,
                                  fontSize: 12,
                                  color: 'var(--ink-secondary)',
                                }}
                              >
                                <span>实付 ¥</span>
                                <input
                                  type="number"
                                  step="0.01"
                                  min="0"
                                  autoFocus
                                  disabled={savingPrice}
                                  value={editPriceDraft}
                                  placeholder="选填"
                                  onChange={(e) => setEditPriceDraft(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter') {
                                      e.preventDefault();
                                      void commitEditPrice(group.id);
                                    } else if (e.key === 'Escape') {
                                      setEditingPriceGroupId(null);
                                    }
                                  }}
                                  style={{
                                    width: 78,
                                    padding: '2px 6px',
                                    border: '1px solid var(--accent-deal)',
                                    borderRadius: 5,
                                    fontSize: 12,
                                    background: 'var(--bg-surface)',
                                  }}
                                />
                                <button
                                  type="button"
                                  className="btn-icon-xs"
                                  disabled={savingPrice}
                                  title="保存实付价"
                                  onClick={() => void commitEditPrice(group.id)}
                                >
                                  <Check size={12} color="var(--accent-deal)" />
                                </button>
                                <button
                                  type="button"
                                  className="btn-icon-xs"
                                  disabled={savingPrice}
                                  title="取消"
                                  onClick={() => setEditingPriceGroupId(null)}
                                >
                                  <X size={12} />
                                </button>
                              </span>
                            ) : (
                              <button
                                type="button"
                                className="btn-inline-edit num"
                                onClick={() => startEditPrice(group)}
                                title="点击修改实际付款价格，价保差额会自动重算"
                              >
                                <span>
                                  {group.purchasedPrice !== null
                                    ? `实付 ${formatYuan(group.purchasedPrice)}`
                                    : '填写实付'}
                                </span>
                                <Pencil size={11} />
                              </button>
                            )}
                            {group.priceProtectClaimable && group.priceProtectClaimable > 0 ? (
                              <span className="pill pill-deal">
                                可退差 {formatYuan(group.priceProtectClaimable)}
                              </span>
                            ) : group.priceProtectDaysLeft !== null && group.priceProtectDaysLeft > 0 ? (
                              <span className="pill pill-neutral">价保剩 {group.priceProtectDaysLeft} 天</span>
                            ) : null}
                          </div>

                          <div className="logistics-parcel-meta">
                            {shipment ? (
                              <>
                                <span
                                  className={`pill ${
                                    isStalled || shipment.status === 'exception'
                                      ? 'pill-alert'
                                      : shipment.status === 'delivered' ||
                                          shipment.status === 'out_for_delivery'
                                        ? 'pill-deal'
                                        : 'pill-neutral'
                                  }`}
                                >
                                  {isStalled && shipment.status !== 'exception'
                                    ? `滞留 ${shipment.stalledHours}h`
                                    : LOGISTICS_STATUS_LABELS[shipment.status]}
                                </span>
                                {(shipment.carrierName || shipment.trackingNo) && (
                                  <span>
                                    {shipment.carrierName || '快递'}
                                    {shipment.trackingNo ? ` · ${shipment.trackingNo}` : ''}
                                  </span>
                                )}
                                {shipment.source === 'extension' && (
                                  <span className="pill pill-neutral" style={{ fontSize: 11, padding: '1px 6px' }}>
                                    自动同步
                                  </span>
                                )}
                                {!shipment.trackingNo && (
                                  <span style={{ color: 'var(--ink-muted)' }}>
                                    暂未获取到单号 · 点右侧「去订单页」打开物流详情将自动回填，或点「编辑单号」手动录入
                                  </span>
                                )}
                                {shipment.trackingNo && (
                                  <button
                                    type="button"
                                    className="btn-icon-xs"
                                    title="复制单号"
                                    onClick={() => void handleCopy(group.id, shipment.trackingNo)}
                                  >
                                    {copiedId === group.id ? (
                                      <Check size={12} color="var(--accent-deal)" />
                                    ) : (
                                      <Copy size={12} />
                                    )}
                                  </button>
                                )}
                                {shipment.latestTraceAt && (
                                  <span style={{ color: 'var(--ink-muted)', fontSize: 11.5 }}>
                                    更新于 {shipment.latestTraceAt.slice(0, 16).replace('T', ' ')}
                                  </span>
                                )}
                              </>
                            ) : (
                              <span style={{ color: 'var(--ink-muted)' }}>
                                暂未获取到单号 · 点右侧「去订单页」打开物流详情将自动回填，或点「填写单号」手动录入
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap', flexShrink: 0 }}>
                        {!shipment?.trackingNo && extAvailable && onSyncOpenOrderTabs && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={syncingOrderTabs}
                            onClick={async () => {
                              setSyncingOrderTabs(true);
                              try {
                                await onSyncOpenOrderTabs();
                              } finally {
                                setSyncingOrderTabs(false);
                              }
                            }}
                          >
                            <RefreshCw size={12} className={syncingOrderTabs ? 'spin' : undefined} />
                            抓取单号
                          </button>
                        )}
                        {shipment?.trackingNo && (
                          <button
                            type="button"
                            className="btn btn-sm"
                            disabled={refreshingGroupId === group.id}
                            onClick={async () => {
                              setRefreshingGroupId(group.id);
                              try {
                                await onRefreshShipment(group.id);
                              } finally {
                                setRefreshingGroupId(null);
                              }
                            }}
                          >
                            <RefreshCw
                              size={12}
                              className={refreshingGroupId === group.id ? 'spin' : undefined}
                            />
                            刷新
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() =>
                            isEditing ? setEditingGroupId(null) : startEditEntry(entry)
                          }
                        >
                          <Pencil size={12} />
                          {isEditing ? '收起' : shipment ? '编辑单号' : '填写单号'}
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onOpenOrderPage(orderUrl)}
                        >
                          <ExternalLink size={12} />
                          去订单页
                        </button>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => onSelectGroup(group.id)}
                        >
                          查看账本
                        </button>
                        {shipment && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            title="清除物流记录"
                            onClick={() => void onDeleteShipment(group.id)}
                          >
                            <Trash2 size={12} color="var(--ink-muted)" />
                          </button>
                        )}
                      </div>
                    </div>

                    {isStalled && shipment && !isEditing && (
                      <div className="logistics-stalled-banner" style={{ marginTop: 8 }}>
                        <AlertTriangle size={14} style={{ flexShrink: 0 }} />
                        <span>
                          已超过 {shipment.stalledHours ?? stalledThresholdHours}{' '}
                          小时未更新或状态异常，建议联系卖家或快递客服核查。
                        </span>
                      </div>
                    )}

                    {shipment && !isEditing && (shipment.latestTrace || shipment.traces.length > 0) && (
                      <LogisticsSummaryTable
                        latestTrace={shipment.latestTrace}
                        latestTraceAt={shipment.latestTraceAt}
                        traces={shipment.traces}
                        expanded={isExpanded}
                        onToggleExpand={() =>
                          setExpandedTraceMap((prev) => ({
                            ...prev,
                            [group.id]: !prev[group.id],
                          }))
                        }
                      />
                    )}

                    {isEditing && (
                      <form
                        className="logistics-form"
                        style={{ padding: '10px 0 2px', marginTop: 8, borderTop: '1px dashed var(--border)' }}
                        onSubmit={(e) => void handleSaveEdit(entry, e)}
                      >
                        <div className="logistics-form-grid">
                          <div className="field">
                            <label>快递单号</label>
                            <input
                              value={editTrackingNo}
                              onChange={(e) => handleEditTrackingInput(e.target.value)}
                              placeholder="如：SF1234567890123"
                            />
                          </div>
                          <div className="field">
                            <label>快递公司</label>
                            <select
                              value={editCarrierCode}
                              onChange={(e) => setEditCarrierCode(e.target.value)}
                            >
                              {CARRIER_OPTIONS.map((c) => (
                                <option key={c.code} value={c.code}>
                                  {c.name}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="field">
                            <label>物流状态</label>
                            <select
                              value={editStatus}
                              onChange={(e) => setEditStatus(e.target.value as LogisticsStatus)}
                            >
                              {(Object.keys(LOGISTICS_STATUS_LABELS) as LogisticsStatus[]).map((st) => (
                                <option key={st} value={st}>
                                  {LOGISTICS_STATUS_LABELS[st]}
                                </option>
                              ))}
                            </select>
                          </div>
                          <div className="field">
                            <label>手机后4位</label>
                            <input
                              maxLength={6}
                              value={editPhoneLast4}
                              onChange={(e) => setEditPhoneLast4(e.target.value)}
                              placeholder="顺丰/京东选填"
                            />
                          </div>
                        </div>
                        <div className="logistics-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
                          <div className="field">
                            <label>最新轨迹说明</label>
                            <input
                              value={editLatestTrace}
                              onChange={(e) => setEditLatestTrace(e.target.value)}
                              placeholder="选填"
                            />
                          </div>
                          <div className="field">
                            <label>订单链接</label>
                            <input
                              value={editOrderUrl}
                              onChange={(e) => setEditOrderUrl(e.target.value)}
                              placeholder="选填"
                            />
                          </div>
                        </div>
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => setEditingGroupId(null)}
                          >
                            取消
                          </button>
                          <button type="submit" className="btn btn-primary btn-sm" disabled={savingEdit}>
                            {savingEdit ? '保存中…' : '保存'}
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
