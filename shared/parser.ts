import type { ParsedShareInput, Platform } from './types.js';

export function detectPlatformFromText(text: string): Platform {
  const lower = text.toLowerCase();
  if (
    lower.includes('jd.com') ||
    lower.includes('3.cn') ||
    lower.includes('jd.hk') ||
    text.includes('京东')
  ) {
    return 'jd';
  }
  if (
    lower.includes('tmall.com') ||
    lower.includes('tmall.hk') ||
    text.includes('天猫')
  ) {
    return 'tmall';
  }
  if (
    lower.includes('taobao.com') ||
    lower.includes('tb.cn') ||
    /[￥¥$¢€£₤₳₴][\da-zA-Z]{8,14}[￥¥$¢€£₤₳₴]/.test(text) ||
    text.includes('淘宝')
  ) {
    return 'taobao';
  }
  if (
    lower.includes('yangkeduo.com') ||
    lower.includes('pinduoduo.com') ||
    text.includes('拼多多') ||
    text.includes('百亿补贴')
  ) {
    return 'pdd';
  }
  return 'other';
}

const GARBAGE_TITLE_EXACT =
  /^(?:最小单价计算器|单价计算器|价格计算器|价格说明|商品详情|未知商品|京东|京东商城|淘宝|淘宝网|天猫|拼多多|拼多多商城|拼多多网页版|拼多多官网|购物车|请先登录|扫码登录|安全验证|优惠券|活动规则|店铺首页|比价台|今日买)$/;

export function sanitizeShopName(raw: string): string {
  const firstLine = (raw || '').split(/[\r\n]+/)[0] ?? '';
  return firstLine
    .replace(
      /(?:\d\.\d\s*)?(?:88VIP|好评率|回头率|描述(?:相符|不符|高于|低于)?|服务(?:态度)?|物流(?:服务)?|宝贝描述|卖家服务|高于同行|低于同行|持平同行|平均\d+小时|回头客|粉丝数|店铺评分).*$/i,
      ''
    )
    .replace(/\s*\d\.\d\s*分?$/, '')
    .trim()
    .slice(0, 32);
}

export function isGarbageProductTitle(title: string): boolean {
  const compact = (title || '').replace(/\s+/g, '').trim();
  if (!compact || compact.length < 3) return true;
  if (compact.includes('最小单价计算器')) return true;
  return GARBAGE_TITLE_EXACT.test(compact);
}

export function sanitizeProductTitle(raw: string): string {
  const cleaned = (raw || '')
    .replace(/\s+/g, ' ')
    .replace(/【[^】]*(?:图片|价格|品牌|报价|行情|评测)[^】]*】/g, '')
    .replace(/[-_—|]\s*(?:京东|淘宝网?|天猫|tmall\.com天猫|拼多多|JD\.COM|什么值得买).*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
  return isGarbageProductTitle(cleaned) ? '' : cleaned;
}

export function normalizeProductUrl(url: string): string {
  let clean = (url || '').trim();
  if (!clean) return '';
  if (clean.startsWith('//')) clean = `https:${clean}`;
  if (/^https?:\/\/(?:jdcs|im|chat)\.jd\.com/i.test(clean)) {
    const m = clean.match(/[?&](?:pid|sku|skuid)=(\d{6,})/i);
    return m ? `https://item.jd.com/${m[1]}.html` : '';
  }
  return clean;
}

export function resolveProductOpenUrl(
  platform: Platform,
  url: string,
  title: string
): { href: string; isPddSearchFallback: boolean } {
  const cleanUrl = (url || '').trim();
  if (platform === 'pdd' && !/[?&]_oak_rcto=/i.test(cleanUrl)) {
    const cleanQuery = (title || '')
      .replace(/【[^】]{0,16}】/g, ' ')
      .replace(/\[[^\]]{0,16}\]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 26);
    if (cleanQuery) {
      return {
        href: `https://mobile.yangkeduo.com/search_result.html?search_key=${encodeURIComponent(
          cleanQuery
        )}`,
        isPddSearchFallback: true,
      };
    }
  }
  return {
    href: cleanUrl,
    isPddSearchFallback: false,
  };
}

export function extractUrl(text: string): string {
  const match = text.match(/https?:\/\/[^\s"'<>，。；！]+/i);
  return match ? match[0].replace(/[)\]}>]+$/, '') : '';
}

export function extractItemId(url: string, platform: Platform): string | null {
  if (!url) return null;
  if (platform === 'jd') {
    const m =
      url.match(/item\.jd\.(?:com|hk)\/(\d+)\.html/i) ||
      url.match(/[?&]sku=(\d+)/i);
    if (m) return m[1];
  }
  if (platform === 'taobao' || platform === 'tmall') {
    const m = url.match(/[?&]id=(\d+)/i);
    if (m) return m[1];
  }
  if (platform === 'pdd') {
    const m = url.match(/[?&]goods_id=(\d+)/i);
    if (m) return m[1];
  }
  return null;
}

/**
 * Produce a stable canonical key for deduplicating repeated captures of the same listing.
 */
export function canonicalOfferKey(platform: Platform, url: string): string {
  const cleanUrl = (url || '').trim();
  if (!cleanUrl) return '';
  const detected = platform === 'other' ? detectPlatformFromText(cleanUrl) : platform;
  const itemId = extractItemId(cleanUrl, detected);
  if (itemId) {
    if (detected === 'taobao' || detected === 'tmall') {
      return `tb:${itemId}`;
    }
    return `${detected}:${itemId}`;
  }
  try {
    const parsed = new URL(cleanUrl);
    return `${detected}:${parsed.origin}${parsed.pathname}`.toLowerCase();
  } catch {
    return '';
  }
}

const ELECTRONICS_HINT =
  /笔记本|电脑|轻薄本|游戏本|台式机|主机|手机|平板|耳机|显示器|相机|吹风机|净化器|路由器|键盘|鼠标|显卡|主板|固态|内存/;

export function extractSpecFromText(text: string): { specQty: number | null; specUnit: string | null } {
  const isElectronics = ELECTRONICS_HINT.test(text);
  // Avoid matching RAM/storage (16G/32G/512GB) or stock/sales phrases (仅剩6件, 已拼20件)
  const sanitized = text
    .replace(/\d+(?:\.\d+)?\s*(?:G|GB|GHz|TB|MB|Hz)(?![a-zA-Z])/g, ' ')
    .replace(/(?:仅剩|还剩|剩余|库存|限购|已拼|月销|累计)\s*\d+\s*[件台套]/g, ' ');

  const pattern = isElectronics
    ? /(\d+(?:\.\d+)?)\s*(台|件|套)(?![a-zA-Z])/
    : /(\d+(?:\.\d+)?)\s*(kg|KG|Kg|g|ml|ML|mL|L|l|千克|公斤|克|毫升|升|斤|片|包|抽|颗|瓶|袋|支|粒|罐|盒|条|台|件|套)(?![a-zA-Z])/;

  const m = sanitized.match(pattern);
  if (!m) return { specQty: null, specUnit: null };
  const qty = Number(m[1]);
  let unit = m[2];
  if (unit.toLowerCase() === 'kg') unit = 'kg';
  else if (unit === 'g') unit = 'g';
  else if (unit.toLowerCase() === 'ml') unit = 'ml';
  else if (unit.toLowerCase() === 'l') unit = 'L';
  return {
    specQty: Number.isFinite(qty) && qty > 0 ? qty : null,
    specUnit: unit,
  };
}

/**
 * Extract up to 3 concise, high-signal model/configuration tags (e.g. capacity,
 * RAM+SSD, wattage, edition, or color) from a product title.
 */
export function extractModelVariantFromText(title: string): string {
  const text = (title || '').replace(/\s+/g, ' ').trim();
  if (!text) return '';

  const tags: string[] = [];
  const addTag = (raw: string) => {
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const norm = clean.toLowerCase();
    if (tags.some((t) => t.toLowerCase() === norm)) return;
    tags.push(clean);
  };

  // 1. Battery capacity (e.g. 10000mAh / 20000毫安 / 充电宝20000)
  const capMatch =
    text.match(/\b(\d{4,5})\s*(?:mAh|mah|毫安时?|mA)\b/i) ||
    text.match(/(?:充电宝|移动电源)\s*(10000|20000|30000|5000)\b/);
  if (capMatch) {
    addTag(`${capMatch[1]}mAh`);
  }

  // 2. RAM / Storage combo (e.g. 32G+1T, 32G 1T, 16GB+512GB, 256G)
  const memCombo = text.match(
    /\b(16|24|32|64)\s*G(?:B)?\s*[+/ ]\s*(512\s*G(?:B)?|[124]\s*TB?)\b/i
  );
  if (memCombo) {
    addTag(`${memCombo[1]}G+${memCombo[2].toUpperCase().replace(/\s+/g, '')}`);
  } else {
    const storageOnly = text.match(/\b(128|256|512)\s*G(?:B)?\b|\b([124])\s*TB?\b/i);
    if (storageOnly) {
      addTag((storageOnly[0] || '').toUpperCase().replace(/\s+/g, ''));
    }
  }

  // 3. Wattage (e.g. 22.5W, 65W, 100W)
  const wattMatch = text.match(/(\d{2,3}(?:\.\d)?)\s*[W瓦]/i);
  if (wattMatch) {
    addTag(`${wattMatch[1]}W`);
  }

  // 4. CPU / series / edition hints
  const editionPatterns = [
    /(AI9\s*H\s*\d+|Ultra\s*[579]\s*\d{0,4}[VH]?|锐龙\s*[R]?\d(?:\s*\d{4}H)?|R[579]\s*(?:H\s*)?\d{3,4}H?|酷睿\s*i[3579])/i,
    /\b(SE\s*Lite|Pro\s*\d{0,2}|HD\d{2}|Air|Max|Mini)\b/i,
    /(口袋版|刻字版|礼盒版|标准版|旗舰版|二手99新|一对装|单只)/,
  ];
  for (const pat of editionPatterns) {
    if (tags.length >= 3) break;
    const m = text.match(pat);
    if (m && m[1]) addTag(m[1]);
  }

  // 5. Color finish
  if (tags.length < 3) {
    const colorMatch = text.match(
      /(浅咖色|深空灰|星光色|冰川银|曜石黑|奶茶色|紫色|粉色|蓝色|白色|黑色|灰色)/
    );
    if (colorMatch) addTag(colorMatch[1]);
  }

  // 6. Cable / feature hint fallback
  if (tags.length < 3 && text.includes('自带线')) {
    addTag('自带线');
  }

  return tags.slice(0, 3).join(' · ');
}

export function parseShareTextOrUrl(rawInput: string): ParsedShareInput {
  const raw = (rawInput || '').trim();
  const url = extractUrl(raw);
  const platform = detectPlatformFromText(raw);
  const itemId = extractItemId(url, platform);

  let price: number | null = null;
  const pricePatterns = [
    /(?:到手价|券后价?|补贴价|活动价|现价|低至)[:：\s]*[¥￥]?\s*(\d{1,6}(?:\.\d{1,2})?)(?![\d.?？*])/i,
    /[¥￥]\s*(\d{1,6}(?:\.\d{1,2})?)(?![\d.?？*])/,
    /(\d{1,6}(?:\.\d{1,2})?)\s*元/,
  ];
  for (const pat of pricePatterns) {
    const m = raw.match(pat);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > 0 && n < 1000000) {
        price = n;
        break;
      }
    }
  }

  let couponHint: number | null = null;
  const couponMatch =
    raw.match(/(?:券|减|补贴)\s*[¥￥]?\s*(\d{1,5}(?:\.\d{1,2})?)/) ||
    raw.match(/(\d{1,4})\s*元\s*券/);
  if (couponMatch) {
    const c = Number(couponMatch[1]);
    if (Number.isFinite(c) && c > 0) couponHint = c;
  }

  let title = '';
  const bracketMatch = raw.match(/【([^】]{4,80})】/);
  if (bracketMatch) {
    title = bracketMatch[1].trim();
  } else {
    title = raw
      .replace(/https?:\/\/\S+/gi, '')
      .replace(/[￥¥$¢€£₤₳₴][\da-zA-Z]{8,14}[￥¥$¢€£₤₳₴]/g, '')
      .replace(/(?:京东|淘宝|天猫|拼多多|分享给你|复制这条信息|打开.*?即可)/g, '')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 80);
  }

  const { specQty, specUnit } = extractSpecFromText(raw);

  const defaultShopByPlatform: Record<Platform, string> = {
    jd: '京东渠道',
    tmall: '天猫旗舰店',
    taobao: '淘宝店铺',
    pdd: '拼多多渠道',
    other: '线上渠道',
  };

  return {
    raw,
    platform,
    url,
    itemId,
    title,
    price,
    specQty,
    specUnit,
    shopName: defaultShopByPlatform[platform],
    couponHint,
  };
}

/**
 * Classifies whether a scraped platform page has hit a login wall, temporary
 * rate-limit / congestion page, or slider captcha across JD / Taobao / Tmall / PDD.
 */
export function classifyPlatformGate(
  platform: Platform,
  url: string,
  bodyText: string
): { status: 'needs_login' | 'captcha'; message: string } | null {
  const lowerUrl = (url || '').toLowerCase();
  const text = (bodyText || '').slice(0, 2000);

  if (
    /passport\.jd\.com|plogin\.m\.jd\.com|login\.taobao\.com|login\.tmall\.com|login\.html|\/login\b/i.test(
      lowerUrl
    ) ||
    /请先登录|扫码登录|账号密码登录|手机验证码登录|点击登录|登录京东|京东登录|账户登录/.test(
      text
    )
  ) {
    return {
      status: 'needs_login',
      message: `当前平台跳转至登录页（${platform.toUpperCase()}），请点击前往登录后重试。`,
    };
  }

  if (
    platform === 'jd' &&
    /PC频控|频控页|访问频繁|访问过于频繁|导致无法搜索|当前访问人数过多|操作过于频繁|暂时无法展示该商品的信息/.test(text)
  ) {
    return {
      status: 'captcha',
      message:
        '京东触发了临时访问频控（PC频控页 / 访问频繁），已自动停止重试避免加重限流。请等待 5 分钟后再点「重试京东」。',
    };
  }

  if (
    platform === 'pdd' &&
    /系统繁忙|请稍后再试|服务器开小差|当前访问人数过多|访问过于频繁|操作太频繁|网络异常/.test(
      text
    )
  ) {
    return {
      status: 'captcha',
      message:
        '拼多多网页端触发了临时限流（“系统繁忙，请稍后再试”），已自动停止重试避免加重风控。请确认拼多多网页版已登录并等待 1~3 分钟后点「重试拼多多」，或用手机 App 截图识价录入。',
    };
  }

  if (
    (platform === 'taobao' || platform === 'tmall') &&
    (/哎哟喂|被挤爆啦|前方拥挤|亲，请稍后再试|系统繁忙|访问受限|操作太频繁|您的访问异常|请求过于频繁|请稍后重试/.test(
      text
    ) ||
      /sec\.taobao\.com|_____tmd_____|x5sec|punish|baxia|deny/i.test(lowerUrl))
  ) {
    return {
      status: 'captcha',
      message:
        '淘宝/天猫触发了临时访问频控或安全验证（如“被挤爆啦/访问受限/滑块验证”），已自动停止重试避免加重限流。请点右上角「去平台页」完成验证或等待 1~3 分钟后再点「重试淘宝 / 天猫」。',
    };
  }

  if (
    /拖动滑块|安全验证|人机验证|verify|captcha|baxia|punish|risk_handler|cfe\.m\.jd\.com|安全检测|向右滑动|点击按钮进行验证|网络开小差|系统繁忙|请稍后再试|被挤爆啦/i.test(
      `${lowerUrl} ${text}`
    )
  ) {
    return {
      status: 'captcha',
      message: '触发平台安全验证或临时限流，请前往浏览器页面完成验证或稍后重试。',
    };
  }

  return null;
}
