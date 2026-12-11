import type {
  EnrichedOffer,
  NetPriceBreakdown,
  PlatformOffer,
  PromoRules,
  PromoStep,
} from './types.js';

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Normalize physical specs into comparable standard units:
 * - kg / g -> per 100g
 * - L / ml -> per 100ml
 * - 片 / 包 / 抽 / 颗 / 瓶 / 袋 / 支 / 粒 -> per 1 unit
 * - 件 / 台 / 个 / 套 -> per 1 unit
 */
export function normalizeSpecUnit(
  specQty: number,
  specUnit: string
): { normalizedQty: number; unitLabel: string } | null {
  if (!Number.isFinite(specQty) || specQty <= 0) return null;
  const rawUnit = (specUnit || '').trim();
  const unitLower = rawUnit.toLowerCase();

  if (unitLower === 'kg' || rawUnit === '千克' || rawUnit === '公斤') {
    const grams = specQty * 1000;
    return { normalizedQty: grams / 100, unitLabel: '元/100g' };
  }
  if (unitLower === 'g' || rawUnit === '克') {
    return { normalizedQty: specQty / 100, unitLabel: '元/100g' };
  }
  if (rawUnit === '斤') {
    const grams = specQty * 500;
    return { normalizedQty: grams / 100, unitLabel: '元/100g' };
  }
  if (unitLower === 'l' || rawUnit === '升') {
    const ml = specQty * 1000;
    return { normalizedQty: ml / 100, unitLabel: '元/100ml' };
  }
  if (unitLower === 'ml' || rawUnit === '毫升') {
    return { normalizedQty: specQty / 100, unitLabel: '元/100ml' };
  }

  const countUnits = ['片', '包', '抽', '颗', '瓶', '袋', '支', '粒', '罐', '盒', '条', '双', '节'];
  if (countUnits.includes(rawUnit)) {
    return { normalizedQty: specQty, unitLabel: `元/${rawUnit}` };
  }

  const singleUnits = ['台', '件', '个', '套', '只', '把'];
  if (singleUnits.includes(rawUnit)) {
    return { normalizedQty: specQty, unitLabel: `元/${rawUnit}` };
  }

  if (rawUnit) {
    return { normalizedQty: specQty, unitLabel: `元/${rawUnit}` };
  }

  return null;
}

export function calculateNetPrice(
  offer: Pick<
    PlatformOffer,
    | 'listPrice'
    | 'fullReduction'
    | 'coupon'
    | 'subsidy'
    | 'cashback'
    | 'shippingFee'
    | 'specQty'
    | 'specUnit'
  > & { promoRules?: PromoRules }
): NetPriceBreakdown {
  const listPrice = Math.max(0, Number(offer.listPrice) || 0);
  const flatFullReduction = Math.max(0, Number(offer.fullReduction) || 0);
  const coupon = Math.max(0, Number(offer.coupon) || 0);
  const flatSubsidy = Math.max(0, Number(offer.subsidy) || 0);
  const cashback = Math.max(0, Number(offer.cashback) || 0);
  const shippingFee = Math.max(0, Number(offer.shippingFee) || 0);
  const rules: PromoRules = offer.promoRules ?? {};

  const promoSteps: PromoStep[] = [];

  // 1. Multi-buy bundle pricing
  const buyQty = Math.max(1, Math.floor(Number(rules.bundleBuyQty) || 1));
  const freeQty = Math.max(0, Math.floor(Number(rules.bundleFreeQty) || 0));
  const effectiveQty = buyQty + freeQty;
  const bundleRate =
    rules.bundleDiscountRate && rules.bundleDiscountRate > 0 && rules.bundleDiscountRate <= 1
      ? rules.bundleDiscountRate
      : 1;

  let orderSubtotal = round2(listPrice * buyQty);
  if (bundleRate < 1) {
    const bundleDiscount = round2(orderSubtotal * (1 - bundleRate));
    orderSubtotal = round2(orderSubtotal - bundleDiscount);
    if (bundleDiscount > 0) {
      promoSteps.push({
        label: `多件${Math.round(bundleRate * 100) / 10}折`,
        amount: -bundleDiscount,
      });
    }
  }
  if (freeQty > 0) {
    promoSteps.push({
      label: `买${buyQty}送${freeQty}（按均摊折算）`,
      amount: 0,
    });
  }

  // 2. Every-full reduction (每满 X 减 Y) + flat fullReduction
  let everyFullDiscount = 0;
  const efThreshold = Number(rules.everyFullThreshold) || 0;
  const efMinus = Number(rules.everyFullMinus) || 0;
  if (efThreshold > 0 && efMinus > 0 && orderSubtotal > 0) {
    if (orderSubtotal >= efThreshold) {
      const times = Math.floor(orderSubtotal / efThreshold);
      everyFullDiscount = round2(times * efMinus);
      promoSteps.push({
        label: `每满${efThreshold}减${efMinus} (×${times})`,
        amount: -everyFullDiscount,
      });
    } else if (rules.allowCoudanProrate) {
      everyFullDiscount = round2((orderSubtotal / efThreshold) * efMinus);
      promoSteps.push({
        label: `凑单分摊每满${efThreshold}减${efMinus}`,
        amount: -everyFullDiscount,
      });
    }
  }

  if (flatFullReduction > 0) {
    promoSteps.push({ label: '手动满减', amount: -round2(flatFullReduction) });
  }

  const totalFullReduction = round2(flatFullReduction + everyFullDiscount);
  let running = Math.max(0, round2(orderSubtotal - totalFullReduction));

  // 3. Coupons
  if (coupon > 0) {
    promoSteps.push({ label: '店铺/品类券', amount: -round2(coupon) });
    running = Math.max(0, round2(running - coupon));
  }

  // 4. Member discount (88VIP / PLUS)
  let memberDiscountAmt = 0;
  const memberRate = Number(rules.memberDiscountRate) || 0;
  if (memberRate > 0 && memberRate < 1 && running > 0) {
    memberDiscountAmt = round2(running * (1 - memberRate));
    running = Math.max(0, round2(running - memberDiscountAmt));
    if (memberDiscountAmt > 0) {
      promoSteps.push({
        label: `会员折扣 (${Math.round(memberRate * 100) / 10}折)`,
        amount: -memberDiscountAmt,
      });
    }
  }

  // 5. National/Gov subsidy (percentage with cap) + flat subsidy
  let govSubsidyAmt = 0;
  const govRate = Number(rules.govSubsidyRate) || 0;
  if (govRate > 0 && govRate < 1 && running > 0) {
    const cap = Number(rules.govSubsidyCap) > 0 ? Number(rules.govSubsidyCap) : 2000;
    govSubsidyAmt = round2(Math.min(running * govRate, cap));
    running = Math.max(0, round2(running - govSubsidyAmt));
    if (govSubsidyAmt > 0) {
      promoSteps.push({
        label: `国补/消费券 ${Math.round(govRate * 100)}%`,
        amount: -govSubsidyAmt,
      });
    }
  }

  if (flatSubsidy > 0) {
    promoSteps.push({ label: '百亿/平台补贴', amount: -round2(flatSubsidy) });
    running = Math.max(0, round2(running - flatSubsidy));
  }

  const totalSubsidy = round2(flatSubsidy + govSubsidyAmt);

  // 6. Cashback + gift deduction + shipping
  if (cashback > 0) {
    promoSteps.push({ label: '确认返现/京豆', amount: -round2(cashback) });
  }
  const giftDeduction = Math.max(0, Number(rules.giftValueDeduction) || 0);
  if (giftDeduction > 0) {
    promoSteps.push({ label: '赠品折价抵扣', amount: -round2(giftDeduction) });
  }
  if (shippingFee > 0) {
    promoSteps.push({ label: '运费', amount: round2(shippingFee) });
  }

  const orderNet = Math.max(0, round2(running - cashback - giftDeduction + shippingFee));
  const netPrice = round2(orderNet / effectiveQty);

  const totalDiscount = round2(
    Math.max(0, listPrice + shippingFee / effectiveQty - netPrice)
  );
  const discountRate =
    listPrice > 0 ? round2(Math.max(0, (listPrice - netPrice) / listPrice)) : 0;

  const spec = normalizeSpecUnit(offer.specQty, offer.specUnit);
  let unitPrice: number | null = null;
  let unitLabel: string | null = null;

  if (spec && spec.normalizedQty > 0) {
    unitPrice = round2(netPrice / spec.normalizedQty);
    unitLabel = spec.unitLabel;
  }

  return {
    listPrice: round2(listPrice),
    fullReduction: totalFullReduction,
    coupon: round2(coupon),
    subsidy: totalSubsidy,
    cashback: round2(cashback),
    shippingFee: round2(shippingFee),
    totalDiscount,
    netPrice,
    discountRate,
    unitPrice,
    unitLabel,
    promoSteps,
    effectiveQty,
  };
}

export function enrichAndRankOffers(
  offers: PlatformOffer[],
  sortBy: 'netPrice' | 'unitPrice' = 'netPrice'
): EnrichedOffer[] {
  const withBreakdown = offers.map((offer) => ({
    ...offer,
    breakdown: calculateNetPrice(offer),
  }));

  const inStockOffers = withBreakdown.filter((o) => o.inStock);
  const pool = inStockOffers.length > 0 ? inStockOffers : withBreakdown;

  const lowestNet =
    pool.length > 0
      ? Math.min(...pool.map((o) => o.breakdown.netPrice))
      : 0;

  const unitPool = pool.filter((o) => o.breakdown.unitPrice !== null);
  const lowestUnit =
    unitPool.length > 0
      ? Math.min(...unitPool.map((o) => o.breakdown.unitPrice as number))
      : null;

  const enriched: EnrichedOffer[] = withBreakdown.map((o) => ({
    ...o,
    diffFromLowestNet: round2(o.breakdown.netPrice - lowestNet),
    isLowestNet: o.inStock && o.breakdown.netPrice === lowestNet,
    isLowestUnit:
      o.inStock &&
      lowestUnit !== null &&
      o.breakdown.unitPrice !== null &&
      o.breakdown.unitPrice === lowestUnit,
  }));

  enriched.sort((a, b) => {
    if (a.inStock !== b.inStock) return a.inStock ? -1 : 1;
    if (sortBy === 'unitPrice') {
      const ua = a.breakdown.unitPrice ?? Number.POSITIVE_INFINITY;
      const ub = b.breakdown.unitPrice ?? Number.POSITIVE_INFINITY;
      if (ua !== ub) return ua - ub;
    }
    return a.breakdown.netPrice - b.breakdown.netPrice;
  });

  return enriched;
}
