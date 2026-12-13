import * as cheerio from 'cheerio';
import { detectPlatformFromText } from '../../shared/parser.js';
import { readTextLimited, safeFetch } from '../security.js';
import type { SmzdmDeal } from '../../shared/types.js';
import type { SearchDealsResult } from './types.js';

function parsePriceNumber(text: string): number | null {
  const m = text.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
  if (!m) return null;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function searchSmzdmDeals(keyword: string, limit = 16): Promise<SearchDealsResult> {
  const q = keyword.trim();
  if (!q) {
    return { ok: true, items: [] };
  }

  const targetUrl = `https://search.smzdm.com/?c=home&s=${encodeURIComponent(q)}&v=b`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const res = await safeFetch(
      targetUrl,
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8',
          Referer: 'https://www.smzdm.com/',
        },
      },
      { allowLocal: false, timeoutMs: 8000 }
    );

    if (!res.ok) {
      return {
        ok: false,
        items: [],
        error: `什么值得买返回状态码 ${res.status}，可能触发临时限流，建议直接使用「浏览器一键采集」或粘贴链接录入。`,
      };
    }

    const html = await readTextLimited(res, 2 * 1024 * 1024);
    const $ = cheerio.load(html);
    const items: SmzdmDeal[] = [];

    $('#feed-main-list li.feed-row-wide, .feed-row-wide').each((_, el) => {
      if (items.length >= limit) return;
      const node = $(el);
      const titleEl = node.find('h5.feed-block-title a').first();
      const title = titleEl.text().replace(/\s+/g, ' ').trim();
      const href = (titleEl.attr('href') || '').trim();
      if (!title || !href) return;

      const priceText = node.find('.z-highlight, .feed-block-title .z-highlight').first().text().trim();
      const mall = node.find('.feed-block-extras span').first().text().trim() || '好价爆料';
      const timeText = node.find('.feed-block-extras').text().replace(/\s+/g, ' ').trim();
      const imgSrc =
        node.find('.z-feed-img img').attr('src') ||
        node.find('.z-feed-img img').attr('data-src') ||
        '';

      const worthyText = node.find('.price-btn-up span, .z-icon-zhi-o-thin').parent().text().trim();
      const commentText = node.find('.z-icon-comment-o-thin').parent().text().trim();
      const commentsCount = commentText ? Number(commentText.replace(/[^\d]/g, '')) || null : null;

      const fullUrl = href.startsWith('//') ? `https:${href}` : href;
      const imageUrl = imgSrc.startsWith('//') ? `https:${imgSrc}` : imgSrc;
      const platform = detectPlatformFromText(`${mall} ${title} ${fullUrl}`);

      items.push({
        title,
        priceText: priceText || '见详情',
        numericPrice: parsePriceNumber(priceText),
        mall,
        platform,
        url: fullUrl,
        timeText,
        imageUrl,
        commentsCount,
        worthyPct: worthyText || null,
      });
    });

    if (items.length === 0) {
      return {
        ok: true,
        items: [],
        error: '未解析到公开好价列表（可能触发验证页或无匹配结果），可通过「浏览器一键采集」直接抓取商品页。',
      };
    }

    return { ok: true, items };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      items: [],
      error: `实时联网检索受限（${msg}），可使用手动粘贴链接或「浏览器一键采集」录入实时价格。`,
    };
  } finally {
    clearTimeout(timer);
  }
}
