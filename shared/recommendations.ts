import type {
  ProductGroup,
  SearchHistoryEntry,
  SearchRecommendation,
} from './types.js';

interface RecommendationCluster {
  id: string;
  triggers: RegExp;
  category: string;
  candidates: Array<{ keyword: string; tag: string; defaultReason: string }>;
}

const CLUSTERS: RecommendationCluster[] = [
  {
    id: 'laptop',
    triggers: /电脑|笔记本|轻薄本|游戏本|华硕|联想|小新|thinkbook|macbook|matebook|惠普|戴尔/i,
    category: '数码电脑',
    candidates: [
      { keyword: 'ThinkBook 14+ 2026', tag: '同级竞品', defaultReason: '轻薄本高性价比对标机型' },
      { keyword: '联想小新 Pro 14', tag: '热门对比', defaultReason: '同价位学生/办公主流选择' },
      { keyword: '机械革命无界 14X', tag: '性价比', defaultReason: '高功耗释放与扩展性对比' },
      { keyword: 'MacBook Air M4', tag: '生态备选', defaultReason: '长续航轻薄本参考标杆' },
    ],
  },
  {
    id: 'audio',
    triggers: /耳机|airpods|sony|xm5|降噪|蓝牙耳机|头戴/i,
    category: '数码影音',
    candidates: [
      { keyword: '华为 FreeBuds Pro 4', tag: '同级竞品', defaultReason: '旗舰 TWS 降噪与通话对比' },
      { keyword: 'Bose QuietComfort Ultra', tag: '旗舰降噪', defaultReason: '同档主动降噪耳机比价' },
      { keyword: '小米 Buds 5 Pro', tag: '性价比', defaultReason: '平价降噪替代方案' },
      { keyword: '漫步者 Lolli Pro3', tag: '百元好价', defaultReason: '高性价比日常备选' },
    ],
  },
  {
    id: 'care',
    triggers: /吹风机|戴森|dyson|hd15|个护|徕芬/i,
    category: '个护家电',
    candidates: [
      { keyword: '徕芬 SE 高速吹风机', tag: '平替对比', defaultReason: '高速吹风机核心性价比平替' },
      { keyword: '松下纳米水离子吹风机', tag: '护发竞品', defaultReason: '同价位护发吹风机对照' },
      { keyword: '追觅韶光吹风机', tag: '热门备选', defaultReason: '常有百亿补贴与国补叠加' },
    ],
  },
  {
    id: 'home',
    triggers: /空气净化器|小米|米家|净化器|滤芯|智能家居|扫地机/i,
    category: '智能家居',
    candidates: [
      { keyword: '米家空气净化器4 Pro 滤芯', tag: '配套耗材', defaultReason: '已购净化器日常替换耗材囤货' },
      { keyword: '352 X86C 空气净化器', tag: '除醛竞品', defaultReason: '大空间除醛性能对比' },
      { keyword: '石头 P20 Pro 扫地机器人', tag: '国补热门', defaultReason: '智能家居国补 15%-20% 热门' },
    ],
  },
  {
    id: 'snack',
    triggers: /坚果|零食|三只松鼠|沃隆|食品|牛奶|咖啡|抽纸/i,
    category: '食品日百',
    candidates: [
      { keyword: '沃隆每日坚果 750g', tag: '克重比价', defaultReason: '同品类按 100g 单位成本横评' },
      { keyword: '良品铺子每日坚果 750g', tag: '同级竞品', defaultReason: '礼盒装优惠券与满减对比' },
      { keyword: '维达超韧抽纸 24包', tag: '日百刚需', defaultReason: '适合按单包/每抽折算囤货价' },
    ],
  },
  {
    id: 'phone',
    triggers: /手机|iphone|小米15|mate|vivo|oppo|红米/i,
    category: '手机通讯',
    candidates: [
      { keyword: 'iPhone 16 Pro 256G', tag: '百亿补贴', defaultReason: '三平台补贴差价高频波动款' },
      { keyword: '小米 15 16+512', tag: '安卓旗舰', defaultReason: '小屏旗舰叠加国补对比' },
      { keyword: '华为 Mate 70', tag: '热门旗舰', defaultReason: '多渠道放货与优惠跟踪' },
    ],
  },
  {
    id: 'peripheral',
    triggers: /鼠标|键盘|显示器|罗技|外设|ssd|固态/i,
    category: '外设硬件',
    candidates: [
      { keyword: '罗技 MX Master 3S', tag: '办公外设', defaultReason: '办公无线鼠标经典比价款' },
      { keyword: '致态 TiPlus7100 2TB', tag: '装机升级', defaultReason: '笔记本扩容高频比价固态硬盘' },
      { keyword: '红米 27寸 4K 显示器', tag: '桌面搭配', defaultReason: '电脑外接高性价比 4K 屏' },
    ],
  },
];

const FALLBACK_PICKS: Array<{ keyword: string; tag: string; reason: string; category: string }> = [
  { keyword: 'AirPods Pro 2', tag: '热门比价', reason: '拼多多/京东自营价差常超 100 元', category: '数码影音' },
  { keyword: '联想小新 Pro 14', tag: '国补热门', reason: '支持叠加 15%-20% 政府补贴', category: '数码电脑' },
  { keyword: '小米空气净化器 4 Pro', tag: '家居刚需', reason: '适合盯盘国补与换季促销价', category: '智能家居' },
  { keyword: '维达抽纸 24包', tag: '日百囤货', reason: '自动按每包单价识别真低价', category: '食品日百' },
];

/**
 * Generate personalized product search recommendations based on the user's
 * recent search history and tracked/purchased watchlist groups.
 */
export function buildSearchRecommendations(
  history: SearchHistoryEntry[],
  groups: ProductGroup[],
  limit = 8
): SearchRecommendation[] {
  const searchedSet = new Set(
    history.map((h) => h.keyword.trim().toLowerCase()).filter(Boolean)
  );
  const groupNames = groups.map((g) => g.name.trim().toLowerCase());

  const scored = new Map<
    string,
    SearchRecommendation & { score: number }
  >();

  const pushCandidate = (
    item: SearchRecommendation,
    score: number
  ) => {
    const key = item.keyword.toLowerCase();
    if (searchedSet.has(key)) return;
    const existing = scored.get(key);
    if (!existing || score > existing.score) {
      scored.set(key, { ...item, score });
    }
  };

  // Signal 1: Recent search history (highest weight for most recent search!)
  history.slice(0, 8).forEach((entry, idx) => {
    const recencyWeight = Math.max(20, 100 - idx * 12);
    for (const cluster of CLUSTERS) {
      if (cluster.triggers.test(entry.keyword)) {
        cluster.candidates.forEach((c, cIdx) => {
          pushCandidate(
            {
              keyword: c.keyword,
              tag: c.tag,
              category: cluster.category,
              reason: `基于你搜过的「${entry.keyword}」· ${c.defaultReason}`,
            },
            recencyWeight - cIdx * 3
          );
        });
      }
    }
  });

  // Signal 2: Watchlist groups & purchased items (complementary & alternatives)
  groups.forEach((group, idx) => {
    const baseWeight = group.status === 'purchased' ? 68 : 60 - Math.min(20, idx * 2);
    const haystack = `${group.name} ${group.category} ${group.specSummary}`;
    for (const cluster of CLUSTERS) {
      if (cluster.triggers.test(haystack)) {
        cluster.candidates.forEach((c, cIdx) => {
          if (groupNames.some((gn) => gn.includes(c.keyword.toLowerCase()))) return;
          pushCandidate(
            {
              keyword: c.keyword,
              tag: group.status === 'purchased' ? '已买延伸' : c.tag,
              category: cluster.category,
              reason: `结合关注商品「${group.name.slice(0, 14)}」推荐`,
            },
            baseWeight - cIdx * 4
          );
        });
      }
    }
  });

  const ranked = Array.from(scored.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _s, ...rest }) => rest);

  // Pad with curated defaults if fewer than limit
  for (const fb of FALLBACK_PICKS) {
    if (ranked.length >= limit) break;
    const k = fb.keyword.toLowerCase();
    if (!searchedSet.has(k) && !ranked.some((r) => r.keyword.toLowerCase() === k)) {
      ranked.push(fb);
    }
  }

  return ranked.slice(0, limit);
}
