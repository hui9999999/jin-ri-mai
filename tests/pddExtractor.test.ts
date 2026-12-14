import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const EXTRACTORS_PATH = path.resolve('electron/parsers/extractors.js');
const EXTRACTORS_CODE = fs.readFileSync(EXTRACTORS_PATH, 'utf8');

interface MockImgSpec {
  src: string;
  dataSrc?: string;
  width?: number;
  height?: number;
}

interface MockDomCardSpec {
  innerText: string;
  href?: string;
  className?: string;
  img?: MockImgSpec;
}

function runPddExtractor(options: {
  rawData?: unknown;
  initialState?: unknown;
  nextData?: unknown;
  domCards?: MockDomCardSpec[];
}) {
  const locationObj = {
    href: 'https://mobile.yangkeduo.com/search_result.html?search_key=%E6%B0%B8%E8%89%BA',
    hostname: 'mobile.yangkeduo.com',
  };

  const bodyNode = { innerText: '' };
  const cardNodes: Array<Record<string, unknown>> = [];
  const imgNodes: Array<Record<string, unknown>> = [];

  for (const spec of options.domCards ?? []) {
    const linkEl = spec.href
      ? { tagName: 'A', href: spec.href, innerText: spec.innerText }
      : null;

    const cardImgs: Array<Record<string, unknown>> = [];
    const cardNode: Record<string, unknown> = {
      tagName: spec.href ? 'A' : 'DIV',
      href: spec.href ?? '',
      className: spec.className ?? '',
      innerText: spec.innerText,
      parentElement: bodyNode,
      querySelector: (sel: string) => {
        if (sel.includes('a[href') && linkEl) return linkEl;
        return null;
      },
      querySelectorAll: (sel: string) => {
        if (sel === 'img') return cardImgs;
        return [];
      },
    };

    if (spec.img) {
      const im = spec.img;
      const imgNode: Record<string, unknown> = {
        tagName: 'IMG',
        parentElement: cardNode,
        naturalWidth: im.width ?? 200,
        naturalHeight: im.height ?? 200,
        clientWidth: im.width ?? 200,
        clientHeight: im.height ?? 200,
        getBoundingClientRect: () => ({
          width: im.width ?? 200,
          height: im.height ?? 200,
        }),
        getAttribute: (attr: string) => {
          if (attr === 'src') return im.src ?? '';
          if (attr === 'data-src') return im.dataSrc ?? '';
          if (attr === 'data-original') return '';
          if (attr === 'data-lazy-img') return '';
          if (attr === 'width') return String(im.width ?? 200);
          if (attr === 'height') return String(im.height ?? 200);
          return '';
        },
      };
      cardImgs.push(imgNode);
      imgNodes.push(imgNode);
    }

    cardNodes.push(cardNode);
  }

  const documentObj = {
    body: bodyNode,
    title: '拼多多搜索结果',
    querySelectorAll: (sel: string) => {
      if (sel === 'img') return imgNodes;
      if (sel.includes('goods_id=') || sel.includes('GoodsCard')) {
        return cardNodes.filter(
          (c) =>
            String(c.href || '').includes('goods_id=') ||
            String(c.className || '').includes('goods-item') ||
            String(c.className || '').includes('GoodsCard')
        );
      }
      return [];
    },
  };

  const windowObj: Record<string, unknown> = {
    rawData: options.rawData,
    __INITIAL_STATE__: options.initialState,
    __NEXT_DATA__: options.nextData,
  };

  const sandbox: Record<string, unknown> = {
    window: windowObj,
    document: documentObj,
    location: locationObj,
    Array,
    Object,
    String,
    Number,
    Math,
    JSON,
    RegExp,
    WeakSet,
    parseFloat,
    parseInt,
    encodeURIComponent,
  };

  const context = vm.createContext(sandbox);
  vm.runInContext(EXTRACTORS_CODE, context);
  return vm.runInContext("priceLedgerExtractSearch('pdd')", context) as Promise<{
    status: string;
    items: Array<{
      id: string;
      platform: string;
      title: string;
      price: number;
      url: string;
      imageUrl: string;
      salesText: string;
    }>;
  }>;
}

test('PDD Layer 1 extracts camelCase fields & images and ignores DOM garbage cards', async () => {
  const res = await runPddExtractor({
    rawData: {
      goodsList: [
        {
          goodsId: 10001,
          goodsName: 'UE永艺新沃克pro人体工学椅MAX电竞椅办公椅居家电脑椅Ultra',
          priceInfo: '329.00',
          hdThumbUrl: '//img.pddpic.com/mms-material-img/2025/10001.jpeg',
          salesTip: '本店已拼1.3万件',
        },
        {
          goodsId: 10002,
          goodsName: '永艺新沃克pro人体工学椅电竞椅电脑椅学习椅办公座椅宿舍学生',
          priceInfo: '354.00',
          thumbUrl: 'https://img.pddpic.com/mms-material-img/2025/10002.jpg',
          salesTip: '总售3万+件',
        },
        {
          goodsId: 10003,
          goodsName: '永艺新沃克pro可调腰靠人体工学椅撑腰电脑椅靠背办公椅',
          minGroupPrice: 35800,
          image: { url: 'https://img.pddpic.com/mms-material-img/2025/10003.webp' },
          salesTip: '总售8564件',
        },
      ],
    },
    domCards: [
      {
        innerText: '永艺新 6.2万人收藏 立享8.4折 券后 ¥354',
        img: { src: 'https://img.pddpic.com/dom/promo-garbage-1.jpg' },
      },
      {
        innerText: '永艺新 2.4万人收藏 即将售罄 券后 ¥358',
        img: { src: 'https://img.pddpic.com/dom/promo-garbage-2.jpg' },
      },
    ],
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 3);
  assert.equal(res.items[0].imageUrl, 'https://img.pddpic.com/mms-material-img/2025/10001.jpeg');
  assert.equal(res.items[1].imageUrl, 'https://img.pddpic.com/mms-material-img/2025/10002.jpg');
  assert.equal(res.items[2].imageUrl, 'https://img.pddpic.com/mms-material-img/2025/10003.webp');
  assert.ok(res.items.every((it) => it.url.includes('goods_id=')));
  assert.ok(res.items.every((it) => !it.title.includes('万人收藏')));
});

test('PDD Layer 1 missing images are backfilled from DOM without appending duplicate cards', async () => {
  const res = await runPddExtractor({
    rawData: {
      goodsList: [
        {
          goods_id: 20001,
          goods_name: 'UE永艺新沃克pro人体工学椅MAX电竞椅办公椅',
          price_info: '329',
        },
        {
          goods_id: 20002,
          goods_name: '永艺新沃克pro人体工学椅电竞椅电脑椅学习椅',
          price_info: '354',
        },
      ],
    },
    domCards: [
      {
        innerText: 'UE永艺新沃克pro人体工学椅MAX ¥329',
        img: { src: 'https://img.pddpic.com/backfill/329.jpg' },
      },
      {
        innerText: '永艺新 6.2万人收藏 立享8.4折 券后 ¥354',
        img: { src: 'https://img.pddpic.com/backfill/354.jpg' },
      },
    ],
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 2);
  assert.equal(res.items[0].imageUrl, 'https://img.pddpic.com/backfill/329.jpg');
  assert.equal(res.items[1].imageUrl, 'https://img.pddpic.com/backfill/354.jpg');
});

test('PDD pure DOM fallback filters out promo-only garbage cards and cleans valid titles', async () => {
  const res = await runPddExtractor({
    rawData: undefined,
    domCards: [
      {
        innerText: '永艺新沃克pro人体工学椅电脑椅办公椅 ¥354 已拼1.2万件',
        img: { src: 'https://img.pddpic.com/dom/real-chair.jpg' },
      },
      {
        innerText: '永艺新 6.2万人收藏 立享8.4折 券后 ¥354',
        img: { src: 'https://img.pddpic.com/dom/garbage-chair.jpg' },
      },
    ],
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].title, '永艺新沃克pro人体工学椅电脑椅办公椅');
  assert.equal(res.items[0].imageUrl, 'https://img.pddpic.com/dom/real-chair.jpg');
});

test('PDD Layer 1 extracts image from topGallery array with protocol-relative URL', async () => {
  const res = await runPddExtractor({
    rawData: {
      items: [
        {
          goodsId: 30001,
          goodsName: '永艺沃克300Pro+人体工学椅撑腰电脑椅',
          priceInfo: '399',
          topGallery: ['//img.pddpic.com/goods/abc.jpg'],
        },
      ],
    },
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].imageUrl, 'https://img.pddpic.com/goods/abc.jpg');
});

async function runExtractorWithScrollSpy(
  platform: 'jd' | 'taobao' | 'pdd',
  extractOptions?: { noScroll?: boolean }
) {
  let scrollByCalls = 0;
  let dispatchEventCalls = 0;
  const hostMap = {
    jd: 'search.jd.com',
    taobao: 's.taobao.com',
    pdd: 'mobile.yangkeduo.com',
  };
  const locationObj = {
    href: `https://${hostMap[platform]}/search`,
    hostname: hostMap[platform],
  };
  const bodyNode = { innerText: '商品搜索结果页' };
  const documentObj = {
    body: bodyNode,
    title: '搜索结果',
    querySelectorAll: () => [],
  };
  const windowObj: Record<string, unknown> = {
    scrollBy: () => {
      scrollByCalls += 1;
    },
    dispatchEvent: () => {
      dispatchEventCalls += 1;
      return true;
    },
  };
  class MockEvent {
    type: string;
    constructor(type: string) {
      this.type = type;
    }
  }
  const sandbox: Record<string, unknown> = {
    window: windowObj,
    document: documentObj,
    location: locationObj,
    Event: MockEvent,
    Array,
    Object,
    String,
    Number,
    Math,
    JSON,
    RegExp,
    WeakSet,
    parseFloat,
    parseInt,
    encodeURIComponent,
  };
  const context = vm.createContext(sandbox);
  vm.runInContext(EXTRACTORS_CODE, context);
  const callExpr = extractOptions
    ? `priceLedgerExtractSearch(${JSON.stringify(platform)}, ${JSON.stringify(extractOptions)})`
    : `priceLedgerExtractSearch(${JSON.stringify(platform)})`;
  const result = (await vm.runInContext(callExpr, context)) as { status: string; items: unknown[] };
  return { result, scrollByCalls, dispatchEventCalls };
}

test('PDD never dispatches synthetic scroll when 0 items are found', async () => {
  const { result, scrollByCalls, dispatchEventCalls } = await runExtractorWithScrollSpy('pdd');
  assert.equal(result.items.length, 0);
  assert.equal(scrollByCalls, 0);
  assert.equal(dispatchEventCalls, 0);
});

test('noScroll option suppresses synthetic scroll on JD while default JD background search still nudges scroll', async () => {
  const passive = await runExtractorWithScrollSpy('jd', { noScroll: true });
  assert.equal(passive.scrollByCalls, 0);
  assert.equal(passive.dispatchEventCalls, 0);

  const bg = await runExtractorWithScrollSpy('jd');
  assert.equal(bg.scrollByCalls, 1);
  assert.equal(bg.dispatchEventCalls, 1);
});

function runPddDetailExtractor(options: {
  innerText: string;
  docTitle?: string;
  h1Title?: string;
  priceText?: string;
  ogImage?: string;
  imgs?: Array<{ src: string; width?: number; height?: number }>;
}) {
  const locationObj = {
    href: 'https://mobile.yangkeduo.com/goods.html?goods_id=954603468413',
    hostname: 'mobile.yangkeduo.com',
  };

  const h1Node = options.h1Title
    ? {
        tagName: 'H1',
        textContent: options.h1Title,
        getBoundingClientRect: () => ({ width: 300, height: 24 }),
      }
    : null;

  const priceNode = options.priceText
    ? {
        tagName: 'SPAN',
        textContent: options.priceText,
      }
    : null;

  const ogImgNode = options.ogImage
    ? {
        getAttribute: (attr: string) => (attr === 'content' ? options.ogImage : ''),
      }
    : null;

  const imgNodes = (options.imgs ?? []).map((im) => ({
    tagName: 'IMG',
    naturalWidth: im.width ?? 300,
    naturalHeight: im.height ?? 300,
    clientWidth: im.width ?? 300,
    clientHeight: im.height ?? 300,
    getAttribute: (attr: string) => (attr === 'src' ? im.src : ''),
  }));

  const documentObj = {
    body: { innerText: options.innerText },
    title: options.docTitle ?? '拼多多商城',
    querySelector: (sel: string) => {
      if (sel.includes('og:image') && ogImgNode) return ogImgNode;
      if (sel.includes('priceText') && priceNode) return priceNode;
      return null;
    },
    querySelectorAll: (sel: string) => {
      if (sel === 'img') return imgNodes;
      if (sel === 'h1' && h1Node) return [h1Node];
      return [];
    },
  };

  const windowObj: Record<string, unknown> = {
    getComputedStyle: () => ({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
    }),
  };

  const sandbox: Record<string, unknown> = {
    window: windowObj,
    document: documentObj,
    location: locationObj,
    Array,
    Object,
    String,
    Number,
    Math,
    JSON,
    RegExp,
    WeakSet,
    parseFloat,
    parseInt,
    encodeURIComponent,
  };

  const context = vm.createContext(sandbox);
  vm.runInContext(EXTRACTORS_CODE, context);
  return vm.runInContext('priceLedgerExtractDetail()', context) as {
    ok: boolean;
    priceMasked?: boolean;
    platform?: string;
    title?: string;
    price?: number | null;
    imageUrl?: string;
    error?: string;
  };
}

test('priceLedgerExtractDetail rejects PDD masked price (¥2?.? / 前往APP查看价格) instead of parsing ¥2', () => {
  const res = runPddDetailExtractor({
    docTitle: '拼多多商城',
    h1Title: '名创优品夏季冰丝枕头单人一只装午睡枕',
    priceText: '¥2?.?',
    innerText: '¥2?.? 前往APP查看价格 > 旗舰店 名创优品夏季冰丝枕头单人一只装午睡枕',
  });

  assert.equal(res.ok, false);
  assert.equal(res.priceMasked, true);
  assert.equal(res.price, undefined);
});

test('priceLedgerExtractDetail prefers real pddpic product image over og:image logo and rejects 拼多多商城 title', () => {
  const res = runPddDetailExtractor({
    docTitle: '拼多多商城',
    h1Title: '名创优品夏季冰丝枕头单人一只装午睡枕护颈椎睡觉专用枕',
    priceText: '¥29.9',
    innerText: '¥29.9 旗舰店 名创优品夏季冰丝枕头单人一只装',
    ogImage: 'https://cdn.pinduoduo.com/site/pdd_logo.png',
    imgs: [
      {
        src: 'https://img.pddpic.com/mms-material-img/2026/pillow.jpeg',
        width: 300,
        height: 300,
      },
    ],
  });

  assert.equal(res.ok, true);
  assert.equal(res.price, 29.9);
  assert.equal(res.title, '名创优品夏季冰丝枕头单人一只装午睡枕护颈椎睡觉专用枕');
  assert.equal(res.imageUrl, 'https://img.pddpic.com/mms-material-img/2026/pillow.jpeg');
});

test('PDD Layer 1 preserves relative link_url with _oak_rcto token instead of bare goods_id URL', async () => {
  const res = await runPddExtractor({
    rawData: {
      goodsList: [
        {
          goodsId: 994499688242,
          goodsName: '植护400张加量原生纸浆家用抽纸母婴学生宿舍面巾纸擦手餐巾纸纸巾',
          priceInfo: '21.30',
          hdThumbUrl: '//img.pddpic.com/mms-material-img/2026/tissue.jpeg',
          link_url:
            'goods.html?goods_id=994499688242&_oak_rcto=YWKskwMg24wz_TOKEN&page_from=35',
        },
      ],
    },
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 1);
  assert.equal(
    res.items[0].url,
    'https://mobile.yangkeduo.com/goods.html?goods_id=994499688242&_oak_rcto=YWKskwMg24wz_TOKEN&page_from=35'
  );
});

test('PDD Layer 1 preserves linkUrl, appends standalone _oak_rcto, and ignores image url fields', async () => {
  const res = await runPddExtractor({
    rawData: {
      goodsList: [
        {
          goodsId: 88112233,
          goodsName: '维达棉韧抽取式面巾纸24包整箱装',
          priceInfo: '29.90',
          url: 'https://img.pddpic.com/mms-material-img/2026/vinda.jpg',
          linkUrl: 'goods2.html?goods_id=88112233&refer_page_name=search_result',
          _oak_rcto: 'STANDALONE_OAK_TOKEN',
        },
      ],
    },
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 1);
  assert.equal(
    res.items[0].url,
    'https://mobile.yangkeduo.com/goods2.html?goods_id=88112233&refer_page_name=search_result&_oak_rcto=STANDALONE_OAK_TOKEN'
  );
});

test('PDD backfillPddUrlsFromDom upgrades bare Layer 1 URL using DOM anchor href with _oak_rcto', async () => {
  const res = await runPddExtractor({
    rawData: {
      goodsList: [
        {
          goodsId: 994499688242,
          goodsName: '植护400张加量原生纸浆家用抽纸母婴学生宿舍面巾纸',
          priceInfo: '21.30',
          hdThumbUrl: '//img.pddpic.com/mms-material-img/2026/tissue.jpeg',
        },
      ],
    },
    domCards: [
      {
        innerText: '植护400张加量原生纸浆家用抽纸 ¥21.3',
        href: 'https://mobile.yangkeduo.com/goods.html?goods_id=994499688242&_oak_rcto=DOM_TOKEN',
      },
    ],
  });

  assert.equal(res.status, 'ok');
  assert.equal(res.items.length, 1);
  assert.equal(
    res.items[0].url,
    'https://mobile.yangkeduo.com/goods.html?goods_id=994499688242&_oak_rcto=DOM_TOKEN'
  );
});

test('priceLedgerExtractDetail detects JD PC频控页 and returns rateLimited=true', () => {
  const sandbox: Record<string, unknown> = {
    window: {},
    document: {
      title: 'PC频控页-京东商城',
      body: {
        innerText: '暂时无法展示该商品的信息，请稍后重试或反馈问题',
      },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
    location: {
      href: 'https://item.jd.com/100123456.html',
      hostname: 'item.jd.com',
    },
    Array,
    Object,
    String,
    Number,
    Math,
    JSON,
    RegExp,
    WeakSet,
    parseFloat,
    parseInt,
    encodeURIComponent,
  };

  const context = vm.createContext(sandbox);
  vm.runInContext(EXTRACTORS_CODE, context);
  const res = vm.runInContext('priceLedgerExtractDetail()', context) as {
    ok: boolean;
    rateLimited?: boolean;
    error?: string;
  };
  assert.equal(res.ok, false);
  assert.equal(res.rateLimited, true);
  assert.ok(res.error?.includes('频控'));
});
