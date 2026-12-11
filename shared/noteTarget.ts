import type { GroupStatus } from './types';

export interface NoteTargetCandidate {
  id: string;
  name: string;
  category?: string;
  status?: GroupStatus;
}

export interface NoteTargetResolution {
  mode: 'bound' | 'matched' | 'unmatched';
  recommendedGroup: NoteTargetCandidate | null;
  suggestedNewGroupName: string;
}

const PROMO_NOISE_REGEX =
  /(?:^|\s)(?:国补|百亿补贴|京东自营|官方旗舰店|同款|比价|推荐)(?=\s|$)/gi;

const DOMAIN_RULES: Array<{ domain: string; pattern: RegExp }> = [
  {
    domain: 'watch',
    pattern: /血压手表|智能手表|儿童手表|运动手表|手表|手环|\bwatch\b|\bband\b/i,
  },
  {
    domain: 'bp_monitor',
    pattern: /上臂式血压计|腕式血压计|电子血压计|血压计|血压仪/i,
  },
  {
    domain: 'laptop',
    pattern:
      /笔记本|轻薄本|游戏本|全能本|办公本|台式机|主机|小新|拯救者|thinkbook|thinkpad|macbook|matebook|magicbook|vivobook|zenbook|a豆|锐龙|\b(?:8845h|7840h|8840h|13500h|14650hx|r7|i5|i7|i9)\b/i,
  },
  {
    domain: 'phone',
    pattern:
      /手机|智能手机|\biphone\b|\bipad\b(?![\s\S]*平板)|小米\s*\d{2}\b|redmi\s*k\d+|华为\s*mate\s*\d+|华为\s*pura|\bfind\s*x\d|\bvivo\s*x\d+/i,
  },
  {
    domain: 'tablet',
    pattern: /平板电脑|平板|\bipad\b|\bmatepad\b|\bpad\b/i,
  },
  {
    domain: 'earphone',
    pattern: /降噪耳机|蓝牙耳机|头戴式耳机|入耳式耳机|耳机|\bairpods\b|\bfreebuds\b|\bwh-1000|\bwf-1000/i,
  },
  {
    domain: 'monitor',
    pattern: /显示器|电竞屏|带鱼屏|4k显示器|miniled显示器/i,
  },
  {
    domain: 'keyboard',
    pattern: /机械键盘|客制化键盘|磁轴键盘|矮轴键盘|键盘/i,
  },
  {
    domain: 'mouse',
    pattern: /游戏鼠标|无线鼠标|人体工学鼠标|鼠标/i,
  },
  {
    domain: 'router',
    pattern: /路由器|wifi7|wifi6|mesh路由|万兆路由/i,
  },
  {
    domain: 'hairdryer',
    pattern: /高速吹风机|负离子吹风机|吹风机|电吹风|\bhd15\b|\bhd16\b/i,
  },
  {
    domain: 'vacuum',
    pattern: /扫拖机器人|扫地机器人|洗地机|吸尘器/i,
  },
  {
    domain: 'powerbank',
    pattern: /充电宝|移动电源|快充宝/i,
  },
  {
    domain: 'purifier',
    pattern: /空气净化器|新风机|除醛仪/i,
  },
  {
    domain: 'coffee',
    pattern: /咖啡机|意式浓缩机|全自动咖啡机|半自动咖啡机/i,
  },
  {
    domain: 'chair',
    pattern: /人体工学椅|电脑椅|办公椅|电竞椅/i,
  },
  {
    domain: 'toothbrush',
    pattern: /电动牙刷|声波牙刷|冲牙器/i,
  },
  {
    domain: 'airfryer',
    pattern: /空气炸锅|电烤箱|微蒸烤一体机/i,
  },
  {
    domain: 'pillow',
    pattern: /记忆棉枕头|护颈枕|乳胶枕|枕头/i,
  },
  {
    domain: 'camera',
    pattern: /微单相机|单反相机|运动相机|拍立得|相机|镜头/i,
  },
  {
    domain: 'storage',
    pattern: /固态硬盘|移动硬盘|内存条|\bssd\b|\bnvme\b|tiplus/i,
  },
  {
    domain: 'gpu',
    pattern: /显卡|独立显卡|\brtx\s*\d{4}|\brx\s*\d{4}/i,
  },
  {
    domain: 'food',
    pattern: /坚果|牛奶|零食|咖啡豆|茶叶|食用油|大米|食品生鲜/i,
  },
];

const BRAND_RULES: Array<{ brand: string; pattern: RegExp }> = [
  { brand: 'huawei', pattern: /华为|\bhuawei\b/i },
  { brand: 'xiaomi', pattern: /小米|红米|\bxiaomi\b|\bredmi\b/i },
  { brand: 'apple', pattern: /苹果|\bapple\b|\biphone\b|\bipad\b|\bmacbook\b|\bairpods\b/i },
  { brand: 'lenovo', pattern: /联想|小新|拯救者|\blenovo\b|\bthinkbook\b|\bthinkpad\b/i },
  { brand: 'asus', pattern: /华硕|a豆|天选|\basus\b|\brog\b/i },
  { brand: 'dell', pattern: /戴尔|\bdell\b|外星人|\balienware\b/i },
  { brand: 'hp', pattern: /惠普|暗影精灵|战66|\bhp\b/i },
  { brand: 'sony', pattern: /索尼|\bsony\b/i },
  { brand: 'dyson', pattern: /戴森|\bdyson\b/i },
  { brand: 'midea', pattern: /美的|\bmidea\b/i },
  { brand: 'haier', pattern: /海尔|\bhaier\b/i },
  { brand: 'gree', pattern: /格力|\bgree\b/i },
  { brand: 'samsung', pattern: /三星|\bsamsung\b/i },
  { brand: 'oppo', pattern: /\boppo\b|一加|\boneplus\b/i },
  { brand: 'vivo', pattern: /\bvivo\b|\biqoo\b/i },
  { brand: 'honor', pattern: /荣耀|\bhonor\b/i },
  { brand: 'garmin', pattern: /佳明|\bgarmin\b/i },
  { brand: 'zhitai', pattern: /致态|\bzhitai\b/i },
  { brand: 'logitech', pattern: /罗技|\blogitech\b/i },
  { brand: 'razer', pattern: /雷蛇|\brazer\b/i },
  { brand: 'omron', pattern: /欧姆龙|\bomron\b/i },
  { brand: 'yuwell', pattern: /鱼跃|\byuwell\b/i },
  { brand: 'laifen', pattern: /徕芬|\blaifen\b/i },
  { brand: 'roborock', pattern: /石头|\broborock\b/i },
  { brand: 'dreame', pattern: /追觅|\bdreame\b/i },
];

const COMPOUND_PRODUCT_NOUNS = [
  '血压手表',
  '智能手表',
  '儿童手表',
  '运动手表',
  '腕部血压记录仪',
  '上臂式血压计',
  '降噪耳机',
  '蓝牙耳机',
  '机械键盘',
  '轻薄本',
  '游戏本',
  '人体工学椅',
  '扫拖机器人',
  '洗地机',
  '空气净化器',
  '电动牙刷',
  '空气炸锅',
  '高速吹风机',
  '吹风机',
  '咖啡机',
  '充电宝',
  '显示器',
  '路由器',
  '固态硬盘',
  '记忆棉枕头',
];

const GENERIC_MODEL_TOKENS = new Set([
  'pro',
  'max',
  'plus',
  'ultra',
  'mini',
  'air',
  'lite',
  'se',
  'gt',
  '4k',
  '2k',
  '5g',
  'wifi',
  'wifi6',
  'wifi7',
  'ips',
  'oled',
  'miniled',
  'watch',
  'band',
  'matebook',
  'thinkbook',
  'thinkpad',
  'macbook',
  'airpods',
  'iphone',
  'ipad',
  'redmi',
  'huawei',
  'xiaomi',
  'apple',
  'lenovo',
  'asus',
  'dell',
  'sony',
  'dyson',
  'usb',
  'typec',
  'pd',
  'ai',
]);

function normalizeText(text: string): string {
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

function extractDomains(text: string): Set<string> {
  const result = new Set<string>();
  if (!text) return result;
  for (const rule of DOMAIN_RULES) {
    if (rule.pattern.test(text)) {
      result.add(rule.domain);
    }
  }
  // Avoid marking `手表` + `血压` as bp_monitor unless explicitly 血压计/血压仪
  if (result.has('watch') && result.has('bp_monitor') && !/血压计|血压仪/.test(text)) {
    result.delete('bp_monitor');
  }
  return result;
}

function extractBrands(text: string): Set<string> {
  const result = new Set<string>();
  if (!text) return result;
  for (const rule of BRAND_RULES) {
    if (rule.pattern.test(text)) {
      result.add(rule.brand);
    }
  }
  return result;
}

function extractDistinctiveModelTokens(text: string): Set<string> {
  const result = new Set<string>();
  if (!text) return result;
  const lower = text.toLowerCase();

  // Multi-word watch/device series like "watch d", "watch d2", "watch h1", "h1 e"
  const seriesMatches = lower.match(/\b(?:watch\s+[a-z0-9]{1,4}|[a-z]+\s+\d{1,3}[a-z]?)\b/g) ?? [];
  for (const m of seriesMatches) {
    const compact = m.replace(/\s+/g, ' ').trim();
    if (/^(202\d)$/.test(compact)) continue;
    if (!GENERIC_MODEL_TOKENS.has(compact)) {
      result.add(compact);
    }
  }

  // Alphanumeric tokens like d2, h1, hd15, tiplus7100, 8845h
  const tokens = lower.match(/[a-z0-9]{2,}/g) ?? [];
  for (const tok of tokens) {
    if (/^20[12]\d$/.test(tok)) continue; // years 2010-2029
    if (/^\d{1,3}(?:g|gb|t|tb|w|mah|ml|kg|hz|mm|cm)$/.test(tok)) continue; // generic specs
    if (/^\d{1,2}$/.test(tok)) continue; // bare 1-2 digit numbers
    if (GENERIC_MODEL_TOKENS.has(tok)) continue;
    // Require either digit+letter mix or >= 4 non-generic letters
    if ((/[a-z]/.test(tok) && /\d/.test(tok)) || /^[a-z]{4,}$/.test(tok)) {
      result.add(tok);
    }
  }

  // Single-letter model series paired with watch/brand context like "watch d" already captured above,
  // also capture standalone "d2" / "h1" already captured above.
  return result;
}

export function cleanKeywordForGroupName(keyword: string): string {
  let cleaned = String(keyword || '').trim();
  if (!cleaned) return '';
  cleaned = cleaned.replace(PROMO_NOISE_REGEX, ' ');
  cleaned = cleaned.replace(/\s+/g, ' ').trim();
  if (cleaned.length > 48) {
    cleaned = cleaned.slice(0, 48).trim();
  }
  return cleaned;
}

function cleanQuestionForGroupName(question: string): string {
  let cleaned = String(question || '').trim();
  if (!cleaned) return '';
  cleaned = cleaned
    .replace(
      /^(?:请问|麻烦|想给父母买个?|想给家里买个?|想给爸妈买个?|帮我推荐一下?|帮我看看|帮我分析|想买个?|我想买|预算\s*\d+(?:[~～-]\d+)?\s*元?(?:以内|左右|内)?(?:想买|买|选)?)/,
      ''
    )
    .replace(/[？?！!。，,：:；;（）()]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  cleaned = cleanKeywordForGroupName(cleaned);
  if (cleaned.length > 24) {
    cleaned = cleaned.slice(0, 24).trim();
  }
  return cleaned;
}

export function suggestNewGroupName(params: {
  suggestedKeywords?: string[];
  userQuestion?: string | null;
  sessionTitle?: string | null;
}): string {
  for (const kw of params.suggestedKeywords ?? []) {
    const cleaned = cleanKeywordForGroupName(kw);
    if (cleaned) return cleaned;
  }

  const title = (params.sessionTitle ?? '').trim();
  if (title && title !== '新对话') {
    const cleanedTitle = cleanQuestionForGroupName(title);
    if (cleanedTitle) return cleanedTitle;
  }

  const cleanedQuestion = cleanQuestionForGroupName(params.userQuestion ?? '');
  if (cleanedQuestion) return cleanedQuestion;

  return 'AI 选购备忘';
}

export function resolveNoteTarget(params: {
  boundGroupId?: string | null;
  groups: NoteTargetCandidate[];
  suggestedKeywords?: string[];
  userQuestion?: string | null;
  assistantContent?: string | null;
  sessionTitle?: string | null;
}): NoteTargetResolution {
  const suggestedNewGroupName = suggestNewGroupName({
    suggestedKeywords: params.suggestedKeywords,
    userQuestion: params.userQuestion,
    sessionTitle: params.sessionTitle,
  });

  const boundId = (params.boundGroupId ?? '').trim();
  if (boundId) {
    const boundGroup = params.groups.find((g) => g.id === boundId) ?? null;
    if (boundGroup) {
      return {
        mode: 'bound',
        recommendedGroup: boundGroup,
        suggestedNewGroupName,
      };
    }
  }

  const activeCandidates = params.groups.filter((g) => g.status !== 'archived');
  if (activeCandidates.length === 0) {
    return {
      mode: 'unmatched',
      recommendedGroup: null,
      suggestedNewGroupName,
    };
  }

  const cleanKeywords = (params.suggestedKeywords ?? [])
    .map((kw) => cleanKeywordForGroupName(kw))
    .filter(Boolean);

  const primaryParts = [
    ...cleanKeywords,
    (params.userQuestion ?? '').trim(),
    params.sessionTitle && params.sessionTitle.trim() !== '新对话'
      ? params.sessionTitle.trim()
      : '',
  ].filter(Boolean);

  const primaryText = primaryParts.join(' ');
  const domainSourceText =
    primaryText || (params.assistantContent ?? '').slice(0, 400);

  const convDomains = extractDomains(domainSourceText);
  const convBrands = extractBrands(primaryText || domainSourceText);
  const convModelTokens = extractDistinctiveModelTokens(primaryText || domainSourceText);
  const normKeywords = cleanKeywords.map((kw) => normalizeText(kw));
  const normQuestion = normalizeText(params.userQuestion ?? '');
  const normPrimary = normalizeText(primaryText || domainSourceText);

  let bestGroup: NoteTargetCandidate | null = null;
  let bestScore = 0;

  for (const group of activeCandidates) {
    const groupText = `${group.name} ${group.category || ''}`;
    const normGroupName = normalizeText(group.name);
    const groupDomains = extractDomains(groupText);
    const groupBrands = extractBrands(group.name);
    const groupModelTokens = extractDistinctiveModelTokens(group.name);

    // Domain conflict guard
    if (convDomains.size > 0 && groupDomains.size > 0) {
      let hasDomainOverlap = false;
      for (const d of convDomains) {
        if (groupDomains.has(d)) {
          hasDomainOverlap = true;
          break;
        }
      }
      if (!hasDomainOverlap) {
        continue;
      }
    }

    let score = 0;

    // Brand conflict guard
    if (groupBrands.size > 0 && convBrands.size > 0) {
      let sharesBrand = false;
      for (const b of groupBrands) {
        if (convBrands.has(b)) {
          sharesBrand = true;
          break;
        }
      }
      if (!sharesBrand) {
        score -= 60;
      }
    }

    // Exact / substring containment
    if (normGroupName.length >= 4) {
      const groupInConv =
        normKeywords.some((kw) => kw.includes(normGroupName)) ||
        (normQuestion.length > 0 && normQuestion.includes(normGroupName));
      const kwInGroup = normKeywords.some(
        (kw) => kw.length >= 4 && normGroupName.includes(kw)
      );
      if (groupInConv || kwInGroup) {
        score += 100;
      }
    }

    // Distinctive alphanumeric model token overlap
    let modelMatches = 0;
    for (const tok of groupModelTokens) {
      if (convModelTokens.has(tok)) {
        modelMatches++;
      }
    }
    score += modelMatches * 45;

    // Shared domain checks
    let sharesDomain = false;
    for (const d of convDomains) {
      if (groupDomains.has(d)) {
        sharesDomain = true;
        break;
      }
    }

    if (sharesDomain) {
      let sharesBrand = false;
      for (const b of groupBrands) {
        if (convBrands.has(b)) {
          sharesBrand = true;
          break;
        }
      }
      if (sharesBrand) {
        score += 35;
      }

      const normGroupText = normalizeText(groupText);
      const hasSharedCompoundNoun = COMPOUND_PRODUCT_NOUNS.some(
        (noun) => normPrimary.includes(noun) && normGroupText.includes(noun)
      );
      if (hasSharedCompoundNoun) {
        score += 30;
        if (groupBrands.size === 0) {
          score += 20;
        }
      }
    }

    if (score > bestScore) {
      bestScore = score;
      bestGroup = group;
    }
  }

  if (bestGroup && bestScore >= 45) {
    return {
      mode: 'matched',
      recommendedGroup: bestGroup,
      suggestedNewGroupName,
    };
  }

  return {
    mode: 'unmatched',
    recommendedGroup: null,
    suggestedNewGroupName,
  };
}
