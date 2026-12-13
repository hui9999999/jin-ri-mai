import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type express from 'express';
import {
  evaluateLogisticsAlertTransitions,
  guessCarrierFromTrackingNo,
  inferLogisticsStatusFromText,
  matchOrderTitleToGroup,
  matchOrderToGroup,
  parseOrderTraceSummary,
  type OrderMatchCandidate,
} from '../shared/logistics.js';
import type { ShipmentRecord } from '../shared/types.js';
import { PriceLedgerDB } from '../server/db.js';
import { createApp } from '../server/index.js';

async function inject(
  app: express.Express,
  method: string,
  url: string,
  body?: unknown
): Promise<{ status: number; json: <T>() => T; text: () => string }> {
  return new Promise((resolve, reject) => {
    const socket = new PassThrough() as unknown as Socket;
    const req = new http.IncomingMessage(socket);
    req.method = method;
    req.url = url;
    req.headers = {
      host: 'localhost:3456',
      'content-type': 'application/json',
    };

    const payloadStr = body !== undefined ? JSON.stringify(body) : '';
    if (payloadStr) {
      req.headers['content-length'] = String(Buffer.byteLength(payloadStr));
    }

    const res = new http.ServerResponse(req);
    const chunks: Buffer[] = [];
    const origWrite = res.write.bind(res);
    const origEnd = res.end.bind(res);

    res.write = ((chunk: unknown, ...rest: unknown[]) => {
      if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return (origWrite as (...args: unknown[]) => boolean)(chunk, ...rest);
    }) as typeof res.write;

    res.end = ((chunk?: unknown, ...rest: unknown[]) => {
      if (chunk && typeof chunk !== 'function') {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      const ret = (origEnd as (...args: unknown[]) => http.ServerResponse)(chunk, ...rest);
      const raw = Buffer.concat(chunks).toString('utf8');
      resolve({
        status: res.statusCode,
        json: <T>() => JSON.parse(raw) as T,
        text: () => raw,
      });
      return ret;
    }) as typeof res.end;

    app(req, res);

    process.nextTick(() => {
      if (payloadStr) req.push(payloadStr);
      req.push(null);
    });

    res.on('error', reject);
  });
}

test('guessCarrierFromTrackingNo identifies SF, JD, YT, ZTO, JT and falls back to auto', () => {
  assert.equal(guessCarrierFromTrackingNo('SF1234567890123').code, 'sf');
  assert.equal(guessCarrierFromTrackingNo('JDV012345678901').code, 'jd');
  assert.equal(guessCarrierFromTrackingNo('YT7512345678901').code, 'yuantong');
  assert.equal(guessCarrierFromTrackingNo('78123456789012').code, 'zhongtong');
  assert.equal(guessCarrierFromTrackingNo('JT5123456789012').code, 'jtexpress');
  assert.equal(guessCarrierFromTrackingNo('UNKNOWN99').code, 'auto');
});

test('inferLogisticsStatusFromText classifies status keywords accurately', () => {
  assert.equal(inferLogisticsStatusFromText('买家已付款，等待商家发货'), 'pending_ship');
  assert.equal(inferLogisticsStatusFromText('快件已由北京转运中心发往上海'), 'in_transit');
  assert.equal(inferLogisticsStatusFromText('快递员张三正在派送，请保持电话畅通'), 'out_for_delivery');
  assert.equal(inferLogisticsStatusFromText('已签收，代收点已取件'), 'delivered');
  assert.equal(inferLogisticsStatusFromText('快件异常滞留，联系不上收件人'), 'exception');
});

test('evaluateLogisticsAlertTransitions emits shipped, out_for_delivery, delivered, and stalled alerts', () => {
  const nowMs = Date.parse('2026-12-10T12:00:00.000Z');
  const base: ShipmentRecord = {
    id: 'shp_1',
    groupId: 'grp_1',
    platform: 'jd',
    orderId: 'ord_1',
    trackingNo: 'SF1234567890123',
    carrierCode: 'sf',
    carrierName: '顺丰速运',
    phoneLast4: '',
    orderUrl: '',
    status: 'pending_ship',
    latestTrace: '',
    latestTraceAt: '2026-12-10T10:00:00.000Z',
    traces: [],
    source: 'manual',
    stalledHours: 2,
    lastCheckedAt: null,
    createdAt: '2026-12-10T10:00:00.000Z',
    updatedAt: '2026-12-10T10:00:00.000Z',
  };

  const shippedAlerts = evaluateLogisticsAlertTransitions(
    base,
    { ...base, status: 'in_transit', latestTrace: '顺丰速运已揽收' },
    { stalledThresholdHours: 48, groupName: '华为WATCH D2', priceProtectDaysLeft: 12, nowMs }
  );
  assert.deepEqual(
    shippedAlerts.map((a) => a.type),
    ['logistics_shipped']
  );

  const outAlerts = evaluateLogisticsAlertTransitions(
    { ...base, status: 'in_transit' },
    { ...base, status: 'out_for_delivery', latestTrace: '正在派送中' },
    { stalledThresholdHours: 48, groupName: '华为WATCH D2', priceProtectDaysLeft: 12, nowMs }
  );
  assert.deepEqual(
    outAlerts.map((a) => a.type),
    ['logistics_out_for_delivery']
  );

  const deliveredAlerts = evaluateLogisticsAlertTransitions(
    { ...base, status: 'out_for_delivery' },
    { ...base, status: 'delivered', latestTrace: '本人已签收' },
    { stalledThresholdHours: 48, groupName: '华为WATCH D2', priceProtectDaysLeft: 12, nowMs }
  );
  assert.deepEqual(
    deliveredAlerts.map((a) => a.type),
    ['logistics_delivered']
  );
  assert.match(deliveredAlerts[0].message, /价保期内/);

  // Stale 50h in_transit triggers logistics_stalled
  const stalledAlerts = evaluateLogisticsAlertTransitions(
    { ...base, status: 'in_transit' },
    {
      ...base,
      status: 'in_transit',
      latestTraceAt: '2026-12-08T10:00:00.000Z',
    },
    { stalledThresholdHours: 48, groupName: '华为WATCH D2', priceProtectDaysLeft: null, nowMs }
  );
  assert.deepEqual(
    stalledAlerts.map((a) => a.type),
    ['logistics_stalled']
  );

  // Delivered never triggers logistics_stalled even if old
  const oldDeliveredAlerts = evaluateLogisticsAlertTransitions(
    { ...base, status: 'delivered' },
    {
      ...base,
      status: 'delivered',
      latestTraceAt: '2026-12-01T10:00:00.000Z',
    },
    { stalledThresholdHours: 48, groupName: '华为WATCH D2', priceProtectDaysLeft: null, nowMs }
  );
  assert.equal(oldDeliveredAlerts.length, 0);
});

test('matchOrderTitleToGroup prioritizes purchased group and avoids unrelated matches', () => {
  const groups = [
    { id: 'g_watch_watching', name: '华为WATCH D2 血压手表', status: 'watching' as const, purchasedPlatform: null },
    { id: 'g_chair_purchased', name: '永艺沃克Pro+人体工学椅', status: 'purchased' as const, purchasedPlatform: 'jd' as const },
    { id: 'g_laptop', name: '联想小新Pro 14 2024', status: 'watching' as const, purchasedPlatform: null },
  ];

  const matched = matchOrderTitleToGroup(
    '永艺沃克300Pro+人体工学椅电脑椅办公椅黑色',
    'jd',
    groups
  );
  assert.equal(matched, 'g_chair_purchased');

  const unmatched = matchOrderTitleToGroup('蓝月亮洗衣液 3kg 袋装', 'pdd', groups);
  assert.equal(unmatched, null);
});

test('API lifecycle: purchased without priceProtect, shipment transitions, passive-logistics-sync, stalled refresh, and backup', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Create group and mark purchased without priceProtectUntil
    const createRes = await inject(app, 'POST', '/api/groups', {
      name: '永艺沃克Pro+人体工学椅',
      category: '家居办公',
    });
    assert.equal(createRes.status, 201);
    const gid = createRes.json<{ group: { id: string } }>().group.id;

    const buyRes = await inject(app, 'PATCH', `/api/groups/${gid}`, {
      status: 'purchased',
      purchasedPrice: 329,
      purchasedPlatform: 'jd',
      purchasedAt: new Date().toISOString(),
      priceProtectUntil: null,
    });
    assert.equal(buyRes.status, 200);
    assert.equal(buyRes.json<{ group: { status: string; priceProtectUntil: string | null } }>().group.status, 'purchased');
    assert.equal(buyRes.json<{ group: { priceProtectUntil: string | null } }>().group.priceProtectUntil, null);

    // 2. PUT shipment -> shipped, out_for_delivery, delivered alerts
    const ship1 = await inject(app, 'PUT', `/api/groups/${gid}/shipment`, {
      trackingNo: 'SF1234567890123',
      status: 'in_transit',
      latestTrace: '顺丰速运已揽收',
    });
    assert.equal(ship1.status, 200);
    const s1Json = ship1.json<{
      shipment: ShipmentRecord;
      alertsCreated: Array<{ type: string }>;
    }>();
    assert.equal(s1Json.shipment.carrierCode, 'sf');
    assert.equal(s1Json.shipment.carrierName, '顺丰速运');
    assert.deepEqual(
      s1Json.alertsCreated.map((a) => a.type),
      ['logistics_shipped']
    );

    const ship2 = await inject(app, 'PUT', `/api/groups/${gid}/shipment`, {
      status: 'out_for_delivery',
      latestTrace: '快递员正在派送中',
    });
    assert.deepEqual(
      ship2.json<{ alertsCreated: Array<{ type: string }> }>().alertsCreated.map((a) => a.type),
      ['logistics_out_for_delivery']
    );

    // 3. Passive logistics sync from extension order page -> delivered
    const passiveRes = await inject(app, 'POST', '/api/passive-logistics-sync', {
      platform: 'jd',
      orders: [
        {
          productTitle: '永艺沃克Pro+人体工学椅电脑椅 黑色旗舰版',
          orderId: '309988776655',
          statusText: '已签收',
          latestTrace: '您的快件已签收，感谢使用京东/顺丰',
          orderUrl: 'https://details.jd.com/normal/item.action?orderid=309988776655',
        },
      ],
    });
    assert.equal(passiveRes.status, 200);
    const passiveJson = passiveRes.json<{
      matchedCount: number;
      alertsCreated: Array<{ type: string }>;
    }>();
    assert.equal(passiveJson.matchedCount, 1);
    assert.deepEqual(
      passiveJson.alertsCreated.map((a) => a.type),
      ['logistics_delivered']
    );

    // Existing manual trackingNo is preserved when order sync omits it
    const detailAfterPassive = (await inject(app, 'GET', `/api/groups/${gid}`)).json<{
      shipment: ShipmentRecord | null;
    }>();
    assert.equal(detailAfterPassive.shipment?.trackingNo, 'SF1234567890123');
    assert.equal(detailAfterPassive.shipment?.status, 'delivered');

    // 4. Stalled 50h shipment triggers logistics_stalled on refresh
    const fiftyHoursAgo = new Date(Date.now() - 50 * 3600_000).toISOString();
    await inject(app, 'PUT', `/api/groups/${gid}/shipment`, {
      status: 'in_transit',
      trackingNo: '',
      latestTrace: '到达北京分拨中心',
      latestTraceAt: new Date().toISOString(),
    });
    db.db
      .prepare('UPDATE shipments SET latest_trace_at = ? WHERE group_id = ?')
      .run(fiftyHoursAgo, gid);
    const refreshRes = await inject(app, 'POST', `/api/groups/${gid}/shipment/refresh`);
    assert.equal(refreshRes.status, 200);
    const refreshJson = refreshRes.json<{
      alertsCreated: Array<{ type: string }>;
    }>();
    assert.ok(refreshJson.alertsCreated.some((a) => a.type === 'logistics_stalled'));

    // 4b. GET /api/shipments and POST /api/shipments/refresh-all
    const listShipRes = await inject(app, 'GET', '/api/shipments');
    assert.equal(listShipRes.status, 200);
    assert.equal(listShipRes.json<{ shipments: ShipmentRecord[] }>().shipments.length, 1);

    const refreshAllRes = await inject(app, 'POST', '/api/shipments/refresh-all');
    assert.equal(refreshAllRes.status, 200);
    const refreshAllJson = refreshAllRes.json<{
      checkedCount: number;
      shipments: ShipmentRecord[];
    }>();
    assert.equal(refreshAllJson.checkedCount, 1);
    assert.equal(refreshAllJson.shipments.length, 1);

    // 5. Backup export & restore preserves shipments
    const exportRes = await inject(app, 'GET', '/api/backup/export?includeSecrets=1');
    assert.equal(exportRes.status, 200);
    const backup = exportRes.json<{ tables: { shipments?: unknown[] } }>();
    assert.equal(backup.tables.shipments?.length, 1);

    const db2 = new PriceLedgerDB(':memory:');
    const app2 = createApp(db2, { authToken: null });
    try {
      const importRes = await inject(app2, 'POST', '/api/backup/import', {
        mode: 'replace',
        confirm: 'PL_CONFIRM',
        backup,
      });
      assert.equal(importRes.status, 200);
      const restoredDetail = (await inject(app2, 'GET', `/api/groups/${gid}`)).json<{
        shipment: ShipmentRecord | null;
      }>();
      assert.equal(restoredDetail.shipment?.latestTrace, '到达北京分拨中心');
    } finally {
      db2.close();
    }
  } finally {
    db.close();
  }
});

test('matchOrderToGroup supports orderId/trackingNo, canonicalKey URLs, offer titles across taobao/tmall, and safe detail-page fallback', () => {
  const candidates: OrderMatchCandidate[] = [
    {
      id: 'g_pillow',
      name: '枕头',
      status: 'purchased',
      purchasedPlatform: 'tmall',
      offerTitles: ['名创优品枕头枕芯乳护胶颈椎助睡眠记忆枕单人宿舍胶成人家用一对'],
      offerCanonicalKeys: ['tb:824568629732'],
      existingOrderId: '99887766554433',
      existingTrackingNo: 'SF5170749694470',
    },
    {
      id: 'g_chair',
      name: '永艺沃克Pro+',
      status: 'watching',
      purchasedPlatform: null,
      offerTitles: ['永艺沃克300Pro+人体工学椅电脑椅'],
      offerCanonicalKeys: ['jd:100998877'],
    },
  ];

  // 1a. Exact match by existingOrderId even when productTitle is empty
  assert.equal(
    matchOrderToGroup({ productTitle: '', orderId: '99887766554433' }, 'taobao', candidates),
    'g_pillow'
  );

  // 1b. Exact match by existingTrackingNo even when productTitle is empty
  assert.equal(
    matchOrderToGroup({ productTitle: '', trackingNo: 'sf5170749694470' }, 'taobao', candidates),
    'g_pillow'
  );

  // 2. Match by itemUrls -> canonicalKey when group name is generic ("枕头")
  assert.equal(
    matchOrderToGroup(
      {
        productTitle: '完全不匹配的缩写标题',
        itemUrls: ['https://detail.tmall.com/item.htm?id=824568629732&skuId=5751465308224'],
      },
      'taobao',
      candidates
    ),
    'g_pillow'
  );

  // 3. Match by offer.title across taobao <-> tmall platform family
  const noShipCandidates: OrderMatchCandidate[] = [
    {
      id: 'g_pillow_only',
      name: '枕头',
      status: 'purchased',
      purchasedPlatform: 'tmall',
      offerTitles: ['名创优品枕头枕芯乳护胶颈椎助睡眠记忆枕单人宿舍胶成人家用一对'],
      offerCanonicalKeys: ['tb:824568629732'],
    },
  ];
  assert.equal(
    matchOrderToGroup(
      { productTitle: '名创优品记忆枕护颈椎睡眠枕芯' },
      'taobao',
      noShipCandidates
    ),
    'g_pillow_only'
  );

  // 4a. Detail-page single-purchased-group fallback when title/url missing
  assert.equal(
    matchOrderToGroup(
      {
        productTitle: '',
        trackingNo: 'SF5170749694470',
        isDetailPage: true,
      },
      'taobao',
      noShipCandidates
    ),
    'g_pillow_only'
  );

  // 4b. Does NOT fall back when 2 purchased groups exist on the same platform family
  const twoPurchased: OrderMatchCandidate[] = [
    ...noShipCandidates,
    {
      id: 'g_second_tb',
      name: '电动牙刷',
      status: 'purchased',
      purchasedPlatform: 'taobao',
      offerTitles: [],
      offerCanonicalKeys: [],
    },
  ];
  assert.equal(
    matchOrderToGroup(
      {
        productTitle: '',
        trackingNo: 'SF5170749694470',
        isDetailPage: true,
      },
      'taobao',
      twoPurchased
    ),
    null
  );
});

test('POST /api/passive-logistics-sync matches wuliu.taobao.com detail page to tmall group and preserves traces/tracking/detailUrl', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const createRes = await inject(app, 'POST', '/api/groups', {
      name: '枕头',
      category: '家居日用',
    });
    assert.equal(createRes.status, 201);
    const gid = createRes.json<{ group: { id: string } }>().group.id;

    await inject(app, 'PATCH', `/api/groups/${gid}`, {
      status: 'purchased',
      purchasedPrice: 46.9,
      purchasedPlatform: 'tmall',
      purchasedAt: new Date().toISOString(),
    });

    const detailUrl = 'https://wuliu.taobao.com/user/logistics_detail_new.htm?tradeId=2233445566';
    const wuliuSync = await inject(app, 'POST', '/api/passive-logistics-sync', {
      platform: 'taobao',
      orders: [
        {
          productTitle: '',
          orderId: '2233445566',
          trackingNo: 'SF5170749694470',
          carrierName: '顺丰速运',
          statusText: '运输中',
          latestTrace: '快件离开【杭州转运中心】已发往【上海】',
          traces: [
            { time: '2026-12-10 04:18:00', context: '快件离开【杭州转运中心】已发往【上海】' },
            { time: '2026-12-09 21:05:00', context: '顺丰速运 已收取快件' },
          ],
          orderUrl: detailUrl,
          isDetailPage: true,
        },
      ],
    });
    assert.equal(wuliuSync.status, 200);
    const wJson = wuliuSync.json<{
      matchedCount: number;
      updatedGroups: Array<{ groupId: string; trackingNo: string; carrierName: string }>;
      alertsCreated: Array<{ type: string }>;
    }>();
    assert.equal(wJson.matchedCount, 1);
    assert.equal(wJson.updatedGroups[0].trackingNo, 'SF5170749694470');
    assert.equal(wJson.updatedGroups[0].carrierName, '顺丰速运');
    assert.ok(wJson.alertsCreated.some((a) => a.type === 'logistics_shipped'));

    const detail1 = (await inject(app, 'GET', `/api/groups/${gid}`)).json<{
      shipment: ShipmentRecord | null;
    }>();
    assert.equal(detail1.shipment?.platform, 'tmall');
    assert.equal(detail1.shipment?.trackingNo, 'SF5170749694470');
    assert.equal(detail1.shipment?.traces.length, 2);
    assert.equal(detail1.shipment?.orderUrl, detailUrl);
    assert.equal(detail1.shipment?.latestTrace, '快件离开【杭州转运中心】已发往【上海】');

    // Subsequent generic order list sync without trackingNo or traces must NOT overwrite rich detail info
    const listSync = await inject(app, 'POST', '/api/passive-logistics-sync', {
      platform: 'taobao',
      orders: [
        {
          productTitle: '枕头',
          orderId: '2233445566',
          statusText: '已发货',
          latestTrace: '卖家已发货 查看物流',
          orderUrl: 'https://buyertrade.taobao.com/trade/itemlist/list_bought_items.htm',
          isDetailPage: false,
        },
      ],
    });
    assert.equal(listSync.status, 200);

    const detail2 = (await inject(app, 'GET', `/api/groups/${gid}`)).json<{
      shipment: ShipmentRecord | null;
    }>();
    assert.equal(detail2.shipment?.trackingNo, 'SF5170749694470');
    assert.equal(detail2.shipment?.traces.length, 2);
    assert.equal(detail2.shipment?.latestTrace, '快件离开【杭州转运中心】已发往【上海】');
    assert.equal(detail2.shipment?.orderUrl, detailUrl);
  } finally {
    db.close();
  }
});

test('electron/parsers/orderSync.js extracts trackingNo, carrierName, traces, and isDetailPage from wuliu.taobao.com', () => {
  const orderSyncCode = fs.readFileSync(path.resolve('electron/parsers/orderSync.js'), 'utf8');
  const rawBodyText = [
    '物流详情',
    '订单编号：22334455667788',
    '物流公司：顺丰速运',
    '运单号码：SF5170749694470',
    '2026-12-10 04:18:00',
    '快件离开【杭州转运中心】已发往【上海】',
    '2026-12-09 21:05:12 顺丰速运 已收取快件',
  ].join('\n');

  const productLink = {
    href: 'https://detail.tmall.com/item.htm?id=824568629732',
    textContent: '名创优品护颈枕',
    getAttribute: (attr: string) =>
      attr === 'href' ? 'https://detail.tmall.com/item.htm?id=824568629732' : null,
  };

  const sandbox: Record<string, unknown> = {
    URL,
    Date,
    RegExp,
    JSON,
    setTimeout: () => 0,
    clearTimeout: () => {},
    location: {
      href: 'https://wuliu.taobao.com/user/logistics_detail_new.htm?tradeId=22334455667788',
      hostname: 'wuliu.taobao.com',
    },
    document: {
      body: { innerText: rawBodyText },
      documentElement: { innerText: rawBodyText },
      querySelector: (sel: string) => (sel.includes('detail.tmall') ? productLink : null),
      querySelectorAll: (sel: string) => {
        if (sel.includes('detail.tmall')) return [productLink];
        return [];
      },
    },
    window: {},
    globalThis: {},
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;

  vm.runInNewContext(orderSyncCode, sandbox);
  const hooks = (sandbox.globalThis as Record<string, unknown>)
    .__priceLedgerOrderSyncTestHooks as {
    collectOrders: () => {
      platform: string;
      orders: Array<{
        productTitle: string;
        orderId: string;
        trackingNo: string;
        carrierName: string;
        isDetailPage: boolean;
        traces: Array<{ time: string; context: string }>;
        itemUrls: string[];
      }>;
    };
  };

  const res = hooks.collectOrders();
  assert.equal(res.platform, 'taobao');
  assert.equal(res.orders.length, 1);
  const order = res.orders[0];
  assert.equal(order.trackingNo, 'SF5170749694470');
  assert.equal(order.carrierName, '顺丰速运');
  assert.equal(order.orderId, '22334455667788');
  assert.equal(order.isDetailPage, true);
  assert.equal(order.traces.length, 2);
  assert.match(order.traces[0].context, /杭州转运中心/);
  assert.equal(order.itemUrls[0], 'https://detail.tmall.com/item.htm?id=824568629732');
});

test('parseOrderTraceSummary extracts neat columns from noisy order snapshot and falls back for normal courier trace', () => {
  const snapshotRaw =
    '名创优品枕头枕芯乳护胶颈椎助睡眠记忆枕单人宿舍胶成人家用一对 [交易快照] 绒-零压深睡乳胶护颈【48*74cm单只装】深蓝中枕;5-10cm 退货宝 15天价保 假一赔四 极速退款 7天无理由退换 退换加入购物车 ￥46.90 ￥66.90 x1 运输中预计明天送达 实付款￥46.90 含运费:￥0.00 还剩9天22小时自动确认 确认收货 再买一单 查看物流 延长收货 加入购物车 申请开票';

  const parsedSnap = parseOrderTraceSummary(snapshotRaw);
  assert.equal(parsedSnap.isOrderSnapshot, true);
  assert.deepEqual(parsedSnap.columns, [
    { label: '所购规格', value: '绒-零压深睡乳胶护颈【48*74cm单只装】深蓝中枕;5-10cm' },
    { label: '物流进度', value: '运输中 · 预计明天送达' },
    { label: '价保 / 售后', value: '15天价保 · 退货宝 · 7天无理由退换' },
    { label: '自动确认', value: '还剩9天22小时自动确认' },
  ]);

  const joinedValues = parsedSnap.columns.map((c) => c.value).join(' ');
  assert.doesNotMatch(joinedValues, /确认收货|申请开票|加入购物车|\[交易快照\]/);

  const courierTraceRaw = '快件离开【杭州转运中心】已发往【上海】';
  const parsedTrace = parseOrderTraceSummary(courierTraceRaw);
  assert.equal(parsedTrace.isOrderSnapshot, false);
  assert.equal(parsedTrace.columns.length, 0);
  assert.equal(parsedTrace.fallbackText, courierTraceRaw);
});
