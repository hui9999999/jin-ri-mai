import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateNetPrice, enrichAndRankOffers } from '../shared/pricing.js';
import type { PlatformOffer } from '../shared/types.js';

function makeOffer(overrides: Partial<PlatformOffer> = {}): PlatformOffer {
  const now = '2026-12-08T00:00:00.000Z';
  return {
    id: 'offer_1',
    groupId: 'grp_1',
    platform: 'jd',
    shopName: '京东自营',
    title: '测试商品',
    url: 'https://item.jd.com/10001.html',
    canonicalKey: 'jd:10001',
    skuLabel: '标准版',
    specQty: 1,
    specUnit: '件',
    listPrice: 1000,
    fullReduction: 0,
    coupon: 0,
    subsidy: 0,
    cashback: 0,
    shippingFee: 0,
    promoRules: {},
    isOfficial: true,
    inStock: true,
    source: 'manual',
    lastCheckedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test('calculateNetPrice computes discount stack and floors at 0', () => {
  const b1 = calculateNetPrice(
    makeOffer({
      listPrice: 1999,
      fullReduction: 200,
      coupon: 150,
      subsidy: 100,
      cashback: 20,
      shippingFee: 10,
    })
  );
  assert.equal(b1.totalDiscount, 470);
  assert.equal(b1.netPrice, 1539);

  const b2 = calculateNetPrice(
    makeOffer({
      listPrice: 50,
      coupon: 100,
      shippingFee: 0,
    })
  );
  assert.equal(b2.netPrice, 0);
});

test('calculateNetPrice normalizes grams, kilograms, ml, L into unit prices', () => {
  const g750 = calculateNetPrice(
    makeOffer({ listPrice: 120, coupon: 30, specQty: 750, specUnit: 'g' })
  );
  assert.equal(g750.netPrice, 90);
  assert.equal(g750.unitPrice, 12);
  assert.equal(g750.unitLabel, '元/100g');

  const kg15 = calculateNetPrice(
    makeOffer({ listPrice: 150, specQty: 1.5, specUnit: 'kg' })
  );
  assert.equal(kg15.unitPrice, 10);
  assert.equal(kg15.unitLabel, '元/100g');

  const l2 = calculateNetPrice(
    makeOffer({ listPrice: 40, specQty: 2, specUnit: 'L' })
  );
  assert.equal(l2.unitPrice, 2);
  assert.equal(l2.unitLabel, '元/100ml');
});

test('enrichAndRankOffers identifies lowest net vs lowest unit price independently', () => {
  const smallPack = makeOffer({
    id: 'small',
    platform: 'pdd',
    specQty: 400,
    specUnit: 'g',
    listPrice: 68, // 17 元/100g
  });
  const largePack = makeOffer({
    id: 'large',
    platform: 'jd',
    specQty: 750,
    specUnit: 'g',
    listPrice: 129,
    coupon: 30, // net 99 -> 13.2 元/100g
  });

  const byNet = enrichAndRankOffers([smallPack, largePack], 'netPrice');
  assert.equal(byNet[0].id, 'small');
  assert.equal(byNet[0].isLowestNet, true);
  assert.equal(byNet[0].isLowestUnit, false);

  const byUnit = enrichAndRankOffers([smallPack, largePack], 'unitPrice');
  assert.equal(byUnit[0].id, 'large');
  assert.equal(byUnit[0].isLowestUnit, true);
  assert.equal(byUnit[0].diffFromLowestNet, 31);
});

test('calculateNetPrice evaluates promoRules: everyFull, coudan prorate, 88VIP, govSubsidy cap, and bundle', () => {
  // Every 300 minus 50 + 88VIP 95% + 15% gov subsidy
  const res = calculateNetPrice(
    makeOffer({
      listPrice: 1299,
      coupon: 50,
      promoRules: {
        everyFullThreshold: 300,
        everyFullMinus: 50, // 4 * 50 = 200 -> 1099 - 50 coupon = 1049
        memberDiscountRate: 0.95, // 1049 * 0.95 = 996.55
        govSubsidyRate: 0.15, // 996.55 * 0.85 = 847.07
        govSubsidyCap: 2000,
      },
    })
  );
  assert.equal(res.netPrice, 847.07);
  assert.ok(res.promoSteps.some((s) => s.label.includes('每满300减50')));
  assert.ok(res.promoSteps.some((s) => s.label.includes('国补')));

  // Gov subsidy cap at 2000 on expensive item
  const capped = calculateNetPrice(
    makeOffer({
      listPrice: 15000,
      promoRules: { govSubsidyRate: 0.2, govSubsidyCap: 2000 },
    })
  );
  assert.equal(capped.netPrice, 13000);

  // Coudan prorate when below threshold
  const coudan = calculateNetPrice(
    makeOffer({
      listPrice: 150,
      promoRules: {
        everyFullThreshold: 300,
        everyFullMinus: 50,
        allowCoudanProrate: true,
      },
    })
  );
  assert.equal(coudan.netPrice, 125);

  // Coudan prorate when above threshold (450 * 50/300 = 75 off -> 375)
  const coudanAbove = calculateNetPrice(
    makeOffer({
      listPrice: 450,
      promoRules: {
        everyFullThreshold: 300,
        everyFullMinus: 50,
        allowCoudanProrate: true,
      },
    })
  );
  assert.equal(coudanAbove.netPrice, 375);

  // Multi-buy bundle: buy 2 at 80% off
  const bundle = calculateNetPrice(
    makeOffer({
      listPrice: 100,
      promoRules: {
        bundleBuyQty: 2,
        bundleDiscountRate: 0.8,
      },
    })
  );
  assert.equal(bundle.effectiveQty, 2);
  assert.equal(bundle.netPrice, 80);
});
