import { extractSpecFromText, normalizeProductUrl } from './parser.js';
import { normalizeSpecUnit } from './pricing.js';
import type { LiveSearchItem } from './types.js';

const ACCESSORY_KEYWORDS = [
  '保护套',
  '保护壳',
  '手机壳',
  '耳机壳',
  '耳机套',
  '防尘贴',
  '防尘网',
  '耳塞套',
  '耳帽',
  '硅胶套',
  '收纳盒',
  '收纳包',
  '充电线',
  '数据线',
  '挂绳',
  '贴膜',
  '钢化膜',
  '定金',
  '补差价',
  '差价链接',
  '专用配件',
  '替换滤芯',
  '支架',
  '维修服务',
];

const SECOND_HAND_OR_INSTALLMENT_KEYWORDS = [
  '二手',
  '二手机',
  '准新',
  '99新',
  '98新',
  '95新',
  '9成新',
  '8成新',
  '官翻',
  '翻新',
  '展示机',
  '样机',
  '测试机',
  '资源机',
  '卡贴机',
  '美版有锁',
  '有锁机',
  '闲置',
  '自用出',
  '拍拍二手',
  '拍拍严选',
  '租机',
  '租赁',
  '以租代购',
  '零首付',
  '0首付',
  '免息零首付',
  '分期首付',
  '首付',
  '月租',
];

export function isSecondHandOrInstallmentItem(
  keyword: string,
  item: Pick<LiveSearchItem, 'title' | 'tags'>
): boolean {
  const q = (keyword || '').trim();
  if (/二手|准新|翻新|官翻|展示机|样机|租机|租赁|首付|闲置/i.test(q)) {
    return false;
  }
  const haystack = `${item.title} ${(item.tags ?? []).join(' ')}`;
  return SECOND_HAND_OR_INSTALLMENT_KEYWORDS.some((kw) => haystack.includes(kw));
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1] + sorted[mid]) / 2
    : sorted[mid];
}

function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

/**
 * Enrich raw search cards with parsed unit prices and mark accessory/deposit noise
 * so main 3-platform comparison stays focused on the actual product.
 */
export function filterAndEnrichSearchItems(
  keyword: string,
  rawItems: Array<
    Omit<
      LiveSearchItem,
      'specQty' | 'specUnit' | 'unitPrice' | 'unitLabel' | 'isAccessory' | 'filterReason'
    > &
      Partial<Pick<LiveSearchItem, 'specQty' | 'specUnit'>>
  >
): LiveSearchItem[] {
  const q = (keyword || '').trim().toLowerCase();
  const userAskedForAccessory = ACCESSORY_KEYWORDS.some((kw) => q.includes(kw));

  // Pre-compute non-keyword-accessory prices to estimate main product median
  const nonAccessoryPrices = rawItems
    .filter((item) => {
      if (item.price <= 0) return false;
      if (userAskedForAccessory) return true;
      return !ACCESSORY_KEYWORDS.some((kw) => item.title.includes(kw));
    })
    .map((item) => item.price);

  const med = median(nonAccessoryPrices);

  return rawItems.map((item) => {
    const extracted = extractSpecFromText(item.title);
    const specQty = item.specQty ?? extracted.specQty ?? 1;
    const specUnit = item.specUnit ?? extracted.specUnit ?? '件';
    const norm = normalizeSpecUnit(specQty, specUnit);
    const unitPrice =
      norm && norm.normalizedQty > 0 && item.price > 0
        ? round2(item.price / norm.normalizedQty)
        : null;
    const unitLabel = norm ? norm.unitLabel : null;

    let isAccessory = false;
    let filterReason: string | undefined;

    if (!userAskedForAccessory) {
      const matchedKw = ACCESSORY_KEYWORDS.find((kw) => item.title.includes(kw));
      if (matchedKw) {
        isAccessory = true;
        filterReason = `疑似配件/杂项（含「${matchedKw}」）`;
      } else if (med >= 80 && item.price > 0 && item.price < med * 0.25) {
        isAccessory = true;
        filterReason = `价格远低于同类中位价 (¥${Math.round(med)})，疑似配件或定金`;
      }
    }

    return {
      ...item,
      url: normalizeProductUrl(item.url) || item.url,
      specQty,
      specUnit,
      unitPrice,
      unitLabel,
      isAccessory,
      filterReason,
    };
  });
}
