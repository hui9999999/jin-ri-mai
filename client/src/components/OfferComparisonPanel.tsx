import { useMemo, useState } from 'react';
import { Scale, Sparkles } from 'lucide-react';
import { buildOfferComparison, type ComparisonTone } from '@shared/offerCompare';
import type { EnrichedOffer } from '@shared/types';
import { PlatformBadge } from './PlatformBadge';

interface OfferComparisonPanelProps {
  groupName: string;
  category?: string;
  offers: EnrichedOffer[];
  onAskAiCompare?: (prompt: string) => void;
}

function pillClassForTone(tone?: ComparisonTone): string {
  if (tone === 'good') return 'compare-pill compare-pill-good';
  if (tone === 'warn') return 'compare-pill compare-pill-warn';
  return 'compare-pill compare-pill-neutral';
}

export function OfferComparisonPanel({
  groupName,
  category,
  offers,
  onAskAiCompare,
}: OfferComparisonPanelProps) {
  const [diffOnly, setDiffOnly] = useState(false);

  const comparison = useMemo(
    () => buildOfferComparison({ groupName, category, offers }),
    [groupName, category, offers]
  );

  if (!comparison) return null;

  const hasDiffRows = comparison.specRows.some((r) => r.hasDifference);
  const hasSameRows = comparison.specRows.some((r) => !r.hasDifference);
  const showDiffToggle = hasDiffRows && hasSameRows;
  const visibleRows =
    diffOnly && hasDiffRows
      ? comparison.specRows.filter((r) => r.hasDifference)
      : comparison.specRows;

  const handleAskAi = () => {
    if (!onAskAiCompare) return;
    const focusHint =
      comparison.domain === 'powerbank'
        ? '电芯/协议/品控或售后差异'
        : '核心规格/材质/品控或售后差异';
    const lines = comparison.columns.map(
      (c, idx) =>
        `${idx + 1}. [${c.shortLabel}] 到手价 ¥${c.netPrice} | 型号:${c.modelLabel} | 成色:${c.conditionLabel} | 渠道:${c.channelLabel} | 标题:${c.title}`
    );
    const prompt = [
      `请帮我深度横向对比「${groupName}」组内的这 ${comparison.columns.length} 款同组报价（补充标题未标明的${focusHint}，并给出明确购买建议）：`,
      ...lines,
    ].join('\n');
    onAskAiCompare(prompt);
  };

  return (
    <section className="panel compare-panel">
      <div className="panel-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <Scale size={15} color="var(--accent-deal)" />
          <h3 className="panel-title">同组横向对比</h3>
          <span className="pill pill-neutral" style={{ fontSize: 11 }}>
            {comparison.domainLabel}
          </span>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {showDiffToggle && (
            <button
              type="button"
              className={`preset-chip ${diffOnly ? 'active' : ''}`}
              onClick={() => setDiffOnly((v) => !v)}
            >
              仅看差异
            </button>
          )}
          {onAskAiCompare && (
            <button
              type="button"
              className="btn btn-sm"
              onClick={handleAskAi}
              title="让 AI 补全隐性参数差异并给出选购建议"
            >
              <Sparkles size={12} color="var(--accent-deal)" />
              AI 深度对比
            </button>
          )}
        </div>
      </div>

      <div className="compare-summary">{comparison.summaryLine}</div>

      <div className="compare-bars">
        {comparison.bars.map((bar) => (
          <div key={bar.key} className="compare-bar-group">
            <div className="compare-bar-head">
              <span className="compare-bar-label">{bar.label}</span>
              <span className="compare-bar-hint">{bar.directionHint}</span>
            </div>
            <div className="compare-bar-list">
              {bar.items.map((item) => (
                <div key={item.offerId} className="compare-bar-row">
                  <div className="compare-bar-name" title={item.shortLabel}>
                    <PlatformBadge platform={item.platform} />
                    <span className="compare-bar-name-text">{item.shortLabel}</span>
                  </div>
                  <div className="compare-bar-track">
                    <div
                      className={`compare-bar-fill ${
                        item.numericValue === null
                          ? 'is-empty'
                          : item.isBest
                            ? 'is-best'
                            : 'is-normal'
                      }`}
                      style={{ width: `${item.ratio}%` }}
                    />
                  </div>
                  <div className="compare-bar-val num">
                    <span>{item.displayText}</span>
                    {item.deltaText && (
                      <span
                        className={`compare-bar-delta ${
                          item.isBest ? 'is-best' : 'is-diff'
                        }`}
                      >
                        {item.deltaText}
                      </span>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

      {visibleRows.length > 0 && (
        <div className="compare-table-wrap">
          <table className="compare-table">
            <thead>
              <tr>
                <th className="compare-col-metric">对比项</th>
                {comparison.columns.map((col) => (
                  <th key={col.offerId} title={col.title}>
                    <div className="compare-th-cell">
                      <PlatformBadge platform={col.platform} />
                      <span>{col.shortLabel}</span>
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.key}>
                  <td className="compare-col-metric">
                    <span className="compare-metric-name">
                      {row.hasDifference && <span className="compare-diff-dot" title="存在差异" />}
                      {row.label}
                    </span>
                  </td>
                  {row.cells.map((cell) => (
                    <td key={cell.offerId}>
                      {cell.tags && cell.tags.length > 0 ? (
                        <div className="compare-tag-list">
                          {cell.tags.map((t) => (
                            <span key={t.label} className={pillClassForTone(t.tone)}>
                              {t.label}
                            </span>
                          ))}
                        </div>
                      ) : cell.tone ? (
                        <span className={pillClassForTone(cell.tone)}>{cell.text}</span>
                      ) : (
                        <span style={{ color: 'var(--ink-secondary)' }}>{cell.text}</span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
