import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePassiveSkuMatch,
  extractUrlSkuId,
  isGenericSkuLabel,
  isSameSku,
} from '../shared/skuMatch.js';
import type { OfferSkuGroup, PlatformOffer } from '../shared/types.js';

function makeOffer(overrides: Partial<PlatformOffer> = {}): PlatformOffer {
  const now = '2026-12-09T00:00:00.000Z';
  return {
    id: 'off_1',
    groupId: 'grp_1',
    platform: 'tmall',
    shopName: 'MINISO名创优品家纺旗舰店',
    title: '名创优品枕头枕芯乳胶颈椎助睡眠记忆枕',
    url: 'https://detail.tmall.com/item.htm?id=824568629732',
    canonicalKey: 'tmall:824568629732',
    skuLabel: '48*74cm单只装 · 浅蓝中枕',
    specQty: 1,
    specUnit: '件',
    listPrice: 46,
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

const PILLOW_SKU_GROUPS: OfferSkuGroup[] = [
  {
    name: '规格',
    options: [
      { value: '48*74cm单只装', selected: true },
      { value: '48*74cm一对装', selected: false },
    ],
  },
  {
    name: '颜色高度',
    options: [
      { value: '浅蓝中枕', selected: true },
      { value: '浅蓝高枕', selected: false },
    ],
  },
];

test('extractUrlSkuId, isGenericSkuLabel, and isSameSku handle skuId, punctuation, and token order', () => {
  assert.equal(
    extractUrlSkuId('https://detail.tmall.com/item.htm?id=824568629732&skuId=55123456789'),
    '55123456789'
  );
  assert.equal(isGenericSkuLabel(''), true);
  assert.equal(isGenericSkuLabel('标准版'), true);
  assert.equal(isGenericSkuLabel('48*74cm单只装'), false);

  // Same skuId matches even if wording differs
  assert.equal(
    isSameSku(
      { url: 'https://detail.tmall.com/item.htm?id=824&skuId=551234', skuLabel: '浅蓝中枕' },
      { url: 'https://detail.tmall.com/item.htm?id=824&skuId=551234', skuLabel: '浅蓝中枕（升级）' }
    ),
    true
  );

  // Different skuIds reject even if label looks similar
  assert.equal(
    isSameSku(
      { url: 'https://detail.tmall.com/item.htm?id=824&skuId=551234', skuLabel: '浅蓝中枕' },
      { url: 'https://detail.tmall.com/item.htm?id=824&skuId=998877', skuLabel: '浅蓝中枕' }
    ),
    false
  );

  // Dimension order independence & punctuation normalization
  assert.equal(
    isSameSku(
      { skuLabel: '浅蓝中枕 · 48*74cm单只装' },
      { skuLabel: '【48*74cm单只装】/ 浅蓝中枕' }
    ),
    true
  );
});

test('evaluatePassiveSkuMatch auto-matches single-SKU items cleanly', () => {
  const offer = makeOffer({ skuLabel: '标准版', skuGroups: [] });
  const res = evaluatePassiveSkuMatch([offer], {
    platform: 'tmall',
    url: 'https://detail.tmall.com/item.htm?id=824568629732',
    skuLabel: '',
    skuGroups: [],
  });
  assert.equal(res.status, 'matched');
});

test('evaluatePassiveSkuMatch matches exact candidate among multiple tracked variants and rejects mismatch', () => {
  const singlePillow = makeOffer({
    id: 'off_single',
    skuLabel: '48*74cm单只装 · 浅蓝中枕',
    listPrice: 46,
    skuGroups: PILLOW_SKU_GROUPS,
  });
  const pairPillow = makeOffer({
    id: 'off_pair',
    skuLabel: '48*74cm一对装 · 浅蓝高枕',
    listPrice: 125.6,
    skuGroups: PILLOW_SKU_GROUPS,
  });

  // Browsing pairPillow matches off_pair specifically
  const matchPair = evaluatePassiveSkuMatch([singlePillow, pairPillow], {
    platform: 'tmall',
    url: 'https://detail.tmall.com/item.htm?id=824568629732',
    skuLabel: '48*74cm一对装 · 浅蓝高枕',
    skuGroups: PILLOW_SKU_GROUPS,
  });
  assert.equal(matchPair.status, 'matched');
  if (matchPair.status === 'matched') {
    assert.equal(matchPair.offer.id, 'off_pair');
  }

  // Browsing low pillow returns sku_mismatch without matching either tracked variant
  const mismatch = evaluatePassiveSkuMatch([singlePillow, pairPillow], {
    platform: 'tmall',
    url: 'https://detail.tmall.com/item.htm?id=824568629732',
    skuLabel: '48*74cm单只装 · 浅蓝低枕',
    skuGroups: PILLOW_SKU_GROUPS,
  });
  assert.equal(mismatch.status, 'sku_mismatch');
});

test('evaluatePassiveSkuMatch returns sku_unbound for unbound multi-SKU offer (Option 1A) and sku_unselected when page has no selected SKU', () => {
  const unboundOffer = makeOffer({ skuLabel: '标准版' });
  const unboundRes = evaluatePassiveSkuMatch([unboundOffer], {
    platform: 'tmall',
    url: 'https://detail.tmall.com/item.htm?id=824568629732',
    skuLabel: '48*74cm一对装 · 浅蓝高枕',
    skuGroups: PILLOW_SKU_GROUPS,
  });
  assert.equal(unboundRes.status, 'sku_unbound');

  const lockedOffer = makeOffer({ skuLabel: '48*74cm单只装 · 浅蓝中枕' });
  const unselectedRes = evaluatePassiveSkuMatch([lockedOffer], {
    platform: 'tmall',
    url: 'https://detail.tmall.com/item.htm?id=824568629732',
    skuLabel: '',
    skuGroups: PILLOW_SKU_GROUPS,
  });
  assert.equal(unselectedRes.status, 'sku_unselected');
});

test('evaluatePassiveSkuMatch matches JD items by canonicalKey even when skuGroups exist', () => {
  const jdOffer = makeOffer({
    platform: 'jd',
    url: 'https://item.jd.com/1000123456.html',
    canonicalKey: 'jd:1000123456',
    skuLabel: '深空灰',
    skuGroups: PILLOW_SKU_GROUPS,
  });
  const res = evaluatePassiveSkuMatch([jdOffer], {
    platform: 'jd',
    url: 'https://item.jd.com/1000123456.html?cu=true',
    skuLabel: '浅咖色',
    skuGroups: PILLOW_SKU_GROUPS,
  });
  assert.equal(res.status, 'matched');
});
