import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Copy,
  ExternalLink,
  Pencil,
  RefreshCw,
  Trash2,
  Truck,
} from 'lucide-react';
import {
  CARRIER_OPTIONS,
  guessCarrierFromTrackingNo,
} from '@shared/logistics';
import {
  LOGISTICS_STATUS_LABELS,
  type LogisticsStatus,
  type Platform,
  type ShipmentRecord,
} from '@shared/types';
import { LogisticsSummaryTable } from './LogisticsSummaryTable';

interface LogisticsCardProps {
  groupId: string;
  groupName: string;
  purchasedPlatform: Platform | null;
  shipment: ShipmentRecord | null;
  stalledThresholdHours?: number;
  onSaveShipment: (payload: {
    platform: Platform;
    trackingNo: string;
    carrierCode: string;
    phoneLast4: string;
    orderUrl: string;
    status: LogisticsStatus;
    latestTrace?: string;
  }) => Promise<void>;
  onRefreshShipment: () => Promise<void>;
  onDeleteShipment: () => Promise<void>;
  onOpenOrderSyncPage: (url: string) => void;
}

const DEFAULT_ORDER_URLS: Record<Platform, string> = {
  jd: 'https://order.jd.com/center/list.action',
  tmall: 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
  taobao: 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
  pdd: 'https://mobile.yangkeduo.com/orders.html',
  other: 'https://www.kuaidi100.com/',
};

function getStatusPillClass(status: LogisticsStatus, isStalled: boolean): string {
  if (isStalled || status === 'exception') return 'pill-alert';
  if (status === 'delivered' || status === 'out_for_delivery') return 'pill-deal';
  return 'pill-neutral';
}

export function LogisticsCard({
  groupId,
  groupName,
  purchasedPlatform,
  shipment,
  stalledThresholdHours = 48,
  onSaveShipment,
  onRefreshShipment,
  onDeleteShipment,
  onOpenOrderSyncPage,
}: LogisticsCardProps) {
  const [editing, setEditing] = useState(false);
  const [tracesExpanded, setTracesExpanded] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [copied, setCopied] = useState(false);

  const [trackingNo, setTrackingNo] = useState(shipment?.trackingNo ?? '');
  const [carrierCode, setCarrierCode] = useState(shipment?.carrierCode ?? 'auto');
  const [phoneLast4, setPhoneLast4] = useState(shipment?.phoneLast4 ?? '');
  const [orderUrl, setOrderUrl] = useState(shipment?.orderUrl ?? '');
  const [status, setStatus] = useState<LogisticsStatus>(
    shipment?.status ?? 'pending_ship'
  );
  const [latestTrace, setLatestTrace] = useState(shipment?.latestTrace ?? '');

  useEffect(() => {
    setTrackingNo(shipment?.trackingNo ?? '');
    setCarrierCode(shipment?.carrierCode ?? 'auto');
    setPhoneLast4(shipment?.phoneLast4 ?? '');
    setOrderUrl(shipment?.orderUrl ?? '');
    setStatus(shipment?.status ?? 'pending_ship');
    setLatestTrace(shipment?.latestTrace ?? '');
    setEditing(false);
    setTracesExpanded(false);
  }, [groupId, shipment?.id, shipment?.trackingNo, shipment?.status, shipment?.updatedAt]);

  const effectivePlatform: Platform =
    shipment?.platform || purchasedPlatform || 'jd';
  const syncOrderUrl =
    shipment?.orderUrl || DEFAULT_ORDER_URLS[effectivePlatform] || DEFAULT_ORDER_URLS.jd;

  const isStalled = Boolean(
    shipment &&
      shipment.status !== 'delivered' &&
      (shipment.status === 'exception' ||
        (shipment.stalledHours !== null &&
          shipment.stalledHours >= stalledThresholdHours))
  );

  const handleTrackingInput = (val: string) => {
    setTrackingNo(val);
    const guessed = guessCarrierFromTrackingNo(val);
    if (guessed.code !== 'auto') {
      setCarrierCode(guessed.code);
      if (status === 'pending_ship') {
        setStatus('in_transit');
      }
    }
  };

  const handleCopyTracking = async () => {
    if (!shipment?.trackingNo) return;
    try {
      await navigator.clipboard.writeText(shipment.trackingNo);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await onSaveShipment({
        platform: effectivePlatform,
        trackingNo: trackingNo.trim(),
        carrierCode,
        phoneLast4: phoneLast4.trim(),
        orderUrl: orderUrl.trim(),
        status,
        latestTrace: latestTrace.trim() || undefined,
      });
      setEditing(false);
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="panel logistics-panel" aria-label="物流监控">
      <div className="logistics-head">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Truck size={15} color="var(--accent-deal)" />
          <span style={{ fontWeight: 700, fontSize: 13.5 }}>物流跟踪与异常监控</span>
          {shipment ? (
            <>
              <span className={`pill ${getStatusPillClass(shipment.status, isStalled)}`}>
                {isStalled && shipment.status !== 'exception'
                  ? `滞留 ${shipment.stalledHours}h`
                  : LOGISTICS_STATUS_LABELS[shipment.status]}
              </span>
              {(shipment.carrierName || shipment.trackingNo) && (
                <span style={{ fontSize: 12, color: 'var(--ink-secondary)' }}>
                  {shipment.carrierName || '快递'}
                  {shipment.trackingNo ? ` · ${shipment.trackingNo}` : ''}
                </span>
              )}
              {shipment.trackingNo && (
                <button
                  type="button"
                  className="btn-icon-xs"
                  title="复制快递单号"
                  onClick={() => void handleCopyTracking()}
                >
                  {copied ? <Check size={12} color="var(--accent-deal)" /> : <Copy size={12} />}
                </button>
              )}
            </>
          ) : (
            <span style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
              暂未绑定运单，可填写快递单号或打开平台订单页自动同步
            </span>
          )}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          {shipment?.trackingNo && (
            <button
              type="button"
              className="btn btn-sm"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                try {
                  await onRefreshShipment();
                } finally {
                  setRefreshing(false);
                }
              }}
            >
              <RefreshCw size={12} className={refreshing ? 'spin' : undefined} />
              {refreshing ? '查询中…' : '刷新物流'}
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => onOpenOrderSyncPage(syncOrderUrl)}
            title="在浏览器打开平台订单/物流页，扩展已开启被动同步时将自动读取物流进度"
          >
            <ExternalLink size={12} />
            去平台订单页同步
          </button>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setEditing((v) => !v)}
          >
            <Pencil size={12} />
            {editing ? '收起' : shipment ? '编辑单号' : '填写单号'}
          </button>
          {shipment && (
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              title="清除物流记录"
              onClick={() => void onDeleteShipment()}
            >
              <Trash2 size={12} color="var(--ink-muted)" />
            </button>
          )}
        </div>
      </div>

      {shipment && !editing && (
        <div className="logistics-body">
          {isStalled && (
            <div className="logistics-stalled-banner">
              <AlertTriangle size={14} style={{ flexShrink: 0 }} />
              <span>
                「{groupName}」物流已超过 {shipment.stalledHours ?? stalledThresholdHours}{' '}
                小时未更新或处于异常状态，建议联系商家或快递核查。
              </span>
            </div>
          )}

          <LogisticsSummaryTable
            latestTrace={shipment.latestTrace}
            latestTraceAt={shipment.latestTraceAt}
            traces={shipment.traces}
            expanded={tracesExpanded}
            onToggleExpand={() => setTracesExpanded((v) => !v)}
            emptyHint="暂无详细轨迹，可点「刷新物流」或「去平台订单页同步」更新。"
          />
        </div>
      )}

      {editing && (
        <form className="logistics-form" onSubmit={handleSubmit}>
          <div className="logistics-form-grid">
            <div className="field">
              <label>快递单号</label>
              <input
                value={trackingNo}
                onChange={(e) => handleTrackingInput(e.target.value)}
                placeholder="如：SF1234567890123 / JD0012345678"
              />
            </div>
            <div className="field">
              <label>快递公司</label>
              <select
                value={carrierCode}
                onChange={(e) => setCarrierCode(e.target.value)}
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
                value={status}
                onChange={(e) => setStatus(e.target.value as LogisticsStatus)}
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
                value={phoneLast4}
                onChange={(e) => setPhoneLast4(e.target.value)}
                placeholder="如：8899"
              />
            </div>
          </div>

          <div className="logistics-form-grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
            <div className="field">
              <label>最新物流进度说明（选填）</label>
              <input
                value={latestTrace}
                onChange={(e) => setLatestTrace(e.target.value)}
                placeholder="如：快件已由北京转运中心发出 / 已签收"
              />
            </div>
            <div className="field">
              <label>订单/物流页链接（选填）</label>
              <input
                value={orderUrl}
                onChange={(e) => setOrderUrl(e.target.value)}
                placeholder={DEFAULT_ORDER_URLS[effectivePlatform]}
              />
            </div>
          </div>

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setEditing(false)}
            >
              取消
            </button>
            <button type="submit" className="btn btn-primary btn-sm" disabled={saving}>
              {saving ? '保存中…' : '保存物流信息'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
