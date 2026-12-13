import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluatePriceProtection } from '../shared/priceProtect.js';
import { enrichAndRankOffers } from '../shared/pricing.js';
import type { PlatformOffer } from '../shared/types.js';

function makeOffer(platform: 'jd' | 'pdd', listPrice: number): PlatformOffer {
  const now = '2026-12-08T00:00:00.000Z';
  return {
    id: `off_${platform}`,
    groupId: 'grp_1',
    platform,
    shopName: platform === 'jd' ? '京东自营' : '拼多多',
    title: '测试商品',
    url: '',
    canonicalKey: '',
    skuLabel: '',
    specQty: 1,
    specUnit: '台',
    listPrice,
    fullReduction: 0,
    coupon: 0,
    subsidy: 0,
    cashback: 0,
    shippingFee: 0,
    promoRules: {},
    isOfficial: platform === 'jd',
    inStock: true,
    source: 'manual',
    lastCheckedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

test('evaluatePriceProtection computes claimable refund within active window', () => {
  const nowMs = Date.UTC(2026, 11, 8, 10, 0, 0);
  const offers = enrichAndRankOffers([makeOffer('jd', 950), makeOffer('pdd', 900)], 'netPrice');

  const report = evaluatePriceProtection(
    {
      status: 'purchased',
      purchasedPrice: 1020,
      purchasedPlatform: 'jd',
      priceProtectUntil: new Date(nowMs + 10 * 86400_000).toISOString(),
    },
    offers,
    nowMs
  );

  assert.equal(report.active, true);
  assert.equal(report.isExpired, false);
  assert.equal(report.daysLeft, 10);
  // Matches purchased platform (jd: 950), not pdd (900)
  assert.equal(report.bestMatchingNetPrice, 950);
  assert.equal(report.claimableAmount, 70);
});

test('evaluatePriceProtection marks expired window and yields no claimable amount', () => {
  const nowMs = Date.UTC(2026, 11, 8, 10, 0, 0);
  const offers = enrichAndRankOffers([makeOffer('jd', 800)], 'netPrice');

  const report = evaluatePriceProtection(
    {
      status: 'purchased',
      purchasedPrice: 1020,
      purchasedPlatform: 'jd',
      priceProtectUntil: new Date(nowMs - 2 * 86400_000).toISOString(),
    },
    offers,
    nowMs
  );

  assert.equal(report.active, false);
  assert.equal(report.isExpired, true);
  assert.equal(report.claimableAmount, null);
});

test('evaluatePriceProtection does not fall back to other platforms when purchased platform has no in-stock offers', () => {
  const nowMs = Date.UTC(2026, 11, 8, 10, 0, 0);
  const offers = enrichAndRankOffers([makeOffer('pdd', 850)], 'netPrice');

  const report = evaluatePriceProtection(
    {
      status: 'purchased',
      purchasedPrice: 1000,
      purchasedPlatform: 'jd',
      priceProtectUntil: new Date(nowMs + 5 * 86400_000).toISOString(),
    },
    offers,
    nowMs
  );

  assert.equal(report.bestMatchingNetPrice, null);
  assert.equal(report.claimableAmount, null);
});
