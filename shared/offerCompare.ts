import { extractModelVariantFromText } from './parser';
import { PLATFORM_LABELS, type EnrichedOffer, type Platform } from './types';

export type ComparisonDomain =
  | 'powerbank'
  | 'laptop'
  | 'chair'
  | 'appliance'
  | 'consumable'
  | 'generic';

export type ComparisonTone = 'good' | 'warn' | 'neutral';

export interface OfferComparisonInput {
  groupName: string;
  category?: string;
  offers: EnrichedOffer[];
}

export interface ComparisonOfferColumn {
  offerId: string;
  platform: Platform;
  shopName: string;
  shortLabel: string;
  title: string;
  netPrice: number;
  conditionLabel: string;
  conditionTone: ComparisonTone;
  channelLabel: string;
  channelTone: ComparisonTone;
  modelLabel: string;
}

export interface ComparisonBarItem {
  offerId: string;
  platform: Platform;
  shortLabel: string;
  numericValue: number | null;
  displayText: string;
  ratio: number;
  isBest: boolean;
  deltaText?: string;
}

export interface ComparisonBarRow {
  key: string;
  label: string;
  directionHint: string;
  betterDirection: 'lower' | 'higher';
  items: ComparisonBarRowItemAlias;
}

type ComparisonBarRowItemAlias = ComparisonBarItem[];

export interface ComparisonSpecCell {
  offerId: string;
  text: string;
  tone?: ComparisonTone;
  tags?: Array<{ label: string; tone: ComparisonTone }>;
}

export interface ComparisonSpecRow {
  key: string;
  label: string;
  hasDifference: boolean;
  cells: ComparisonSpecCell[];
}

export interface OfferComparisonResult {
  domain: ComparisonDomain;
  domainLabel: string;
  isPureSameSpec: boolean;
  summaryLine: string;
  columns: ComparisonOfferColumn[];
  bars: ComparisonBarRow[];
  specRows: ComparisonSpecRow[];
}

interface ParsedOfferMeta {
  offer: EnrichedOffer;
  combinedText: string;
  netPrice: number;
  listPrice: number;
  totalDiscount: number;
  condition: { label: string; tone: ComparisonTone };
  channelTrust: { label: string; tone: ComparisonTone };
  modelLabel: string;
  capacityMah: number | null;
  pricePer10kMah: number | null;
  wattage: number | null;
  ramGb: number | null;
  storageGb: number | null;
  cpu: string | null;
  features: string[];
  meaningfulUnitPrice: number | null;
  unitLabel: string | null;
  shortLabel: string;
}

const DOMAIN_LABELS: Record<ComparisonDomain, string> = {
  powerbank: '充电宝专项',
  laptop: '电脑配置对比',
  chair: '工学椅配置对比',
  appliance: '数码电器对比',
  consumable: '规格单价对比',
  generic: '多渠道价差对比',
};

const TRIVIAL_UNIT_SET = new Set(['件', '个', '只', '台', '把', '条', '支']);

function formatYuanCompact(value: number): string {
  if (!Number.isFinite(value)) return '—';
  return Number.isInteger(value) ? `¥${value}` : `¥${value.toFixed(2).replace(/\.?0+$/, '')}`;
}

function hasMeaningfulUnit(offer: EnrichedOffer): boolean {
  if (offer.breakdown.unitPrice === null || !offer.breakdown.unitLabel) return false;
  const qty = Number(offer.specQty) || 1;
  const unit = (offer.specUnit || '').trim();
  if (qty > 1) return true;
  if (!TRIVIAL_UNIT_SET.has(unit) && unit !== '') return true;
  return false;
}

function getSelectedSkuEntries(
  offer: EnrichedOffer
): Array<{ groupName: string; value: string }> {
  const entries: Array<{ groupName: string; value: string }> = [];
  for (const group of offer.skuGroups ?? []) {
    const picked =
      group.options.find((o) => o.selected) ??
      (group.options.length === 1 && group.options[0].inStock !== false
        ? group.options[0]
        : undefined);
    if (picked?.value?.trim()) {
      entries.push({
        groupName: (group.name || '').trim(),
        value: picked.value.trim(),
      });
    }
  }
  return entries;
}

export function detectCompareDomain(
  groupName: string,
  category: string | undefined,
  offers: EnrichedOffer[]
): ComparisonDomain {
  const combined = `${groupName} ${category ?? ''} ${offers
    .map((o) => {
      const skuText = getSelectedSkuEntries(o)
        .map((e) => e.value)
        .join(' ');
      return `${o.title} ${o.skuLabel} ${skuText}`;
    })
    .join(' ')}`;

  if (/充电宝|移动电源|能量棒|power\s*bank|\d{4,5}\s*mah/i.test(combined)) {
    return 'powerbank';
  }
  if (
    /笔记本|轻薄本|游戏本|机械革命|无界|macbook|thinkbook|thinkpad|小新|拯救者|matebook|magicbook|redmibook|华硕a豆|灵耀|rog|天选|暗影精灵/i.test(
      combined
    )
  ) {
    return 'laptop';
  }
  if (/人体工学椅|电脑椅|办公椅|电竞椅|转椅|撑腰|沃克/i.test(combined)) {
    return 'chair';
  }
  if (/吹风机|电吹风|耳机|airpods|键盘|鼠标|路由器|显示器|充电器|氮化镓|插线板|风扇|吸尘器/i.test(combined)) {
    return 'appliance';
  }
  const unitHits = offers.filter(hasMeaningfulUnit).length;
  if (unitHits >= 2) {
    return 'consumable';
  }
  return 'generic';
}

function extractCondition(combinedText: string): { label: string; tone: ComparisonTone } {
  const groups: RegExp[] = [
    /(官翻刻字版|官方翻新|官翻|展示机|样品机?|准新机)/,
    /(二手99新|二手95新|二手9成?新|拍拍二手|二手|99新|95新|9成新)/,
    /(刻字版|刻字|微瑕|瑕疵|无包装|已?拆封)/,
  ];
  for (const re of groups) {
    const m = combinedText.match(re);
    if (m && m[1]) {
      return { label: m[1], tone: 'warn' };
    }
  }
  return { label: '全新', tone: 'good' };
}

function extractChannelTrust(offer: EnrichedOffer, combinedText: string): { label: string; tone: ComparisonTone } {
  const shop = offer.shopName || '';
  if (/二手|拍拍/.test(shop)) {
    return { label: '二手渠道', tone: 'warn' };
  }
  if (offer.isOfficial || /自营|官方旗舰|品牌直营|百亿补贴/.test(`${shop} ${combinedText}`)) {
    return { label: '官方 / 自营', tone: 'good' };
  }
  return { label: '第三方店铺', tone: 'neutral' };
}

function collectFeatureTags(text: string, rules: Array<[RegExp, string]>): string[] {
  const tags: string[] = [];
  for (const [re, label] of rules) {
    if (re.test(text) && !tags.includes(label)) {
      tags.push(label);
    }
  }
  return tags;
}

const POWERBANK_FEATURES: Array<[RegExp, string]> = [
  [/自带线/, '自带线'],
  [/3c认证|3c/i, '3C认证'],
  [/上飞机|登机|高铁/, '可登机'],
  [/口袋|迷你|超薄|小巧便携/, '口袋便携'],
  [/磁吸|magsafe/i, '磁吸'],
  [/数显|屏显/, '数显'],
  [/pd快充|\bpd\b/i, 'PD快充'],
  [/双向快充/, '双向快充'],
  [/氮化镓|gan/i, '氮化镓'],
];

const LAPTOP_FEATURES: Array<[RegExp, string]> = [
  [/oled/i, 'OLED'],
  [/2\.8k|2\.5k|3k|2560\s*[x×*]\s*1600|2880\s*[x×*]\s*1800/i, '高分屏'],
  [/120hz|144hz|165hz|240hz/i, '高刷'],
  [/国补|国家补贴/, '国补'],
  [/轻薄/, '轻薄'],
  [/独显|rtx/i, '独显'],
];

const CHAIR_FEATURES: Array<[RegExp, string]> = [
  [/脚踏|搁脚/, '带脚踏'],
  [/可调腰靠|撑腰|追腰/, '可调腰靠'],
  [/头枕/, '带头枕'],
  [/全网布|网面/, '全网布'],
  [/乳胶坐垫|乳胶/, '乳胶坐垫'],
  [/升级款|Pro\+|Max|Ultra/i, '高配升级款'],
  [/铝合金脚|钢制脚/, '金属五星脚'],
];

const APPLIANCE_FEATURES: Array<[RegExp, string]> = [
  [/国补|国家补贴/, '国补'],
  [/多风嘴|礼盒/, '礼盒/多配件'],
  [/高速|万转/, '高速电机'],
  [/负离子/, '负离子'],
  [/usb-?c|type-?c/i, 'USB-C'],
  [/降噪|anc/i, '降噪'],
  [/无线/, '无线'],
  [/静音|低噪/, '低噪'],
];

function extractPowerbankSpecs(combinedText: string, netPrice: number) {
  const capMatch =
    combinedText.match(/(\d{4,5})\s*(?:mah|毫安)/i) ||
    combinedText.match(/(?:充电宝|移动电源)[^\d]{0,6}(5000|10000|20000|25000|30000)\b/i);
  const capacityMah = capMatch ? Number(capMatch[1]) : null;
  const pricePer10kMah =
    capacityMah && capacityMah > 0 && netPrice > 0
      ? Math.round((netPrice / (capacityMah / 10000) + 1e-9) * 100) / 100
      : null;

  const wattMatch = combinedText.match(/(\d{2,3}(?:\.\d)?)\s*(?:w|瓦)(?!h)/i);
  const wattage = wattMatch ? Number(wattMatch[1]) : null;
  const features = collectFeatureTags(combinedText, POWERBANK_FEATURES);
  return { capacityMah, pricePer10kMah, wattage, features };
}

function extractLaptopSpecs(
  combinedText: string,
  selectedEntries: Array<{ groupName: string; value: string }> = []
) {
  let ramGb: number | null = null;
  let storageGb: number | null = null;

  // 1. 优先从结构化 skuGroups 选中维度读取（解决天猫「硬盘容量 / 内存容量」拆分写法）
  for (const entry of selectedEntries) {
    const gName = entry.groupName;
    const val = entry.value;
    if (ramGb === null && /内存|运行内存|ram/i.test(gName)) {
      const m = val.match(/\b(8|12|16|24|32|36|48|64|96|128)\s*g(?:b)?\b/i);
      if (m) ramGb = Number(m[1]);
    }
    if (storageGb === null && /硬盘|存储|固态|ssd|容量/i.test(gName) && !/内存/i.test(gName)) {
      const tb = val.match(/(\d+)\s*t(?:b)?/i);
      const gb = val.match(/\b(128|256|512|1024|2048)\s*g(?:b)?/i);
      if (tb) storageGb = Number(tb[1]) * 1024;
      else if (gb) storageGb = Number(gb[1]);
    }
  }

  // 2. 匹配「内存+硬盘」连写形式（如 16G+512G、32G+1T）
  const comboMatch = combinedText.match(
    /(\d{2})\s*g(?:b)?(?:\s*[+/]\s*|\s+)(?:(\d+)\s*t(?:b)?|(256|512)\s*g(?:b)?)/i
  );
  if (comboMatch) {
    if (ramGb === null) ramGb = Number(comboMatch[1]);
    if (storageGb === null) {
      if (comboMatch[2]) storageGb = Number(comboMatch[2]) * 1024;
      else if (comboMatch[3]) storageGb = Number(comboMatch[3]);
    }
  }

  // 3. 兜底匹配拆分写法（如 `512GB 固态硬盘 · 24GB`、`内存容量: 24GB`、`24G内存`）
  if (ramGb === null) {
    const ramExplicit =
      combinedText.match(/内存(?:容量)?[：:\s]*?(8|12|16|24|32|36|48|64|96|128)\s*g(?:b)?/i) ||
      combinedText.match(/\b(8|12|16|24|32|36|48|64)\s*g(?:b)?(?:\s*内存|\s*lpddr)/i) ||
      combinedText.match(/(?:^|[\s·+/：:])(8|12|16|24|32|36|48|64)\s*g(?:b)?(?=$|[\s·+/，。、])/i);
    if (ramExplicit) ramGb = Number(ramExplicit[1]);
  }
  if (storageGb === null) {
    const tbMatch = combinedText.match(/(?:^|[\s·+/：:])([1248])\s*t(?:b)?(?=$|[\s·+/，。、固硬s])/i);
    const gbMatch = combinedText.match(
      /(?:^|[\s·+/：:])(256|512|1024|2048)\s*g(?:b)?(?=$|[\s·+/，。、固硬s])/i
    );
    if (tbMatch) storageGb = Number(tbMatch[1]) * 1024;
    else if (gbMatch) storageGb = Number(gbMatch[1]);
  }

  const cpuMatch = combinedText.match(
    /(?:锐龙\s*(?:AI\s*)?\d[^\s+/·，。]{0,12}|AI\s*[579]\s*(?:HX|HS|H|U)?\s*\d{3,4}[A-Z]{0,2}|R[579]\s*(?:HX|HS|H|U)?\s*\d{3,4}[A-Z]{0,2}|酷睿\s*Ultra\s*\d[^\s+/·，。]{0,10}|Ultra\s*[579]\s*\d{3}[A-Z]{0,2}|i[579]-\d{4,5}[A-Z]{0,2}|M[1-5](?:\s*(?:Pro|Max))?)/i
  );
  const cpu = cpuMatch ? cpuMatch[0].replace(/\s+/g, ' ').trim() : null;
  const features = collectFeatureTags(combinedText, LAPTOP_FEATURES);
  return { ramGb, storageGb, cpu, features };
}

function buildShortLabels(metas: ParsedOfferMeta[], domain: ComparisonDomain): void {
  const capSet = new Set(metas.map((m) => m.capacityMah).filter((v): v is number => v !== null));
  const useCapacityInLabel = domain === 'powerbank' && capSet.size > 1;

  const baseLabels = metas.map((m) => {
    const plat = PLATFORM_LABELS[m.offer.platform] || m.offer.platform;
    if (useCapacityInLabel && m.capacityMah) {
      return `${plat} · ${m.capacityMah}mAh`;
    }
    const cleanShop = (m.offer.shopName || '')
      .replace(/官方旗舰店|旗舰店|专营店|体验馆/g, '')
      .trim();
    const shopSnippet = cleanShop ? cleanShop.slice(0, 8) : m.modelLabel.slice(0, 8);
    return shopSnippet ? `${plat} · ${shopSnippet}` : plat;
  });

  const freq = new Map<string, number>();
  for (const lb of baseLabels) {
    freq.set(lb, (freq.get(lb) ?? 0) + 1);
  }
  const seen = new Map<string, number>();
  metas.forEach((m, idx) => {
    const base = baseLabels[idx];
    if ((freq.get(base) ?? 0) > 1) {
      const count = (seen.get(base) ?? 0) + 1;
      seen.set(base, count);
      m.shortLabel = `${base} #${count}`;
    } else {
      m.shortLabel = base;
    }
  });
}

function buildMetricBarRow(opts: {
  key: string;
  label: string;
  directionHint: string;
  betterDirection: 'lower' | 'higher';
  entries: Array<{
    meta: ParsedOfferMeta;
    numericValue: number | null;
    displayText: string;
    formatDelta: (diff: number, bestVal: number) => string;
  }>;
}): ComparisonBarRow {
  const validValues = opts.entries
    .map((e) => e.numericValue)
    .filter((v): v is number => v !== null && Number.isFinite(v) && v >= 0);

  const minVal = validValues.length > 0 ? Math.min(...validValues) : 0;
  const maxVal = validValues.length > 0 ? Math.max(...validValues) : 0;
  const hasSpread = validValues.length >= 2 && maxVal > minVal;
  const bestVal = opts.betterDirection === 'lower' ? minVal : maxVal;

  return {
    key: opts.key,
    label: opts.label,
    directionHint: opts.directionHint,
    betterDirection: opts.betterDirection,
    items: opts.entries.map((entry) => {
      const val = entry.numericValue;
      const ratio =
        val === null || !Number.isFinite(val) || maxVal <= 0
          ? 0
          : Math.max(14, Math.round((val / maxVal) * 100));
      const isBest = hasSpread && val !== null && Math.abs(val - bestVal) < 0.005;
      let deltaText: string | undefined;
      if (hasSpread && val !== null) {
        if (isBest) {
          deltaText = opts.betterDirection === 'lower' ? '最低' : '最高';
        } else {
          deltaText = entry.formatDelta(Math.abs(val - bestVal), bestVal);
        }
      }
      return {
        offerId: entry.meta.offer.id,
        platform: entry.meta.offer.platform,
        shortLabel: entry.meta.shortLabel,
        numericValue: val,
        displayText: entry.displayText,
        ratio,
        isBest,
        deltaText,
      };
    }),
  };
}

function formatStorageDisplay(gb: number): string {
  if (gb >= 1024 && gb % 1024 === 0) return `${gb / 1024}TB`;
  return `${gb}GB`;
}

function rowDiffers(cells: ComparisonSpecCell[]): boolean {
  const sigs = cells.map((c) =>
    c.tags && c.tags.length > 0
      ? c.tags
          .map((t) => t.label)
          .sort()
          .join('|')
      : c.text.trim()
  );
  return new Set(sigs).size > 1;
}

function buildSummaryLine(domain: ComparisonDomain, metas: ParsedOfferMeta[]): string {
  const byPrice = [...metas].sort((a, b) => a.netPrice - b.netPrice);
  const cheapest = byPrice[0];
  const priciest = byPrice[byPrice.length - 1];
  const priceDiff = Number((priciest.netPrice - cheapest.netPrice).toFixed(2));

  const parts: string[] = [];

  if (domain === 'powerbank') {
    const withCost = metas.filter((m) => m.pricePer10kMah !== null);
    if (withCost.length >= 2) {
      const sortedCost = [...withCost].sort((a, b) => a.pricePer10kMah! - b.pricePer10kMah!);
      const bestCost = sortedCost[0];
      const worstCost = sortedCost[sortedCost.length - 1];
      if (bestCost.pricePer10kMah! < worstCost.pricePer10kMah!) {
        const pct = Math.round(
          ((worstCost.pricePer10kMah! - bestCost.pricePer10kMah!) / worstCost.pricePer10kMah!) * 100
        );
        parts.push(
          `${bestCost.shortLabel} 到手 ${formatYuanCompact(bestCost.netPrice)}，每万毫安成本 ${formatYuanCompact(bestCost.pricePer10kMah!)}（比最高项低 ${pct}%）`
        );
      }
    }
  }

  if (parts.length === 0) {
    if (priceDiff > 0.01) {
      parts.push(
        `${cheapest.shortLabel} 当前到手最低（${formatYuanCompact(cheapest.netPrice)}），比最高渠道省 ${formatYuanCompact(priceDiff)}`
      );
    } else {
      parts.push(`当前 ${metas.length} 条渠道到手价持平（${formatYuanCompact(cheapest.netPrice)}）`);
    }
  }

  const warnNotes = metas
    .filter((m) => m.condition.tone === 'warn')
    .map((m) => `${m.shortLabel} 标为「${m.condition.label}」`);

  if (warnNotes.length > 0) {
    parts.push(`注意：${warnNotes.join('；')}`);
  } else {
    const allOfficial = metas.every((m) => m.channelTrust.tone === 'good');
    if (allOfficial) {
      parts.push('均为全新官方/自营或补贴渠道');
    }
  }

  return parts.join('；') + '。';
}

export function buildOfferComparison(input: OfferComparisonInput): OfferComparisonResult | null {
  const offers = input.offers ?? [];
  if (offers.length < 2) return null;

  const domain = detectCompareDomain(input.groupName, input.category, offers);

  const metas: ParsedOfferMeta[] = offers.map((offer) => {
    const selectedEntries = getSelectedSkuEntries(offer);
    const selectedText = selectedEntries
      .map((e) => (e.groupName ? `${e.groupName}:${e.value}` : e.value))
      .join(' · ');
    const combinedText = `${offer.title || ''} ${offer.skuLabel || ''} ${selectedText} ${offer.shopName || ''}`;
    const condition = extractCondition(combinedText);
    const channelTrust = extractChannelTrust(offer, combinedText);
    const rawSkuLabel = (offer.skuLabel || '').trim();
    const meaningfulSkuValues = selectedEntries
      .map((e) => e.value)
      .filter((v) => !/^(?:官方标配|标配)$/.test(v));
    let modelLabel =
      rawSkuLabel ||
      extractModelVariantFromText(offer.title) ||
      meaningfulSkuValues.join(' · ').slice(0, 48) ||
      '标准版';

    let capacityMah: number | null = null;
    let pricePer10kMah: number | null = null;
    let wattage: number | null = null;
    let ramGb: number | null = null;
    let storageGb: number | null = null;
    let cpu: string | null = null;
    let features: string[] = [];

    if (domain === 'powerbank') {
      const pb = extractPowerbankSpecs(combinedText, offer.breakdown.netPrice);
      capacityMah = pb.capacityMah;
      pricePer10kMah = pb.pricePer10kMah;
      wattage = pb.wattage;
      features = pb.features;
    } else if (domain === 'laptop') {
      const lp = extractLaptopSpecs(combinedText, selectedEntries);
      ramGb = lp.ramGb;
      storageGb = lp.storageGb;
      cpu = lp.cpu;
      features = lp.features;
      if (!/\d{2}\s*g/i.test(rawSkuLabel) && (ramGb !== null || storageGb !== null || cpu !== null)) {
        const memCombo = [
          ramGb !== null ? `${ramGb}G` : '',
          storageGb !== null ? formatStorageDisplay(storageGb) : '',
        ]
          .filter(Boolean)
          .join('+');
        const synth = [memCombo, cpu].filter(Boolean).join(' · ');
        if (synth) modelLabel = synth;
      }
    } else if (domain === 'chair') {
      features = collectFeatureTags(combinedText, CHAIR_FEATURES);
    } else if (domain === 'appliance') {
      const wMatch = combinedText.match(/(\d{2,4})\s*[wW瓦](?!h)/);
      wattage = wMatch ? Number(wMatch[1]) : null;
      features = collectFeatureTags(combinedText, APPLIANCE_FEATURES);
    }

    const meaningfulUnitPrice = hasMeaningfulUnit(offer) ? offer.breakdown.unitPrice : null;

    return {
      offer,
      combinedText,
      netPrice: offer.breakdown.netPrice,
      listPrice: offer.breakdown.listPrice,
      totalDiscount: offer.breakdown.totalDiscount,
      condition,
      channelTrust,
      modelLabel,
      capacityMah,
      pricePer10kMah,
      wattage,
      ramGb,
      storageGb,
      cpu,
      features,
      meaningfulUnitPrice,
      unitLabel: meaningfulUnitPrice !== null ? offer.breakdown.unitLabel : null,
      shortLabel: '',
    };
  });

  buildShortLabels(metas, domain);

  // Build indicator bars
  const bars: ComparisonBarRow[] = [];

  bars.push(
    buildMetricBarRow({
      key: 'netPrice',
      label: '真实到手价',
      directionHint: '越低越值',
      betterDirection: 'lower',
      entries: metas.map((m) => ({
        meta: m,
        numericValue: m.netPrice,
        displayText: formatYuanCompact(m.netPrice),
        formatDelta: (diff) => `+${formatYuanCompact(diff)}`,
      })),
    })
  );

  if (domain === 'powerbank') {
    if (metas.some((m) => m.capacityMah !== null)) {
      bars.push(
        buildMetricBarRow({
          key: 'capacityMah',
          label: '电池容量',
          directionHint: '越高越耐用',
          betterDirection: 'higher',
          entries: metas.map((m) => ({
            meta: m,
            numericValue: m.capacityMah,
            displayText: m.capacityMah !== null ? `${m.capacityMah} mAh` : '未标明',
            formatDelta: (diff) => `-${diff} mAh`,
          })),
        })
      );
    }
    if (metas.filter((m) => m.pricePer10kMah !== null).length >= 2) {
      bars.push(
        buildMetricBarRow({
          key: 'pricePer10kMah',
          label: '每万毫安成本',
          directionHint: '越低越值',
          betterDirection: 'lower',
          entries: metas.map((m) => ({
            meta: m,
            numericValue: m.pricePer10kMah,
            displayText:
              m.pricePer10kMah !== null ? `${formatYuanCompact(m.pricePer10kMah)}/万mAh` : '—',
            formatDelta: (diff) => `+${formatYuanCompact(diff)}`,
          })),
        })
      );
    }
    if (metas.some((m) => m.wattage !== null)) {
      bars.push(
        buildMetricBarRow({
          key: 'wattage',
          label: '快充功率',
          directionHint: '越高越快',
          betterDirection: 'higher',
          entries: metas.map((m) => ({
            meta: m,
            numericValue: m.wattage,
            displayText: m.wattage !== null ? `${m.wattage}W` : '未标明',
            formatDelta: (diff) => `-${Number(diff.toFixed(1))}W`,
          })),
        })
      );
    }
  } else if (domain === 'laptop') {
    const rams = metas.map((m) => m.ramGb).filter((v): v is number => v !== null);
    if (rams.length >= 2 && new Set(rams).size > 1) {
      bars.push(
        buildMetricBarRow({
          key: 'ramGb',
          label: '内存容量',
          directionHint: '越高越好',
          betterDirection: 'higher',
          entries: metas.map((m) => ({
            meta: m,
            numericValue: m.ramGb,
            displayText: m.ramGb !== null ? `${m.ramGb}GB` : '未标明',
            formatDelta: (diff) => `-${diff}GB`,
          })),
        })
      );
    }
    const storages = metas.map((m) => m.storageGb).filter((v): v is number => v !== null);
    if (storages.length >= 2 && new Set(storages).size > 1) {
      bars.push(
        buildMetricBarRow({
          key: 'storageGb',
          label: '固态存储',
          directionHint: '越高越好',
          betterDirection: 'higher',
          entries: metas.map((m) => ({
            meta: m,
            numericValue: m.storageGb,
            displayText: m.storageGb !== null ? formatStorageDisplay(m.storageGb) : '未标明',
            formatDelta: (diff) => `-${formatStorageDisplay(diff)}`,
          })),
        })
      );
    }
  }

  // Meaningful unit price bar (consumables / multi-pack)
  const unitLabels = metas.map((m) => m.unitLabel).filter((v): v is string => Boolean(v));
  const unitVals = metas.map((m) => m.meaningfulUnitPrice).filter((v): v is number => v !== null);
  if (
    unitVals.length >= 2 &&
    new Set(unitLabels).size === 1 &&
    new Set(unitVals).size > 1
  ) {
    bars.push(
      buildMetricBarRow({
        key: 'unitPrice',
        label: '换算单价',
        directionHint: '越低越值',
        betterDirection: 'lower',
        entries: metas.map((m) => ({
          meta: m,
          numericValue: m.meaningfulUnitPrice,
          displayText:
            m.meaningfulUnitPrice !== null && m.unitLabel
              ? `${formatYuanCompact(m.meaningfulUnitPrice)} ${m.unitLabel}`
              : '—',
          formatDelta: (diff) => `+${formatYuanCompact(diff)}`,
        })),
      })
    );
  }

  // Detect pure same-spec before assembling specRows
  const condSet = new Set(metas.map((m) => m.condition.label));
  const modelNormSet = new Set(metas.map((m) => m.modelLabel.trim().toLowerCase()));
  const capNormSet = new Set(metas.map((m) => String(m.capacityMah ?? '')));
  const wattNormSet = new Set(metas.map((m) => String(m.wattage ?? '')));
  const ramNormSet = new Set(metas.map((m) => String(m.ramGb ?? '')));
  const storageNormSet = new Set(metas.map((m) => String(m.storageGb ?? '')));
  const featNormSet = new Set(metas.map((m) => [...m.features].sort().join('|')));

  const isPureSameSpec =
    condSet.size === 1 &&
    modelNormSet.size === 1 &&
    capNormSet.size === 1 &&
    wattNormSet.size === 1 &&
    ramNormSet.size === 1 &&
    storageNormSet.size === 1 &&
    featNormSet.size === 1;

  // Build structured spec rows
  const specRows: ComparisonSpecRow[] = [];
  const pushRow = (key: string, label: string, cells: ComparisonSpecCell[]) => {
    specRows.push({
      key,
      label,
      hasDifference: rowDiffers(cells),
      cells,
    });
  };

  if (!(isPureSameSpec && condSet.has('全新'))) {
    pushRow(
      'condition',
      '成色 / 版本',
      metas.map((m) => ({
        offerId: m.offer.id,
        text: m.condition.label,
        tone: m.condition.tone,
      }))
    );
  }

  pushRow(
    'channel',
    '渠道保障',
    metas.map((m) => ({
      offerId: m.offer.id,
      text: m.channelTrust.label,
      tone: m.channelTrust.tone,
    }))
  );

  if (domain === 'laptop' && metas.some((m) => m.cpu !== null)) {
    pushRow(
      'cpu',
      '处理器',
      metas.map((m) => ({
        offerId: m.offer.id,
        text: m.cpu ?? '未标明',
        tone: m.cpu ? 'neutral' : undefined,
      }))
    );
  }

  if (domain === 'laptop' && metas.some((m) => m.ramGb !== null || m.storageGb !== null)) {
    pushRow(
      'memory',
      '内存硬盘',
      metas.map((m) => {
        const parts: string[] = [];
        if (m.ramGb !== null) parts.push(`${m.ramGb}GB`);
        if (m.storageGb !== null) parts.push(formatStorageDisplay(m.storageGb));
        return {
          offerId: m.offer.id,
          text: parts.length > 0 ? parts.join(' + ') : '未标明',
          tone: 'neutral',
        };
      })
    );
  }

  if (domain === 'appliance' && metas.some((m) => m.wattage !== null)) {
    pushRow(
      'wattage',
      '功率规格',
      metas.map((m) => ({
        offerId: m.offer.id,
        text: m.wattage !== null ? `${m.wattage}W` : '未标明',
        tone: 'neutral',
      }))
    );
  }

  if (metas.some((m) => m.features.length > 0)) {
    pushRow(
      'features',
      '特性亮点',
      metas.map((m) => ({
        offerId: m.offer.id,
        text: m.features.length > 0 ? m.features.join(' · ') : '未标明',
        tags: m.features.map((f) => ({ label: f, tone: 'neutral' as ComparisonTone })),
      }))
    );
  }

  if (modelNormSet.size > 1) {
    pushRow(
      'model',
      '型号 / 规格',
      metas.map((m) => ({
        offerId: m.offer.id,
        text: m.modelLabel,
        tone: 'neutral',
      }))
    );
  }

  if (metas.some((m) => m.totalDiscount > 0.01)) {
    pushRow(
      'discount',
      '标价与优惠',
      metas.map((m) => ({
        offerId: m.offer.id,
        text:
          m.totalDiscount > 0.01
            ? `标价 ${formatYuanCompact(m.listPrice)} · 省 ${formatYuanCompact(m.totalDiscount)}`
            : `标价 ${formatYuanCompact(m.listPrice)} · 无额外减免`,
        tone: m.totalDiscount > 0.01 ? 'good' : 'neutral',
      }))
    );
  }

  return {
    domain,
    domainLabel: DOMAIN_LABELS[domain],
    isPureSameSpec,
    summaryLine: buildSummaryLine(domain, metas),
    columns: metas.map((m) => ({
      offerId: m.offer.id,
      platform: m.offer.platform,
      shopName: m.offer.shopName,
      shortLabel: m.shortLabel,
      title: m.offer.title,
      netPrice: m.netPrice,
      conditionLabel: m.condition.label,
      conditionTone: m.condition.tone,
      channelLabel: m.channelTrust.label,
      channelTone: m.channelTrust.tone,
      modelLabel: m.modelLabel,
    })),
    bars,
    specRows,
  };
}
