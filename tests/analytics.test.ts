import test from 'node:test';
import assert from 'node:assert/strict';
import { analyzePriceHistory } from '../shared/analytics.js';
import type { PriceSnapshot } from '../shared/types.js';

function makeSnapshots(daysAgoAndPrice: Array<[number, number]>, nowMs: number): PriceSnapshot[] {
  return daysAgoAndPrice.map(([daysAgo, price], idx) => ({
    id: `snap_${idx}`,
    offerId: 'offer_1',
    groupId: 'grp_1',
    platform: 'jd',
    listPrice: price,
    netPrice: price,
    note: '',
    recordedAt: new Date(nowMs - daysAgo * 86400_000).toISOString(),
  }));
}

test('analyzePriceHistory detects fake discount (先涨后降)', () => {
  const now = Date.UTC(2026, 11, 8, 10, 0, 0);
  const snaps = makeSnapshots(
    [
      [45, 3000],
      [35, 2999],
      [25, 3020],
      [18, 2980],
      [7, 3699], // spike +23%
      [3, 3599],
      [1, 3099],
    ],
    now
  );

  const report = analyzePriceHistory(snaps, 2999, 2700, now);
  assert.equal(report.fakeDiscountDetected, true);
  assert.equal(report.spikePeakPrice, 3699);
  assert.equal(report.lowest90d, 2980);
  assert.equal(report.targetReached, false);
});

test('analyzePriceHistory does not flag genuine price drop below target', () => {
  const now = Date.UTC(2026, 11, 8, 10, 0, 0);
  const snaps = makeSnapshots(
    [
      [40, 1599],
      [30, 1599],
      [20, 1580],
      [10, 1549],
      [2, 1499],
    ],
    now
  );

  const report = analyzePriceHistory(snaps, 1399, 1450, now);
  assert.equal(report.fakeDiscountDetected, false);
  assert.equal(report.targetReached, true);
  assert.equal(report.allTimeLow, 1399);
  assert.equal(report.percentile90d, 0);
});
