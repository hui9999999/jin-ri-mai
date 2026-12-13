import test from 'node:test';
import assert from 'node:assert/strict';
import { buildOfferComparison } from '../shared/offerCompare.js';
import { enrichAndRankOffers } from '../shared/pricing.js';
import type { EnrichedOffer, PlatformOffer } from '../shared/types.js';

function makeOffer(overrides: Partial<PlatformOffer> = {}): PlatformOffer {
  const now = '2026-12-09T00:00:00.000Z';
  return {
    id: 'off_1',
    groupId: 'grp_1',
    platform: 'taobao',
    shopName: '测试店铺',
    title: '测试商品',
    url: 'https://item.taobao.com/item.htm?id=1001',
    canonicalKey: 'tb:1001',
    skuLabel: '标准版',
    specQty: 1,
    specUnit: '件',
    listPrice: 100,
    fullReduction: 0,
    coupon: 0,
    subsidy: 0,
    cashback: 0,
    shippingFee: 0,
    promoRules: {},
    isOfficial: false,
    inStock: true,
    source: 'manual',
    lastCheckedAt: now,
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function enrich(rawOffers: PlatformOffer[]): EnrichedOffer[] {
  return enrichAndRankOffers(rawOffers, 'netPrice');
}

test('buildOfferComparison returns null when fewer than 2 offers', () => {
  const res = buildOfferComparison({
    groupName: '小米充电宝',
    category: '数码家电',
    offers: enrich([makeOffer()]),
  });
  assert.equal(res, null);
});

test('powerbank comparison extracts capacity, cost per 10k mAh, wattage, features, and condition warnings', () => {
  const offers = enrich([
    makeOffer({
      id: 'off_tb',
      platform: 'taobao',
      shopName: '芯选数码体验馆',
      title: '小米自带线充电宝20000 22.5W自带线快充小巧便携移动电源刻字版',
      skuLabel: '20000mAh · 深灰色 22.5w 【官翻刻字版】',
      listPrice: 44.91,
      isOfficial: false,
    }),
    makeOffer({
      id: 'off_jd',
      platform: 'jd',
      shopName: '亦安拍拍二手设备专营店',
      title: '【3C认证】小米充电宝10000mAh口袋版自带线移动电源可上飞机高铁【二手99新】',
      skuLabel: '10000mAh · 口袋版 · 自带线',
      listPrice: 58,
      isOfficial: false,
    }),
  ]);

  const res = buildOfferComparison({
    groupName: '小米充电宝',
    category: '数码家电',
    offers,
  });

  assert.ok(res);
  assert.equal(res.domain, 'powerbank');
  assert.equal(res.domainLabel, '充电宝专项');
  assert.equal(res.isPureSameSpec, false);

  assert.equal(res.columns[0].conditionLabel, '官翻刻字版');
  assert.equal(res.columns[0].conditionTone, 'warn');
  assert.equal(res.columns[1].conditionLabel, '二手99新');
  assert.equal(res.columns[1].conditionTone, 'warn');
  assert.equal(res.columns[1].channelLabel, '二手渠道');

  const capBar = res.bars.find((b) => b.key === 'capacityMah');
  assert.ok(capBar);
  assert.equal(capBar.items[0].numericValue, 20000);
  assert.equal(capBar.items[0].ratio, 100);
  assert.equal(capBar.items[0].isBest, true);
  assert.equal(capBar.items[1].numericValue, 10000);
  assert.equal(capBar.items[1].ratio, 50);

  const costBar = res.bars.find((b) => b.key === 'pricePer10kMah');
  assert.ok(costBar);
  assert.equal(costBar.items[0].numericValue, 22.46);
  assert.equal(costBar.items[0].isBest, true);
  assert.equal(costBar.items[1].numericValue, 58);

  const wattBar = res.bars.find((b) => b.key === 'wattage');
  assert.ok(wattBar);
  assert.equal(wattBar.items[0].numericValue, 22.5);
  assert.equal(wattBar.items[1].numericValue, null);

  assert.ok(res.summaryLine.includes('22.46'));
  assert.ok(res.summaryLine.includes('官翻刻字版'));
  assert.ok(res.summaryLine.includes('二手99新'));
});

test('pure same-spec comparison sets isPureSameSpec and highlights lower price without noise', () => {
  const offers = enrich([
    makeOffer({
      id: 'off_jd',
      platform: 'jd',
      shopName: '京东自营官方店',
      title: 'AirPods Pro 2 USB-C 无线降噪耳机',
      skuLabel: 'USB-C版 白色',
      listPrice: 1499,
      coupon: 100,
      isOfficial: true,
    }),
    makeOffer({
      id: 'off_tb',
      platform: 'tmall',
      shopName: 'Apple 官方旗舰店',
      title: 'AirPods Pro 2 USB-C 无线降噪耳机',
      skuLabel: 'USB-C版 白色',
      listPrice: 1499,
      isOfficial: true,
    }),
  ]);

  const res = buildOfferComparison({
    groupName: 'AirPods Pro 2',
    category: '数码家电',
    offers,
  });

  assert.ok(res);
  assert.equal(res.isPureSameSpec, true);
  const priceBar = res.bars.find((b) => b.key === 'netPrice');
  assert.ok(priceBar);
  assert.equal(priceBar.items[0].numericValue, 1399);
  assert.equal(priceBar.items[0].isBest, true);
  assert.equal(priceBar.items[1].deltaText, '+¥100');
  assert.equal(
    res.specRows.some((r) => r.key === 'condition'),
    false
  );
});

test('laptop comparison detects laptop domain and extracts RAM, storage, and CPU', () => {
  const offers = enrich([
    makeOffer({
      id: 'off_1',
      platform: 'jd',
      shopName: '联想京东自营',
      title: '联想小新Pro 14 2024 锐龙7 8845H 16G+512G 轻薄本 国家补贴',
      skuLabel: '16G+512G',
      listPrice: 4499,
      isOfficial: true,
    }),
    makeOffer({
      id: 'off_2',
      platform: 'tmall',
      shopName: '联想官方旗舰店',
      title: '联想小新Pro 14 2024 锐龙7 8845H 32G+1T OLED 国家补贴',
      skuLabel: '32G+1T OLED',
      listPrice: 4999,
      isOfficial: true,
    }),
  ]);

  const res = buildOfferComparison({
    groupName: '联想小新Pro 14',
    category: '数码家电',
    offers,
  });

  assert.ok(res);
  assert.equal(res.domain, 'laptop');
  assert.equal(res.domainLabel, '电脑配置对比');

  const ramBar = res.bars.find((b) => b.key === 'ramGb');
  assert.ok(ramBar);
  assert.equal(ramBar.items[0].numericValue, 16);
  assert.equal(ramBar.items[1].numericValue, 32);
  assert.equal(ramBar.items[1].isBest, true);

  const ssdBar = res.bars.find((b) => b.key === 'storageGb');
  assert.ok(ssdBar);
  assert.equal(ssdBar.items[0].numericValue, 512);
  assert.equal(ssdBar.items[1].numericValue, 1024);
  assert.equal(ssdBar.items[1].displayText, '1TB');

  const cpuRow = res.specRows.find((r) => r.key === 'cpu');
  assert.ok(cpuRow);
  assert.match(cpuRow.cells[0].text, /锐龙/);
});

test('laptop comparison reads selected skuGroups dimensions and split storage/RAM labels', () => {
  const offers = enrich([
    makeOffer({
      id: 'off_jd',
      platform: 'jd',
      shopName: '京东自营',
      title: '机械革命无界 14X 16G+1T 80W AI9 H 365 国家补贴 轻薄本',
      skuLabel: '16G+1T · 80W · AI9 H 365',
      listPrice: 5099.15,
      isOfficial: true,
    }),
    makeOffer({
      id: 'off_tm',
      platform: 'tmall',
      shopName: '品牌旗舰机械革命',
      title: '机械革命无界14S 国家补贴轻薄笔记本电脑',
      skuLabel: '锐龙R7',
      skuGroups: [
        {
          name: '硬盘容量',
          options: [
            { value: '512GB 固态硬盘', selected: true },
            { value: '1TB 固态硬盘', selected: false },
          ],
        },
        {
          name: '内存容量',
          options: [
            { value: '24GB', selected: true },
            { value: '16GB', selected: false },
          ],
        },
        {
          name: '颜色分类',
          options: [
            {
              value: '无界14S 银色+R7 H 255+集成显卡+1920x1200像素+60Hz+14英寸',
              selected: true,
            },
          ],
        },
      ],
      listPrice: 5399,
      isOfficial: true,
    }),
  ]);

  const res = buildOfferComparison({
    groupName: '机械革命无界 14X',
    category: '数码家电',
    offers,
  });

  assert.ok(res);
  assert.equal(res.domain, 'laptop');

  const memRow = res.specRows.find((r) => r.key === 'memory');
  assert.ok(memRow);
  assert.equal(memRow.cells[0].text, '16GB + 1TB');
  assert.equal(memRow.cells[1].text, '24GB + 512GB');

  const cpuRow = res.specRows.find((r) => r.key === 'cpu');
  assert.ok(cpuRow);
  assert.equal(cpuRow.cells[0].text, 'AI9 H 365');
  assert.equal(cpuRow.cells[1].text, 'R7 H 255');

  const modelRow = res.specRows.find((r) => r.key === 'model');
  assert.ok(modelRow);
  assert.equal(modelRow.cells[1].text, '24G+512GB · R7 H 255');

  // Split SKU string without skuGroups also parses RAM + SSD
  const splitOnly = buildOfferComparison({
    groupName: '无界14',
    offers: enrich([
      makeOffer({
        id: 'off_a',
        title: '无界14 轻薄本',
        skuLabel: '16G+1T',
        listPrice: 4000,
      }),
      makeOffer({
        id: 'off_b',
        title: '无界14 轻薄本',
        skuLabel: '无界14S · 512GB 固态硬盘 · 24GB · 官方标配',
        listPrice: 4200,
      }),
    ]),
  });
  assert.ok(splitOnly);
  const splitMem = splitOnly.specRows.find((r) => r.key === 'memory');
  assert.equal(splitMem?.cells[1].text, '24GB + 512GB');
});
