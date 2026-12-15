/**
 * src/lib/shopCacheControl.ts
 * ============================================================================
 * Pusat kontrol cache in-memory untuk katalog publik `/api/shop/products`.
 * Setiap kali foto, stok, atau harga diperbarui dari Price Checker maupun `/shop`,
 * cache ini langsung dibersihkan agar seluruh pengunjung segera melihat data
 * terbaru langsung dari Turso Cloud DB.
 * ============================================================================
 */

export const SHOP_CACHE_TTL_MS = 90_000;
export const SHOP_CACHE_MAX = 60;

export const shopProductsCache = new Map<string, { payload: any; expiresAt: number }>();

export interface ReadyArticlePriceMeta {
  minEffectivePrice: number;
  maxEffectivePrice: number;
  bestNormalPrice: number;
  bestPromoPrice: number | null;
  bestDiscountPct: number;
  bestPromoLabel: string | null;
  hasPriceRange: boolean;
}

export interface ShopReadySnapshot {
  articles: Set<string>;
  skus: Set<string>;
  priceByArticle: Map<string, ReadyArticlePriceMeta>;
  priceBySku: Map<string, ReadyArticlePriceMeta>;
  expiresAt: number;
}

let readySnapshotCacheRef: ShopReadySnapshot | null = null;

export function getShopReadySetCache(): ShopReadySnapshot | null {
  if (readySnapshotCacheRef && Date.now() <= readySnapshotCacheRef.expiresAt) {
    return readySnapshotCacheRef;
  }
  return null;
}

export function setShopReadySetCache(
  articles: Set<string>,
  skus: Set<string>,
  priceByArticle: Map<string, ReadyArticlePriceMeta>,
  priceBySku: Map<string, ReadyArticlePriceMeta>
) {
  readySnapshotCacheRef = {
    articles,
    skus,
    priceByArticle,
    priceBySku,
    expiresAt: Date.now() + SHOP_CACHE_TTL_MS,
  };
}

export function invalidateShopProductsCache() {
  shopProductsCache.clear();
  readySnapshotCacheRef = null;
}
