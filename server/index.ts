import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { z } from 'zod';
import {
  canonicalOfferKey,
  extractModelVariantFromText,
  extractSpecFromText,
  isGarbageProductTitle,
  parseShareTextOrUrl,
  sanitizeProductTitle,
  sanitizeShopName,
} from '../shared/parser.js';
import { buildSearchRecommendations } from '../shared/recommendations.js';
import { calculateNetPrice } from '../shared/pricing.js';
import {
  evaluatePassiveSkuMatch,
  isGenericSkuLabel,
  isSameSku,
} from '../shared/skuMatch.js';
import {
  inferLogisticsStatusFromText,
  isDetailOrderUrl,
  isSamePlatformFamily,
  matchOrderToGroup,
  type OrderMatchCandidate,
} from '../shared/logistics.js';
import type { AlertRecord, Platform, UserMemory } from '../shared/types.js';
import { fetchDirectUrlMetadata } from './adapters/directUrl.js';
import { searchSmzdmDeals } from './adapters/smzdm.js';
import { searchLiveWeb } from './adapters/webSearch.js';
import { buildBookmarkletCode } from './bookmarklet.js';
import { PriceLedgerDB } from './db.js';
import {
  dispatchLogisticsAlerts,
  syncGroupShipmentAndNotify,
} from './services/logisticsService.js';
import {
  detectCityByIp,
  fetchWeatherByCity,
} from './services/weatherService.js';
import {
  askGlobalBuyingGuide,
  chatWithAdvisor,
  extractUserMemoriesFromTurn,
  fetchAvailableModels,
  generateShoppingAdvice,
  parseScreenshotWithAi,
  streamGlobalBuyingGuide,
  summarizeSessionMessages,
  testLlmConnection,
} from './services/aiService.js';
import {
  checkGroupPrices,
  evaluatePriceAlerts,
} from './services/monitor.js';
import { dispatchWebhook } from './services/notifier.js';
import { checkForUpdate } from './services/updateService.js';
import {
  AUTH_COOKIE,
  DESTRUCTIVE_CONFIRM,
  SECRET_KEYS,
  assertSafeExternalUrl,
  installSecurity,
  isMaskedSecret,
  maskSecret,
  resolveSecurity,
  rotateAuthToken,
  type CreateAppOptions,
} from './security.js';

const PlatformEnum = z.enum(['jd', 'tmall', 'taobao', 'pdd', 'other']);

const PromoRulesSchema = z
  .object({
    everyFullThreshold: z.number().nonnegative().optional(),
    everyFullMinus: z.number().nonnegative().optional(),
    allowCoudanProrate: z.boolean().optional(),
    memberDiscountRate: z.number().positive().max(1).optional(),
    govSubsidyRate: z.number().nonnegative().max(1).optional(),
    govSubsidyCap: z.number().nonnegative().optional(),
    bundleBuyQty: z.number().int().positive().optional(),
    bundleFreeQty: z.number().int().nonnegative().optional(),
    bundleDiscountRate: z.number().positive().max(1).optional(),
    giftValueDeduction: z.number().nonnegative().optional(),
  })
  .optional();

const CreateGroupSchema = z.object({
  name: z.string().min(1).max(160),
  category: z.string().max(60).optional(),
  targetPrice: z.number().positive().nullable().optional(),
  specSummary: z.string().max(300).optional(),
  notes: z.string().max(8000).optional(),
  imageUrl: z.string().max(1000).optional(),
  status: z.enum(['watching', 'purchased', 'archived']).optional(),
  purchasedPrice: z.number().positive().nullable().optional(),
  purchasedPlatform: PlatformEnum.nullable().optional(),
  purchasedAt: z.string().nullable().optional(),
  priceProtectUntil: z.string().nullable().optional(),
  reviewExcerpt: z.string().max(5000).optional(),
});

const UpdateGroupSchema = CreateGroupSchema.partial();

const OfferSourceEnum = z.enum([
  'manual',
  'bookmarklet',
  'extension',
  'playwright',
  'passive',
  'screenshot',
  'smzdm',
  'url',
  'seed',
]);

const OfferSkuOptionSchema = z.object({
  label: z.string().min(1).max(160),
  price: z.number().nonnegative().nullable().optional(),
  inStock: z.boolean().optional(),
  skuId: z.string().max(80).optional(),
});

const OfferSkuGroupOptionSchema = z.object({
  value: z.string().min(1).max(160),
  selected: z.boolean().optional(),
  inStock: z.boolean().optional(),
  skuId: z.string().max(80).optional(),
});

const OfferSkuGroupSchema = z.object({
  name: z.string().min(1).max(80),
  options: z.array(OfferSkuGroupOptionSchema).max(60),
});

const OfferBodySchema = z.object({
  platform: PlatformEnum.default('other'),
  shopName: z.string().max(120).optional(),
  title: z.string().min(1).max(300),
  url: z.string().max(2000).optional(),
  skuLabel: z.string().max(120).optional(),
  skuOptions: z.array(OfferSkuOptionSchema).max(60).optional(),
  skuGroups: z.array(OfferSkuGroupSchema).max(10).optional(),
  specQty: z.number().positive().optional(),
  specUnit: z.string().max(20).optional(),
  listPrice: z.number().nonnegative(),
  fullReduction: z.number().nonnegative().optional(),
  coupon: z.number().nonnegative().optional(),
  subsidy: z.number().nonnegative().optional(),
  cashback: z.number().nonnegative().optional(),
  shippingFee: z.number().nonnegative().optional(),
  promoRules: PromoRulesSchema,
  isOfficial: z.boolean().optional(),
  inStock: z.boolean().optional(),
  imageUrl: z.string().max(1000).optional(),
  source: OfferSourceEnum.optional(),
});

const UpdateOfferSchema = OfferBodySchema.partial();

const IngestSchema = z.object({
  groupId: z.string().optional(),
  groupName: z.string().optional(),
  targetPrice: z.number().positive().nullable().optional(),
  platform: PlatformEnum.optional(),
  shopName: z.string().optional(),
  title: z.string().min(1),
  url: z.string().optional(),
  skuLabel: z.string().optional(),
  skuOptions: z.array(OfferSkuOptionSchema).max(60).optional(),
  skuGroups: z.array(OfferSkuGroupSchema).max(10).optional(),
  specQty: z.number().positive().nullable().optional(),
  specUnit: z.string().nullable().optional(),
  price: z.number().nonnegative().nullable().optional(),
  listPrice: z.number().nonnegative().optional(),
  fullReduction: z.number().nonnegative().optional(),
  coupon: z.number().nonnegative().optional(),
  subsidy: z.number().nonnegative().optional(),
  cashback: z.number().nonnegative().optional(),
  shippingFee: z.number().nonnegative().optional(),
  promoRules: PromoRulesSchema,
  isOfficial: z.boolean().optional(),
  imageUrl: z.string().optional(),
  source: OfferSourceEnum.optional(),
});

const PassiveSyncSchema = z.object({
  mode: z.enum(['auto', 'switch_sku', 'add_variant']).optional(),
  targetOfferId: z.string().max(120).optional(),
  targetGroupId: z.string().max(120).optional(),
  platform: PlatformEnum.optional(),
  url: z.string().min(1).max(2000),
  title: z.string().max(300).optional(),
  price: z.number().nonnegative().nullable().optional(),
  listPrice: z.number().nonnegative().nullable().optional(),
  shopName: z.string().max(120).optional(),
  skuLabel: z.string().max(120).optional(),
  skuOptions: z.array(OfferSkuOptionSchema).max(60).optional(),
  skuGroups: z.array(OfferSkuGroupSchema).max(10).optional(),
  imageUrl: z.string().max(1000).optional(),
  isOfficial: z.boolean().optional(),
});

const SettingsPatchSchema = z.object({
  llmBaseUrl: z.string().max(500).optional(),
  llmApiKey: z.string().max(500).optional(),
  llmModel: z.string().max(160).optional(),
  llmVisionModel: z.string().max(160).optional(),
  webSearchProvider: z.enum(['auto', 'deepseek', 'bing', 'tavily', 'bocha', 'serper']).optional(),
  webSearchApiKey: z.string().max(300).optional(),
  webhookUrl: z.string().max(1000).optional(),
  webhookType: z.enum(['feishu', 'wecom', 'dingtalk', 'bark', 'custom']).optional(),
  checkIntervalMinutes: z.number().int().min(5).max(1440).optional(),
  dropAlertPct: z.number().min(1).max(90).optional(),
  logisticsProvider: z.enum(['auto', 'kuaidi100', 'kdniao']).optional(),
  logisticsApiKey: z.string().max(300).optional(),
  logisticsCustomerId: z.string().max(300).optional(),
  logisticsStalledHours: z.number().int().min(6).max(336).optional(),
  userCity: z.string().max(40).optional(),
  enableWeatherContext: z.boolean().optional(),
});

const LogisticsStatusEnum = z.enum([
  'pending_ship',
  'in_transit',
  'out_for_delivery',
  'delivered',
  'exception',
]);

const UpsertShipmentSchema = z.object({
  platform: PlatformEnum.optional(),
  orderId: z.string().max(120).optional(),
  trackingNo: z.string().max(120).optional(),
  carrierCode: z.string().max(60).optional(),
  carrierName: z.string().max(80).optional(),
  phoneLast4: z.string().max(10).optional(),
  orderUrl: z.string().max(1000).optional(),
  status: LogisticsStatusEnum.optional(),
  latestTrace: z.string().max(500).optional(),
  latestTraceAt: z.string().nullable().optional(),
  traces: z
    .array(
      z.object({
        time: z.string().max(80),
        context: z.string().max(500),
        location: z.string().max(120).optional(),
      })
    )
    .max(80)
    .optional(),
  source: z.enum(['manual', 'api', 'extension']).optional(),
});

const PassiveLogisticsSyncSchema = z.object({
  platform: PlatformEnum.default('other'),
  orders: z
    .array(
      z.object({
        productTitle: z.string().max(300).optional().default(''),
        orderId: z.string().max(120).optional(),
        trackingNo: z.string().max(120).optional(),
        carrierName: z.string().max(80).optional(),
        statusText: z.string().max(200).optional(),
        latestTrace: z.string().max(500).optional(),
        orderUrl: z.string().max(1000).optional(),
        itemUrls: z.array(z.string().max(1000)).max(10).optional(),
        traces: z
          .array(
            z.object({
              time: z.string().max(80),
              context: z.string().max(500),
              location: z.string().max(120).optional(),
            })
          )
          .max(60)
          .optional(),
        latestTraceAt: z.string().max(80).optional(),
        isDetailPage: z.boolean().optional(),
      })
    )
    .max(40),
});

const UserMemoryCategoryEnum = z.enum([
  'platform_member',
  'budget_style',
  'brand_pref',
  'hardware_spec',
  'general',
]);

const CreateMemorySchema = z.object({
  category: UserMemoryCategoryEnum.default('general'),
  content: z.string().min(1).max(120),
  enabled: z.boolean().optional(),
});

const UpdateMemorySchema = CreateMemorySchema.partial();

const CreateSessionSchema = z.object({
  title: z.string().max(60).optional(),
  boundGroupId: z.string().nullable().optional(),
});

const UpdateSessionSchema = z.object({
  title: z.string().min(1).max(60).optional(),
  boundGroupId: z.string().nullable().optional(),
  pinned: z.boolean().optional(),
});

function requireDestructiveConfirm(body: unknown): boolean {
  return (
    (body as Record<string, unknown> | null)?.confirm === DESTRUCTIVE_CONFIRM
  );
}

function isLocalOllamaUrl(raw: string): boolean {
  try {
    const u = new URL(raw.trim());
    const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
    return (
      (h === 'localhost' || h === '127.0.0.1' || h === '::1') &&
      u.port === '11434'
    );
  } catch {
    return false;
  }
}

/** 测试连通类端点统一解析凭证：禁止「自定义地址 + 库中旧 Key」混用 */
function resolveLlmTestCredential(
  current: { llmBaseUrl: string; llmApiKey: string },
  body: unknown,
  enabled: boolean
): { ok: true; baseUrl: string; apiKey: string } | { ok: false; error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const baseUrl =
    typeof b.llmBaseUrl === 'string' ? b.llmBaseUrl : current.llmBaseUrl;
  const rawKey = typeof b.llmApiKey === 'string' ? b.llmApiKey.trim() : '';
  const supplied = rawKey && !isMaskedSecret(rawKey) ? rawKey : '';
  const changed =
    baseUrl.trim().replace(/\/+$/, '') !==
    current.llmBaseUrl.trim().replace(/\/+$/, '');
  if (enabled) {
    if (changed && !supplied) {
      if (isLocalOllamaUrl(baseUrl)) {
        return { ok: true, baseUrl, apiKey: '' };
      }
      return {
        ok: false,
        error: '更换服务地址时必须同时填写新的 API Key，已拒绝复用已保存的密钥',
      };
    }
    try {
      assertSafeExternalUrl(baseUrl, { allowLocal: true });
    } catch (err) {
      return {
        ok: false,
        error: `服务地址不合法：${err instanceof Error ? err.message : '地址被拒绝'}`,
      };
    }
  }
  return { ok: true, baseUrl, apiKey: supplied || (changed ? '' : current.llmApiKey) };
}

export interface AppOptions extends CreateAppOptions {
  /** 前端静态产物目录；Electron 传打包后的 dist/client */
  clientDist?: string;
}

export function createApp(
  db: PriceLedgerDB,
  options: AppOptions = {}
): express.Express {
  const app = express();
  const sec = resolveSecurity(options);
  installSecurity(app, sec);
  app.use(express.json({ limit: '8mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: new Date().toISOString() });
  });

  // 应用内检查更新：出站请求由 updateService 走 safeFetch，失败静默降级
  app.get('/api/updates/check', async (req, res) => {
    const result = await checkForUpdate({ force: req.query.force === '1' });
    res.json(result);
  });

  // 同源页面配对凭证：供「一键授权扩展连接」把 token 交给扩展
  app.get('/api/auth/token', (req, res) => {
    if (!sec.enabled) {
      res.status(200).json({
        token: '',
        origin: `${req.protocol}://${req.get('host') || 'localhost:3456'}`,
      });
      return;
    }
    res.json({
      token: sec.token,
      origin: `${req.protocol}://${req.get('host') || `localhost:${sec.port}`}`,
    });
  });

  // 轮换凭证：旧扩展 token 立即失效，需重新一键授权
  app.post('/api/auth/rotate', (_req, res) => {
    if (!sec.enabled) {
      res.status(400).json({ error: '当前为测试模式，无需轮换凭证' });
      return;
    }
    const next = rotateAuthToken(options.dataDir);
    sec.token = next;
    res.setHeader(
      'Set-Cookie',
      `${AUTH_COOKIE}=${next}; Path=/; HttpOnly; SameSite=Strict; Max-Age=86400`
    );
    res.json({ ok: true });
  });

  // Groups
  app.get('/api/groups', (_req, res) => {
    res.json({ groups: db.listGroupSummaries() });
  });

  app.post('/api/groups', (req, res) => {
    const parsed = CreateGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '参数校验失败', details: parsed.error.flatten() });
      return;
    }
    const existing = db.findGroupByName(parsed.data.name);
    if (existing) {
      res.status(200).json({ group: existing, detail: db.getGroupDetail(existing.id), merged: true });
      return;
    }
    const group = db.createGroup(parsed.data);
    res.status(201).json({ group, detail: db.getGroupDetail(group.id) });
  });

  app.post('/api/groups/merge', (req, res) => {
    const sourceGroupId = typeof req.body?.sourceGroupId === 'string' ? req.body.sourceGroupId : '';
    const targetGroupId = typeof req.body?.targetGroupId === 'string' ? req.body.targetGroupId : '';
    if (!sourceGroupId || !targetGroupId || sourceGroupId === targetGroupId) {
      res.status(400).json({ error: '请选择两个不同的商品组进行合并' });
      return;
    }
    const merged = db.mergeGroupInto(sourceGroupId, targetGroupId);
    if (!merged) {
      res.status(404).json({ error: '源或目标商品组不存在' });
      return;
    }
    res.json({
      ok: true,
      targetGroup: merged,
      detail: db.getGroupDetail(merged.id),
      groups: db.listGroupSummaries(),
    });
  });

  app.get('/api/groups/:id', (req, res) => {
    const sortBy = req.query.sortBy === 'unitPrice' ? 'unitPrice' : 'netPrice';
    const detail = db.getGroupDetail(req.params.id, sortBy);
    if (!detail) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    res.json(detail);
  });

  app.patch('/api/groups/:id', async (req, res) => {
    const parsed = UpdateGroupSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '参数校验失败', details: parsed.error.flatten() });
      return;
    }
    const updated = db.updateGroup(req.params.id, parsed.data);
    if (!updated) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const detail = db.getGroupDetail(updated.id);
    if (detail && detail.offers.length > 0) {
      const best = detail.offers[0];
      await evaluatePriceAlerts(db, best.id, best.breakdown.netPrice, best.breakdown.netPrice);
    }
    res.json({ group: updated, detail: db.getGroupDetail(updated.id) });
  });

  app.delete('/api/groups/:id', (req, res) => {
    const ok = db.deleteGroup(req.params.id);
    if (!ok) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    res.json({ ok: true });
  });

  // Shipments / Logistics tracking
  app.get('/api/shipments', (_req, res) => {
    res.json({ shipments: db.listAllShipments() });
  });

  app.post('/api/shipments/refresh-all', async (_req, res) => {
    const active = db.listActiveShipments();
    let checkedCount = 0;
    let updatedCount = 0;
    const alertsCreated: AlertRecord[] = [];
    const warnings: string[] = [];

    for (const s of active) {
      checkedCount++;
      try {
        const result = await syncGroupShipmentAndNotify(db, s.groupId, {
          queryApi: Boolean(s.trackingNo),
        });
        if (result.updated) updatedCount++;
        if (result.alertsCreated.length > 0) alertsCreated.push(...result.alertsCreated);
        if (result.warning) warnings.push(result.warning);
      } catch (err) {
        warnings.push(err instanceof Error ? err.message : String(err));
      }
    }

    res.json({
      checkedCount,
      updatedCount,
      alertsCreated,
      warnings,
      shipments: db.listAllShipments(),
    });
  });

  app.get('/api/groups/:id/shipment', (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    res.json({ shipment: db.getShipmentByGroupId(group.id) });
  });

  app.put('/api/groups/:id/shipment', async (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const parsed = UpsertShipmentSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '物流参数无效', details: parsed.error.flatten() });
      return;
    }
    const data = parsed.data;
    const inferredStatus =
      data.status ??
      (data.latestTrace
        ? inferLogisticsStatusFromText(
            data.latestTrace,
            data.trackingNo ? 'in_transit' : 'pending_ship'
          )
        : undefined);
    const { prev, shipment } = db.upsertShipment(group.id, {
      ...data,
      platform: data.platform ?? group.purchasedPlatform ?? 'other',
      status: inferredStatus,
      source: data.source ?? 'manual',
    });
    const alertsCreated = await dispatchLogisticsAlerts(db, group, prev, shipment);
    res.json({
      shipment,
      detail: db.getGroupDetail(group.id),
      alertsCreated,
    });
  });

  app.post('/api/groups/:id/shipment/refresh', async (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const result = await syncGroupShipmentAndNotify(db, group.id, { queryApi: true });
    res.json({
      shipment: result.shipment,
      detail: db.getGroupDetail(group.id),
      updated: result.updated,
      alertsCreated: result.alertsCreated,
      warning: result.warning,
    });
  });

  app.delete('/api/groups/:id/shipment', (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const ok = db.deleteShipmentByGroupId(group.id);
    res.json({ ok, detail: db.getGroupDetail(group.id) });
  });

  // Offers index for live search lookup & missing image backfill
  app.get('/api/offers/index', (_req, res) => {
    res.json({ items: db.listWatchedOfferIndex() });
  });

  // Offers
  app.post('/api/groups/:id/offers', async (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const parsed = OfferBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '报价参数无效', details: parsed.error.flatten() });
      return;
    }
    const offer = db.createOffer(group.id, parsed.data, true);
    const net = calculateNetPrice(offer).netPrice;
    const alerts = await evaluatePriceAlerts(db, offer.id, net, net);
    res.status(201).json({
      offer,
      detail: db.getGroupDetail(group.id),
      alertsCreated: alerts,
    });
  });

  app.patch('/api/offers/:id', async (req, res) => {
    const parsed = UpdateOfferSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '参数无效', details: parsed.error.flatten() });
      return;
    }
    const result = db.updateOffer(req.params.id, parsed.data, true);
    if (!result) {
      res.status(404).json({ error: '报价不存在' });
      return;
    }
    const alerts = await evaluatePriceAlerts(
      db,
      result.offer.id,
      result.oldNetPrice,
      result.newNetPrice
    );
    res.json({
      offer: result.offer,
      detail: db.getGroupDetail(result.offer.groupId),
      alertsCreated: alerts,
    });
  });

  app.post('/api/offers/:id/refresh-detail', async (req, res) => {
    const offer = db.getOfferById(req.params.id);
    if (!offer) {
      res.status(404).json({ error: '报价不存在' });
      return;
    }
    if (!offer.url || !/^https?:\/\//i.test(offer.url)) {
      res.status(400).json({ error: '该报价没有有效商品链接' });
      return;
    }

    let price: number | undefined;
    let title: string | undefined;
    let shopName: string | undefined;
    let imageUrl: string | undefined;
    let errMsg: string | undefined;

    const meta = await fetchDirectUrlMetadata(offer.url);
    if (meta.ok && meta.price && meta.price > 0) {
      price = meta.price;
      title = meta.title;
      imageUrl = meta.imageUrl;
    } else {
      errMsg =
        meta.error ||
        '直连未提取到详情价（平台需要登录态，请加载 Edge/Chrome 扩展后点击「精准刷新」或直接浏览该商品页自动同步）';
    }

    if (price) {
      const cleanedTitle = title ? sanitizeProductTitle(title) : '';
      const safeTitle =
        cleanedTitle && !isGarbageProductTitle(cleanedTitle) ? cleanedTitle : offer.title;
      const cleanedShop = shopName ? sanitizeShopName(shopName) : '';
      const isGenericShop =
        !offer.shopName ||
        /^(?:京东渠道|京东店铺|淘宝店铺|拼多多渠道|线上渠道)$/.test(offer.shopName);
      const nextShopName =
        cleanedShop &&
        (isGenericShop || !/^(?:京东渠道|京东店铺|淘宝店铺|拼多多渠道)$/.test(cleanedShop))
          ? cleanedShop
          : undefined;

      const updated = db.updateOffer(
        offer.id,
        {
          listPrice: price,
          title: safeTitle,
          ...(nextShopName ? { shopName: nextShopName } : {}),
          ...(imageUrl ? { imageUrl } : {}),
          lastCheckedAt: new Date().toISOString(),
        },
        true
      );
      if (updated) {
        await evaluatePriceAlerts(
          db,
          updated.offer.id,
          updated.oldNetPrice,
          updated.newNetPrice
        );
      }
      res.json({
        ok: true,
        updated: true,
        price,
        detail: db.getGroupDetail(offer.groupId),
      });
      return;
    }

    res.json({
      ok: false,
      updated: false,
      error: errMsg || '未能获取到最新详情价',
      detail: db.getGroupDetail(offer.groupId),
    });
  });

  app.delete('/api/offers/:id', (req, res) => {
    const existing = db.getOfferById(req.params.id);
    if (!existing) {
      res.status(404).json({ error: '报价不存在' });
      return;
    }
    db.deleteOffer(req.params.id);
    res.json({ ok: true, detail: db.getGroupDetail(existing.groupId) });
  });

  // Snapshots correction
  app.patch('/api/snapshots/:id', (req, res) => {
    const netPrice = Number(req.body?.netPrice);
    const listPrice =
      req.body?.listPrice !== undefined ? Number(req.body.listPrice) : netPrice;
    const note = typeof req.body?.note === 'string' ? req.body.note : undefined;
    if (!Number.isFinite(netPrice) || netPrice < 0) {
      res.status(400).json({ error: '无效的到手价格' });
      return;
    }
    const updated = db.updateSnapshot(req.params.id, { listPrice, netPrice, note });
    if (!updated) {
      res.status(404).json({ error: '快照记录不存在' });
      return;
    }
    res.json({ snapshot: updated, detail: db.getGroupDetail(updated.groupId) });
  });

  app.delete('/api/snapshots/:id', (req, res) => {
    const deleted = db.deleteSnapshot(req.params.id);
    if (!deleted) {
      res.status(404).json({ error: '快照记录不存在' });
      return;
    }
    res.json({ ok: true, detail: db.getGroupDetail(deleted.groupId) });
  });

  // Parse pasted link or share text + optional live metadata fetch
  app.post('/api/parse', async (req, res) => {
    const raw = typeof req.body?.text === 'string' ? req.body.text : '';
    const fetchMeta = Boolean(req.body?.fetchMetadata);
    const parsed = parseShareTextOrUrl(raw);
    let metadata = null;
    if (fetchMeta && parsed.url) {
      metadata = await fetchDirectUrlMetadata(parsed.url);
      if (metadata.ok) {
        if (!parsed.title && metadata.title) parsed.title = metadata.title;
        if (parsed.price === null && metadata.price) parsed.price = metadata.price;
      }
    }
    res.json({ parsed, metadata });
  });

    // Smart Upsert Ingest (deduplicates by canonicalKey!)
  const pickRicherOfferUrl = (
    plat: Platform,
    existingUrl: string,
    incomingUrl?: string
  ): string => {
    const existing = (existingUrl || '').trim();
    const incoming = (incomingUrl || '').trim();
    if (!incoming) return existing;
    if (!existing) return incoming;
    if (plat === 'pdd') {
      const existingHasOak = existing.includes('_oak_rcto=');
      const incomingHasOak = incoming.includes('_oak_rcto=');
      if (incomingHasOak && !existingHasOak) return incoming;
      if (incomingHasOak === existingHasOak && incoming.length > existing.length) return incoming;
    }
    return existing;
  };

  app.post('/api/ingest', async (req, res) => {
    const parsed = IngestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '导入数据格式有误', details: parsed.error.flatten() });
      return;
    }
    const data = parsed.data;
    const urlParsed = data.url ? parseShareTextOrUrl(data.url) : null;
    const platform: Platform = data.platform ?? urlParsed?.platform ?? 'other';
    const canonicalKey = data.url ? canonicalOfferKey(platform, data.url) : '';

    // Check duplicate by canonicalKey (prefer inside specified groupId, or global if no groupId)
    const existingOffer = canonicalKey
      ? db.findOfferByCanonicalKey(canonicalKey, data.groupId || undefined)
      : null;

    if (existingOffer) {
      const nextPrice = data.listPrice ?? data.price ?? existingOffer.listPrice;
      const incomingTitle = sanitizeProductTitle(data.title);
      const safeTitle =
        incomingTitle && !isGarbageProductTitle(incomingTitle)
          ? incomingTitle
          : existingOffer.title;
      const incomingShop = data.shopName ? sanitizeShopName(data.shopName) : '';
      const safeShop = incomingShop || sanitizeShopName(existingOffer.shopName);

      const updated = db.updateOffer(
        existingOffer.id,
        {
          title: safeTitle,
          shopName: safeShop,
          url: pickRicherOfferUrl(platform, existingOffer.url, data.url),
          imageUrl: data.imageUrl?.trim() ? data.imageUrl.trim() : existingOffer.imageUrl,
          skuLabel: data.skuLabel || existingOffer.skuLabel,
          skuOptions:
            data.skuOptions && data.skuOptions.length > 0
              ? data.skuOptions
              : existingOffer.skuOptions,
          skuGroups:
            data.skuGroups && data.skuGroups.length > 0
              ? data.skuGroups
              : existingOffer.skuGroups,
          listPrice: nextPrice,
          fullReduction: data.fullReduction ?? existingOffer.fullReduction,
          coupon: data.coupon ?? existingOffer.coupon,
          subsidy: data.subsidy ?? existingOffer.subsidy,
          cashback: data.cashback ?? existingOffer.cashback,
          shippingFee: data.shippingFee ?? existingOffer.shippingFee,
          promoRules: data.promoRules ?? existingOffer.promoRules,
          lastCheckedAt: new Date().toISOString(),
        },
        true
      )!;
      const alerts = await evaluatePriceAlerts(
        db,
        updated.offer.id,
        updated.oldNetPrice,
        updated.newNetPrice
      );
      const group = db.getGroupById(updated.offer.groupId)!;
      res.status(200).json({
        action: 'updated',
        group,
        offer: updated.offer,
        detail: db.getGroupDetail(group.id),
        alertsCreated: alerts,
      });
      return;
    }

    const specFromTitle = extractSpecFromText(`${data.title} ${data.skuLabel ?? ''}`);
    const specQty = data.specQty ?? specFromTitle.specQty ?? 1;
    const specUnit = data.specUnit ?? specFromTitle.specUnit ?? '件';

    let group = data.groupId ? db.getGroupById(data.groupId) : null;
    if (!group) {
      const targetName = (data.groupName || data.title).trim().slice(0, 80);
      group = db.findGroupByName(targetName);
      if (!group) {
        group = db.createGroup({
          name: targetName,
          targetPrice: data.targetPrice ?? null,
          specSummary: data.skuLabel || (specQty > 1 ? `${specQty}${specUnit}` : ''),
          imageUrl: data.imageUrl || '',
        });
      }
    } else if (data.imageUrl && !group.imageUrl) {
      db.updateGroup(group.id, { imageUrl: data.imageUrl });
    }

    const cleanShopName = sanitizeShopName(data.shopName || urlParsed?.shopName || '');
    const cleanOfferTitle = sanitizeProductTitle(data.title) || data.title.trim();
    const resolvedSkuLabel =
      (data.skuLabel || '').trim() || extractModelVariantFromText(cleanOfferTitle);

    const listPrice = data.listPrice ?? data.price ?? 0;
    const offer = db.createOffer(
      group.id,
      {
        platform,
        shopName: cleanShopName,
        title: cleanOfferTitle,
        url: data.url || '',
        canonicalKey,
        imageUrl: data.imageUrl || '',
        skuLabel: resolvedSkuLabel,
        skuOptions: data.skuOptions ?? [],
        skuGroups: data.skuGroups ?? [],
        specQty,
        specUnit,
        listPrice,
        fullReduction: data.fullReduction ?? 0,
        coupon: data.coupon ?? 0,
        subsidy: data.subsidy ?? 0,
        cashback: data.cashback ?? 0,
        shippingFee: data.shippingFee ?? 0,
        promoRules: data.promoRules ?? {},
        isOfficial:
          data.isOfficial ?? /自营|官方|旗舰/.test(data.shopName || ''),
        inStock: true,
        source: data.source ?? 'bookmarklet',
      },
      true
    );

    const net = calculateNetPrice(offer).netPrice;
    const alerts = await evaluatePriceAlerts(db, offer.id, net, net);

    res.status(201).json({
      action: 'created',
      group,
      offer,
      detail: db.getGroupDetail(group.id),
      alertsCreated: alerts,
    });
  });

  // Passive browsing capture sync (updates matched watched items without auto-creating untracked items)
  app.post('/api/passive-sync', async (req, res) => {
    const parsed = PassiveSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '被动同步参数有误', details: parsed.error.flatten() });
      return;
    }

    const data = parsed.data;
    const mode = data.mode ?? 'auto';
    const urlParsed = parseShareTextOrUrl(data.url);
    const platform: Platform = data.platform ?? urlParsed?.platform ?? 'other';
    const canonicalKey = canonicalOfferKey(platform, data.url);
    const candidates = canonicalKey ? db.findOffersByCanonicalKey(canonicalKey) : [];

    const incomingPrice = data.listPrice ?? data.price ?? null;
    const incomingTitle = data.title ? sanitizeProductTitle(data.title) : '';
    const incomingShop = data.shopName ? sanitizeShopName(data.shopName) : '';
    const incomingSku = (data.skuLabel || '').trim();

    if (mode === 'switch_sku') {
      const targetOffer =
        (data.targetOfferId ? db.getOfferById(data.targetOfferId) : null) ?? candidates[0] ?? null;
      if (!targetOffer) {
        res.status(404).json({ error: '目标报价不存在' });
        return;
      }
      const safeTitle =
        incomingTitle && !isGarbageProductTitle(incomingTitle)
          ? incomingTitle
          : targetOffer.title;
      const safeShop = incomingShop || sanitizeShopName(targetOffer.shopName);
      const nextPrice =
        incomingPrice !== null && Number.isFinite(incomingPrice) && incomingPrice > 0
          ? incomingPrice
          : targetOffer.listPrice;

      const updated = db.updateOffer(
        targetOffer.id,
        {
          title: safeTitle,
          shopName: safeShop,
          url: data.url,
          imageUrl: data.imageUrl?.trim() ? data.imageUrl.trim() : targetOffer.imageUrl,
          skuLabel: incomingSku || targetOffer.skuLabel,
          skuOptions:
            data.skuOptions && data.skuOptions.length > 0
              ? data.skuOptions
              : targetOffer.skuOptions,
          skuGroups:
            data.skuGroups && data.skuGroups.length > 0
              ? data.skuGroups
              : targetOffer.skuGroups,
          listPrice: nextPrice,
          lastCheckedAt: new Date().toISOString(),
        },
        true
      );
      if (!updated) {
        res.status(404).json({ error: '报价不存在' });
        return;
      }
      const alerts = await evaluatePriceAlerts(
        db,
        updated.offer.id,
        updated.oldNetPrice,
        updated.newNetPrice
      );
      const group = db.getGroupById(updated.offer.groupId)!;
      const priceDiff = Number((updated.newNetPrice - updated.oldNetPrice).toFixed(2));
      res.status(200).json({
        matched: true,
        action: 'switched',
        groupId: group.id,
        groupName: group.name,
        offerId: updated.offer.id,
        skuLabel: updated.offer.skuLabel,
        oldNetPrice: updated.oldNetPrice,
        newNetPrice: updated.newNetPrice,
        priceDiff,
        targetPrice: group.targetPrice,
        alertsCreated: alerts,
      });
      return;
    }

    if (mode === 'add_variant') {
      const targetGroup =
        (data.targetGroupId ? db.getGroupById(data.targetGroupId) : null) ??
        (candidates[0] ? db.getGroupById(candidates[0].groupId) : null);
      if (!targetGroup) {
        res.status(404).json({ error: '目标商品组不存在' });
        return;
      }
      const sameVariantOffer = candidates.find(
        (c) =>
          c.groupId === targetGroup.id &&
          isSameSku(c, { url: data.url, skuLabel: incomingSku })
      );
      if (sameVariantOffer) {
        const safeTitle =
          incomingTitle && !isGarbageProductTitle(incomingTitle)
            ? incomingTitle
            : sameVariantOffer.title;
        const safeShop = incomingShop || sanitizeShopName(sameVariantOffer.shopName);
        const nextPrice =
          incomingPrice !== null && Number.isFinite(incomingPrice) && incomingPrice > 0
            ? incomingPrice
            : sameVariantOffer.listPrice;
        const updated = db.updateOffer(
          sameVariantOffer.id,
          {
            title: safeTitle,
            shopName: safeShop,
            imageUrl: data.imageUrl?.trim() ? data.imageUrl.trim() : sameVariantOffer.imageUrl,
            skuLabel: incomingSku && !isGenericSkuLabel(incomingSku) ? incomingSku : sameVariantOffer.skuLabel,
            skuOptions:
              data.skuOptions && data.skuOptions.length > 0
                ? data.skuOptions
                : sameVariantOffer.skuOptions,
            skuGroups:
              data.skuGroups && data.skuGroups.length > 0
                ? data.skuGroups
                : sameVariantOffer.skuGroups,
            listPrice: nextPrice,
            lastCheckedAt: new Date().toISOString(),
          },
          true
        )!;
        const alerts = await evaluatePriceAlerts(
          db,
          updated.offer.id,
          updated.oldNetPrice,
          updated.newNetPrice
        );
        const priceDiff = Number((updated.newNetPrice - updated.oldNetPrice).toFixed(2));
        res.status(200).json({
          matched: true,
          action: 'updated',
          groupId: targetGroup.id,
          groupName: targetGroup.name,
          offerId: updated.offer.id,
          skuLabel: updated.offer.skuLabel,
          oldNetPrice: updated.oldNetPrice,
          newNetPrice: updated.newNetPrice,
          priceDiff,
          targetPrice: targetGroup.targetPrice,
          alertsCreated: alerts,
        });
        return;
      }

      const fallbackTitle = candidates[0]?.title || targetGroup.name;
      const safeTitle =
        incomingTitle && !isGarbageProductTitle(incomingTitle)
          ? incomingTitle
          : fallbackTitle;
      const safeShop = incomingShop || sanitizeShopName(candidates[0]?.shopName || '');
      const listPrice =
        incomingPrice !== null && Number.isFinite(incomingPrice) && incomingPrice > 0
          ? incomingPrice
          : (candidates[0]?.listPrice ?? 0);
      const specFromTitle = extractSpecFromText(`${safeTitle} ${incomingSku}`);
      const resolvedSkuLabel = incomingSku || extractModelVariantFromText(safeTitle);
      const createdOffer = db.createOffer(
        targetGroup.id,
        {
          platform,
          shopName: safeShop,
          title: safeTitle,
          url: data.url,
          canonicalKey,
          imageUrl: data.imageUrl?.trim() || candidates[0]?.imageUrl || '',
          skuLabel: resolvedSkuLabel,
          skuOptions: data.skuOptions ?? candidates[0]?.skuOptions ?? [],
          skuGroups: data.skuGroups ?? candidates[0]?.skuGroups ?? [],
          specQty: specFromTitle.specQty ?? 1,
          specUnit: specFromTitle.specUnit ?? '件',
          listPrice,
          fullReduction: 0,
          coupon: 0,
          subsidy: 0,
          cashback: 0,
          shippingFee: 0,
          promoRules: {},
          isOfficial: data.isOfficial ?? /自营|官方|旗舰/.test(safeShop),
          inStock: true,
          source: 'passive',
        },
        true
      );
      const net = calculateNetPrice(createdOffer).netPrice;
      const alerts = await evaluatePriceAlerts(db, createdOffer.id, net, net);
      res.status(201).json({
        matched: true,
        action: 'created_variant',
        groupId: targetGroup.id,
        groupName: targetGroup.name,
        offerId: createdOffer.id,
        skuLabel: createdOffer.skuLabel,
        oldNetPrice: net,
        newNetPrice: net,
        priceDiff: 0,
        targetPrice: targetGroup.targetPrice,
        alertsCreated: alerts,
      });
      return;
    }

    const decision = evaluatePassiveSkuMatch(candidates, {
      platform,
      url: data.url,
      skuLabel: incomingSku,
      skuGroups: data.skuGroups,
      skuOptions: data.skuOptions,
    });

    if (decision.status === 'untracked') {
      res.status(200).json({
        matched: false,
        action: 'untracked',
        canonicalKey,
        recentGroups: db.listGroupSummaries().slice(0, 6).map((g) => ({
          id: g.id,
          name: g.name,
        })),
      });
      return;
    }

    if (
      decision.status === 'sku_mismatch' ||
      decision.status === 'sku_unbound' ||
      decision.status === 'sku_unselected'
    ) {
      const group = db.getGroupById(decision.primaryOffer.groupId);
      res.status(200).json({
        matched: false,
        action: decision.status,
        groupId: group?.id ?? decision.primaryOffer.groupId,
        groupName: group?.name ?? '',
        offerId: decision.primaryOffer.id,
        trackedSkuLabel: decision.primaryOffer.skuLabel,
        trackedPrice: calculateNetPrice(decision.primaryOffer).netPrice,
        incomingSkuLabel: incomingSku,
      });
      return;
    }

    const existingOffer = decision.offer;
    const safeTitle =
      incomingTitle && !isGarbageProductTitle(incomingTitle)
        ? incomingTitle
        : existingOffer.title;
    const safeShop = incomingShop || sanitizeShopName(existingOffer.shopName);
    const nextPrice =
      incomingPrice !== null && Number.isFinite(incomingPrice) && incomingPrice > 0
        ? incomingPrice
        : existingOffer.listPrice;
    const nextSkuLabel =
      incomingSku && !isGenericSkuLabel(incomingSku)
        ? incomingSku
        : existingOffer.skuLabel;

    const updated = db.updateOffer(
      existingOffer.id,
      {
        title: safeTitle,
        shopName: safeShop,
        url: pickRicherOfferUrl(platform, existingOffer.url, data.url),
        imageUrl: data.imageUrl?.trim() ? data.imageUrl.trim() : existingOffer.imageUrl,
        skuLabel: nextSkuLabel,
        skuOptions:
          data.skuOptions && data.skuOptions.length > 0
            ? data.skuOptions
            : existingOffer.skuOptions,
        skuGroups:
          data.skuGroups && data.skuGroups.length > 0
            ? data.skuGroups
            : existingOffer.skuGroups,
        listPrice: nextPrice,
        lastCheckedAt: new Date().toISOString(),
      },
      true
    );

    if (!updated) {
      res.status(404).json({ error: '报价不存在' });
      return;
    }

    const alerts = await evaluatePriceAlerts(
      db,
      updated.offer.id,
      updated.oldNetPrice,
      updated.newNetPrice
    );
    const group = db.getGroupById(updated.offer.groupId)!;
    const priceDiff = Number((updated.newNetPrice - updated.oldNetPrice).toFixed(2));

    res.status(200).json({
      matched: true,
      action: 'updated',
      groupId: group.id,
      groupName: group.name,
      offerId: updated.offer.id,
      oldNetPrice: updated.oldNetPrice,
      newNetPrice: updated.newNetPrice,
      priceDiff,
      targetPrice: group.targetPrice,
      alertsCreated: alerts,
    });
  });

  app.post('/api/passive-logistics-sync', async (req, res) => {
    const parsed = PassiveLogisticsSyncSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '物流被动同步参数有误', details: parsed.error.flatten() });
      return;
    }

    const { platform, orders } = parsed.data;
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
      const nextTrackingNo =
        order.trackingNo?.trim() || existing?.trackingNo || '';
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
      const nextTraces =
        incomingTraces.length > 0 ? incomingTraces : (existing?.traces ?? []);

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
      let parsedTraceAt: string | null = null;
      if (rawTraceTime) {
        const normalized = rawTraceTime.includes('T')
          ? rawTraceTime
          : rawTraceTime.replace(' ', 'T');
        const ms = Date.parse(normalized);
        if (Number.isFinite(ms)) {
          parsedTraceAt = new Date(ms).toISOString();
        } else {
          const rawMs = Date.parse(rawTraceTime);
          if (Number.isFinite(rawMs)) {
            parsedTraceAt = new Date(rawMs).toISOString();
          }
        }
      }
      const nextTraceAt =
        parsedTraceAt ??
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
        source: 'extension',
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

    res.json({
      matchedCount: updatedGroups.length,
      updatedGroups,
      alertsCreated,
    });
  });

  // Search Cache + Search History
  app.get('/api/search/cache', (req, res) => {
    const keyword = typeof req.query.keyword === 'string' ? req.query.keyword.trim() : '';
    if (!keyword) {
      res.status(400).json({ error: '请提供 keyword 参数' });
      return;
    }
    const cache = db.getSearchCache(keyword);
    res.json({ hit: Boolean(cache), cache });
  });

  app.post('/api/search/cache', (req, res) => {
    const keyword = typeof req.body?.keyword === 'string' ? req.body.keyword.trim() : '';
    const engine = req.body?.engine === 'playwright' ? 'playwright' : 'extension';
    const results = Array.isArray(req.body?.results) ? req.body.results : null;
    const elapsedMs = Number(req.body?.elapsedMs) || 0;
    if (!keyword || !results) {
      res.status(400).json({ error: '无效的缓存参数' });
      return;
    }
    const cache = db.saveSearchCache(keyword, engine, results, elapsedMs);
    res.json({ ok: true, cache });
  });

  app.get('/api/search/history', (_req, res) => {
    res.json({ history: db.listSearchHistory(12) });
  });

  app.post('/api/search/history', (req, res) => {
    const keyword = typeof req.body?.keyword === 'string' ? req.body.keyword.trim() : '';
    const engine = typeof req.body?.engine === 'string' ? req.body.engine : 'extension';
    const resultCount = Number(req.body?.resultCount) || 0;
    if (!keyword) {
      res.status(400).json({ error: '关键词不能为空' });
      return;
    }
    const entry = db.addSearchHistory(keyword, engine, resultCount);
    res.json({ entry });
  });

  app.delete('/api/search/history/:id', (req, res) => {
    db.deleteSearchHistory(req.params.id);
    res.json({ ok: true, history: db.listSearchHistory(12) });
  });

  app.delete('/api/search/history', (_req, res) => {
    db.clearSearchHistory();
    res.json({ ok: true, history: [] });
  });

  app.get('/api/search/recommendations', (_req, res) => {
    const history = db.listSearchHistory(20);
    const groups = db.listGroupsRaw();
    const recommendations = buildSearchRecommendations(history, groups, 8);
    res.json({ recommendations });
  });

  // Live SMZDM search
  app.get('/api/search/smzdm', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : '';
    const result = await searchSmzdmDeals(q);
    res.json(result);
  });

  // Trigger manual price check for a group
  app.post('/api/groups/:id/check', async (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const report = await checkGroupPrices(db, group.id);
    res.json({
      ...report,
      detail: db.getGroupDetail(group.id),
    });
  });

  // AI / Quantitative Shopping Advisor & Multi-turn Chat & Screenshot OCR
  app.post('/api/groups/:id/advice', async (req, res) => {
    const detail = db.getGroupDetail(req.params.id, 'netPrice');
    if (!detail) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const settings = db.getSettings();
    const advice = await generateShoppingAdvice(
      detail.group,
      detail.offers,
      detail.health,
      settings
    );
    db.saveAdviceReport(advice);
    res.json({ advice, detail: db.getGroupDetail(req.params.id) });
  });

  app.get('/api/groups/:id/messages', (req, res) => {
    const group = db.getGroupById(req.params.id);
    if (!group) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    res.json({ messages: db.listAiMessages(group.id) });
  });

  app.post('/api/groups/:id/chat', async (req, res) => {
    const detail = db.getGroupDetail(req.params.id, 'netPrice');
    if (!detail) {
      res.status(404).json({ error: '商品组不存在' });
      return;
    }
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      res.status(400).json({ error: '请输入追问内容' });
      return;
    }
    const userMsg = db.addAiMessage({
      groupId: detail.group.id,
      role: 'user',
      content: question,
      source: 'local',
    });
    const settings = db.getSettings();
    const { reply, source } = await chatWithAdvisor(
      detail.group,
      detail.offers,
      detail.health,
      detail.messages,
      question,
      settings
    );
    const assistantMsg = db.addAiMessage({
      groupId: detail.group.id,
      role: 'assistant',
      content: reply,
      source,
    });
    res.json({
      userMsg,
      assistantMsg,
      messages: db.listAiMessages(detail.group.id),
    });
  });

  app.delete('/api/groups/:id/messages', (req, res) => {
    db.clearAiMessages(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/ai/parse-screenshot', async (req, res) => {
    const imageDataUrl =
      typeof req.body?.imageDataUrl === 'string' ? req.body.imageDataUrl : '';
    const settings = db.getSettings();
    const result = await parseScreenshotWithAi(imageDataUrl, settings);
    res.status(result.ok ? 200 : 400).json(result);
  });

  // AI Sessions & Long-term User Memories
  app.get('/api/ai/sessions', (_req, res) => {
    res.json({ sessions: db.listAiSessions() });
  });

  app.post('/api/ai/sessions', (req, res) => {
    const parsed = CreateSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: '会话参数无效', details: parsed.error.flatten() });
      return;
    }
    const session = db.createAiSession(parsed.data);
    res.status(201).json({ session, sessions: db.listAiSessions() });
  });

  app.patch('/api/ai/sessions/:id', (req, res) => {
    const parsed = UpdateSessionSchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: '更新会话参数无效', details: parsed.error.flatten() });
      return;
    }
    const session = db.updateAiSession(req.params.id, parsed.data);
    if (!session) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    res.json({ session, sessions: db.listAiSessions() });
  });

  app.delete('/api/ai/sessions/:id', (req, res) => {
    const ok = db.deleteAiSession(req.params.id);
    if (!ok) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    res.json({ ok: true, sessions: db.listAiSessions() });
  });

  app.get('/api/ai/sessions/:id/messages', (req, res) => {
    const session = db.getAiSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    res.json({ session, messages: db.listGlobalAiMessages(80, session.id) });
  });

  app.delete('/api/ai/sessions/:id/messages', (req, res) => {
    const session = db.getAiSession(req.params.id);
    if (!session) {
      res.status(404).json({ error: '会话不存在' });
      return;
    }
    db.clearGlobalAiMessages(session.id);
    res.json({ ok: true, session: db.getAiSession(session.id), messages: [] });
  });

  app.get('/api/ai/memories', (_req, res) => {
    res.json({ memories: db.listUserMemories(false) });
  });

  app.post('/api/ai/memories', (req, res) => {
    const parsed = CreateMemorySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: '记忆内容无效', details: parsed.error.flatten() });
      return;
    }
    const result = db.upsertUserMemory({
      category: parsed.data.category,
      content: parsed.data.content,
      source: 'manual',
      enabled: parsed.data.enabled,
    });
    res.status(201).json({
      memory: result.memory,
      action: result.action,
      memories: db.listUserMemories(false),
    });
  });

  app.patch('/api/ai/memories/:id', (req, res) => {
    const parsed = UpdateMemorySchema.safeParse(req.body ?? {});
    if (!parsed.success) {
      res.status(400).json({ error: '更新记忆参数无效', details: parsed.error.flatten() });
      return;
    }
    const memory = db.updateUserMemory(req.params.id, parsed.data);
    if (!memory) {
      res.status(404).json({ error: '记忆不存在' });
      return;
    }
    res.json({ memory, memories: db.listUserMemories(false) });
  });

  app.delete('/api/ai/memories/:id', (req, res) => {
    const ok = db.deleteUserMemory(req.params.id);
    if (!ok) {
      res.status(404).json({ error: '记忆不存在' });
      return;
    }
    res.json({ ok: true, memories: db.listUserMemories(false) });
  });

  app.get('/api/ai/guide/messages', (req, res) => {
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId
        ? req.query.sessionId
        : undefined;
    const session = sessionId ? db.getAiSession(sessionId) : db.listAiSessions()[0] ?? null;
    res.json({
      session,
      messages: db.listGlobalAiMessages(80, session?.id),
    });
  });

  app.post('/api/ai/guide', async (req, res) => {
    const question =
      typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question) {
      res.status(400).json({ error: '请输入你想咨询的商品或配置问题' });
      return;
    }
    const reqSessionId =
      typeof req.body?.sessionId === 'string' && req.body.sessionId
        ? req.body.sessionId
        : '';
    const session =
      (reqSessionId && db.getAiSession(reqSessionId)) || db.ensureDefaultAiSession();
    const activeGroupId =
      typeof req.body?.activeGroupId === 'string' ? req.body.activeGroupId : '';
    const contextGroup = activeGroupId ? db.getGroupById(activeGroupId) : null;
    const history = db.listGlobalAiMessages(80, session.id);
    const settings = db.getSettings();

    const userMsg = db.addGlobalAiMessage({
      sessionId: session.id,
      role: 'user',
      content: question,
      source: 'local',
    });

    const result = await askGlobalBuyingGuide(
      question,
      history,
      contextGroup,
      settings,
      {
        enableWeatherContext:
          typeof req.body?.enableWeatherContext === 'boolean'
            ? req.body.enableWeatherContext
            : settings.enableWeatherContext,
        userCity:
          typeof req.body?.userCity === 'string'
            ? req.body.userCity.trim()
            : settings.userCity,
      }
    );

    const assistantMsg = db.addGlobalAiMessage({
      sessionId: session.id,
      role: 'assistant',
      content: result.reply,
      suggestedKeywords: result.suggestedKeywords,
      source: result.source,
      modelName: result.modelName,
    });

    res.json({
      session: db.getAiSession(session.id),
      userMsg,
      assistantMsg,
      messages: db.listGlobalAiMessages(80, session.id),
    });
  });

  app.post('/api/ai/guide/stream', async (req, res) => {
    const rawQuestion =
      typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    const imageDataUrl =
      typeof req.body?.imageDataUrl === 'string' &&
      req.body.imageDataUrl.startsWith('data:image/')
        ? req.body.imageDataUrl
        : undefined;
    const question =
      rawQuestion ||
      (imageDataUrl
        ? '请识别这张商品图片/参数图，分析配置与性价比，并推荐可去三平台比价的具体型号。'
        : '');
    if (!question) {
      res.status(400).json({ error: '请输入你想咨询的商品或配置问题，或上传商品图片' });
      return;
    }

    const reqSessionId =
      typeof req.body?.sessionId === 'string' && req.body.sessionId
        ? req.body.sessionId
        : '';
    let session =
      (reqSessionId && db.getAiSession(reqSessionId)) || db.ensureDefaultAiSession();

    const hasExplicitGroup = Boolean(
      req.body && Object.prototype.hasOwnProperty.call(req.body, 'activeGroupId')
    );
    const activeGroupId =
      typeof req.body?.activeGroupId === 'string' ? req.body.activeGroupId : '';
    if (hasExplicitGroup && (activeGroupId || null) !== session.boundGroupId) {
      session =
        db.updateAiSession(session.id, { boundGroupId: activeGroupId || null }) || session;
    }

    const resolvedGroupId = activeGroupId || session.boundGroupId || '';
    const contextGroup = resolvedGroupId ? db.getGroupById(resolvedGroupId) : null;
    const history = db.listGlobalAiMessages(80, session.id);
    const userMemories = db.listUserMemories(true);
    const watchlistGroups = db.listGroupSummaries();
    const recentSearches = db.listSearchHistory(8);
    const settings = db.getSettings();

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    const writeEvent = (ev: unknown) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`data: ${JSON.stringify(ev)}\n\n`);
    };

    const runRollingSummaryIfNeeded = async () => {
      const latestSession = db.getAiSession(session.id);
      if (!latestSession) return;
      const allMsgs = db.listGlobalAiMessages(120, session.id);
      let unsummarized = allMsgs;
      if (latestSession.summaryUptoMsgId) {
        const idx = allMsgs.findIndex((m) => m.id === latestSession.summaryUptoMsgId);
        if (idx >= 0) unsummarized = allMsgs.slice(idx + 1);
      }
      const totalChars = unsummarized.reduce((sum, m) => sum + (m.content?.length || 0), 0);
      if (unsummarized.length >= 10 || (unsummarized.length >= 8 && totalChars >= 6000)) {
        const toCompress = unsummarized.slice(0, -6);
        if (toCompress.length >= 2) {
          const nextSummary = await summarizeSessionMessages({
            existingSummary: latestSession.summary,
            messagesToCompress: toCompress,
            settings,
          });
          const lastCompressedId = toCompress[toCompress.length - 1].id;
          db.updateAiSession(session.id, {
            summary: nextSummary,
            summaryUptoMsgId: lastCompressedId,
          });
        }
      }
    };

    try {
      const userMsg = db.addGlobalAiMessage({
        sessionId: session.id,
        role: 'user',
        content: question,
        imageUrl: imageDataUrl ?? null,
        source: 'local',
      });
      writeEvent({ type: 'user_msg', message: userMsg });

      const result = await streamGlobalBuyingGuide({
        question,
        imageDataUrl,
        enableWebSearch: req.body?.enableWebSearch !== false,
        enableWeatherContext:
          typeof req.body?.enableWeatherContext === 'boolean'
            ? req.body.enableWeatherContext
            : settings.enableWeatherContext,
        userCity:
          typeof req.body?.userCity === 'string'
            ? req.body.userCity.trim()
            : settings.userCity,
        history,
        sessionSummary: session.summary,
        summaryUptoMsgId: session.summaryUptoMsgId,
        userMemories,
        contextGroup,
        watchlistGroups,
        recentSearches,
        settings,
        emit: writeEvent,
        signal: abortController.signal,
      });

      if (!abortController.signal.aborted) {
        const assistantMsg = db.addGlobalAiMessage({
          sessionId: session.id,
          role: 'assistant',
          content: result.reply,
          thinking: result.thinking,
          steps: result.steps,
          durationMs: result.durationMs,
          suggestedKeywords: result.suggestedKeywords,
          followUpQuestions: result.followUpQuestions,
          webSources: result.webSources,
          source: result.source,
          modelName: result.modelName,
        });

        // Auto-extract reusable long-term user memories (fast heuristic + optional quick LLM check)
        const savedMemoriesList: UserMemory[] = [];
        try {
          const candidates = await extractUserMemoriesFromTurn({
            question,
            existingMemories: userMemories,
            settings,
          });
          if (candidates.length > 0) {
            const refs: Array<{
              id: string;
              category: UserMemory['category'];
              content: string;
            }> = [];
            for (const cand of candidates) {
              const up = db.upsertUserMemory({
                category: cand.category,
                content: cand.content,
                source: 'auto',
                sourceSessionId: session.id,
              });
              savedMemoriesList.push(up.memory);
              refs.push({
                id: up.memory.id,
                category: up.memory.category,
                content: up.memory.content,
              });
            }
            assistantMsg.savedMemories = refs;
            db.updateGlobalAiMessageMemories(assistantMsg.id, refs);
          }
        } catch {
          // Non-fatal memory extraction failure
        }

        const hasExternalLlm = Boolean(
          ((settings.llmApiKey || '').trim() ||
            (settings.llmBaseUrl || '').includes('11434')) &&
            settings.llmBaseUrl
        );
        if (!hasExternalLlm) {
          await runRollingSummaryIfNeeded().catch(() => {});
        } else {
          void runRollingSummaryIfNeeded().catch(() => {});
        }

        const updatedSession = db.getAiSession(session.id) || session;
        writeEvent({
          type: 'done',
          session: updatedSession,
          message: assistantMsg,
          messages: db.listGlobalAiMessages(80, session.id),
        });
        if (savedMemoriesList.length > 0) {
          writeEvent({
            type: 'memories_saved',
            messageId: assistantMsg.id,
            memories: savedMemoriesList,
          });
        }
      }
    } catch (err) {
      writeEvent({
        type: 'error',
        error: err instanceof Error ? err.message : '流式分析异常',
      });
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  app.delete('/api/ai/guide/messages', (req, res) => {
    const sessionId =
      typeof req.query.sessionId === 'string' && req.query.sessionId
        ? req.query.sessionId
        : undefined;
    db.clearGlobalAiMessages(sessionId);
    res.json({ ok: true, messages: [] });
  });

  app.post('/api/ai/web-search/test', async (req, res) => {
    const current = db.getSettings();
    const query =
      typeof req.body?.query === 'string' && req.body.query.trim()
        ? req.body.query.trim()
        : `${new Date().getFullYear()}年 最新 荣耀手机`;
    const provider =
      typeof req.body?.webSearchProvider === 'string'
        ? (req.body.webSearchProvider as
            | 'auto'
            | 'deepseek'
            | 'bing'
            | 'tavily'
            | 'bocha'
            | 'serper')
        : current.webSearchProvider;
    const rawSearchKey =
      typeof req.body?.webSearchApiKey === 'string'
        ? req.body.webSearchApiKey.trim()
        : '';
    const apiKey =
      rawSearchKey && !isMaskedSecret(rawSearchKey)
        ? rawSearchKey
        : current.webSearchApiKey;
    const llmCred = resolveLlmTestCredential(current, req.body, sec.enabled);
    if (!llmCred.ok) {
      res.status(400).json({
        ok: false,
        provider,
        count: 0,
        items: [],
        error: llmCred.error,
      });
      return;
    }
    const result = await searchLiveWeb(query, {
      provider,
      apiKey,
      llmBaseUrl: llmCred.baseUrl,
      llmApiKey: llmCred.apiKey,
      limit: 5,
    });
    res.json({
      ok: result.ok,
      provider: result.provider,
      count: result.items.length,
      items: result.items,
      error: result.error,
    });
  });

  // Alerts
  app.get('/api/alerts', (_req, res) => {
    const alerts = db.listAlerts(60);
    const unreadCount = alerts.filter((a) => !a.isRead).length;
    res.json({ alerts, unreadCount });
  });

  app.post('/api/alerts/:id/read', (req, res) => {
    db.markAlertRead(req.params.id);
    res.json({ ok: true });
  });

  app.post('/api/alerts/read-all', (_req, res) => {
    db.markAllAlertsRead();
    res.json({ ok: true });
  });

  app.delete('/api/alerts/:id', (req, res) => {
    const deleted = db.deleteAlert(req.params.id);
    res.json({ ok: true, deleted });
  });

  app.delete('/api/alerts', (req, res) => {
    const mode = req.query.mode === 'read' ? 'read' : 'all';
    const deletedCount = db.clearAlerts(mode);
    res.json({ ok: true, deletedCount });
  });

  // Weather & Location sensing for AI shopping advisor
  app.get('/api/weather', async (req, res) => {
    const city =
      (typeof req.query.city === 'string' ? req.query.city.trim() : '') ||
      db.getSettings().userCity;
    const force = req.query.force === '1';
    if (!city) {
      res.json({ ok: true, city: '', weather: null });
      return;
    }
    const result = await fetchWeatherByCity(city, { force });
    res.json({
      ok: result.ok,
      city,
      weather: result.weather ?? null,
      error: result.error,
    });
  });

  app.post('/api/weather/detect', async (_req, res) => {
    const detected = await detectCityByIp();
    if (!detected.ok || !detected.city) {
      res.json({
        ok: false,
        city: '',
        weather: null,
        error: detected.error || '未能自动识别所在城市',
      });
      return;
    }
    let weather = null;
    if (!detected.isProxySuspected) {
      const wRes = await fetchWeatherByCity(detected.city);
      if (wRes.ok && wRes.weather) {
        weather = wRes.weather;
      }
    }
    res.json({
      ok: true,
      city: detected.city,
      region: detected.region,
      countryCode: detected.countryCode,
      isProxySuspected: Boolean(detected.isProxySuspected),
      weather,
    });
  });

  // Settings & Dynamic LLM Model Fetching
  app.get('/api/settings', (_req, res) => {
    const settings = db.getSettings();
    if (!sec.enabled) {
      res.json({ settings });
      return;
    }
    const masked = { ...settings } as unknown as Record<string, unknown>;
    for (const key of SECRET_KEYS) {
      masked[key] = maskSecret(String(settings[key] ?? ''));
    }
    res.json({ settings: masked, secretsMasked: true });
  });

  app.patch('/api/settings', (req, res) => {
    const parsed = SettingsPatchSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: '设置参数无效', details: parsed.error.flatten() });
      return;
    }
    const patch = { ...parsed.data } as Record<string, unknown>;

    // 掩码占位符（前端未编辑）一律不回写，避免把真实 Key 覆盖成 ********
    for (const key of SECRET_KEYS) {
      if (patch[key] === undefined || isMaskedSecret(patch[key])) {
        delete patch[key];
      }
    }

    if (sec.enabled) {
      const current = db.getSettings();
      const nextBase =
        typeof patch.llmBaseUrl === 'string'
          ? patch.llmBaseUrl.trim().replace(/\/+$/, '')
          : '';
      const currentBase = current.llmBaseUrl.trim().replace(/\/+$/, '');
      if (nextBase && nextBase !== currentBase) {
        const rawKey = (req.body as Record<string, unknown> | null)?.llmApiKey;
        const hasNewKey =
          typeof rawKey === 'string' && rawKey.trim() && !isMaskedSecret(rawKey);
        if (!hasNewKey) {
          if (isLocalOllamaUrl(nextBase)) {
            patch.llmApiKey = '';
          } else {
            res.status(400).json({
              error: '更换 LLM 服务地址时必须同时填写新的 API Key（禁止复用已保存的密钥）',
            });
            return;
          }
        }
      }
      for (const field of ['llmBaseUrl', 'webhookUrl'] as const) {
        const value = patch[field];
        if (typeof value === 'string' && value.trim()) {
          try {
            assertSafeExternalUrl(value, { allowLocal: true });
          } catch (err) {
            res.status(400).json({
              error: `${field} 不合法：${err instanceof Error ? err.message : '地址被拒绝'}`,
            });
            return;
          }
        }
      }
    }

    const settings = db.updateSettings(
      patch as Parameters<typeof db.updateSettings>[0]
    );
    res.json({ settings: sec.enabled ? { ...settings, ...Object.fromEntries(SECRET_KEYS.map((k) => [k, maskSecret(String(settings[k] ?? ''))])) } : settings });
  });

  app.post('/api/settings/fetch-models', async (req, res) => {
    const current = db.getSettings();
    const cred = resolveLlmTestCredential(current, req.body, sec.enabled);
    if (!cred.ok) {
      res.status(400).json({ ok: false, models: [], error: cred.error });
      return;
    }
    const result = await fetchAvailableModels(cred.baseUrl, cred.apiKey);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/settings/test-llm', async (req, res) => {
    const current = db.getSettings();
    const cred = resolveLlmTestCredential(current, req.body, sec.enabled);
    if (!cred.ok) {
      res.status(400).json({ ok: false, error: cred.error });
      return;
    }
    const merged = {
      ...current,
      llmBaseUrl: cred.baseUrl,
      llmApiKey: cred.apiKey,
      llmModel:
        typeof req.body?.llmModel === 'string' ? req.body.llmModel : current.llmModel,
    };
    const result = await testLlmConnection(merged);
    res.status(result.ok ? 200 : 400).json(result);
  });

  app.post('/api/settings/test-webhook', async (req, res) => {
    const settings = db.getSettings();
    const merged = {
      ...settings,
      webhookUrl:
        typeof req.body?.webhookUrl === 'string'
          ? req.body.webhookUrl
          : settings.webhookUrl,
      webhookType:
        req.body?.webhookType &&
        ['feishu', 'wecom', 'dingtalk', 'bark', 'custom'].includes(req.body.webhookType)
          ? req.body.webhookType
          : settings.webhookType,
    };
    const result = await dispatchWebhook(
      merged,
      '今日买测试推送',
      '降价与价保提醒通道已连通！当商品跌破目标价或触发价保退差时，你将收到实时通知。'
    );
    res.status(result.ok ? 200 : 400).json(result);
  });

  // Bookmarklet generator
  app.get('/api/bookmarklet', (req, res) => {
    const originParam = typeof req.query.origin === 'string' ? req.query.origin.trim() : '';
    const inferredOrigin =
      originParam || `${req.protocol}://${req.get('host') || 'localhost:3456'}`;
    if (sec.enabled) {
      try {
        const u = new URL(inferredOrigin);
        const port = Number(u.port) || (u.protocol === 'https:' ? 443 : 80);
        if (
          !['localhost', '127.0.0.1', '[::1]'].includes(u.hostname) ||
          !sec.allowedPorts.includes(port)
        ) {
          res.status(400).json({ error: '书签目标地址必须是本地回环服务' });
          return;
        }
      } catch {
        res.status(400).json({ error: '书签目标地址无效' });
        return;
      }
    }
    res.json({
      origin: inferredOrigin,
      code: buildBookmarkletCode(inferredOrigin),
    });
  });

  // Demo reset / clear & Full Backup Export / Import
  app.get('/api/backup/export', (req, res) => {
    const includeSecrets =
      req.query.includeSecrets === '1' || req.query.includeSecrets === 'true';
    const payload = db.exportBackup(includeSecrets);
    res.json(payload);
  });

  app.post('/api/backup/import', (req, res) => {
    const body = req.body as {
      mode?: 'replace' | 'merge';
      backup?: unknown;
    } | null;
    if (!requireDestructiveConfirm(body)) {
      res.status(400).json({
        error: '恢复备份会覆盖现有数据，需要二次确认',
        confirmToken: DESTRUCTIVE_CONFIRM,
      });
      return;
    }
    const rawBackup = (body?.backup ?? body) as Record<string, unknown> | undefined;
    if (
      !rawBackup ||
      rawBackup.version !== 1 ||
      !rawBackup.tables ||
      typeof rawBackup.tables !== 'object'
    ) {
      res.status(400).json({ error: '无效的备份文件格式（需要 version: 1 与 tables 数据）' });
      return;
    }
    const mode: 'replace' | 'merge' = body?.mode === 'merge' ? 'merge' : 'replace';
    try {
      const result = db.importBackup(rawBackup as unknown as Parameters<typeof db.importBackup>[0], mode);
      res.json({ ok: true, ...result, groups: db.listGroupSummaries() });
    } catch (err) {
      res.status(500).json({
        error: `恢复备份失败：${err instanceof Error ? err.message : '数据库写入异常'}`,
      });
    }
  });

  app.post('/api/demo/reset', (req, res) => {
    if (!requireDestructiveConfirm(req.body)) {
      res.status(400).json({
        error: '重置演示数据需要二次确认',
        confirmToken: DESTRUCTIVE_CONFIRM,
      });
      return;
    }
    db.resetDemoData();
    res.json({ ok: true, groups: db.listGroupSummaries() });
  });

  app.post('/api/demo/clear', (req, res) => {
    if (!requireDestructiveConfirm(req.body)) {
      res.status(400).json({
        error: '清空全部数据需要二次确认',
        confirmToken: DESTRUCTIVE_CONFIRM,
      });
      return;
    }
    db.clearAllData();
    res.json({ ok: true, groups: [] });
  });

  // Serve production client if built
  const clientDist =
    options.clientDist ?? path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(clientDist)) {
    app.use(express.static(clientDist));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.sendFile(path.join(clientDist, 'index.html'));
    });
  }

  return app;
}

// 进程入口已拆分为 server/cli.ts（CLI）与 server/start.ts（可复用启动器）。
// 本文件保持纯库语义：被 import 时不产生监听、定时器或进程副作用。
