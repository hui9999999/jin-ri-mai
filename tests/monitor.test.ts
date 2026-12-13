import test from 'node:test';
import assert from 'node:assert/strict';
import { PriceLedgerDB } from '../server/db.js';
import { applyCollectedOrders } from '../server/services/logisticsService.js';
import { checkGroupPrices } from '../server/services/monitor.js';
import { registerDesktopAlertListener } from '../server/services/notifier.js';
import type { AlertRecord } from '../shared/types.js';

test('checkGroupPrices via desktop hooks updates price, backfills imageUrl, and fires desktop notification without webhook', async () => {
  const db = new PriceLedgerDB(':memory:');
  const notified: AlertRecord[] = [];
  registerDesktopAlertListener((alert) => {
    notified.push(alert);
  });

  try {
    db.updateSettings({ webhookUrl: '', desktopNotifications: true });
    const group = db.createGroup({ name: '桌面巡检测试耳机', targetPrice: 500 });
    const offer = db.createOffer(
      group.id,
      {
        platform: 'jd',
        shopName: '京东自营',
        title: '降噪耳机测试版',
        url: 'https://item.jd.com/1000888999.html',
        listPrice: 599,
        source: 'desktop',
      },
      true
    );

    const res = await checkGroupPrices(db, group.id, {
      fetchDetail: async () => ({
        ok: true,
        price: 469,
        title: '降噪耳机测试版',
        imageUrl: 'https://img10.360buyimg.com/n1/headphone.jpg',
      }),
    });

    assert.equal(res.checkedCount, 1);
    assert.equal(res.updatedCount, 1);
    assert.equal(res.warnings.length, 0);
    assert.ok(res.alertsCreated.some((a) => a.type === 'target_reached'));

    const updatedOffer = db.getOfferById(offer.id);
    assert.equal(updatedOffer?.listPrice, 469);
    assert.equal(updatedOffer?.imageUrl, 'https://img10.360buyimg.com/n1/headphone.jpg');
    assert.ok(notified.some((a) => a.groupId === group.id && a.type === 'target_reached'));
  } finally {
    registerDesktopAlertListener(null);
    db.close();
  }
});

test('desktop alert listener is suppressed when desktopNotifications is false', async () => {
  const db = new PriceLedgerDB(':memory:');
  const notified: AlertRecord[] = [];
  registerDesktopAlertListener((alert) => {
    notified.push(alert);
  });

  try {
    db.updateSettings({ webhookUrl: '', desktopNotifications: false });
    const group = db.createGroup({ name: '静音提醒测试商品', targetPrice: 300 });
    db.createOffer(
      group.id,
      {
        platform: 'taobao',
        shopName: '天猫旗舰店',
        title: '静音商品',
        url: 'https://item.taobao.com/item.htm?id=123456789',
        listPrice: 350,
        source: 'desktop',
      },
      true
    );

    const res = await checkGroupPrices(db, group.id, {
      fetchDetail: async () => ({ ok: true, price: 280 }),
    });

    assert.equal(res.alertsCreated.length, 1);
    assert.equal(notified.length, 0);
  } finally {
    registerDesktopAlertListener(null);
    db.close();
  }
});

test('checkGroupPrices handles needsLogin gracefully without throwing', async () => {
  const db = new PriceLedgerDB(':memory:');
  try {
    const group = db.createGroup({ name: '未登录渠道测试' });
    db.createOffer(
      group.id,
      {
        platform: 'pdd',
        shopName: '拼多多商家',
        title: '拼多多测试商品',
        url: 'https://mobile.yangkeduo.com/goods.html?goods_id=987654321',
        listPrice: 199,
        source: 'desktop',
      },
      true
    );

    const res = await checkGroupPrices(db, group.id, {
      fetchDetail: async () => ({
        ok: false,
        needsLogin: true,
        error: '拼多多需登录后同步',
      }),
    });

    assert.equal(res.checkedCount, 1);
    assert.equal(res.updatedCount, 0);
    assert.equal(res.warnings.length, 1);
    assert.match(res.warnings[0], /需登录/);
  } finally {
    db.close();
  }
});

test('applyCollectedOrders matches purchased group, writes desktop source, and emits logistics_shipped alert', async () => {
  const db = new PriceLedgerDB(':memory:');
  const notified: AlertRecord[] = [];
  registerDesktopAlertListener((alert) => {
    notified.push(alert);
  });

  try {
    db.updateSettings({ webhookUrl: '', desktopNotifications: true });
    const group = db.createGroup({
      name: '米家高速吹风机 H501',
      status: 'purchased',
      purchasedPrice: 249,
      purchasedPlatform: 'jd',
    });
    db.createOffer(
      group.id,
      {
        platform: 'jd',
        shopName: '小米京东自营旗舰店',
        title: '米家小米高速吹风机 H501 礼盒装',
        url: 'https://item.jd.com/1000555111.html',
        listPrice: 249,
        source: 'desktop',
      },
      true
    );

    const syncRes = await applyCollectedOrders(db, 'jd', [
      {
        productTitle: '米家小米高速吹风机 H501 礼盒装',
        orderId: '288999000111',
        trackingNo: 'JDVA12345678901',
        statusText: '已发货，快件已从北京发出',
        orderUrl: 'https://details.jd.com/normal/item.action?orderid=288999000111',
        itemUrls: ['https://item.jd.com/1000555111.html'],
      },
    ]);

    assert.equal(syncRes.matchedCount, 1);
    assert.equal(syncRes.updatedGroups[0].trackingNo, 'JDVA12345678901');
    assert.ok(syncRes.alertsCreated.some((a) => a.type === 'logistics_shipped'));

    const saved = db.getShipmentByGroupId(group.id);
    assert.ok(saved);
    assert.equal(saved.source, 'desktop');
    assert.equal(saved.trackingNo, 'JDVA12345678901');
    assert.ok(notified.some((a) => a.type === 'logistics_shipped'));
  } finally {
    registerDesktopAlertListener(null);
    db.close();
  }
});
