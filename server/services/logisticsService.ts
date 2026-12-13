import crypto from 'node:crypto';
import {
  evaluateLogisticsAlertTransitions,
  getCarrierName,
  getKdniaoShipperCode,
  guessCarrierFromTrackingNo,
  inferLogisticsStatusFromText,
  isDetailOrderUrl,
  isSamePlatformFamily,
  matchOrderToGroup,
  type OrderMatchCandidate,
} from '../../shared/logistics.js';
import { evaluatePriceProtection } from '../../shared/priceProtect.js';
import { enrichAndRankOffers } from '../../shared/pricing.js';
import { safeFetch } from '../security.js';
import type {
  AlertRecord,
  AppSettings,
  LogisticsStatus,
  LogisticsTraceNode,
  Platform,
  ProductGroup,
  ShipmentRecord,
} from '../../shared/types.js';
import type { PriceLedgerDB } from '../db.js';
import { notifyAlert } from './notifier.js';

export interface CourierQueryResult {
  ok: boolean;
  status?: LogisticsStatus;
  carrierCode?: string;
  carrierName?: string;
  latestTrace?: string;
  latestTraceAt?: string | null;
  traces?: LogisticsTraceNode[];
  error?: string;
}

function md5Upper(input: string): string {
  return crypto.createHash('md5').update(input, 'utf8').digest('hex').toUpperCase();
}

function md5Lower(input: string): string {
  return crypto.createHash('md5').update(input, 'utf8').digest('hex').toLowerCase();
}

function normalizeTraceTime(rawTime: string): string | null {
  const s = (rawTime || '').trim();
  if (!s) return null;
  const isoCandidate = s.includes('T') ? s : s.replace(' ', 'T');
  const parsed = Date.parse(isoCandidate);
  if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  const parsedRaw = Date.parse(s);
  if (Number.isFinite(parsedRaw)) return new Date(parsedRaw).toISOString();
  return null;
}

function mapKuaidi100State(stateCode: string | number | undefined, latestText: string): LogisticsStatus {
  const code = String(stateCode ?? '');
  if (code === '3') return 'delivered';
  if (code === '5') return 'out_for_delivery';
  if (code === '2' || code === '4' || code === '6') return 'exception';
  if (code === '0' || code === '1') {
    return inferLogisticsStatusFromText(latestText, 'in_transit');
  }
  return inferLogisticsStatusFromText(latestText, 'in_transit');
}

function mapKdniaoState(stateCode: string | number | undefined, latestText: string): LogisticsStatus {
  const code = String(stateCode ?? '');
  if (code === '3') return 'delivered';
  if (code === '2') return inferLogisticsStatusFromText(latestText, 'in_transit');
  if (code === '4') return 'exception';
  if (code === '0') return 'pending_ship';
  return inferLogisticsStatusFromText(latestText, 'in_transit');
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 6000
): Promise<Record<string, unknown> | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await safeFetch(
      url,
      { ...init, signal: controller.signal },
      { allowLocal: false, timeoutMs }
    );
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function queryCourierTracking(params: {
  trackingNo: string;
  carrierCode: string;
  phoneLast4?: string;
  settings: AppSettings;
}): Promise<CourierQueryResult> {
  const trackingNo = (params.trackingNo || '').trim();
  if (!trackingNo) {
    return { ok: false, error: '请先填写快递单号' };
  }

  let carrierCode = (params.carrierCode || 'auto').trim().toLowerCase();
  if (!carrierCode || carrierCode === 'auto') {
    carrierCode = guessCarrierFromTrackingNo(trackingNo).code;
  }

  const provider = params.settings.logisticsProvider || 'auto';
  const apiKey = (params.settings.logisticsApiKey || '').trim();
  const customerId = (params.settings.logisticsCustomerId || '').trim();

  // 1. Kuaidi100 official API
  if (
    (provider === 'kuaidi100' || (provider === 'auto' && apiKey && customerId)) &&
    apiKey &&
    customerId
  ) {
    if (carrierCode && carrierCode !== 'auto') {
      const paramObj: Record<string, string> = {
        com: carrierCode,
        num: trackingNo,
      };
      if (params.phoneLast4) {
        paramObj.phone = params.phoneLast4.trim();
      }
      const paramStr = JSON.stringify(paramObj);
      const sign = md5Upper(paramStr + apiKey + customerId);
      const body = new URLSearchParams({
        customer: customerId,
        sign,
        param: paramStr,
      });
      const json = await fetchJsonWithTimeout('https://poll.kuaidi100.com/poll/query.do', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: body.toString(),
      });
      const rawData = Array.isArray(json?.data)
        ? (json.data as Array<Record<string, unknown>>)
        : [];
      if (json && String(json.status) === '200' && rawData.length > 0) {
        const traces: LogisticsTraceNode[] = rawData.map((d) => ({
          time: String(d.ftime || d.time || ''),
          context: String(d.context || ''),
          location: d.areaName ? String(d.areaName) : undefined,
        }));
        const latestTrace = traces[0]?.context || '';
        const latestTraceAt = normalizeTraceTime(traces[0]?.time || '');
        const finalCode = String(json.com || carrierCode);
        return {
          ok: true,
          status: mapKuaidi100State(json.state as string | undefined, latestTrace),
          carrierCode: finalCode,
          carrierName: getCarrierName(finalCode),
          latestTrace,
          latestTraceAt,
          traces,
        };
      }
      if (json?.message) {
        return { ok: false, error: `快递100返回：${String(json.message)}` };
      }
    }
  }

  // 2. Kdniao official API
  if (provider === 'kdniao' && apiKey && customerId) {
    const shipperCode = getKdniaoShipperCode(carrierCode === 'auto' ? '' : carrierCode);
    if (shipperCode) {
      const requestDataObj: Record<string, string> = {
        ShipperCode: shipperCode,
        LogisticCode: trackingNo,
      };
      if (params.phoneLast4) {
        requestDataObj.CustomerName = params.phoneLast4.trim();
      }
      const requestData = JSON.stringify(requestDataObj);
      const dataSign = Buffer.from(md5Lower(requestData + apiKey), 'utf8').toString('base64');
      const body = new URLSearchParams({
        RequestData: requestData,
        EBusinessID: customerId,
        RequestType: '1002',
        DataSign: dataSign,
        DataType: '2',
      });
      const json = await fetchJsonWithTimeout(
        'https://api.kdniao.com/Ebusiness/EbusinessOrderHandle.aspx',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: body.toString(),
        }
      );
      const rawTraces = Array.isArray(json?.Traces)
        ? (json.Traces as Array<Record<string, unknown>>)
        : [];
      if (json && json.Success === true && rawTraces.length > 0) {
        const traces: LogisticsTraceNode[] = [...rawTraces].reverse().map((t) => ({
          time: String(t.AcceptTime || ''),
          context: String(t.AcceptStation || ''),
        }));
        const latestTrace = traces[0]?.context || '';
        const latestTraceAt = normalizeTraceTime(traces[0]?.time || '');
        return {
          ok: true,
          status: mapKdniaoState(json.State as string | undefined, latestTrace),
          carrierCode,
          carrierName: getCarrierName(carrierCode, shipperCode),
          latestTrace,
          latestTraceAt,
          traces,
        };
      }
      if (json?.Reason) {
        return { ok: false, error: `快递鸟返回：${String(json.Reason)}` };
      }
    }
  }

  // 3. Auto fallback without API key: try Kuaidi100 public autodetect + query
  if (!apiKey || provider === 'auto') {
    let resolvedCode = carrierCode;
    if (!resolvedCode || resolvedCode === 'auto') {
      const autoRes = await fetchJsonWithTimeout(
        `https://www.kuaidi100.com/autonumber/autoComNum?text=${encodeURIComponent(trackingNo)}`,
        { method: 'GET' }
      );
      const autoList = Array.isArray(autoRes?.auto)
        ? (autoRes.auto as Array<Record<string, unknown>>)
        : [];
      if (autoList[0]?.comCode) {
        resolvedCode = String(autoList[0].comCode);
      }
    }

    if (resolvedCode && resolvedCode !== 'auto') {
      const pubRes = await fetchJsonWithTimeout(
        `https://www.kuaidi100.com/query?type=${encodeURIComponent(resolvedCode)}&postid=${encodeURIComponent(trackingNo)}`,
        {
          method: 'GET',
          headers: {
            Referer: 'https://www.kuaidi100.com/',
            'User-Agent': 'Mozilla/5.0',
          },
        }
      );
      const rawData = Array.isArray(pubRes?.data)
        ? (pubRes.data as Array<Record<string, unknown>>)
        : [];
      if (pubRes && String(pubRes.status) === '200' && rawData.length > 0) {
        const traces: LogisticsTraceNode[] = rawData.map((d) => ({
          time: String(d.ftime || d.time || ''),
          context: String(d.context || ''),
        }));
        const latestTrace = traces[0]?.context || '';
        const latestTraceAt = normalizeTraceTime(traces[0]?.time || '');
        return {
          ok: true,
          status: mapKuaidi100State(pubRes.state as string | undefined, latestTrace),
          carrierCode: resolvedCode,
          carrierName: getCarrierName(resolvedCode),
          latestTrace,
          latestTraceAt,
          traces,
        };
      }
    }
  }

  return {
    ok: false,
    error:
      '未配置快递 API Key 且公共接口受限；可在「系统设置」配置快递100/快递鸟 Key，或点「一键刷新全部在途物流」从订单页自动同步。',
  };
}

export async function dispatchLogisticsAlerts(
  db: PriceLedgerDB,
  group: ProductGroup,
  prevShipment: ShipmentRecord | null,
  nextShipment: ShipmentRecord
): Promise<AlertRecord[]> {
  const settings = db.getSettings();
  const offers = enrichAndRankOffers(db.listOffersByGroup(group.id), 'netPrice');
  const protect = evaluatePriceProtection(group, offers);

  const candidates = evaluateLogisticsAlertTransitions(prevShipment, nextShipment, {
    stalledThresholdHours: settings.logisticsStalledHours,
    groupName: group.name,
    priceProtectDaysLeft: protect.daysLeft,
  });

  const created: AlertRecord[] = [];
  for (const cand of candidates) {
    if (db.hasRecentAlert(group.id, cand.type, 24)) continue;
    const alert = db.createAlert({
      groupId: group.id,
      groupName: group.name,
      offerId: '',
      platform: nextShipment.platform || group.purchasedPlatform || 'other',
      type: cand.type,
      title: cand.title,
      message: cand.message,
      oldPrice: null,
      newPrice: group.purchasedPrice ?? 0,
    });
    created.push(alert);
    await notifyAlert(settings, alert);
  }
  return created;
}

export async function syncGroupShipmentAndNotify(
  db: PriceLedgerDB,
  groupId: string,
  opts?: { queryApi?: boolean }
): Promise<{
  shipment: ShipmentRecord | null;
  updated: boolean;
  alertsCreated: AlertRecord[];
  warning?: string;
}> {
  const group = db.getGroupById(groupId);
  const existing = db.getShipmentByGroupId(groupId);
  if (!group || !existing) {
    return { shipment: existing, updated: false, alertsCreated: [] };
  }

  let prev: ShipmentRecord | null = existing;
  let latest: ShipmentRecord = existing;
  let updated = false;
  let warning: string | undefined;

  if (opts?.queryApi && existing.trackingNo && existing.status !== 'delivered') {
    const settings = db.getSettings();
    const res = await queryCourierTracking({
      trackingNo: existing.trackingNo,
      carrierCode: existing.carrierCode,
      phoneLast4: existing.phoneLast4,
      settings,
    });
    const now = new Date().toISOString();
    if (res.ok) {
      const upserted = db.upsertShipment(groupId, {
        status: res.status ?? existing.status,
        carrierCode: res.carrierCode ?? existing.carrierCode,
        carrierName: res.carrierName ?? existing.carrierName,
        latestTrace: res.latestTrace ?? existing.latestTrace,
        latestTraceAt: res.latestTraceAt ?? existing.latestTraceAt,
        traces: res.traces ?? existing.traces,
        source: 'api',
        lastCheckedAt: now,
      });
      prev = upserted.prev;
      latest = upserted.shipment;
      updated = true;
    } else {
      db.upsertShipment(groupId, { lastCheckedAt: now });
      latest = db.getShipmentByGroupId(groupId) ?? existing;
      warning = res.error;
    }
  }

  const alertsCreated = await dispatchLogisticsAlerts(db, group, prev, latest);
  return { shipment: latest, updated, alertsCreated, warning };
}

export interface CollectedOrderInput {
  productTitle?: string;
  orderId?: string;
  trackingNo?: string;
  carrierName?: string;
  statusText?: string;
  latestTrace?: string;
  orderUrl?: string;
  itemUrls?: string[];
  traces?: Array<{ time: string; context: string; location?: string }>;
  latestTraceAt?: string;
  isDetailPage?: boolean;
}

/**
 * 将桌面端从电商订单页采集到的订单批量匹配到已购/关注的商品组并更新物流状态。
 */
export async function applyCollectedOrders(
  db: PriceLedgerDB,
  platform: Platform,
  orders: CollectedOrderInput[]
): Promise<{
  matchedCount: number;
  updatedGroups: Array<{
    groupId: string;
    groupName: string;
    trackingNo: string;
    carrierName: string;
    status: string;
  }>;
  alertsCreated: AlertRecord[];
}> {
  const groups = db.listGroupsRaw();
  const allShipments = db.listAllShipments();
  const shipmentByGroupId = new Map(allShipments.map((s) => [s.groupId, s]));

  const candidates: OrderMatchCandidate[] = groups
    .filter((g) => g.status !== 'archived')
    .map((g) => {
      const offers = db.listOffersByGroup(g.id);
      const ship = shipmentByGroupId.get(g.id);
      return {
        id: g.id,
        name: g.name,
        status: g.status,
        purchasedPlatform: g.purchasedPlatform,
        offerTitles: offers.map((o) => o.title).filter(Boolean),
        offerCanonicalKeys: offers.map((o) => o.canonicalKey).filter(Boolean),
        existingOrderId: ship?.orderId || undefined,
        existingTrackingNo: ship?.trackingNo || undefined,
      };
    });

  const updatedGroups: Array<{
    groupId: string;
    groupName: string;
    trackingNo: string;
    carrierName: string;
    status: string;
  }> = [];
  const alertsCreated: AlertRecord[] = [];
  const seenGroupIds = new Set<string>();

  for (const order of orders) {
    const hasProductTitle = Boolean(order.productTitle?.trim());
    const hasTrackingNo = Boolean(order.trackingNo?.trim());
    const hasOrderId = Boolean(order.orderId?.trim());
    const hasItemUrls = Array.isArray(order.itemUrls) && order.itemUrls.some((u) => Boolean(u.trim()));
    if (!hasProductTitle && !hasTrackingNo && !hasOrderId && !hasItemUrls) {
      continue;
    }

    const matchedGroupId = matchOrderToGroup(order, platform, candidates);
    if (!matchedGroupId || seenGroupIds.has(matchedGroupId)) continue;
    const group = db.getGroupById(matchedGroupId);
    if (!group) continue;
    seenGroupIds.add(matchedGroupId);

    const existing = db.getShipmentByGroupId(group.id);
    const nextTrackingNo = order.trackingNo?.trim() || existing?.trackingNo || '';
    const combinedText = `${order.statusText || ''} ${order.latestTrace || ''} ${
      order.traces?.[0]?.context || ''
    }`.trim();
    const nextStatus = inferLogisticsStatusFromText(
      combinedText,
      existing?.status ?? (nextTrackingNo ? 'in_transit' : 'pending_ship')
    );

    const incomingTraces = (order.traces ?? [])
      .map((t) => ({
        time: t.time.trim(),
        context: t.context.trim(),
        ...(t.location?.trim() ? { location: t.location.trim() } : {}),
      }))
      .filter((t) => t.context.length > 0);
    const nextTraces = incomingTraces.length > 0 ? incomingTraces : (existing?.traces ?? []);

    let nextTrace = existing?.latestTrace || order.statusText?.trim() || '';
    if (incomingTraces.length > 0) {
      nextTrace = incomingTraces[0].context;
    } else if (
      order.latestTrace?.trim() &&
      (!(existing?.traces && existing.traces.length > 0) || Boolean(order.trackingNo?.trim()))
    ) {
      nextTrace = order.latestTrace.trim();
    }

    const rawTraceTime = (order.latestTraceAt || incomingTraces[0]?.time || '').trim();
    const nextTraceAt =
      normalizeTraceTime(rawTraceTime) ??
      (nextTrace !== existing?.latestTrace && nextTrace
        ? new Date().toISOString()
        : (existing?.latestTraceAt ?? null));

    const incomingOrderUrl = order.orderUrl?.trim() || '';
    const existingOrderUrl = existing?.orderUrl?.trim() || '';
    const nextOrderUrl =
      existingOrderUrl && isDetailOrderUrl(existingOrderUrl) && !isDetailOrderUrl(incomingOrderUrl)
        ? existingOrderUrl
        : incomingOrderUrl || existingOrderUrl;

    let resolvedPlatform = platform || existing?.platform || group.purchasedPlatform || 'other';
    const preferredFamilySource = existing?.platform || group.purchasedPlatform;
    if (preferredFamilySource && isSamePlatformFamily(preferredFamilySource, platform)) {
      resolvedPlatform = preferredFamilySource;
    }

    const { prev, shipment } = db.upsertShipment(group.id, {
      platform: resolvedPlatform,
      orderId: order.orderId?.trim() || existing?.orderId || '',
      trackingNo: nextTrackingNo,
      carrierName: order.carrierName?.trim() || existing?.carrierName || '',
      orderUrl: nextOrderUrl,
      status: nextStatus,
      latestTrace: nextTrace,
      latestTraceAt: nextTraceAt,
      traces: nextTraces,
      source: 'desktop',
      lastCheckedAt: new Date().toISOString(),
    });

    const alerts = await dispatchLogisticsAlerts(db, group, prev, shipment);
    alertsCreated.push(...alerts);
    updatedGroups.push({
      groupId: group.id,
      groupName: group.name,
      trackingNo: shipment.trackingNo,
      carrierName: shipment.carrierName,
      status: shipment.status,
    });
  }

  return {
    matchedCount: updatedGroups.length,
    updatedGroups,
    alertsCreated,
  };
}
