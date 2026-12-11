import crypto from 'node:crypto';
import {
  evaluateLogisticsAlertTransitions,
  getCarrierName,
  getKdniaoShipperCode,
  guessCarrierFromTrackingNo,
  inferLogisticsStatusFromText,
} from '../../shared/logistics.js';
import { evaluatePriceProtection } from '../../shared/priceProtect.js';
import { enrichAndRankOffers } from '../../shared/pricing.js';
import { safeFetch } from '../security.js';
import type {
  AlertRecord,
  AppSettings,
  LogisticsStatus,
  LogisticsTraceNode,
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
      { allowLocal: true, timeoutMs }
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
        RequestData: encodeURIComponent(requestData),
        EBusinessID: customerId,
        RequestType: '1002',
        DataSign: encodeURIComponent(dataSign),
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
      '未配置快递 API Key 且公共接口受限；可在「系统设置」配置快递100/快递鸟 Key，或点「去平台订单页同步」用扩展自动读取物流。',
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
