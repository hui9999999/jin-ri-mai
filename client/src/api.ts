import type {
  AiAdviceReport,
  AiGuideStreamEvent,
  AiMessage,
  AiSession,
  AlertRecord,
  AppSettings,
  GlobalAiMessage,
  GroupDetail,
  GroupStatus,
  GroupSummary,
  LedgerBackupPayload,
  LogisticsStatus,
  LogisticsTraceNode,
  ParsedShareInput,
  Platform,
  PlatformOffer,
  PriceSnapshot,
  ProductGroup,
  SearchCacheEntry,
  SearchHistoryEntry,
  SearchRecommendation,
  ShipmentRecord,
  SmzdmDeal,
  UserMemory,
  UserMemoryCategory,
  WatchedOfferIndexItem,
  WeatherSnapshot,
  WebSearchProvider,
  WebSearchSource,
} from '@shared/types';

/** 与 server/security.ts 保持一致：破坏性操作二次确认口令 */
const CONFIRM = 'PL_CONFIRM';
/** 设置接口返回的密钥占位符 */
export const MASKED_SECRET = '********';

export function isMaskedSecretInput(value: string | undefined | null): boolean {
  return Boolean(value && (value === MASKED_SECRET || /^\*+$/.test(value)));
}

async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    credentials: 'include',
    headers: {
      'Content-Type': 'application/json',
      ...(options?.headers ?? {}),
    },
    ...options,
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string };
  if (!res.ok) {
    throw new Error(data.error || `请求失败 (${res.status})`);
  }
  return data;
}

export const api = {
  listGroups: () => request<{ groups: GroupSummary[] }>('/api/groups'),

  getGroupDetail: (id: string, sortBy: 'netPrice' | 'unitPrice' = 'netPrice') =>
    request<GroupDetail>(`/api/groups/${id}?sortBy=${sortBy}`),

  createGroup: (payload: {
    name: string;
    category?: string;
    targetPrice?: number | null;
    specSummary?: string;
    notes?: string;
  }) =>
    request<{ group: ProductGroup; detail: GroupDetail; merged?: boolean }>('/api/groups', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateGroup: (
    id: string,
    patch: Partial<{
      name: string;
      category: string;
      targetPrice: number | null;
      specSummary: string;
      notes: string;
      status: GroupStatus;
      purchasedPrice: number | null;
      purchasedPlatform: Platform | null;
      purchasedAt: string | null;
      priceProtectUntil: string | null;
      reviewExcerpt: string;
    }>
  ) =>
    request<{ group: ProductGroup; detail: GroupDetail }>(`/api/groups/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteGroup: (id: string) =>
    request<{ ok: boolean }>(`/api/groups/${id}`, { method: 'DELETE' }),

  mergeGroups: (sourceGroupId: string, targetGroupId: string) =>
    request<{
      ok: boolean;
      targetGroup: ProductGroup;
      detail: GroupDetail;
      groups: GroupSummary[];
    }>('/api/groups/merge', {
      method: 'POST',
      body: JSON.stringify({ sourceGroupId, targetGroupId }),
    }),

  createOffer: (
    groupId: string,
    payload: Partial<PlatformOffer> & { title: string; listPrice: number }
  ) =>
    request<{
      offer: PlatformOffer;
      detail: GroupDetail;
      alertsCreated: AlertRecord[];
    }>(`/api/groups/${groupId}/offers`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  updateOffer: (offerId: string, patch: Partial<PlatformOffer>) =>
    request<{
      offer: PlatformOffer;
      detail: GroupDetail;
      alertsCreated: AlertRecord[];
    }>(`/api/offers/${offerId}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  refreshOfferDetail: (offerId: string) =>
    request<{
      ok: boolean;
      updated: boolean;
      price?: number;
      error?: string;
      detail: GroupDetail;
    }>(`/api/offers/${offerId}/refresh-detail`, { method: 'POST' }),

  deleteOffer: (offerId: string) =>
    request<{ ok: boolean; detail: GroupDetail }>(`/api/offers/${offerId}`, {
      method: 'DELETE',
    }),

  getWatchedOfferIndex: () =>
    request<{ items: WatchedOfferIndexItem[] }>('/api/offers/index'),

  updateSnapshot: (
    snapshotId: string,
    patch: { netPrice: number; listPrice?: number; note?: string }
  ) =>
    request<{ snapshot: PriceSnapshot; detail: GroupDetail }>(
      `/api/snapshots/${snapshotId}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }
    ),

  deleteSnapshot: (snapshotId: string) =>
    request<{ ok: boolean; detail: GroupDetail }>(`/api/snapshots/${snapshotId}`, {
      method: 'DELETE',
    }),

  listShipments: () => request<{ shipments: ShipmentRecord[] }>('/api/shipments'),

  refreshAllShipments: () =>
    request<{
      checkedCount: number;
      updatedCount: number;
      alertsCreated: AlertRecord[];
      warnings: string[];
      shipments: ShipmentRecord[];
    }>('/api/shipments/refresh-all', {
      method: 'POST',
    }),

  /** 桌面端后台采集到的订单提交到服务端匹配 */
  passiveLogisticsSync: (platform: string, orders: unknown[]) =>
    request<{ matchedCount: number; updatedGroups: unknown[] }>(
      '/api/passive-logistics-sync',
      {
        method: 'POST',
        body: JSON.stringify({ platform, orders }),
      }
    ),

  upsertShipment: (
    groupId: string,
    payload: Partial<{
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
      source: 'manual' | 'api' | 'extension';
    }>
  ) =>
    request<{
      shipment: ShipmentRecord;
      detail: GroupDetail;
      alertsCreated: AlertRecord[];
    }>(`/api/groups/${groupId}/shipment`, {
      method: 'PUT',
      body: JSON.stringify(payload),
    }),

  refreshShipment: (groupId: string) =>
    request<{
      shipment: ShipmentRecord | null;
      detail: GroupDetail;
      updated: boolean;
      alertsCreated: AlertRecord[];
      warning?: string;
    }>(`/api/groups/${groupId}/shipment/refresh`, {
      method: 'POST',
    }),

  deleteShipment: (groupId: string) =>
    request<{ ok: boolean; detail: GroupDetail }>(`/api/groups/${groupId}/shipment`, {
      method: 'DELETE',
    }),

  parseShareInput: (text: string, fetchMetadata = true) =>
    request<{
      parsed: ParsedShareInput;
      metadata: {
        ok: boolean;
        title?: string;
        price?: number | null;
        imageUrl?: string;
        error?: string;
      } | null;
    }>('/api/parse', {
      method: 'POST',
      body: JSON.stringify({ text, fetchMetadata }),
    }),

  ingestOffer: (payload: Record<string, unknown>) =>
    request<{
      action: 'created' | 'updated';
      group: ProductGroup;
      offer: PlatformOffer;
      detail: GroupDetail;
      alertsCreated: AlertRecord[];
    }>('/api/ingest', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSearchCache: (keyword: string) =>
    request<{ hit: boolean; cache: SearchCacheEntry | null }>(
      `/api/search/cache?keyword=${encodeURIComponent(keyword)}`
    ),

  saveSearchCache: (payload: {
    keyword: string;
    engine: 'extension';
    results: unknown[];
    elapsedMs: number;
  }) =>
    request<{ ok: boolean; cache: SearchCacheEntry }>('/api/search/cache', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getSearchHistory: () =>
    request<{ history: SearchHistoryEntry[] }>('/api/search/history'),

  recordSearchHistory: (keyword: string, engine: string, resultCount: number) =>
    request<{ entry: SearchHistoryEntry }>('/api/search/history', {
      method: 'POST',
      body: JSON.stringify({ keyword, engine, resultCount }),
    }),

  deleteSearchHistory: (id: string) =>
    request<{ ok: boolean; history: SearchHistoryEntry[] }>(
      `/api/search/history/${id}`,
      { method: 'DELETE' }
    ),

  clearSearchHistory: () =>
    request<{ ok: boolean; history: SearchHistoryEntry[] }>(
      '/api/search/history',
      { method: 'DELETE' }
    ),

  getSearchRecommendations: () =>
    request<{ recommendations: SearchRecommendation[] }>(
      '/api/search/recommendations'
    ),

  searchSmzdm: (q: string) =>
    request<{ ok: boolean; items: SmzdmDeal[]; error?: string }>(
      `/api/search/smzdm?q=${encodeURIComponent(q)}`
    ),

  checkGroupPrices: (groupId: string) =>
    request<{
      checkedCount: number;
      updatedCount: number;
      alertsCreated: AlertRecord[];
      warnings: string[];
      detail: GroupDetail;
    }>(`/api/groups/${groupId}/check`, { method: 'POST' }),

  generateAdvice: (groupId: string) =>
    request<{ advice: AiAdviceReport; detail: GroupDetail }>(
      `/api/groups/${groupId}/advice`,
      { method: 'POST' }
    ),

  sendChatMessage: (groupId: string, question: string) =>
    request<{
      userMsg: AiMessage;
      assistantMsg: AiMessage;
      messages: AiMessage[];
    }>(`/api/groups/${groupId}/chat`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),

  clearChatMessages: (groupId: string) =>
    request<{ ok: boolean }>(`/api/groups/${groupId}/messages`, {
      method: 'DELETE',
    }),

  listAiSessions: () =>
    request<{ sessions: AiSession[] }>('/api/ai/sessions'),

  createAiSession: (payload?: { title?: string; boundGroupId?: string | null }) =>
    request<{ session: AiSession; sessions: AiSession[] }>('/api/ai/sessions', {
      method: 'POST',
      body: JSON.stringify(payload ?? {}),
    }),

  updateAiSession: (
    id: string,
    patch: { title?: string; boundGroupId?: string | null; pinned?: boolean }
  ) =>
    request<{ session: AiSession; sessions: AiSession[] }>(`/api/ai/sessions/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteAiSession: (id: string) =>
    request<{ ok: boolean; sessions: AiSession[] }>(`/api/ai/sessions/${id}`, {
      method: 'DELETE',
    }),

  listAiSessionMessages: (sessionId: string) =>
    request<{ session: AiSession; messages: GlobalAiMessage[] }>(
      `/api/ai/sessions/${sessionId}/messages`
    ),

  clearAiSessionMessages: (sessionId: string) =>
    request<{ ok: boolean; session: AiSession | null; messages: GlobalAiMessage[] }>(
      `/api/ai/sessions/${sessionId}/messages`,
      { method: 'DELETE' }
    ),

  listUserMemories: () =>
    request<{ memories: UserMemory[] }>('/api/ai/memories'),

  createUserMemory: (payload: {
    category: UserMemoryCategory;
    content: string;
    enabled?: boolean;
  }) =>
    request<{ memory: UserMemory; action: string; memories: UserMemory[] }>(
      '/api/ai/memories',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  updateUserMemory: (
    id: string,
    patch: { category?: UserMemoryCategory; content?: string; enabled?: boolean }
  ) =>
    request<{ memory: UserMemory; memories: UserMemory[] }>(`/api/ai/memories/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  deleteUserMemory: (id: string) =>
    request<{ ok: boolean; memories: UserMemory[] }>(`/api/ai/memories/${id}`, {
      method: 'DELETE',
    }),

  listGuideMessages: (sessionId?: string | null) =>
    request<{ session: AiSession | null; messages: GlobalAiMessage[] }>(
      sessionId
        ? `/api/ai/guide/messages?sessionId=${encodeURIComponent(sessionId)}`
        : '/api/ai/guide/messages'
    ),

  askBuyingGuide: (question: string, activeGroupId?: string | null, sessionId?: string | null) =>
    request<{
      session: AiSession | null;
      userMsg: GlobalAiMessage;
      assistantMsg: GlobalAiMessage;
      messages: GlobalAiMessage[];
    }>('/api/ai/guide', {
      method: 'POST',
      body: JSON.stringify({
        question,
        sessionId: sessionId || undefined,
        activeGroupId: activeGroupId || undefined,
      }),
    }),

  streamBuyingGuide: async (
    question: string,
    activeGroupId: string | null | undefined,
    onEvent: (ev: AiGuideStreamEvent) => void,
    signal?: AbortSignal,
    imageDataUrl?: string | null,
    sessionId?: string | null,
    enableWebSearch = true,
    weatherOpts?: { enableWeatherContext?: boolean; userCity?: string }
  ): Promise<void> => {
    const res = await fetch('/api/ai/guide/stream', {
      method: 'POST',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        question,
        sessionId: sessionId || undefined,
        activeGroupId: activeGroupId ?? null,
        imageDataUrl: imageDataUrl || undefined,
        enableWebSearch,
        ...(weatherOpts?.enableWeatherContext !== undefined
          ? { enableWeatherContext: weatherOpts.enableWeatherContext }
          : {}),
        ...(weatherOpts?.userCity !== undefined ? { userCity: weatherOpts.userCity } : {}),
      }),
      signal,
    });
    if (!res.ok) {
      const errData = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(errData.error || `流式请求失败 (${res.status})`);
    }
    if (!res.body) {
      throw new Error('浏览器不支持流式响应体');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let lineBuf = '';

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      lineBuf += decoder.decode(value, { stream: true });
      const lines = lineBuf.split(/\r?\n/);
      lineBuf = lines.pop() ?? '';

      for (const rawLine of lines) {
        const line = rawLine.trim();
        if (!line || !line.startsWith('data:')) continue;
        const payload = line.slice(5).trim();
        if (!payload) continue;
        try {
          onEvent(JSON.parse(payload) as AiGuideStreamEvent);
        } catch {
          // Ignore malformed event chunk
        }
      }
    }

    if (lineBuf.trim().startsWith('data:')) {
      const tail = lineBuf.trim().slice(5).trim();
      if (tail) {
        try {
          onEvent(JSON.parse(tail) as AiGuideStreamEvent);
        } catch {
          // Ignore trailing partial chunk
        }
      }
    }
  },

  clearGuideMessages: (sessionId?: string | null) =>
    request<{ ok: boolean; messages: GlobalAiMessage[] }>(
      sessionId
        ? `/api/ai/guide/messages?sessionId=${encodeURIComponent(sessionId)}`
        : '/api/ai/guide/messages',
      {
        method: 'DELETE',
      }
    ),

  parseScreenshot: (imageDataUrl: string) =>
    request<{
      ok: boolean;
      parsed?: {
        platform: Platform;
        title: string;
        shopName: string;
        skuLabel: string;
        listPrice: number | null;
        fullReduction: number;
        coupon: number;
        subsidy: number;
        cashback: number;
        shippingFee: number;
        netPrice: number | null;
        specQty: number | null;
        specUnit: string | null;
        notes: string;
      };
      error?: string;
    }>('/api/ai/parse-screenshot', {
      method: 'POST',
      body: JSON.stringify({ imageDataUrl }),
    }),

  listAlerts: () =>
    request<{ alerts: AlertRecord[]; unreadCount: number }>('/api/alerts'),

  markAlertRead: (id: string) =>
    request<{ ok: boolean }>(`/api/alerts/${id}/read`, { method: 'POST' }),

  markAllAlertsRead: () =>
    request<{ ok: boolean }>('/api/alerts/read-all', { method: 'POST' }),

  deleteAlert: (id: string) =>
    request<{ ok: boolean; deleted: boolean }>(`/api/alerts/${id}`, { method: 'DELETE' }),

  clearAlerts: (mode: 'read' | 'all' = 'all') =>
    request<{ ok: boolean; deletedCount: number }>(`/api/alerts?mode=${mode}`, {
      method: 'DELETE',
    }),

  getSettings: () => request<{ settings: AppSettings }>('/api/settings'),

  updateSettings: (patch: Partial<AppSettings>) =>
    request<{ settings: AppSettings }>('/api/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),

  getWeather: (city?: string, force = false) => {
    const params = new URLSearchParams();
    if (city && city.trim()) params.set('city', city.trim());
    if (force) params.set('force', '1');
    const qs = params.toString();
    return request<{ ok: boolean; city: string; weather: WeatherSnapshot | null; error?: string }>(
      qs ? `/api/weather?${qs}` : '/api/weather'
    );
  },

  detectLocation: () =>
    request<{
      ok: boolean;
      city: string;
      region?: string;
      countryCode?: string;
      isProxySuspected?: boolean;
      weather: WeatherSnapshot | null;
      error?: string;
    }>('/api/weather/detect', { method: 'POST' }),

  fetchLlmModels: (llmBaseUrl: string, llmApiKey: string) =>
    request<{ ok: boolean; models: string[]; error?: string }>(
      '/api/settings/fetch-models',
      {
        method: 'POST',
        body: JSON.stringify({ llmBaseUrl, llmApiKey }),
      }
    ),

  testLlm: (payload: { llmBaseUrl: string; llmApiKey: string; llmModel: string }) =>
    request<{ ok: boolean; reply?: string; error?: string }>(
      '/api/settings/test-llm',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  testWebSearch: (payload: {
    query?: string;
    webSearchProvider?: WebSearchProvider;
    webSearchApiKey?: string;
    llmBaseUrl?: string;
    llmApiKey?: string;
  }) =>
    request<{
      ok: boolean;
      provider: string;
      count: number;
      items: WebSearchSource[];
      error?: string;
    }>('/api/ai/web-search/test', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  testWebhook: (payload: { webhookUrl: string; webhookType: string }) =>
    request<{ ok: boolean; error?: string }>('/api/settings/test-webhook', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getBookmarklet: (origin: string) =>
    request<{ origin: string; code: string }>(
      `/api/bookmarklet?origin=${encodeURIComponent(origin)}`
    ),

  resetDemo: () =>
    request<{ ok: boolean; groups: GroupSummary[] }>('/api/demo/reset', {
      method: 'POST',
      body: JSON.stringify({ confirm: CONFIRM }),
    }),

  clearDemo: () =>
    request<{ ok: boolean; groups: GroupSummary[] }>('/api/demo/clear', {
      method: 'POST',
      body: JSON.stringify({ confirm: CONFIRM }),
    }),

  exportBackup: (includeSecrets = false) =>
    request<LedgerBackupPayload>(
      `/api/backup/export?includeSecrets=${includeSecrets ? '1' : '0'}`
    ),

  importBackup: (backup: LedgerBackupPayload, mode: 'replace' | 'merge' = 'replace') =>
    request<{
      ok: boolean;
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
      groups: GroupSummary[];
    }>('/api/backup/import', {
      method: 'POST',
      body: JSON.stringify({ backup, mode, confirm: CONFIRM }),
    }),

  getExtensionToken: () =>
    request<{ token: string; origin: string }>('/api/auth/token'),

  checkUpdate: (force = false) =>
    request<{
      ok: boolean;
      configured: boolean;
      currentVersion: string;
      latestVersion: string | null;
      hasUpdate: boolean;
      releaseUrl: string | null;
      releaseNotes: string;
      checkedAt: string;
      error?: string;
    }>(`/api/updates/check${force ? '?force=1' : ''}`),

  rotateAuthToken: () =>
    request<{ ok: boolean; error?: string }>('/api/auth/rotate', {
      method: 'POST',
    }),
};
