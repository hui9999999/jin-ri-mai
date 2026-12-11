import * as cheerio from 'cheerio';
import type { WebSearchProvider, WebSearchSource } from '../../shared/types.js';
import { assertSafeExternalUrl, safeFetch } from '../security.js';

async function safeWebFetch(url: string, init: RequestInit): Promise<Response> {
  return safeFetch(url, init, { allowLocal: true, timeoutMs: 12000 });
}

const BROWSER_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export function cleanSearchTopic(
  question: string,
  contextGroupName?: string
): string {
  const cleaned = (question || '')
    .replace(
      /(?:有那几款|有哪几款|有哪些|有什么|哪几款|哪款好|哪款|都是什么|请问一下|请问|帮我推荐|帮我看看|帮我分析|帮我|推荐一下|推荐|我想买|想买一个?|买什么好|有没有什么|怎么选|怎么挑|值得买吗|怎么样|多少钱|麻烦|最新的?|最近出的?|今年出的?)/g,
      ' '
    )
    .replace(/[？?!！。，、：；""''（）()【】\[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned || (contextGroupName || '').trim();
}

const EXPLICIT_LOCATION_HINT_RE =
  /(?:北京|上海|广州|深圳|杭州|南京|苏州|成都|重庆|武汉|西安|天津|长沙|郑州|青岛|济南|宁波|厦门|福州|合肥|昆明|沈阳|大连|哈尔滨|长春|太原|石家庄|南宁|海口|三亚|贵阳|兰州|南昌|温州|东莞|佛山|无锡|浙江|广东|江苏|四川|湖北|湖南|山东|河南|河北|福建|安徽|陕西|辽宁|吉林|黑龙江|海南|广西|云南|贵州|山西|甘肃|内蒙古|新疆|宁夏|青海|西藏|香港|澳门|台湾)/;

const SUBSIDY_POLICY_RE =
  /国补|以旧换新|政府补贴|地方补贴|家电补贴|数码补贴|消费券|云闪付|本地补贴|补贴怎么领|有补贴吗/;

const LOCAL_SERVICE_RE = /水质|供暖|暖气|回南天|梅雨|现货|次日达/;

const CLIMATE_TIME_RE = /(?:现在|最近|这周|降温|天冷|太热|潮湿|干燥|本地|这边|我们这)/;

const CLIMATE_PRODUCT_RE =
  /(?:穿什么|盖多厚|被子|羽绒服|冲锋衣|空调|除湿机|加湿器|取暖器|电暖器|凉席|防晒|雨伞|雨衣|枕头|四件套)/;

export function shouldAttachCityToWebQuery(question: string, userCity?: string): boolean {
  const cleanCity = (userCity || '')
    .trim()
    .replace(/(?:特别行政区|自治州|地区|市|省)$/u, '')
    .trim();
  if (!cleanCity) return false;

  const q = (question || '').trim();
  if (!q) return false;
  if (q.includes(cleanCity) || EXPLICIT_LOCATION_HINT_RE.test(q)) {
    return false;
  }

  if (SUBSIDY_POLICY_RE.test(q) || LOCAL_SERVICE_RE.test(q)) {
    return true;
  }
  if (CLIMATE_TIME_RE.test(q) && CLIMATE_PRODUCT_RE.test(q)) {
    return true;
  }
  return false;
}

export function buildFreshnessWebQueries(
  question: string,
  contextGroupName?: string,
  now = new Date(),
  userCity?: string
): { primaryQuery: string; recentQuery: string | null } {
  const topic = cleanSearchTopic(question, contextGroupName);
  if (!topic) return { primaryQuery: '', recentQuery: null };

  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const attachCity = shouldAttachCityToWebQuery(question, userCity);
  const cleanCity = (userCity || '')
    .trim()
    .replace(/(?:特别行政区|自治州|地区|市|省)$/u, '')
    .trim();

  if (attachCity && cleanCity && SUBSIDY_POLICY_RE.test(question)) {
    return {
      primaryQuery: `${year}年 ${cleanCity} ${topic} 政策 领取`.replace(/\s+/g, ' ').trim().slice(0, 64),
      recentQuery: `${year}年${month}月 ${cleanCity} ${topic} 最新`.replace(/\s+/g, ' ').trim().slice(0, 64),
    };
  }

  const hasExplicitYear = /\b20[1-3]\d\b/.test(topic);
  const needsFreshness = /(?:最新|新款|新品|今年|最近|近期|新机|换代|发布|推荐|买哪款|哪款好|哪几款|那几款|对比|配置|值得买|排行|性价比)/.test(
    question
  );

  let primaryQuery =
    needsFreshness && !hasExplicitYear
      ? `${year}年 ${topic} 最新款 机型`.replace(/\s+/g, ' ').trim().slice(0, 64)
      : topic.slice(0, 64);

  if (attachCity && cleanCity) {
    primaryQuery = `${cleanCity} ${primaryQuery}`.replace(/\s+/g, ' ').trim().slice(0, 64);
  }

  const recentQuery =
    needsFreshness && !hasExplicitYear
      ? (month === 1
          ? `${prevYear}年12月 ${year}年1月 ${topic} 新发布 最新款`
          : `${year}年${prevMonth}月 ${month}月 ${topic} 新发布 最新款`
        )
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 64)
      : null;

  return { primaryQuery, recentQuery };
}

export function buildLiveWebSearchQuery(
  question: string,
  contextGroupName?: string,
  nowOrYear: number | Date = new Date(),
  userCity?: string
): string {
  const now =
    typeof nowOrYear === 'number'
      ? new Date(nowOrYear, new Date().getMonth(), new Date().getDate())
      : nowOrYear;
  return buildFreshnessWebQueries(question, contextGroupName, now, userCity).primaryQuery;
}

function decodeBingTargetUrl(rawHref: string): string {
  const href = (rawHref || '').trim();
  if (!href) return '';
  try {
    const u = new URL(href, 'https://cn.bing.com');
    const encodedU = u.searchParams.get('u');
    if (encodedU && encodedU.startsWith('a1') && encodedU.length > 4) {
      let b64 = encodedU.slice(2).replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4 !== 0) b64 += '=';
      const decoded = Buffer.from(b64, 'base64').toString('utf8');
      if (/^https?:\/\//i.test(decoded)) return decoded;
    }
    const directParam = u.searchParams.get('url');
    if (directParam && /^https?:\/\//i.test(directParam)) {
      return directParam;
    }
  } catch {
    // Ignore malformed Bing redirect URL
  }
  return href;
}

export function parseBingWebHtml(html: string, limit = 6): WebSearchSource[] {
  const $ = cheerio.load(html || '');
  const items: WebSearchSource[] = [];
  const seen = new Set<string>();

  $('li.b_algo').each((_, el) => {
    if (items.length >= limit) return;
    const node = $(el);
    const linkEl = node.find('h2 a').first();
    const title = linkEl.text().replace(/\s+/g, ' ').trim();
    const rawHref = linkEl.attr('href') || '';
    const url = decodeBingTargetUrl(rawHref);
    if (!title || !/^https?:\/\//i.test(url)) return;

    const snippet = node
      .find('.b_caption p, .b_algoSlug, p')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    const citeText = node.find('cite').first().text().replace(/\s+/g, ' ').trim();
    const siteName = citeText.replace(/^https?:\/\//i, '').split('/')[0].slice(0, 32) || undefined;
    const dateMatch = snippet.match(/(20[1-3]\d[-/.年]\d{1,2}[-/.月]\d{1,2}日?)/);

    const key = url.split('#')[0];
    if (seen.has(key)) return;
    seen.add(key);

    items.push({
      title,
      url,
      snippet,
      siteName,
      publishedAt: dateMatch ? dateMatch[1] : undefined,
      provider: 'bing-web',
    });
  });

  return items;
}

export function parseBingNewsRss(xml: string, limit = 6): WebSearchSource[] {
  const $ = cheerio.load(xml || '', { xmlMode: true });
  const items: WebSearchSource[] = [];
  const seen = new Set<string>();

  $('item').each((_, el) => {
    if (items.length >= limit) return;
    const node = $(el);
    const title = node.find('title').first().text().replace(/\s+/g, ' ').trim();
    const rawLink = node.find('link').first().text().trim();
    const url = decodeBingTargetUrl(rawLink);
    if (!title || !/^https?:\/\//i.test(url)) return;

    const rawDesc = node.find('description').first().text();
    const snippet = rawDesc
      .replace(/<[^>]+>/g, ' ')
      .replace(/&nbsp;/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    const pubDateRaw = node.find('pubDate').first().text().trim();
    let publishedAt: string | undefined;
    if (pubDateRaw) {
      const ts = Date.parse(pubDateRaw);
      if (Number.isFinite(ts)) {
        publishedAt = new Date(ts).toISOString().slice(0, 10);
      }
    }

    const siteName =
      node.find('News\\:Source, source').first().text().trim().slice(0, 32) || undefined;

    const key = url.split('#')[0];
    if (seen.has(key)) return;
    seen.add(key);

    items.push({
      title,
      url,
      snippet,
      siteName,
      publishedAt,
      provider: 'bing-news',
    });
  });

  return items;
}

export function parseDuckDuckGoHtml(html: string, limit = 6): WebSearchSource[] {
  const $ = cheerio.load(html || '');
  const items: WebSearchSource[] = [];
  const seen = new Set<string>();

  $('.result, .results_links').each((_, el) => {
    if (items.length >= limit) return;
    const node = $(el);
    const linkEl = node.find('a.result__a').first();
    const title = linkEl.text().replace(/\s+/g, ' ').trim();
    let url = (linkEl.attr('href') || '').trim();
    if (url.startsWith('//')) url = `https:${url}`;
    try {
      const parsed = new URL(url, 'https://duckduckgo.com');
      const uddg = parsed.searchParams.get('uddg');
      if (uddg && /^https?:\/\//i.test(uddg)) url = uddg;
    } catch {
      // Ignore malformed DDG link
    }
    if (!title || !/^https?:\/\//i.test(url)) return;

    const snippet = node
      .find('.result__snippet')
      .first()
      .text()
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);

    if (seen.has(url)) return;
    seen.add(url);

    items.push({
      title,
      url,
      snippet,
      provider: 'duckduckgo',
    });
  });

  return items;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  parentSignal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onParentAbort = () => controller.abort();
  parentSignal?.addEventListener('abort', onParentAbort, { once: true });
  try {
    return await safeWebFetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
    parentSignal?.removeEventListener('abort', onParentAbort);
  }
}

async function searchViaTavily(
  query: string,
  apiKey: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; items: WebSearchSource[]; error?: string }> {
  const res = await fetchWithTimeout(
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: limit,
        search_depth: 'basic',
        include_answer: false,
      }),
    },
    5000,
    signal
  );
  if (!res.ok) {
    return { ok: false, items: [], error: `Tavily 返回 HTTP ${res.status}` };
  }
  const json = (await res.json()) as {
    results?: Array<{ title?: string; url?: string; content?: string; published_date?: string }>;
  };
  const items: WebSearchSource[] = (json.results ?? [])
    .filter((r) => r.title && r.url)
    .slice(0, limit)
    .map((r) => {
      let siteName: string | undefined;
      try {
        siteName = new URL(r.url!).hostname.replace(/^www\./, '');
      } catch {
        siteName = undefined;
      }
      return {
        title: String(r.title).trim(),
        url: String(r.url).trim(),
        snippet: String(r.content ?? '').replace(/\s+/g, ' ').trim().slice(0, 220),
        siteName,
        publishedAt: r.published_date ? String(r.published_date).slice(0, 10) : undefined,
        provider: 'tavily',
      };
    });
  return { ok: items.length > 0, items };
}

async function searchViaBocha(
  query: string,
  apiKey: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; items: WebSearchSource[]; error?: string }> {
  const res = await fetchWithTimeout(
    'https://api.bochaai.com/v1/web-search',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        freshness: 'oneMonth',
        summary: false,
        count: limit,
      }),
    },
    5000,
    signal
  );
  if (!res.ok) {
    return { ok: false, items: [], error: `Bocha 返回 HTTP ${res.status}` };
  }
  const json = (await res.json()) as {
    data?: {
      webPages?: {
        value?: Array<{
          name?: string;
          url?: string;
          snippet?: string;
          siteName?: string;
          datePublished?: string;
        }>;
      };
    };
  };
  const items: WebSearchSource[] = (json.data?.webPages?.value ?? [])
    .filter((r) => r.name && r.url)
    .slice(0, limit)
    .map((r) => ({
      title: String(r.name).trim(),
      url: String(r.url).trim(),
      snippet: String(r.snippet ?? '').replace(/\s+/g, ' ').trim().slice(0, 220),
      siteName: r.siteName ? String(r.siteName).slice(0, 32) : undefined,
      publishedAt: r.datePublished ? String(r.datePublished).slice(0, 10) : undefined,
      provider: 'bocha',
    }));
  return { ok: items.length > 0, items };
}

export function resolveDeepSeekSearchEndpoint(baseUrl?: string): string {
  const clean = (baseUrl || 'https://api.deepseek.com/v1')
    .trim()
    .replace(/\/chat\/completions\/?$/i, '')
    .replace(/\/+$/, '');
  if (!clean) return 'https://api.deepseek.com/v1/tools/search';
  const candidate = clean.endsWith('/v1')
    ? `${clean}/tools/search`
    : `${clean}/v1/tools/search`;
  try {
    assertSafeExternalUrl(candidate, { allowLocal: true });
    return candidate;
  } catch {
    // 非法/内网地址一律回落到官方端点，避免把密钥发往不可信目标
    return 'https://api.deepseek.com/v1/tools/search';
  }
}

export function parseDeepSeekSearchResponse(
  json: unknown,
  limit = 6
): WebSearchSource[] {
  const results = (
    json as {
      results?: Array<{
        title?: string;
        url?: string;
        snippet?: string;
        summary?: string;
      }>;
    } | null
  )?.results;
  if (!Array.isArray(results)) return [];

  const items: WebSearchSource[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    if (items.length >= limit) break;
    const title = String(r?.title ?? '').replace(/\s+/g, ' ').trim();
    const url = String(r?.url ?? '').trim();
    if (!title || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);

    let siteName: string | undefined;
    try {
      siteName = new URL(url).hostname.replace(/^www\./, '');
    } catch {
      siteName = undefined;
    }

    const snippet = String(r?.snippet ?? r?.summary ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 220);
    const summary = String(r?.summary ?? '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 600);

    items.push({
      title,
      url,
      snippet,
      summary: summary || undefined,
      siteName,
      provider: 'deepseek',
    });
  }
  return items;
}

async function searchViaDeepSeek(
  query: string,
  apiKey: string,
  baseUrl: string | undefined,
  limit: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; items: WebSearchSource[]; error?: string }> {
  const endpoint = resolveDeepSeekSearchEndpoint(baseUrl);
  const res = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        query,
        count: limit,
        need_content: false,
      }),
    },
    6000,
    signal
  );
  if (!res.ok) {
    return { ok: false, items: [], error: `DeepSeek Search 返回 HTTP ${res.status}` };
  }
  const items = parseDeepSeekSearchResponse(await res.json(), limit);
  return {
    ok: items.length > 0,
    items,
    error: items.length === 0 ? 'DeepSeek Search 未返回匹配结果' : undefined,
  };
}

async function searchViaSerper(
  query: string,
  apiKey: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; items: WebSearchSource[]; error?: string }> {
  const res = await fetchWithTimeout(
    'https://google.serper.dev/search',
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-API-KEY': apiKey,
      },
      body: JSON.stringify({
        q: query,
        gl: 'cn',
        hl: 'zh-cn',
        num: limit,
      }),
    },
    5000,
    signal
  );
  if (!res.ok) {
    return { ok: false, items: [], error: `Serper 返回 HTTP ${res.status}` };
  }
  const json = (await res.json()) as {
    organic?: Array<{ title?: string; link?: string; snippet?: string; date?: string }>;
  };
  const items: WebSearchSource[] = (json.organic ?? [])
    .filter((r) => r.title && r.link)
    .slice(0, limit)
    .map((r) => {
      let siteName: string | undefined;
      try {
        siteName = new URL(r.link!).hostname.replace(/^www\./, '');
      } catch {
        siteName = undefined;
      }
      return {
        title: String(r.title).trim(),
        url: String(r.link).trim(),
        snippet: String(r.snippet ?? '').replace(/\s+/g, ' ').trim().slice(0, 220),
        siteName,
        publishedAt: r.date ? String(r.date).slice(0, 16) : undefined,
        provider: 'serper',
      };
    });
  return { ok: items.length > 0, items };
}

async function searchViaBingAndFallback(
  query: string,
  limit: number,
  signal?: AbortSignal
): Promise<{ ok: boolean; provider: string; items: WebSearchSource[]; error?: string }> {
  const q = encodeURIComponent(query);
  const bingHeaders = {
    'User-Agent': BROWSER_UA,
    Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
  };

  const [webRes, newsRes] = await Promise.allSettled([
    fetchWithTimeout(
      `https://cn.bing.com/search?q=${q}&ensearch=0&setlang=zh-Hans`,
      { headers: bingHeaders },
      4500,
      signal
    ).then(async (r) => (r.ok ? parseBingWebHtml(await r.text(), limit) : [])),
    fetchWithTimeout(
      `https://cn.bing.com/news/search?q=${q}&format=rss`,
      { headers: bingHeaders },
      4500,
      signal
    ).then(async (r) => (r.ok ? parseBingNewsRss(await r.text(), limit) : [])),
  ]);

  const webItems = webRes.status === 'fulfilled' ? webRes.value : [];
  const newsItems = newsRes.status === 'fulfilled' ? newsRes.value : [];

  const preferNewsFirst = /(?:最新|新款|新品|发布|今年|20[23]\d)/.test(query);
  const combinedRaw = preferNewsFirst
    ? [...newsItems.slice(0, 4), ...webItems]
    : [...webItems, ...newsItems.slice(0, 3)];

  const merged: WebSearchSource[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  for (const it of combinedRaw) {
    const normUrl = it.url.split('#')[0];
    const normTitle = it.title.toLowerCase().replace(/\s+/g, '').slice(0, 28);
    if (seenUrls.has(normUrl) || seenTitles.has(normTitle)) continue;
    seenUrls.add(normUrl);
    seenTitles.add(normTitle);
    merged.push(it);
    if (merged.length >= limit) break;
  }

  if (merged.length > 0) {
    const providerLabel =
      newsItems.length > 0 && webItems.length > 0
        ? 'Bing 网页+资讯'
        : newsItems.length > 0
          ? 'Bing 资讯'
          : 'Bing 网页';
    return { ok: true, provider: providerLabel, items: merged };
  }

  // Fallback: DuckDuckGo HTML
  try {
    const ddgRes = await fetchWithTimeout(
      `https://html.duckduckgo.com/html/?q=${q}`,
      { headers: bingHeaders },
      4500,
      signal
    );
    if (ddgRes.ok) {
      const ddgItems = parseDuckDuckGoHtml(await ddgRes.text(), limit);
      if (ddgItems.length > 0) {
        return { ok: true, provider: 'DuckDuckGo', items: ddgItems };
      }
    }
  } catch {
    // Ignore DDG fallback error
  }

  return {
    ok: false,
    provider: 'Bing',
    items: [],
    error: '未获取到公开网页检索结果（可能受网络或验证码限制）',
  };
}

export async function searchLiveWeb(
  query: string,
  options?: {
    provider?: WebSearchProvider;
    apiKey?: string;
    llmBaseUrl?: string;
    llmApiKey?: string;
    limit?: number;
    signal?: AbortSignal;
  }
): Promise<{ ok: boolean; provider: string; items: WebSearchSource[]; error?: string }> {
  const cleanQuery = (query || '').trim();
  if (!cleanQuery) {
    return { ok: false, provider: 'none', items: [], error: '检索词为空' };
  }

  const limit = Math.max(1, Math.min(10, options?.limit ?? 6));
  const apiKey = (options?.apiKey || '').trim();
  const llmApiKey = (options?.llmApiKey || '').trim();
  const llmBaseUrl = (options?.llmBaseUrl || '').trim();
  const isDeepSeekLlm = Boolean(llmBaseUrl.toLowerCase().includes('deepseek'));
  const deepseekKey = apiKey || (isDeepSeekLlm ? llmApiKey : '');
  const provider = options?.provider ?? 'auto';
  const signal = options?.signal;

  try {
    if (provider === 'deepseek') {
      if (!deepseekKey) {
        return {
          ok: false,
          provider: 'DeepSeek 联网搜索',
          items: [],
          error: '请先在上方填入 DeepSeek API Key，或在搜索 API Key 中填写密钥',
        };
      }
      const res = await searchViaDeepSeek(
        cleanQuery,
        deepseekKey,
        isDeepSeekLlm ? llmBaseUrl : undefined,
        limit,
        signal
      );
      return { ...res, provider: 'DeepSeek 联网搜索' };
    }

    if (apiKey && (provider === 'tavily' || (provider === 'auto' && apiKey.startsWith('tvly-')))) {
      const res = await searchViaTavily(cleanQuery, apiKey, limit, signal);
      if (res.ok) return { ok: true, provider: 'Tavily', items: res.items };
      if (provider === 'tavily') return { ...res, provider: 'Tavily' };
    }

    if (provider === 'auto' && isDeepSeekLlm && deepseekKey) {
      const res = await searchViaDeepSeek(
        cleanQuery,
        deepseekKey,
        llmBaseUrl,
        limit,
        signal
      ).catch(() => ({ ok: false, items: [] as WebSearchSource[], error: undefined }));
      if (res.ok && res.items.length > 0) {
        return { ok: true, provider: 'DeepSeek 联网搜索', items: res.items };
      }
      // Fall through silently to built-in Bing if relay or DeepSeek search endpoint unavailable
    }

    if (apiKey && provider === 'bocha') {
      const res = await searchViaBocha(cleanQuery, apiKey, limit, signal);
      if (res.ok) return { ok: true, provider: 'Bocha', items: res.items };
      return { ...res, provider: 'Bocha' };
    }

    if (apiKey && provider === 'serper') {
      const res = await searchViaSerper(cleanQuery, apiKey, limit, signal);
      if (res.ok) return { ok: true, provider: 'Serper', items: res.items };
      return { ...res, provider: 'Serper' };
    }

    return await searchViaBingAndFallback(cleanQuery, limit, signal);
  } catch (err) {
    return {
      ok: false,
      provider,
      items: [],
      error: err instanceof Error ? err.message : '联网检索异常',
    };
  }
}

export async function searchLiveWebMulti(
  queries: string[],
  options?: {
    provider?: WebSearchProvider;
    apiKey?: string;
    llmBaseUrl?: string;
    llmApiKey?: string;
    limit?: number;
    signal?: AbortSignal;
  }
): Promise<{ ok: boolean; provider: string; items: WebSearchSource[]; error?: string }> {
  const uniqueQueries = Array.from(
    new Set(queries.map((q) => (q || '').trim()).filter(Boolean))
  ).slice(0, 2);
  if (uniqueQueries.length === 0) {
    return { ok: false, provider: 'none', items: [], error: '检索词为空' };
  }
  if (uniqueQueries.length === 1) {
    return searchLiveWeb(uniqueQueries[0], options);
  }

  const perQueryLimit = Math.min(8, Math.max(4, Math.ceil((options?.limit ?? 10) * 0.65)));
  const settled = await Promise.allSettled(
    uniqueQueries.map((q) =>
      searchLiveWeb(q, {
        ...options,
        limit: perQueryLimit,
      })
    )
  );

  const merged: WebSearchSource[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const providers: string[] = [];
  let lastError: string | undefined;
  const maxItems = Math.max(1, Math.min(12, options?.limit ?? 10));

  for (const s of settled) {
    if (s.status !== 'fulfilled') continue;
    const res = s.value;
    if (res.ok && res.items.length > 0) {
      if (!providers.includes(res.provider)) providers.push(res.provider);
      for (const it of res.items) {
        const normUrl = it.url.split('#')[0];
        const normTitle = it.title.toLowerCase().replace(/\s+/g, '').slice(0, 28);
        if (seenUrls.has(normUrl) || seenTitles.has(normTitle)) continue;
        seenUrls.add(normUrl);
        seenTitles.add(normTitle);
        merged.push(it);
        if (merged.length >= maxItems) break;
      }
    } else if (res.error) {
      lastError = res.error;
    }
    if (merged.length >= maxItems) break;
  }

  return {
    ok: merged.length > 0,
    provider: providers.join(' + ') || 'none',
    items: merged,
    error: merged.length === 0 ? lastError : undefined,
  };
}
