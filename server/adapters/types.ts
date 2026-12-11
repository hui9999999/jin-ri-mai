import type { Platform, SmzdmDeal } from '../../shared/types.js';

export interface FetchedUrlMetadata {
  ok: boolean;
  url: string;
  platform: Platform;
  title?: string;
  price?: number | null;
  imageUrl?: string;
  shopName?: string;
  error?: string;
}

export interface SearchDealsResult {
  ok: boolean;
  items: SmzdmDeal[];
  error?: string;
}

/**
 * Extension point for future official affiliate APIs (京东联盟 / 淘宝客 / 多多进宝)
 * or authenticated browser capture adapters.
 */
export interface PriceAdapter {
  readonly id: string;
  readonly name: string;
  supportsUrl(url: string): boolean;
  fetchMetadata?(url: string): Promise<FetchedUrlMetadata>;
}
