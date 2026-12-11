import test from 'node:test';
import assert from 'node:assert/strict';
import { filterAndEnrichSearchItems } from '../shared/searchFilter.js';

test('filterAndEnrichSearchItems filters accessories and outlier low prices when searching main product', () => {
  const items = filterAndEnrichSearchItems('AirPods Pro 2', [
    {
      id: '1',
      platform: 'jd',
      title: 'Apple AirPods Pro 2 无线蓝牙耳机 USB-C',
      price: 1499,
      shopName: 'Apple自营',
      url: 'https://item.jd.com/1.html',
      imageUrl: '',
      tags: [],
      isOfficial: true,
    },
    {
      id: '2',
      platform: 'taobao',
      title: '适用AirPods Pro 2代硅胶保护壳防摔耳机套',
      price: 19.9,
      shopName: '配件店',
      url: 'https://item.taobao.com/item.htm?id=2',
      imageUrl: '',
      tags: [],
      isOfficial: false,
    },
    {
      id: '3',
      platform: 'pdd',
      title: 'Apple AirPods Pro 2 国行正品',
      price: 1349,
      shopName: '百亿补贴',
      url: 'https://mobile.yangkeduo.com/goods.html?goods_id=3',
      imageUrl: '',
      tags: ['百亿补贴'],
      isOfficial: false,
    },
    {
      id: '4',
      platform: 'taobao',
      title: 'AirPods Pro 2 专拍补差价链接',
      price: 10,
      shopName: '某店',
      url: 'https://item.taobao.com/item.htm?id=4',
      imageUrl: '',
      tags: [],
      isOfficial: false,
    },
  ]);

  assert.equal(items[0].isAccessory, false);
  assert.equal(items[1].isAccessory, true);
  assert.equal(items[2].isAccessory, false);
  assert.equal(items[3].isAccessory, true);
});

test('filterAndEnrichSearchItems keeps accessories when user explicitly searches for them', () => {
  const items = filterAndEnrichSearchItems('AirPods Pro 2 保护壳', [
    {
      id: '2',
      platform: 'taobao',
      title: '适用AirPods Pro 2代硅胶保护壳',
      price: 29.9,
      shopName: '配件店',
      url: 'https://item.taobao.com/item.htm?id=2',
      imageUrl: '',
      tags: [],
      isOfficial: false,
    },
  ]);
  assert.equal(items[0].isAccessory, false);
});
