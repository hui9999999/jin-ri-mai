export interface SmzdmGuideHint {
  title: string;
  priceText: string;
  mall: string;
}

function formatSmzdmHintBlock(smzdmHints?: SmzdmGuideHint[]): string {
  if (!smzdmHints || smzdmHints.length === 0) return '';
  const lines = smzdmHints.slice(0, 3).map(
    (d) => `- ${d.mall ? `[${d.mall}] ` : ''}${d.title}${d.priceText ? `（${d.priceText}）` : ''}`
  );
  return `\n\n**近期全网好价爆料参考：**\n${lines.join('\n')}`;
}

/**
 * Deterministic local buying & configuration advisor used when no external LLM
 * API Key is configured (or as a resilient fallback).
 */
export function generateLocalBuyingGuide(
  question: string,
  contextGroupName?: string,
  smzdmHints?: SmzdmGuideHint[]
): { reply: string; thinking: string; suggestedKeywords: string[] } {
  const q = `${question} ${contextGroupName ?? ''}`.trim();
  const budgetMatch = q.match(/(\d{2,5})\s*(?:元|块|左右|以内|内|以下)/);
  const budgetStr = budgetMatch ? `${budgetMatch[1]} 元` : '未限定具体金额';
  const smzdmSummary =
    smzdmHints && smzdmHints.length > 0
      ? `已抓到 ${smzdmHints.length} 条近期好价参考（例如：${smzdmHints[0].title} ${smzdmHints[0].priceText || ''}），可用来校验渠道合理价位。`
      : '暂无外部实时爆料匹配，先基于主流电商规格阶梯和补贴政策做横向推演。';
  const hintBlock = formatSmzdmHintBlock(smzdmHints);

  if (/笔记本|电脑|轻薄本|游戏本|华硕|a豆|联想|小新|thinkbook|macbook/i.test(q)) {
    const thinking = [
      `1. 拆解用户需求：识别为【笔记本/电脑选购】，目标预算 ${budgetStr}${contextGroupName ? `，关联当前比价组「${contextGroupName}」` : ''}。`,
      `2. 关键配置权衡：2025-2026 主流轻薄本多为板载 LPDDR5x 内存（不可后期加装），16G 与 32G 差价仅 300~500 元，AI/多任务场景下 32G 生命周期明显更长，优先级最高。`,
      `3. 平台与补贴核对：${smzdmSummary}同型号不同配置（如酷睿5 vs AI9、16G vs 32G）价差极大，必须按精准配置词拆开三平台比价，再叠加 15%~20% 国家补贴筛选。`,
    ].join('\n');
    return {
      thinking,
      reply: [
        '给你一套**笔记本选购与配置避坑建议**：',
        '1. **内存与硬盘（最关键）**：目前轻薄本大多板载不可升级内存，**务必直接选 32G + 1TB**（16G 仅够纯文档，多开网页/AI 工具会明显吃紧；差价通常仅 300~500 元）。',
        '2. **用途与芯片**：日常办公/学习优先选标压锐龙（如 R7 H260 / R7 8845H）或酷睿 Ultra 200 系列，能效和核显都强；若需剪辑/3D/大型游戏，再看带独显（RTX 4060 起步）的游戏本。',
        '3. **屏幕与国补**：优先 `2.5K / 2.8K 120Hz` 高刷屏；京东/天猫当前叠加 15%~20% 国家补贴后，4000~5500 元就能拿下主力 32G 轻薄本。',
        '你可以点击下方型号直接在三平台比价：',
      ].join('\n') + hintBlock,
      suggestedKeywords: ['华硕a豆14 Air 32G', 'ThinkBook 14+ 32G', '联想小新 Pro 14 32G'],
    };
  }

  if (/充电宝|移动电源|毫安|快充|自带线/i.test(q)) {
    const thinking = [
      `1. 拆解用户需求：识别为【充电宝/移动电源】，预算 ${budgetStr}，核心决策点在合规认证、容量重量比与快充协议。`,
      `2. 排除风险配置：航司对额定能量 >100Wh 及无 3C 认证标识严格拦截，必须优先锁定「3C 认证」且合规容量款；自带线设计适合通勤减负，充笔记本需看 65W+ PD 档位。`,
      `3. 渠道价差判断：${smzdmSummary}拼多多与淘宝第三方店铺同款常出现无线版本/旧版混搜，需用精准容量+功率词去三平台筛同款。`,
    ].join('\n');
    return {
      thinking,
      reply: [
        '给你一套**充电宝选配建议**：',
        '1. **合规与安全（必看）**：认准详情页明确标注 **3C 认证（CCC）** 且标注额定能量 ≤100Wh，才能正常上飞机/高铁。',
        '2. **容量怎么选**：日常通勤/轻便放包选 **10000mAh**（约 200g）；出差或重度使用选 **20000mAh**（但重约 350~450g）。',
        '3. **功率与线材**：手机日常选 `22.5W~30W` 自带双线最省事；如果要给笔记本电脑应急补电，务必选 **65W 及以上 PD 快充**。',
        '推荐你直接对比这几款高性价比型号：',
      ].join('\n') + hintBlock,
      suggestedKeywords: ['小米自带线充电宝 20000', '酷态科 10号 充电宝', '安克 3C认证 充电宝'],
    };
  }

  if (/耳机|airpods|降噪|索尼|sony|xm5|buds|漫步者/i.test(q)) {
    const thinking = [
      `1. 拆解用户需求：识别为【降噪耳机】，预算 ${budgetStr}，重点考虑佩戴形态（入耳 vs 头戴）与手机系统生态协同。`,
      `2. 型号梯度对比：苹果生态内 AirPods Pro 2 延迟和空间音频不可替代；安卓生态 1000~1500 元档 FreeBuds Pro 4 / Buds 5 Pro 性价比最高；头戴降噪看 WH-1000XM5。`,
      `3. 渠道风险提示：${smzdmSummary}拼多多百亿补贴与京东自营常有 100~300 元价差，建议两平台都入组盯盘并核对序列号。`,
    ].join('\n');
    return {
      thinking,
      reply: [
        '给你一套**耳机形态与型号选配建议**：',
        '1. **形态怎么选**：通勤便携优先真无线入耳式（TWS）；长时间办公室/图书馆学习且不戴眼镜，头戴式降噪更舒适且续航翻倍。',
        '2. **生态匹配**：iPhone/Mac 用户优先 `AirPods Pro 2`（切换与通话最稳）；安卓/多设备用户重点对比 `华为 FreeBuds Pro 4` 或 `小米 Buds 5 Pro`。',
        '3. **渠道差价**：拼多多百亿补贴与京东自营常差 100~300 元，注意核对收货开箱验序列号。',
      ].join('\n') + hintBlock,
      suggestedKeywords: ['AirPods Pro 2', '华为 FreeBuds Pro 4', 'Sony WH-1000XM5'],
    };
  }

  if (/吹风机|戴森|dyson|徕芬|松下/i.test(q)) {
    const thinking = [
      `1. 拆解用户需求：识别为【高速吹风机】，预算 ${budgetStr}。`,
      `2. 边际收益分析：11 万转高速无刷电机 + NTC 温控技术已充分下放至 300~500 元价位，高端款核心溢价在防飞翘风嘴套件、礼品包装和品牌溢价。`,
      `3. 比价策略：${smzdmSummary}可直接同时对比平替爆款（徕芬 SE/LF03）与高端款（戴森 HD15）的券后价。`,
    ].join('\n');
    return {
      thinking,
      reply: [
        '给你一套**高速吹风机选购建议**：',
        '1. **核心配置看电机与温控**：现在 11 万转高速无刷电机+NTC 恒温已是标配，日常干发体验 300~500 元档已非常成熟。',
        '2. **预算怎么分配**：追求礼盒质感、防飞翘风嘴与品牌售后可选 **戴森 HD15**；看重实用性价比直接选 **徕芬 SE / LF03** 或 **松下水离子**，能省下近 2000 元。',
      ].join('\n') + hintBlock,
      suggestedKeywords: ['徕芬 SE 高速吹风机', '戴森 HD15 吹风机', '松下高速吹风机'],
    };
  }

  if (/手机|iphone|小米|华为|mate|vivo|oppo|红米/i.test(q)) {
    const thinking = [
      `1. 拆解用户需求：识别为【智能手机选购】，预算 ${budgetStr}。`,
      `2. 存储防坑：系统固件与社交缓存逐年膨胀，128G 长期使用体验较差，首选 256G 起步或 512G 主流档位。`,
      `3. 补贴与平台：${smzdmSummary}国补及百亿补贴对 3000~6000 元档影响较大，需按具体容量后缀检索三平台最低到手价。`,
    ].join('\n');
    return {
      thinking,
      reply: [
        '给你一套**手机型号与存储选配建议**：',
        '1. **存储容量**：打算用 3 年以上建议 **256G 起步，主流直接选 512G**；128G 微信+系统一年后极易爆满。',
        '2. **预算区间**：2000~3000 元看中端性能性价比（红米/iQOO/一加 Ace）；4000~5500 元看小屏或影像旗舰（叠加国补立减 500 元）；苹果建议优先比拼多多百亿补贴与京东自营价格。',
      ].join('\n') + hintBlock,
      suggestedKeywords: ['iPhone 16 Pro 256G', '小米 15 512G', '红米 K80'],
    };
  }

  if (/净化器|除甲醛|滤芯|家居|扫地机/i.test(q)) {
    const thinking = [
      `1. 拆解用户需求：识别为【家电/空气净化】，预算 ${budgetStr}。`,
      `2. 隐性成本计算：大家电除整机购置成本外，每年滤芯/耗材替换费用占总持有成本 30%+，需要与整机国补 15%~20% 优惠一并考虑。`,
      `3. 渠道锚点：${smzdmSummary}`,
    ].join('\n');
    return {
      thinking,
      reply: [
        '给你一套**空气净化器 / 家电选购建议**：',
        '1. **核心看参数与后期成本**：重点看 **颗粒物 CADR、甲醛 CADR（新装修必备）** 以及 **单个替换滤芯价格**，别只看整机低价。',
        '2. **补贴利用**：这类大家电大多支持 15%~20% 国家补贴，下单前先在试算公式里勾选国补算净价。',
      ].join('\n') + hintBlock,
      suggestedKeywords: ['小米空气净化器 4 Pro', '352 X86C 空气净化器', '石头 P20 Pro'],
    };
  }

  return {
    thinking: [
      `1. 分析问题范围：当前问题「${question.slice(0, 40)}」尚未指明具体品类或规格瓶颈。`,
      `2. 补充检索：${smzdmSummary}`,
      `3. 制定引导方案：引导用户给出品类/预算/纠结配置，同时提供几款高热度同款供直接试搜。`,
    ].join('\n'),
    reply: [
      '我可以帮你决定**“买什么型号”**和**“选什么配置最值”**！你可以直接告诉我：',
      '1. **想买的品类与核心用途**（例如：学生写代码/剪辑用电脑、出差用充电宝、新房除甲醛净化器）',
      '2. **你的预算范围**（例如：4000~5000 元、100 元以内）',
      '3. **纠结的配置问题**（例如：16G 还是 32G？10000mAh 还是 20000mAh？）',
      '提示：在右上角「设置」填入你自己的大模型 API URL 和 Key 后，还能获得基于全网最新型号的深度定制推荐。先给你几个高频比价热门款参考：',
    ].join('\n') + hintBlock,
    suggestedKeywords: ['华硕a豆14 Air 32G', '小米自带线充电宝 20000', 'AirPods Pro 2'],
  };
}
