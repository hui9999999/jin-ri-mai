import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Check, CheckCircle2, ChevronDown, ChevronUp, Pencil, Trash2, X } from 'lucide-react';
import { PLATFORM_LABELS, type Platform, type PriceHealthReport, type PriceSnapshot } from '@shared/types';
import { PlatformBadge, formatYuan } from './PlatformBadge';

interface PriceHistoryChartProps {
  snapshots: PriceSnapshot[];
  health: PriceHealthReport;
  targetPrice: number | null;
  activeModelLabel?: string | null;
  onUpdateTargetPrice?: (nextVal: number | null) => Promise<void> | void;
  onUpdateSnapshot: (snapshotId: string, netPrice: number) => Promise<void>;
  onDeleteSnapshot: (snapshotId: string) => Promise<void>;
}

const PLATFORM_COLORS: Record<Platform, string> = {
  jd: '#D93628',
  tmall: '#B81D36',
  taobao: '#D46611',
  pdd: '#0D7A5F',
  other: '#4B5E55',
};

export function PriceHistoryChart({
  snapshots,
  health,
  targetPrice,
  activeModelLabel,
  onUpdateTargetPrice,
  onUpdateSnapshot,
  onDeleteSnapshot,
}: PriceHistoryChartProps) {
  const [range, setRange] = useState<'30' | '90' | 'all'>('90');
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [showAudit, setShowAudit] = useState(false);
  const [editingSnapId, setEditingSnapId] = useState<string | null>(null);
  const [snapPriceDraft, setSnapPriceDraft] = useState('');
  const [editingTarget, setEditingTarget] = useState(false);
  const [targetDraft, setTargetDraft] = useState('');
  const [savingTarget, setSavingTarget] = useState(false);

  useEffect(() => {
    setEditingTarget(false);
    setTargetDraft(targetPrice ? String(targetPrice) : '');
  }, [targetPrice]);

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

  const chartData = useMemo(() => {
    const now = Date.now();
    const maxDays = range === '30' ? 30 : range === '90' ? 90 : Infinity;

    const filtered = snapshots.filter((s) => {
      const ts = Date.parse(s.recordedAt);
      if (!Number.isFinite(ts)) return false;
      return (now - ts) / 86400_000 <= maxDays;
    });

    const daySet = new Set<string>();
    const byPlatform = new Map<Platform, Map<string, number>>();

    for (const s of filtered) {
      const day = s.recordedAt.slice(0, 10);
      daySet.add(day);
      let pMap = byPlatform.get(s.platform);
      if (!pMap) {
        pMap = new Map<string, number>();
        byPlatform.set(s.platform, pMap);
      }
      const prev = pMap.get(day);
      if (prev === undefined || s.netPrice < prev) {
        pMap.set(day, s.netPrice);
      }
    }

    const days = Array.from(daySet).sort((a, b) => a.localeCompare(b));
    const platforms = Array.from(byPlatform.keys());

    const allValues: number[] = [];
    for (const pMap of byPlatform.values()) {
      for (const v of pMap.values()) allValues.push(v);
    }
    if (targetPrice && targetPrice > 0) allValues.push(targetPrice);

    const minVal = allValues.length > 0 ? Math.min(...allValues) : 0;
    const maxVal = allValues.length > 0 ? Math.max(...allValues) : 100;
    const pad = Math.max((maxVal - minVal) * 0.12, minVal * 0.04, 1);
    const yMin = Math.max(0, Math.floor(minVal - pad));
    const yMax = Math.ceil(maxVal + pad);

    return { days, platforms, byPlatform, yMin, yMax };
  }, [snapshots, range, targetPrice]);

  const width = 820;
  const height = 240;
  const mLeft = 58;
  const mRight = 22;
  const mTop = 18;
  const mBottom = 30;
  const plotW = width - mLeft - mRight;
  const plotH = height - mTop - mBottom;

  const { days, platforms, byPlatform, yMin, yMax } = chartData;
  const ySpan = yMax - yMin || 1;

  const xOf = (idx: number) =>
    days.length <= 1 ? mLeft + plotW / 2 : mLeft + (idx / (days.length - 1)) * plotW;

  const yOf = (val: number) => mTop + (1 - (val - yMin) / ySpan) * plotH;

  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const val = yMin + t * ySpan;
    return { val: Math.round(val), y: yOf(val) };
  });

  const spikeBand = useMemo(() => {
    if (!health.fakeDiscountDetected || !health.spikePeakPrice || days.length < 2) {
      return null;
    }
    const cutoff = new Date(Date.now() - 14 * 86400_000).toISOString().slice(0, 10);
    const startIdx = days.findIndex((d) => d >= cutoff);
    if (startIdx < 0) return null;
    return {
      x1: xOf(startIdx),
      x2: xOf(days.length - 1),
    };
  }, [health.fakeDiscountDetected, health.spikePeakPrice, days]);

  const activeDay = hoverIdx !== null && days[hoverIdx] ? days[hoverIdx] : null;
  const recentSnapshots = useMemo(() => [...snapshots].reverse().slice(0, 40), [snapshots]);

  return (
    <section className="panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <h2 className="panel-title">价格走势</h2>
          {activeModelLabel && (
            <span className="pill pill-deal" style={{ fontSize: 11.5 }}>
              当前型号：{activeModelLabel}
            </span>
          )}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setShowAudit((v) => !v)}
          >
            {showAudit ? <ChevronUp size={13} /> : <ChevronDown size={13} />}
            快照明细纠错 ({snapshots.length})
          </button>

          {snapshots.length >= 2 && (
            <div className="segmented" role="group" aria-label="时间区间">
              <button
                type="button"
                className={range === '30' ? 'active' : ''}
                onClick={() => setRange('30')}
              >
                近30天
              </button>
              <button
                type="button"
                className={range === '90' ? 'active' : ''}
                onClick={() => setRange('90')}
              >
                近90天
              </button>
              <button
                type="button"
                className={range === 'all' ? 'active' : ''}
                onClick={() => setRange('all')}
              >
                全部记录
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="metrics-strip-compact">
        <div className="metric-inline">
          <span className="metric-inline-label">历史最低</span>
          <strong className="num">{formatYuan(health.allTimeLow)}</strong>
          {health.gapToAllTimeLow !== null && (
            <span className="metric-inline-sub num">
              {health.gapToAllTimeLow <= 0
                ? '当前即史低'
                : `距史低 +${formatYuan(health.gapToAllTimeLow)}`}
            </span>
          )}
        </div>

        <div className="metric-inline">
          <span className="metric-inline-label">90天分位</span>
          <strong className="num">
            {health.percentile90d !== null ? `${health.percentile90d}%` : '—'}
          </strong>
          {health.median90d !== null && (
            <span className="metric-inline-sub num">
              中位 {formatYuan(health.median90d)}
            </span>
          )}
        </div>

        <div className="metric-inline">
          <span className="metric-inline-label">目标价</span>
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
                {targetPrice
                  ? health.targetReached
                    ? `已低 ${formatYuan(Math.abs(health.gapToTarget ?? 0))}`
                    : `差 ${formatYuan(health.gapToTarget)}`
                  : '未设'}
              </strong>
              {targetPrice && (
                <span className="metric-inline-sub num">
                  ({formatYuan(targetPrice)})
                </span>
              )}
              <Pencil size={11} className="kpi-target-edit-icon" />
            </button>
          ) : (
            <>
              <strong
                className="num"
                style={{
                  color: health.targetReached ? 'var(--accent-deal)' : 'var(--ink-primary)',
                }}
              >
                {targetPrice
                  ? health.targetReached
                    ? `已低 ${formatYuan(Math.abs(health.gapToTarget ?? 0))}`
                    : `差 ${formatYuan(health.gapToTarget)}`
                  : '未设'}
              </strong>
              {targetPrice && (
                <span className="metric-inline-sub num">
                  ({formatYuan(targetPrice)})
                </span>
              )}
            </>
          )}
        </div>

        <div className="metric-inline">
          <span className="metric-inline-label">促销检测</span>
          <strong
            style={{
              color: health.fakeDiscountDetected
                ? 'var(--accent-alert)'
                : 'var(--accent-deal)',
            }}
          >
            {health.fakeDiscountDetected ? '疑似先涨后降' : '正常'}
          </strong>
          {health.baselinePrice && (
            <span className="metric-inline-sub num">
              常态约 {formatYuan(health.baselinePrice)}
            </span>
          )}
        </div>
      </div>

      {health.fakeDiscountDetected && health.fakeDiscountReason && (
        <div className="banner-alert">
          <AlertTriangle size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>{health.fakeDiscountReason}</div>
        </div>
      )}

      {!health.fakeDiscountDetected && health.targetReached && (
        <div className="banner-deal">
          <CheckCircle2 size={18} style={{ flexShrink: 0, marginTop: 1 }} />
          <div>
            当前最低真实到手价（{formatYuan(health.currentLowest)}）已低于你设定的目标价（
            {formatYuan(targetPrice)}），属于真实好价入手窗口。
          </div>
        </div>
      )}

      {days.length < 2 ? (
        <div
          style={{
            padding: '12px 18px',
            fontSize: 12.5,
            color: 'var(--ink-muted)',
          }}
        >
          当前仅有 {days.length} 个采样日快照；随着手动更新或定时巡检，将自动绘制多平台走势曲线。
        </div>
      ) : (
        <div className="panel-body">
          <div style={{ position: 'relative' }}>
            <svg
              viewBox={`0 0 ${width} ${height}`}
              style={{ width: '100%', height: 'auto', display: 'block', overflow: 'visible' }}
              onMouseLeave={() => setHoverIdx(null)}
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const relX = ((e.clientX - rect.left) / rect.width) * width;
                const clamped = Math.max(mLeft, Math.min(width - mRight, relX));
                const idx = Math.round(((clamped - mLeft) / plotW) * (days.length - 1));
                setHoverIdx(Math.max(0, Math.min(days.length - 1, idx)));
              }}
            >
              {spikeBand && (
                <rect
                  x={spikeBand.x1}
                  y={mTop}
                  width={Math.max(8, spikeBand.x2 - spikeBand.x1)}
                  height={plotH}
                  fill="rgba(201, 59, 43, 0.08)"
                />
              )}

              {yTicks.map((t, i) => (
                <g key={i}>
                  <line
                    x1={mLeft}
                    y1={t.y}
                    x2={width - mRight}
                    y2={t.y}
                    stroke="var(--chart-grid)"
                    strokeWidth="1"
                  />
                  <text
                    x={mLeft - 8}
                    y={t.y + 4}
                    textAnchor="end"
                    fontSize="11"
                    fill="var(--chart-axis)"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    ¥{t.val}
                  </text>
                </g>
              ))}

              {targetPrice && targetPrice >= yMin && targetPrice <= yMax && (
                <g>
                  <line
                    x1={mLeft}
                    y1={yOf(targetPrice)}
                    x2={width - mRight}
                    y2={yOf(targetPrice)}
                    stroke="var(--accent-deal)"
                    strokeWidth="1.5"
                    strokeDasharray="5 4"
                  />
                  <text
                    x={width - mRight}
                    y={yOf(targetPrice) - 5}
                    textAnchor="end"
                    fontSize="11"
                    fontWeight="600"
                    fill="var(--accent-deal)"
                  >
                    目标价 ¥{targetPrice}
                  </text>
                </g>
              )}

              {platforms.map((platform) => {
                const pMap = byPlatform.get(platform)!;
                const pts: Array<{ x: number; y: number; val: number }> = [];
                days.forEach((d, idx) => {
                  const val = pMap.get(d);
                  if (val !== undefined) {
                    pts.push({ x: xOf(idx), y: yOf(val), val });
                  }
                });
                if (pts.length === 0) return null;
                const dStr = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
                const color = PLATFORM_COLORS[platform];
                return (
                  <g key={platform}>
                    <polyline
                      fill="none"
                      stroke={color}
                      strokeWidth="2.2"
                      strokeLinejoin="round"
                      strokeLinecap="round"
                      points={dStr}
                    />
                    {pts.map((p, i) => (
                      <circle key={i} cx={p.x} cy={p.y} r="3" fill={color} />
                    ))}
                  </g>
                );
              })}

              {[0, Math.floor((days.length - 1) / 2), days.length - 1]
                .filter((v, i, arr) => arr.indexOf(v) === i)
                .map((idx) => (
                  <text
                    key={idx}
                    x={xOf(idx)}
                    y={height - 6}
                    textAnchor={idx === 0 ? 'start' : idx === days.length - 1 ? 'end' : 'middle'}
                    fontSize="11"
                    fill="var(--chart-axis)"
                  >
                    {days[idx].slice(5)}
                  </text>
                ))}

              {hoverIdx !== null && (
                <line
                  x1={xOf(hoverIdx)}
                  y1={mTop}
                  x2={xOf(hoverIdx)}
                  y2={mTop + plotH}
                  stroke="var(--chart-crosshair)"
                  strokeWidth="1"
                  strokeDasharray="3 3"
                />
              )}
            </svg>

            <div
              style={{
                marginTop: 10,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: 10,
                fontSize: 12.5,
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: 14, flexWrap: 'wrap' }}>
                {platforms.map((p) => (
                  <span
                    key={p}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}
                  >
                    <span
                      style={{
                        width: 10,
                        height: 3,
                        borderRadius: 2,
                        background: PLATFORM_COLORS[p],
                      }}
                    />
                    {PLATFORM_LABELS[p]}
                  </span>
                ))}
              </div>

              {activeDay && hoverIdx !== null && (
                <div
                  className="num"
                  style={{
                    background: 'var(--bg-subtle)',
                    padding: '4px 10px',
                    borderRadius: 6,
                    display: 'flex',
                    alignItems: 'center',
                    gap: 12,
                  }}
                >
                  <span style={{ fontWeight: 600 }}>{activeDay}</span>
                  {platforms.map((p) => {
                    const v = byPlatform.get(p)?.get(activeDay);
                    if (v === undefined) return null;
                    return (
                      <span key={p}>
                        {PLATFORM_LABELS[p]}：{formatYuan(v)}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {showAudit && (
        <div style={{ borderTop: '1px solid var(--border)', background: 'var(--bg-canvas)' }}>
          <div style={{ padding: '10px 18px', fontSize: 12, color: 'var(--ink-muted)' }}>
            如因错填优惠券导致历史曲线异常或误报“先涨后降”，可在此直接修改或删除单条快照（最近 40 条）：
          </div>
          <div className="table-wrap" style={{ maxHeight: 260, overflowY: 'auto' }}>
            <table className="ledger-table">
              <thead>
                <tr>
                  <th>采样时间</th>
                  <th>平台</th>
                  <th>记录到手价</th>
                  <th>备注</th>
                  <th>纠错操作</th>
                </tr>
              </thead>
              <tbody>
                {recentSnapshots.map((s) => (
                  <tr key={s.id}>
                    <td className="num" style={{ fontSize: 12 }}>
                      {s.recordedAt.slice(0, 16).replace('T', ' ')}
                    </td>
                    <td>
                      <PlatformBadge platform={s.platform} />
                    </td>
                    <td className="num">
                      {editingSnapId === s.id ? (
                        <input
                          type="number"
                          step="0.01"
                          value={snapPriceDraft}
                          onChange={(e) => setSnapPriceDraft(e.target.value)}
                          style={{ width: 90, padding: '3px 6px' }}
                        />
                      ) : (
                        <strong>{formatYuan(s.netPrice)}</strong>
                      )}
                    </td>
                    <td style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{s.note || '—'}</td>
                    <td>
                      <div style={{ display: 'flex', gap: 6 }}>
                        {editingSnapId === s.id ? (
                          <>
                            <button
                              type="button"
                              className="btn btn-primary btn-sm"
                              onClick={async () => {
                                const val = Number(snapPriceDraft);
                                if (Number.isFinite(val) && val >= 0) {
                                  await onUpdateSnapshot(s.id, val);
                                }
                                setEditingSnapId(null);
                              }}
                            >
                              保存
                            </button>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setEditingSnapId(null)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="btn btn-sm"
                            onClick={() => {
                              setEditingSnapId(s.id);
                              setSnapPriceDraft(String(s.netPrice));
                            }}
                          >
                            <Pencil size={12} />
                            修正
                          </button>
                        )}
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => void onDeleteSnapshot(s.id)}
                          aria-label="删除快照"
                        >
                          <Trash2 size={13} color="var(--ink-muted)" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
