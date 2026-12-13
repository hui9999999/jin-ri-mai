import { analyzePriceHistory } from '../../shared/analytics.js';
import { evaluatePriceProtection } from '../../shared/priceProtect.js';
import { calculateNetPrice, enrichAndRankOffers } from '../../shared/pricing.js';
import { PLATFORM_LABELS, type AlertRecord } from '../../shared/types.js';
import { fetchDirectUrlMetadata } from '../adapters/directUrl.js';
import type { PriceLedgerDB } from '../db.js';
import { syncGroupShipmentAndNotify } from './logisticsService.js';
import { notifyAlert } from './notifier.js';

export async function evaluatePriceAlerts(
  db: PriceLedgerDB,
  offerId: string,
  oldNetPrice: number,
  newNetPrice: number
): Promise<AlertRecord[]> {
  const offer = db.getOfferById(offerId);
  if (!offer || !offer.inStock) return [];
  const group = db.getGroupById(offer.groupId);
  if (!group) return [];

  const settings = db.getSettings();
  const created: AlertRecord[] = [];
  const platformName = PLATFORM_LABELS[offer.platform];

  // 1. Post-purchase price protection check
  const offers = enrichAndRankOffers(db.listOffersByGroup(group.id), 'netPrice');
  const protect = evaluatePriceProtection(group, offers);
  if (
    protect.active &&
    protect.claimableAmount !== null &&
    protect.claimableAmount > 0 &&
    !db.hasRecentAlert(group.id, 'price_protect_claim', 12)
  ) {
    const alert = db.createAlert({
      groupId: group.id,
      groupName: group.name,
      offerId: offer.id,
      platform: offer.platform,
      type: 'price_protect_claim',
      title: `可申请价保退差 ¥${protect.claimableAmount}：${group.name}`,
      message: `${platformName}（${offer.shopName || offer.title}）最新到手价 ¥${protect.bestMatchingNetPrice}，低于你的入手实付价 ¥${group.purchasedPrice}（价保还剩 ${protect.daysLeft ?? '-'} 天）`,
      oldPrice: group.purchasedPrice,
      newPrice: protect.bestMatchingNetPrice ?? newNetPrice,
    });
    created.push(alert);
    await notifyAlert(settings, alert);
  }

  // 2. Target price check (when still watching)
  if (
    group.status === 'watching' &&
    group.targetPrice !== null &&
    group.targetPrice > 0 &&
    newNetPrice <= group.targetPrice &&
    !db.hasRecentAlert(group.id, 'target_reached', 12)
  ) {
    const alert = db.createAlert({
      groupId: group.id,
      groupName: group.name,
      offerId: offer.id,
      platform: offer.platform,
      type: 'target_reached',
      title: `已达目标价：${group.name}`,
      message: `${platformName}（${offer.shopName || offer.title}）到手价 ¥${newNetPrice}，已低于目标价 ¥${group.targetPrice}`,
      oldPrice: oldNetPrice > 0 ? oldNetPrice : null,
      newPrice: newNetPrice,
    });
    created.push(alert);
    await notifyAlert(settings, alert);
  } else if (
    oldNetPrice > 0 &&
    newNetPrice < oldNetPrice &&
    ((oldNetPrice - newNetPrice) / oldNetPrice) * 100 >= settings.dropAlertPct &&
    !db.hasRecentAlert(group.id, 'price_drop', 6)
  ) {
    const dropPct = Math.round(((oldNetPrice - newNetPrice) / oldNetPrice) * 100);
    const alert = db.createAlert({
      groupId: group.id,
      groupName: group.name,
      offerId: offer.id,
      platform: offer.platform,
      type: 'price_drop',
      title: `降价 ${dropPct}%：${group.name}`,
      message: `${platformName}（${offer.shopName || offer.title}）到手价从 ¥${oldNetPrice} 降至 ¥${newNetPrice}`,
      oldPrice: oldNetPrice,
      newPrice: newNetPrice,
    });
    created.push(alert);
    await notifyAlert(settings, alert);
  }

  return created;
}

export async function checkGroupPrices(
  db: PriceLedgerDB,
  groupId: string
): Promise<{
  checkedCount: number;
  updatedCount: number;
  alertsCreated: AlertRecord[];
  warnings: string[];
}> {
  const group = db.getGroupById(groupId);
  if (!group) {
    return { checkedCount: 0, updatedCount: 0, alertsCreated: [], warnings: ['商品组不存在'] };
  }

  const offers = db.listOffersByGroup(groupId);
  const alertsCreated: AlertRecord[] = [];
  const warnings: string[] = [];
  let checkedCount = 0;
  let updatedCount = 0;

  for (const offer of offers) {
    checkedCount++;
    const now = new Date().toISOString();
    const oldNet = calculateNetPrice(offer).netPrice;

    if (offer.url && /^https?:\/\//i.test(offer.url)) {
      let fetchedPrice: number | undefined;
      let errMsg: string | undefined;

      const meta = await fetchDirectUrlMetadata(offer.url);
      if (meta.ok && meta.price && meta.price > 0) {
        fetchedPrice = meta.price;
      } else {
        errMsg =
          meta.error ||
          '直连抓取受限，可在加载浏览器扩展后点「立即巡检」或浏览商品页自动同步';
      }

      if (fetchedPrice && Math.abs(fetchedPrice - offer.listPrice) >= 0.01) {
        const res = db.updateOffer(
          offer.id,
          { listPrice: fetchedPrice, lastCheckedAt: now },
          true
        );
        updatedCount++;
        if (res) {
          const alts = await evaluatePriceAlerts(db, offer.id, res.oldNetPrice, res.newNetPrice);
          alertsCreated.push(...alts);
        }
      } else {
        db.updateOffer(offer.id, { lastCheckedAt: now }, false);
        if (errMsg) {
          warnings.push(`${PLATFORM_LABELS[offer.platform]}：${errMsg}`);
        }
        const alts = await evaluatePriceAlerts(db, offer.id, oldNet, oldNet);
        alertsCreated.push(...alts);
      }
    } else {
      db.updateOffer(offer.id, { lastCheckedAt: now }, false);
    }
  }

  const detail = db.getGroupDetail(groupId);
  if (detail) {
    const health = analyzePriceHistory(
      detail.snapshots,
      detail.health.currentLowest,
      group.targetPrice
    );
    if (
      health.fakeDiscountDetected &&
      health.fakeDiscountReason &&
      !db.hasRecentAlert(group.id, 'fake_discount', 24)
    ) {
      const bestOffer = detail.offers[0];
      if (bestOffer) {
        const alert = db.createAlert({
          groupId: group.id,
          groupName: group.name,
          offerId: bestOffer.id,
          platform: bestOffer.platform,
          type: 'fake_discount',
          title: `警惕“先涨后降”：${group.name}`,
          message: health.fakeDiscountReason,
          oldPrice: health.baselinePrice,
          newPrice: bestOffer.breakdown.netPrice,
        });
        alertsCreated.push(alert);
        await notifyAlert(db.getSettings(), alert);
      }
    }
  }

  return { checkedCount, updatedCount, alertsCreated, warnings };
}

export function startMonitorScheduler(db: PriceLedgerDB): () => void {
  let running = false;
  let stopped = false;
  let lastRunAt = Date.now();

  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      lastRunAt = Date.now();
      const groups = db.listGroupsRaw();
      for (const g of groups) {
        if (stopped) return;
        if (g.status === 'archived') continue;
        try {
          await checkGroupPrices(db, g.id);
        } catch {
          // Keep monitor loop resilient
        }
      }
      const activeShipments = db.listActiveShipments();
      for (const s of activeShipments) {
        if (stopped) return;
        try {
          await syncGroupShipmentAndNotify(db, s.groupId, {
            queryApi: Boolean(s.trackingNo),
          });
        } catch {
          // Keep logistics scheduler resilient
        }
      }
    } finally {
      running = false;
    }
  };

  // 每 60 秒检查一次是否到达巡检周期，这样调短巡检间隔（如从 1440 分改为 5 分）最多 1 分钟内生效，且不会重叠并发
  const timer = setInterval(() => {
    if (stopped || running) return;
    const intervalMs = Math.max(5, db.getSettings().checkIntervalMinutes) * 60_000;
    if (Date.now() - lastRunAt >= intervalMs) {
      void tick();
    }
  }, 60_000);
  timer.unref();

  return () => {
    stopped = true;
    clearInterval(timer);
  };
}
