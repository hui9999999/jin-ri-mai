import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { Socket } from 'node:net';
import { PassThrough } from 'node:stream';
import type express from 'express';
import { PriceLedgerDB } from '../server/db.js';
import { createApp } from '../server/index.js';
import { createGuideStreamParser } from '../server/services/aiService.js';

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

test('API lifecycle: create group, ingest offer, update coupon, trigger target alert & advice', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Create product group
    const createRes = await inject(app, 'POST', '/api/groups', {
      name: '罗技 MX Master 3S',
      category: '外设键鼠',
      targetPrice: 520,
    });
    assert.equal(createRes.status, 201);
    const created = createRes.json<{ group: { id: string } }>();
    const groupId = created.group.id;

    // 2. Ingest JD offer at 599 with 50 coupon -> net 549
    const ingestRes = await inject(app, 'POST', '/api/ingest', {
      groupId,
      platform: 'jd',
      shopName: '罗技京东自营旗舰店',
      title: '罗技 MX Master 3S 无线蓝牙鼠标',
      url: 'https://item.jd.com/100041234.html',
      listPrice: 599,
      coupon: 50,
    });
    assert.equal(ingestRes.status, 201);
    const ingested = ingestRes.json<{
      offer: { id: string };
      detail: { offers: Array<{ breakdown: { netPrice: number } }> };
    }>();
    assert.equal(ingested.detail.offers[0].breakdown.netPrice, 549);

    // 3. Apply extra subsidy -> drops to 499 (< target 520) -> triggers target_reached alert
    const patchRes = await inject(app, 'PATCH', `/api/offers/${ingested.offer.id}`, {
      subsidy: 50,
    });
    assert.equal(patchRes.status, 200);
    const patched = patchRes.json<{
      alertsCreated: Array<{ type: string; newPrice: number }>;
      detail: { health: { targetReached: boolean }; snapshots: unknown[] };
    }>();
    assert.equal(patched.detail.health.targetReached, true);
    assert.equal(patched.alertsCreated.length, 1);
    assert.equal(patched.alertsCreated[0].type, 'target_reached');
    assert.equal(patched.alertsCreated[0].newPrice, 499);
    assert.equal(patched.detail.snapshots.length, 2);

    // 4. Generate advice (falls back cleanly to local quantitative engine)
    const adviceRes = await inject(app, 'POST', `/api/groups/${groupId}/advice`);
    assert.equal(adviceRes.status, 200);
    const adviceJson = adviceRes.json<{
      advice: { verdict: string; source: string };
    }>();
    assert.equal(adviceJson.advice.verdict, 'buy');
    assert.equal(adviceJson.advice.source, 'local');

    // 5. Verify alerts list and mark read
    const alertsRes = await inject(app, 'GET', '/api/alerts');
    const alertsJson = alertsRes.json<{ unreadCount: number }>();
    assert.equal(alertsJson.unreadCount, 1);

    await inject(app, 'POST', '/api/alerts/read-all');
    const alertsAfter = (await inject(app, 'GET', '/api/alerts')).json<{
      unreadCount: number;
    }>();
    assert.equal(alertsAfter.unreadCount, 0);
  } finally {
    db.close();
  }
});

test('API bookmarklet & settings persistence', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const bmRes = await inject(
      app,
      'GET',
      '/api/bookmarklet?origin=http%3A%2F%2Flocalhost%3A3456'
    );
    assert.equal(bmRes.status, 200);
    const bm = bmRes.json<{ code: string }>();
    assert.ok(bm.code.startsWith('javascript:'));
    assert.ok(bm.code.includes('/?import='));

    const setRes = await inject(app, 'PATCH', '/api/settings', {
      checkIntervalMinutes: 30,
      dropAlertPct: 8,
    });
    assert.equal(setRes.status, 200);
    const setJson = setRes.json<{
      settings: { checkIntervalMinutes: number; dropAlertPct: number };
    }>();
    assert.equal(setJson.settings.checkIntervalMinutes, 30);
    assert.equal(setJson.settings.dropAlertPct, 8);
  } finally {
    db.close();
  }
});

test('API v2: canonicalKey deduplication, snapshot correction, price protection alert, and AI chat', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Ingest a JD link -> created
    const r1 = await inject(app, 'POST', '/api/ingest', {
      groupName: '测试净化器',
      platform: 'jd',
      shopName: '小米京东自营',
      title: '米家空气净化器 4 Pro',
      url: 'https://item.jd.com/100099999.html?cu=true',
      listPrice: 1199,
      promoRules: { govSubsidyRate: 0.15, govSubsidyCap: 2000 },
    });
    assert.equal(r1.status, 201);
    const j1 = r1.json<{ action: string; group: { id: string }; offer: { id: string } }>();
    assert.equal(j1.action, 'created');
    const groupId = j1.group.id;

    // 2. Ingest same JD link with different query params & updated price -> updated (no duplicate offer!)
    const r2 = await inject(app, 'POST', '/api/ingest', {
      groupId,
      platform: 'jd',
      title: '米家空气净化器 4 Pro',
      url: 'https://item.jd.com/100099999.html?utm_campaign=xyz',
      listPrice: 1099,
    });
    assert.equal(r2.status, 200);
    const j2 = r2.json<{
      action: string;
      detail: { offers: Array<{ id: string }>; snapshots: Array<{ id: string; netPrice: number }> };
    }>();
    assert.equal(j2.action, 'updated');
    assert.equal(j2.detail.offers.length, 1);
    assert.equal(j2.detail.snapshots.length, 2);

    // 3. Snapshot edit & delete
    const snapId = j2.detail.snapshots[0].id;
    const patchSnap = await inject(app, 'PATCH', `/api/snapshots/${snapId}`, {
      netPrice: 1050,
    });
    assert.equal(patchSnap.status, 200);
    const delSnap = await inject(app, 'DELETE', `/api/snapshots/${snapId}`);
    assert.equal(delSnap.status, 200);
    const afterDel = delSnap.json<{ detail: { snapshots: unknown[] } }>();
    assert.equal(afterDel.detail.snapshots.length, 1);

    // 4. Enable price protection with purchasedPrice = 1100 while current netPrice < 1000 -> price_protect_claim alert
    const until = new Date(Date.now() + 15 * 86400_000).toISOString();
    const protectRes = await inject(app, 'PATCH', `/api/groups/${groupId}`, {
      status: 'purchased',
      purchasedPrice: 1100,
      purchasedPlatform: 'jd',
      priceProtectUntil: until,
    });
    assert.equal(protectRes.status, 200);
    const alertsRes = await inject(app, 'GET', '/api/alerts');
    const alerts = alertsRes.json<{ alerts: Array<{ type: string }> }>();
    assert.ok(alerts.alerts.some((a) => a.type === 'price_protect_claim'));

    // 5. Multi-turn AI chat (local fallback)
    const chatRes = await inject(app, 'POST', `/api/groups/${groupId}/chat`, {
      question: '现在买还是再等等？',
    });
    assert.equal(chatRes.status, 200);
    const chatJson = chatRes.json<{ messages: Array<{ role: string; content: string }> }>();
    assert.equal(chatJson.messages.length, 2);
    assert.equal(chatJson.messages[0].role, 'user');
    assert.equal(chatJson.messages[1].role, 'assistant');

    // 6. llmVisionModel setting
    const setRes = await inject(app, 'PATCH', '/api/settings', {
      llmVisionModel: 'qwen-vl-max',
    });
    assert.equal(setRes.status, 200);
    assert.equal(
      setRes.json<{ settings: { llmVisionModel: string } }>().settings.llmVisionModel,
      'qwen-vl-max'
    );
  } finally {
    db.close();
  }
});

test('API search history delete & personalized recommendations', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    await inject(app, 'POST', '/api/search/history', {
      keyword: '华硕电脑',
      engine: 'extension',
      resultCount: 54,
    });

    const recRes = await inject(app, 'GET', '/api/search/recommendations');
    assert.equal(recRes.status, 200);
    const recJson = recRes.json<{
      recommendations: Array<{ keyword: string; reason: string }>;
    }>();
    assert.ok(recJson.recommendations.length > 0);
    assert.ok(recJson.recommendations[0].reason.includes('华硕电脑'));

    const histBefore = (await inject(app, 'GET', '/api/search/history')).json<{
      history: Array<{ id: string }>;
    }>();
    assert.equal(histBefore.history.length, 1);

    await inject(app, 'DELETE', `/api/search/history/${histBefore.history[0].id}`);
    const histAfter = (await inject(app, 'GET', '/api/search/history')).json<{
      history: unknown[];
    }>();
    assert.equal(histAfter.history.length, 0);
  } finally {
    db.close();
  }
});

test('API global AI buying & config guide endpoint', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const res = await inject(app, 'POST', '/api/ai/guide', {
      question: '预算5000买轻薄本，不知道买什么配置，16G还是32G？',
    });
    assert.equal(res.status, 200);
    const json = res.json<{
      assistantMsg: { content: string; suggestedKeywords: string[] };
      messages: unknown[];
    }>();
    assert.ok(json.assistantMsg.content.includes('32G'));
    assert.ok(json.assistantMsg.suggestedKeywords.length >= 2);
    assert.equal(json.messages.length, 2);

    const delRes = await inject(app, 'DELETE', '/api/ai/guide/messages');
    assert.equal(delRes.status, 200);
  } finally {
    db.close();
  }
});

test('API group name deduplication and manual mergeGroups', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Ingest two offers with the same groupName "小米充电宝" -> must land in ONE group
    await inject(app, 'POST', '/api/ingest', {
      groupName: '小米充电宝',
      platform: 'jd',
      title: '小米充电宝 10000mAh',
      url: 'https://item.jd.com/111111.html',
      listPrice: 58,
    });
    await inject(app, 'POST', '/api/ingest', {
      groupName: '小米充电宝',
      platform: 'taobao',
      title: '小米自带线充电宝 20000mAh',
      url: 'https://item.taobao.com/item.htm?id=222222',
      listPrice: 41.31,
    });

    const groupsJson = (await inject(app, 'GET', '/api/groups')).json<{
      groups: Array<{ id: string; name: string; offerCount: number }>;
    }>();
    assert.equal(groupsJson.groups.length, 1);
    assert.equal(groupsJson.groups[0].offerCount, 2);

    // 2. Create a differently-named group and merge via POST /api/groups/merge
    const g2 = await inject(app, 'POST', '/api/ingest', {
      groupName: '小米自带线快充移动电源',
      platform: 'pdd',
      title: '小米移动电源 拼多多',
      url: 'https://mobile.yangkeduo.com/goods.html?goods_id=333333',
      listPrice: 39.9,
    });
    const g2Id = g2.json<{ group: { id: string } }>().group.id;

    const mergeRes = await inject(app, 'POST', '/api/groups/merge', {
      sourceGroupId: g2Id,
      targetGroupId: groupsJson.groups[0].id,
    });
    assert.equal(mergeRes.status, 200);
    const merged = mergeRes.json<{
      detail: { offers: unknown[] };
      groups: unknown[];
    }>();
    assert.equal(merged.groups.length, 1);
    assert.equal(merged.detail.offers.length, 3);

    // 3. Test db.mergeSameNameGroups() on legacy duplicate-name rows
    const dupA = db.createGroup({ name: '测试同款' });
    const dupB = db.createGroup({ name: '测试同款' });
    db.createOffer(dupA.id, { platform: 'jd', title: 'A', listPrice: 100 });
    db.createOffer(dupB.id, { platform: 'pdd', title: 'B', listPrice: 90 });
    const countMerged = db.mergeSameNameGroups();
    assert.equal(countMerged, 1);
    assert.equal(db.getGroupDetail(dupA.id)?.offers.length, 2);
  } finally {
    db.close();
  }
});

test('API metadata cleanup fixes legacy dirty shop names and prevents overwriting good titles with garbage', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const grp = db.createGroup({ name: '小米充电宝' });
    const now = new Date().toISOString();
    // Simulate legacy pre-sanitization dirty rows directly in SQLite
    db.db
      .prepare(
        `INSERT INTO platform_offers
         (id, group_id, platform, shop_name, title, url, canonical_key, sku_label, spec_qty, spec_unit,
          list_price, full_reduction, coupon, subsidy, cashback, shipping_fee, promo_rules_json,
          is_official, in_stock, source, last_checked_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, '{}', 0, 1, 'extension', ?, ?, ?)`
      )
      .run(
        'off_dirty_tb',
        grp.id,
        'taobao',
        '芯选数码体验馆4.4描述不符高于同行平均9小时发货平均14小时退款',
        '小米自带线充电宝20000',
        'https://item.taobao.com/item.htm?id=999001',
        'tb:999001',
        '',
        1,
        '件',
        41.31,
        now,
        now,
        now
      );
    db.db
      .prepare(
        `INSERT INTO platform_offers
         (id, group_id, platform, shop_name, title, url, canonical_key, sku_label, spec_qty, spec_unit,
          list_price, full_reduction, coupon, subsidy, cashback, shipping_fee, promo_rules_json,
          is_official, in_stock, source, last_checked_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0, '{}', 0, 1, 'extension', ?, ?, ?)`
      )
      .run(
        'off_dirty_jd',
        grp.id,
        'jd',
        '京东渠道',
        '最小单价计算器',
        'https://item.jd.com/999002.html',
        'jd:999002',
        '',
        1,
        '件',
        58,
        now,
        now,
        now
      );

    const fixed = db.cleanupOfferMetadata();
    assert.equal(fixed, 2);

    const cleanedTb = db.getOfferById('off_dirty_tb');
    const cleanedJd = db.getOfferById('off_dirty_jd');
    assert.equal(cleanedTb?.shopName, '芯选数码体验馆');
    assert.equal(cleanedJd?.title, '小米充电宝');

    // PATCH /api/offers/:id should ignore garbage title updates
    const patchRes = await inject(app, 'PATCH', '/api/offers/off_dirty_tb', {
      title: '最小单价计算器',
      shopName: '芯选数码体验馆4.8描述相符高于同行',
    });
    assert.equal(patchRes.status, 200);
    const patched = patchRes.json<{ offer: { title: string; shopName: string } }>();
    assert.equal(patched.offer.title, '小米自带线充电宝20000');
    assert.equal(patched.offer.shopName, '芯选数码体验馆');
  } finally {
    db.close();
  }
});

test('createGuideStreamParser splits <think>, <!--KEYWORDS:--> and <!--FOLLOWUPS:--> across arbitrary chunk boundaries', () => {
  let thinking = '';
  let content = '';
  const parser = createGuideStreamParser({
    onThinking: (d) => {
      thinking += d;
    },
    onContent: (d) => {
      content += d;
    },
  });

  const chunks = [
    '<thi',
    'nk>第一步：对比',
    '32G 与 16G 差价。</th',
    'ink>\n建议直接选 **32G**。\n<!-',
    '-KEYWORDS:["华硕a豆14 Air 32G","ThinkBook 14+ 32G"]',
    '-->\n<!--FOL',
    'LOWUPS:["16G和32G差价多少值得上？","买这款最容易踩哪些坑？"]',
    '-->',
  ];
  for (const ch of chunks) {
    parser.push(ch);
  }
  const keywords = parser.flush();
  const followUps = parser.getFollowUps();

  assert.equal(thinking, '第一步：对比32G 与 16G 差价。');
  assert.equal(content.trim(), '建议直接选 **32G**。');
  assert.deepEqual(keywords, ['华硕a豆14 Air 32G', 'ThinkBook 14+ 32G']);
  assert.deepEqual(followUps, ['16G和32G差价多少值得上？', '买这款最容易踩哪些坑？']);
});

test('API POST /api/ai/guide/stream emits SSE steps, thinking_delta, content_delta, done and persists history', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const res = await inject(app, 'POST', '/api/ai/guide/stream', {
      question: '想买充电宝，1万还是2万毫安合适？',
    });
    assert.equal(res.status, 200);
    const body = res.text();
    const events = body
      .split(/\r?\n\r?\n/)
      .map((b) => b.trim())
      .filter((b) => b.startsWith('data:'))
      .map((b) => JSON.parse(b.slice(5).trim()) as { type: string; [k: string]: unknown });

    assert.ok(events.some((e) => e.type === 'user_msg'));
    assert.ok(events.some((e) => e.type === 'step'));
    assert.ok(events.some((e) => e.type === 'thinking_delta'));
    assert.ok(events.some((e) => e.type === 'content_delta'));
    const doneEv = events.find((e) => e.type === 'done') as
      | {
          type: 'done';
          message: {
            thinking: string;
            steps: unknown[];
            suggestedKeywords: string[];
            followUpQuestions?: string[];
          };
        }
      | undefined;
    assert.ok(doneEv);
    assert.ok(doneEv.message.thinking.length > 10);
    assert.ok(doneEv.message.steps.length >= 2);
    assert.ok(doneEv.message.suggestedKeywords.length >= 2);
    assert.ok(Array.isArray(doneEv.message.followUpQuestions) && doneEv.message.followUpQuestions.length >= 2);

    const listRes = await inject(app, 'GET', '/api/ai/guide/messages');
    assert.equal(listRes.status, 200);
    const listJson = listRes.json<{
      messages: Array<{
        role: string;
        thinking: string;
        steps: unknown[];
        suggestedKeywords: string[];
        followUpQuestions?: string[];
      }>;
    }>();
    assert.equal(listJson.messages.length, 2);
    assert.ok(listJson.messages[1].thinking.length > 10);
    assert.ok(listJson.messages[1].steps.length >= 2);
    assert.ok(
      Array.isArray(listJson.messages[1].followUpQuestions) &&
        listJson.messages[1].followUpQuestions.length >= 2
    );
  } finally {
    db.close();
  }
});

test('API search cache saves, normalizes keywords, hits within TTL, and expires when stale', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const missRes = await inject(app, 'GET', '/api/search/cache?keyword=%E6%9E%95%E5%A4%B4');
    assert.equal(missRes.status, 200);
    assert.equal(missRes.json<{ hit: boolean }>().hit, false);

    const saveRes = await inject(app, 'POST', '/api/search/cache', {
      keyword: '  Pillow 记忆棉  ',
      engine: 'extension',
      elapsedMs: 3200,
      results: [
        {
          platform: 'jd',
          status: 'ok',
          searchUrl: 'https://search.jd.com/Search?keyword=pillow',
          items: [],
        },
      ],
    });
    assert.equal(saveRes.status, 200);

    const hitRes = await inject(
      app,
      'GET',
      `/api/search/cache?keyword=${encodeURIComponent('pillow 记忆棉')}`
    );
    assert.equal(hitRes.status, 200);
    const hitJson = hitRes.json<{
      hit: boolean;
      cache: { keyword: string; elapsedMs: number; results: unknown[] } | null;
    }>();
    assert.equal(hitJson.hit, true);
    assert.equal(hitJson.cache?.elapsedMs, 3200);
    assert.equal(hitJson.cache?.results.length, 1);

    // Verify TTL expiration check directly
    const oldIso = new Date(Date.now() - 20 * 60 * 1000).toISOString();
    db.db.prepare('UPDATE search_cache SET updated_at = ?').run(oldIso);
    assert.equal(db.getSearchCache('pillow 记忆棉'), null);
  } finally {
    db.close();
  }
});

test('API POST /api/ai/guide/stream accepts imageDataUrl without text and persists imageUrl', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const sampleImg = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const res = await inject(app, 'POST', '/api/ai/guide/stream', {
      question: '',
      imageDataUrl: sampleImg,
    });
    assert.equal(res.status, 200);
    const body = res.text();
    assert.ok(body.includes('"type":"done"'));

    const listRes = await inject(app, 'GET', '/api/ai/guide/messages');
    const listJson = listRes.json<{
      messages: Array<{ role: string; imageUrl?: string | null; content: string }>;
    }>();
    assert.equal(listJson.messages.length, 2);
    assert.equal(listJson.messages[0].imageUrl, sampleImg);
    assert.ok(listJson.messages[1].content.includes('已收到你上传的商品图片'));
  } finally {
    db.close();
  }
});

test('API POST /api/ingest persists skuGroups and skuOptions on create and preserves on deduplicated re-ingest', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const skuGroups = [
      {
        name: '内存容量',
        options: [
          { value: '16GB', selected: true, inStock: true },
          { value: '32GB', selected: false, inStock: true },
        ],
      },
      {
        name: '硬盘容量',
        options: [
          { value: '512GB 固态硬盘', selected: true, inStock: true },
          { value: '1TB 固态硬盘', selected: false, inStock: true },
        ],
      },
    ];
    const skuOptions = [
      { label: '16GB · 512GB 固态硬盘', price: 4560, inStock: true },
    ];

    const res1 = await inject(app, 'POST', '/api/ingest', {
      groupName: '拯救者 Y7000P',
      platform: 'taobao',
      shopName: '联想数码旗舰店',
      title: '联想拯救者 Y7000P 2024',
      url: 'https://item.taobao.com/item.htm?id=88887777',
      skuLabel: '16GB · 512GB 固态硬盘',
      skuGroups,
      skuOptions,
      listPrice: 4560,
      source: 'extension',
    });
    assert.equal(res1.status, 201);
    const json1 = res1.json<{
      action: string;
      offer: { skuGroups?: typeof skuGroups; skuOptions?: typeof skuOptions };
    }>();
    assert.equal(json1.action, 'created');
    assert.equal(json1.offer.skuGroups?.length, 2);
    assert.equal(json1.offer.skuGroups?.[0].options[1].value, '32GB');
    assert.equal(json1.offer.skuOptions?.length, 1);

    // Re-ingest same URL without skuGroups -> existing skuGroups & skuOptions must be preserved
    const res2 = await inject(app, 'POST', '/api/ingest', {
      groupName: '拯救者 Y7000P',
      platform: 'taobao',
      title: '联想拯救者 Y7000P 2024',
      url: 'https://item.taobao.com/item.htm?id=88887777',
      listPrice: 4499,
      source: 'extension',
    });
    assert.equal(res2.status, 200);
    const json2 = res2.json<{
      action: string;
      offer: { listPrice: number; skuGroups?: typeof skuGroups; skuOptions?: typeof skuOptions };
    }>();
    assert.equal(json2.action, 'updated');
    assert.equal(json2.offer.listPrice, 4499);
    assert.equal(json2.offer.skuGroups?.length, 2);
    assert.equal(json2.offer.skuOptions?.length, 1);
  } finally {
    db.close();
  }
});

test('API AI sessions & user memories CRUD, auto-extraction with revoke, and rolling summary', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Multi-session CRUD & message isolation
    const s1Res = await inject(app, 'POST', '/api/ai/sessions', { title: '笔记本讨论' });
    const s2Res = await inject(app, 'POST', '/api/ai/sessions', { title: '吹风机讨论' });
    assert.equal(s1Res.status, 201);
    assert.equal(s2Res.status, 201);
    const s1 = s1Res.json<{ session: { id: string } }>().session;
    const s2 = s2Res.json<{ session: { id: string } }>().session;

    await inject(app, 'PATCH', `/api/ai/sessions/${s1.id}`, {
      pinned: true,
      title: '轻薄本精选',
      boundGroupId: 'grp_test_1',
    });

    const listSess = (await inject(app, 'GET', '/api/ai/sessions')).json<{
      sessions: Array<{ id: string; title: string; pinned: boolean; boundGroupId: string | null }>;
    }>();
    assert.equal(listSess.sessions.length, 2);
    assert.equal(listSess.sessions[0].id, s1.id);
    assert.equal(listSess.sessions[0].title, '轻薄本精选');
    assert.equal(listSess.sessions[0].boundGroupId, 'grp_test_1');

    // 2. Manual user memory CRUD + deduplication
    const m1Res = await inject(app, 'POST', '/api/ai/memories', {
      category: 'platform_member',
      content: '拥有京东 PLUS 会员',
    });
    assert.equal(m1Res.status, 201);
    const m1 = m1Res.json<{ memory: { id: string } }>().memory;

    const mDupRes = await inject(app, 'POST', '/api/ai/memories', {
      category: 'platform_member',
      content: '拥有京东 PLUS 会员',
    });
    assert.equal(mDupRes.json<{ action: string; memories: unknown[] }>().action, 'updated');
    assert.equal(mDupRes.json<{ memories: unknown[] }>().memories.length, 1);

    await inject(app, 'PATCH', `/api/ai/memories/${m1.id}`, { enabled: false });
    const afterToggle = (await inject(app, 'GET', '/api/ai/memories')).json<{
      memories: Array<{ enabled: boolean }>;
    }>();
    assert.equal(afterToggle.memories[0].enabled, false);

    // 3. Auto memory extraction via stream + revoke deletion cleans message reference
    const streamRes = await inject(app, 'POST', '/api/ai/guide/stream', {
      sessionId: s1.id,
      question: '记住我只买京东自营，我有88VIP，想买32G轻薄本推荐哪款？',
    });
    assert.equal(streamRes.status, 200);
    const sseText = streamRes.text();
    assert.ok(sseText.includes('"type":"done"'));
    assert.ok(sseText.includes('"type":"memories_saved"'));

    const allMems = (await inject(app, 'GET', '/api/ai/memories')).json<{
      memories: Array<{ id: string; content: string; source: string }>;
    }>();
    const autoMem = allMems.memories.find(
      (m) => m.source === 'auto' && m.content.includes('88VIP')
    );
    assert.ok(autoMem);

    // Messages isolated to s1, s2 remains empty
    const s1Msgs = (await inject(app, 'GET', `/api/ai/sessions/${s1.id}/messages`)).json<{
      messages: Array<{ savedMemories?: Array<{ id: string }> }>;
    }>();
    const s2Msgs = (await inject(app, 'GET', `/api/ai/sessions/${s2.id}/messages`)).json<{
      messages: unknown[];
    }>();
    assert.equal(s1Msgs.messages.length, 2);
    assert.equal(s2Msgs.messages.length, 0);
    assert.ok(s1Msgs.messages[1].savedMemories?.some((sm) => sm.id === autoMem!.id));

    // Revoke memory deletes from table and cleans savedMemories reference on message
    await inject(app, 'DELETE', `/api/ai/memories/${autoMem!.id}`);
    const s1MsgsAfterRevoke = (
      await inject(app, 'GET', `/api/ai/sessions/${s1.id}/messages`)
    ).json<{
      messages: Array<{ savedMemories?: Array<{ id: string }> }>;
    }>();
    assert.ok(!s1MsgsAfterRevoke.messages[1].savedMemories?.some((sm) => sm.id === autoMem!.id));

    // 4. Rolling summary compression when unsummarized messages reach >= 10 in s2
    for (let turn = 0; turn < 5; turn++) {
      await inject(app, 'POST', '/api/ai/guide/stream', {
        sessionId: s2.id,
        question: `第${turn + 1}轮对比：预算400以内徕芬和追觅吹风机怎么选？`,
      });
    }
    const s2Updated = (await inject(app, 'GET', `/api/ai/sessions/${s2.id}/messages`)).json<{
      session: { summary: string; summaryUptoMsgId: string | null };
      messages: unknown[];
    }>();
    assert.equal(s2Updated.messages.length, 10);
    assert.ok(s2Updated.session.summary.length > 0);
    assert.ok(s2Updated.session.summaryUptoMsgId);

    // Delete s2 session
    await inject(app, 'DELETE', `/api/ai/sessions/${s2.id}`);
    const sessLeft = (await inject(app, 'GET', '/api/ai/sessions')).json<{
      sessions: Array<{ id: string }>;
    }>();
    assert.ok(!sessLeft.sessions.some((s) => s.id === s2.id));
  } finally {
    db.close();
  }
});

test('API passive-sync updates watched items safely and leaves untracked items uncreated', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Seed one watched item via /api/ingest with source: 'passive'
    const seedRes = await inject(app, 'POST', '/api/ingest', {
      groupName: '小米充电宝 20000mAh',
      targetPrice: 120,
      platform: 'jd',
      shopName: '小米京东自营旗舰店',
      title: '小米移动电源 20000mAh 自带线',
      url: 'https://item.jd.com/1000123456.html?cu=true&utm_source=test',
      listPrice: 149,
      source: 'passive',
    });
    assert.equal(seedRes.status, 201);

    // 2. Untracked URL returns matched:false + recentGroups, without creating any group/offer
    const untrackedRes = await inject(app, 'POST', '/api/passive-sync', {
      platform: 'taobao',
      url: 'https://item.taobao.com/item.htm?id=888777666',
      title: '未关注测试商品',
      price: 99,
    });
    assert.equal(untrackedRes.status, 200);
    const untracked = untrackedRes.json<{
      matched: boolean;
      action: string;
      recentGroups: Array<{ id: string; name: string }>;
    }>();
    assert.equal(untracked.matched, false);
    assert.equal(untracked.action, 'untracked');
    assert.equal(untracked.recentGroups.length, 1);

    // Verify group count is still 1
    const groupsAfterUntracked = (await inject(app, 'GET', '/api/groups')).json<{
      groups: unknown[];
    }>();
    assert.equal(groupsAfterUntracked.groups.length, 1);

    // 3. Watched URL with different tracking query params matches canonicalKey,
    // updates price + skuGroups, preserves good title against garbage, and triggers alert
    const matchedRes = await inject(app, 'POST', '/api/passive-sync', {
      platform: 'jd',
      url: 'https://item.jd.com/1000123456.html?bbtf=other',
      title: '最小单价计算器',
      shopName: '小米京东自营旗舰店 4.9好评率高于同行',
      price: 115,
      skuLabel: '深空灰 · 20000mAh',
      skuGroups: [
        {
          name: '颜色分类',
          options: [
            { value: '深空灰', selected: true },
            { value: '浅咖色', selected: false },
          ],
        },
      ],
    });
    assert.equal(matchedRes.status, 200);
    const matched = matchedRes.json<{
      matched: boolean;
      action: string;
      oldNetPrice: number;
      newNetPrice: number;
      priceDiff: number;
      alertsCreated: Array<{ type: string }>;
    }>();
    assert.equal(matched.matched, true);
    assert.equal(matched.action, 'updated');
    assert.equal(matched.oldNetPrice, 149);
    assert.equal(matched.newNetPrice, 115);
    assert.equal(matched.priceDiff, -34);
    assert.ok(matched.alertsCreated.length >= 1);

    // Verify offer kept clean title/shop and updated skuGroups
    const groupDetail = (
      await inject(app, 'GET', `/api/groups/${untracked.recentGroups[0].id}`)
    ).json<{
      offers: Array<{
        title: string;
        shopName: string;
        listPrice: number;
        skuLabel: string;
        skuGroups?: Array<{ name: string }>;
      }>;
    }>();
    assert.equal(groupDetail.offers[0].title, '小米移动电源 20000mAh 自带线');
    assert.equal(groupDetail.offers[0].shopName, '小米京东自营旗舰店');
    assert.equal(groupDetail.offers[0].listPrice, 115);
    assert.equal(groupDetail.offers[0].skuLabel, '深空灰 · 20000mAh');
    assert.equal(groupDetail.offers[0].skuGroups?.[0]?.name, '颜色分类');
  } finally {
    db.close();
  }
});

test('API persists imageUrl on platform_offers and backfills product_groups.image_url', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Create empty group without imageUrl
    const grpRes = await inject(app, 'POST', '/api/groups', { name: '追觅吹风机' });
    const grpId = grpRes.json<{ group: { id: string } }>().group.id;

    // 2. Ingest first offer with imageUrl -> backfills group.imageUrl + saves offer.imageUrl
    const ingestRes = await inject(app, 'POST', '/api/ingest', {
      groupId: grpId,
      platform: 'jd',
      title: '追觅高速吹风机 G20',
      url: 'https://item.jd.com/100999888.html',
      listPrice: 349,
      imageUrl: 'https://img10.360buyimg.com/n1/g20.jpg',
    });
    assert.equal(ingestRes.status, 201);

    // 3. Ingest second offer with its own imageUrl
    await inject(app, 'POST', '/api/ingest', {
      groupId: grpId,
      platform: 'taobao',
      title: '追觅韶光 G20 官方旗舰店',
      url: 'https://item.taobao.com/item.htm?id=555666777',
      listPrice: 359,
      imageUrl: 'https://img.alicdn.com/g20_tb.jpg',
    });

    // 4. Update second offer's imageUrl via passive-sync
    await inject(app, 'POST', '/api/passive-sync', {
      platform: 'taobao',
      url: 'https://item.taobao.com/item.htm?id=555666777&spm=a21',
      price: 339,
      imageUrl: 'https://img.alicdn.com/g20_tb_new.jpg',
    });

    const listJson = (await inject(app, 'GET', '/api/groups')).json<{
      groups: Array<{ id: string; imageUrl: string }>;
    }>();
    assert.equal(listJson.groups[0].imageUrl, 'https://img10.360buyimg.com/n1/g20.jpg');

    const detailJson = (await inject(app, 'GET', `/api/groups/${grpId}`)).json<{
      group: { imageUrl: string };
      offers: Array<{ platform: string; imageUrl?: string }>;
    }>();
    assert.equal(detailJson.group.imageUrl, 'https://img10.360buyimg.com/n1/g20.jpg');
    const jdOffer = detailJson.offers.find((o) => o.platform === 'jd');
    const tbOffer = detailJson.offers.find((o) => o.platform === 'taobao');
    assert.equal(jdOffer?.imageUrl, 'https://img10.360buyimg.com/n1/g20.jpg');
    assert.equal(tbOffer?.imageUrl, 'https://img.alicdn.com/g20_tb_new.jpg');
  } finally {
    db.close();
  }
});

test('API full backup export/import (replace & merge), /api/offers/index, long notes and archive', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    // 1. Seed group, offer, secret settings, memory, and long notes + archive status
    const ingestRes = await inject(app, 'POST', '/api/ingest', {
      groupName: '索尼降噪耳机 XM5',
      platform: 'jd',
      shopName: '索尼京东自营',
      title: 'Sony WH-1000XM5',
      url: 'https://item.jd.com/100555666.html',
      listPrice: 1899,
      imageUrl: 'https://img10.360buyimg.com/xm5.jpg',
    });
    assert.equal(ingestRes.status, 201);
    const grpId = ingestRes.json<{ group: { id: string } }>().group.id;

    const longNote = '选购要点：' + '测试笔记内容'.repeat(420); // > 2500 chars
    const patchNoteRes = await inject(app, 'PATCH', `/api/groups/${grpId}`, {
      notes: longNote,
    });
    assert.equal(patchNoteRes.status, 200);
    assert.equal(
      patchNoteRes.json<{ group: { notes: string } }>().group.notes,
      longNote
    );

    await inject(app, 'PATCH', '/api/settings', {
      llmApiKey: 'sk-secret-key-123',
      webSearchApiKey: 'tavily-secret-456',
    });

    await inject(app, 'POST', '/api/ai/memories', {
      category: 'platform_member',
      content: '有88VIP',
    });

    // 2. Check /api/offers/index returns canonicalKey & netPrice for active groups
    const idxRes = await inject(app, 'GET', '/api/offers/index');
    assert.equal(idxRes.status, 200);
    const idxItems = idxRes.json<{
      items: Array<{ canonicalKey: string; groupId: string; netPrice: number }>;
    }>().items;
    assert.equal(idxItems.length, 1);
    assert.equal(idxItems[0].canonicalKey, 'jd:100555666');
    assert.equal(idxItems[0].netPrice, 1899);

    // 3. Archiving hides group from active offer index
    await inject(app, 'PATCH', `/api/groups/${grpId}`, { status: 'archived' });
    const idxAfterArchive = await inject(app, 'GET', '/api/offers/index');
    assert.equal(idxAfterArchive.json<{ items: unknown[] }>().items.length, 0);

    // Restore back to watching before export
    await inject(app, 'PATCH', `/api/groups/${grpId}`, { status: 'watching' });

    // 4. Export without secrets strips API keys, export with secrets preserves them
    const redactedRes = await inject(app, 'GET', '/api/backup/export?includeSecrets=0');
    assert.equal(redactedRes.status, 200);
    const redactedSettings = redactedRes.json<{
      tables: { settings: Array<{ key: string; value: string }> };
    }>().tables.settings;
    assert.equal(redactedSettings.find((s) => s.key === 'llmApiKey')?.value, '');
    assert.equal(redactedSettings.find((s) => s.key === 'webSearchApiKey')?.value, '');

    const fullBackupRes = await inject(app, 'GET', '/api/backup/export?includeSecrets=1');
    const fullBackup = fullBackupRes.json<{
      version: number;
      tables: { product_groups: unknown[]; user_memories: unknown[] };
    }>();
    assert.equal(fullBackup.version, 1);
    assert.equal(fullBackup.tables.product_groups.length, 1);
    assert.equal(fullBackup.tables.user_memories.length, 1);

    // 5. Clear all data, then restore via replace mode
    await inject(app, 'POST', '/api/demo/clear', { confirm: 'PL_CONFIRM' });
    assert.equal(
      (await inject(app, 'GET', '/api/groups')).json<{ groups: unknown[] }>().groups.length,
      0
    );

    const restoreReplaceRes = await inject(app, 'POST', '/api/backup/import', {
      mode: 'replace',
      confirm: 'PL_CONFIRM',
      backup: fullBackup,
    });
    assert.equal(restoreReplaceRes.status, 200);
    assert.equal(
      restoreReplaceRes.json<{ counts: { groups: number; memories: number } }>().counts.groups,
      1
    );

    // 6. Add another group, then import in merge mode -> both groups coexist
    await inject(app, 'POST', '/api/groups', { name: '新增独立商品' });
    const restoreMergeRes = await inject(app, 'POST', '/api/backup/import', {
      mode: 'merge',
      confirm: 'PL_CONFIRM',
      backup: fullBackup,
    });
    assert.equal(restoreMergeRes.status, 200);
    assert.equal(
      (await inject(app, 'GET', '/api/groups')).json<{ groups: unknown[] }>().groups.length,
      2
    );
  } finally {
    db.close();
  }
});

test('API alerts support single delete and bulk clear (read/all)', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const grpRes = await inject(app, 'POST', '/api/groups', { name: '枕头测试组' });
    const groupId = grpRes.json<{ detail: { group: { id: string } } }>().detail.group.id;

    const a1 = db.createAlert({
      groupId,
      groupName: '枕头测试组',
      offerId: 'off_1',
      platform: 'pdd',
      type: 'target_reached',
      title: '已达目标价',
      message: 'msg 1',
      oldPrice: 24.9,
      newPrice: 2,
      isRead: true,
    });
    const a2 = db.createAlert({
      groupId,
      groupName: '枕头测试组',
      offerId: 'off_2',
      platform: 'jd',
      type: 'price_drop',
      title: '降价提醒',
      message: 'msg 2',
      oldPrice: 50,
      newPrice: 39,
      isRead: false,
    });
    const a3 = db.createAlert({
      groupId,
      groupName: '枕头测试组',
      offerId: 'off_3',
      platform: 'taobao',
      type: 'price_drop',
      title: '降价提醒2',
      message: 'msg 3',
      oldPrice: 60,
      newPrice: 45,
      isRead: true,
    });

    // Single delete removes a1
    const delSingle = await inject(app, 'DELETE', `/api/alerts/${a1.id}`);
    assert.equal(delSingle.status, 200);
    assert.equal(delSingle.json<{ deleted: boolean }>().deleted, true);

    let listAfterSingle = (await inject(app, 'GET', '/api/alerts')).json<{
      alerts: Array<{ id: string }>;
      unreadCount: number;
    }>();
    assert.equal(listAfterSingle.alerts.length, 2);
    assert.equal(listAfterSingle.unreadCount, 1);

    // Clear read removes a3, keeps unread a2
    const clearRead = await inject(app, 'DELETE', '/api/alerts?mode=read');
    assert.equal(clearRead.status, 200);
    assert.equal(clearRead.json<{ deletedCount: number }>().deletedCount, 1);

    const listAfterRead = (await inject(app, 'GET', '/api/alerts')).json<{
      alerts: Array<{ id: string }>;
    }>();
    assert.equal(listAfterRead.alerts.length, 1);
    assert.equal(listAfterRead.alerts[0].id, a2.id);

    // Clear all removes remaining alerts
    const clearAll = await inject(app, 'DELETE', '/api/alerts?mode=all');
    assert.equal(clearAll.status, 200);
    assert.equal(clearAll.json<{ deletedCount: number }>().deletedCount, 1);

    const finalList = (await inject(app, 'GET', '/api/alerts')).json<{
      alerts: unknown[];
      unreadCount: number;
    }>();
    assert.equal(finalList.alerts.length, 0);
    assert.equal(finalList.unreadCount, 0);
  } finally {
    db.close();
  }
});

test('API passive-sync blocks SKU mismatch/unbound overwrites and supports switch_sku and add_variant', async () => {
  const db = new PriceLedgerDB(':memory:');
  const app = createApp(db, { authToken: null });

  try {
    const skuGroups = [
      {
        name: '规格',
        options: [
          { value: '48*74cm单只装', selected: true },
          { value: '48*74cm一对装', selected: false },
        ],
      },
      {
        name: '高度',
        options: [
          { value: '浅蓝中枕', selected: true },
          { value: '浅蓝高枕', selected: false },
        ],
      },
    ];

    // 1. Seed a Tmall offer locked to single pillow ¥46
    const ingestRes = await inject(app, 'POST', '/api/ingest', {
      groupName: '名创优品枕头',
      platform: 'tmall',
      shopName: 'MINISO名创优品家纺旗舰店',
      title: '名创优品枕头枕芯乳胶记忆枕',
      url: 'https://detail.tmall.com/item.htm?id=824568629732',
      skuLabel: '48*74cm单只装 · 浅蓝中枕',
      skuGroups,
      listPrice: 46,
      source: 'manual',
    });
    assert.equal(ingestRes.status, 201);
    const { group, offer: singleOffer } = ingestRes.json<{
      group: { id: string };
      offer: { id: string };
    }>();

    // 2. Passive sync with DIFFERENT SKU ¥125.6 -> blocked as sku_mismatch; offer stays at ¥46
    const mismatchRes = await inject(app, 'POST', '/api/passive-sync', {
      platform: 'tmall',
      url: 'https://detail.tmall.com/item.htm?id=824568629732&skuId=999000111',
      title: '名创优品枕头枕芯乳胶记忆枕',
      price: 125.6,
      skuLabel: '48*74cm一对装 · 浅蓝高枕',
      skuGroups,
    });
    assert.equal(mismatchRes.status, 200);
    const mismatchBody = mismatchRes.json<{
      matched: boolean;
      action: string;
      trackedSkuLabel: string;
      trackedPrice: number;
      offerId: string;
    }>();
    assert.equal(mismatchBody.matched, false);
    assert.equal(mismatchBody.action, 'sku_mismatch');
    assert.equal(mismatchBody.trackedSkuLabel, '48*74cm单只装 · 浅蓝中枕');
    assert.equal(mismatchBody.trackedPrice, 46);
    assert.equal(db.getOfferById(singleOffer.id)?.listPrice, 46);

    // 3. mode: 'add_variant' saves the ¥125.6 pair pillow as a second offer in the same group
    const addVariantRes = await inject(app, 'POST', '/api/passive-sync', {
      mode: 'add_variant',
      targetGroupId: group.id,
      platform: 'tmall',
      url: 'https://detail.tmall.com/item.htm?id=824568629732&skuId=999000111',
      title: '名创优品枕头枕芯乳胶记忆枕',
      price: 125.6,
      skuLabel: '48*74cm一对装 · 浅蓝高枕',
      skuGroups,
    });
    assert.equal(addVariantRes.status, 201);
    const addVariantBody = addVariantRes.json<{
      matched: boolean;
      action: string;
      offerId: string;
    }>();
    assert.equal(addVariantBody.matched, true);
    assert.equal(addVariantBody.action, 'created_variant');

    const groupDetailAfterAdd = db.getGroupDetail(group.id)!;
    assert.equal(groupDetailAfterAdd.offers.length, 2);

    // 4. Subsequent auto passive-sync for 一对装 ¥119 updates ONLY the 一对装 offer, keeping 单只装 at ¥46
    const updatePairRes = await inject(app, 'POST', '/api/passive-sync', {
      platform: 'tmall',
      url: 'https://detail.tmall.com/item.htm?id=824568629732&skuId=999000111',
      title: '名创优品枕头枕芯乳胶记忆枕',
      price: 119,
      skuLabel: '48*74cm一对装 · 浅蓝高枕',
      skuGroups,
    });
    assert.equal(updatePairRes.status, 200);
    assert.equal(updatePairRes.json<{ offerId: string }>().offerId, addVariantBody.offerId);
    assert.equal(db.getOfferById(addVariantBody.offerId)?.listPrice, 119);
    assert.equal(db.getOfferById(singleOffer.id)?.listPrice, 46);

    // 5. mode: 'switch_sku' switches singleOffer to a new variant cleanly
    const switchRes = await inject(app, 'POST', '/api/passive-sync', {
      mode: 'switch_sku',
      targetOfferId: singleOffer.id,
      platform: 'tmall',
      url: 'https://detail.tmall.com/item.htm?id=824568629732&skuId=888000222',
      title: '名创优品枕头枕芯乳胶记忆枕',
      price: 42,
      skuLabel: '48*74cm单只装 · 浅蓝低枕',
      skuGroups,
    });
    assert.equal(switchRes.status, 200);
    assert.equal(switchRes.json<{ action: string }>().action, 'switched');
    assert.equal(db.getOfferById(singleOffer.id)?.skuLabel, '48*74cm单只装 · 浅蓝低枕');
    assert.equal(db.getOfferById(singleOffer.id)?.listPrice, 42);

    // 6. Unbound offer on multi-SKU page triggers sku_unbound without auto-overwrite (Option 1A)
    const unboundIngest = await inject(app, 'POST', '/api/ingest', {
      groupName: '未绑定型号组',
      platform: 'tmall',
      shopName: '测试旗舰店',
      title: '测试多规格商品',
      url: 'https://detail.tmall.com/item.htm?id=777666555',
      skuLabel: '',
      listPrice: 88,
    });
    const unboundOfferId = unboundIngest.json<{ offer: { id: string } }>().offer.id;

    const unboundPassive = await inject(app, 'POST', '/api/passive-sync', {
      platform: 'tmall',
      url: 'https://detail.tmall.com/item.htm?id=777666555&skuId=111222333',
      title: '测试多规格商品',
      price: 199,
      skuLabel: '礼盒装',
      skuGroups,
    });
    assert.equal(unboundPassive.status, 200);
    assert.equal(unboundPassive.json<{ matched: boolean }>().matched, false);
    assert.equal(unboundPassive.json<{ action: string }>().action, 'sku_unbound');
    assert.equal(db.getOfferById(unboundOfferId)?.listPrice, 88);
  } finally {
    db.close();
  }
});

test('importBackup replace preserves existing API secrets when backup is masked, and mergeGroupInto preserves shipment and ai_sessions', () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    db.updateSettings({
      llmApiKey: 'sk-keep-llm',
      webSearchApiKey: 'sk-keep-search',
      logisticsApiKey: 'sk-keep-logistics',
      userCity: '上海',
    });

    const sanitizedBackup = db.exportBackup(false);
    // Change userCity in backup and verify replace keeps existing secrets
    sanitizedBackup.tables.settings = sanitizedBackup.tables.settings.map((row) =>
      row.key === 'userCity' ? { ...row, value: '杭州' } : row
    );
    db.importBackup(sanitizedBackup, 'replace');

    const afterImport = db.getSettings();
    assert.equal(afterImport.userCity, '杭州');
    assert.equal(afterImport.llmApiKey, 'sk-keep-llm');
    assert.equal(afterImport.webSearchApiKey, 'sk-keep-search');
    assert.equal(afterImport.logisticsApiKey, 'sk-keep-logistics');

    // mergeGroupInto preserves shipment from source when target has none, and repoints ai_sessions
    const src = db.createGroup({ name: '源商品组' });
    const dst = db.createGroup({ name: '目标商品组' });
    db.upsertShipment(src.id, {
      platform: 'jd',
      trackingNo: 'JD0011223344',
      carrierCode: 'jd',
      carrierName: '京东物流',
      status: 'in_transit',
    });
    const sess = db.createAiSession({ title: '源会话', boundGroupId: src.id });

    db.mergeGroupInto(src.id, dst.id);

    const movedShipment = db.getShipmentByGroupId(dst.id);
    assert.ok(movedShipment, '源组的物流记录应迁移到目标组');
    assert.equal(movedShipment.trackingNo, 'JD0011223344');

    const movedSession = db.getAiSession(sess.id);
    assert.equal(movedSession?.boundGroupId, dst.id);
  } finally {
    db.close();
  }
});
