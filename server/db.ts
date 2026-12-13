import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { calculateNetPrice, enrichAndRankOffers } from '../shared/pricing.js';
import { analyzePriceHistory } from '../shared/analytics.js';
import {
  canonicalOfferKey,
  extractModelVariantFromText,
  isGarbageProductTitle,
  normalizeProductUrl,
  sanitizeProductTitle,
  sanitizeShopName,
} from '../shared/parser.js';
import { evaluatePriceProtection } from '../shared/priceProtect.js';
import {
  computeStalledHours,
  getCarrierName,
  guessCarrierFromTrackingNo,
} from '../shared/logistics.js';
import type {
  AiAdviceReport,
  AiGuideStep,
  AiMessage,
  AiSession,
  AlertRecord,
  AlertType,
  AppSettings,
  GlobalAiMessage,
  GroupDetail,
  GroupStatus,
  GroupSummary,
  LedgerBackupPayload,
  LogisticsProvider,
  LogisticsStatus,
  LogisticsTraceNode,
  OfferSkuGroup,
  OfferSkuOption,
  OfferSource,
  Platform,
  PlatformOffer,
  PlatformSearchResult,
  PriceSnapshot,
  ProductGroup,
  PromoRules,
  SearchCacheEntry,
  SearchHistoryEntry,
  ShipmentRecord,
  UserMemory,
  UserMemoryCategory,
  WatchedOfferIndexItem,
  WebhookType,
  WebSearchProvider,
  WebSearchSource,
} from '../shared/types.js';
import { buildDemoSeedData } from './seed.js';

export const DEFAULT_SETTINGS: AppSettings = {
  llmBaseUrl: 'https://api.openai.com/v1',
  llmApiKey: '',
  llmModel: 'gpt-4o-mini',
  llmVisionModel: '',
  webSearchProvider: 'auto',
  webSearchApiKey: '',
  webhookUrl: '',
  webhookType: 'feishu',
  checkIntervalMinutes: 60,
  dropAlertPct: 5,
  logisticsProvider: 'auto',
  logisticsApiKey: '',
  logisticsCustomerId: '',
  logisticsStalledHours: 48,
  userCity: '',
  enableWeatherContext: true,
  minimizeToTray: true,
  desktopNotifications: true,
};

const SCHEMA_VERSION = 2;

function uid(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 8)}`;
}

export class PriceLedgerDB {
  public readonly db: DatabaseSync;

  constructor(dbPath?: string) {
    const resolved =
      dbPath ?? path.resolve(process.cwd(), 'data', 'price-ledger.db');
    if (resolved !== ':memory:') {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
    }
    this.db = new DatabaseSync(resolved);
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA foreign_keys = ON;');
    const verRow = this.db.prepare('PRAGMA user_version;').get() as
      | { user_version?: number }
      | undefined;
    const currentVer = verRow?.user_version ?? 0;
    if (currentVer < SCHEMA_VERSION) {
      this.initSchema();
      this.migrateSchema();
      this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);
    }
  }

  private initSchema(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS product_groups (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        category TEXT NOT NULL DEFAULT '数码家电',
        target_price REAL,
        spec_summary TEXT NOT NULL DEFAULT '',
        notes TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'watching',
        purchased_price REAL,
        purchased_platform TEXT,
        purchased_at TEXT,
        price_protect_until TEXT,
        review_excerpt TEXT NOT NULL DEFAULT '',
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS platform_offers (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES product_groups(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        shop_name TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL,
        url TEXT NOT NULL DEFAULT '',
        canonical_key TEXT NOT NULL DEFAULT '',
        image_url TEXT NOT NULL DEFAULT '',
        sku_label TEXT NOT NULL DEFAULT '',
        sku_options_json TEXT NOT NULL DEFAULT '[]',
        sku_groups_json TEXT NOT NULL DEFAULT '[]',
        spec_qty REAL NOT NULL DEFAULT 1,
        spec_unit TEXT NOT NULL DEFAULT '件',
        list_price REAL NOT NULL,
        full_reduction REAL NOT NULL DEFAULT 0,
        coupon REAL NOT NULL DEFAULT 0,
        subsidy REAL NOT NULL DEFAULT 0,
        cashback REAL NOT NULL DEFAULT 0,
        shipping_fee REAL NOT NULL DEFAULT 0,
        promo_rules_json TEXT NOT NULL DEFAULT '{}',
        is_official INTEGER NOT NULL DEFAULT 0,
        in_stock INTEGER NOT NULL DEFAULT 1,
        source TEXT NOT NULL DEFAULT 'manual',
        last_checked_at TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS price_snapshots (
        id TEXT PRIMARY KEY,
        offer_id TEXT NOT NULL REFERENCES platform_offers(id) ON DELETE CASCADE,
        group_id TEXT NOT NULL REFERENCES product_groups(id) ON DELETE CASCADE,
        platform TEXT NOT NULL,
        list_price REAL NOT NULL,
        net_price REAL NOT NULL,
        note TEXT NOT NULL DEFAULT '',
        recorded_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_snapshots_group_time
        ON price_snapshots(group_id, recorded_at);

      CREATE TABLE IF NOT EXISTS shipments (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL UNIQUE REFERENCES product_groups(id) ON DELETE CASCADE,
        platform TEXT NOT NULL DEFAULT 'other',
        order_id TEXT NOT NULL DEFAULT '',
        tracking_no TEXT NOT NULL DEFAULT '',
        carrier_code TEXT NOT NULL DEFAULT 'auto',
        carrier_name TEXT NOT NULL DEFAULT '',
        phone_last4 TEXT NOT NULL DEFAULT '',
        order_url TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending_ship',
        latest_trace TEXT NOT NULL DEFAULT '',
        latest_trace_at TEXT,
        traces_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'manual',
        last_checked_at TEXT,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_shipments_group
        ON shipments(group_id);

      CREATE TABLE IF NOT EXISTS alerts (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES product_groups(id) ON DELETE CASCADE,
        group_name TEXT NOT NULL,
        offer_id TEXT NOT NULL,
        platform TEXT NOT NULL,
        type TEXT NOT NULL,
        title TEXT NOT NULL,
        message TEXT NOT NULL,
        old_price REAL,
        new_price REAL NOT NULL,
        is_read INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_reports (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES product_groups(id) ON DELETE CASCADE,
        verdict TEXT NOT NULL,
        headline TEXT NOT NULL,
        recommended_offer_id TEXT,
        recommended_platform TEXT,
        summary TEXT NOT NULL,
        unit_insight TEXT NOT NULL,
        pros_json TEXT NOT NULL,
        risks_json TEXT NOT NULL,
        checklist_json TEXT NOT NULL,
        source TEXT NOT NULL,
        model_name TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS ai_messages (
        id TEXT PRIMARY KEY,
        group_id TEXT NOT NULL REFERENCES product_groups(id) ON DELETE CASCADE,
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'local',
        created_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_ai_messages_group
        ON ai_messages(group_id, created_at);

      CREATE TABLE IF NOT EXISTS ai_sessions (
        id TEXT PRIMARY KEY,
        title TEXT NOT NULL DEFAULT '新对话',
        bound_group_id TEXT,
        summary TEXT NOT NULL DEFAULT '',
        summary_upto_msg_id TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS user_memories (
        id TEXT PRIMARY KEY,
        category TEXT NOT NULL DEFAULT 'general',
        content TEXT NOT NULL,
        source TEXT NOT NULL DEFAULT 'auto',
        source_session_id TEXT,
        enabled INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS global_ai_messages (
        id TEXT PRIMARY KEY,
        session_id TEXT NOT NULL DEFAULT '',
        role TEXT NOT NULL,
        content TEXT NOT NULL,
        image_url TEXT NOT NULL DEFAULT '',
        thinking TEXT NOT NULL DEFAULT '',
        steps_json TEXT NOT NULL DEFAULT '[]',
        duration_ms INTEGER,
        suggested_keywords_json TEXT NOT NULL DEFAULT '[]',
        follow_up_questions_json TEXT NOT NULL DEFAULT '[]',
        saved_memories_json TEXT NOT NULL DEFAULT '[]',
        web_sources_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL DEFAULT 'local',
        model_name TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_history (
        id TEXT PRIMARY KEY,
        keyword TEXT NOT NULL,
        engine TEXT NOT NULL,
        result_count INTEGER NOT NULL DEFAULT 0,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS search_cache (
        keyword_norm TEXT PRIMARY KEY,
        keyword TEXT NOT NULL,
        engine TEXT NOT NULL,
        results_json TEXT NOT NULL,
        elapsed_ms INTEGER NOT NULL DEFAULT 0,
        updated_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS settings (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);
  }

  private getTableColumns(table: string): Set<string> {
    const rows = this.db
      .prepare(`PRAGMA table_info(${table})`)
      .all() as Array<{ name: string }>;
    return new Set(rows.map((r) => r.name));
  }

  private migrateSchema(): void {
    const groupCols = this.getTableColumns('product_groups');
    const groupMigrations: Array<[string, string]> = [
      ['status', "TEXT NOT NULL DEFAULT 'watching'"],
      ['purchased_price', 'REAL'],
      ['purchased_platform', 'TEXT'],
      ['purchased_at', 'TEXT'],
      ['price_protect_until', 'TEXT'],
      ['review_excerpt', "TEXT NOT NULL DEFAULT ''"],
    ];
    for (const [col, def] of groupMigrations) {
      if (!groupCols.has(col)) {
        this.db.exec(`ALTER TABLE product_groups ADD COLUMN ${col} ${def};`);
      }
    }

    const offerCols = this.getTableColumns('platform_offers');
    const offerMigrations: Array<[string, string]> = [
      ['canonical_key', "TEXT NOT NULL DEFAULT ''"],
      ['image_url', "TEXT NOT NULL DEFAULT ''"],
      ['promo_rules_json', "TEXT NOT NULL DEFAULT '{}'"],
      ['sku_options_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['sku_groups_json', "TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [col, def] of offerMigrations) {
      if (!offerCols.has(col)) {
        this.db.exec(`ALTER TABLE platform_offers ADD COLUMN ${col} ${def};`);
      }
    }

    const guideCols = this.getTableColumns('global_ai_messages');
    const guideMigrations: Array<[string, string]> = [
      ['session_id', "TEXT NOT NULL DEFAULT ''"],
      ['image_url', "TEXT NOT NULL DEFAULT ''"],
      ['thinking', "TEXT NOT NULL DEFAULT ''"],
      ['steps_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['duration_ms', 'INTEGER'],
      ['saved_memories_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['web_sources_json', "TEXT NOT NULL DEFAULT '[]'"],
      ['follow_up_questions_json', "TEXT NOT NULL DEFAULT '[]'"],
    ];
    for (const [col, def] of guideMigrations) {
      if (!guideCols.has(col)) {
        this.db.exec(`ALTER TABLE global_ai_messages ADD COLUMN ${col} ${def};`);
      }
    }

    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_global_ai_msg_session ON global_ai_messages(session_id, created_at);'
    );

    // Migrate legacy single-stream global_ai_messages into an isolated legacy session
    const legacyCountRow = this.db
      .prepare("SELECT COUNT(*) AS cnt FROM global_ai_messages WHERE session_id = ''")
      .get() as { cnt: number };
    if (legacyCountRow.cnt > 0) {
      const legacyId = 'aisess_legacy';
      const existingLegacy = this.db
        .prepare('SELECT id FROM ai_sessions WHERE id = ?')
        .get(legacyId);
      if (!existingLegacy) {
        const firstUserRow = this.db
          .prepare(
            "SELECT content FROM global_ai_messages WHERE session_id = '' AND role = 'user' ORDER BY created_at ASC LIMIT 1"
          )
          .get() as { content: string } | undefined;
        const rangeRow = this.db
          .prepare(
            "SELECT MIN(created_at) AS min_ts, MAX(created_at) AS max_ts FROM global_ai_messages WHERE session_id = ''"
          )
          .get() as { min_ts: string | null; max_ts: string | null };
        const nowIso = new Date().toISOString();
        const title =
          firstUserRow?.content?.replace(/\s+/g, ' ').trim().slice(0, 22) || '历史对话';
        this.db
          .prepare(
            `INSERT INTO ai_sessions (id, title, bound_group_id, summary, summary_upto_msg_id, pinned, created_at, updated_at)
             VALUES (?, ?, NULL, '', NULL, 0, ?, ?)`
          )
          .run(legacyId, title, rangeRow.min_ts || nowIso, rangeRow.max_ts || nowIso);
      }
      this.db
        .prepare("UPDATE global_ai_messages SET session_id = ? WHERE session_id = ''")
        .run(legacyId);
    }

    this.db.exec(
      'CREATE INDEX IF NOT EXISTS idx_offers_canonical ON platform_offers(canonical_key);'
    );

    // Backfill empty canonical_key for existing offers with URLs
    const missing = this.db
      .prepare("SELECT id, platform, url FROM platform_offers WHERE canonical_key = '' AND url != ''")
      .all() as Array<{ id: string; platform: string; url: string }>;
    if (missing.length > 0) {
      const stmt = this.db.prepare('UPDATE platform_offers SET canonical_key = ? WHERE id = ?');
      for (const row of missing) {
        const key = canonicalOfferKey(row.platform as Platform, row.url);
        if (key) stmt.run(key, row.id);
      }
    }

    this.mergeSameNameGroups();
    this.cleanupOfferMetadata();
  }

  private mapGroup(row: Record<string, unknown>): ProductGroup {
    return {
      id: String(row.id),
      name: String(row.name),
      category: String(row.category ?? ''),
      targetPrice:
        row.target_price === null || row.target_price === undefined
          ? null
          : Number(row.target_price),
      specSummary: String(row.spec_summary ?? ''),
      notes: String(row.notes ?? ''),
      imageUrl: String(row.image_url ?? ''),
      status: (String(row.status || 'watching') as GroupStatus),
      purchasedPrice:
        row.purchased_price === null || row.purchased_price === undefined
          ? null
          : Number(row.purchased_price),
      purchasedPlatform: row.purchased_platform
        ? (String(row.purchased_platform) as Platform)
        : null,
      purchasedAt: row.purchased_at ? String(row.purchased_at) : null,
      priceProtectUntil: row.price_protect_until
        ? String(row.price_protect_until)
        : null,
      reviewExcerpt: String(row.review_excerpt ?? ''),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapOffer(row: Record<string, unknown>): PlatformOffer {
    let promoRules: PromoRules = {};
    let skuOptions: OfferSkuOption[] = [];
    let skuGroups: OfferSkuGroup[] = [];
    try {
      promoRules = JSON.parse(String(row.promo_rules_json || '{}')) as PromoRules;
    } catch {
      promoRules = {};
    }
    try {
      const parsed = JSON.parse(String(row.sku_options_json || '[]')) as OfferSkuOption[];
      if (Array.isArray(parsed)) skuOptions = parsed;
    } catch {
      skuOptions = [];
    }
    try {
      const parsedGroups = JSON.parse(String(row.sku_groups_json || '[]')) as OfferSkuGroup[];
      if (Array.isArray(parsedGroups)) skuGroups = parsedGroups;
    } catch {
      skuGroups = [];
    }
    return {
      id: String(row.id),
      groupId: String(row.group_id),
      platform: String(row.platform) as Platform,
      shopName: String(row.shop_name ?? ''),
      title: String(row.title),
      url: String(row.url ?? ''),
      canonicalKey: String(row.canonical_key ?? ''),
      imageUrl: String(row.image_url ?? ''),
      skuLabel: String(row.sku_label ?? ''),
      skuOptions,
      skuGroups,
      specQty: Number(row.spec_qty ?? 1),
      specUnit: String(row.spec_unit ?? '件'),
      listPrice: Number(row.list_price),
      fullReduction: Number(row.full_reduction ?? 0),
      coupon: Number(row.coupon ?? 0),
      subsidy: Number(row.subsidy ?? 0),
      cashback: Number(row.cashback ?? 0),
      shippingFee: Number(row.shipping_fee ?? 0),
      promoRules,
      isOfficial: Boolean(row.is_official),
      inStock: Boolean(row.in_stock),
      source: String(row.source ?? 'manual') as OfferSource,
      lastCheckedAt: String(row.last_checked_at),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  private mapSnapshot(row: Record<string, unknown>): PriceSnapshot {
    return {
      id: String(row.id),
      offerId: String(row.offer_id),
      groupId: String(row.group_id),
      platform: String(row.platform) as Platform,
      listPrice: Number(row.list_price),
      netPrice: Number(row.net_price),
      note: String(row.note ?? ''),
      recordedAt: String(row.recorded_at),
    };
  }

  private mapAlert(row: Record<string, unknown>): AlertRecord {
    return {
      id: String(row.id),
      groupId: String(row.group_id),
      groupName: String(row.group_name),
      offerId: String(row.offer_id),
      platform: String(row.platform) as Platform,
      type: String(row.type) as AlertType,
      title: String(row.title),
      message: String(row.message),
      oldPrice:
        row.old_price === null || row.old_price === undefined
          ? null
          : Number(row.old_price),
      newPrice: Number(row.new_price),
      isRead: Boolean(row.is_read),
      createdAt: String(row.created_at),
    };
  }

  private mapAdvice(row: Record<string, unknown>): AiAdviceReport {
    return {
      id: String(row.id),
      groupId: String(row.group_id),
      verdict: String(row.verdict) as AiAdviceReport['verdict'],
      headline: String(row.headline),
      recommendedOfferId: row.recommended_offer_id ? String(row.recommended_offer_id) : null,
      recommendedPlatform: row.recommended_platform
        ? (String(row.recommended_platform) as Platform)
        : null,
      summary: String(row.summary),
      unitInsight: String(row.unit_insight),
      pros: JSON.parse(String(row.pros_json || '[]')),
      risks: JSON.parse(String(row.risks_json || '[]')),
      checklist: JSON.parse(String(row.checklist_json || '[]')),
      source: String(row.source) as 'llm' | 'local',
      modelName: row.model_name ? String(row.model_name) : null,
      createdAt: String(row.created_at),
    };
  }

  listGroupsRaw(): ProductGroup[] {
    const rows = this.db
      .prepare('SELECT * FROM product_groups ORDER BY updated_at DESC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGroup(r));
  }

  getGroupById(id: string): ProductGroup | null {
    const row = this.db
      .prepare('SELECT * FROM product_groups WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapGroup(row) : null;
  }

  findGroupByName(name: string): ProductGroup | null {
    const clean = (name || '').trim().toLowerCase();
    if (!clean) return null;
    const row = this.db
      .prepare('SELECT * FROM product_groups WHERE LOWER(TRIM(name)) = ? ORDER BY created_at ASC LIMIT 1')
      .get(clean) as Record<string, unknown> | undefined;
    return row ? this.mapGroup(row) : null;
  }

  mergeGroupInto(sourceGroupId: string, targetGroupId: string): ProductGroup | null {
    if (!sourceGroupId || !targetGroupId || sourceGroupId === targetGroupId) {
      return this.getGroupById(targetGroupId);
    }
    const source = this.getGroupById(sourceGroupId);
    const target = this.getGroupById(targetGroupId);
    if (!source || !target) return null;

    this.db.exec('BEGIN IMMEDIATE;');
    try {
      const sourceOffers = this.listOffersByGroup(sourceGroupId);
      for (const offer of sourceOffers) {
        const dupInTarget = offer.canonicalKey
          ? this.findOfferByCanonicalKey(offer.canonicalKey, targetGroupId)
          : null;
        if (dupInTarget) {
          // Reassign snapshots to surviving offer, then remove duplicate offer
          this.db
            .prepare('UPDATE price_snapshots SET offer_id = ?, group_id = ? WHERE offer_id = ?')
            .run(dupInTarget.id, targetGroupId, offer.id);
          this.db.prepare('DELETE FROM platform_offers WHERE id = ?').run(offer.id);
        } else {
          this.db
            .prepare('UPDATE platform_offers SET group_id = ? WHERE id = ?')
            .run(targetGroupId, offer.id);
          this.db
            .prepare('UPDATE price_snapshots SET group_id = ? WHERE offer_id = ?')
            .run(targetGroupId, offer.id);
        }
      }

      // 若目标组暂无物流记录，把源组的物流单迁移过来，避免 DELETE CASCADE 静默丢失运单
      const targetShipment = this.db
        .prepare('SELECT id FROM shipments WHERE group_id = ? LIMIT 1')
        .get(targetGroupId);
      if (!targetShipment) {
        this.db
          .prepare('UPDATE shipments SET group_id = ? WHERE group_id = ?')
          .run(targetGroupId, sourceGroupId);
      }

      this.db
        .prepare('UPDATE ai_sessions SET bound_group_id = ? WHERE bound_group_id = ?')
        .run(targetGroupId, sourceGroupId);
      this.db
        .prepare('UPDATE alerts SET group_id = ?, group_name = ? WHERE group_id = ?')
        .run(targetGroupId, target.name, sourceGroupId);
      this.db
        .prepare('UPDATE ai_messages SET group_id = ? WHERE group_id = ?')
        .run(targetGroupId, sourceGroupId);
      this.db
        .prepare('UPDATE ai_reports SET group_id = ? WHERE group_id = ?')
        .run(targetGroupId, sourceGroupId);

      if (!target.imageUrl && source.imageUrl) {
        this.db
          .prepare('UPDATE product_groups SET image_url = ? WHERE id = ?')
          .run(source.imageUrl, targetGroupId);
      }

      this.db
        .prepare('UPDATE product_groups SET updated_at = ? WHERE id = ?')
        .run(new Date().toISOString(), targetGroupId);
      this.db.prepare('DELETE FROM product_groups WHERE id = ?').run(sourceGroupId);

      this.db.exec('COMMIT;');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors
      }
      throw err;
    }

    return this.getGroupById(targetGroupId);
  }

  mergeSameNameGroups(): number {
    const rows = this.db
      .prepare('SELECT id, name FROM product_groups ORDER BY created_at ASC')
      .all() as Array<{ id: string; name: string }>;
    const byName = new Map<string, string[]>();
    for (const r of rows) {
      const key = (r.name || '').trim().toLowerCase();
      if (!key) continue;
      const list = byName.get(key) ?? [];
      list.push(r.id);
      byName.set(key, list);
    }

    let mergedCount = 0;
    for (const ids of byName.values()) {
      if (ids.length <= 1) continue;
      const primaryId = ids[0];
      for (let i = 1; i < ids.length; i++) {
        this.mergeGroupInto(ids[i], primaryId);
        mergedCount++;
      }
    }
    return mergedCount;
  }

  cleanupOfferMetadata(): number {
    const rows = this.db
      .prepare(
        `SELECT o.id, o.platform, o.shop_name, o.title, o.url, o.canonical_key, o.sku_label, g.name AS group_name
         FROM platform_offers o
         LEFT JOIN product_groups g ON g.id = o.group_id`
      )
      .all() as Array<{
      id: string;
      platform: string;
      shop_name: string;
      title: string;
      url: string;
      canonical_key: string;
      sku_label: string;
      group_name: string | null;
    }>;

    const stmt = this.db.prepare(
      'UPDATE platform_offers SET shop_name = ?, title = ?, url = ?, canonical_key = ?, sku_label = ? WHERE id = ?'
    );
    let updatedCount = 0;

    for (const row of rows) {
      const cleanShop = sanitizeShopName(row.shop_name);
      const sanitizedTitle = sanitizeProductTitle(row.title);
      let cleanTitle = row.title;
      if (isGarbageProductTitle(row.title)) {
        cleanTitle = (row.group_name || '').trim() || row.title;
      } else if (sanitizedTitle) {
        cleanTitle = sanitizedTitle;
      }
      const cleanUrl = normalizeProductUrl(row.url);
      const cleanCanonical = cleanUrl
        ? canonicalOfferKey(row.platform as Platform, cleanUrl) || row.canonical_key
        : row.canonical_key;
      const cleanSku =
        (row.sku_label || '').trim() || extractModelVariantFromText(cleanTitle);

      if (
        cleanShop !== row.shop_name ||
        cleanTitle !== row.title ||
        cleanUrl !== row.url ||
        cleanCanonical !== row.canonical_key ||
        cleanSku !== row.sku_label
      ) {
        stmt.run(cleanShop, cleanTitle, cleanUrl, cleanCanonical, cleanSku, row.id);
        updatedCount++;
      }
    }
    return updatedCount;
  }

  listOffersByGroup(groupId: string): PlatformOffer[] {
    const rows = this.db
      .prepare('SELECT * FROM platform_offers WHERE group_id = ? ORDER BY created_at ASC')
      .all(groupId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapOffer(r));
  }

  getOfferById(offerId: string): PlatformOffer | null {
    const row = this.db
      .prepare('SELECT * FROM platform_offers WHERE id = ?')
      .get(offerId) as Record<string, unknown> | undefined;
    return row ? this.mapOffer(row) : null;
  }

  findOffersByCanonicalKey(canonicalKey: string, groupId?: string): PlatformOffer[] {
    if (!canonicalKey) return [];
    const rows = groupId
      ? (this.db
          .prepare('SELECT * FROM platform_offers WHERE canonical_key = ? AND group_id = ? ORDER BY updated_at DESC')
          .all(canonicalKey, groupId) as Array<Record<string, unknown>>)
      : (this.db
          .prepare('SELECT * FROM platform_offers WHERE canonical_key = ? ORDER BY updated_at DESC')
          .all(canonicalKey) as Array<Record<string, unknown>>);
    return rows.map((r) => this.mapOffer(r));
  }

  findOfferByCanonicalKey(canonicalKey: string, groupId?: string): PlatformOffer | null {
    return this.findOffersByCanonicalKey(canonicalKey, groupId)[0] ?? null;
  }

  listSnapshotsByGroup(groupId: string): PriceSnapshot[] {
    const rows = this.db
      .prepare('SELECT * FROM price_snapshots WHERE group_id = ? ORDER BY recorded_at ASC')
      .all(groupId) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSnapshot(r));
  }

  getSnapshotById(id: string): PriceSnapshot | null {
    const row = this.db
      .prepare('SELECT * FROM price_snapshots WHERE id = ?')
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapSnapshot(row) : null;
  }

  updateSnapshot(
    id: string,
    patch: Partial<{ listPrice: number; netPrice: number; note: string }>
  ): PriceSnapshot | null {
    const existing = this.getSnapshotById(id);
    if (!existing) return null;
    this.db
      .prepare(
        'UPDATE price_snapshots SET list_price = ?, net_price = ?, note = ? WHERE id = ?'
      )
      .run(
        patch.listPrice !== undefined ? Number(patch.listPrice) : existing.listPrice,
        patch.netPrice !== undefined ? Number(patch.netPrice) : existing.netPrice,
        patch.note !== undefined ? patch.note : existing.note,
        id
      );
    return this.getSnapshotById(id);
  }

  deleteSnapshot(id: string): PriceSnapshot | null {
    const existing = this.getSnapshotById(id);
    if (!existing) return null;
    this.db.prepare('DELETE FROM price_snapshots WHERE id = ?').run(id);
    return existing;
  }

  listGroupSummaries(): GroupSummary[] {
    const groups = this.listGroupsRaw();
    const settings = this.getSettings();
    const thresholdHours = settings.logisticsStalledHours;
    return groups.map((group) => {
      const offers = this.listOffersByGroup(group.id);
      const ranked = enrichAndRankOffers(offers, 'netPrice');
      const rankedUnit = enrichAndRankOffers(offers, 'unitPrice');
      const snapshots = this.listSnapshotsByGroup(group.id);

      const best = ranked[0] ?? null;
      const bestUnit = rankedUnit.find((o) => o.breakdown.unitPrice !== null) ?? null;
      const lowestNetPrice = best ? best.breakdown.netPrice : null;

      const health = analyzePriceHistory(snapshots, lowestNetPrice, group.targetPrice);
      const priceProtect = evaluatePriceProtection(group, ranked);
      const shipment = this.getShipmentByGroupId(group.id, thresholdHours);

      const dayMap = new Map<string, number>();
      for (const s of snapshots) {
        const day = s.recordedAt.slice(0, 10);
        const cur = dayMap.get(day);
        if (cur === undefined || s.netPrice < cur) dayMap.set(day, s.netPrice);
      }
      const dailyPoints = Array.from(dayMap.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([, v]) => v);
      const sparkline = dailyPoints.slice(-16);

      const resolvedGroupImage =
        group.imageUrl || offers.find((o) => Boolean(o.imageUrl))?.imageUrl || '';

      const shipmentStalled = Boolean(
        shipment &&
          shipment.status !== 'delivered' &&
          (shipment.status === 'exception' ||
            (shipment.stalledHours !== null && shipment.stalledHours >= thresholdHours))
      );

      return {
        ...group,
        imageUrl: resolvedGroupImage,
        lowestNetPrice,
        lowestUnitPrice: bestUnit?.breakdown.unitPrice ?? null,
        lowestUnitLabel: bestUnit?.breakdown.unitLabel ?? null,
        cheapestPlatform: best ? best.platform : null,
        cheapestOfferTitle: best ? best.shopName || best.title : null,
        offerCount: offers.length,
        targetReached: health.targetReached,
        fakeDiscountDetected: health.fakeDiscountDetected,
        sparkline,
        priceProtectDaysLeft: priceProtect.daysLeft,
        priceProtectClaimable: priceProtect.claimableAmount,
        shipmentStatus: shipment ? shipment.status : null,
        shipmentTrackingNo: shipment ? shipment.trackingNo : '',
        shipmentCarrierName: shipment ? shipment.carrierName : '',
        shipmentLatestTrace: shipment ? shipment.latestTrace : '',
        shipmentStalled,
        shipmentStalledHours: shipment ? shipment.stalledHours : null,
      };
    });
  }

  getGroupDetail(
    groupId: string,
    sortBy: 'netPrice' | 'unitPrice' = 'netPrice'
  ): GroupDetail | null {
    const group = this.getGroupById(groupId);
    if (!group) return null;

    const rawOffers = this.listOffersByGroup(groupId);
    const offers = enrichAndRankOffers(rawOffers, sortBy);
    const snapshots = this.listSnapshotsByGroup(groupId);
    const inStock = offers.filter((o) => o.inStock);
    const lowest =
      inStock.length > 0 ? Math.min(...inStock.map((o) => o.breakdown.netPrice)) : null;
    const health = analyzePriceHistory(snapshots, lowest, group.targetPrice);
    const latestAdvice = this.getLatestAdvice(groupId);
    const messages = this.listAiMessages(groupId);
    const priceProtect = evaluatePriceProtection(group, offers);
    const shipment = this.getShipmentByGroupId(groupId);

    return {
      group,
      offers,
      snapshots,
      health,
      latestAdvice,
      messages,
      priceProtect,
      shipment,
    };
  }

  private mapShipment(row: Record<string, unknown>, _stalledThresholdHours?: number): ShipmentRecord {
    let traces: LogisticsTraceNode[] = [];
    try {
      const parsed = JSON.parse(String(row.traces_json || '[]')) as LogisticsTraceNode[];
      if (Array.isArray(parsed)) traces = parsed;
    } catch {
      traces = [];
    }
    const status = (String(row.status || 'pending_ship') as LogisticsStatus);
    const latestTraceAt = row.latest_trace_at ? String(row.latest_trace_at) : null;
    const createdAt = String(row.created_at);
    const updatedAt = String(row.updated_at);
    const stalledHours = computeStalledHours({
      status,
      latestTraceAt,
      createdAt,
      updatedAt,
    });
    const carrierCode = String(row.carrier_code || 'auto');
    const carrierName = getCarrierName(carrierCode, String(row.carrier_name || ''));

    return {
      id: String(row.id),
      groupId: String(row.group_id),
      platform: String(row.platform || 'other') as Platform,
      orderId: String(row.order_id || ''),
      trackingNo: String(row.tracking_no || ''),
      carrierCode,
      carrierName,
      phoneLast4: String(row.phone_last4 || ''),
      orderUrl: String(row.order_url || ''),
      status,
      latestTrace: String(row.latest_trace || ''),
      latestTraceAt,
      traces,
      source: (String(row.source || 'manual') as 'manual' | 'api' | 'desktop' | 'extension'),
      stalledHours,
      lastCheckedAt: row.last_checked_at ? String(row.last_checked_at) : null,
      createdAt,
      updatedAt,
    };
  }

  getShipmentByGroupId(groupId: string, stalledThresholdHours?: number): ShipmentRecord | null {
    const row = this.db
      .prepare('SELECT * FROM shipments WHERE group_id = ?')
      .get(groupId) as Record<string, unknown> | undefined;
    return row ? this.mapShipment(row, stalledThresholdHours) : null;
  }

  listActiveShipments(): ShipmentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT s.* FROM shipments s
         JOIN product_groups g ON g.id = s.group_id
         WHERE g.status = 'purchased' AND s.status != 'delivered'
         ORDER BY s.updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShipment(r));
  }

  listAllShipments(): ShipmentRecord[] {
    const rows = this.db
      .prepare(
        `SELECT s.* FROM shipments s
         JOIN product_groups g ON g.id = s.group_id
         ORDER BY s.updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapShipment(r));
  }

  upsertShipment(
    groupId: string,
    patch: Partial<{
      platform: Platform;
      orderId: string;
      trackingNo: string;
      carrierCode: string;
      carrierName: string;
      phoneLast4: string;
      orderUrl: string;
      status: LogisticsStatus;
      latestTrace: string;
      latestTraceAt: string | null;
      traces: LogisticsTraceNode[];
      source: 'manual' | 'api' | 'desktop' | 'extension';
      lastCheckedAt: string | null;
    }>
  ): { prev: ShipmentRecord | null; shipment: ShipmentRecord } {
    const prev = this.getShipmentByGroupId(groupId);
    const now = new Date().toISOString();

    const trackingNo = (
      patch.trackingNo !== undefined ? patch.trackingNo : prev?.trackingNo ?? ''
    ).trim();
    let carrierCode = (
      patch.carrierCode !== undefined ? patch.carrierCode : prev?.carrierCode ?? 'auto'
    )
      .trim()
      .toLowerCase();
    let carrierName = (
      patch.carrierName !== undefined ? patch.carrierName : prev?.carrierName ?? ''
    ).trim();

    if (trackingNo && (!carrierCode || carrierCode === 'auto')) {
      const guessed = guessCarrierFromTrackingNo(trackingNo);
      if (guessed.code !== 'auto') {
        carrierCode = guessed.code;
        if (!carrierName) carrierName = guessed.name;
      }
    }
    carrierName = getCarrierName(carrierCode, carrierName);

    const platform = patch.platform ?? prev?.platform ?? 'other';
    const orderId = (patch.orderId !== undefined ? patch.orderId : prev?.orderId ?? '').trim();
    const phoneLast4 = (
      patch.phoneLast4 !== undefined ? patch.phoneLast4 : prev?.phoneLast4 ?? ''
    ).trim();
    const orderUrl = (patch.orderUrl !== undefined ? patch.orderUrl : prev?.orderUrl ?? '').trim();
    const status = patch.status ?? prev?.status ?? (trackingNo ? 'in_transit' : 'pending_ship');
    const latestTrace = (
      patch.latestTrace !== undefined ? patch.latestTrace : prev?.latestTrace ?? ''
    ).trim();
    const latestTraceAt =
      patch.latestTraceAt !== undefined
        ? patch.latestTraceAt
        : prev?.latestTraceAt ?? (latestTrace ? now : null);
    const traces = patch.traces !== undefined ? patch.traces : prev?.traces ?? [];
    const source = patch.source ?? prev?.source ?? 'manual';
    const lastCheckedAt =
      patch.lastCheckedAt !== undefined ? patch.lastCheckedAt : prev?.lastCheckedAt ?? null;

    if (!prev) {
      const id = uid('shp');
      this.db
        .prepare(
          `INSERT INTO shipments
           (id, group_id, platform, order_id, tracking_no, carrier_code, carrier_name, phone_last4, order_url,
            status, latest_trace, latest_trace_at, traces_json, source, last_checked_at, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          id,
          groupId,
          platform,
          orderId,
          trackingNo,
          carrierCode || 'auto',
          carrierName,
          phoneLast4,
          orderUrl,
          status,
          latestTrace,
          latestTraceAt,
          JSON.stringify(traces),
          source,
          lastCheckedAt,
          now,
          now
        );
    } else {
      this.db
        .prepare(
          `UPDATE shipments
           SET platform = ?, order_id = ?, tracking_no = ?, carrier_code = ?, carrier_name = ?,
               phone_last4 = ?, order_url = ?, status = ?, latest_trace = ?, latest_trace_at = ?,
               traces_json = ?, source = ?, last_checked_at = ?, updated_at = ?
           WHERE group_id = ?`
        )
        .run(
          platform,
          orderId,
          trackingNo,
          carrierCode || 'auto',
          carrierName,
          phoneLast4,
          orderUrl,
          status,
          latestTrace,
          latestTraceAt,
          JSON.stringify(traces),
          source,
          lastCheckedAt,
          now,
          groupId
        );
    }

    return { prev, shipment: this.getShipmentByGroupId(groupId)! };
  }

  deleteShipmentByGroupId(groupId: string): boolean {
    const info = this.db.prepare('DELETE FROM shipments WHERE group_id = ?').run(groupId);
    return Number(info.changes ?? 0) > 0;
  }

  createGroup(input: {
    id?: string;
    name: string;
    category?: string;
    targetPrice?: number | null;
    specSummary?: string;
    notes?: string;
    imageUrl?: string;
    status?: GroupStatus;
    purchasedPrice?: number | null;
    purchasedPlatform?: Platform | null;
    purchasedAt?: string | null;
    priceProtectUntil?: string | null;
    reviewExcerpt?: string;
  }): ProductGroup {
    const now = new Date().toISOString();
    const id = input.id ?? uid('grp');
    this.db
      .prepare(
        `INSERT INTO product_groups
         (id, name, category, target_price, spec_summary, notes, image_url,
          status, purchased_price, purchased_platform, purchased_at, price_protect_until, review_excerpt,
          created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.name.trim(),
        (input.category ?? '数码家电').trim(),
        input.targetPrice ?? null,
        (input.specSummary ?? '').trim(),
        (input.notes ?? '').trim(),
        (input.imageUrl ?? '').trim(),
        input.status ?? 'watching',
        input.purchasedPrice ?? null,
        input.purchasedPlatform ?? null,
        input.purchasedAt ?? null,
        input.priceProtectUntil ?? null,
        (input.reviewExcerpt ?? '').trim(),
        now,
        now
      );
    return this.getGroupById(id)!;
  }

  updateGroup(
    id: string,
    patch: Partial<{
      name: string;
      category: string;
      targetPrice: number | null;
      specSummary: string;
      notes: string;
      imageUrl: string;
      status: GroupStatus;
      purchasedPrice: number | null;
      purchasedPlatform: Platform | null;
      purchasedAt: string | null;
      priceProtectUntil: string | null;
      reviewExcerpt: string;
    }>
  ): ProductGroup | null {
    const existing = this.getGroupById(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    this.db
      .prepare(
        `UPDATE product_groups
         SET name = ?, category = ?, target_price = ?, spec_summary = ?, notes = ?, image_url = ?,
             status = ?, purchased_price = ?, purchased_platform = ?, purchased_at = ?, price_protect_until = ?, review_excerpt = ?,
             updated_at = ?
         WHERE id = ?`
      )
      .run(
        patch.name !== undefined ? patch.name.trim() : existing.name,
        patch.category !== undefined ? patch.category.trim() : existing.category,
        patch.targetPrice !== undefined ? patch.targetPrice : existing.targetPrice,
        patch.specSummary !== undefined ? patch.specSummary.trim() : existing.specSummary,
        patch.notes !== undefined ? patch.notes.trim() : existing.notes,
        patch.imageUrl !== undefined ? patch.imageUrl.trim() : existing.imageUrl,
        patch.status !== undefined ? patch.status : existing.status,
        patch.purchasedPrice !== undefined ? patch.purchasedPrice : existing.purchasedPrice,
        patch.purchasedPlatform !== undefined
          ? patch.purchasedPlatform
          : existing.purchasedPlatform,
        patch.purchasedAt !== undefined ? patch.purchasedAt : existing.purchasedAt,
        patch.priceProtectUntil !== undefined
          ? patch.priceProtectUntil
          : existing.priceProtectUntil,
        patch.reviewExcerpt !== undefined
          ? patch.reviewExcerpt.trim()
          : existing.reviewExcerpt,
        now,
        id
      );
    return this.getGroupById(id);
  }

  deleteGroup(id: string): boolean {
    const res = this.db.prepare('DELETE FROM product_groups WHERE id = ?').run(id);
    return res.changes > 0;
  }

  createOffer(
    groupId: string,
    input: {
      id?: string;
      platform: Platform;
      shopName?: string;
      title: string;
      url?: string;
      canonicalKey?: string;
      imageUrl?: string;
      skuLabel?: string;
      skuOptions?: OfferSkuOption[];
      skuGroups?: OfferSkuGroup[];
      specQty?: number;
      specUnit?: string;
      listPrice: number;
      fullReduction?: number;
      coupon?: number;
      subsidy?: number;
      cashback?: number;
      shippingFee?: number;
      promoRules?: PromoRules;
      isOfficial?: boolean;
      inStock?: boolean;
      source?: OfferSource;
    },
    recordInitialSnapshot = true
  ): PlatformOffer {
    const now = new Date().toISOString();
    const id = input.id ?? uid('off');
    const url = (input.url ?? '').trim();
    const canonicalKey =
      input.canonicalKey ?? canonicalOfferKey(input.platform, url);
    const promoRulesJson = JSON.stringify(input.promoRules ?? {});
    const skuOptionsJson = JSON.stringify(input.skuOptions ?? []);
    const skuGroupsJson = JSON.stringify(input.skuGroups ?? []);
    const imageUrl = (input.imageUrl ?? '').trim();
    const skuLabel =
      (input.skuLabel ?? '').trim() || extractModelVariantFromText(input.title);

    this.db
      .prepare(
        `INSERT INTO platform_offers
         (id, group_id, platform, shop_name, title, url, canonical_key, image_url, sku_label, sku_options_json, sku_groups_json, spec_qty, spec_unit,
          list_price, full_reduction, coupon, subsidy, cashback, shipping_fee, promo_rules_json,
          is_official, in_stock, source, last_checked_at, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        groupId,
        input.platform,
        sanitizeShopName(input.shopName ?? ''),
        input.title.trim(),
        url,
        canonicalKey,
        imageUrl,
        skuLabel,
        skuOptionsJson,
        skuGroupsJson,
        Number(input.specQty ?? 1) || 1,
        (input.specUnit ?? '件').trim() || '件',
        Number(input.listPrice),
        Number(input.fullReduction ?? 0),
        Number(input.coupon ?? 0),
        Number(input.subsidy ?? 0),
        Number(input.cashback ?? 0),
        Number(input.shippingFee ?? 0),
        promoRulesJson,
        input.isOfficial ? 1 : 0,
        input.inStock === false ? 0 : 1,
        input.source ?? 'manual',
        now,
        now,
        now
      );

    if (imageUrl) {
      this.db
        .prepare(
          "UPDATE product_groups SET image_url = CASE WHEN image_url = '' THEN ? ELSE image_url END, updated_at = ? WHERE id = ?"
        )
        .run(imageUrl, now, groupId);
    } else {
      this.db
        .prepare('UPDATE product_groups SET updated_at = ? WHERE id = ?')
        .run(now, groupId);
    }

    const created = this.getOfferById(id)!;
    if (recordInitialSnapshot) {
      const breakdown = calculateNetPrice(created);
      this.addSnapshot({
        offerId: created.id,
        groupId,
        platform: created.platform,
        listPrice: created.listPrice,
        netPrice: breakdown.netPrice,
        note: '录入报价',
        recordedAt: now,
      });
    }
    return created;
  }

  updateOffer(
    offerId: string,
    patch: Partial<{
      platform: Platform;
      shopName: string;
      title: string;
      url: string;
      imageUrl: string;
      skuLabel: string;
      skuOptions: OfferSkuOption[];
      skuGroups: OfferSkuGroup[];
      specQty: number;
      specUnit: string;
      listPrice: number;
      fullReduction: number;
      coupon: number;
      subsidy: number;
      cashback: number;
      shippingFee: number;
      promoRules: PromoRules;
      isOfficial: boolean;
      inStock: boolean;
      lastCheckedAt: string;
    }>,
    recordSnapshotIfChanged = true
  ): { offer: PlatformOffer; oldNetPrice: number; newNetPrice: number } | null {
    const existing = this.getOfferById(offerId);
    if (!existing) return null;

    const oldNetPrice = calculateNetPrice(existing).netPrice;
    const now = new Date().toISOString();

    const nextPlatform = patch.platform ?? existing.platform;
    const nextUrl = patch.url !== undefined ? patch.url.trim() : existing.url;
    const nextCanonical =
      nextUrl ? canonicalOfferKey(nextPlatform, nextUrl) || existing.canonicalKey : existing.canonicalKey;

    const nextShopName =
      patch.shopName !== undefined
        ? sanitizeShopName(patch.shopName)
        : existing.shopName;
    let nextTitle = existing.title;
    if (patch.title !== undefined && !isGarbageProductTitle(patch.title)) {
      const sanitized = sanitizeProductTitle(patch.title);
      nextTitle = sanitized || patch.title.trim();
    }

    const next = {
      platform: nextPlatform,
      shopName: nextShopName,
      title: nextTitle,
      url: nextUrl,
      canonicalKey: nextCanonical,
      imageUrl: patch.imageUrl !== undefined ? patch.imageUrl.trim() : (existing.imageUrl ?? ''),
      skuLabel: patch.skuLabel !== undefined ? patch.skuLabel.trim() : existing.skuLabel,
      skuOptions: patch.skuOptions !== undefined ? patch.skuOptions : (existing.skuOptions ?? []),
      skuGroups: patch.skuGroups !== undefined ? patch.skuGroups : (existing.skuGroups ?? []),
      specQty: patch.specQty !== undefined ? Number(patch.specQty) || 1 : existing.specQty,
      specUnit: patch.specUnit !== undefined ? patch.specUnit.trim() || '件' : existing.specUnit,
      listPrice: patch.listPrice !== undefined ? Number(patch.listPrice) : existing.listPrice,
      fullReduction:
        patch.fullReduction !== undefined ? Number(patch.fullReduction) : existing.fullReduction,
      coupon: patch.coupon !== undefined ? Number(patch.coupon) : existing.coupon,
      subsidy: patch.subsidy !== undefined ? Number(patch.subsidy) : existing.subsidy,
      cashback: patch.cashback !== undefined ? Number(patch.cashback) : existing.cashback,
      shippingFee:
        patch.shippingFee !== undefined ? Number(patch.shippingFee) : existing.shippingFee,
      promoRules: patch.promoRules !== undefined ? patch.promoRules : existing.promoRules,
      isOfficial: patch.isOfficial !== undefined ? patch.isOfficial : existing.isOfficial,
      inStock: patch.inStock !== undefined ? patch.inStock : existing.inStock,
      lastCheckedAt: patch.lastCheckedAt ?? now,
    };

    this.db
      .prepare(
        `UPDATE platform_offers
         SET platform = ?, shop_name = ?, title = ?, url = ?, canonical_key = ?, image_url = ?, sku_label = ?,
             sku_options_json = ?, sku_groups_json = ?, spec_qty = ?, spec_unit = ?, list_price = ?, full_reduction = ?,
             coupon = ?, subsidy = ?, cashback = ?, shipping_fee = ?, promo_rules_json = ?,
             is_official = ?, in_stock = ?, last_checked_at = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        next.platform,
        next.shopName,
        next.title,
        next.url,
        next.canonicalKey,
        next.imageUrl,
        next.skuLabel,
        JSON.stringify(next.skuOptions ?? []),
        JSON.stringify(next.skuGroups ?? []),
        next.specQty,
        next.specUnit,
        next.listPrice,
        next.fullReduction,
        next.coupon,
        next.subsidy,
        next.cashback,
        next.shippingFee,
        JSON.stringify(next.promoRules ?? {}),
        next.isOfficial ? 1 : 0,
        next.inStock ? 1 : 0,
        next.lastCheckedAt,
        now,
        offerId
      );

    if (next.imageUrl) {
      this.db
        .prepare(
          "UPDATE product_groups SET image_url = CASE WHEN image_url = '' THEN ? ELSE image_url END, updated_at = ? WHERE id = ?"
        )
        .run(next.imageUrl, now, existing.groupId);
    } else {
      this.db
        .prepare('UPDATE product_groups SET updated_at = ? WHERE id = ?')
        .run(now, existing.groupId);
    }

    const updated = this.getOfferById(offerId)!;
    const newNetPrice = calculateNetPrice(updated).netPrice;

    if (recordSnapshotIfChanged && Math.abs(newNetPrice - oldNetPrice) >= 0.01) {
      this.addSnapshot({
        offerId: updated.id,
        groupId: updated.groupId,
        platform: updated.platform,
        listPrice: updated.listPrice,
        netPrice: newNetPrice,
        note: '更新报价/优惠',
        recordedAt: now,
      });
    }

    return { offer: updated, oldNetPrice, newNetPrice };
  }

  deleteOffer(offerId: string): boolean {
    const res = this.db.prepare('DELETE FROM platform_offers WHERE id = ?').run(offerId);
    return res.changes > 0;
  }

  addSnapshot(input: {
    id?: string;
    offerId: string;
    groupId: string;
    platform: Platform;
    listPrice: number;
    netPrice: number;
    note?: string;
    recordedAt?: string;
  }): PriceSnapshot {
    const id = input.id ?? uid('snap');
    const recordedAt = input.recordedAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO price_snapshots
         (id, offer_id, group_id, platform, list_price, net_price, note, recorded_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.offerId,
        input.groupId,
        input.platform,
        Number(input.listPrice),
        Number(input.netPrice),
        input.note ?? '',
        recordedAt
      );
    return {
      id,
      offerId: input.offerId,
      groupId: input.groupId,
      platform: input.platform,
      listPrice: Number(input.listPrice),
      netPrice: Number(input.netPrice),
      note: input.note ?? '',
      recordedAt,
    };
  }

  listAlerts(limit = 50): AlertRecord[] {
    const rows = this.db
      .prepare('SELECT * FROM alerts ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAlert(r));
  }

  hasRecentAlert(groupId: string, type: AlertType, hours = 24): boolean {
    const cutoff = new Date(Date.now() - hours * 3600_000).toISOString();
    const row = this.db
      .prepare(
        'SELECT id FROM alerts WHERE group_id = ? AND type = ? AND created_at >= ? LIMIT 1'
      )
      .get(groupId, type, cutoff);
    return Boolean(row);
  }

  createAlert(input: {
    id?: string;
    groupId: string;
    groupName: string;
    offerId: string;
    platform: Platform;
    type: AlertType;
    title: string;
    message: string;
    oldPrice?: number | null;
    newPrice: number;
    isRead?: boolean;
    createdAt?: string;
  }): AlertRecord {
    const id = input.id ?? uid('alt');
    const createdAt = input.createdAt ?? new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO alerts
         (id, group_id, group_name, offer_id, platform, type, title, message, old_price, new_price, is_read, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.groupId,
        input.groupName,
        input.offerId,
        input.platform,
        input.type,
        input.title,
        input.message,
        input.oldPrice ?? null,
        Number(input.newPrice),
        input.isRead ? 1 : 0,
        createdAt
      );
    const row = this.db
      .prepare('SELECT * FROM alerts WHERE id = ?')
      .get(id) as Record<string, unknown>;
    return this.mapAlert(row);
  }

  markAlertRead(id: string): boolean {
    const res = this.db.prepare('UPDATE alerts SET is_read = 1 WHERE id = ?').run(id);
    return res.changes > 0;
  }

  markAllAlertsRead(): void {
    this.db.prepare('UPDATE alerts SET is_read = 1').run();
  }

  deleteAlert(id: string): boolean {
    const res = this.db.prepare('DELETE FROM alerts WHERE id = ?').run(id);
    return res.changes > 0;
  }

  clearAlerts(mode: 'read' | 'all' = 'all'): number {
    const res =
      mode === 'read'
        ? this.db.prepare('DELETE FROM alerts WHERE is_read = 1').run()
        : this.db.prepare('DELETE FROM alerts').run();
    return Number(res.changes ?? 0);
  }

  saveAdviceReport(report: AiAdviceReport): AiAdviceReport {
    this.db
      .prepare(
        `INSERT INTO ai_reports
         (id, group_id, verdict, headline, recommended_offer_id, recommended_platform,
          summary, unit_insight, pros_json, risks_json, checklist_json, source, model_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        report.id,
        report.groupId,
        report.verdict,
        report.headline,
        report.recommendedOfferId,
        report.recommendedPlatform,
        report.summary,
        report.unitInsight,
        JSON.stringify(report.pros),
        JSON.stringify(report.risks),
        JSON.stringify(report.checklist),
        report.source,
        report.modelName,
        report.createdAt
      );
    return report;
  }

  getLatestAdvice(groupId: string): AiAdviceReport | null {
    const row = this.db
      .prepare(
        'SELECT * FROM ai_reports WHERE group_id = ? ORDER BY created_at DESC LIMIT 1'
      )
      .get(groupId) as Record<string, unknown> | undefined;
    return row ? this.mapAdvice(row) : null;
  }

  listAiMessages(groupId: string): AiMessage[] {
    const rows = this.db
      .prepare('SELECT * FROM ai_messages WHERE group_id = ? ORDER BY created_at ASC')
      .all(groupId) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      groupId: String(r.group_id),
      role: String(r.role) as 'user' | 'assistant',
      content: String(r.content),
      source: String(r.source || 'local') as 'llm' | 'local',
      createdAt: String(r.created_at),
    }));
  }

  addAiMessage(input: {
    groupId: string;
    role: 'user' | 'assistant';
    content: string;
    source: 'llm' | 'local';
  }): AiMessage {
    const id = uid('msg');
    const createdAt = new Date().toISOString();
    this.db
      .prepare(
        'INSERT INTO ai_messages (id, group_id, role, content, source, created_at) VALUES (?, ?, ?, ?, ?, ?)'
      )
      .run(id, input.groupId, input.role, input.content, input.source, createdAt);
    return {
      id,
      groupId: input.groupId,
      role: input.role,
      content: input.content,
      source: input.source,
      createdAt,
    };
  }

  clearAiMessages(groupId: string): void {
    this.db.prepare('DELETE FROM ai_messages WHERE group_id = ?').run(groupId);
  }

  private mapAiSession(row: Record<string, unknown>, messageCount = 0): AiSession {
    return {
      id: String(row.id),
      title: String(row.title || '新对话'),
      boundGroupId: row.bound_group_id ? String(row.bound_group_id) : null,
      summary: String(row.summary ?? ''),
      summaryUptoMsgId: row.summary_upto_msg_id ? String(row.summary_upto_msg_id) : null,
      pinned: Boolean(row.pinned),
      messageCount: Number(row.message_count ?? messageCount),
      createdAt: String(row.created_at),
      updatedAt: String(row.updated_at),
    };
  }

  listAiSessions(): AiSession[] {
    const rows = this.db
      .prepare(
        `SELECT s.*, COUNT(m.id) AS message_count
         FROM ai_sessions s
         LEFT JOIN global_ai_messages m ON m.session_id = s.id
         GROUP BY s.id
         ORDER BY s.pinned DESC, s.updated_at DESC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAiSession(r));
  }

  getAiSession(id: string): AiSession | null {
    const row = this.db
      .prepare(
        `SELECT s.*, COUNT(m.id) AS message_count
         FROM ai_sessions s
         LEFT JOIN global_ai_messages m ON m.session_id = s.id
         WHERE s.id = ?
         GROUP BY s.id`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAiSession(row) : null;
  }

  createAiSession(input?: { title?: string; boundGroupId?: string | null }): AiSession {
    const id = uid('aisess');
    const now = new Date().toISOString();
    const title = (input?.title ?? '').trim().slice(0, 60) || '新对话';
    const boundGroupId = input?.boundGroupId ?? null;
    this.db
      .prepare(
        `INSERT INTO ai_sessions (id, title, bound_group_id, summary, summary_upto_msg_id, pinned, created_at, updated_at)
         VALUES (?, ?, ?, '', NULL, 0, ?, ?)`
      )
      .run(id, title, boundGroupId, now, now);
    return this.getAiSession(id)!;
  }

  updateAiSession(
    id: string,
    patch: {
      title?: string;
      boundGroupId?: string | null;
      summary?: string;
      summaryUptoMsgId?: string | null;
      pinned?: boolean;
    }
  ): AiSession | null {
    const existing = this.getAiSession(id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextTitle =
      patch.title !== undefined ? patch.title.trim().slice(0, 60) || existing.title : existing.title;
    const nextBoundGroupId =
      patch.boundGroupId !== undefined ? patch.boundGroupId : existing.boundGroupId;
    const nextSummary = patch.summary !== undefined ? patch.summary : existing.summary;
    const nextSummaryUpto =
      patch.summaryUptoMsgId !== undefined ? patch.summaryUptoMsgId : existing.summaryUptoMsgId;
    const nextPinned = patch.pinned !== undefined ? patch.pinned : existing.pinned;

    this.db
      .prepare(
        `UPDATE ai_sessions
         SET title = ?, bound_group_id = ?, summary = ?, summary_upto_msg_id = ?, pinned = ?, updated_at = ?
         WHERE id = ?`
      )
      .run(
        nextTitle,
        nextBoundGroupId,
        nextSummary,
        nextSummaryUpto,
        nextPinned ? 1 : 0,
        now,
        id
      );
    return this.getAiSession(id);
  }

  deleteAiSession(id: string): boolean {
    this.db.prepare('DELETE FROM global_ai_messages WHERE session_id = ?').run(id);
    const res = this.db.prepare('DELETE FROM ai_sessions WHERE id = ?').run(id);
    return res.changes > 0;
  }

  ensureDefaultAiSession(): AiSession {
    const sessions = this.listAiSessions();
    if (sessions.length > 0) return sessions[0];
    return this.createAiSession({ title: '新对话' });
  }

  private mapGlobalAiMessage(r: Record<string, unknown>): GlobalAiMessage {
    let keywords: string[] = [];
    let followUpQuestions: string[] = [];
    let steps: AiGuideStep[] = [];
    let savedMemories: Array<{ id: string; category: UserMemoryCategory; content: string }> = [];
    let webSources: WebSearchSource[] = [];
    try {
      keywords = JSON.parse(String(r.suggested_keywords_json || '[]')) as string[];
    } catch {
      keywords = [];
    }
    try {
      followUpQuestions = JSON.parse(String(r.follow_up_questions_json || '[]')) as string[];
    } catch {
      followUpQuestions = [];
    }
    try {
      steps = JSON.parse(String(r.steps_json || '[]')) as AiGuideStep[];
    } catch {
      steps = [];
    }
    try {
      savedMemories = JSON.parse(String(r.saved_memories_json || '[]')) as Array<{
        id: string;
        category: UserMemoryCategory;
        content: string;
      }>;
    } catch {
      savedMemories = [];
    }
    try {
      webSources = JSON.parse(String(r.web_sources_json || '[]')) as WebSearchSource[];
    } catch {
      webSources = [];
    }
    return {
      id: String(r.id),
      sessionId: r.session_id ? String(r.session_id) : null,
      role: String(r.role) as 'user' | 'assistant',
      content: String(r.content),
      imageUrl: r.image_url ? String(r.image_url) : null,
      thinking: String(r.thinking ?? ''),
      steps: Array.isArray(steps) ? steps : [],
      durationMs:
        r.duration_ms === null || r.duration_ms === undefined
          ? null
          : Number(r.duration_ms),
      suggestedKeywords: Array.isArray(keywords) ? keywords : [],
      followUpQuestions: Array.isArray(followUpQuestions) ? followUpQuestions : [],
      savedMemories: Array.isArray(savedMemories) ? savedMemories : [],
      webSources: Array.isArray(webSources) ? webSources : [],
      source: String(r.source || 'local') as 'llm' | 'local',
      modelName: r.model_name ? String(r.model_name) : null,
      createdAt: String(r.created_at),
    };
  }

  listGlobalAiMessages(limit = 60, sessionId?: string): GlobalAiMessage[] {
    let targetSessionId = sessionId;
    if (!targetSessionId) {
      const latest = this.listAiSessions()[0];
      if (!latest) return [];
      targetSessionId = latest.id;
    }
    const rows = this.db
      .prepare(
        `SELECT * FROM (
           SELECT * FROM global_ai_messages
           WHERE session_id = ?
           ORDER BY created_at DESC
           LIMIT ?
         ) sub ORDER BY created_at ASC`
      )
      .all(targetSessionId, limit) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapGlobalAiMessage(r));
  }

  addGlobalAiMessage(input: {
    sessionId?: string;
    role: 'user' | 'assistant';
    content: string;
    imageUrl?: string | null;
    thinking?: string;
    steps?: AiGuideStep[];
    durationMs?: number | null;
    suggestedKeywords?: string[];
    followUpQuestions?: string[];
    savedMemories?: Array<{ id: string; category: UserMemoryCategory; content: string }>;
    webSources?: WebSearchSource[];
    source: 'llm' | 'local';
    modelName?: string | null;
  }): GlobalAiMessage {
    const resolvedSession =
      (input.sessionId && this.getAiSession(input.sessionId)) || this.ensureDefaultAiSession();
    const id = uid('gmsg');
    const createdAt = new Date().toISOString();
    const keywords = input.suggestedKeywords ?? [];
    const followUpQuestions = input.followUpQuestions ?? [];
    const savedMemories = input.savedMemories ?? [];
    const webSources = input.webSources ?? [];
    const imageUrl = input.imageUrl ?? '';
    const thinking = input.thinking ?? '';
    const steps = input.steps ?? [];
    const durationMs = input.durationMs ?? null;
    this.db
      .prepare(
        `INSERT INTO global_ai_messages
         (id, session_id, role, content, image_url, thinking, steps_json, duration_ms, suggested_keywords_json, follow_up_questions_json, saved_memories_json, web_sources_json, source, model_name, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        resolvedSession.id,
        input.role,
        input.content,
        imageUrl,
        thinking,
        JSON.stringify(steps),
        durationMs,
        JSON.stringify(keywords),
        JSON.stringify(followUpQuestions),
        JSON.stringify(savedMemories),
        JSON.stringify(webSources),
        input.source,
        input.modelName ?? null,
        createdAt
      );

    // Update session timestamp and auto-title on first user message
    const shouldAutoTitle =
      input.role === 'user' && (resolvedSession.title === '新对话' || !resolvedSession.title);
    const nextTitle = shouldAutoTitle
      ? input.content.replace(/\s+/g, ' ').trim().slice(0, 22) || '新对话'
      : resolvedSession.title;
    this.db
      .prepare('UPDATE ai_sessions SET title = ?, updated_at = ? WHERE id = ?')
      .run(nextTitle, createdAt, resolvedSession.id);

    return {
      id,
      sessionId: resolvedSession.id,
      role: input.role,
      content: input.content,
      imageUrl: imageUrl || null,
      thinking,
      steps,
      durationMs,
      suggestedKeywords: keywords,
      followUpQuestions,
      savedMemories,
      webSources,
      source: input.source,
      modelName: input.modelName ?? null,
      createdAt,
    };
  }

  updateGlobalAiMessageMemories(
    messageId: string,
    savedMemories: Array<{ id: string; category: UserMemoryCategory; content: string }>
  ): void {
    this.db
      .prepare('UPDATE global_ai_messages SET saved_memories_json = ? WHERE id = ?')
      .run(JSON.stringify(savedMemories), messageId);
  }

  clearGlobalAiMessages(sessionId?: string): void {
    const now = new Date().toISOString();
    if (sessionId) {
      this.db.prepare('DELETE FROM global_ai_messages WHERE session_id = ?').run(sessionId);
      this.db
        .prepare(
          "UPDATE ai_sessions SET summary = '', summary_upto_msg_id = NULL, updated_at = ? WHERE id = ?"
        )
        .run(now, sessionId);
    } else {
      this.db.prepare('DELETE FROM global_ai_messages').run();
      this.db
        .prepare("UPDATE ai_sessions SET summary = '', summary_upto_msg_id = NULL, updated_at = ?")
        .run(now);
    }
  }

  private mapUserMemory(r: Record<string, unknown>): UserMemory {
    return {
      id: String(r.id),
      category: String(r.category || 'general') as UserMemoryCategory,
      content: String(r.content),
      source: (String(r.source || 'auto') === 'manual' ? 'manual' : 'auto') as 'auto' | 'manual',
      sourceSessionId: r.source_session_id ? String(r.source_session_id) : null,
      enabled: Boolean(r.enabled),
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
    };
  }

  listUserMemories(onlyEnabled = false): UserMemory[] {
    const sql = onlyEnabled
      ? 'SELECT * FROM user_memories WHERE enabled = 1 ORDER BY updated_at DESC'
      : 'SELECT * FROM user_memories ORDER BY updated_at DESC';
    const rows = this.db.prepare(sql).all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapUserMemory(r));
  }

  upsertUserMemory(input: {
    category: UserMemoryCategory;
    content: string;
    source: 'auto' | 'manual';
    sourceSessionId?: string | null;
    enabled?: boolean;
  }): { memory: UserMemory; action: 'created' | 'updated' } {
    const clean = input.content.replace(/\s+/g, ' ').trim().slice(0, 120);
    const now = new Date().toISOString();
    const existing = this.listUserMemories(false).find(
      (m) => m.content.toLowerCase() === clean.toLowerCase()
    );
    if (existing) {
      this.db
        .prepare(
          `UPDATE user_memories
           SET category = ?, enabled = ?, updated_at = ?
           WHERE id = ?`
        )
        .run(
          input.category,
          input.enabled === false ? 0 : 1,
          now,
          existing.id
        );
      const updated = this.listUserMemories(false).find((m) => m.id === existing.id)!;
      return { memory: updated, action: 'updated' };
    }

    const id = uid('mem');
    this.db
      .prepare(
        `INSERT INTO user_memories (id, category, content, source, source_session_id, enabled, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        id,
        input.category,
        clean,
        input.source,
        input.sourceSessionId ?? null,
        input.enabled === false ? 0 : 1,
        now,
        now
      );

    // Cap total memories at 30 by pruning oldest auto entries first
    const totalRow = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM user_memories')
      .get() as { cnt: number };
    if (totalRow.cnt > 30) {
      const overflow = totalRow.cnt - 30;
      const victims = this.db
        .prepare(
          `SELECT id FROM user_memories
           ORDER BY CASE WHEN source = 'auto' THEN 0 ELSE 1 END ASC, updated_at ASC
           LIMIT ?`
        )
        .all(overflow) as Array<{ id: string }>;
      for (const v of victims) {
        this.deleteUserMemory(v.id);
      }
    }

    const created = this.listUserMemories(false).find((m) => m.id === id)!;
    return { memory: created, action: 'created' };
  }

  updateUserMemory(
    id: string,
    patch: { category?: UserMemoryCategory; content?: string; enabled?: boolean }
  ): UserMemory | null {
    const existing = this.listUserMemories(false).find((m) => m.id === id);
    if (!existing) return null;
    const now = new Date().toISOString();
    const nextCategory = patch.category ?? existing.category;
    const nextContent =
      patch.content !== undefined
        ? patch.content.replace(/\s+/g, ' ').trim().slice(0, 120) || existing.content
        : existing.content;
    const nextEnabled = patch.enabled !== undefined ? patch.enabled : existing.enabled;

    this.db
      .prepare(
        `UPDATE user_memories SET category = ?, content = ?, enabled = ?, updated_at = ? WHERE id = ?`
      )
      .run(nextCategory, nextContent, nextEnabled ? 1 : 0, now, id);
    return this.listUserMemories(false).find((m) => m.id === id) ?? null;
  }

  deleteUserMemory(id: string): boolean {
    const res = this.db.prepare('DELETE FROM user_memories WHERE id = ?').run(id);
    if (res.changes > 0) {
      // Clean saved_memories_json references so revoked chips don't linger on historical replies
      const msgRows = this.db
        .prepare("SELECT id, saved_memories_json FROM global_ai_messages WHERE saved_memories_json != '[]'")
        .all() as Array<{ id: string; saved_memories_json: string }>;
      for (const mr of msgRows) {
        try {
          const arr = JSON.parse(mr.saved_memories_json) as Array<{ id: string }>;
          if (Array.isArray(arr) && arr.some((item) => item.id === id)) {
            const filtered = arr.filter((item) => item.id !== id);
            this.db
              .prepare('UPDATE global_ai_messages SET saved_memories_json = ? WHERE id = ?')
              .run(JSON.stringify(filtered), mr.id);
          }
        } catch {
          // Ignore malformed JSON
        }
      }
    }
    return res.changes > 0;
  }

  addSearchHistory(keyword: string, engine: string, resultCount: number): SearchHistoryEntry {
    const id = uid('sh');
    const createdAt = new Date().toISOString();
    const clean = keyword.trim();
    if (clean) {
      this.db.prepare('DELETE FROM search_history WHERE keyword = ?').run(clean);
      this.db
        .prepare(
          'INSERT INTO search_history (id, keyword, engine, result_count, created_at) VALUES (?, ?, ?, ?, ?)'
        )
        .run(id, clean, engine, resultCount, createdAt);
    }
    return { id, keyword: clean, engine, resultCount, createdAt };
  }

  listSearchHistory(limit = 12): SearchHistoryEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM search_history ORDER BY created_at DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: String(r.id),
      keyword: String(r.keyword),
      engine: String(r.engine),
      resultCount: Number(r.result_count ?? 0),
      createdAt: String(r.created_at),
    }));
  }

  deleteSearchHistory(id: string): boolean {
    const res = this.db.prepare('DELETE FROM search_history WHERE id = ?').run(id);
    return res.changes > 0;
  }

  clearSearchHistory(): void {
    this.db.prepare('DELETE FROM search_history').run();
  }

  getSearchCache(keyword: string, maxAgeMs = 15 * 60 * 1000): SearchCacheEntry | null {
    const norm = (keyword || '').trim().toLowerCase();
    if (!norm) return null;
    const row = this.db
      .prepare('SELECT * FROM search_cache WHERE keyword_norm = ?')
      .get(norm) as Record<string, unknown> | undefined;
    if (!row) return null;

    const updatedAt = String(row.updated_at || '');
    const ts = Date.parse(updatedAt);
    if (!Number.isFinite(ts)) return null;
    const ageMs = Math.max(0, Date.now() - ts);
    if (ageMs > maxAgeMs) return null;

    try {
      const parsed = JSON.parse(String(row.results_json || '[]')) as PlatformSearchResult[];
      if (!Array.isArray(parsed)) return null;
      const results = parsed.map((platRes) => ({
        ...platRes,
        items: Array.isArray(platRes.items)
          ? platRes.items.map((it) => ({
              ...it,
              url: normalizeProductUrl(it.url) || it.url,
            }))
          : [],
      }));
      return {
        keyword: String(row.keyword || keyword.trim()),
        engine:
          String(row.engine) === 'extension' ? 'extension' : 'desktop',
        results,
        elapsedMs: Number(row.elapsed_ms ?? 0),
        updatedAt,
        ageMs,
      };
    } catch {
      return null;
    }
  }

  saveSearchCache(
    keyword: string,
    engine: 'desktop' | 'extension',
    results: PlatformSearchResult[],
    elapsedMs: number
  ): SearchCacheEntry {
    const clean = (keyword || '').trim();
    const norm = clean.toLowerCase();
    const updatedAt = new Date().toISOString();
    if (norm) {
      this.db
        .prepare(
          `INSERT INTO search_cache (keyword_norm, keyword, engine, results_json, elapsed_ms, updated_at)
           VALUES (?, ?, ?, ?, ?, ?)
           ON CONFLICT(keyword_norm) DO UPDATE SET
             keyword = excluded.keyword,
             engine = excluded.engine,
             results_json = excluded.results_json,
             elapsed_ms = excluded.elapsed_ms,
             updated_at = excluded.updated_at`
        )
        .run(
          norm,
          clean,
          engine,
          JSON.stringify(results),
          Math.max(0, Math.round(elapsedMs)),
          updatedAt
        );
    }
    return {
      keyword: clean,
      engine,
      results,
      elapsedMs: Math.max(0, Math.round(elapsedMs)),
      updatedAt,
      ageMs: 0,
    };
  }

  clearSearchCache(keyword?: string): void {
    if (keyword && keyword.trim()) {
      this.db
        .prepare('DELETE FROM search_cache WHERE keyword_norm = ?')
        .run(keyword.trim().toLowerCase());
    } else {
      this.db.prepare('DELETE FROM search_cache').run();
    }
  }

  getSettings(): AppSettings {
    const rows = this.db
      .prepare('SELECT key, value FROM settings')
      .all() as Array<{ key: string; value: string }>;
    const map = new Map(rows.map((r) => [r.key, r.value]));
    return {
      llmBaseUrl: map.get('llmBaseUrl') ?? DEFAULT_SETTINGS.llmBaseUrl,
      llmApiKey: map.get('llmApiKey') ?? DEFAULT_SETTINGS.llmApiKey,
      llmModel: map.get('llmModel') ?? DEFAULT_SETTINGS.llmModel,
      llmVisionModel: map.get('llmVisionModel') ?? DEFAULT_SETTINGS.llmVisionModel,
      webSearchProvider:
        (map.get('webSearchProvider') as WebSearchProvider) ??
        DEFAULT_SETTINGS.webSearchProvider,
      webSearchApiKey: map.get('webSearchApiKey') ?? DEFAULT_SETTINGS.webSearchApiKey,
      webhookUrl: map.get('webhookUrl') ?? DEFAULT_SETTINGS.webhookUrl,
      webhookType: (map.get('webhookType') as WebhookType) ?? DEFAULT_SETTINGS.webhookType,
      checkIntervalMinutes:
        Number(map.get('checkIntervalMinutes')) || DEFAULT_SETTINGS.checkIntervalMinutes,
      dropAlertPct: Number(map.get('dropAlertPct')) || DEFAULT_SETTINGS.dropAlertPct,
      logisticsProvider:
        (map.get('logisticsProvider') as LogisticsProvider) ??
        DEFAULT_SETTINGS.logisticsProvider,
      logisticsApiKey: map.get('logisticsApiKey') ?? DEFAULT_SETTINGS.logisticsApiKey,
      logisticsCustomerId:
        map.get('logisticsCustomerId') ?? DEFAULT_SETTINGS.logisticsCustomerId,
      logisticsStalledHours:
        Number(map.get('logisticsStalledHours')) || DEFAULT_SETTINGS.logisticsStalledHours,
      userCity: (map.get('userCity') ?? DEFAULT_SETTINGS.userCity).trim(),
      enableWeatherContext: map.has('enableWeatherContext')
        ? map.get('enableWeatherContext') !== 'false'
        : DEFAULT_SETTINGS.enableWeatherContext,
      minimizeToTray: map.has('minimizeToTray')
        ? map.get('minimizeToTray') !== 'false'
        : DEFAULT_SETTINGS.minimizeToTray,
      desktopNotifications: map.has('desktopNotifications')
        ? map.get('desktopNotifications') !== 'false'
        : DEFAULT_SETTINGS.desktopNotifications,
    };
  }

  updateSettings(patch: Partial<AppSettings>): AppSettings {
    const current = this.getSettings();
    // 兜底：掩码占位符绝不能落库覆盖真实密钥（前端未编辑时不应回传该字段）
    const safePatch = { ...patch } as Record<string, unknown>;
    for (const key of ['llmApiKey', 'webSearchApiKey', 'logisticsApiKey'] as const) {
      const value = safePatch[key];
      if (value === undefined || (typeof value === 'string' && /^\*+$/.test(value))) {
        delete safePatch[key];
      }
    }
    const rawStalled = Number(
      patch.logisticsStalledHours ?? current.logisticsStalledHours
    );
    const clampedStalled = Number.isFinite(rawStalled)
      ? Math.min(336, Math.max(6, Math.round(rawStalled)))
      : 48;
    const merged: AppSettings = {
      ...current,
      ...safePatch,
      checkIntervalMinutes: Math.max(
        5,
        Number(safePatch.checkIntervalMinutes ?? current.checkIntervalMinutes) || 60
      ),
      dropAlertPct: Math.max(
        1,
        Number(safePatch.dropAlertPct ?? current.dropAlertPct) || 5
      ),
      logisticsStalledHours: clampedStalled,
      userCity: String(safePatch.userCity ?? current.userCity).trim().slice(0, 40),
      enableWeatherContext:
        typeof safePatch.enableWeatherContext === 'boolean'
          ? safePatch.enableWeatherContext
          : current.enableWeatherContext,
      minimizeToTray:
        typeof safePatch.minimizeToTray === 'boolean'
          ? safePatch.minimizeToTray
          : current.minimizeToTray,
      desktopNotifications:
        typeof safePatch.desktopNotifications === 'boolean'
          ? safePatch.desktopNotifications
          : current.desktopNotifications,
    };

    const stmt = this.db.prepare(
      'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
    );
    for (const [k, v] of Object.entries(merged)) {
      stmt.run(k, String(v ?? ''));
    }
    return this.getSettings();
  }

  seedIfEmpty(): boolean {
    const row = this.db
      .prepare('SELECT COUNT(*) AS cnt FROM product_groups')
      .get() as { cnt: number };
    if (row.cnt > 0) return false;
    this.insertDemoData();
    return true;
  }

  resetDemoData(): void {
    this.clearAllData();
    this.insertDemoData();
  }

  clearAllData(): void {
    this.db.exec(`
      DELETE FROM ai_messages;
      DELETE FROM alerts;
      DELETE FROM shipments;
      DELETE FROM ai_reports;
      DELETE FROM price_snapshots;
      DELETE FROM platform_offers;
      DELETE FROM product_groups;
    `);
  }

  private insertDemoData(): void {
    const seed = buildDemoSeedData();
    const insertGroup = this.db.prepare(
      `INSERT INTO product_groups
       (id, name, category, target_price, spec_summary, notes, image_url,
        status, purchased_price, purchased_platform, purchased_at, price_protect_until, review_excerpt,
        created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertOffer = this.db.prepare(
      `INSERT INTO platform_offers
       (id, group_id, platform, shop_name, title, url, canonical_key, sku_label, spec_qty, spec_unit,
        list_price, full_reduction, coupon, subsidy, cashback, shipping_fee, promo_rules_json,
        is_official, in_stock, source, last_checked_at, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertSnap = this.db.prepare(
      `INSERT INTO price_snapshots
       (id, offer_id, group_id, platform, list_price, net_price, note, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (const g of seed.groups) {
      insertGroup.run(
        g.id,
        g.name,
        g.category,
        g.targetPrice,
        g.specSummary,
        g.notes,
        g.imageUrl,
        g.status,
        g.purchasedPrice,
        g.purchasedPlatform,
        g.purchasedAt,
        g.priceProtectUntil,
        g.reviewExcerpt,
        g.createdAt,
        g.updatedAt
      );
    }
    for (const o of seed.offers) {
      insertOffer.run(
        o.id,
        o.groupId,
        o.platform,
        o.shopName,
        o.title,
        o.url,
        o.canonicalKey,
        o.skuLabel,
        o.specQty,
        o.specUnit,
        o.listPrice,
        o.fullReduction,
        o.coupon,
        o.subsidy,
        o.cashback,
        o.shippingFee,
        JSON.stringify(o.promoRules ?? {}),
        o.isOfficial ? 1 : 0,
        o.inStock ? 1 : 0,
        o.source,
        o.lastCheckedAt,
        o.createdAt,
        o.updatedAt
      );
    }
    for (const s of seed.snapshots) {
      insertSnap.run(
        s.id,
        s.offerId,
        s.groupId,
        s.platform,
        s.listPrice,
        s.netPrice,
        s.note,
        s.recordedAt
      );
    }
    for (const a of seed.alerts) {
      this.createAlert(a);
    }
  }

  listWatchedOfferIndex(): WatchedOfferIndexItem[] {
    const groups = this.listGroupsRaw();
    const groupMap = new Map(groups.map((g) => [g.id, g]));
    const rows = this.db
      .prepare('SELECT * FROM platform_offers ORDER BY updated_at DESC')
      .all() as Record<string, unknown>[];

    const out: WatchedOfferIndexItem[] = [];
    for (const r of rows) {
      const offer = this.mapOffer(r);
      const grp = groupMap.get(offer.groupId);
      if (!grp || grp.status === 'archived') continue;
      const ck =
        offer.canonicalKey ||
        (offer.url ? canonicalOfferKey(offer.platform, offer.url) : '');
      const netPrice = calculateNetPrice(offer).netPrice;
      out.push({
        offerId: offer.id,
        groupId: offer.groupId,
        groupName: grp.name,
        canonicalKey: ck,
        platform: offer.platform,
        url: offer.url,
        imageUrl: offer.imageUrl || grp.imageUrl || '',
        listPrice: offer.listPrice,
        netPrice,
      });
    }
    return out;
  }

  exportBackup(includeSecrets = false): LedgerBackupPayload {
    const readAll = (table: string): Record<string, unknown>[] =>
      this.db.prepare(`SELECT * FROM ${table}`).all() as Record<string, unknown>[];

    const settingsRows = readAll('settings').map((row) => {
      const k = String(row.key ?? '');
      if (
        !includeSecrets &&
        (k === 'llmApiKey' || k === 'webSearchApiKey' || k === 'logisticsApiKey')
      ) {
        return { ...row, value: '' };
      }
      return row;
    });

    return {
      version: 1,
      exportedAt: new Date().toISOString(),
      tables: {
        product_groups: readAll('product_groups'),
        platform_offers: readAll('platform_offers'),
        price_snapshots: readAll('price_snapshots'),
        shipments: readAll('shipments'),
        alerts: readAll('alerts'),
        ai_sessions: readAll('ai_sessions'),
        global_ai_messages: readAll('global_ai_messages'),
        user_memories: readAll('user_memories'),
        search_history: readAll('search_history'),
        settings: settingsRows,
      },
    };
  }

  importBackup(
    payload: LedgerBackupPayload,
    mode: 'replace' | 'merge' = 'replace'
  ): {
    mode: 'replace' | 'merge';
    counts: {
      groups: number;
      offers: number;
      snapshots: number;
      alerts: number;
      sessions: number;
      messages: number;
      memories: number;
      history: number;
    };
  } {
    const tableOrder: Array<keyof LedgerBackupPayload['tables']> = [
      'product_groups',
      'platform_offers',
      'price_snapshots',
      'shipments',
      'alerts',
      'ai_sessions',
      'global_ai_messages',
      'user_memories',
      'search_history',
      'settings',
    ];

    const secretKeySet = new Set(['llmApiKey', 'webSearchApiKey', 'logisticsApiKey']);
    const existingSecrets = new Map<string, string>();
    for (const sk of secretKeySet) {
      const existingRow = this.db
        .prepare('SELECT value FROM settings WHERE key = ?')
        .get(sk) as { value?: string } | undefined;
      if (existingRow && typeof existingRow.value === 'string' && existingRow.value.trim()) {
        existingSecrets.set(sk, existingRow.value);
      }
    }

    const inserted: Record<string, number> = {};
    this.db.exec('PRAGMA foreign_keys = OFF;');
    this.db.exec('BEGIN IMMEDIATE;');
    try {
      if (mode === 'replace') {
        for (let i = tableOrder.length - 1; i >= 0; i--) {
          this.db.exec(`DELETE FROM ${tableOrder[i]};`);
        }
      }

      const restoredSecretKeys = new Set<string>();
      for (const table of tableOrder) {
        const rows = Array.isArray(payload.tables?.[table])
          ? payload.tables[table]
          : [];
        const validCols = this.getTableColumns(table);
        let count = 0;

        for (const row of rows) {
          if (!row || typeof row !== 'object') continue;
          const rowObj = { ...(row as Record<string, unknown>) };
          if (table === 'settings' && typeof rowObj.key === 'string' && secretKeySet.has(rowObj.key)) {
            const incomingVal = String(rowObj.value ?? '').trim();
            if (!incomingVal && existingSecrets.has(rowObj.key)) {
              rowObj.value = existingSecrets.get(rowObj.key)!;
            }
            restoredSecretKeys.add(rowObj.key);
          }

          const keys = Object.keys(rowObj).filter((k) => validCols.has(k));
          if (keys.length === 0) continue;

          const colSql = keys.join(', ');
          const phSql = keys.map(() => '?').join(', ');
          const verb =
            mode === 'merge' ? 'INSERT OR IGNORE' : 'INSERT OR REPLACE';
          const stmt = this.db.prepare(
            `${verb} INTO ${table} (${colSql}) VALUES (${phSql})`
          );
          const vals = keys.map((k) => {
            const v = rowObj[k];
            if (v === undefined) return null;
            if (typeof v === 'boolean') return v ? 1 : 0;
            return v as string | number | null;
          });
          const info = stmt.run(...vals);
          count += Number(info.changes ?? 0);
        }
        inserted[table] = count;
      }

      // 默认导出的脱敏备份若缺失密钥行，replace 模式下保留本机原有密钥避免被静默清空
      if (mode === 'replace') {
        for (const [sk, sv] of existingSecrets.entries()) {
          if (!restoredSecretKeys.has(sk)) {
            this.db
              .prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
              .run(sk, sv);
          }
        }
      }

      this.db.exec('COMMIT;');
    } catch (err) {
      try {
        this.db.exec('ROLLBACK;');
      } catch {
        // Ignore rollback errors
      }
      throw err;
    } finally {
      this.db.exec('PRAGMA foreign_keys = ON;');
    }

    this.migrateSchema();
    this.db.exec(`PRAGMA user_version = ${SCHEMA_VERSION};`);

    return {
      mode,
      counts: {
        groups: inserted.product_groups ?? 0,
        offers: inserted.platform_offers ?? 0,
        snapshots: inserted.price_snapshots ?? 0,
        alerts: inserted.alerts ?? 0,
        sessions: inserted.ai_sessions ?? 0,
        messages: inserted.global_ai_messages ?? 0,
        memories: inserted.user_memories ?? 0,
        history: inserted.search_history ?? 0,
      },
    };
  }

  close(): void {
    this.db.close();
  }
}
