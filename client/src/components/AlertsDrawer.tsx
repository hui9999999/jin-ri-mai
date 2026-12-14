import { useMemo, useState } from 'react';
import { Bell, CheckCheck, ShieldCheck, Trash2, X } from 'lucide-react';
import type { AlertRecord, GroupSummary } from '@shared/types';
import { PlatformBadge, formatYuan } from './PlatformBadge';

type AlertFilter = 'all' | 'unread' | 'price' | 'protect' | 'logistics';

interface AlertsDrawerProps {
  open: boolean;
  mode?: 'drawer' | 'page';
  alerts: AlertRecord[];
  groups?: GroupSummary[];
  onClose?: () => void;
  onSelectGroup: (groupId: string) => void;
  onMarkRead: (id: string) => Promise<void>;
  onMarkAllRead: () => Promise<void>;
  onDeleteAlert: (id: string) => Promise<void>;
  onClearAlerts: (mode: 'read' | 'all') => Promise<void>;
}

const ALERT_TYPE_LABELS: Record<AlertRecord['type'], string> = {
  target_reached: '已达目标价',
  price_drop: '降价提醒',
  fake_discount: '先涨后降预警',
  price_protect_claim: '可申请价保退差',
  logistics_shipped: '物流已发货',
  logistics_out_for_delivery: '快递派送中',
  logistics_delivered: '已签收提醒验货',
  logistics_stalled: '物流异常滞留',
};

function isPriceAlert(type: AlertRecord['type']): boolean {
  return type === 'target_reached' || type === 'price_drop' || type === 'fake_discount';
}

export function AlertsDrawer({
  open,
  mode = 'drawer',
  alerts,
  groups = [],
  onClose,
  onSelectGroup,
  onMarkRead,
  onMarkAllRead,
  onDeleteAlert,
  onClearAlerts,
}: AlertsDrawerProps) {
  const [filter, setFilter] = useState<AlertFilter>('all');

  const claimableGroups = useMemo(
    () =>
      groups.filter(
        (g) => g.status === 'purchased' && (g.priceProtectClaimable ?? 0) > 0
      ),
    [groups]
  );

  const counts = useMemo(() => {
    let unread = 0;
    let price = 0;
    let protect = 0;
    let logistics = 0;
    for (const a of alerts) {
      if (!a.isRead) unread++;
      if (isPriceAlert(a.type)) price++;
      else if (a.type === 'price_protect_claim') protect++;
      else if (a.type.startsWith('logistics_')) logistics++;
    }
    return { all: alerts.length, unread, price, protect, logistics };
  }, [alerts]);

  const filteredAlerts = useMemo(() => {
    if (filter === 'all') return alerts;
    if (filter === 'unread') return alerts.filter((a) => !a.isRead);
    if (filter === 'price') return alerts.filter((a) => isPriceAlert(a.type));
    if (filter === 'protect') return alerts.filter((a) => a.type === 'price_protect_claim');
    return alerts.filter((a) => a.type.startsWith('logistics_'));
  }, [alerts, filter]);

  if (!open) return null;

  const isPage = mode === 'page';

  const requestDesktopPermission = async () => {
    if (!('Notification' in window)) {
      alert('当前浏览器不支持桌面通知');
      return;
    }
    const perm = await Notification.requestPermission();
    if (perm === 'granted') {
      new Notification('今日买桌面提醒已开启', {
        body: '当商品降价、价保退差或物流进度更新时将弹出通知。',
      });
    }
  };

  return (
    <div
      className={isPage ? 'page-container' : 'drawer-overlay'}
      role={isPage ? 'region' : 'dialog'}
      aria-modal={isPage ? undefined : 'true'}
      aria-label="提醒中心"
    >
      <div className={isPage ? 'page-card-shell' : 'drawer'}>
        <div className="modal-header">
          <h3 className="modal-title">提醒中心</h3>
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="btn btn-sm" onClick={() => void requestDesktopPermission()}>
              <Bell size={13} />
              授权桌面通知
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={counts.unread === 0}
              onClick={() => void onMarkAllRead()}
            >
              <CheckCheck size={14} />
              全部已读
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={alerts.length === 0}
              onClick={() => {
                if (confirm('确认清空全部提醒记录吗？')) {
                  void onClearAlerts('all');
                }
              }}
              title="清空全部提醒消息"
            >
              <Trash2 size={14} />
              清空提醒
            </button>
            {!isPage && onClose && (
              <button type="button" className="btn btn-ghost btn-sm" onClick={onClose}>
                <X size={16} />
              </button>
            )}
          </div>
        </div>

        <div className="modal-body" style={isPage ? { padding: '16px 20px' } : undefined}>
          {claimableGroups.length > 0 && (
            <div
              style={{
                padding: '10px 12px',
                borderRadius: 8,
                background: 'var(--accent-deal-soft)',
                border: '1px solid var(--accent-deal)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: 10,
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', fontSize: 12.5 }}>
                <ShieldCheck size={15} color="var(--accent-deal)" />
                <strong style={{ color: 'var(--accent-deal)' }}>
                  有 {claimableGroups.length} 件已购商品可申请价保退差：
                </strong>
                {claimableGroups.map((g) => (
                  <button
                    key={g.id}
                    type="button"
                    className="btn btn-sm"
                    style={{
                      background: 'var(--bg-surface)',
                      borderColor: 'var(--accent-deal)',
                      color: 'var(--accent-deal)',
                      padding: '2px 8px',
                      fontSize: 12,
                    }}
                    onClick={() => {
                      onSelectGroup(g.id);
                      if (!isPage) onClose?.();
                    }}
                  >
                    {g.name.slice(0, 14)} · 去核对退差 {formatYuan(g.priceProtectClaimable)}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="filter-tabs" role="tablist">
            <button
              type="button"
              className={`filter-tab ${filter === 'all' ? 'active' : ''}`}
              onClick={() => setFilter('all')}
            >
              全部 ({counts.all})
            </button>
            <button
              type="button"
              className={`filter-tab ${filter === 'unread' ? 'active' : ''}`}
              onClick={() => setFilter('unread')}
            >
              未读 ({counts.unread})
            </button>
            <button
              type="button"
              className={`filter-tab ${filter === 'price' ? 'active' : ''}`}
              onClick={() => setFilter('price')}
            >
              降价与目标 ({counts.price})
            </button>
            <button
              type="button"
              className={`filter-tab ${filter === 'protect' ? 'active' : ''}`}
              onClick={() => setFilter('protect')}
            >
              价保退差 ({counts.protect})
            </button>
            <button
              type="button"
              className={`filter-tab ${filter === 'logistics' ? 'active' : ''}`}
              onClick={() => setFilter('logistics')}
            >
              物流动态 ({counts.logistics})
            </button>
          </div>

          {!isPage && (
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '8px 12px',
                background: 'var(--bg-canvas)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                fontSize: 12.5,
              }}
            >
              <span>开启浏览器桌面弹窗提醒</span>
              <button type="button" className="btn btn-sm" onClick={() => void requestDesktopPermission()}>
                <Bell size={13} />
                授权通知
              </button>
            </div>
          )}

          {filteredAlerts.length === 0 ? (
            <div className="empty-state">
              {alerts.length === 0
                ? '暂无降价、价保或物流提醒记录'
                : '当前分类下暂无提醒消息'}
            </div>
          ) : (
            filteredAlerts.map((a) => (
              <div
                key={a.id}
                style={{
                  border: '1px solid var(--border)',
                  borderLeft: `3px solid ${
                    a.type === 'fake_discount' || a.type === 'logistics_stalled'
                      ? 'var(--accent-alert)'
                      : 'var(--accent-deal)'
                  }`,
                  borderRadius: 8,
                  padding: 12,
                  background: a.isRead ? 'var(--bg-surface)' : 'var(--bg-tint)',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 6,
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <PlatformBadge platform={a.platform} />
                    <span
                      className={`pill ${
                        a.type === 'fake_discount' || a.type === 'logistics_stalled'
                          ? 'pill-alert'
                          : 'pill-deal'
                      }`}
                    >
                      {ALERT_TYPE_LABELS[a.type]}
                    </span>
                  </div>
                  <span style={{ fontSize: 11.5, color: 'var(--ink-muted)' }}>
                    {a.createdAt.slice(0, 16).replace('T', ' ')}
                  </span>
                </div>

                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{a.title}</div>
                <div style={{ fontSize: 12.5, color: 'var(--ink-secondary)' }}>{a.message}</div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 4 }}>
                  <span className="num" style={{ fontSize: 12, color: 'var(--ink-muted)' }}>
                    {a.type.startsWith('logistics_') ? (
                      a.newPrice > 0 ? (
                        <>实付 {formatYuan(a.newPrice)}</>
                      ) : (
                        <>物流进度提醒</>
                      )
                    ) : (
                      <>
                        {a.oldPrice ? `${formatYuan(a.oldPrice)} → ` : ''}
                        <strong style={{ color: 'var(--ink-primary)' }}>{formatYuan(a.newPrice)}</strong>
                      </>
                    )}
                  </span>
                  <div style={{ display: 'flex', gap: 6 }}>
                    {!a.isRead && (
                      <button
                        type="button"
                        className="btn btn-sm"
                        onClick={() => void onMarkRead(a.id)}
                      >
                        标为已读
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={() => {
                        void onMarkRead(a.id);
                        onSelectGroup(a.groupId);
                        if (!isPage) onClose?.();
                      }}
                    >
                      查看商品
                    </button>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      title="删除此提醒"
                      aria-label="删除此提醒"
                      onClick={() => void onDeleteAlert(a.id)}
                    >
                      <Trash2 size={14} color="var(--ink-muted)" />
                    </button>
                  </div>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
