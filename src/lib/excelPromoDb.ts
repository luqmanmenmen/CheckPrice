/**
 * src/lib/excelPromoDb.ts
 * ============================================================================
 * Pembacaan Lapisan Promo Aktif by File Excel (`ExcelPromo` di Turso Cloud).
 *
 * Arsitektur Dual-Layer Price Truth:
 *   - Tampilan Utama  = Harga Server Kasir (kolom `Product.hargaNormal` / `Product.hargaPromo`)
 *   - Harga Kedua     = Promo Aktif by File Excel (tabel `ExcelPromo`, 100% anti-timpa Server Kasir!)
 *
 * Catatan Privasi Sumber:
 *   Selalu gunakan istilah bersih "File Promo Excel" dan "Server Kasir" —
 *   jangan pernah menampilkan nama sistem internal pihak ketiga di UI.
 * ============================================================================
 */

import prisma from "@/lib/prisma";

export interface ExcelPromoInfo {
  sku: string;
  article: string | null;
  hargaNormal: number;
  hargaPromo: number | null;
  diskon: string | null;
  discountType: string | null;
  acara: string | null;
  fromDate: string | null;
  toDate: string | null;
  promoFileName: string | null;
  updatedAt: string | null;
}

function getTodayWib(): string {
  return new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
}

function isActiveDateWindow(fromDate?: string | null, toDate?: string | null, todayWib?: string): boolean {
  const today = todayWib || getTodayWib();
  const f = String(fromDate || "").trim().slice(0, 10);
  const t = String(toDate || "").trim().slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(t) && today > t) return false;
  if (/^\d{4}-\d{2}-\d{2}$/.test(f) && today < f) return false;
  return true;
}

function normalizeRow(row: any): ExcelPromoInfo | null {
  if (!row || !row.sku) return null;
  const hargaNormal = Math.max(0, Math.round(Number(row.hargaNormal || 0)));
  const rawPromo = Math.max(0, Math.round(Number(row.hargaPromo || 0)));
  const hargaPromo = rawPromo > 0 && (hargaNormal <= 0 || rawPromo < hargaNormal) ? rawPromo : null;
  const diskon = row.diskon ? String(row.diskon).trim() : null;
  const discountType = row.discountType ? String(row.discountType).trim() : null;
  const acara = row.acara ? String(row.acara).trim() : null;

  if (!hargaPromo && !diskon && !discountType) return null;

  return {
    sku: String(row.sku).trim(),
    article: row.article ? String(row.article).trim() : null,
    hargaNormal,
    hargaPromo,
    diskon,
    discountType,
    acara,
    fromDate: row.fromDate ? String(row.fromDate).trim().slice(0, 10) : null,
    toDate: row.toDate ? String(row.toDate).trim().slice(0, 10) : null,
    promoFileName: row.promoFileName ? String(row.promoFileName).trim() : null,
    updatedAt: row.updatedAt ? String(row.updatedAt) : null,
  };
}

/**
 * Ambil map `sku -> ExcelPromoInfo` untuk daftar SKU tertentu (hanya yang sedang aktif hari ini WIB).
 * Sangat cepat (1 query Turso `WHERE sku IN (...)`, otomatis aman bila tabel belum ada).
 */
export async function getActiveExcelPromoMapBySkus(
  skus: string[]
): Promise<Map<string, ExcelPromoInfo>> {
  const result = new Map<string, ExcelPromoInfo>();
  const uniqueSkus = Array.from(
    new Set(skus.map((s) => String(s || "").trim()).filter(Boolean))
  );
  if (uniqueSkus.length === 0) return result;

  const todayWib = getTodayWib();
  try {
    const CHUNK = 180;
    for (let i = 0; i < uniqueSkus.length; i += CHUNK) {
      const batch = uniqueSkus.slice(i, i + CHUNK);
      const placeholders = batch.map(() => "?").join(",");
      const rows = (await prisma.$queryRawUnsafe(
        `SELECT sku, article, hargaNormal, hargaPromo, diskon, discountType,
                acara, fromDate, toDate, promoFileName, updatedAt
         FROM ExcelPromo
         WHERE sku IN (${placeholders})`,
        ...batch
      )) as any[];
      for (const r of rows || []) {
        if (!isActiveDateWindow(r.fromDate, r.toDate, todayWib)) continue;
        const norm = normalizeRow(r);
        if (norm) result.set(norm.sku, norm);
      }
    }
  } catch {
    // Tabel ExcelPromo belum dibuat — aman kembalikan map kosong
  }
  return result;
}

/**
 * Ambil map `ARTICLE_UPPER -> ExcelPromoInfo` (terbaik/termurah) untuk kartu daftar artikel.
 */
export async function getActiveExcelPromoMapByArticles(
  articles: string[]
): Promise<Map<string, ExcelPromoInfo>> {
  const result = new Map<string, ExcelPromoInfo>();
  const uniqueArts = Array.from(
    new Set(articles.map((a) => String(a || "").trim().toUpperCase()).filter((a) => a.length >= 3))
  );
  if (uniqueArts.length === 0) return result;

  const todayWib = getTodayWib();
  try {
    const CHUNK = 120;
    for (let i = 0; i < uniqueArts.length; i += CHUNK) {
      const batch = uniqueArts.slice(i, i + CHUNK);
      const placeholders = batch.map(() => "?").join(",");
      const rows = (await prisma.$queryRawUnsafe(
        `SELECT sku, article, hargaNormal, hargaPromo, diskon, discountType,
                acara, fromDate, toDate, promoFileName, updatedAt
         FROM ExcelPromo
         WHERE UPPER(article) IN (${placeholders})`,
        ...batch
      )) as any[];
      for (const r of rows || []) {
        if (!isActiveDateWindow(r.fromDate, r.toDate, todayWib)) continue;
        const norm = normalizeRow(r);
        if (!norm || !norm.article) continue;
        const key = norm.article.toUpperCase();
        const prev = result.get(key);
        if (!prev) {
          result.set(key, norm);
        } else if (
          norm.hargaPromo &&
          (!prev.hargaPromo || norm.hargaPromo < prev.hargaPromo)
        ) {
          result.set(key, norm);
        }
      }
    }
  } catch {
    // Tabel belum ada — aman
  }
  return result;
}

/**
 * Melampirkan properti `excelPromo` ke array produk/varian (dan fallback ke level artikel bila perlu).
 */
export async function attachExcelPromoToProducts<T extends { sku?: string | null; article?: string | null }>(
  items: T[],
  options?: { fallbackToArticle?: boolean }
): Promise<Array<T & { excelPromo: ExcelPromoInfo | null }>> {
  if (!items || items.length === 0) return [];
  const skus = items.map((x) => String(x?.sku || "").trim()).filter(Boolean);
  const skuMap = await getActiveExcelPromoMapBySkus(skus);

  let artMap = new Map<string, ExcelPromoInfo>();
  if (options?.fallbackToArticle) {
    const missingArts = items
      .filter((x) => !skuMap.has(String(x?.sku || "").trim()) && x?.article)
      .map((x) => String(x.article).trim().toUpperCase());
    if (missingArts.length > 0) {
      artMap = await getActiveExcelPromoMapByArticles(missingArts);
    }
  }

  return items.map((item) => {
    const skuKey = String(item?.sku || "").trim();
    const artKey = String(item?.article || "").trim().toUpperCase();
    const hit = skuMap.get(skuKey) || (options?.fallbackToArticle && artKey ? artMap.get(artKey) : null) || null;
    return {
      ...item,
      excelPromo: hit,
    };
  });
}
