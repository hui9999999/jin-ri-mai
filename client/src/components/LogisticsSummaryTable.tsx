import { useMemo } from 'react';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { parseOrderTraceSummary } from '@shared/logistics';
import type { LogisticsTraceNode } from '@shared/types';

interface LogisticsSummaryTableProps {
  latestTrace: string;
  latestTraceAt: string | null;
  traces: LogisticsTraceNode[];
  expanded: boolean;
  onToggleExpand?: () => void;
  emptyHint?: string;
}

function formatTraceTime(isoOrStr: string | null): string {
  if (!isoOrStr) return '';
  if (isoOrStr.includes('T') && isoOrStr.length >= 16) {
    return isoOrStr.slice(0, 16).replace('T', ' ');
  }
  return isoOrStr;
}

export function LogisticsSummaryTable({
  latestTrace,
  latestTraceAt,
  traces,
  expanded,
  onToggleExpand,
  emptyHint,
}: LogisticsSummaryTableProps) {
  const parsed = useMemo(() => parseOrderTraceSummary(latestTrace), [latestTrace]);
  const formattedAt = useMemo(() => formatTraceTime(latestTraceAt), [latestTraceAt]);

  const hasSummary =
    (parsed.isOrderSnapshot && parsed.columns.length > 0) || Boolean(parsed.fallbackText);

  if (!hasSummary && traces.length === 0 && !emptyHint) {
    return null;
  }

  return (
    <div className="logistics-summary-wrap">
      {parsed.isOrderSnapshot && parsed.columns.length > 0 ? (
        <div className="logistics-summary-scroll">
          <table className="logistics-summary-table">
            <thead>
              <tr>
                {parsed.columns.map((col) => (
                  <th key={col.label}>{col.label}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              <tr>
                {parsed.columns.map((col) => (
                  <td key={col.label}>{col.value}</td>
                ))}
              </tr>
            </tbody>
          </table>
        </div>
      ) : parsed.fallbackText ? (
        <div className="logistics-summary-scroll">
          <table className="logistics-summary-table is-trace-summary">
            <thead>
              <tr>
                <th>最新物流动态</th>
                {formattedAt && <th style={{ width: 146 }}>更新时间</th>}
              </tr>
            </thead>
            <tbody>
              <tr>
                <td>{parsed.fallbackText}</td>
                {formattedAt && (
                  <td className="logistics-trace-time-cell num">{formattedAt}</td>
                )}
              </tr>
            </tbody>
          </table>
        </div>
      ) : emptyHint ? (
        <div style={{ fontSize: 12, color: 'var(--ink-muted)' }}>{emptyHint}</div>
      ) : null}

      {traces.length > 0 && onToggleExpand && (
        <div className="logistics-summary-footer">
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            style={{ padding: '2px 8px', fontSize: 11.5 }}
            onClick={onToggleExpand}
          >
            {expanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
            物流轨迹明细 ({traces.length})
          </button>
        </div>
      )}

      {expanded && traces.length > 0 && (
        <div className="logistics-summary-scroll" style={{ marginTop: 6 }}>
          <table className="logistics-summary-table logistics-trace-table">
            <thead>
              <tr>
                <th style={{ width: 146 }}>时间</th>
                <th>物流节点</th>
              </tr>
            </thead>
            <tbody>
              {traces.map((node, idx) => (
                <tr key={`${node.time}_${idx}`}>
                  <td className="logistics-trace-time-cell num">{node.time || '-'}</td>
                  <td>{node.context}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
