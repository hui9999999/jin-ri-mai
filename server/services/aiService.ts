import crypto from 'node:crypto';
import { generateLocalAdvice, generateLocalChatReply } from '../../shared/advisor.js';
import {
  generateLocalBuyingGuide,
  type SmzdmGuideHint,
} from '../../shared/buyingGuide.js';
import {
  PLATFORM_LABELS,
  USER_MEMORY_CATEGORY_LABELS,
  type AiAdviceReport,
  type AiGuideStep,
  type AiGuideStreamEvent,
  type AiMessage,
  type AppSettings,
  type EnrichedOffer,
  type GlobalAiMessage,
  type GroupSummary,
  type Platform,
  type PriceHealthReport,
  type ProductGroup,
  type SearchHistoryEntry,
  type UserMemory,
  type UserMemoryCategory,
  type WeatherSnapshot,
  type WebSearchSource,
} from '../../shared/types.js';
import { searchSmzdmDeals } from '../adapters/smzdm.js';
import { buildFreshnessWebQueries, searchLiveWeb, searchLiveWebMulti } from '../adapters/webSearch.js';
import { fetchWeatherByCity, formatWeatherPromptContext } from './weatherService.js';
import { assertSafeExternalUrl, safeFetch } from '../security.js';

function normalizeBaseUrl(raw: string): string {
  return (raw || '').trim().replace(/\/+$/, '');
}

/** 所有 LLM / 搜索出站请求统一走 SSRF 校验与重定向逐跳检查 */
async function safeChatFetch(url: string, init: RequestInit): Promise<Response> {
  return safeFetch(url, init, { allowLocal: true, timeoutMs: 60000 });
}

function chatEndpoint(baseUrl: string): string {
  const clean = normalizeBaseUrl(baseUrl);
  const url = clean.endsWith('/chat/completions')
    ? clean
    : `${clean}/chat/completions`;
  assertSafeExternalUrl(url, { allowLocal: true });
  return url;
}

export async function fetchAvailableModels(
  baseUrlInput: string,
  apiKeyInput: string
): Promise<{ ok: boolean; models: string[]; error?: string }> {
  const baseUrl = normalizeBaseUrl(baseUrlInput);
  const apiKey = (apiKeyInput || '').trim();
  if (!baseUrl) {
    return { ok: false, models: [], error: '请先填写 API Base URL' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);

  try {
    const modelsUrl = baseUrl.endsWith('/models') ? baseUrl : `${baseUrl}/models`;
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await safeChatFetch(modelsUrl, { signal: controller.signal, headers });
    if (res.ok) {
      const data = (await res.json()) as {
        data?: Array<{ id?: string; name?: string }>;
        models?: Array<{ id?: string; name?: string }>;
      };
      const rawItems = [...(data.data ?? []), ...(data.models ?? [])];
      const list = rawItems
        .map((m) => (typeof m.id === 'string' && m.id ? m.id : typeof m.name === 'string' && m.name ? m.name : ''))
        .filter((s): s is string => s.length > 0);
      const unique = Array.from(new Set(list)).sort((a, b) => a.localeCompare(b));
      if (unique.length > 0) {
        return { ok: true, models: unique };
      }
    }

    // Ollama fallback if port 11434
    if (baseUrl.includes('11434')) {
      const ollamaRoot = baseUrl.replace(/\/v1$/, '');
      const tagRes = await safeChatFetch(`${ollamaRoot}/api/tags`, { signal: controller.signal });
      if (tagRes.ok) {
        const tagData = (await tagRes.json()) as { models?: Array<{ name?: string }> };
        const names = (tagData.models ?? []).map((m) => m.name || '').filter(Boolean);
        return { ok: true, models: names };
      }
    }

    return {
      ok: false,
      models: [],
      error: `接口返回 HTTP ${res.status}，请检查 Base URL 和 API Key 是否正确（也可直接手动输入模型名）。`,
    };
  } catch (err) {
    return {
      ok: false,
      models: [],
      error: `拉取模型列表失败：${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}

export async function testLlmConnection(
  settings: AppSettings
): Promise<{ ok: boolean; reply?: string; error?: string }> {
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const apiKey = (settings.llmApiKey || '').trim();
  const model = (settings.llmModel || '').trim();

  if (!baseUrl || !model) {
    return { ok: false, error: '请填写完整的 Base URL 和模型名称' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await safeChatFetch(chatEndpoint(baseUrl), {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model,
        max_tokens: 24,
        messages: [{ role: 'user', content: '回复“连通正常”四个字' }],
      }),
    });
    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return { ok: false, error: `HTTP ${res.status}: ${txt.slice(0, 140)}` };
    }
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const reply = data?.choices?.[0]?.message?.content?.trim() || '连接成功';
    return { ok: true, reply };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function buildGroupContext(
  group: ProductGroup,
  offers: EnrichedOffer[],
  health: PriceHealthReport
) {
  return {
    product: {
      name: group.name,
      category: group.category,
      status: group.status,
      purchasedPrice: group.purchasedPrice,
      targetPrice: group.targetPrice,
      specSummary: group.specSummary,
      userNotes: group.notes,
      reviewExcerpt: group.reviewExcerpt,
    },
    offers: offers.map((o) => ({
      id: o.id,
      platform: PLATFORM_LABELS[o.platform],
      shopName: o.shopName,
      skuLabel: o.skuLabel || `${o.specQty}${o.specUnit}`,
      listPrice: o.listPrice,
      totalDiscount: o.breakdown.totalDiscount,
      promoSteps: o.breakdown.promoSteps,
      netPrice: o.breakdown.netPrice,
      unitPrice: o.breakdown.unitPrice,
      unitLabel: o.breakdown.unitLabel,
      isOfficial: o.isOfficial,
      inStock: o.inStock,
    })),
    priceHealth: health,
  };
}

export async function generateShoppingAdvice(
  group: ProductGroup,
  offers: EnrichedOffer[],
  health: PriceHealthReport,
  settings: AppSettings
): Promise<AiAdviceReport> {
  const fallback = generateLocalAdvice(group, offers, health);
  const apiKey = (settings.llmApiKey || '').trim();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const model = (settings.llmModel || 'gpt-4o-mini').trim();

  if (!apiKey && !baseUrl.includes('11434')) {
    return fallback;
  }
  if (!baseUrl || !model || offers.length === 0) {
    return fallback;
  }

  const systemPrompt = `你是一位冷静、严谨、精通中国国内电商（京东/淘宝天猫/拼多多）促销规则与消费决策的比价顾问。
请结合商品组信息、促销公式每步拆解、换算单价、近90天历史价格健康度以及用户摘录的评价要点，输出严格合法的 JSON：
{
  "verdict": "buy" | "wait" | "caution",
  "headline": "不超过28字的一句话核心结论",
  "recommendedOfferId": "最推荐的offer id或null",
  "summary": "2-3句跨平台价差与历史价位分析",
  "unitInsight": "1-2句规格单价与隐性门槛（如返现、凑单、非自营售后）分析",
  "pros": ["最多3条买入理由"],
  "risks": ["最多3条潜在风险、评价通病或套路提醒"],
  "checklist": ["最多3条下单前核查清单"]
}`;

  const userPrompt = JSON.stringify(buildGroupContext(group, offers, health), null, 2);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await safeChatFetch(chatEndpoint(baseUrl), {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.3,
        response_format: { type: 'json_object' },
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userPrompt },
        ],
      }),
    });

    if (!res.ok) return fallback;

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) return fallback;

    const jsonText = content
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const parsed = JSON.parse(jsonText) as Partial<AiAdviceReport>;

    const matchedOffer = offers.find((o) => o.id === parsed.recommendedOfferId);
    const verdict =
      parsed.verdict === 'buy' || parsed.verdict === 'wait' || parsed.verdict === 'caution'
        ? parsed.verdict
        : fallback.verdict;

    return {
      id: `advice_llm_${crypto.randomUUID().slice(0, 8)}`,
      groupId: group.id,
      verdict,
      headline: parsed.headline || fallback.headline,
      recommendedOfferId: matchedOffer ? matchedOffer.id : fallback.recommendedOfferId,
      recommendedPlatform: matchedOffer ? matchedOffer.platform : fallback.recommendedPlatform,
      summary: parsed.summary || fallback.summary,
      unitInsight: parsed.unitInsight || fallback.unitInsight,
      pros:
        Array.isArray(parsed.pros) && parsed.pros.length > 0
          ? parsed.pros.slice(0, 4)
          : fallback.pros,
      risks: Array.isArray(parsed.risks) ? parsed.risks.slice(0, 4) : fallback.risks,
      checklist:
        Array.isArray(parsed.checklist) && parsed.checklist.length > 0
          ? parsed.checklist.slice(0, 4)
          : fallback.checklist,
      source: 'llm',
      modelName: model,
      createdAt: new Date().toISOString(),
    };
  } catch {
    return fallback;
  } finally {
    clearTimeout(timer);
  }
}

export async function chatWithAdvisor(
  group: ProductGroup,
  offers: EnrichedOffer[],
  health: PriceHealthReport,
  history: AiMessage[],
  question: string,
  settings: AppSettings
): Promise<{ reply: string; source: 'llm' | 'local' }> {
  const apiKey = (settings.llmApiKey || '').trim();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const model = (settings.llmModel || 'gpt-4o-mini').trim();

  const localFallback = () => ({
    reply: generateLocalChatReply(group, offers, health, question),
    source: 'local' as const,
  });

  if ((!apiKey && !baseUrl.includes('11434')) || !baseUrl || !model) {
    return localFallback();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const systemContent = `你是个人购物比价助手顾问，回答简洁务实、直击痛点。以下是用户当前正在对比的商品上下文 JSON：\n${JSON.stringify(
      buildGroupContext(group, offers, health)
    )}`;

    const recentHistory = history.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const res = await safeChatFetch(chatEndpoint(baseUrl), {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          { role: 'system', content: systemContent },
          ...recentHistory,
          { role: 'user', content: question },
        ],
      }),
    });

    if (!res.ok) return localFallback();
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) return localFallback();
    return { reply: content, source: 'llm' };
  } catch {
    return localFallback();
  } finally {
    clearTimeout(timer);
  }
}

export async function askGlobalBuyingGuide(
  question: string,
  history: GlobalAiMessage[],
  contextGroup: ProductGroup | null,
  settings: AppSettings,
  opts?: { userCity?: string; enableWeatherContext?: boolean }
): Promise<{
  reply: string;
  suggestedKeywords: string[];
  source: 'llm' | 'local';
  modelName: string | null;
}> {
  const apiKey = (settings.llmApiKey || '').trim();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const model = (settings.llmModel || 'gpt-4o-mini').trim();
  const effectiveCity = (opts?.enableWeatherContext ?? settings.enableWeatherContext)
    ? (opts?.userCity ?? settings.userCity ?? '').trim()
    : '';
  const weatherRes = effectiveCity ? await fetchWeatherByCity(effectiveCity, { timeoutMs: 2200 }) : null;
  const weatherBlock = formatWeatherPromptContext(
    effectiveCity,
    weatherRes?.ok ? (weatherRes.weather ?? null) : null
  );

  const localFallback = () => {
    const res = generateLocalBuyingGuide(question, contextGroup?.name);
    return {
      reply: res.reply,
      suggestedKeywords: res.suggestedKeywords,
      source: 'local' as const,
      modelName: '本地选购向导引擎',
    };
  };

  if ((!apiKey && !baseUrl.includes('11434')) || !baseUrl || !model) {
    return localFallback();
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 22000);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const systemPrompt = `你是“今日买”的 AI 选购与配置推荐顾问，专门帮助“不知道买什么产品、不知道买什么配置/版本”的用户做决定。
${weatherBlock}回答要求：
1. 结合用户预算、使用场景，明确给出配置选择要点（例如内存/容量/功率/尺寸/材质等坑点，以及哪些配置不值得多花钱）。
2. 给出 2~3 个具体可搜索的型号或规格关键词，方便用户直接在京东/淘宝/拼多多比价。
3. 尽量以严格 JSON 返回（不要有多余解释）：
{
  "reply": "分点清晰的中文选购与配置建议",
  "suggestedKeywords": ["具体推荐型号1", "具体推荐型号2", "具体推荐型号3"]
}${
      contextGroup
        ? `\n\n用户当前正在查看的商品是：「${contextGroup.name}」（分类：${contextGroup.category}，规格：${contextGroup.specSummary || '未注明'}）。如用户没指定品类，可结合此商品做同类/配置对比。`
        : ''
    }`;

    const recent = history.slice(-8).map((m) => ({
      role: m.role,
      content: m.content,
    }));

    const res = await safeChatFetch(chatEndpoint(baseUrl), {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.4,
        messages: [
          { role: 'system', content: systemPrompt },
          ...recent,
          { role: 'user', content: question },
        ],
      }),
    });

    if (!res.ok) return localFallback();
    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const rawContent = data?.choices?.[0]?.message?.content?.trim();
    if (!rawContent) return localFallback();

    try {
      const jsonText = rawContent
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsed = JSON.parse(jsonText) as {
        reply?: string;
        suggestedKeywords?: unknown;
      };
      if (parsed.reply) {
        const kws = Array.isArray(parsed.suggestedKeywords)
          ? parsed.suggestedKeywords
              .map((s) => String(s).trim())
              .filter(Boolean)
              .slice(0, 4)
          : [];
        return {
          reply: parsed.reply,
          suggestedKeywords: kws,
          source: 'llm',
          modelName: model,
        };
      }
    } catch {
      // Model replied in plain markdown text; return directly
    }

    return {
      reply: rawContent,
      suggestedKeywords: [],
      source: 'llm',
      modelName: model,
    };
  } catch {
    return localFallback();
  } finally {
    clearTimeout(timer);
  }
}

function findPartialTagStart(buf: string, tags: string[]): number {
  let earliest = -1;
  for (const tag of tags) {
    const maxLen = Math.min(buf.length, tag.length - 1);
    for (let len = 1; len <= maxLen; len++) {
      if (buf.endsWith(tag.slice(0, len))) {
        const idx = buf.length - len;
        if (earliest === -1 || idx < earliest) earliest = idx;
      }
    }
  }
  return earliest;
}

function parseJsonStringArray(raw: string, maxItems: number, maxLen?: number): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const normalize = (arr: unknown[]) =>
    arr
      .map((s) => String(s).replace(/\s+/g, ' ').trim())
      .filter((s) => s.length > 0 && (!maxLen || s.length <= maxLen))
      .slice(0, maxItems);
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      return normalize(parsed);
    }
  } catch {
    const fallback = trimmed
      .replace(/^\[|\]$/g, '')
      .split(/[,，]/)
      .map((s) => s.replace(/^["'\s]+|["'\s]+$/g, '').trim())
      .filter(Boolean);
    if (fallback.length > 0) return normalize(fallback);
  }
  return [];
}

/**
 * Stateful streaming parser that separates `<think>...</think>` blocks and
 * hidden `<!--KEYWORDS:[...]-->` / `<!--FOLLOWUPS:[...]-->` metadata across arbitrary SSE chunk boundaries.
 */
export function createGuideStreamParser(handlers: {
  onThinking: (delta: string) => void;
  onContent: (delta: string) => void;
}) {
  let buffer = '';
  let inThink = false;
  let inKeywordBlock = false;
  let inFollowUpBlock = false;
  let keywordsRaw = '';
  let followUpsRaw = '';

  const processBuffer = () => {
    while (buffer.length > 0) {
      if (inThink) {
        const endIdx = buffer.indexOf('</think>');
        if (endIdx !== -1) {
          if (endIdx > 0) handlers.onThinking(buffer.slice(0, endIdx));
          buffer = buffer.slice(endIdx + '</think>'.length);
          inThink = false;
          continue;
        }
        const keepIdx = findPartialTagStart(buffer, ['</think>']);
        if (keepIdx !== -1) {
          if (keepIdx > 0) handlers.onThinking(buffer.slice(0, keepIdx));
          buffer = buffer.slice(keepIdx);
          break;
        }
        handlers.onThinking(buffer);
        buffer = '';
        break;
      }

      if (inKeywordBlock) {
        const closeIdx = buffer.indexOf('-->');
        if (closeIdx !== -1) {
          keywordsRaw += buffer.slice(0, closeIdx);
          buffer = buffer.slice(closeIdx + '-->'.length);
          inKeywordBlock = false;
          continue;
        }
        const keepClose = findPartialTagStart(buffer, ['-->']);
        if (keepClose !== -1) {
          keywordsRaw += buffer.slice(0, keepClose);
          buffer = buffer.slice(keepClose);
          break;
        }
        keywordsRaw += buffer;
        buffer = '';
        break;
      }

      if (inFollowUpBlock) {
        const closeIdx = buffer.indexOf('-->');
        if (closeIdx !== -1) {
          followUpsRaw += buffer.slice(0, closeIdx);
          buffer = buffer.slice(closeIdx + '-->'.length);
          inFollowUpBlock = false;
          continue;
        }
        const keepClose = findPartialTagStart(buffer, ['-->']);
        if (keepClose !== -1) {
          followUpsRaw += buffer.slice(0, keepClose);
          buffer = buffer.slice(keepClose);
          break;
        }
        followUpsRaw += buffer;
        buffer = '';
        break;
      }

      const candidates: Array<{ kind: 'think' | 'kw' | 'fu'; idx: number; len: number }> = [
        { kind: 'think' as const, idx: buffer.indexOf('<think>'), len: '<think>'.length },
        { kind: 'kw' as const, idx: buffer.indexOf('<!--KEYWORDS:'), len: '<!--KEYWORDS:'.length },
        { kind: 'fu' as const, idx: buffer.indexOf('<!--FOLLOWUPS:'), len: '<!--FOLLOWUPS:'.length },
      ].filter((c) => c.idx !== -1);

      if (candidates.length > 0) {
        candidates.sort((a, b) => a.idx - b.idx);
        const first = candidates[0];
        if (first.idx > 0) handlers.onContent(buffer.slice(0, first.idx));
        buffer = buffer.slice(first.idx + first.len);
        if (first.kind === 'think') inThink = true;
        else if (first.kind === 'kw') inKeywordBlock = true;
        else inFollowUpBlock = true;
        continue;
      }

      const keepIdx = findPartialTagStart(buffer, ['<think>', '<!--KEYWORDS:', '<!--FOLLOWUPS:']);
      if (keepIdx !== -1) {
        if (keepIdx > 0) handlers.onContent(buffer.slice(0, keepIdx));
        buffer = buffer.slice(keepIdx);
        break;
      }

      handlers.onContent(buffer);
      buffer = '';
      break;
    }
  };

  return {
    push(chunk: string) {
      if (!chunk) return;
      buffer += chunk;
      processBuffer();
    },
    flush(): string[] {
      if (buffer) {
        if (inThink) handlers.onThinking(buffer);
        else if (inKeywordBlock) keywordsRaw += buffer;
        else if (inFollowUpBlock) followUpsRaw += buffer;
        else handlers.onContent(buffer);
        buffer = '';
      }
      return parseJsonStringArray(keywordsRaw, 4);
    },
    getFollowUps(): string[] {
      return parseJsonStringArray(followUpsRaw, 3, 36);
    },
  };
}

export function generateLocalFollowUps(
  question: string,
  reply: string,
  contextGroupName?: string,
  suggestedKeywords: string[] = []
): string[] {
  const combined = `${question} ${reply} ${contextGroupName ?? ''}`;
  const out: string[] = [];
  const add = (q: string) => {
    const clean = q.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length > 34) return;
    if (!out.includes(clean)) out.push(clean);
  };

  if (suggestedKeywords.length >= 2) {
    const k1 = suggestedKeywords[0].slice(0, 12);
    const k2 = suggestedKeywords[1].slice(0, 12);
    add(`对比 ${k1} 和 ${k2} 哪个更值得买？`);
  }

  if (/充电宝|移动电源|mah|毫安|飞机|托运|3c/i.test(combined)) {
    add('20000mAh 带 3C 认证哪几款更轻薄？');
    add('小米和酷态科同价位怎么选？');
  } else if (/笔记本|电脑|轻薄本|macbook|thinkbook|小新|拯救者|内存|显卡/i.test(combined)) {
    add('16G 和 32G 差价多少值得升级？');
    add('同价位还有哪些更轻薄的替代款？');
  } else if (/枕头|乳胶|记忆棉|床垫|被子|睡眠/i.test(combined)) {
    add('单只装和一对装哪个性价比更高？');
    add('记忆棉和乳胶枕哪种更护颈椎？');
  } else if (/手机|iphone|荣耀|华为|小米|红米|oppo|vivo/i.test(combined)) {
    add('同价位哪款续航和拍照更均衡？');
    add('现在买还是等大促降价？');
  } else if (/吹风机|耳机|airpods|工学椅|家电/i.test(combined)) {
    add('高低配版本核心差异值得加钱吗？');
  }

  add('买这款最容易踩哪些坑？');
  add('现在入手划算还是等大促更便宜？');
  add('同预算还有更香的平替型号吗？');

  return out.slice(0, 3);
}

export function extractGuideQueryHint(
  question: string,
  contextGroupName?: string
): { query: string; budget: string | null } {
  const combined = `${question} ${contextGroupName ?? ''}`.trim();
  const budgetRangeMatch = combined.match(/(\d{2,5})\s*[-~到至]\s*(\d{2,5})\s*(?:元|块|左右|以内|内|以下)?/);
  const budgetMatch = combined.match(/(\d{2,5})\s*(?:元|块|左右|以内|内|以下)/);
  const budget = budgetRangeMatch
    ? `${budgetRangeMatch[1]}-${budgetRangeMatch[2]}元`
    : budgetMatch
      ? `${budgetMatch[1]}元`
      : null;

  const productPatterns = [
    /(华硕\s*a豆[^\s，。！？,?!]{0,12}|联想小新[^\s，。！？,?!]{0,12}|拯救者[^\s，。！？,?!]{0,12}|ThinkBook[^\s，。！？,?!]{0,12}|MacBook[^\s，。！？,?!]{0,12})/i,
    /(AirPods[^\s，。！？,?!]{0,10}|Sony[^\s，。！？,?!]{0,12}|WH-1000XM\d|FreeBuds[^\s，。！？,?!]{0,10})/i,
    /(戴森\s*HD\d+|徕芬[^\s，。！？,?!]{0,10}|追觅[^\s，。！？,?!]{0,12}|康夫[^\s，。！？,?!]{0,10}|酷态科[^\s，。！？,?!]{0,10})/i,
    /((?:荣耀|华为|小米|红米|Redmi|OPPO|vivo|iQOO|一加|真我|realme|魅族|三星|苹果)\s*[^\s，。！？,?!]{0,14})/i,
    /(iPhone\s*\d+[^\s，。！？,?!]{0,8})/i,
  ];
  for (const pat of productPatterns) {
    const m = question.match(pat);
    if (m && m[1]) {
      const cleaned = m[1]
        .replace(
          /(?:有那几款|有哪几款|有哪些|有什么|哪几款|哪款好|哪款|都是什么|怎么选|推荐一下|推荐|值得买吗|怎么样|多少钱).*$/,
          ''
        )
        .trim();
      if (cleaned.length >= 2) {
        return { query: cleaned, budget };
      }
    }
  }

  const cleanedForCat = question
    .replace(/\d{2,5}\s*(?:[-~到至]\s*\d{2,5})?\s*(?:元|块|k|K)?\s*(?:左右|上下|以内|内|以下|以上|预算)?/g, ' ')
    .replace(
      /(?:预算|大概|大约|左右|上下|以内|以下|以上|学生党|办公|日常|家用|一台|一款|一个|求推荐|帮我推荐|推荐一下|推荐|最新的?|新款|热门|高性价比|性价比|请问|想买|买什么|不知道买|哪款好?|怎么选|值不值得买|值得买|的)/g,
      ' '
    );
  const brandCatMatch = cleanedForCat.match(
    /([\u4e00-\u9fa5A-Za-z0-9]{1,8})\s*(手机|笔记本电脑|笔记本|轻薄本|游戏本|吹风机|耳机|充电宝|平板电脑|平板|手表|显示器|空气净化器)/
  );
  if (brandCatMatch && brandCatMatch[1] && brandCatMatch[2]) {
    const prefix = brandCatMatch[1].trim();
    const cat = brandCatMatch[2].trim();
    if (prefix.length >= 2) {
      return { query: `${prefix}${cat}`.slice(0, 28), budget };
    }
  }

  if (/游戏本/.test(question)) return { query: '游戏本', budget };
  if (/轻薄本/.test(question)) return { query: '轻薄本', budget };
  if (/笔记本/.test(question)) return { query: '笔记本电脑', budget };
  if (/平板/.test(question)) return { query: '平板电脑', budget };
  if (/显示器/.test(question)) return { query: '显示器', budget };
  if (/手表/.test(question)) return { query: '智能手表', budget };
  if (/充电宝|移动电源/.test(question)) return { query: '3C认证 充电宝', budget };
  if (/耳机|降噪/.test(question)) return { query: '降噪耳机', budget };
  if (/吹风机/.test(question)) return { query: '高速吹风机', budget };
  if (/净化器/.test(question)) return { query: '空气净化器', budget };
  if (/手机/.test(question)) return { query: '手机', budget };

  if (contextGroupName && contextGroupName.trim()) {
    return { query: contextGroupName.trim().slice(0, 28), budget };
  }

  return { query: '', budget };
}

function sleepAbortable(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function streamTextSlice(
  text: string,
  chunkSize: number,
  delayMs: number,
  onChunk: (delta: string) => void,
  signal?: AbortSignal
): Promise<void> {
  for (let i = 0; i < text.length; i += chunkSize) {
    if (signal?.aborted) break;
    onChunk(text.slice(i, i + chunkSize));
    if (i + chunkSize < text.length && delayMs > 0) {
      await sleepAbortable(delayMs, signal);
    }
  }
}

export function buildContextHistorySlice(
  history: GlobalAiMessage[],
  summaryUptoMsgId?: string | null,
  maxMessages = 8
): Array<{ role: 'user' | 'assistant'; content: string }> {
  let slice = history;
  if (summaryUptoMsgId) {
    const idx = history.findIndex((m) => m.id === summaryUptoMsgId);
    if (idx >= 0) {
      slice = history.slice(idx + 1);
    }
  }
  return slice.slice(-maxMessages).map((m) => {
    const base = (m.content || '').trim();
    const content =
      m.imageUrl && !base.includes('[历史附图]')
        ? `${base}${base ? ' ' : ''}[历史附图]`
        : base;
    return {
      role: m.role,
      content,
    };
  });
}

export function formatUserMemoriesForPrompt(memories: UserMemory[]): string {
  const enabled = memories.filter((m) => m.enabled && m.content.trim());
  if (enabled.length === 0) return '';
  const lines: string[] = [];
  let totalChars = 0;
  for (const m of enabled) {
    const label = USER_MEMORY_CATEGORY_LABELS[m.category] || '习惯';
    const line = `- [${label}] ${m.content.trim()}`;
    if (totalChars + line.length > 520) break;
    lines.push(line);
    totalChars += line.length + 1;
  }
  return lines.join('\n');
}

function classifyMemoryCategoryByText(text: string): UserMemoryCategory {
  if (/京东|淘宝|天猫|拼多多|自营|旗舰店|88vip|plus|百亿补贴/i.test(text)) {
    return 'platform_member';
  }
  if (/32g|16g|内存|固态|3c|功率|瓦|毫安|续航|屏幕|oled/i.test(text)) {
    return 'hardware_spec';
  }
  if (/避雷|拉黑|不买.*?(?:牌|系列)|只用|只买|生态|品牌|联想|华为|小米|苹果|戴森|徕芬/i.test(text)) {
    return 'brand_pref';
  }
  if (/预算|性价比|减配|青春版|一步到位|不差钱|便宜|耐用/i.test(text)) {
    return 'budget_style';
  }
  return 'general';
}

function extractExplicitMemoriesHeuristic(
  question: string
): Array<{ category: UserMemoryCategory; content: string }> {
  const text = (question || '').trim();
  if (!text) return [];
  const results: Array<{ category: UserMemoryCategory; content: string }> = [];
  const seen = new Set<string>();
  const add = (category: UserMemoryCategory, content: string) => {
    const clean = content.replace(/\s+/g, ' ').trim().slice(0, 80);
    if (clean.length < 3) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    results.push({ category, content: clean });
  };

  if (/88\s*vip/i.test(text)) {
    add('platform_member', '拥有淘宝 88VIP 会员');
  }
  if (/京东\s*plus|plus会员/i.test(text)) {
    add('platform_member', '拥有京东 PLUS 会员');
  }
  if (/(?:只买|优先|只要|只看)京东自营/.test(text)) {
    add('platform_member', '优先选择京东自营渠道');
  }
  if (/(?:不买|不用|避开|避雷)拼多多/.test(text)) {
    add('platform_member', '不倾向在拼多多购买');
  }
  if (/(?:接受|优先|主要用)拼多多百亿补贴/.test(text)) {
    add('platform_member', '接受拼多多百亿补贴渠道');
  }
  if (/(?:电脑|笔记本|轻薄本)[^。！？\n]{0,12}(?:必须|至少|最低|只考虑)[^。！？\n]{0,10}32\s*G/i.test(text)) {
    add('hardware_spec', '笔记本至少需要 32G 内存');
  }
  if (/(?:充电宝|移动电源)[^。！？\n]{0,12}(?:必须|需要|要)[^。！？\n]{0,10}3C/i.test(text)) {
    add('hardware_spec', '充电宝必须带 3C 认证可登机');
  }

  const explicitPattern = /(?:记住|帮我记住|以后都|以后买|我习惯|我一贯)[：:，,\s]*([^。！？!\n]{3,50})/g;
  let match: RegExpExecArray | null;
  while ((match = explicitPattern.exec(text)) !== null) {
    const rawClause = match[1].trim();
    const subClauses = rawClause
      .split(/[，,;；]+/)
      .map((s) => s.trim())
      .filter((s) => s.length >= 3);
    for (const sub of subClauses) {
      add(classifyMemoryCategoryByText(sub), sub);
    }
  }

  return results.slice(0, 4);
}

export async function extractUserMemoriesFromTurn(params: {
  question: string;
  existingMemories: UserMemory[];
  settings: AppSettings;
}): Promise<Array<{ category: UserMemoryCategory; content: string }>> {
  const { question, existingMemories, settings } = params;
  const heuristic = extractExplicitMemoriesHeuristic(question);
  const existingSet = new Set(
    existingMemories.map((m) => m.content.trim().toLowerCase())
  );

  const apiKey = (settings.llmApiKey || '').trim();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const model = (settings.llmModel || 'gpt-4o-mini').trim();
  const hasExternalLlm = Boolean((apiKey || baseUrl.includes('11434')) && baseUrl && model);

  let llmItems: Array<{ category: UserMemoryCategory; content: string }> = [];
  if (hasExternalLlm && question.trim().length >= 6) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const existingText =
        existingMemories.length > 0
          ? existingMemories.map((m) => `- ${m.content}`).join('\n')
          : '无';

      const prompt = `判断用户在本次购物咨询中是否明确透露了“可跨不同商品长期复用的稳定偏好或会员身份”。
已有记忆列表：
${existingText}

用户本轮发言：
${question.slice(0, 500)}

严格要求：
1. 只提取长期偏好（如会员身份、常用渠道偏好、固定售后习惯、明确的品类硬门槛、品牌避雷）。
2. 绝对不要记录当前单次询价商品本身（如“想买追觅吹风机”“预算400”）或已有记忆重复内容。
3. 大多数普通问答没有新长期偏好，此时返回 {"items":[]}。
4. 返回严格合法 JSON：{"items":[{"category":"platform_member|budget_style|brand_pref|hardware_spec|general","content":"不超过25字的简明偏好"}]}，最多 2 条。`;

      const res = await safeChatFetch(chatEndpoint(baseUrl), {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.1,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: '你是克制的长期用户偏好提炼器，只输出合法 JSON。' },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const rawText = data?.choices?.[0]?.message?.content?.trim() || '';
        const cleaned = rawText
          .replace(/^```json\s*/i, '')
          .replace(/^```\s*/i, '')
          .replace(/```$/i, '')
          .trim();
        const parsed = JSON.parse(cleaned) as {
          items?: Array<{ category?: string; content?: string }>;
        };
        const validCategories = new Set<UserMemoryCategory>([
          'platform_member',
          'budget_style',
          'brand_pref',
          'hardware_spec',
          'general',
        ]);
        if (Array.isArray(parsed.items)) {
          llmItems = parsed.items
            .filter((it) => typeof it?.content === 'string' && it.content.trim().length >= 3)
            .slice(0, 2)
            .map((it) => ({
              category: validCategories.has(it.category as UserMemoryCategory)
                ? (it.category as UserMemoryCategory)
                : classifyMemoryCategoryByText(it.content!),
              content: it.content!.replace(/\s+/g, ' ').trim().slice(0, 60),
            }));
        }
      }
    } catch {
      // Fall back to deterministic heuristic only
    } finally {
      clearTimeout(timer);
    }
  }

  const merged: Array<{ category: UserMemoryCategory; content: string }> = [];
  const seen = new Set<string>();
  for (const item of [...heuristic, ...llmItems]) {
    const key = item.content.trim().toLowerCase();
    if (!key || seen.has(key) || existingSet.has(key)) continue;
    seen.add(key);
    merged.push(item);
    if (merged.length >= 4) break;
  }
  return merged;
}

export async function summarizeSessionMessages(params: {
  existingSummary: string;
  messagesToCompress: GlobalAiMessage[];
  settings: AppSettings;
}): Promise<string> {
  const { existingSummary, messagesToCompress, settings } = params;
  if (messagesToCompress.length === 0) return existingSummary;

  const transcript = messagesToCompress
    .map(
      (m) =>
        `${m.role === 'user' ? '用户' : '顾问'}: ${(m.content || '').replace(/\s+/g, ' ').trim().slice(0, 220)}`
    )
    .join('\n');

  const apiKey = (settings.llmApiKey || '').trim();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const model = (settings.llmModel || 'gpt-4o-mini').trim();
  const hasExternalLlm = Boolean((apiKey || baseUrl.includes('11434')) && baseUrl && model);

  if (hasExternalLlm) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const prompt = `请将“已有摘要”与“新增对话记录”合并压缩成不超过 320 字的紧凑中文前情摘要，按以下结构概括（无内容项可省略）：
- 已明确需求与预算：
- 已排除型号/避坑项：
- 当前候选方案：

已有摘要：
${existingSummary || '无'}

新增待压缩对话：
${transcript}`;

      const res = await safeChatFetch(chatEndpoint(baseUrl), {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model,
          temperature: 0.2,
          messages: [
            { role: 'system', content: '你是对话记忆压缩器，只输出简洁结构化纯文本摘要。' },
            { role: 'user', content: prompt },
          ],
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const out = data?.choices?.[0]?.message?.content?.trim();
        if (out && out.length > 0) {
          return out.slice(0, 380);
        }
      }
    } catch {
      // Fallback below
    } finally {
      clearTimeout(timer);
    }
  }

  const userTurns = messagesToCompress
    .filter((m) => m.role === 'user')
    .map((m) => (m.content || '').replace(/\s+/g, ' ').trim().slice(0, 50))
    .filter(Boolean);
  const tailPart = userTurns.slice(-3).join('；');
  const combined = existingSummary
    ? `${existingSummary} | 后续讨论：${tailPart}`
    : `早期探讨要点：${tailPart}`;
  return combined.slice(0, 350);
}

export async function streamGlobalBuyingGuide(params: {
  question: string;
  imageDataUrl?: string;
  enableWebSearch?: boolean;
  enableWeatherContext?: boolean;
  userCity?: string;
  history: GlobalAiMessage[];
  sessionSummary?: string;
  summaryUptoMsgId?: string | null;
  userMemories?: UserMemory[];
  contextGroup: ProductGroup | null;
  watchlistGroups: GroupSummary[];
  recentSearches: SearchHistoryEntry[];
  settings: AppSettings;
  emit: (ev: AiGuideStreamEvent) => void;
  signal?: AbortSignal;
}): Promise<{
  reply: string;
  thinking: string;
  steps: AiGuideStep[];
  suggestedKeywords: string[];
  followUpQuestions: string[];
  webSources: WebSearchSource[];
  source: 'llm' | 'local';
  modelName: string | null;
  durationMs: number;
}> {
  const {
    question,
    imageDataUrl,
    enableWebSearch = true,
    enableWeatherContext,
    userCity,
    history,
    sessionSummary = '',
    summaryUptoMsgId = null,
    userMemories = [],
    contextGroup,
    watchlistGroups,
    recentSearches,
    settings,
    emit,
    signal,
  } = params;

  const formattedMemories = formatUserMemoriesForPrompt(userMemories);
  const enabledMemoryCount = userMemories.filter((m) => m.enabled).length;

  const hasImage = Boolean(imageDataUrl && imageDataUrl.startsWith('data:image/'));
  const startedAt = Date.now();
  const steps: AiGuideStep[] = [];
  const pushStep = (step: AiGuideStep) => {
    const idx = steps.findIndex((s) => s.id === step.id);
    if (idx >= 0) steps[idx] = step;
    else steps.push(step);
    emit({ type: 'step', step });
  };

  // Step 1: Parse intent & query hints
  const hint = extractGuideQueryHint(question, contextGroup?.name);
  pushStep({
    id: 'parse',
    icon: 'search',
    label: hasImage ? '解析商品图片与选购需求' : '解析选购需求与预算边界',
    detail: [
      hasImage ? '已附带商品图片' : null,
      hint.query ? `核心标的：${hint.query}` : hasImage ? '准备视觉识图提取型号' : '通用选购咨询',
      hint.budget ? `预算：${hint.budget}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    status: 'done',
  });

  // Step 2: Inspect local price ledger & search history
  pushStep({
    id: 'ledger',
    icon: 'ledger',
    label: '读取本地关注商品与历史报价',
    status: 'running',
  });
  const ledgerSummaryLines = watchlistGroups.slice(0, 6).map((g) => {
    const priceStr = g.lowestNetPrice !== null ? `最低到手 ¥${g.lowestNetPrice}` : '待录入报价';
    return `- ${g.name}（${g.category}，${g.offerCount}个渠道，${priceStr}）`;
  });
  const recentKwStr = recentSearches
    .slice(0, 5)
    .map((s) => s.keyword)
    .join('、');
  pushStep({
    id: 'ledger',
    icon: 'ledger',
    label: '读取本地关注商品与历史报价',
    detail: [
      `已关联 ${watchlistGroups.length} 个比价组`,
      enabledMemoryCount > 0 ? `已载入 ${enabledMemoryCount} 条偏好记忆` : null,
      recentKwStr ? `近搜：${recentKwStr}` : null,
    ]
      .filter(Boolean)
      .join(' · '),
    status: 'done',
  });

  // Step 3: Parallel Live Web Search (dual freshness queries) + SMZDM anchor lookup + optional weather lookup
  let smzdmHints: SmzdmGuideHint[] = [];
  let webSources: WebSearchSource[] = [];
  const weatherEnabled = enableWeatherContext ?? settings.enableWeatherContext;
  const effectiveCity = weatherEnabled ? (userCity ?? settings.userCity ?? '').trim() : '';

  const { primaryQuery, recentQuery } =
    enableWebSearch !== false
      ? buildFreshnessWebQueries(question, contextGroup?.name, new Date(), effectiveCity)
      : { primaryQuery: '', recentQuery: null };
  const webQuery = primaryQuery;

  let weatherSnapshot: WeatherSnapshot | null = null;
  const weatherTask = (async () => {
    if (!effectiveCity || signal?.aborted) return;
    const wRes = await fetchWeatherByCity(effectiveCity, { timeoutMs: 2500 });
    if (wRes.ok && wRes.weather) {
      weatherSnapshot = wRes.weather;
      pushStep({
        id: 'weather',
        icon: 'globe',
        label: '感知所在城市与实时天气',
        detail: `${wRes.weather.city} · ${wRes.weather.condition} ${wRes.weather.temperature}°C${wRes.weather.humidity !== null ? ` · 湿度 ${wRes.weather.humidity}%` : ''}`,
        status: 'done',
      });
    } else {
      pushStep({
        id: 'weather',
        icon: 'globe',
        label: '感知所在城市与实时天气',
        detail: `${effectiveCity}（仅使用常驻城市背景，暂未拉取到实时天气）`,
        status: 'done',
      });
    }
  })();

  const smzdmTask = (async () => {
    if (!hint.query || signal?.aborted) return;
    let smzdmTimer: ReturnType<typeof setTimeout> | null = null;
    try {
      const smzdmRes = await Promise.race([
        searchSmzdmDeals(hint.query, 4),
        new Promise<null>((resolve) => {
          smzdmTimer = setTimeout(() => resolve(null), 3000);
        }),
      ]);
      if (smzdmRes && smzdmRes.ok && smzdmRes.items.length > 0) {
        smzdmHints = smzdmRes.items.slice(0, 3).map((d) => ({
          title: d.title,
          priceText: d.priceText,
          mall: d.mall,
        }));
      }
    } catch {
      // Ignore network/timeout failures gracefully
    } finally {
      if (smzdmTimer) clearTimeout(smzdmTimer);
    }

    if (smzdmHints.length === 0 && enableWebSearch !== false && !signal?.aborted) {
      let fallbackTimer: ReturnType<typeof setTimeout> | null = null;
      try {
        const dealRes = await Promise.race([
          searchLiveWeb(`${hint.query} 什么值得买 好价`, {
            provider: settings.webSearchProvider,
            apiKey: settings.webSearchApiKey,
            llmBaseUrl: settings.llmBaseUrl,
            llmApiKey: settings.llmApiKey,
            limit: 4,
            signal,
          }),
          new Promise<null>((resolve) => {
            fallbackTimer = setTimeout(() => resolve(null), 4000);
          }),
        ]);
        if (dealRes && dealRes.ok && dealRes.items.length > 0) {
          const picked = dealRes.items
            .filter(
              (item) =>
                /(?:¥|￥)\s*\d+(?:\.\d{1,2})?|\d{2,5}\s*元/.test(`${item.title} ${item.snippet}`) ||
                /smzdm\.com/i.test(item.url)
            )
            .slice(0, 3);
          smzdmHints = picked.map((item) => {
            const pm = `${item.title} ${item.snippet}`.match(
              /(?:¥|￥)\s*\d+(?:\.\d{1,2})?|\d{2,5}\s*元/
            );
            return {
              title: item.title,
              priceText: pm ? pm[0].replace(/\s+/g, '') : '见详情',
              mall: item.siteName || '全网好价',
            };
          });
        }
      } catch {
        // Ignore network/timeout failures gracefully
      } finally {
        if (fallbackTimer) clearTimeout(fallbackTimer);
      }
    }

    if (smzdmHints.length > 0) {
      pushStep({
        id: 'smzdm',
        icon: 'globe',
        label: `检索「${hint.query}」近期全网好价爆料`,
        detail: `命中 ${smzdmHints.length} 条好价锚点（如 ${smzdmHints[0].mall} ${smzdmHints[0].priceText || ''}）`.trim(),
        status: 'done',
      });
    }
  })();

  const webSearchTask = (async () => {
    if (!webQuery || signal?.aborted) return;
    const queries = recentQuery ? [recentQuery, webQuery] : [webQuery];
    const displayLabelQuery = recentQuery || webQuery;
    pushStep({
      id: 'websearch',
      icon: 'globe',
      label: `实时联网检索「${displayLabelQuery}」最新资讯`,
      status: 'running',
    });
    const webRes = await searchLiveWebMulti(queries, {
      provider: settings.webSearchProvider,
      apiKey: settings.webSearchApiKey,
      llmBaseUrl: settings.llmBaseUrl,
      llmApiKey: settings.llmApiKey,
      limit: 10,
      signal,
    });
    if (webRes.ok && webRes.items.length > 0) {
      webSources = webRes.items;
    }
    pushStep({
      id: 'websearch',
      icon: 'globe',
      label: `实时联网检索「${displayLabelQuery}」最新资讯`,
      detail:
        webSources.length > 0
          ? `命中 ${webSources.length} 条实时网页来源（${webRes.provider}）`
          : webRes.error || '暂未获取到实时网页结果，将结合已有信息分析',
      status: 'done',
    });
  })();

  await Promise.all([smzdmTask, webSearchTask, weatherTask]);

  // Step 4: Deep reasoning & streaming output
  const apiKey = (settings.llmApiKey || '').trim();
  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const model = (
    (hasImage ? settings.llmVisionModel || settings.llmModel : settings.llmModel) ||
    'gpt-4o-mini'
  ).trim();
  const hasExternalLlm = Boolean((apiKey || baseUrl.includes('11434')) && baseUrl && model);

  pushStep({
    id: 'think',
    icon: 'brain',
    label: hasExternalLlm
      ? `调用 ${model}${hasImage ? '（视觉识图）' : ''} 深度分析并对比配置`
      : '本地选购向导推理分析中',
    status: 'running',
  });

  let thinkingAcc = '';
  let contentAcc = '';
  let suggestedKeywords: string[] = [];
  let followUpQuestions: string[] = [];
  let usedSource: 'llm' | 'local' = 'local';
  let usedModelName: string | null = '本地选购向导引擎';

  const appendThinking = (delta: string) => {
    if (!delta) return;
    thinkingAcc += delta;
    emit({ type: 'thinking_delta', delta });
  };
  const appendContent = (delta: string) => {
    if (!delta) return;
    contentAcc += delta;
    emit({ type: 'content_delta', delta });
  };

  let llmSucceeded = false;

  if (hasExternalLlm && !signal?.aborted) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 60000);
    const onParentAbort = () => controller.abort();
    signal?.addEventListener('abort', onParentAbort, { once: true });

    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

      const smzdmContext =
        smzdmHints.length > 0
          ? smzdmHints
              .map((h) => `- [${h.mall}] ${h.title} (${h.priceText || '价格以实时页面为准'})`)
              .join('\n')
          : '暂无实时好价检索结果';

      const memoryBlock = formattedMemories
        ? `\n【用户长期偏好记忆（跨会话稳定生效，请优先遵守）】\n${formattedMemories}\n`
        : '';
      const summaryBlock = sessionSummary.trim()
        ? `\n【本会话前情摘要】\n${sessionSummary.trim()}\n`
        : '';
      const now = new Date();
      const curYear = now.getFullYear();
      const curMonth = now.getMonth() + 1;
      const prevMonth = curMonth === 1 ? 12 : curMonth - 1;
      const prevYear = curMonth === 1 ? curYear - 1 : curYear;
      const todayDateStr = `${curYear}年${String(curMonth).padStart(2, '0')}月${String(now.getDate()).padStart(2, '0')}日`;
      const recentWindowStr =
        curMonth === 1
          ? `${prevYear}年12月～${curYear}年1月`
          : `${curYear}年${prevMonth}月～${curMonth}月`;
      const webContext =
        webSources.length > 0
          ? webSources
              .map(
                (w, idx) =>
                  `[${idx + 1}] ${w.title}${w.siteName || w.publishedAt ? `（${[w.siteName, w.publishedAt].filter(Boolean).join(' · ')}）` : ''}\n    摘要：${(w.summary || w.snippet || '见原网页').slice(0, 620)}`
              )
              .join('\n')
          : enableWebSearch === false
            ? '用户本次手动关闭了实时联网搜索'
            : '本次未能抓到实时网页结果（请谨慎提醒用户核对官网最新款发布状态）';

      const weatherBlock = formatWeatherPromptContext(effectiveCity, weatherSnapshot ?? null);

      const systemPrompt = `你是“今日买”的 AI 选购与配置决策助手，专门帮助不知道买什么产品或纠结什么配置的用户做决策。

【当前真实日期】
${todayDateStr}（当前已进入 ${curYear}年${curMonth}月，重点关注 ${recentWindowStr} 新发布或即将发布的型号）
${weatherBlock}${memoryBlock}${summaryBlock}
【实时联网检索结果（务必优先以当前日期与以下最新联网信息为准，禁止拿几个月前的旧代产品充当最新款）】
${webContext}

【当前关注商品上下文】
${contextGroup ? `当前选中商品组：「${contextGroup.name}」（分类：${contextGroup.category}，规格：${contextGroup.specSummary || '未注明'}）` : '暂无选中特定商品组'}
已有关注清单：
${ledgerSummaryLines.length > 0 ? ledgerSummaryLines.join('\n') : '暂无'}
最近搜索：${recentKwStr || '暂无'}

【近期全网好价锚点】
${smzdmContext}

【输出格式要求（务必严格遵守）】
1. 请先用 <think>...</think> 包裹你的分析思考过程（2~5点要点，拆解用户预算、${recentWindowStr}最新一代产品发布动态、不同配置档位差异、性价比拐点、容易踩坑的混淆型号），如果你本身是推理模型并通过 reasoning_content 输出思考，也可直接输出思考内容。
2. 如果用户附带了商品图片/参数图/购物车截图，请先精准识别图中的商品品牌、型号、配置规格、标价与优惠信息，分析该配置值不值得买或有哪些隐藏坑点。
3. 在 </think> 之后，输出结构清晰的中文 Markdown 选购与配置建议：
   - 当联网检索结果显示在 ${recentWindowStr} 有更新一代型号已发布/开售/官宣时，必须在开头最显眼位置重点列出最新一代型号并标明发布月份，禁止遗漏或停留在早几个月的上一代；
   - 不同配置不要混为一谈，明确指出最值得买的配置档位和避坑项；
   - 给出 2~3 个精准可搜的具体型号词，方便用户在京东/淘宝/拼多多比价。
4. 在回答最后附加两行隐藏标记（不要做任何解释，且确保都是合法 JSON 字符串数组）：
   <!--KEYWORDS:["具体推荐型号1","具体推荐型号2","具体推荐型号3"]-->
   <!--FOLLOWUPS:["紧扣上文用户最可能继续追问的简短问题1","追问问题2","追问问题3"]-->`;

      const recent = buildContextHistorySlice(history, summaryUptoMsgId, 8);

      const userMessagePayload = hasImage
        ? {
            role: 'user' as const,
            content: [
              { type: 'text', text: question },
              { type: 'image_url', image_url: { url: imageDataUrl! } },
            ],
          }
        : { role: 'user' as const, content: question };

      const res = await safeChatFetch(chatEndpoint(baseUrl), {
        method: 'POST',
        signal: controller.signal,
        headers,
        body: JSON.stringify({
          model,
          stream: true,
          temperature: 0.4,
          messages: [
            { role: 'system', content: systemPrompt },
            ...recent,
            userMessagePayload,
          ],
        }),
      });

      if (res.ok && res.body) {
        const parser = createGuideStreamParser({
          onThinking: appendThinking,
          onContent: appendContent,
        });

        const reader = res.body.getReader();
        const decoder = new TextDecoder('utf-8');
        let lineBuf = '';

        while (true) {
          if (signal?.aborted) break;
          const { done, value } = await reader.read();
          if (done) break;
          lineBuf += decoder.decode(value, { stream: true });

          const lines = lineBuf.split(/\r?\n/);
          lineBuf = lines.pop() ?? '';

          for (const rawLine of lines) {
            const line = rawLine.trim();
            if (!line || !line.startsWith('data:')) continue;
            const payload = line.slice(5).trim();
            if (payload === '[DONE]') continue;
            try {
              const json = JSON.parse(payload) as {
                choices?: Array<{
                  delta?: {
                    content?: string | null;
                    reasoning_content?: string | null;
                    reasoning?: string | null;
                  };
                }>;
              };
              const delta = json.choices?.[0]?.delta;
              if (!delta) continue;
              const reasoningPart = delta.reasoning_content ?? delta.reasoning;
              if (typeof reasoningPart === 'string' && reasoningPart) {
                appendThinking(reasoningPart);
              }
              if (typeof delta.content === 'string' && delta.content) {
                parser.push(delta.content);
              }
            } catch {
              // Ignore malformed partial SSE frames
            }
          }
        }

        const parsedKws = parser.flush();
        if (parsedKws.length > 0) suggestedKeywords = parsedKws;
        const parsedFollowUps = parser.getFollowUps();
        if (parsedFollowUps.length > 0) followUpQuestions = parsedFollowUps;
        if (contentAcc.trim().length > 0) {
          llmSucceeded = true;
          usedSource = 'llm';
          usedModelName = model;
        }
      }
    } catch {
      // Fallback below unless user cancelled
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onParentAbort);
    }
  }

  // Fallback to local buying guide (streamed incrementally so UX stays identical)
  if (!llmSucceeded && !signal?.aborted) {
    const local = generateLocalBuyingGuide(question, contextGroup?.name, smzdmHints);
    const visionPrefixThinking = hasImage
      ? `0. 图片识别状态：已收到上传的商品图片，但当前未配置支持视觉识图的大模型（或所选模型 ${model} 不支持图片输入），本地引擎无法直接解析像素，将基于你的文字与关注商品上下文给出选购建议。\n`
      : '';
    const visionPrefixReply = hasImage
      ? `> 已收到你上传的商品图片。当前未配置支持视觉识图的大模型（或所选模型 \`${model}\` 不支持图片输入），请点击右上角 **「配置模型」** 填入支持识图的视觉模型（如 \`gpt-4o-mini\` / \`qwen-vl-max\` / \`glm-4v-flash\`）后即可直接识图读参数与价格。\n\n`
      : '';

    const webSectionReply =
      webSources.length > 0
        ? `### 实时联网检索动态（${webQuery}）\n` +
          webSources
            .slice(0, 4)
            .map(
              (w, i) =>
                `${i + 1}. **${w.title}**${w.publishedAt ? `（${w.publishedAt}）` : ''}：${w.snippet || '点击下方参考来源查看详情'}`
            )
            .join('\n') +
          '\n\n'
        : '';

    if (!thinkingAcc) {
      await streamTextSlice(visionPrefixThinking + local.thinking, 12, 16, appendThinking, signal);
    }
    if (!contentAcc && !signal?.aborted) {
      await streamTextSlice(visionPrefixReply + webSectionReply + local.reply, 14, 15, appendContent, signal);
    }
    if (suggestedKeywords.length === 0) {
      suggestedKeywords = local.suggestedKeywords;
    }
    usedSource = 'local';
    usedModelName = '本地选购向导引擎';
  }

  if (suggestedKeywords.length === 0) {
    const localFallbackKws = generateLocalBuyingGuide(
      `${question} ${contentAcc}`,
      contextGroup?.name
    ).suggestedKeywords;
    suggestedKeywords = localFallbackKws.slice(0, 3);
  }

  if (followUpQuestions.length === 0) {
    followUpQuestions = generateLocalFollowUps(
      question,
      contentAcc,
      contextGroup?.name,
      suggestedKeywords
    );
  }

  const durationMs = Date.now() - startedAt;
  pushStep({
    id: 'think',
    icon: 'brain',
    label: usedSource === 'llm' ? `已完成 ${usedModelName} 深度推理` : '已完成配置权衡与推荐生成',
    detail: `用时 ${(durationMs / 1000).toFixed(1)}s`,
    status: 'done',
  });

  return {
    reply: contentAcc.trim(),
    thinking: thinkingAcc.trim(),
    steps,
    suggestedKeywords,
    followUpQuestions,
    webSources,
    source: usedSource,
    modelName: usedModelName,
    durationMs,
  };
}

export interface ParsedScreenshotOffer {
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
}

export async function parseScreenshotWithAi(
  imageDataUrl: string,
  settings: AppSettings
): Promise<{ ok: boolean; parsed?: ParsedScreenshotOffer; error?: string }> {
  if (!imageDataUrl || !imageDataUrl.startsWith('data:image/')) {
    return { ok: false, error: '请上传或粘贴有效的图片格式（PNG/JPG/WebP）' };
  }

  const baseUrl = normalizeBaseUrl(settings.llmBaseUrl);
  const apiKey = (settings.llmApiKey || '').trim();
  const model = (settings.llmVisionModel || settings.llmModel || '').trim();

  if (!baseUrl || (!apiKey && !baseUrl.includes('11434')) || !model) {
    return {
      ok: false,
      error:
        '未配置视觉大模型 API：请先在右上角「设置」中填入大模型 Base URL、API Key，并选择支持识图的模型（如 gpt-4o-mini / qwen-vl-max / glm-4v-flash）。',
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);

  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;

    const res = await safeChatFetch(chatEndpoint(baseUrl), {
      method: 'POST',
      signal: controller.signal,
      headers,
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          {
            role: 'system',
            content:
              '你是电商购物车/结算截图信息提取器。请读取图片中的商品信息与价格优惠拆解，只返回严格 JSON（不要加 markdown 说明）：{"platform":"jd|tmall|taobao|pdd|other","title":"","shopName":"","skuLabel":"","listPrice":number|null,"fullReduction":number,"coupon":number,"subsidy":number,"cashback":number,"shippingFee":number,"netPrice":number|null,"specQty":number|null,"specUnit":"g|kg|ml|L|包|片|台|件|null","notes":""}',
          },
          {
            role: 'user',
            content: [
              { type: 'text', text: '请提取这张电商商品或结算截图中的商品标题、平台、标价、满减、券、补贴和实付到手价。' },
              { type: 'image_url', image_url: { url: imageDataUrl } },
            ],
          },
        ],
      }),
    });

    if (!res.ok) {
      const txt = await res.text().catch(() => '');
      return {
        ok: false,
        error: `视觉模型返回 HTTP ${res.status}（请确认模型 ${model} 支持图片输入）：${txt.slice(0, 120)}`,
      };
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data?.choices?.[0]?.message?.content?.trim();
    if (!content) {
      return { ok: false, error: '模型未返回可解析内容' };
    }

    const jsonText = content
      .replace(/^```json\s*/i, '')
      .replace(/^```\s*/i, '')
      .replace(/```$/i, '')
      .trim();
    const raw = JSON.parse(jsonText) as Partial<ParsedScreenshotOffer>;
    const validPlatforms: Platform[] = ['jd', 'tmall', 'taobao', 'pdd', 'other'];
    const platform = validPlatforms.includes(raw.platform as Platform)
      ? (raw.platform as Platform)
      : 'other';

    return {
      ok: true,
      parsed: {
        platform,
        title: String(raw.title || '截图识别商品'),
        shopName: String(raw.shopName || ''),
        skuLabel: String(raw.skuLabel || ''),
        listPrice:
          raw.listPrice !== null && raw.listPrice !== undefined && Number.isFinite(Number(raw.listPrice))
            ? Number(raw.listPrice)
            : null,
        fullReduction: Number(raw.fullReduction) || 0,
        coupon: Number(raw.coupon) || 0,
        subsidy: Number(raw.subsidy) || 0,
        cashback: Number(raw.cashback) || 0,
        shippingFee: Number(raw.shippingFee) || 0,
        netPrice:
          raw.netPrice !== null && raw.netPrice !== undefined && Number.isFinite(Number(raw.netPrice))
            ? Number(raw.netPrice)
            : null,
        specQty:
          raw.specQty !== null && raw.specQty !== undefined && Number(raw.specQty) > 0
            ? Number(raw.specQty)
            : null,
        specUnit: raw.specUnit ? String(raw.specUnit) : null,
        notes: String(raw.notes || ''),
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: `截图识别失败：${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    clearTimeout(timer);
  }
}
