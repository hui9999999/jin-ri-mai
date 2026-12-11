import type { EnrichedOffer, PriceProtectReport, ProductGroup } from './types.js';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Evaluate active post-purchase price protection status and claimable refund delta.
 */
export function evaluatePriceProtection(
  group: Pick<
    ProductGroup,
    'status' | 'purchasedPrice' | 'purchasedPlatform' | 'priceProtectUntil'
  >,
  offers: EnrichedOffer[],
  nowMs: number = Date.now()
): PriceProtectReport {
  if (
    group.status !== 'purchased' ||
    group.purchasedPrice === null ||
    group.purchasedPrice <= 0
  ) {
    return {
      active: false,
      isExpired: false,
      daysLeft: null,
      bestMatchingNetPrice: null,
      claimableAmount: null,
    };
  }

  let daysLeft: number | null = null;
  let isExpired = false;

  if (group.priceProtectUntil) {
    const untilMs = Date.parse(group.priceProtectUntil);
    if (Number.isFinite(untilMs)) {
      const diffDays = Math.ceil((untilMs - nowMs) / 86400_000);
      if (diffDays <= 0) {
        isExpired = true;
        daysLeft = 0;
      } else {
        daysLeft = diffDays;
      }
    }
  }

  // Match purchased platform first (price protection requires same platform/store); fallback to all in-stock
  const inStock = offers.filter((o) => o.inStock);
  const samePlatform = group.purchasedPlatform
    ? inStock.filter((o) => o.platform === group.purchasedPlatform)
    : inStock;
  const pool = samePlatform.length > 0 ? samePlatform : inStock;

  const bestMatchingNetPrice =
    pool.length > 0 ? Math.min(...pool.map((o) => o.breakdown.netPrice)) : null;

  const claimableAmount =
    !isExpired &&
    bestMatchingNetPrice !== null &&
    bestMatchingNetPrice < group.purchasedPrice
      ? round2(group.purchasedPrice - bestMatchingNetPrice)
      : null;

  return {
    active: !isExpired,
    isExpired,
    daysLeft,
    bestMatchingNetPrice,
    claimableAmount,
  };
}
