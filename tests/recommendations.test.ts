import test from 'node:test';
import assert from 'node:assert/strict';
import { buildSearchRecommendations } from '../shared/recommendations.js';
import type { ProductGroup, SearchHistoryEntry } from '../shared/types.js';

function makeGroup(name: string, category: string, status: 'watching' | 'purchased' = 'watching'): ProductGroup {
  const now = '2026-12-08T00:00:00.000Z';
  return {
    id: `grp_${name}`,
    name,
    category,
    targetPrice: null,
    specSummary: '',
    notes: '',
    imageUrl: '',
    status,
    purchasedPrice: null,
    purchasedPlatform: null,
    purchasedAt: null,
    priceProtectUntil: null,
    reviewExcerpt: '',
    createdAt: now,
    updatedAt: now,
  };
}

test('buildSearchRecommendations prioritizes competing laptops after searching 华硕电脑', () => {
  const history: SearchHistoryEntry[] = [
    {
      id: 'sh_1',
      keyword: '华硕电脑',
      engine: 'extension',
      resultCount: 54,
      createdAt: '2026-12-08T05:00:00.000Z',
    },
  ];
  const recs = buildSearchRecommendations(history, [], 6);
  assert.ok(recs.length >= 4);
  assert.ok(recs.some((r) => r.keyword.includes('ThinkBook') || r.keyword.includes('小新')));
  assert.ok(recs[0].reason.includes('华硕电脑'));
});

test('buildSearchRecommendations excludes already-searched keywords and uses watchlist categories', () => {
  const history: SearchHistoryEntry[] = [
    {
      id: 'sh_1',
      keyword: 'ThinkBook 14+ 2026',
      engine: 'extension',
      resultCount: 20,
      createdAt: '2026-12-08T05:00:00.000Z',
    },
  ];
  const groups = [makeGroup('小米米家空气净化器 4 Pro', '智能家居', 'purchased')];
  const recs = buildSearchRecommendations(history, groups, 8);
  assert.ok(!recs.some((r) => r.keyword === 'ThinkBook 14+ 2026'));
  assert.ok(recs.some((r) => r.keyword.includes('滤芯') || r.keyword.includes('352')));
});

test('buildSearchRecommendations falls back cleanly when both history and groups are empty', () => {
  const recs = buildSearchRecommendations([], [], 4);
  assert.equal(recs.length, 4);
});
