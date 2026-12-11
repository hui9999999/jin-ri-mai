import { canonicalOfferKey } from './parser.js';
import {
  LOGISTICS_STATUS_LABELS,
  type AlertType,
  type LogisticsStatus,
  type Platform,
  type ProductGroup,
  type ShipmentRecord,
} from './types.js';

export function isSamePlatformFamily(
  a: Platform | null | undefined,
  b: Platform | null | undefined
): boolean {
  if (!a || !b) return false;
  if (a === b) return true;
  if ((a === 'taobao' || a === 'tmall') && (b === 'taobao' || b === 'tmall')) {
    return true;
  }
  return false;
}

export function isDetailOrderUrl(url: string): boolean {
  const s = (url || '').toLowerCase();
  if (!s) return false;
  return /wuliu\.taobao\.com|logistics\.taobao\.com|trade_item_detail|trade_snap|details\.jd\.com|transac_wuliu|order_detail|express/.test(
    s
  );
}

export interface CarrierOption {
  code: string;
  name: string;
  kdniaoCode?: string;
}

export const CARRIER_OPTIONS: CarrierOption[] = [
  { code: 'auto', name: '自动识别' },
  { code: 'sf', name: '顺丰速运', kdniaoCode: 'SF' },
  { code: 'jd', name: '京东物流', kdniaoCode: 'JD' },
  { code: 'zhongtong', name: '中通快递', kdniaoCode: 'ZTO' },
  { code: 'yuantong', name: '圆通速递', kdniaoCode: 'YTO' },
  { code: 'yunda', name: '韵达快递', kdniaoCode: 'YD' },
  { code: 'shentong', name: '申通快递', kdniaoCode: 'STO' },
  { code: 'jtexpress', name: '极兔速递', kdniaoCode: 'JTSD' },
  { code: 'ems', name: 'EMS邮政', kdniaoCode: 'EMS' },
  { code: 'debangwuliu', name: '德邦快递', kdniaoCode: 'DBL' },
  { code: 'cainiao', name: '菜鸟速递', kdniaoCode: 'CNSD' },
  { code: 'danniao', name: '丹鸟', kdniaoCode: 'DNWL' },
];

export function getCarrierName(code: string, fallbackName = ''): string {
  const cleanCode = (code || '').trim().toLowerCase();
  const hit = CARRIER_OPTIONS.find((c) => c.code === cleanCode);
  if (hit && hit.code !== 'auto') return hit.name;
  return fallbackName.trim() || (hit ? hit.name : '');
}

export function getKdniaoShipperCode(code: string): string {
  const cleanCode = (code || '').trim().toLowerCase();
  const hit = CARRIER_OPTIONS.find((c) => c.code === cleanCode);
  return hit?.kdniaoCode ?? cleanCode.toUpperCase();
}

export function guessCarrierFromTrackingNo(trackingNo: string): {
  code: string;
  name: string;
} {
  const clean = (trackingNo || '').replace(/\s+/g, '').toUpperCase();
  if (!clean) return { code: 'auto', name: '' };

  if (/^SF\d{10,}$/.test(clean)) {
    return { code: 'sf', name: '顺丰速运' };
  }
  if (/^(?:JD|JDV|JD0|JDVA)\d{8,}$/.test(clean) || /^JD[A-Z0-9]{10,}$/.test(clean)) {
    return { code: 'jd', name: '京东物流' };
  }
  if (/^YT\d{10,}$/.test(clean)) {
    return { code: 'yuantong', name: '圆通速递' };
  }
  if (/^JT\d{10,}$/.test(clean)) {
    return { code: 'jtexpress', name: '极兔速递' };
  }
  if (/^DPK\d{8,}$/.test(clean)) {
    return { code: 'debangwuliu', name: '德邦快递' };
  }
  if (/^CN[A-Z0-9]{8,}$/.test(clean)) {
    return { code: 'cainiao', name: '菜鸟速递' };
  }
  if (/^E[A-Z]\d{9}[A-Z]{2}$/.test(clean)) {
    return { code: 'ems', name: 'EMS邮政' };
  }
  if (/^(?:73|75|78)\d{11,13}$/.test(clean)) {
    return { code: 'zhongtong', name: '中通快递' };
  }
  if (/^(?:43|46)\d{11,13}$/.test(clean)) {
    return { code: 'yunda', name: '韵达快递' };
  }
  if (/^77\d{11,13}$/.test(clean)) {
    return { code: 'shentong', name: '申通快递' };
  }

  return { code: 'auto', name: '' };
}

export function inferLogisticsStatusFromText(
  text: string,
  fallback: LogisticsStatus = 'in_transit'
): LogisticsStatus {
  const t = (text || '').trim();
  if (!t) return fallback;

  if (
    /已签收|签收成功|代收点已取件|已存入快递柜|本人已签收|已完成|交易完成|已送达/.test(
      t
    )
  ) {
    return 'delivered';
  }
  if (/派送中|正在派件|派件员|快递员.*正在派送|即将送达|准备派送/.test(t)) {
    return 'out_for_delivery';
  }
  if (/异常|滞留|疑难件|退回|拒收|丢失|破损|超时未更新|联系不上/.test(t)) {
    return 'exception';
  }
  if (/待发货|等待商家发货|等待揽收|买家已付款|备货中|暂未发货|未出库/.test(t)) {
    return 'pending_ship';
  }
  if (
    /已发货|已揽收|揽件|发往|到达|离开|分拨中心|转运中心|运输中|正在运往|清关/.test(
      t
    )
  ) {
    return 'in_transit';
  }
  return fallback;
}

export function computeStalledHours(
  shipment: Pick<ShipmentRecord, 'status' | 'latestTraceAt' | 'updatedAt' | 'createdAt'>,
  nowMs: number = Date.now()
): number | null {
  if (shipment.status === 'delivered') return null;
  const refRaw = shipment.latestTraceAt || shipment.updatedAt || shipment.createdAt;
  if (!refRaw) return null;
  const refMs = Date.parse(refRaw);
  if (!Number.isFinite(refMs)) return null;
  const diffHours = Math.floor((nowMs - refMs) / (1000 * 60 * 60));
  return Math.max(0, diffHours);
}

export function evaluateLogisticsAlertTransitions(
  prev: ShipmentRecord | null,
  next: ShipmentRecord,
  opts: {
    stalledThresholdHours: number;
    groupName: string;
    priceProtectDaysLeft: number | null;
    nowMs?: number;
  }
): Array<{ type: AlertType; title: string; message: string }> {
  const alerts: Array<{ type: AlertType; title: string; message: string }> = [];
  const prevStatus = prev?.status ?? null;
  const carrierLabel = next.carrierName || getCarrierName(next.carrierCode) || '快递';
  const trackingLabel = next.trackingNo ? `（${carrierLabel} ${next.trackingNo}）` : '';
  const traceTip = next.latestTrace ? `最新进度：${next.latestTrace}` : '';

  // 1. Shipped transition
  if (
    next.status === 'in_transit' &&
    (prevStatus === null || prevStatus === 'pending_ship')
  ) {
    alerts.push({
      type: 'logistics_shipped',
      title: `已发货：${opts.groupName}`,
      message: `${opts.groupName} 已发出${trackingLabel}。${traceTip}`.trim(),
    });
  }

  // 2. Out for delivery transition
  if (next.status === 'out_for_delivery' && prevStatus !== 'out_for_delivery') {
    alerts.push({
      type: 'logistics_out_for_delivery',
      title: `派送中：${opts.groupName}`,
      message: `${opts.groupName} 正在派送中${trackingLabel}，请留意快递电话或短信。${traceTip}`.trim(),
    });
  }

  // 3. Delivered transition (inspect package + price protection check)
  if (next.status === 'delivered' && prevStatus !== 'delivered') {
    const protectHint =
      opts.priceProtectDaysLeft !== null && opts.priceProtectDaysLeft > 0
        ? `当前仍在价保期内（剩余 ${opts.priceProtectDaysLeft} 天），签收后建议顺手核对各平台最新到手价看能否申请退差。`
        : '建议录制开箱视频验货核对外观/序列号与赠品，有问题及时联系售后。';
    alerts.push({
      type: 'logistics_delivered',
      title: `已签收提醒验货/算价保：${opts.groupName}`,
      message: `${opts.groupName} 已签收${trackingLabel}。${protectHint} ${traceTip}`.trim(),
    });
  }

  // 4. Stalled / exception check (never for delivered)
  if (next.status !== 'delivered') {
    const stalledHours = computeStalledHours(next, opts.nowMs);
    const threshold = Math.max(1, opts.stalledThresholdHours || 48);
    if (
      next.status === 'exception' ||
      (stalledHours !== null && stalledHours >= threshold)
    ) {
      const hoursText = stalledHours !== null ? `${stalledHours} 小时` : `${threshold}+ 小时`;
      alerts.push({
        type: 'logistics_stalled',
        title: `物流异常滞留预警：${opts.groupName}`,
        message: `${opts.groupName}${trackingLabel}已超过 ${hoursText} 未更新或状态异常（${LOGISTICS_STATUS_LABELS[next.status]}），建议联系卖家或快递客服核查。${traceTip}`.trim(),
      });
    }
  }

  return alerts;
}

function tokenizeTitle(text: string): { tokens: string[]; bigrams: Set<string> } {
  const norm = (text || '')
    .toLowerCase()
    .replace(/[^\u4e00-\u9fa5a-z0-9]+/g, ' ')
    .trim();
  const tokens = norm.split(/\s+/).filter((t) => t.length >= 2);
  const compact = norm.replace(/\s+/g, '');
  const bigrams = new Set<string>();
  for (let i = 0; i < compact.length - 1; i++) {
    bigrams.add(compact.slice(i, i + 2));
  }
  return { tokens, bigrams };
}

function computeTitleSimilarityScore(candidateTitle: string, orderTitle: string): number {
  const cNorm = candidateTitle.toLowerCase().replace(/\s+/g, '');
  if (!cNorm) return 0;

  const orderNorm = orderTitle.toLowerCase().replace(/\s+/g, '');
  const orderInfo = tokenizeTitle(orderTitle);

  let score = 0;

  if (orderNorm.includes(cNorm) || (cNorm.length >= 4 && cNorm.includes(orderNorm))) {
    score += 60;
  }

  const cInfo = tokenizeTitle(candidateTitle);
  for (const tok of cInfo.tokens) {
    if (orderNorm.includes(tok)) {
      score += tok.length >= 4 ? 18 : 10;
    }
  }

  if (cInfo.bigrams.size > 0 && orderInfo.bigrams.size > 0) {
    let overlap = 0;
    for (const bg of cInfo.bigrams) {
      if (orderInfo.bigrams.has(bg)) overlap++;
    }
    const ratio = overlap / Math.min(cInfo.bigrams.size, orderInfo.bigrams.size);
    score += Math.round(ratio * 40);
  }

  return score;
}

export function matchOrderTitleToGroup(
  orderTitle: string,
  platform: Platform,
  groups: Array<Pick<ProductGroup, 'id' | 'name' | 'status' | 'purchasedPlatform'>>
): string | null {
  const cleanTitle = (orderTitle || '').trim();
  if (!cleanTitle || groups.length === 0) return null;

  const active = groups.filter((g) => g.status !== 'archived');
  if (active.length === 0) return null;

  let bestId: string | null = null;
  let bestScore = 0;

  for (const g of active) {
    let score = computeTitleSimilarityScore(g.name, cleanTitle);

    if (score >= 22) {
      if (g.status === 'purchased') score += 25;
      if (isSamePlatformFamily(g.purchasedPlatform, platform)) score += 10;
    }

    if (score > bestScore) {
      bestScore = score;
      bestId = g.id;
    }
  }

  return bestScore >= 38 ? bestId : null;
}

export interface OrderMatchInput {
  productTitle?: string;
  orderId?: string;
  trackingNo?: string;
  itemUrls?: string[];
  isDetailPage?: boolean;
}

export interface OrderMatchCandidate {
  id: string;
  name: string;
  status: ProductGroup['status'];
  purchasedPlatform: Platform | null;
  offerTitles: string[];
  offerCanonicalKeys: string[];
  existingOrderId?: string;
  existingTrackingNo?: string;
}

export function matchOrderToGroup(
  order: OrderMatchInput,
  platform: Platform,
  candidates: OrderMatchCandidate[]
): string | null {
  const active = candidates.filter((c) => c.status !== 'archived');
  if (active.length === 0) return null;

  const orderId = (order.orderId || '').trim();
  const trackingNo = (order.trackingNo || '').trim().toUpperCase();

  // Priority 1: Existing shipment exact match (orderId or trackingNo)
  if (orderId.length >= 6) {
    const hitByOrderId = active.find((c) => (c.existingOrderId || '').trim() === orderId);
    if (hitByOrderId) return hitByOrderId.id;
  }
  if (trackingNo.length >= 8) {
    const hitByTracking = active.find(
      (c) => (c.existingTrackingNo || '').trim().toUpperCase() === trackingNo
    );
    if (hitByTracking) return hitByTracking.id;
  }

  // Priority 2: Product URL / canonicalKey match
  const itemUrls = Array.isArray(order.itemUrls) ? order.itemUrls : [];
  if (itemUrls.length > 0) {
    const incomingKeys = new Set<string>();
    for (const url of itemUrls) {
      const key = canonicalOfferKey(platform, url);
      if (key) incomingKeys.add(key);
    }
    if (incomingKeys.size > 0) {
      const keyMatches = active.filter((c) =>
        c.offerCanonicalKeys.some((k) => incomingKeys.has(k))
      );
      if (keyMatches.length > 0) {
        const purchasedHit = keyMatches.find((c) => c.status === 'purchased');
        return (purchasedHit ?? keyMatches[0]).id;
      }
    }
  }

  // Priority 3: Title fuzzy match against BOTH group.name AND every offer.title
  const cleanTitle = (order.productTitle || '').trim();
  if (cleanTitle) {
    let bestId: string | null = null;
    let bestScore = 0;

    for (const c of active) {
      const titlesToCheck = [c.name, ...c.offerTitles].filter((t) => Boolean(t && t.trim()));
      let rawBest = 0;
      for (const candidateTitle of titlesToCheck) {
        const s = computeTitleSimilarityScore(candidateTitle, cleanTitle);
        if (s > rawBest) rawBest = s;
      }

      let score = rawBest;
      if (score >= 22) {
        if (c.status === 'purchased') score += 25;
        if (isSamePlatformFamily(c.purchasedPlatform, platform)) score += 10;
      }

      if (score > bestScore) {
        bestScore = score;
        bestId = c.id;
      }
    }

    if (bestScore >= 38 && bestId) {
      return bestId;
    }
  }

  // Priority 4: Detail-page single-purchased-group fallback
  if (order.isDetailPage === true && trackingNo.length >= 8) {
    const singleCandidates = active.filter((c) => {
      if (c.status !== 'purchased') return false;
      if (c.purchasedPlatform !== null && !isSamePlatformFamily(c.purchasedPlatform, platform)) {
        return false;
      }
      const existingTracking = (c.existingTrackingNo || '').trim().toUpperCase();
      if (existingTracking && existingTracking !== trackingNo) {
        return false;
      }
      const existingOrder = (c.existingOrderId || '').trim();
      if (existingOrder && orderId && existingOrder !== orderId) {
        return false;
      }
      return true;
    });
    if (singleCandidates.length === 1) {
      return singleCandidates[0].id;
    }
  }

  return null;
}

export interface ParsedLogisticsSummary {
  isOrderSnapshot: boolean;
  columns: Array<{ label: string; value: string }>;
  fallbackText: string;
}

export function parseOrderTraceSummary(rawText: string): ParsedLogisticsSummary {
  const normalized = (rawText || '').replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return { isOrderSnapshot: false, columns: [], fallbackText: '' };
  }

  const hasOrderMarkers =
    /\[交易快照\]|实付款|确认收货|查看物流|再买一单|延长收货|加入购物车|申请开票|含运费|自动确认/.test(
      normalized
    );
  const serviceBadgeHits = [
    /退货宝|运费险/,
    /\d+天价保|价保\d+天|全程价保|买贵必赔/,
    /7天无理由|15天无理由/,
    /假一赔|极速退款/,
  ].filter((re) => re.test(normalized)).length;

  const isSnapshot = hasOrderMarkers || serviceBadgeHits >= 2;

  if (isSnapshot) {
    const columns: Array<{ label: string; value: string }> = [];

    // 1. 所购规格
    let spec = '';
    const snapIdx = normalized.indexOf('[交易快照]');
    const specStopRe =
      /\s+(?:退货宝|运费险|\d+天价保|价保\d+天|全程价保|买贵必赔|假一赔\S*|极速退款|7天无理由\S*|15天无理由\S*|退换\S*|加入购物车|[¥￥]\s*\d|实付款|含运费|运输中|已发货|已签收|派送中|待发货|还剩\d+(?:天|小时)|确认收货|再买一单|查看物流|延长收货|申请开票)/;

    if (snapIdx !== -1) {
      const afterSnap = normalized.slice(snapIdx + '[交易快照]'.length).trim();
      const stopMatch = afterSnap.match(specStopRe);
      spec = (stopMatch && stopMatch.index !== undefined ? afterSnap.slice(0, stopMatch.index) : afterSnap).trim();
    } else {
      const labelMatch = normalized.match(/(?:颜色分类|规格|型号)[：:\s]+(.+)/);
      if (labelMatch) {
        const afterLabel = labelMatch[1].trim();
        const stopMatch = afterLabel.match(specStopRe);
        spec = (stopMatch && stopMatch.index !== undefined ? afterLabel.slice(0, stopMatch.index) : afterLabel).trim();
      }
    }

    if (spec) {
      const qtyMatch = normalized.match(/(?:^|\s)[x×]\s*(\d+)\b/i);
      if (qtyMatch) {
        const qty = Number(qtyMatch[1]);
        if (Number.isFinite(qty) && qty > 1) {
          spec = `${spec} ×${qty}`;
        }
      }
      columns.push({ label: '所购规格', value: spec });
    }

    // 2. 物流进度
    const progressMatch = normalized.match(
      /(运输中预计[^\s实]+|派送中预计[^\s实]+|已发货预计[^\s实]+|待发货[^\s实]{0,12}|已签收[^\s实]{0,12}|签收成功|运输中|派送中|已发货|预计(?:今天|明天|后天|\d{1,2}月\d{1,2}日)[^\s实]{0,10}送达)/
    );
    if (progressMatch) {
      let progressVal = progressMatch[1].trim();
      progressVal = progressVal.replace(/^(运输中|派送中|已发货)(预计)/, '$1 · $2');
      columns.push({ label: '物流进度', value: progressVal });
    }

    // 3. 价保 / 售后
    const guarantees: string[] = [];
    const protectMatch = normalized.match(/(\d+天价保|价保\d+天|全程价保|买贵必赔)/);
    if (protectMatch) guarantees.push(protectMatch[1]);
    const returnShipMatch = normalized.match(/(退货宝|运费险)/);
    if (returnShipMatch) guarantees.push(returnShipMatch[1]);
    const returnPolicyMatch = normalized.match(/(7天无理由退换|15天无理由退换|7天无理由|15天无理由)/);
    if (returnPolicyMatch) guarantees.push(returnPolicyMatch[1]);
    if (guarantees.length < 3) {
      const fastRefundMatch = normalized.match(/(极速退款)/);
      if (fastRefundMatch) guarantees.push(fastRefundMatch[1]);
    }
    if (guarantees.length > 0) {
      columns.push({ label: '价保 / 售后', value: guarantees.slice(0, 3).join(' · ') });
    }

    // 4. 自动确认 / 运费
    const autoConfirmMatch = normalized.match(
      /(还剩\d+天(?:\d+小时)?自动确认(?:收货)?|还剩\d+小时自动确认(?:收货)?|\d+天后自动确认(?:收货)?)/
    );
    const freightMatch = normalized.match(/含运费[：:\s]*[¥￥]?\s*(\d+(?:\.\d+)?)/);
    const freightNum = freightMatch ? Number(freightMatch[1]) : 0;
    const hasPositiveFreight = Number.isFinite(freightNum) && freightNum > 0;

    if (autoConfirmMatch && hasPositiveFreight) {
      columns.push({
        label: '自动确认',
        value: `${autoConfirmMatch[1]} · 运费 ¥${freightMatch![1]}`,
      });
    } else if (autoConfirmMatch) {
      columns.push({ label: '自动确认', value: autoConfirmMatch[1] });
    } else if (hasPositiveFreight) {
      columns.push({ label: '运费', value: `¥${freightMatch![1]}` });
    }

    if (columns.length >= 2) {
      return {
        isOrderSnapshot: true,
        columns,
        fallbackText: normalized,
      };
    }
  }

  const cleaned = normalized
    .replace(/(?:\s*(?:确认收货|再买一单|查看物流|延长收货|加入购物车|申请开票|退换加入购物车))+$/g, '')
    .trim();

  return {
    isOrderSnapshot: false,
    columns: [],
    fallbackText: cleaned || normalized,
  };
}
