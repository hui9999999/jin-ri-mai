import {
  PLATFORM_LABELS,
  type AiAdviceReport,
  type AiVerdict,
  type EnrichedOffer,
  type PriceHealthReport,
  type ProductGroup,
} from './types.js';

export function generateLocalAdvice(
  group: ProductGroup,
  offers: EnrichedOffer[],
  health: PriceHealthReport
): AiAdviceReport {
  const now = new Date().toISOString();
  const id = `advice_local_${Date.now()}`;

  if (offers.length === 0) {
    return {
      id,
      groupId: group.id,
      verdict: 'wait',
      headline: '暂无可比报价，请先添加至少 1 个平台报价',
      recommendedOfferId: null,
      recommendedPlatform: null,
      summary: '录入京东、天猫或拼多多报价后，助手会自动核算券后到手价、换算单价与历史分位。',
      unitInsight: '尚未录入规格与数量信息。',
      pros: [],
      risks: ['当前缺少各渠道实付价格对比。'],
      checklist: ['通过顶部三平台搜索或粘贴链接录入报价'],
      source: 'local',
      modelName: '本地量化规则引擎',
      createdAt: now,
    };
  }

  const inStock = offers.filter((o) => o.inStock);
  const bestNet = inStock[0] ?? offers[0];
  const unitRanked = [...inStock]
    .filter((o) => o.breakdown.unitPrice !== null)
    .sort((a, b) => (a.breakdown.unitPrice as number) - (b.breakdown.unitPrice as number));
  const bestUnit = unitRanked[0] ?? null;

  let verdict: AiVerdict = 'wait';
  let headline = '';

  if (health.fakeDiscountDetected) {
    verdict = 'caution';
    headline = '警惕“先涨后降”套路，建议观望或再等真降价';
  } else if (health.targetReached) {
    verdict = 'buy';
    headline = `已达心理目标价，建议在${PLATFORM_LABELS[bestNet.platform]}入手（到手 ¥${bestNet.breakdown.netPrice}）`;
  } else if (health.percentile90d !== null && health.percentile90d <= 25) {
    verdict = 'buy';
    headline = `处于近90天低价区间（${health.percentile90d}% 分位），可直接入手`;
  } else if (health.percentile90d !== null && health.percentile90d >= 70) {
    verdict = 'wait';
    headline = `当前处于近90天偏高位（${health.percentile90d}% 分位），建议继续蹲守`;
  } else {
    verdict = 'wait';
    headline = '价格处于常态中位，距目标价或历史低价仍有空间';
  }

  const secondNet = inStock.length > 1 ? inStock[1] : null;
  const priceSpreadText = secondNet
    ? `${PLATFORM_LABELS[bestNet.platform]}（${bestNet.shopName}）到手 ¥${bestNet.breakdown.netPrice} 最低，比次低渠道便宜 ¥${(secondNet.breakdown.netPrice - bestNet.breakdown.netPrice).toFixed(2)}。`
    : `当前最优渠道为${PLATFORM_LABELS[bestNet.platform]}（${bestNet.shopName}），计入优惠后真实到手 ¥${bestNet.breakdown.netPrice}。`;

  const historyText =
    health.lowest90d !== null && health.currentLowest !== null
      ? `近90天最低为 ¥${health.lowest90d}，当前差价 ¥${(health.currentLowest - health.lowest90d).toFixed(2)}。`
      : '';

  let unitInsight = '各渠道按单件/整机核算，直接以真实到手价决策即可。';
  if (bestUnit && bestUnit.breakdown.unitPrice !== null && bestUnit.breakdown.unitLabel) {
    if (bestUnit.id !== bestNet.id) {
      unitInsight = `注意规格陷阱：虽然 ${PLATFORM_LABELS[bestNet.platform]} 标件到手总价更低（¥${bestNet.breakdown.netPrice}），但按规格换算后 ${PLATFORM_LABELS[bestUnit.platform]}（${bestUnit.skuLabel || `${bestUnit.specQty}${bestUnit.specUnit}`}）的单位成本更划算，仅 ${bestUnit.breakdown.unitPrice} ${bestUnit.breakdown.unitLabel}。`;
    } else {
      unitInsight = `单位成本最优：${PLATFORM_LABELS[bestUnit.platform]} 按「${bestUnit.specQty}${bestUnit.specUnit}」折算仅 ${bestUnit.breakdown.unitPrice} ${bestUnit.breakdown.unitLabel}，总价与单价双优。`;
    }
  }

  const pros: string[] = [];
  if (bestNet.breakdown.totalDiscount > 0) {
    pros.push(`累计叠加满减/券/补贴共省 ¥${bestNet.breakdown.totalDiscount.toFixed(2)}（约 ${Math.round(bestNet.breakdown.discountRate * 100)}% 折扣）`);
  }
  if (bestNet.isOfficial) {
    pros.push(`${bestNet.shopName} 为官方/自营渠道，售后与保修更有保障`);
  }
  if (health.targetReached && group.targetPrice) {
    pros.push(`当前价格 ¥${bestNet.breakdown.netPrice} 已低于你设定的目标价 ¥${group.targetPrice}`);
  }
  if (bestNet.breakdown.promoSteps.length > 0) {
    pros.push(`已启用促销公式自动核算：${bestNet.breakdown.promoSteps.map((s) => s.label).join(' + ')}`);
  }

  const risks: string[] = [];
  if (health.fakeDiscountDetected && health.fakeDiscountReason) {
    risks.push(health.fakeDiscountReason);
  }
  if (!bestNet.isOfficial) {
    risks.push(`${bestNet.shopName} 非官方自营店铺，下单前注意核对保修政策、发票与拆封退换规则`);
  }
  if (bestNet.breakdown.cashback > 0) {
    risks.push(`当前到手价包含了 ¥${bestNet.breakdown.cashback} 返现/返利，需确认到账门槛`);
  }
  if (group.reviewExcerpt.trim()) {
    risks.push(`已参考你摘录的评价要点（${group.reviewExcerpt.trim().slice(0, 40)}...），下单前注意核实对应品控或版本细节`);
  }

  const checklist = [
    `核对 ${PLATFORM_LABELS[bestNet.platform]} 商品页叠加优惠（店铺券、跨店每满减、国补资格）是否全部可用`,
    bestNet.isOfficial
      ? '确认是否支持 7-30 天价保（下单后可在顶部开启「价保监控」）'
      : '保留开箱视频，核对序列号与官方联保资格',
    group.targetPrice
      ? `如不急用，可维持 ¥${group.targetPrice} 目标价监控等待自动提醒`
      : '建议设置心理目标价，跌破时由助手自动推送提醒',
  ];

  return {
    id,
    groupId: group.id,
    verdict,
    headline,
    recommendedOfferId: bestNet.id,
    recommendedPlatform: bestNet.platform,
    summary: `${priceSpreadText} ${historyText}`.trim(),
    unitInsight,
    pros,
    risks,
    checklist,
    source: 'local',
    modelName: '本地量化规则引擎',
    createdAt: now,
  };
}

export function generateLocalChatReply(
  group: ProductGroup,
  offers: EnrichedOffer[],
  health: PriceHealthReport,
  question: string
): string {
  const q = question.trim();
  if (offers.length === 0) {
    return '目前还没有录入平台报价，建议先在上方搜索或添加至少 2 个平台报价后再针对价差追问。';
  }
  const inStock = offers.filter((o) => o.inStock);
  const best = inStock[0] ?? offers[0];
  const officialBest = inStock.find((o) => o.isOfficial) ?? null;

  if (/价差|值不值|自营|官方|第三方|拼多多/.test(q) && officialBest && officialBest.id !== best.id) {
    const gap = (officialBest.breakdown.netPrice - best.breakdown.netPrice).toFixed(2);
    return `当前最低渠道是 ${PLATFORM_LABELS[best.platform]}（¥${best.breakdown.netPrice}），官方/自营最低是 ${PLATFORM_LABELS[officialBest.platform]}（¥${officialBest.breakdown.netPrice}），价差为 ¥${gap}。如果这是高价值电子/家电产品且差价在 5%~8% 以内，自营在7天无理由、发票和价保退差上更省心；如果差价超过 10% 且第三方支持官方联保/百亿补贴正品险，选低价渠道更划算。`;
  }

  if (/历史|还会降|再等等|什么时候买|分位/.test(q)) {
    const p = health.percentile90d !== null ? `处于近90天 ${health.percentile90d}% 分位` : '暂无足够历史曲线';
    const low = health.allTimeLow !== null ? `，已知最低价为 ¥${health.allTimeLow}` : '';
    const fake = health.fakeDiscountDetected ? '；注意近期检测到“先涨后降”特征，大概率还有回调空间' : '';
    return `目前最低到手价 ¥${best.breakdown.netPrice}，${p}${low}${fake}。${group.targetPrice ? `距离你的目标价 ¥${group.targetPrice} ${health.targetReached ? '已经达标，可以入手' : `还差 ¥${health.gapToTarget}`}` : '建议设定心理目标价开启自动盯盘'}。`;
  }

  if (/单价|规格|划算|克重|买哪/.test(q)) {
    const unitSorted = [...inStock]
      .filter((o) => o.breakdown.unitPrice !== null)
      .sort((a, b) => (a.breakdown.unitPrice as number) - (b.breakdown.unitPrice as number));
    if (unitSorted.length > 0) {
      const u = unitSorted[0];
      return `按规格折算后最划算的是 ${PLATFORM_LABELS[u.platform]}（${u.skuLabel || `${u.specQty}${u.specUnit}`}），真实到手 ¥${u.breakdown.netPrice}，折合单位成本 ${u.breakdown.unitPrice} ${u.breakdown.unitLabel}。`;
    }
  }

  return `当前最优报价为 ${PLATFORM_LABELS[best.platform]}（${best.shopName}），真实到手 ¥${best.breakdown.netPrice}（标价 ¥${best.listPrice}，累计省 ¥${best.breakdown.totalDiscount}）。提示：你在设置中填入大模型 API URL 和 Key 并选择模型后，即可解锁针对评价细节与复杂凑单的深度智能问答。`;
}
