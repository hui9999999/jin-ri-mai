import type {
  OfferSkuGroup,
  OfferSkuOption,
  Platform,
  PlatformOffer,
} from './types.js';

export function extractUrlSkuId(url?: string | null): string | null {
  if (!url) return null;
  const m = String(url).match(/[?&](?:skuId|skuid|sku_id)=(\d{5,})/i);
  return m ? m[1] : null;
}

export function isGenericSkuLabel(label?: string | null): boolean {
  const clean = (label || '').trim();
  if (!clean) return true;
  return /^(?:标准版|默认|默认规格|通用|均码|官方标配|标配|单品|无)$/.test(clean);
}

export function normalizeSkuCompact(label?: string | null): string {
  return (label || '')
    .toLowerCase()
    .replace(/[\s·•/|,+，、；;【】[\]()（）]+/g, '')
    .trim();
}

export function normalizeSkuTokens(label?: string | null): string[] {
  const parts = (label || '')
    .split(/[·•/|,+，、；;]+/)
    .map((p) =>
      p
        .toLowerCase()
        .replace(/[\s【】[\]()（）]+/g, '')
        .trim()
    )
    .filter(Boolean);
  return Array.from(new Set(parts)).sort();
}

export function isSameSku(
  existing: { url?: string; skuLabel?: string },
  incoming: { url?: string; skuLabel?: string }
): boolean {
  const exSkuId = extractUrlSkuId(existing.url);
  const inSkuId = extractUrlSkuId(incoming.url);
  if (exSkuId && inSkuId) {
    return exSkuId === inSkuId;
  }

  if (isGenericSkuLabel(existing.skuLabel) || isGenericSkuLabel(incoming.skuLabel)) {
    return false;
  }

  const exCompact = normalizeSkuCompact(existing.skuLabel);
  const inCompact = normalizeSkuCompact(incoming.skuLabel);
  if (exCompact && inCompact && exCompact === inCompact) {
    return true;
  }

  const exTokens = normalizeSkuTokens(existing.skuLabel);
  const inTokens = normalizeSkuTokens(incoming.skuLabel);
  if (exTokens.length > 0 && exTokens.length === inTokens.length) {
    return exTokens.every((t, idx) => t === inTokens[idx]);
  }

  return false;
}

export function pageHasMultipleSkus(
  skuGroups?: OfferSkuGroup[],
  skuOptions?: OfferSkuOption[]
): boolean {
  if (Array.isArray(skuGroups) && skuGroups.length > 0) {
    if (skuGroups.length > 1) return true;
    if (skuGroups.some((g) => Array.isArray(g.options) && g.options.length > 1)) {
      return true;
    }
  }
  if (Array.isArray(skuOptions) && skuOptions.length > 1) {
    return true;
  }
  return false;
}

export type PassiveSkuMatchDecision =
  | { status: 'untracked' }
  | { status: 'matched'; offer: PlatformOffer }
  | {
      status: 'sku_mismatch';
      primaryOffer: PlatformOffer;
      trackedSkuLabel: string;
      incomingSkuLabel: string;
    }
  | {
      status: 'sku_unbound';
      primaryOffer: PlatformOffer;
      incomingSkuLabel: string;
    }
  | {
      status: 'sku_unselected';
      primaryOffer: PlatformOffer;
      trackedSkuLabel: string;
    };

export function evaluatePassiveSkuMatch(
  candidates: PlatformOffer[],
  incoming: {
    platform: Platform;
    url: string;
    skuLabel?: string;
    skuGroups?: OfferSkuGroup[];
    skuOptions?: OfferSkuOption[];
  }
): PassiveSkuMatchDecision {
  if (candidates.length === 0) {
    return { status: 'untracked' };
  }

  // JD encodes each SKU as a distinct item.jd.com/{skuId}.html URL
  if (incoming.platform === 'jd') {
    return { status: 'matched', offer: candidates[0] };
  }

  const multiSku =
    pageHasMultipleSkus(incoming.skuGroups, incoming.skuOptions) ||
    candidates.length > 1 ||
    candidates.some((c) => pageHasMultipleSkus(c.skuGroups, c.skuOptions));

  if (!multiSku && candidates.length === 1) {
    const primary = candidates[0];
    if (
      !isGenericSkuLabel(primary.skuLabel) &&
      !isGenericSkuLabel(incoming.skuLabel) &&
      !isSameSku(primary, incoming)
    ) {
      return {
        status: 'sku_mismatch',
        primaryOffer: primary,
        trackedSkuLabel: primary.skuLabel,
        incomingSkuLabel: (incoming.skuLabel || '').trim(),
      };
    }
    return { status: 'matched', offer: primary };
  }

  // Multi-SKU item: try exact SKU match across candidates first
  const exactMatch = candidates.find((offer) => isSameSku(offer, incoming));
  if (exactMatch) {
    return { status: 'matched', offer: exactMatch };
  }

  const incomingSkuLabel = (incoming.skuLabel || '').trim();
  const incomingHasSku = Boolean(extractUrlSkuId(incoming.url)) || !isGenericSkuLabel(incomingSkuLabel);
  if (!incomingHasSku) {
    return {
      status: 'sku_unselected',
      primaryOffer: candidates[0],
      trackedSkuLabel: candidates[0].skuLabel,
    };
  }

  const unboundOffer = candidates.find(
    (c) => isGenericSkuLabel(c.skuLabel) && !extractUrlSkuId(c.url)
  );
  if (unboundOffer) {
    return {
      status: 'sku_unbound',
      primaryOffer: unboundOffer,
      incomingSkuLabel,
    };
  }

  return {
    status: 'sku_mismatch',
    primaryOffer: candidates[0],
    trackedSkuLabel: candidates[0].skuLabel,
    incomingSkuLabel,
  };
}
