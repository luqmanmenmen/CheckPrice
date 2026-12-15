/**
 * src/lib/shopCacheControl.ts
 * ============================================================================
 * Pusat kontrol cache in-memory untuk katalog publik `/api/shop/products`.
 * Setiap kali foto atau stok diperbarui dari Price Checker (`/api/product/heal-image`,
 * `/api/live-stock`) maupun dari Toko Online (`/api/shop/live-sync`), cache ini
 * langsung dibersihkan agar seluruh pengunjung segera melihat foto & status terbaru
 * langsung dari Turso Cloud DB.
 * ============================================================================
 */

export const SHOP_CACHE_TTL_MS = 90_000;
export const SHOP_CACHE_MAX = 60;

export const shopProductsCache = new Map<string, { payload: any; expiresAt: number }>();

let readySetCacheRef: { articles: Set<string>; skus: Set<string>; expiresAt: number } | null = null;

export function getShopReadySetCache() {
  if (readySetCacheRef && Date.now() <= readySetCacheRef.expiresAt) {
    return readySetCacheRef;
  }
  return null;
}

export function setShopReadySetCache(articles: Set<string>, skus: Set<string>) {
  readySetCacheRef = { articles, skus, expiresAt: Date.now() + SHOP_CACHE_TTL_MS };
}

export function invalidateShopProductsCache() {
  shopProductsCache.clear();
  readySetCacheRef = null;
}
