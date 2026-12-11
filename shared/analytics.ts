import type { PriceHealthReport, PriceSnapshot } from './types.js';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0) {
    return round2((sorted[mid - 1] + sorted[mid]) / 2);
  }
  return round2(sorted[mid]);
}

function daysBetween(laterMs: number, earlierMs: number): number {
  return (laterMs - earlierMs) / (1000 * 60 * 60 * 24);
}

/**
 * Analyze historical snapshots to compute lows, percentile, target gap,
 * and detect "先涨后降" (artificial pre-promo price hike).
 */
export function analyzePriceHistory(
  snapshots: PriceSnapshot[],
  currentLowest: number | null,
  targetPrice: number | null,
  referenceNowMs: number = Date.now()
): PriceHealthReport {
  const valid = snapshots
    .filter((s) => Number.isFinite(s.netPrice) && s.netPrice > 0)
    .map((s) => ({
      ...s,
      ts: Date.parse(s.recordedAt),
    }))
    .filter((s) => Number.isFinite(s.ts))
    .sort((a, b) => a.ts - b.ts);

  // Build daily lowest curve across all platforms for fair cross-platform price health
  const dailyMinMap = new Map<string, { ts: number; netPrice: number; listPrice: number }>();
  for (const s of valid) {
    const dayKey = new Date(s.ts).toISOString().slice(0, 10);
    const existing = dailyMinMap.get(dayKey);
    if (!existing || s.netPrice < existing.netPrice) {
      dailyMinMap.set(dayKey, { ts: s.ts, netPrice: s.netPrice, listPrice: s.listPrice });
    }
  }
  const dailySeries = Array.from(dailyMinMap.values()).sort((a, b) => a.ts - b.ts);

  const effectiveCurrent =
    currentLowest !== null && currentLowest > 0
      ? round2(currentLowest)
      : dailySeries.length > 0
        ? round2(dailySeries[dailySeries.length - 1].netPrice)
        : null;

  const s30 = dailySeries.filter((d) => daysBetween(referenceNowMs, d.ts) <= 30);
  const s90 = dailySeries.filter((d) => daysBetween(referenceNowMs, d.ts) <= 90);

  const allValues = dailySeries.map((d) => d.netPrice);
  if (effectiveCurrent !== null) allValues.push(effectiveCurrent);

  const vals30 = s30.map((d) => d.netPrice);
  const vals90 = s90.map((d) => d.netPrice);

  const lowest30d = vals30.length > 0 ? round2(Math.min(...vals30)) : effectiveCurrent;
  const lowest90d = vals90.length > 0 ? round2(Math.min(...vals90)) : effectiveCurrent;
  const allTimeLow = allValues.length > 0 ? round2(Math.min(...allValues)) : effectiveCurrent;
  const median90d = vals90.length > 0 ? median(vals90) : median(allValues);

  let percentile90d: number | null = null;
  if (effectiveCurrent !== null && vals90.length >= 2) {
    const min90 = Math.min(...vals90);
    const max90 = Math.max(...vals90);
    if (max90 > min90) {
      percentile90d = Math.round(
        Math.min(100, Math.max(0, ((effectiveCurrent - min90) / (max90 - min90)) * 100))
      );
    } else {
      percentile90d = 50;
    }
  }

  const gapToAllTimeLow =
    effectiveCurrent !== null && allTimeLow !== null
      ? round2(effectiveCurrent - allTimeLow)
      : null;

  const gapToAllTimeLowPct =
    gapToAllTimeLow !== null && allTimeLow && allTimeLow > 0
      ? round2((gapToAllTimeLow / allTimeLow) * 100)
      : null;

  const gapToTarget =
    effectiveCurrent !== null && targetPrice !== null && targetPrice > 0
      ? round2(effectiveCurrent - targetPrice)
      : null;

  const targetReached =
    effectiveCurrent !== null && targetPrice !== null && targetPrice > 0
      ? effectiveCurrent <= targetPrice
      : false;

  // Detect 先涨后降:
  // Baseline window: 15..55 days ago (median netPrice)
  // Recent spike window: 1..14 days ago (max netPrice or listPrice)
  let fakeDiscountDetected = false;
  let fakeDiscountReason: string | null = null;
  let spikePeakPrice: number | null = null;
  let baselinePrice: number | null = null;

  const baselinePoints = dailySeries.filter((d) => {
    const age = daysBetween(referenceNowMs, d.ts);
    return age >= 15 && age <= 55;
  });
  const recentWindowPoints = dailySeries.filter((d) => {
    const age = daysBetween(referenceNowMs, d.ts);
    return age >= 0.5 && age <= 14;
  });

  if (baselinePoints.length >= 3 && recentWindowPoints.length >= 1 && effectiveCurrent !== null) {
    const baseMed = median(baselinePoints.map((p) => p.netPrice));
    const recentPeak = Math.max(...recentWindowPoints.map((p) => p.netPrice));

    if (baseMed && baseMed > 0) {
      baselinePrice = baseMed;
      spikePeakPrice = round2(recentPeak);
      const spikeRatio = (recentPeak - baseMed) / baseMed;
      // Spike >= 10% above baseline, and current price is still >= 96% of baseline (not a genuine deep discount)
      if (spikeRatio >= 0.1 && effectiveCurrent >= baseMed * 0.96) {
        fakeDiscountDetected = true;
        const pct = Math.round(spikeRatio * 100);
        fakeDiscountReason = `近14天内曾先涨价至 ¥${spikePeakPrice}（较前期常态价 ¥${baseMed} 虚高 +${pct}%），当前降至 ¥${effectiveCurrent} 实为回调至常态区间，谨防“先涨后降”伪促销。`;
      }
    }
  }

  return {
    currentLowest: effectiveCurrent,
    lowest30d,
    lowest90d,
    allTimeLow,
    median90d,
    percentile90d,
    gapToAllTimeLow,
    gapToAllTimeLowPct,
    gapToTarget,
    targetReached,
    fakeDiscountDetected,
    fakeDiscountReason,
    spikePeakPrice,
    baselinePrice,
  };
}
