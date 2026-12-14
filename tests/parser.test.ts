import test from 'node:test';
import assert from 'node:assert/strict';
import { parseShareTextOrUrl, resolveProductOpenUrl } from '../shared/parser.js';

test('parseShareTextOrUrl parses JD URL and extracts itemId', () => {
  const parsed = parseShareTextOrUrl('https://item.jd.com/100067891234.html?cu=true');
  assert.equal(parsed.platform, 'jd');
  assert.equal(parsed.itemId, '100067891234');
  assert.equal(parsed.url, 'https://item.jd.com/100067891234.html?cu=true');
});

test('parseShareTextOrUrl parses Taobao share text with bracket title, price, and spec', () => {
  const text =
    '89￥ CZ0001 abCdEfGhIjK￥ https://m.tb.cn/h.5xyz 【三只松鼠每日坚果750g混合装】到手价¥89.9 领券减30';
  const parsed = parseShareTextOrUrl(text);
  assert.equal(parsed.platform, 'taobao');
  assert.equal(parsed.title, '三只松鼠每日坚果750g混合装');
  assert.equal(parsed.price, 89.9);
  assert.equal(parsed.couponHint, 30);
  assert.equal(parsed.specQty, 750);
  assert.equal(parsed.specUnit, 'g');
});

test('parseShareTextOrUrl parses PDD text with unit in L', () => {
  const text = '拼多多百亿补贴 维达抽纸 24包 https://mobile.yangkeduo.com/goods.html?goods_id=987654321 补贴价39.9元';
  const parsed = parseShareTextOrUrl(text);
  assert.equal(parsed.platform, 'pdd');
  assert.equal(parsed.itemId, '987654321');
  assert.equal(parsed.price, 39.9);
  assert.equal(parsed.specQty, 24);
  assert.equal(parsed.specUnit, '包');
});

import { canonicalOfferKey } from '../shared/parser.js';

test('canonicalOfferKey normalizes JD, Taobao, Tmall, PDD URLs by item ID', () => {
  assert.equal(
    canonicalOfferKey('jd', 'https://item.jd.com/100068229132.html?cu=true&utm_source=abc'),
    'jd:100068229132'
  );
  assert.equal(
    canonicalOfferKey('tmall', 'https://detail.tmall.com/item.htm?id=73891023481&spm=a1z10'),
    'tb:73891023481'
  );
  assert.equal(
    canonicalOfferKey('taobao', 'https://item.taobao.com/item.htm?id=73891023481'),
    'tb:73891023481'
  );
  assert.equal(
    canonicalOfferKey('pdd', 'https://mobile.yangkeduo.com/goods.html?goods_id=482910384&refer=1'),
    'pdd:482910384'
  );
});

import {
  classifyPlatformGate,
  extractModelVariantFromText,
  extractSpecFromText,
  isGarbageProductTitle,
  normalizeProductUrl,
  sanitizeProductTitle,
  sanitizeShopName,
} from '../shared/parser.js';

test('extractSpecFromText ignores laptop RAM (16G/32G) and device weight (990克) while keeping food weight', () => {
  const laptop = extractSpecFromText('华硕a豆14 Air 2026 超轻薄AI笔记本电脑 AI9 32G 1T 990克超轻 仅剩6件');
  assert.equal(laptop.specQty, null);
  assert.equal(laptop.specUnit, null);

  const phone = extractSpecFromText('Apple iPhone 16 Pro 256G 5G手机');
  assert.equal(phone.specQty, null);

  const nuts = extractSpecFromText('三只松鼠每日坚果750g混合果仁');
  assert.equal(nuts.specQty, 750);
  assert.equal(nuts.specUnit, 'g');
});

test('sanitizeShopName strips Taobao/Tmall DSR metrics and delivery times', () => {
  assert.equal(
    sanitizeShopName('芯选数码体验馆4.4描述不符高于同行平均9小时发货平均14小时退款'),
    '芯选数码体验馆'
  );
  assert.equal(sanitizeShopName('小米京东自营旗舰店\n4.9 描述相符'), '小米京东自营旗舰店');
  assert.equal(
    sanitizeShopName('MINISO名创优品家纺旗舰店5.088VIP好评率96%'),
    'MINISO名创优品家纺旗舰店'
  );
  assert.equal(sanitizeShopName('某品牌官方旗舰店 4.9 88VIP'), '某品牌官方旗舰店');
});

test('isGarbageProductTitle and sanitizeProductTitle filter JD calculator widget and site suffixes', () => {
  assert.equal(isGarbageProductTitle('最小单价计算器'), true);
  assert.equal(
    sanitizeProductTitle('小米自带线充电宝20000mAh【图片 价格 品牌 报价】-京东'),
    '小米自带线充电宝20000mAh'
  );
  assert.equal(sanitizeProductTitle('最小单价计算器'), '');
});

test('normalizeProductUrl converts JD customer-service link with pid into real product URL', () => {
  assert.equal(
    normalizeProductUrl(
      'https://jdcs.jd.com/index.action?entry=jd_search&pid=10214567979888&score=5'
    ),
    'https://item.jd.com/10214567979888.html'
  );
  assert.equal(
    normalizeProductUrl('https://item.jd.com/100041234.html'),
    'https://item.jd.com/100041234.html'
  );
});

test('extractModelVariantFromText extracts capacity, wattage, RAM+SSD, edition, and color', () => {
  assert.equal(
    extractModelVariantFromText('小米自带线充电宝20000 22.5W自带线快充小巧便携移动电源刻字版'),
    '20000mAh · 22.5W · 刻字版'
  );
  assert.equal(
    extractModelVariantFromText(
      '【3C认证】小米充电宝10000mAh口袋版自带线移动电源可上飞机高铁【二手99新】 浅咖色 10000毫安'
    ),
    '10000mAh · 口袋版 · 浅咖色'
  );
  assert.equal(
    extractModelVariantFromText('联想小新Pro 14 2024 锐龙7 8845H 32G 1T'),
    '32G+1T · 锐龙7 8845H · Pro 14'
  );
});

test('classifyPlatformGate detects JD, PDD, and Taobao/Tmall rate limits and risk URLs', () => {
  const pdd = classifyPlatformGate(
    'pdd',
    'https://mobile.yangkeduo.com/search_result.html?search_key=xxx',
    '系统繁忙 请稍后再试 刷新'
  );
  assert.equal(pdd?.status, 'captcha');
  assert.ok(pdd?.message.includes('拼多多'));

  const tbText = classifyPlatformGate(
    'taobao',
    'https://s.taobao.com/search?q=xxx',
    '哎哟喂,被挤爆啦,请稍后重试'
  );
  assert.equal(tbText?.status, 'captcha');
  assert.ok(tbText?.message.includes('淘宝/天猫'));

  const tbUrl = classifyPlatformGate(
    'tmall',
    'https://s.taobao.com/search/_____tmd_____/punish?x5secdata=abc',
    ''
  );
  assert.equal(tbUrl?.status, 'captcha');
  assert.ok(tbUrl?.message.includes('淘宝/天猫'));

  const jd = classifyPlatformGate(
    'jd',
    'https://search.jd.com/Search?keyword=xxx',
    '抱歉由于访问频繁导致无法搜索，请稍后再试！'
  );
  assert.equal(jd?.status, 'captcha');
  assert.ok(jd?.message.includes('京东'));

  const jdPcLimit = classifyPlatformGate(
    'jd',
    'https://item.jd.com/10001.html',
    'PC频控页-京东商城 暂时无法展示该商品的信息，请稍后重试或反馈问题'
  );
  assert.equal(jdPcLimit?.status, 'captcha');
  assert.ok(jdPcLimit?.message.includes('京东'));

  assert.equal(
    classifyPlatformGate(
      'taobao',
      'https://item.taobao.com/item.htm?id=123456',
      '追觅韶光高速吹风机护发礼盒'
    ),
    null
  );
});

test('parseShareTextOrUrl ignores masked PDD price ¥2?.? and rejects 拼多多商城 title', () => {
  const parsed = parseShareTextOrUrl(
    '拼多多 https://mobile.yangkeduo.com/goods.html?goods_id=954603468413 名创优品枕头 ¥2?.? 前往APP查看价格'
  );
  assert.equal(parsed.price, null);
  assert.equal(isGarbageProductTitle('拼多多商城'), true);
  assert.equal(sanitizeProductTitle('拼多多商城'), '');
});

test('resolveProductOpenUrl redirects bare PDD links to in-site search and preserves tokenized/other-platform URLs', () => {
  const barePdd = resolveProductOpenUrl(
    'pdd',
    'https://mobile.yangkeduo.com/goods.html?goods_id=939898177260',
    '【百亿补贴】名创优品办公室午睡枕工位便携小枕头趴桌睡觉神器午休抱枕趴睡枕'
  );
  assert.equal(barePdd.isPddSearchFallback, true);
  assert.match(
    barePdd.href,
    /^https:\/\/mobile\.yangkeduo\.com\/search_result\.html\?search_key=/
  );
  assert.match(decodeURIComponent(barePdd.href), /名创优品办公室午睡枕/);

  const tokenizedUrl =
    'https://mobile.yangkeduo.com/goods.html?goods_id=994499688242&_oak_rcto=YWKskwMg24wz_TOKEN';
  const tokenizedPdd = resolveProductOpenUrl('pdd', tokenizedUrl, '植护400张抽纸');
  assert.equal(tokenizedPdd.isPddSearchFallback, false);
  assert.equal(tokenizedPdd.href, tokenizedUrl);

  const jdUrl = 'https://item.jd.com/100067891234.html';
  const jdRes = resolveProductOpenUrl('jd', jdUrl, '京东商品');
  assert.equal(jdRes.isPddSearchFallback, false);
  assert.equal(jdRes.href, jdUrl);
});
