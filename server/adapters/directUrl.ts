import * as cheerio from 'cheerio';
import { detectPlatformFromText } from '../../shared/parser.js';
import { readTextLimited, safeFetch } from '../security.js';
import type { FetchedUrlMetadata } from './types.js';

function tryParseJsonLdPrice($: cheerio.CheerioAPI): {
  title?: string;
  price?: number;
  imageUrl?: string;
} {
  let result: { title?: string; price?: number; imageUrl?: string } = {};
  $('script[type="application/ld+json"]').each((_, el) => {
    try {
      const raw = $(el).text();
      if (!raw) return;
      const parsed = JSON.parse(raw);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of list) {
        if (!item || typeof item !== 'object') continue;
        if (!result.title && typeof item.name === 'string') {
          result.title = item.name;
        }
        if (!result.imageUrl) {
          if (typeof item.image === 'string') result.imageUrl = item.image;
          else if (Array.isArray(item.image) && typeof item.image[0] === 'string') {
            result.imageUrl = item.image[0];
          }
        }
        const offers = item.offers;
        if (offers) {
          const offerObj = Array.isArray(offers) ? offers[0] : offers;
          const p = Number(offerObj?.price ?? offerObj?.lowPrice);
          if (Number.isFinite(p) && p > 0) {
            result.price = p;
          }
        }
      }
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  });
  return result;
}

export async function fetchDirectUrlMetadata(url: string): Promise<FetchedUrlMetadata> {
  const platform = detectPlatformFromText(url);
  if (!url || !/^https?:\/\//i.test(url)) {
    return { ok: false, url, platform, error: '无效的 HTTP/HTTPS 链接' };
  }

  try {
    const res = await safeFetch(
      url,
      {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
          'Accept-Language': 'zh-CN,zh;q=0.9',
        },
      },
      { maxBytes: 2 * 1024 * 1024, timeoutMs: 8000 }
    );

    if (!res.ok) {
      return {
        ok: false,
        url,
        platform,
        error: `页面请求返回 HTTP ${res.status}（电商反爬或需登录），建议核对价格后手动保存或使用「浏览器一键采集」。`,
      };
    }

    const html = await readTextLimited(res);
    const $ = cheerio.load(html);

    const rawTitle =
      $('meta[property="og:title"]').attr('content') ||
      $('meta[name="twitter:title"]').attr('content') ||
      $('title').text() ||
      '';

    const cleanTitle = rawTitle
      .replace(/[-_—|]\s*(京东|淘宝|天猫|拼多多|什么值得买).*$/i, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Detect common login walls / captcha pages
    if (
      /登录|安全验证|滑块|访问受限|passport\.jd\.com|login\.taobao/i.test(res.url) ||
      /请先登录|拖动滑块|验证码/.test(cleanTitle)
    ) {
      return {
        ok: false,
        url,
        platform,
        error: '目标商品页要求登录或滑块验证，推荐使用「浏览器一键采集」在已登录的浏览器页直接抓取真实到手价。',
      };
    }

    const jsonLd = tryParseJsonLdPrice($);
    const ogImg =
      $('meta[property="og:image"]').attr('content') ||
      jsonLd.imageUrl ||
      '';

    let price: number | null = jsonLd.price ?? null;
    if (price === null) {
      const metaPrice =
        $('meta[property="product:price:amount"]').attr('content') ||
        $('meta[itemprop="price"]').attr('content');
      if (metaPrice && Number.isFinite(Number(metaPrice)) && Number(metaPrice) > 0) {
        price = Number(metaPrice);
      }
    }

    return {
      ok: true,
      url: res.url || url,
      platform,
      title: jsonLd.title || cleanTitle || undefined,
      price,
      imageUrl: ogImg.startsWith('//') ? `https:${ogImg}` : ogImg,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      url,
      platform,
      error: `无法直接抓取网页元信息（${msg}），可手动补充标价与优惠券或使用「浏览器一键采集」。`,
    };
  }
}
