export type Platform = 'jd' | 'tmall' | 'taobao' | 'pdd' | 'other';

export const PLATFORM_LABELS: Record<Platform, string> = {
  jd: '京东',
  tmall: '天猫',
  taobao: '淘宝',
  pdd: '拼多多',
  other: '其他渠道',
};

export type GroupStatus = 'watching' | 'purchased' | 'archived';

export interface ProductGroup {
  id: string;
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
  createdAt: string;
  updatedAt: string;
}

export type OfferSource =
  | 'manual'
  | 'desktop'
  | 'extension'
  | 'screenshot'
  | 'smzdm'
  | 'url'
  | 'seed';

export interface PromoRules {
  everyFullThreshold?: number;
  everyFullMinus?: number;
  allowCoudanProrate?: boolean;
  memberDiscountRate?: number;
  govSubsidyRate?: number;
  govSubsidyCap?: number;
  bundleBuyQty?: number;
  bundleFreeQty?: number;
  bundleDiscountRate?: number;
  giftValueDeduction?: number;
}

export interface PromoStep {
  label: string;
  amount: number;
}

export interface OfferSkuOption {
  label: string;
  price?: number | null;
  inStock?: boolean;
  skuId?: string;
}

export interface OfferSkuGroupOption {
  value: string;
  selected?: boolean;
  inStock?: boolean;
  skuId?: string;
}

export interface OfferSkuGroup {
  name: string;
  options: OfferSkuGroupOption[];
}

export interface PlatformOffer {
  id: string;
  groupId: string;
  platform: Platform;
  shopName: string;
  title: string;
  url: string;
  canonicalKey: string;
  imageUrl?: string;
  skuLabel: string;
  skuOptions?: OfferSkuOption[];
  skuGroups?: OfferSkuGroup[];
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
  source: OfferSource;
  lastCheckedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface NetPriceBreakdown {
  listPrice: number;
  fullReduction: number;
  coupon: number;
  subsidy: number;
  cashback: number;
  shippingFee: number;
  totalDiscount: number;
  netPrice: number;
  discountRate: number;
  unitPrice: number | null;
  unitLabel: string | null;
  promoSteps: PromoStep[];
  effectiveQty: number;
}

export interface EnrichedOffer extends PlatformOffer {
  breakdown: NetPriceBreakdown;
  diffFromLowestNet: number;
  isLowestNet: boolean;
  isLowestUnit: boolean;
}

export interface PriceSnapshot {
  id: string;
  offerId: string;
  groupId: string;
  platform: Platform;
  listPrice: number;
  netPrice: number;
  note: string;
  recordedAt: string;
}

export interface PriceHealthReport {
  currentLowest: number | null;
  lowest30d: number | null;
  lowest90d: number | null;
  allTimeLow: number | null;
  median90d: number | null;
  percentile90d: number | null;
  gapToAllTimeLow: number | null;
  gapToAllTimeLowPct: number | null;
  gapToTarget: number | null;
  targetReached: boolean;
  fakeDiscountDetected: boolean;
  fakeDiscountReason: string | null;
  spikePeakPrice: number | null;
  baselinePrice: number | null;
}

export type AlertType =
  | 'target_reached'
  | 'price_drop'
  | 'fake_discount'
  | 'price_protect_claim'
  | 'logistics_shipped'
  | 'logistics_out_for_delivery'
  | 'logistics_delivered'
  | 'logistics_stalled';

export type LogisticsStatus =
  | 'pending_ship'
  | 'in_transit'
  | 'out_for_delivery'
  | 'delivered'
  | 'exception';

export const LOGISTICS_STATUS_LABELS: Record<LogisticsStatus, string> = {
  pending_ship: '待发货',
  in_transit: '运输中',
  out_for_delivery: '派送中',
  delivered: '已签收',
  exception: '异常滞留',
};

export type LogisticsProvider = 'auto' | 'kuaidi100' | 'kdniao';

export interface LogisticsTraceNode {
  time: string;
  context: string;
  location?: string;
}

export interface ShipmentRecord {
  id: string;
  groupId: string;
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
  stalledHours: number | null;
  lastCheckedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AlertRecord {
  id: string;
  groupId: string;
  groupName: string;
  offerId: string;
  platform: Platform;
  type: AlertType;
  title: string;
  message: string;
  oldPrice: number | null;
  newPrice: number;
  isRead: boolean;
  createdAt: string;
}

export type AiVerdict = 'buy' | 'wait' | 'caution';

export interface AiAdviceReport {
  id: string;
  groupId: string;
  verdict: AiVerdict;
  headline: string;
  recommendedOfferId: string | null;
  recommendedPlatform: Platform | null;
  summary: string;
  unitInsight: string;
  pros: string[];
  risks: string[];
  checklist: string[];
  source: 'llm' | 'local';
  modelName: string | null;
  createdAt: string;
}

export interface AiMessage {
  id: string;
  groupId: string;
  role: 'user' | 'assistant';
  content: string;
  source: 'llm' | 'local';
  createdAt: string;
}

export interface AiGuideStep {
  id: string;
  icon: 'search' | 'ledger' | 'globe' | 'brain' | 'check';
  label: string;
  detail?: string;
  status: 'running' | 'done' | 'skipped';
}

export type UserMemoryCategory =
  | 'platform_member'
  | 'budget_style'
  | 'brand_pref'
  | 'hardware_spec'
  | 'general';

export const USER_MEMORY_CATEGORY_LABELS: Record<UserMemoryCategory, string> = {
  platform_member: '平台与会员',
  budget_style: '预算与消费观',
  brand_pref: '品牌偏好/避雷',
  hardware_spec: '品类硬要求',
  general: '其他习惯',
};

export interface UserMemory {
  id: string;
  category: UserMemoryCategory;
  content: string;
  source: 'auto' | 'manual';
  sourceSessionId: string | null;
  enabled: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AiSession {
  id: string;
  title: string;
  boundGroupId: string | null;
  summary: string;
  summaryUptoMsgId: string | null;
  pinned: boolean;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export type WebSearchProvider = 'auto' | 'deepseek' | 'bing' | 'tavily' | 'bocha' | 'serper';

export interface WebSearchSource {
  title: string;
  url: string;
  snippet: string;
  summary?: string;
  siteName?: string;
  publishedAt?: string;
  provider?: string;
}

export interface GlobalAiMessage {
  id: string;
  sessionId?: string | null;
  role: 'user' | 'assistant';
  content: string;
  imageUrl?: string | null;
  thinking: string;
  steps: AiGuideStep[];
  durationMs: number | null;
  suggestedKeywords: string[];
  followUpQuestions?: string[];
  savedMemories?: Array<{ id: string; category: UserMemoryCategory; content: string }>;
  webSources?: WebSearchSource[];
  source: 'llm' | 'local';
  modelName: string | null;
  createdAt: string;
}

export type AiGuideStreamEvent =
  | { type: 'user_msg'; message: GlobalAiMessage }
  | { type: 'step'; step: AiGuideStep }
  | { type: 'thinking_delta'; delta: string }
  | { type: 'content_delta'; delta: string }
  | { type: 'memories_saved'; messageId: string; memories: UserMemory[] }
  | { type: 'done'; message: GlobalAiMessage; messages: GlobalAiMessage[]; session?: AiSession }
  | { type: 'error'; error: string };

export type WebhookType = 'feishu' | 'wecom' | 'dingtalk' | 'bark' | 'custom';

export interface WeatherForecastDay {
  date: string;
  condition: string;
  tempMin: number;
  tempMax: number;
  precipProb: number | null;
}

export interface WeatherSnapshot {
  city: string;
  region?: string;
  latitude?: number;
  longitude?: number;
  temperature: number;
  apparentTemperature: number;
  humidity: number | null;
  condition: string;
  weatherCode: number;
  forecast: WeatherForecastDay[];
  fetchedAt: string;
  source: 'open-meteo' | 'wttr';
  cached?: boolean;
}

export interface AppSettings {
  llmBaseUrl: string;
  llmApiKey: string;
  llmModel: string;
  llmVisionModel: string;
  webSearchProvider: WebSearchProvider;
  webSearchApiKey: string;
  webhookUrl: string;
  webhookType: WebhookType;
  checkIntervalMinutes: number;
  dropAlertPct: number;
  logisticsProvider: LogisticsProvider;
  logisticsApiKey: string;
  logisticsCustomerId: string;
  logisticsStalledHours: number;
  userCity: string;
  enableWeatherContext: boolean;
  minimizeToTray: boolean;
  desktopNotifications: boolean;
}

export interface LlmProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  hint: string;
}

export const LLM_PROVIDER_PRESETS: LlmProviderPreset[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    hint: '支持文本选购分析与视觉截图识价',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    hint: '高性价比中文推理模型（截图识价可另配视觉模型）',
  },
  {
    id: 'dashscope',
    label: '通义千问 (DashScope)',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    hint: '支持 qwen-plus / qwen-vl-max 视觉识图',
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    hint: '支持 glm-4v-flash 视觉模型',
  },
  {
    id: 'moonshot',
    label: 'Kimi (Moonshot)',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    hint: '长文本评价分析表现优异',
  },
  {
    id: 'siliconflow',
    label: '硅基流动 (SiliconFlow)',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    hint: '聚合多种开源文本与视觉模型',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    hint: '一站切换全球主流模型',
  },
  {
    id: 'ollama',
    label: '本地 Ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5:7b',
    hint: '本机离线推理，API Key 可随便填 ollama',
  },
  {
    id: 'custom',
    label: '自定义兼容接口',
    baseUrl: '',
    defaultModel: '',
    hint: '填入任意 OpenAI 兼容的 Base URL 与 API Key 即可拉取模型列表',
  },
];

export interface ParsedShareInput {
  raw: string;
  platform: Platform;
  url: string;
  itemId: string | null;
  title: string;
  price: number | null;
  specQty: number | null;
  specUnit: string | null;
  shopName: string;
  couponHint: number | null;
}

export interface SmzdmDeal {
  title: string;
  priceText: string;
  numericPrice: number | null;
  mall: string;
  platform: Platform;
  url: string;
  timeText: string;
  imageUrl: string;
  commentsCount: number | null;
  worthyPct: string | null;
}

export interface LiveSearchItem {
  id: string;
  platform: Platform;
  title: string;
  price: number;
  originalPrice?: number | null;
  shopName: string;
  url: string;
  imageUrl: string;
  salesText?: string;
  tags: string[];
  isOfficial: boolean;
  specQty: number;
  specUnit: string;
  unitPrice: number | null;
  unitLabel: string | null;
  isAccessory: boolean;
  filterReason?: string;
}

export type PlatformSearchStatus =
  | 'ok'
  | 'needs_login'
  | 'captcha'
  | 'error'
  | 'empty';

export interface PlatformSearchResult {
  platform: Platform;
  status: PlatformSearchStatus;
  searchUrl: string;
  message?: string;
  items: LiveSearchItem[];
  fromCooldown?: boolean;
  cooldownUntil?: number;
  cached?: boolean;
  cachedAt?: string;
  fromForegroundSync?: boolean;
}

export type PlatformGateStatus = 'ok' | 'cooldown' | 'needs_login';

export interface PlatformHealthItem {
  platform: 'jd' | 'taobao' | 'pdd';
  status: PlatformGateStatus;
  cooldownUntil: number;
  consecutiveHits: number;
  reason: string;
  lastUrl: string;
  updatedAt: number;
}

export type PlatformHealthMap = Record<'jd' | 'taobao' | 'pdd', PlatformHealthItem>;

export interface SearchCacheEntry {
  keyword: string;
  engine: 'desktop' | 'extension';
  results: PlatformSearchResult[];
  elapsedMs: number;
  updatedAt: string;
  ageMs: number;
}

export interface SearchHistoryEntry {
  id: string;
  keyword: string;
  engine: string;
  resultCount: number;
  createdAt: string;
}

export interface SearchRecommendation {
  keyword: string;
  reason: string;
  tag: string;
  category: string;
}

export interface PriceProtectReport {
  active: boolean;
  isExpired: boolean;
  daysLeft: number | null;
  bestMatchingNetPrice: number | null;
  claimableAmount: number | null;
}

export interface WatchedOfferIndexItem {
  offerId: string;
  groupId: string;
  groupName: string;
  canonicalKey: string;
  platform: Platform;
  url: string;
  imageUrl: string;
  listPrice: number;
  netPrice: number;
}

export interface LedgerBackupPayload {
  version: 1;
  exportedAt: string;
  tables: {
    product_groups: Record<string, unknown>[];
    platform_offers: Record<string, unknown>[];
    price_snapshots: Record<string, unknown>[];
    shipments?: Record<string, unknown>[];
    alerts: Record<string, unknown>[];
    ai_sessions: Record<string, unknown>[];
    global_ai_messages: Record<string, unknown>[];
    user_memories: Record<string, unknown>[];
    search_history: Record<string, unknown>[];
    settings: Record<string, unknown>[];
  };
}

export interface GroupSummary extends ProductGroup {
  lowestNetPrice: number | null;
  lowestUnitPrice: number | null;
  lowestUnitLabel: string | null;
  cheapestPlatform: Platform | null;
  cheapestOfferTitle: string | null;
  offerCount: number;
  targetReached: boolean;
  fakeDiscountDetected: boolean;
  sparkline: number[];
  priceProtectDaysLeft: number | null;
  priceProtectClaimable: number | null;
  shipmentStatus: LogisticsStatus | null;
  shipmentTrackingNo: string;
  shipmentCarrierName: string;
  shipmentLatestTrace: string;
  shipmentStalled: boolean;
  shipmentStalledHours: number | null;
}

export interface GroupDetail {
  group: ProductGroup;
  offers: EnrichedOffer[];
  snapshots: PriceSnapshot[];
  health: PriceHealthReport;
  latestAdvice: AiAdviceReport | null;
  messages: AiMessage[];
  priceProtect: PriceProtectReport;
  shipment: ShipmentRecord | null;
}
