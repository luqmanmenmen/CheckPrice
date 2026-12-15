import Dexie from "dexie";
import { sanitizeRetailImageUrl } from "./imageController";
import {
  expandRetailQuery,
  computeProductRelevanceScore,
  groupProductsByArticle,
  getProductArticleGroupKey,
  isIgnoredCatalogProduct,
  isValidRetailArticle,
} from "./smartSearchEngine";
import {
  BrandGroupKey,
  CategoryKey,
  GenderKey,
  ResolvedBrandGroup,
  ResolvedCategoryKey,
  ResolvedGenderKey,
  SubBrandCount,
  BrandShowcaseSection,
  CategoryShowcaseSection,
  classifyBrandGroup,
  classifyProductCategory,
  classifyProductGender,
  compareBrowseItems,
  getNormalizedSubBrand,
  createEmptyCategoryCounts,
  createEmptyGenderCounts,
  sortSubBrandStats,
  paginateBrandSections,
  paginateCategorySections,
} from "./productTaxonomy";

export interface CachedProduct {
  sku: string;
  barcode?: string | null;
  article?: string | null;
  name: string;
  description?: string | null;
  brand?: string | null;
  dept?: string | null;
  color: string;
  size: string;
  hargaNormal: number;
  hargaPromo: number | null;
  diskon: string | null;
  discountType?: string | null;
  acara?: string | null;
  stok: number;
  toDate: string | null;
  imageUrl?: string | null;
  images?: string[];
}

export interface CachedArticleModel {
  key: string;
  sku: string;
  barcode: string | null;
  article: string | null;
  description: string;
  brand: string | null;
  dept: string | null;
  color: string | null;
  size: string | null;
  stok: number;
  hargaNormal: number;
  hargaPromo: number | null;
  diskon: string | null;
  discountType: string | null;
  acara: string | null;
  toDate: string | null;
  imageUrl: string | null;
  articleGroupCount: number;
  articleTotalStok: number;
  articleColors: string[];
  articleSizes: string[];
  articleHasPromo: boolean;
  articlePromoLabel: string | null;
  brandGroup: ResolvedBrandGroup;
  categoryKey: ResolvedCategoryKey;
  genderKey?: ResolvedGenderKey;
  subBrand?: string;
  _searchHay?: string;
}

export interface CachedBarcodeAlias {
  barcode: string;
  barcodeNorm: string;
  sku: string;
}

const STORE_SCHEMA = 'sku, barcode, article, name, description, brand, dept, color, size, hargaNormal, hargaPromo, diskon, discountType, acara, stok, toDate, imageUrl';
const LOCAL_DB_SCHEMA_VERSION = "v13";

class SukoDatabase extends Dexie {
  products!: Dexie.Table<CachedProduct, string>;
  models!: Dexie.Table<CachedArticleModel, string>;
  aliases!: Dexie.Table<CachedBarcodeAlias, string>;

  constructor() {
    super("SukoScannerDB");
    this.version(3).stores({
      products: 'sku, name, color, size, hargaNormal, hargaPromo, diskon, stok, toDate',
    });
    this.version(4).stores({
      products: 'sku, barcode, name, brand, dept, color, size, hargaNormal, hargaPromo, diskon, discountType, stok, toDate',
    });
    this.version(5).stores({
      products: 'sku, barcode, article, name, description, brand, dept, color, size, hargaNormal, hargaPromo, diskon, discountType, stok, toDate',
    });
    this.version(6).stores({
      products: 'sku, barcode, article, name, description, brand, dept, color, size, hargaNormal, hargaPromo, diskon, discountType, acara, stok, toDate',
    });
    this.version(7).stores({
      products: STORE_SCHEMA,
    });
    this.version(8).stores({
      products: STORE_SCHEMA,
    });
    this.version(9).stores({
      products: STORE_SCHEMA,
    });
    this.version(10).stores({
      products: STORE_SCHEMA,
    });
    // Versi 11: Rampingkan index ke 3 kolom kueri utama (sku, barcode, article)
    // Membuat penulisan 84.763 produk 10x lebih cepat di HP dan anti-hang
    this.version(11).stores({
      products: 'sku, barcode, article',
    });
    // Versi 12: Tambahkan tabel prakelompokan model per artikel (~19.8rb model)
    // Menjaga seluruh 97rb+ SKU di products utuh sambil membuat cari & Selanjutnya = 5ms!
    this.version(12).stores({
      products: 'sku, barcode, article',
      models: 'key, brandGroup, categoryKey',
    });
    // Versi 13: Tambahkan tabel aliases (BarcodeAlias multi-barcode per SKU) + Python compressed snapshot
    this.version(13).stores({
      products: 'sku, barcode, article',
      models: 'key, brandGroup, categoryKey',
      aliases: 'barcode, barcodeNorm, sku',
    });

    this.on('versionchange', () => {
      this.close();
      return false;
    });
  }
}

export const db = new SukoDatabase();

let memoryModelsCache: CachedArticleModel[] | null = null;
let modelsBuildPromise: Promise<CachedArticleModel[] | null> | null = null;
let cachedTaxonomyOverview: {
  brandCounts: Record<BrandGroupKey, number>;
  categoryCounts: Record<CategoryKey, number>;
  genderCounts: Record<GenderKey, number>;
  subBrandCounts?: LocalSubBrandCount[];
} | null = null;

export function clearModelsMemoryCache() {
  memoryModelsCache = null;
  cachedTaxonomyOverview = null;
}

export function getLoadedModelsMemoryCache(): CachedArticleModel[] | null {
  return memoryModelsCache;
}

/** Sinkronkan stok terbaru (hasil Live Stok) ke RAM cache model + IndexedDB lokal */
export function updateLocalFamilyStockInMemory(
  items: Array<{ sku: string; stok?: number; imageUrl?: string | null; article?: string | null }>,
  articleCode?: string | null
) {
  if (!items || items.length === 0) return;
  const map = new Map<string, { stok?: number; imageUrl?: string | null }>();
  let articleTotal = 0;
  for (const it of items) {
    if (it?.sku) map.set(it.sku, it);
    articleTotal += Math.max(0, Number(it?.stok ?? 0));
  }
  const normArt = String(articleCode || items.find((i) => i?.article)?.article || '')
    .trim()
    .toUpperCase();
  const canMatchByArticle = isValidRetailArticle(normArt);

  if (memoryModelsCache) {
    const modelsToPersist: CachedArticleModel[] = [];
    for (let i = 0; i < memoryModelsCache.length; i++) {
      const m = memoryModelsCache[i];
      const upd = map.get(m.sku);
      const sameArticle = Boolean(canMatchByArticle && String(m.article || '').trim().toUpperCase() === normArt);
      if (upd || sameArticle) {
        if (upd && typeof upd.stok === "number") m.stok = upd.stok;
        if (upd?.imageUrl && !m.imageUrl) m.imageUrl = upd.imageUrl;
        m.articleTotalStok = articleTotal;
        modelsToPersist.push(m);
      }
    }
    if (modelsToPersist.length > 0) {
      memoryModelsCache.sort(compareBrowseItems);
      db.models.bulkPut(modelsToPersist).catch(() => {});
    }
  }
}

/** Hitung GS1 EAN-13 check digit (12 digit awal -> digit ke-13) */
function calcGs1CheckDigit12(digits12: string): string {
  if (!/^\d{12}$/.test(digits12)) return "";
  let sum = 0;
  for (let i = 0; i < 12; i++) {
    sum += parseInt(digits12[i], 10) * (i % 2 === 0 ? 1 : 3);
  }
  return String((10 - (sum % 10)) % 10);
}

/** Bentuk daftar kandidat kode SKU/barcode fleksibel untuk pencarian lokal (case-insensitive & tanpa pemisah). */
export function buildCodeSearchCandidates(rawCode: string): string[] {
  const trimmed = String(rawCode || "").trim();
  if (!trimmed) return [];
  const upper = trimmed.toUpperCase();
  const noSep = upper.replace(/[\s\-_./]/g, "");
  const out = new Set<string>([trimmed, upper, noSep]);
  if (/^\d+$/.test(trimmed)) {
    const stripped = trimmed.replace(/^0+/, "");
    if (stripped) out.add(stripped);
    if (trimmed.length === 12) {
      out.add(`0${trimmed}`);
      const cd = calcGs1CheckDigit12(trimmed);
      if (cd) out.add(trimmed + cd);
    }
    if (trimmed.length === 13) {
      if (trimmed.startsWith("0")) out.add(trimmed.slice(1));
      const base12 = trimmed.slice(0, 12);
      out.add(base12);
      const cd = calcGs1CheckDigit12(base12);
      if (cd) out.add(base12 + cd);
    }
    if (trimmed.length >= 6 && trimmed.length <= 7) {
      const mdsBody = `234000${trimmed.slice(0, 6).padStart(6, "0")}`;
      const cd = calcGs1CheckDigit12(mdsBody);
      out.add(mdsBody);
      if (cd) out.add(mdsBody + cd);
    }
  }
  return Array.from(out).filter(Boolean);
}

/** Cari 1 SKU/barcode/artikel/alias di Dexie lokal dengan batas waktu aman agar scan tidak pernah nge-hang. */
export async function findOfflineProductByCode(rawCode: string): Promise<CachedProduct | null> {
  const trimmed = String(rawCode || "").trim();
  const candidates = buildCodeSearchCandidates(trimmed);
  if (candidates.length === 0) return null;

  // Jika IndexedDB sedang sibuk menulis snapshot massal, batasi lookup lokal maksimal 550ms
  const raceTimeoutMs = activeSyncPromise ? 550 : 1800;

  const lookupPromise = (async (): Promise<CachedProduct | null> => {
    await ensureDbOpenSafe();

    const bySku = await db.products.where("sku").anyOf(candidates).first();
    if (bySku) return bySku;

    const byBarcode = await db.products.where("barcode").anyOf(candidates).first();
    if (byBarcode) return byBarcode;

    try {
      const aliasHit =
        (await db.aliases.where("barcode").anyOf(candidates).first()) ||
        (await db.aliases.where("barcodeNorm").anyOf(candidates).first());
      if (aliasHit?.sku) {
        const aliasedProd = await db.products.get(aliasHit.sku);
        if (aliasedProd) return aliasedProd;
      }
    } catch {}

    const validArticleCands = candidates.filter((c) => isValidRetailArticle(c));
    if (validArticleCands.length > 0) {
      const byArticle = await db.products.where("article").anyOfIgnoreCase(validArticleCands).toArray();
      if (byArticle.length > 0) {
        byArticle.sort((a, b) => (b.stok ?? 0) - (a.stok ?? 0));
        return byArticle[0];
      }
    }

    if (trimmed.length >= 5) {
      const [prefSku, prefBc, prefArt] = await Promise.all([
        db.products.where("sku").startsWithAnyOf(candidates).limit(15).toArray().catch(() => []),
        db.products.where("barcode").startsWithAnyOf(candidates).limit(15).toArray().catch(() => []),
        validArticleCands.length > 0
          ? db.products.where("article").startsWithAnyOfIgnoreCase(validArticleCands).limit(15).toArray().catch(() => [])
          : Promise.resolve([]),
      ]);

      const mergedMap = new Map<string, CachedProduct>();
      for (const p of [...prefSku, ...prefBc, ...prefArt]) {
        if (!mergedMap.has(p.sku)) mergedMap.set(p.sku, p);
      }
      const merged = Array.from(mergedMap.values());
      if (merged.length > 0) {
        const uniqueArticles = new Set(
          merged.map((p) => (p.article || p.sku).trim().toUpperCase())
        );
        if (merged.length === 1 || uniqueArticles.size === 1) {
          merged.sort((a, b) => (b.stok ?? 0) - (a.stok ?? 0));
          return merged[0];
        }
      }
    }

    return null;
  })();

  try {
    const found = await Promise.race<CachedProduct | null>([
      lookupPromise,
      new Promise<null>((resolve) => setTimeout(() => resolve(null), raceTimeoutMs)),
    ]);
    if (!found) return null;
    const fixedNormal = sanitizePriceValue(found.hargaNormal);
    const fixedPromo = found.hargaPromo !== null && found.hargaPromo !== undefined ? sanitizePriceValue(found.hargaPromo) : null;
    if (fixedNormal !== found.hargaNormal || fixedPromo !== found.hargaPromo) {
      return { ...found, hargaNormal: fixedNormal, hargaPromo: fixedPromo };
    }
    return found;
  } catch {
    return null;
  }
}

function isLocalPromoExpired(toDate: string | null | undefined): boolean {
  if (!toDate) return false;
  const d = new Date(toDate);
  if (isNaN(d.getTime())) return false;
  d.setHours(23, 59, 59, 999);
  return Date.now() > d.getTime();
}

export function isNormalPriceTerm(val?: string | null): boolean {
  if (!val) return false;
  const s = String(val).trim().toUpperCase();
  return /^(NORMAL|NORMAL\s*PRICE|HARGA\s*NORMAL|REGULAR|REGULAR\s*PRICE|HARGA\s*REGULER|-|0|0%)$/.test(s);
}

function sanitizePriceValue(val: number | null | undefined): number {
  if (val === null || val === undefined || !Number.isFinite(Number(val))) return 0;
  const n = Number(val);
  return n >= 1_000_000_000 ? Math.round(n / 1_000_000) : n;
}

function sanitizeAndIndexModel(m: CachedArticleModel): CachedArticleModel {
  const fixedNormal = sanitizePriceValue(m.hargaNormal);
  const fixedPromo = m.hargaPromo !== null && m.hargaPromo !== undefined ? sanitizePriceValue(m.hargaPromo) : null;
  const fixedImg = sanitizeRetailImageUrl(m.imageUrl);
  const normalizedPriceM: CachedArticleModel =
    fixedNormal !== m.hargaNormal || fixedPromo !== m.hargaPromo || fixedImg !== (m.imageUrl || null)
      ? { ...m, hargaNormal: fixedNormal, hargaPromo: fixedPromo, imageUrl: fixedImg }
      : m;

  const isExpired = isLocalPromoExpired(normalizedPriceM.toDate);
  const isFakeNormal = Boolean(
    (normalizedPriceM.acara && isNormalPriceTerm(normalizedPriceM.acara)) ||
    (normalizedPriceM.discountType && isNormalPriceTerm(normalizedPriceM.discountType)) ||
    (normalizedPriceM.hargaPromo && normalizedPriceM.hargaNormal && Number(normalizedPriceM.hargaPromo) >= Number(normalizedPriceM.hargaNormal))
  );

  const cleanM = (isExpired || isFakeNormal)
    ? {
        ...normalizedPriceM,
        hargaPromo: null,
        diskon: null,
        discountType: null,
        acara: null,
        toDate: null,
        articleHasPromo: false,
        articlePromoLabel: null,
      }
    : normalizedPriceM;

  const resolvedCategory = classifyProductCategory(cleanM);
  const resolvedGender = classifyProductGender(cleanM);
  const resolvedSubBrand = cleanM.subBrand || getNormalizedSubBrand(cleanM);
  const enriched: CachedArticleModel =
    cleanM.categoryKey === resolvedCategory &&
    cleanM.genderKey === resolvedGender &&
    cleanM.subBrand === resolvedSubBrand
      ? cleanM
      : {
          ...cleanM,
          categoryKey: resolvedCategory,
          genderKey: resolvedGender,
          subBrand: resolvedSubBrand,
        };

  if (!enriched._searchHay) {
    enriched._searchHay = `${enriched.article || ""} ${enriched.description || ""} ${enriched.brand || ""} ${enriched.subBrand || ""} ${enriched.dept || ""} ${enriched.articleColors?.join(" ") || enriched.color || ""} ${enriched.sku} ${enriched.barcode || ""}`.toUpperCase();
  }
  return enriched;
}

/** Normalisasi kunci barcode/kode (hilangkan spasi, strip, titik, garis miring) */
export function normalizeCodeKey(val: string): string {
  return String(val || "").replace(/[\s\-_./]/g, "").toUpperCase();
}

/** Pastikan model artikel tersimpan di db.models dan memoryModelsCache (RAM) */
export function ensureFamilyInLocalModels(mainProd: CachedProduct, familyList: CachedProduct[]) {
  try {
    const allItems = [mainProd, ...familyList].filter((p) => p && p.sku);
    if (allItems.length === 0) return;

    const cleaned = allItems.map((p) => {
      if (isLocalPromoExpired(p.toDate)) {
        return { ...p, hargaPromo: null, diskon: null, discountType: null, acara: null, toDate: null };
      }
      return p;
    });

    const grouped = groupProductsByArticle(cleaned as any);
    for (const g of grouped) {
      const key = getProductArticleGroupKey(g as any);
      const row: CachedArticleModel = {
        key,
        sku: g.sku,
        barcode: g.barcode || null,
        article: g.article || null,
        description: g.description || g.name || "",
        brand: g.brand || null,
        dept: g.dept || null,
        color: g.color || null,
        size: g.size || null,
        stok: g.stok ?? 0,
        hargaNormal: g.hargaNormal ?? 0,
        hargaPromo: g.hargaPromo ?? null,
        diskon: g.diskon || null,
        discountType: g.discountType || null,
        acara: g.acara || null,
        toDate: g.toDate || null,
        imageUrl: g.imageUrl || null,
        articleGroupCount: g.articleGroupCount,
        articleTotalStok: g.articleTotalStok,
        articleColors: g.articleColors,
        articleSizes: g.articleSizes,
        articleHasPromo: g.articleHasPromo,
        articlePromoLabel: g.articlePromoLabel,
        brandGroup: g.brandGroup,
        categoryKey: g.categoryKey,
        subBrand: getNormalizedSubBrand(g as any),
      };
      const indexedRow = sanitizeAndIndexModel(row);
      const { _searchHay, ...dbRow } = indexedRow;
      db.models.put(dbRow as CachedArticleModel).catch(() => {});

      if (memoryModelsCache) {
        const existingIdx = memoryModelsCache.findIndex((m) => m.key === key);
        if (existingIdx >= 0) {
          memoryModelsCache[existingIdx] = indexedRow;
        } else {
          memoryModelsCache.push(indexedRow);
        }
        memoryModelsCache.sort(compareBrowseItems);
      }
    }
  } catch (err) {
    console.warn("[OFFLINE-DB] Gagal ensureFamilyInLocalModels:", err);
  }
}

/**
 * Simpan seluruh keluarga artikel (produk + alias barcode + model artikel) ke IndexedDB Dexie lokal
 * Menjamin pencarian berikutnya (baik SKU, Barcode, Barcode Alias hangtag, maupun nama artikel)
 * selalu instan (0ms) secara offline tanpa 404!
 */
export async function persistFamilyToLocalDb(
  mainProd: CachedProduct,
  siblings: CachedProduct[],
  serverAliases?: Array<{ barcode: string; sku: string; barcodeNorm?: string }>,
  searchedCode?: string
): Promise<void> {
  try {
    await ensureDbOpenSafe();
    const familyList = Array.isArray(siblings) && siblings.length > 0 ? siblings : [mainProd];

    // 1. Simpan semua varian ke db.products
    const dedupedProducts = new Map<string, CachedProduct>();
    for (const item of [mainProd, ...familyList]) {
      if (!item?.sku || dedupedProducts.has(item.sku)) continue;
      dedupedProducts.set(item.sku, {
        sku: item.sku,
        barcode: item.barcode || null,
        article: item.article || null,
        name: item.description?.split(':')[0]?.trim() || item.name || item.description || "",
        description: item.description,
        brand: item.brand || null,
        dept: item.dept || null,
        color: item.color || "",
        size: item.size || "",
        hargaNormal: item.hargaNormal,
        hargaPromo: item.hargaPromo || null,
        diskon: item.diskon || null,
        discountType: item.discountType || null,
        acara: item.acara || null,
        stok: item.stok ?? 0,
        toDate: item.toDate || null,
        imageUrl: item.imageUrl || null,
        images: item.images && item.images.length > 0 ? item.images : (item.imageUrl ? [item.imageUrl] : []),
      });
    }
    if (dedupedProducts.size > 0) {
      await db.products.bulkPut(Array.from(dedupedProducts.values())).catch(() => {});
    }

    // 2. Simpan barcode aliases ke db.aliases
    const aliasesToSave = new Map<string, CachedBarcodeAlias>();

    // A. Dari alias server
    if (Array.isArray(serverAliases)) {
      for (const a of serverAliases) {
        if (!a?.barcode || !a?.sku) continue;
        const norm = a.barcodeNorm || normalizeCodeKey(a.barcode);
        aliasesToSave.set(a.barcode, { barcode: a.barcode, barcodeNorm: norm, sku: a.sku });
      }
    }

    // B. Dari searchedCode jika berupa barcode/kode dan berbeda dari SKU
    if (searchedCode && searchedCode.trim()) {
      const trimmedCode = searchedCode.trim();
      const norm = normalizeCodeKey(trimmedCode);
      if (trimmedCode !== mainProd.sku) {
        aliasesToSave.set(trimmedCode, { barcode: trimmedCode, barcodeNorm: norm, sku: mainProd.sku });
      }
    }

    // C. Dari setiap varian barcode
    for (const item of familyList) {
      if (item.barcode && item.sku && item.barcode !== item.sku) {
        const norm = normalizeCodeKey(item.barcode);
        if (!aliasesToSave.has(item.barcode)) {
          aliasesToSave.set(item.barcode, { barcode: item.barcode, barcodeNorm: norm, sku: item.sku });
        }
      }
    }

    if (aliasesToSave.size > 0) {
      await db.aliases.bulkPut(Array.from(aliasesToSave.values())).catch(() => {});
    }

    // 3. Perbarui stok dan model di RAM & db.models
    updateLocalFamilyStockInMemory(familyList, mainProd.article);
    ensureFamilyInLocalModels(mainProd, familyList);
  } catch (err) {
    console.warn("[OFFLINE-DB] Gagal persistFamilyToLocalDb:", err);
  }
}

/**
 * Membangun tabel `db.models` (~19.881 model per artikel) sekali saja dari `db.products` (~97k SKU)
 * sehingga seluruh pencarian teks, filter brand/kategori, dan klik Selanjutnya jalan < 10ms di HP!
 */
export async function rebuildModelsIndexFromProducts(): Promise<CachedArticleModel[] | null> {
  try {
    await ensureDbOpenSafe();
    const allProducts = await db.products.toArray();
    if (!allProducts || allProducts.length === 0) return null;

    const cleanedProducts = allProducts.map((p) => {
      if (isLocalPromoExpired(p.toDate)) {
        return { ...p, hargaPromo: null, diskon: null, discountType: null, acara: null, toDate: null };
      }
      return p;
    });

    const grouped = groupProductsByArticle(cleanedProducts);
    const models: CachedArticleModel[] = grouped.map((g) => {
      const key = getProductArticleGroupKey(g);
      const row: CachedArticleModel = {
        key,
        sku: g.sku,
        barcode: g.barcode || null,
        article: g.article || null,
        description: g.description || g.name || "",
        brand: g.brand || null,
        dept: g.dept || null,
        color: g.color || null,
        size: g.size || null,
        stok: g.stok ?? 0,
        hargaNormal: g.hargaNormal ?? 0,
        hargaPromo: g.hargaPromo ?? null,
        diskon: g.diskon || null,
        discountType: g.discountType || null,
        acara: g.acara || null,
        toDate: g.toDate || null,
        imageUrl: g.imageUrl || null,
        articleGroupCount: g.articleGroupCount,
        articleTotalStok: g.articleTotalStok,
        articleColors: g.articleColors,
        articleSizes: g.articleSizes,
        articleHasPromo: g.articleHasPromo,
        articlePromoLabel: g.articlePromoLabel,
        brandGroup: g.brandGroup,
        categoryKey: g.categoryKey,
        subBrand: getNormalizedSubBrand(g),
      };
      return sanitizeAndIndexModel(row);
    });

    models.sort(compareBrowseItems);

    await db.models.clear();
    const WRITE_BATCH = 2500;
    for (let i = 0; i < models.length; i += WRITE_BATCH) {
      const slice = models.slice(i, i + WRITE_BATCH).map(({ _searchHay, ...rest }) => rest);
      await db.models.bulkPut(slice as CachedArticleModel[]);
    }

    memoryModelsCache = models;
    return models;
  } catch (e) {
    console.warn("[OfflineDB] Gagal membangun index models lokal:", e);
    return null;
  }
}

const MODELS_TAXONOMY_VERSION = "v19_strict_article_guard";

export async function ensureModelsIndexReady(): Promise<CachedArticleModel[] | null> {
  if (memoryModelsCache && memoryModelsCache.length >= 1000) {
    return memoryModelsCache;
  }
  if (modelsBuildPromise) return modelsBuildPromise;

  modelsBuildPromise = (async () => {
    try {
      await ensureDbOpenSafe();
      // Bersihkan entri model dummy key="0"/"-" yang mungkin sempat masuk ke IndexedDB lokal sebelumnya
      await db.models.bulkDelete(["0", "-", "", "NONE", "NULL", "N/A"]).catch(() => {});
      const taxVer = typeof window !== "undefined" ? localStorage.getItem("suko_models_taxonomy_ver") : null;
      const modelCount = await db.models.count().catch(() => 0);
      if (modelCount >= 1000 && taxVer === MODELS_TAXONOMY_VERSION) {
        const stored = await db.models.toArray();
        const hasLegacyOther = stored.some((m) => (m.brandGroup as string) === "OTHER");
        if (!hasLegacyOther) {
          // Proses per batch 6.000 baris + yield ke event loop agar main thread HP & keyboard TIDAK PERNAH freeze!
          const indexed: CachedArticleModel[] = new Array(stored.length);
          const CHUNK = 6000;
          for (let i = 0; i < stored.length; i += CHUNK) {
            const end = Math.min(i + CHUNK, stored.length);
            for (let j = i; j < end; j++) {
              indexed[j] = sanitizeAndIndexModel(stored[j]);
            }
            if (end < stored.length) {
              await new Promise<void>((r) => setTimeout(r, 0));
            }
          }
          // Sort numerik kilat (~30ms vs 2.500ms localeCompare): stok > 0 duluan -> berfoto -> stok terbanyak -> promo
          indexed.sort((a, b) => {
            const aStock = (a.articleTotalStok ?? a.stok ?? 0) > 0 ? 1 : 0;
            const bStock = (b.articleTotalStok ?? b.stok ?? 0) > 0 ? 1 : 0;
            if (bStock !== aStock) return bStock - aStock;
            const aImg = a.imageUrl ? 1 : 0;
            const bImg = b.imageUrl ? 1 : 0;
            if (bImg !== aImg) return bImg - aImg;
            const diffStok = (b.articleTotalStok ?? b.stok ?? 0) - (a.articleTotalStok ?? a.stok ?? 0);
            if (diffStok !== 0) return diffStok;
            const aPromo = a.articleHasPromo ? 1 : 0;
            const bPromo = b.articleHasPromo ? 1 : 0;
            return bPromo - aPromo;
          });
          memoryModelsCache = indexed;
          return memoryModelsCache;
        }
      }

      // 1. Prioritaskan ambil index pre-computed langsung dari Python (`CatalogArticle` via /api/catalog-models) ~1 detik
      try {
        const fetchedModels: CachedArticleModel[] = [];
        for (let chunk = 0; chunk < 12; chunk++) {
          const res = await fetch(`/api/catalog-models?chunk=${chunk}&limit=9000&t=${Date.now()}`, {
            cache: "no-store",
          });
          if (!res.ok) break;
          const json = await res.json();
          if (!json?.success || !Array.isArray(json.data) || json.data.length === 0) break;
          for (const row of json.data) {
            fetchedModels.push(sanitizeAndIndexModel(row as CachedArticleModel));
          }
          if (json.data.length < 9000) break;
        }
        if (fetchedModels.length >= 1000) {
          fetchedModels.sort(compareBrowseItems);
          await db.models.clear();
          const WRITE_BATCH = 2500;
          for (let i = 0; i < fetchedModels.length; i += WRITE_BATCH) {
            const slice = fetchedModels.slice(i, i + WRITE_BATCH).map(({ _searchHay, ...rest }) => rest);
            await db.models.bulkPut(slice as CachedArticleModel[]);
          }
          memoryModelsCache = fetchedModels;
          if (typeof window !== "undefined") {
            localStorage.setItem("suko_models_taxonomy_ver", MODELS_TAXONOMY_VERSION);
          }
          return memoryModelsCache;
        }
      } catch {}

      // 2. Fallback lokal dari db.products jika sedang offline
      const prodCount = await db.products.count().catch(() => 0);
      if (prodCount >= 1000) {
        const rebuilt = await rebuildModelsIndexFromProducts();
        if (rebuilt && typeof window !== "undefined") {
          localStorage.setItem("suko_models_taxonomy_ver", MODELS_TAXONOMY_VERSION);
        }
        return rebuilt;
      }
      return null;
    } catch {
      return null;
    } finally {
      modelsBuildPromise = null;
    }
  })();

  return modelsBuildPromise;
}

export async function getLocalCacheStats(): Promise<{
  skuCount: number;
  modelCount: number;
  sizeMB: number;
  ready: boolean;
}> {
  try {
    await ensureDbOpenSafe();
    const [skuCount, modelCount] = await Promise.all([
      db.products.count().catch(() => 0),
      db.models.count().catch(() => 0),
    ]);

    let sizeMB = Math.round((skuCount * 320 + modelCount * 420) / (1024 * 1024));
    if (typeof navigator !== "undefined" && navigator.storage?.estimate) {
      try {
        const est = await navigator.storage.estimate();
        if (est.usage && est.usage > 1024 * 1024 && skuCount > 0) {
          sizeMB = Math.round(est.usage / (1024 * 1024));
        }
      } catch {}
    }

    return {
      skuCount,
      modelCount: modelCount || memoryModelsCache?.length || 0,
      sizeMB: Math.max(0, sizeMB),
      ready: skuCount >= 1000,
    };
  } catch {
    return { skuCount: 0, modelCount: 0, sizeMB: 0, ready: false };
  }
}

export async function ensureDbOpenSafe(): Promise<boolean> {
  try {
    if (!db.isOpen()) {
      await db.open();
    }
    return true;
  } catch (err) {
    console.warn("[OfflineDB] Gagal membuka IndexedDB normal, mereset database lokal...", err);
    try {
      db.close();
      await Dexie.delete("SukoScannerDB");
      await db.open();
      return true;
    } catch (resetErr) {
      console.error("[OfflineDB] Gagal total reset IndexedDB:", resetErr);
      return false;
    }
  }
}

export interface SyncProgressDetails {
  percent: number;
  downloadedSkus: number;
  totalSkus: number;
  etaSeconds: number | null;
  statusText: string;
  stage: "checking" | "downloading" | "indexing" | "done" | "error";
  activeWorkers?: number;
}

export type SyncProgressCallback = (
  isSyncing: boolean,
  progress?: number,
  details?: SyncProgressDetails
) => void;

const SYNC_BACKOFF_STORAGE_KEY = "suko_sync_backoff_until";
let activeSyncPromise: Promise<boolean> | null = null;
const activeSyncListeners = new Set<SyncProgressCallback>();

export function isOfflineSyncRunning(): boolean {
  return Boolean(activeSyncPromise);
}

export async function checkIfUpdateAvailable(): Promise<boolean> {
  try {
    await ensureDbOpenSafe();
    const count = await db.products.count().catch(() => 0);
    const localVersion = localStorage.getItem("suko_server_version");
    const localDbSchema = localStorage.getItem("suko_db_schema_version");

    const checkRes = await fetch(`/api/check-update?t=${Date.now()}`, { cache: "no-store" });
    if (!checkRes.ok) return false;
    const checkData = await checkRes.json();

    if (checkData.success) {
      const serverVersion = String(checkData.catalogVersion ?? checkData.lastUpdate ?? "0");
      if (localDbSchema !== LOCAL_DB_SCHEMA_VERSION || localVersion !== serverVersion || count < 80000) {
        return true;
      }
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Jalur Kilat Tier 1: Multi-Worker Turbo Sync Engine (`offline-sync-worker.js`)
 * - 8 Jalur Download Paralel -> Native GZIP Decompress di Worker -> Pool 4-6 Sub-Worker
 *   dengan Native IndexedDB `{ durability: "relaxed" }` + Paralel 3 Object Store (`products`, `models`, `aliases`).
 * - Fallback otomatis ke Fast Native IDB Relaxed di Main Thread bila Web Worker tidak tersedia.
 */
async function trySyncViaWorkerPool(
  snapshotUrl: string,
  snapshotChunkCount: number,
  knownTotal: number,
  knownGzipBytes: number,
  emit: (
    isSyncing: boolean,
    rawPercent: number,
    downloadedSkus: number,
    totalSkus: number,
    etaSeconds: number | null,
    statusText: string,
    stage: SyncProgressDetails["stage"],
    activeWorkers?: number
  ) => void
): Promise<{ savedSkus: number; elapsedSec: string } | null> {
  if (typeof window === "undefined" || typeof Worker === "undefined") {
    return null;
  }

  // Pastikan schema SukoScannerDB v13 sudah dibuat oleh Dexie sebelum Worker membuka IDB
  await ensureDbOpenSafe();

  const hwCores = typeof navigator !== "undefined" && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  const workerCount = Math.min(6, Math.max(4, hwCores));
  const workerScriptUrl = `${window.location.origin}/workers/offline-sync-worker.js?v=2`;

  return new Promise((resolve) => {
    let worker: Worker | null = null;
    let settled = false;
    const finish = (val: { savedSkus: number; elapsedSec: string } | null) => {
      if (settled) return;
      settled = true;
      if (worker) {
        try {
          worker.terminate();
        } catch {}
        worker = null;
      }
      resolve(val);
    };

    try {
      worker = new Worker(workerScriptUrl);
    } catch {
      finish(null);
      return;
    }

    worker.onmessage = (ev) => {
      const msg = ev.data || {};
      if (msg.type === "progress") {
        emit(
          true,
          msg.rawPercent,
          msg.downloadedSkus,
          msg.totalSkus,
          msg.etaSeconds,
          msg.statusText,
          msg.stage,
          msg.activeWorkers
        );
      } else if (msg.type === "complete") {
        finish({ savedSkus: msg.savedSkus || 0, elapsedSec: msg.elapsedSec || "0" });
      } else if (msg.type === "error") {
        console.warn("[OfflineDB-Worker] Master worker gagal, fallback ke main-thread fast IDB:", msg.error);
        finish(null);
      }
    };

    worker.onerror = (err) => {
      console.warn("[OfflineDB-Worker] Worker runtime error, fallback ke main-thread fast IDB:", err?.message);
      finish(null);
    };

    worker.postMessage({
      mode: "master",
      snapshotUrl,
      snapshotChunkCount,
      knownTotal,
      knownGzipBytes,
      dbName: "SukoScannerDB",
      workerCount,
      workerScriptUrl,
    });
  });
}

function writeStoreRelaxedNative(storeName: string, objs: any[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const openReq = indexedDB.open("SukoScannerDB");
    openReq.onerror = () => reject(openReq.error || new Error("IDB open failed"));
    openReq.onsuccess = () => {
      const idb = openReq.result;
      try {
        let tx: IDBTransaction;
        try {
          tx = (idb as any).transaction([storeName], "readwrite", { durability: "relaxed" });
        } catch {
          tx = idb.transaction([storeName], "readwrite");
        }
        const store = tx.objectStore(storeName);
        for (let i = 0; i < objs.length; i++) {
          store.put(objs[i]);
        }
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          const err = tx.error;
          idb.close();
          reject(err || new Error(`IDB tx error (${storeName})`));
        };
        tx.onabort = () => {
          const err = tx.error;
          idb.close();
          reject(err || new Error(`IDB tx abort (${storeName})`));
        };
      } catch (e) {
        idb.close();
        reject(e);
      }
    };
  });
}

async function trySyncFromPythonSnapshot(
  checkData: any,
  emit: (
    isSyncing: boolean,
    rawPercent: number,
    downloadedSkus: number,
    totalSkus: number,
    etaSeconds: number | null,
    statusText: string,
    stage: SyncProgressDetails["stage"],
    activeWorkers?: number
  ) => void,
  serverVersion: string,
  expectedTotalHint: number
): Promise<boolean> {
  const snapshotUrl = typeof checkData?.snapshotUrl === "string" ? checkData.snapshotUrl : "";
  if (!snapshotUrl || typeof DecompressionStream === "undefined") {
    return false;
  }

  try {
    const t0 = Date.now();
    const knownTotal = Number(checkData.snapshotTotalSkus || expectedTotalHint || 307000);
    const knownGzipBytes = Number(checkData.snapshotGzipBytes || 0);
    const snapshotChunkCount = Number(checkData.snapshotChunkCount || 0);

    // ── JALUR TOL UTAMA (TIER 1A): Multi-Worker Pool (4-6 Worker Paralel + 8 Jalur Download + Relaxed IDB) ──
    const workerRes = await trySyncViaWorkerPool(
      snapshotUrl,
      snapshotChunkCount,
      knownTotal,
      knownGzipBytes,
      emit
    );

    if (workerRes && workerRes.savedSkus >= 1000) {
      localStorage.setItem("suko_server_version", serverVersion);
      localStorage.setItem("suko_dismissed_update", serverVersion);
      localStorage.setItem("suko_db_schema_version", LOCAL_DB_SCHEMA_VERSION);
      localStorage.setItem("suko_models_taxonomy_ver", MODELS_TAXONOMY_VERSION);
      if (checkData.snapshotRevision) {
        localStorage.setItem("suko_snapshot_revision", String(checkData.snapshotRevision));
      }
      if (typeof window !== "undefined") {
        sessionStorage.removeItem(SYNC_BACKOFF_STORAGE_KEY);
      }

      emit(true, 96, workerRes.savedSkus, workerRes.savedSkus, 1, "Menyegarkan indeks cepat di RAM...", "indexing");
      memoryModelsCache = null;
      cachedTaxonomyOverview = null;
      await ensureModelsIndexReady().catch(() => null);

      const totalSec = ((Date.now() - t0) / 1000).toFixed(1);
      emit(
        false,
        100,
        workerRes.savedSkus,
        workerRes.savedSkus,
        0,
        `Selesai dalam ${totalSec}d! (${workerRes.savedSkus.toLocaleString("id-ID")} SKU siap scan).`,
        "done"
      );
      console.log(
        `[OfflineDB-MultiWorker] Sukses sinkron ${workerRes.savedSkus.toLocaleString()} SKU dalam ${totalSec}s`
      );
      return true;
    }

    // ── JALAN ALTERNATIF (TIER 1B): Main-Thread 8-Jalur Paralel + Native IDB Relaxed ──
    emit(true, 6, 0, knownTotal, null, "Mengunduh paket katalog Python (Turso Cloud)...", "downloading", 6);

    let gzBlob: Blob;

    // Mode multi-chunk Turso Storage (1.5 MB/chunk — 6-8 koneksi paralel!)
    if (snapshotUrl.startsWith("/api/storage/") && snapshotChunkCount > 1) {
      const orderedParts: ArrayBuffer[] = new Array(snapshotChunkCount);
      let loadedBytes = 0;
      let nextIdx = 0;
      const CONCURRENCY = Math.min(8, snapshotChunkCount);
      const sep = snapshotUrl.includes("?") ? "&" : "?";

      const runLane = async () => {
        while (true) {
          const idx = nextIdx++;
          if (idx >= snapshotChunkCount) break;
          const r = await fetch(`${snapshotUrl}${sep}chunk=${idx}`, { cache: "force-cache" });
          if (!r.ok) throw new Error(`Chunk ${idx} HTTP ${r.status}`);
          const ab = await r.arrayBuffer();
          orderedParts[idx] = ab;
          loadedBytes += ab.byteLength;
          const totalBytes = knownGzipBytes > 0 ? knownGzipBytes : snapshotChunkCount * 1_500_000;
          const mbDone = (loadedBytes / (1024 * 1024)).toFixed(1);
          const mbTot = (totalBytes / (1024 * 1024)).toFixed(1);
          const dlRatio = Math.min(0.99, loadedBytes / Math.max(1, totalBytes));
          const elapsed = Math.max(0.2, (Date.now() - t0) / 1000);
          const eta = dlRatio > 0.05 ? Math.max(1, elapsed / dlRatio - elapsed + 4) : null;
          emit(
            true,
            6 + dlRatio * 30,
            Math.round(knownTotal * dlRatio * 0.2),
            knownTotal,
            eta,
            `Unduh snapshot Python (${CONCURRENCY} jalur): ${mbDone} / ${mbTot} MB`,
            "downloading",
            CONCURRENCY
          );
        }
      };

      await Promise.all(Array.from({ length: CONCURRENCY }, () => runLane()));
      gzBlob = new Blob(orderedParts);
    } else {
      const res = await fetch(snapshotUrl, { cache: "force-cache" });
      if (!res.ok) return false;

      const totalBytes = Number(res.headers.get("content-length") || knownGzipBytes || 0);

      if (res.body && typeof res.body.getReader === "function") {
        const reader = res.body.getReader();
        const chunks: BlobPart[] = [];
        let loadedBytes = 0;
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            loadedBytes += value.byteLength;
            const mbDone = (loadedBytes / (1024 * 1024)).toFixed(1);
            const mbTot = totalBytes > 0 ? (totalBytes / (1024 * 1024)).toFixed(1) : "?";
            const dlRatio = totalBytes > 0 ? Math.min(0.99, loadedBytes / totalBytes) : 0.5;
            const elapsed = Math.max(0.2, (Date.now() - t0) / 1000);
            const eta = totalBytes > 0 && dlRatio > 0.05 ? Math.max(1, (elapsed / dlRatio) - elapsed + 4) : null;
            emit(
              true,
              6 + dlRatio * 30,
              Math.round(knownTotal * dlRatio * 0.2),
              knownTotal,
              eta,
              `Unduh snapshot Python: ${mbDone} / ${mbTot} MB`,
              "downloading"
            );
          }
        }
        gzBlob = new Blob(chunks);
      } else {
        gzBlob = await res.blob();
      }
    }

    emit(true, 38, 0, knownTotal, 5, "Membuka paket terkompresi Python...", "indexing");
    const decompressedStream = gzBlob.stream().pipeThrough(new DecompressionStream("gzip"));
    const jsonText = await new Response(decompressedStream).text();
    const bundle = JSON.parse(jsonText);

    if (!bundle || !Array.isArray(bundle.products) || bundle.products.length < 1000) {
      return false;
    }

    const dicts = bundle.dicts || {};
    const imgPrefix: string = bundle.imgPrefix || "";
    const getDict = (arr: string[] | undefined, idx: number): string | null =>
      typeof idx === "number" && idx >= 0 && arr && idx < arr.length ? arr[idx] : null;
    const decodeImg = (raw: string | null | undefined): string | null => {
      if (!raw) return null;
      return raw.startsWith("~") ? imgPrefix + raw.slice(1) : raw;
    };

    const rawProds: any[][] = bundle.products;
    const totalSkus = rawProds.length;
    await ensureDbOpenSafe();
    await Promise.all([db.products.clear(), db.models.clear(), db.aliases.clear()]);

    const PROD_BATCH = 25000;
    let savedSkus = 0;
    const writeStart = Date.now();

    const writeProductsTask = (async () => {
      for (let i = 0; i < totalSkus; i += PROD_BATCH) {
        const end = Math.min(i + PROD_BATCH, totalSkus);
        const batchObjs: CachedProduct[] = new Array(end - i);
        for (let j = i; j < end; j++) {
          const r = rawProds[j];
          const imgUrl = decodeImg(r[15]);
          const desc = r[3] || "";
          const colonIdx = desc.indexOf(":");
          batchObjs[j - i] = {
            sku: r[0],
            barcode: r[1] || null,
            article: r[2] || null,
            name: colonIdx > 0 ? desc.slice(0, colonIdx).trim() : desc,
            description: desc,
            brand: getDict(dicts.brands, r[4]),
            dept: getDict(dicts.depts, r[5]),
            color: r[6] || "",
            size: r[7] || "",
            hargaNormal: r[8] ?? 0,
            hargaPromo: r[9] ?? null,
            diskon: getDict(dicts.discounts, r[10]),
            discountType: getDict(dicts.discountTypes, r[11]),
            acara: getDict(dicts.acaras, r[12]),
            stok: r[13] ?? 0,
            toDate: getDict(dicts.toDates, r[14]),
            imageUrl: imgUrl,
          };
        }
        await writeStoreRelaxedNative("products", batchObjs);
        savedSkus += batchObjs.length;
        const elapsedWrite = Math.max(0.2, (Date.now() - writeStart) / 1000);
        const wRatio = Math.min(0.99, savedSkus / totalSkus);
        const etaWrite = wRatio > 0.05 ? Math.max(1, (elapsedWrite / wRatio) - elapsedWrite + 1.5) : null;
        emit(
          true,
          40 + wRatio * 52,
          savedSkus,
          totalSkus,
          etaWrite,
          `Menyimpan ${savedSkus.toLocaleString("id-ID")} / ${totalSkus.toLocaleString("id-ID")} SKU (Turbo IDB)...`,
          "indexing",
          3
        );
      }
    })();

    const writeModelsTask = (async () => {
      if (!Array.isArray(bundle.models) || bundle.models.length === 0) return;
      const rawModels: any[][] = bundle.models;
      const inRamModels: CachedArticleModel[] = new Array(rawModels.length);
      const dbModels: CachedArticleModel[] = new Array(rawModels.length);

      for (let i = 0; i < rawModels.length; i++) {
        const m = rawModels[i];
        const baseObj: CachedArticleModel = {
          key: m[0],
          sku: m[1],
          barcode: m[2] || null,
          article: m[3] || null,
          description: m[4] || "",
          brand: getDict(dicts.brands, m[5]),
          dept: getDict(dicts.depts, m[6]),
          brandGroup: (getDict(dicts.brandGroups, m[7]) || "MUKU") as ResolvedBrandGroup,
          subBrand: getDict(dicts.subBrands, m[8]) || undefined,
          categoryKey: (getDict(dicts.catKeys, m[9]) || "OTHER") as ResolvedCategoryKey,
          color: m[10] || null,
          size: m[11] || null,
          stok: m[12] ?? 0,
          hargaNormal: m[13] ?? 0,
          hargaPromo: m[14] ?? null,
          diskon: getDict(dicts.discounts, m[15]),
          discountType: getDict(dicts.discountTypes, m[16]),
          acara: getDict(dicts.acaras, m[17]),
          toDate: getDict(dicts.toDates, m[18]),
          imageUrl: decodeImg(m[19]),
          articleGroupCount: m[20] ?? 1,
          articleTotalStok: m[21] ?? 0,
          articleColors: Array.isArray(m[22]) ? m[22] : [],
          articleSizes: Array.isArray(m[23]) ? m[23] : [],
          articleHasPromo: Boolean(m[24]),
          articlePromoLabel: m[25] || null,
        };
        dbModels[i] = baseObj;
        inRamModels[i] = sanitizeAndIndexModel(baseObj);
      }

      const MODEL_BATCH = 18000;
      for (let i = 0; i < dbModels.length; i += MODEL_BATCH) {
        await writeStoreRelaxedNative("models", dbModels.slice(i, i + MODEL_BATCH));
      }
      memoryModelsCache = inRamModels;
      cachedTaxonomyOverview = null;
    })();

    const writeAliasesTask = (async () => {
      if (!Array.isArray(bundle.aliases) || bundle.aliases.length === 0) return;
      const aliasObjs: CachedBarcodeAlias[] = bundle.aliases.map((a: any[]) => ({
        barcode: a[0],
        barcodeNorm: a[1],
        sku: a[2],
      }));
      const ALIAS_BATCH = 25000;
      for (let i = 0; i < aliasObjs.length; i += ALIAS_BATCH) {
        await writeStoreRelaxedNative("aliases", aliasObjs.slice(i, i + ALIAS_BATCH));
      }
    })();

    await Promise.all([writeProductsTask, writeModelsTask, writeAliasesTask]);

    localStorage.setItem("suko_server_version", serverVersion);
    localStorage.setItem("suko_dismissed_update", serverVersion);
    localStorage.setItem("suko_db_schema_version", LOCAL_DB_SCHEMA_VERSION);
    localStorage.setItem("suko_models_taxonomy_ver", MODELS_TAXONOMY_VERSION);
    if (checkData.snapshotRevision) {
      localStorage.setItem("suko_snapshot_revision", String(checkData.snapshotRevision));
    }
    if (typeof window !== "undefined") {
      sessionStorage.removeItem(SYNC_BACKOFF_STORAGE_KEY);
    }

    const totalSec = ((Date.now() - t0) / 1000).toFixed(1);
    emit(false, 100, savedSkus, savedSkus, 0, `Selesai dalam ${totalSec}d! (${savedSkus.toLocaleString("id-ID")} SKU siap scan).`, "done");
    console.log(`[OfflineDB-Turbo] Sukses sinkron ${savedSkus.toLocaleString()} SKU via Turbo IDB dalam ${totalSec}s`);
    return true;
  } catch (err) {
    console.warn("[OfflineDB-Python] Gagal memakai CDN snapshot, fallback ke API chunk:", err);
    return false;
  }
}

/**
 * Sinkronisasi Offline Database Berbasis Keyset Cursor & Chunk (Anti-Looping + Estimasi ETA Real-Time)
 * - Memakai single-flight lock (`activeSyncPromise`) agar tidak pernah terjadi download ganda / looping paralel.
 * - Menggunakan keyset cursor (`cursorStok`, `cursorSku`) sehingga chunk akhir (90.000+) tetap instan O(1).
 * - Mengirimkan persentase monotonik (0% -> 100%) & estimasi sisa waktu nyata per batch penulisan.
 */
export async function syncOfflineDatabase(
  onSyncStateChange?: SyncProgressCallback,
  forceSync: boolean = false
): Promise<boolean> {
  if (onSyncStateChange) {
    activeSyncListeners.add(onSyncStateChange);
  }

  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const notifyAll = (
    isSyncing: boolean,
    progress?: number,
    details?: SyncProgressDetails
  ) => {
    for (const cb of activeSyncListeners) {
      try {
        cb(isSyncing, progress, details);
      } catch {}
    }
  };

  activeSyncPromise = (async () => {
    let highestPercent = 0;
    let smoothedEta: number | null = null;

    const emit = (
      isSyncing: boolean,
      rawPercent: number,
      downloadedSkus: number,
      totalSkus: number,
      etaSeconds: number | null,
      statusText: string,
      stage: SyncProgressDetails["stage"],
      activeWorkers?: number
    ) => {
      if (stage === "done") {
        highestPercent = 100;
      } else if (stage === "error") {
        highestPercent = Math.max(0, highestPercent);
      } else {
        highestPercent = Math.max(highestPercent, Math.min(99, Math.round(rawPercent)));
      }

      if (typeof etaSeconds === "number" && isFinite(etaSeconds) && etaSeconds > 0) {
        smoothedEta =
          smoothedEta === null
            ? Math.ceil(etaSeconds)
            : Math.max(1, Math.round(smoothedEta * 0.55 + etaSeconds * 0.45));
      } else if (stage === "done") {
        smoothedEta = 0;
      }

      const details: SyncProgressDetails = {
        percent: stage === "error" ? highestPercent : highestPercent,
        downloadedSkus,
        totalSkus,
        etaSeconds: stage === "checking" ? null : stage === "done" ? 0 : smoothedEta ?? etaSeconds,
        statusText,
        stage,
        activeWorkers,
      };
      notifyAll(isSyncing, details.percent, details);
    };

    try {
      // Cegah auto-looping terus-menerus jika baru saja gagal jaringan/server
      if (!forceSync && typeof window !== "undefined") {
        const backoffUntil = Number(sessionStorage.getItem(SYNC_BACKOFF_STORAGE_KEY) || "0");
        if (backoffUntil > Date.now()) {
          return false;
        }
      } else if (forceSync && typeof window !== "undefined") {
        sessionStorage.removeItem(SYNC_BACKOFF_STORAGE_KEY);
      }

      emit(true, 2, 0, 0, null, "Memeriksa pembaruan katalog server...", "checking");

      await ensureDbOpenSafe();
      const count = await db.products.count().catch(() => 0);
      const localVersion = localStorage.getItem("suko_server_version");
      const localDbSchema = localStorage.getItem("suko_db_schema_version");

      const checkRes = await fetch(`/api/check-update?t=${Date.now()}`, { cache: "no-store" });
      if (!checkRes.ok) {
        throw new Error(`HTTP ${checkRes.status} saat cek versi`);
      }
      const checkData = await checkRes.json();

      if (!checkData?.success) {
        throw new Error(checkData?.error || "Respon cek update tidak valid");
      }

      const serverVersion = String(checkData.catalogVersion ?? checkData.lastUpdate ?? "0");
      const lastSnapRev = localStorage.getItem("suko_snapshot_revision");
      const currentSnapRev = checkData.snapshotRevision ? String(checkData.snapshotRevision) : null;
      const needsDownload =
        forceSync ||
        localDbSchema !== LOCAL_DB_SCHEMA_VERSION ||
        localVersion !== serverVersion ||
        count < 80000 ||
        Boolean(forceSync && currentSnapRev && currentSnapRev !== lastSnapRev);

      if (!needsDownload) {
        await ensureModelsIndexReady();
        emit(false, 100, count, count, 0, "Data offline sudah mutakhir.", "done");
        return true;
      }

      // ── TIER 1 (UTAMA): Python Compressed Snapshot via Cloudflare CDN (~5-15 detik, 0 Disk IO Postgres!) ──
      let snapshotOk = await trySyncFromPythonSnapshot(
        checkData,
        emit,
        serverVersion,
        Math.max(count, 307000)
      );
      if (!snapshotOk && checkData?.snapshotUrl) {
        // Retry 1x CDN sebelum jatuh ke mode cadangan (melindungi Disk IO Postgres Supabase)
        await new Promise((r) => setTimeout(r, 1500));
        snapshotOk = await trySyncFromPythonSnapshot(
          checkData,
          emit,
          serverVersion,
          Math.max(count, 307000)
        );
      }
      if (snapshotOk) {
        return true;
      }

      // PROTEKSI DISK IO SUPABASE: Jika HP sudah punya katalog lokal (>= 1.000 SKU) dan bukan paksa manual,
      // JANGAN membombardir PostgreSQL dengan 52 chunk /api/export-products! Tunggu CDN pulih di siklus berikutnya.
      if (!forceSync && count >= 1000) {
        if (typeof window !== "undefined") {
          sessionStorage.setItem(SYNC_BACKOFF_STORAGE_KEY, String(Date.now() + 5 * 60_000));
        }
        emit(false, 100, count, count, 0, "Menggunakan katalog lokal sementara (CDN sedang sibuk).", "done");
        return false;
      }

      // ── TIER 2 (FALLBACK): Chunked Keyset API /api/export-products ──
      emit(true, 4, 0, Math.max(count, 307000), null, "Memulai unduhan data produk (mode cadangan)...", "downloading");

      const CHUNK_LIMIT = 6000;
      const MAX_CHUNKS = 60; // Mendukung hingga 360.000 SKU secara aman
      const downloadStartedAt = Date.now();
      let totalSynced = 0;
      let expectedTotal = Math.max(count, 97546);
      let completedAllChunks = false;
      let cursorStok: number | null = null;
      let cursorSku: string | null = null;

      for (let chunkIdx = 0; chunkIdx < MAX_CHUNKS; chunkIdx++) {
        let result: any = null;
        let lastErr: any = null;

        // Auto-retry hingga 3x dengan backoff bertahap jika jaringan toko kedip
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const cursorQuery =
              cursorStok !== null && cursorSku
                ? `&cursorStok=${encodeURIComponent(String(cursorStok))}&cursorSku=${encodeURIComponent(cursorSku)}`
                : "";
            const res = await fetch(
              `/api/export-products?chunk=${chunkIdx}&limit=${CHUNK_LIMIT}&v=${encodeURIComponent(serverVersion)}${cursorQuery}`,
              { cache: "no-store" }
            );
            if (res.ok) {
              result = await res.json();
              break;
            }
            lastErr = new Error(`HTTP ${res.status}`);
          } catch (err) {
            lastErr = err;
          }
          if (attempt < 2) {
            emit(
              true,
              Math.max(highestPercent, 5),
              totalSynced,
              expectedTotal,
              smoothedEta,
              `Koneksi agak lambat, mencoba ulang bagian ${chunkIdx + 1} (${attempt + 2}/3)...`,
              "downloading"
            );
            await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
          }
        }

        if (!result) {
          throw lastErr || new Error(`Gagal unduh bagian ${chunkIdx + 1}`);
        }

        if (typeof result.totalCount === "number" && result.totalCount > 0) {
          expectedTotal = Math.max(result.totalCount, totalSynced + (result.data?.length || 0));
        }

        if (!result.success || !Array.isArray(result.data) || result.data.length === 0) {
          completedAllChunks = true;
          break;
        }

        await ensureDbOpenSafe();
        const items = result.data;
        const WRITE_BATCH = 3000;
        for (let i = 0; i < items.length; i += WRITE_BATCH) {
          const sub = items.slice(i, i + WRITE_BATCH);
          await db.products.bulkPut(sub);
          totalSynced += sub.length;

          const elapsedSec = Math.max(0.25, (Date.now() - downloadStartedAt) / 1000);
          const ratio = Math.min(0.99, totalSynced / Math.max(expectedTotal, totalSynced, 1));
          const progressVal = 5 + ratio * 84; // 5% .. 89%

          // Mulai hitung ETA yang akurat setelah minimal 1 batch selesai ditulis
          let etaSec: number | null = null;
          if (totalSynced >= 3000 && elapsedSec >= 0.4 && ratio > 0.02) {
            const remainingDownloadSec = (elapsedSec / ratio) - elapsedSec;
            etaSec = Math.max(1, remainingDownloadSec + 2.5); // +2.5 detik estimasi rebuild indeks lokal
          }

          emit(
            true,
            progressVal,
            totalSynced,
            Math.max(expectedTotal, totalSynced),
            etaSec,
            `${totalSynced.toLocaleString("id-ID")} / ${Math.max(expectedTotal, totalSynced).toLocaleString("id-ID")} SKU tersimpan`,
            "downloading"
          );
        }

        if (result.nextCursor?.sku) {
          cursorStok = result.nextCursor.stok ?? 0;
          cursorSku = result.nextCursor.sku;
        } else {
          cursorStok = null;
          cursorSku = null;
        }

        if (!result.hasMore || items.length < CHUNK_LIMIT) {
          completedAllChunks = true;
          break;
        }
      }

      if (!completedAllChunks || totalSynced === 0) {
        throw new Error("Sinkronisasi data belum tuntas");
      }

      emit(true, 91, totalSynced, expectedTotal, 2, "Menyusun index pencarian & katalog cepat...", "indexing");

      await ensureDbOpenSafe();
      const finalCount = await db.products.count().catch(() => totalSynced);
      memoryModelsCache = null;
      await rebuildModelsIndexFromProducts();

      emit(true, 97, finalCount, finalCount, 1, "Menyegarkan model katalog...", "indexing");

      localStorage.setItem("suko_server_version", serverVersion);
      localStorage.setItem("suko_dismissed_update", serverVersion);
      localStorage.setItem("suko_db_schema_version", LOCAL_DB_SCHEMA_VERSION);
      localStorage.setItem("suko_models_taxonomy_ver", MODELS_TAXONOMY_VERSION);
      if (typeof window !== "undefined") {
        sessionStorage.removeItem(SYNC_BACKOFF_STORAGE_KEY);
      }

      emit(false, 100, finalCount, finalCount, 0, "Selesai! Semua data siap digunakan.", "done");
      console.log(`[OfflineDB] Berhasil sync ${totalSynced.toLocaleString()} produk (Total DB: ${finalCount.toLocaleString()} SKU, versi: ${serverVersion})`);
      return true;
    } catch (e) {
      console.error("Failed to sync offline DB:", e);
      if (typeof window !== "undefined") {
        sessionStorage.setItem(SYNC_BACKOFF_STORAGE_KEY, String(Date.now() + 90_000));
      }
      emit(false, highestPercent, 0, 0, null, "Sinkronisasi tertunda karena jaringan/server.", "error");
      return false;
    } finally {
      activeSyncPromise = null;
      if (onSyncStateChange) {
        activeSyncListeners.delete(onSyncStateChange);
      }
      activeSyncListeners.clear();
    }
  })();

  return activeSyncPromise;
}

/**
 * Pencarian Pintar Offline (SKU, Barcode, Artikel, maupun 30% Nama Deskripsi)
 * Digunakan saat internet toko mati/lambat agar kasir tetap bisa mencari manual
 */
export type LocalSubBrandCount = SubBrandCount;
export type LocalBrandShowcaseSection = BrandShowcaseSection<CachedArticleModel>;
export type LocalCategoryShowcaseSection = CategoryShowcaseSection<CachedArticleModel>;

export interface LocalQueryResponse {
  data: CachedArticleModel[];
  singleMatch?: CachedArticleModel | null;
  total: number;
  totalSkus: number;
  promoCount?: number;
  page: number;
  totalPages: number;
  brandCounts: Record<BrandGroupKey, number>;
  categoryCounts: Record<CategoryKey, number>;
  genderCounts: Record<GenderKey, number>;
  subBrandCounts?: LocalSubBrandCount[];
  brandShowcaseSections?: LocalBrandShowcaseSection[];
  categoryShowcaseSections?: LocalCategoryShowcaseSection[];
  sectionMode?: "BRAND_PAGES" | "CATEGORY_PAGES" | "LIST";
}

function getTodayWibDateStr(): string {
  return new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

export function isLocalPromoActive(m: Pick<CachedArticleModel, "articleHasPromo" | "hargaPromo" | "hargaNormal" | "diskon" | "discountType" | "acara" | "toDate">): boolean {
  if (!m) return false;
  if (m.toDate) {
    const dp = String(m.toDate).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dp) && getTodayWibDateStr() > dp) {
      return false;
    }
  }
  const hasPrice = Boolean(m.hargaPromo && Number(m.hargaPromo) > 0 && (!m.hargaNormal || Number(m.hargaPromo) < Number(m.hargaNormal)));
  const hasDiskon = Boolean(
    m.diskon &&
      String(m.diskon).trim() !== "" &&
      String(m.diskon).trim() !== "0" &&
      String(m.diskon).trim() !== "0%" &&
      !isNormalPriceTerm(m.diskon)
  );
  const hasDiscountType = Boolean(
    m.discountType &&
      !isNormalPriceTerm(m.discountType)
  );
  const hasRealPromo = hasPrice || hasDiskon || hasDiscountType;
  return Boolean(m.articleHasPromo || hasRealPromo);
}

/**
 * Mesin kueri instan ~5-10ms di memori HP atas 17k+ model per artikel (~97.546 SKU).
 * Mengembalikan paginasi per Brand (untuk Mu+Ku), per Kategori (untuk SUKO/ZES), & filter tanpa delay jaringan!
 */
export function getEffectiveModelPrice(m: Pick<CachedArticleModel, "hargaNormal" | "hargaPromo" | "toDate">): number {
  const normal = Number(m?.hargaNormal || 0);
  const promo = Number(m?.hargaPromo || 0);
  let expired = false;
  if (m?.toDate) {
    const dp = String(m.toDate).trim().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(dp) && getTodayWibDateStr() > dp) {
      expired = true;
    }
  }
  if (!expired && promo > 0 && (normal <= 0 || promo < normal)) {
    return promo;
  }
  return normal > 0 ? normal : 0;
}

export async function queryLocalModelsInstant({
  query = "",
  brandGroup = "ALL",
  category = "ALL",
  subBrand = "",
  gender = "ALL",
  page = 1,
  limit = 20,
  groupSections = true,
  onlyPromo = false,
  minPrice = 0,
  maxPrice = 0,
  priceSort = "DEFAULT",
}: {
  query?: string;
  brandGroup?: BrandGroupKey;
  category?: CategoryKey;
  subBrand?: string;
  gender?: GenderKey;
  page?: number;
  limit?: number;
  groupSections?: boolean;
  onlyPromo?: boolean;
  minPrice?: number;
  maxPrice?: number;
  priceSort?: "DEFAULT" | "ASC" | "DESC";
}): Promise<LocalQueryResponse | null> {
  const models = await ensureModelsIndexReady();
  if (!models || models.length < 1000) return null;

  const trimmed = query.trim();
  const upper = trimmed.toUpperCase();
  const subBrandUpper = subBrand.trim().toUpperCase();
  const isDummy = trimmed.toLowerCase().includes("dummy");

  let baseMatched: CachedArticleModel[] = [];

  if (trimmed) {
    const isPureLongDigitCode = /^\d{8,20}$/.test(trimmed);
    const isStrictAlnumCode =
      !/\s/.test(trimmed) &&
      /^(?=(?:.*\d){4,})[A-Z0-9\-._/]{6,24}$/i.test(trimmed);

    // 1. Cek exact article / sku / barcode match jika tidak sedang memfilter taxonomy / harga
    if (brandGroup === "ALL" && category === "ALL" && !subBrandUpper && gender === "ALL" && minPrice <= 0 && maxPrice <= 0 && page === 1 && !/\s/.test(upper)) {
      const candidateSet = new Set<string>([upper]);
      if (/^\d+$/.test(upper)) {
        const stripped = upper.replace(/^0+/, "");
        if (stripped) candidateSet.add(stripped);
        if (upper.length === 12) candidateSet.add(`0${upper}`);
        if (upper.length === 13 && upper.startsWith("0")) candidateSet.add(upper.slice(1));
      }
      const exactArts = models.filter(
        (m) =>
          (m.article && m.article.toUpperCase() === upper) ||
          candidateSet.has(m.sku.toUpperCase()) ||
          (m.barcode && candidateSet.has(m.barcode.toUpperCase()))
      );
      if (exactArts.length === 1) {
        const hitSubBrand = exactArts[0].subBrand || getNormalizedSubBrand(exactArts[0]);
        const hitGender = exactArts[0].genderKey || classifyProductGender(exactArts[0]);
        const exactGenderCounts = { ...createEmptyGenderCounts(), ALL: 1 };
        if (hitGender in exactGenderCounts) {
          exactGenderCounts[hitGender as GenderKey] = 1;
        }
        return {
          data: exactArts,
          singleMatch: exactArts[0],
          total: 1,
          totalSkus: exactArts[0].articleGroupCount || 1,
          page: 1,
          totalPages: 1,
          brandCounts: { ALL: 1, SUKO: 0, MUKU: 0, ZES: 0, [exactArts[0].brandGroup]: 1 },
          categoryCounts: {
            ...createEmptyCategoryCounts(),
            ALL: 1,
            [exactArts[0].categoryKey]: 1,
          },
          genderCounts: exactGenderCounts,
          subBrandCounts:
            exactArts[0].brandGroup === "MUKU"
              ? [{ name: hitSubBrand, count: 1, photoCount: exactArts[0].imageUrl ? 1 : 0 }]
              : [],
        };
      }
    }

    if (isPureLongDigitCode || isStrictAlnumCode) {
      // Barcode EAN/UPC (8-20 digit) & kode QR/hangtag alfanumerik (misal 2663005FS, S2L1536G1)
      // TIDAK BOLEH jatuh ke fuzzy 3 huruf ("266")! Jika belum ada exact match lokal -> biarkan kosong
      // supaya app langsung tembak /api/product -> Live StoreHub SUKO & Mu+Ku Auto-Scan!
      baseMatched = [];
    } else {
      const expanded = expandRetailQuery(trimmed);
      const terms = expanded.allExpandedTerms.filter((t) => t.length >= 2);
      const sub3 =
        expanded.spaceless.length >= 3 && !/\d/.test(expanded.spaceless)
          ? expanded.spaceless.slice(0, 3)
          : "";

      const scored: { item: CachedArticleModel; score: number }[] = [];
      for (let i = 0; i < models.length; i++) {
        const m = models[i];
        const hay = m._searchHay || "";
        if (!isDummy && (hay.includes("SKU DUMMY") || (m.article || "").toUpperCase().includes("DUMMY"))) {
          continue;
        }

        let quickHit = false;
        for (let t = 0; t < terms.length; t++) {
          if (hay.includes(terms[t])) {
            quickHit = true;
            break;
          }
        }
        if (!quickHit && sub3 && hay.includes(sub3)) quickHit = true;
        if (!quickHit) continue;

        const s = computeProductRelevanceScore(m, expanded, isDummy);
        if (s >= 35) {
          scored.push({ item: m, score: s });
        }
      }

      scored.sort((a, b) => {
        if (b.score !== a.score) return b.score - a.score;
        if (b.item.articleTotalStok !== a.item.articleTotalStok) {
          return b.item.articleTotalStok - a.item.articleTotalStok;
        }
        return (a.item.description || "").localeCompare(b.item.description || "");
      });
      baseMatched = scored.map((x) => x.item);
    }
  } else {
    baseMatched = models.filter((m) => !isIgnoredCatalogProduct(m));
  }

  // Hitung brandCounts, categoryCounts, & genderCounts secara lintas dimensi
  const brandCounts: Record<BrandGroupKey, number> = { ALL: 0, SUKO: 0, MUKU: 0, ZES: 0 };
  const categoryCounts: Record<CategoryKey, number> = createEmptyCategoryCounts();
  const genderCounts: Record<GenderKey, number> = createEmptyGenderCounts();
  const mukuSubBrandTotals = new Map<string, LocalSubBrandCount>();

  const finalMatched: CachedArticleModel[] = [];
  let totalSkus = 0;

  for (let i = 0; i < baseMatched.length; i++) {
    const m = baseMatched[i];
    if (!isDummy && isIgnoredCatalogProduct(m)) continue;
    const itemSubBrand = m.subBrand || getNormalizedSubBrand(m);
    const itemGender = m.genderKey || classifyProductGender(m);
    const effPrice = getEffectiveModelPrice(m);
    const matchPrice =
      (minPrice <= 0 || effPrice >= minPrice) &&
      (maxPrice <= 0 || (effPrice > 0 && effPrice <= maxPrice));
    const matchBrand = brandGroup === "ALL" || m.brandGroup === brandGroup;
    const matchCat = category === "ALL" || m.categoryKey === category;
    const matchSubBrand =
      !subBrandUpper ||
      itemSubBrand === subBrandUpper ||
      (subBrandUpper === "SUKO" && m.brandGroup === "SUKO") ||
      (subBrandUpper === "ZES" && m.brandGroup === "ZES");
    const matchGender = gender === "ALL" || itemGender === gender;

    if (matchCat && matchGender && matchPrice) {
      brandCounts.ALL += 1;
      brandCounts[m.brandGroup] += 1;
    }
    if (matchBrand && matchSubBrand && matchGender && matchPrice) {
      categoryCounts.ALL += 1;
      categoryCounts[m.categoryKey] += 1;
    }
    if (matchBrand && matchCat && matchSubBrand && matchPrice) {
      genderCounts.ALL += 1;
      if (itemGender in genderCounts) {
        genderCounts[itemGender as GenderKey] += 1;
      }
    }
    if (m.brandGroup === "MUKU" && matchCat && matchGender && matchPrice) {
      const prev = mukuSubBrandTotals.get(itemSubBrand) || {
        name: itemSubBrand,
        count: 0,
        photoCount: 0,
      };
      prev.count += 1;
      if (m.imageUrl) prev.photoCount += 1;
      mukuSubBrandTotals.set(itemSubBrand, prev);
    }
    if (matchBrand && matchCat && matchSubBrand && matchGender && matchPrice) {
      finalMatched.push(m);
      totalSkus += m.articleGroupCount || 1;
    }
  }

  const promoCount = finalMatched.reduce((acc, item) => (isLocalPromoActive(item) ? acc + 1 : acc), 0);
  let workingList = onlyPromo ? finalMatched.filter((item) => isLocalPromoActive(item)) : finalMatched;
  if (priceSort === "ASC" || priceSort === "DESC") {
    workingList = [...workingList].sort((a, b) => {
      const pa = getEffectiveModelPrice(a);
      const pb = getEffectiveModelPrice(b);
      if (pa <= 0 && pb > 0) return 1;
      if (pb <= 0 && pa > 0) return -1;
      if (pa !== pb) return priceSort === "ASC" ? pa - pb : pb - pa;
      if ((b.imageUrl ? 1 : 0) !== (a.imageUrl ? 1 : 0)) return (b.imageUrl ? 1 : 0) - (a.imageUrl ? 1 : 0);
      return (b.articleTotalStok || 0) - (a.articleTotalStok || 0);
    });
  }
  const workingTotalSkus = onlyPromo
    ? workingList.reduce((acc, item) => acc + (item.articleGroupCount || 1), 0)
    : totalSkus;
  const workingSubBrandCounts = onlyPromo
    ? sortSubBrandStats(
        Array.from(
          workingList.reduce((mp, m) => {
            if (m.brandGroup === "MUKU") {
              const sb = m.subBrand || getNormalizedSubBrand(m);
              const prev = mp.get(sb) || { name: sb, count: 0, photoCount: 0 };
              prev.count += 1;
              if (m.imageUrl) prev.photoCount += 1;
              mp.set(sb, prev);
            }
            return mp;
          }, new Map<string, LocalSubBrandCount>()).values()
        ),
        (x) => x.name
      )
    : sortSubBrandStats(Array.from(mukuSubBrandTotals.values()), (x) => x.name);

  const subBrandCounts = workingSubBrandCounts;
  const total = workingList.length;
  const effectiveGroupSections = groupSections && priceSort === "DEFAULT";

  // Mode 1: Toko Multibrand Mu+Ku (tanpa merk spesifik): paginasi STRICT PER BRAND (8 brand/halaman, anti-dobel lintas page!)
  if (brandGroup === "MUKU" && !subBrandUpper && effectiveGroupSections && workingList.length > 0) {
    const brandPages = paginateBrandSections(workingList, page, 8, 5);
    return {
      data: brandPages.sections.flatMap((s) => s.items),
      total,
      totalSkus: workingTotalSkus,
      promoCount,
      page: brandPages.page,
      totalPages: brandPages.totalPages,
      brandCounts,
      categoryCounts,
      genderCounts,
      subBrandCounts,
      brandShowcaseSections: brandPages.sections,
      sectionMode: "BRAND_PAGES",
    };
  }

  // Mode 2: Monostore SUKO / ZES atau merk spesifik Mu+Ku pada tab Semua Kategori:
  // Paginasi STRICT PER KATEGORI (5 kategori/halaman, tiap kategori hanya muncul 1x — tidak pernah dobel di Hal 1, 2, dst!)
  if (
    (brandGroup === "SUKO" || brandGroup === "ZES" || (brandGroup === "MUKU" && Boolean(subBrandUpper))) &&
    category === "ALL" &&
    !trimmed &&
    effectiveGroupSections &&
    workingList.length > 0
  ) {
    const catPages = paginateCategorySections(workingList, page, 5, 5);
    return {
      data: catPages.sections.flatMap((s) => s.items),
      total,
      totalSkus: workingTotalSkus,
      promoCount,
      page: catPages.page,
      totalPages: catPages.totalPages,
      brandCounts,
      categoryCounts,
      genderCounts,
      subBrandCounts,
      categoryShowcaseSections: catPages.sections,
      sectionMode: "CATEGORY_PAGES",
    };
  }

  // Mode 3: Daftar Artikel Berurutan (per kategori terpilih, hasil pencarian teks, atau mode Semua Artikel)
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(Math.max(1, page), totalPages);
  const skip = (safePage - 1) * limit;

  return {
    data: workingList.slice(skip, skip + limit),
    total,
    totalSkus: workingTotalSkus,
    promoCount,
    page: safePage,
    totalPages,
    brandCounts,
    categoryCounts,
    genderCounts,
    subBrandCounts,
    sectionMode: "LIST",
  };
}

/**
 * Pencarian Pintar Offline (memanfaatkan memori model pre-grouped jika siap)
 */
export async function searchOfflineSmart(
  rawInput: string,
  limit: number = 25,
  brandGroup: BrandGroupKey = "ALL",
  category: CategoryKey = "ALL"
): Promise<CachedArticleModel[]> {
  try {
    const fast = await queryLocalModelsInstant({ query: rawInput, brandGroup, category, page: 1, limit });
    if (fast) return fast.data;
    return [];
  } catch (e) {
    console.warn("[OfflineDB] Gagal mencari offline smart:", e);
    return [];
  }
}

/**
 * Menjelajah katalog lokal per Brand Concept (SUKO/Mu+Ku/ZES) & Kategori
 */
export async function browseOfflineCatalog(
  brandGroup: BrandGroupKey = "ALL",
  category: CategoryKey = "ALL",
  limit: number = 40
): Promise<CachedArticleModel[]> {
  try {
    const fast = await queryLocalModelsInstant({ query: "", brandGroup, category, page: 1, limit });
    if (fast) return fast.data;
    return [];
  } catch (e) {
    console.warn("[OfflineDB] Gagal jelajah katalog offline:", e);
    return [];
  }
}

export async function getLocalTaxonomyOverview(): Promise<{
  brandCounts: Record<BrandGroupKey, number>;
  categoryCounts: Record<CategoryKey, number>;
  genderCounts: Record<GenderKey, number>;
  subBrandCounts?: LocalSubBrandCount[];
} | null> {
  if (cachedTaxonomyOverview) return cachedTaxonomyOverview;
  try {
    const models = await ensureModelsIndexReady();
    if (!models || models.length < 1000) return null;

    const brandCounts: Record<BrandGroupKey, number> = { ALL: 0, SUKO: 0, MUKU: 0, ZES: 0 };
    const categoryCounts: Record<CategoryKey, number> = createEmptyCategoryCounts();
    const genderCounts: Record<GenderKey, number> = createEmptyGenderCounts();
    const mukuSubBrandTotals = new Map<string, LocalSubBrandCount>();

    for (let i = 0; i < models.length; i++) {
      const m = models[i];
      if (isIgnoredCatalogProduct(m)) continue;
      brandCounts.ALL += 1;
      brandCounts[m.brandGroup] += 1;
      categoryCounts.ALL += 1;
      categoryCounts[m.categoryKey] += 1;
      genderCounts.ALL += 1;
      const gKey = m.genderKey || classifyProductGender(m);
      if (gKey in genderCounts) {
        genderCounts[gKey as GenderKey] += 1;
      }
      if (m.brandGroup === "MUKU") {
        const itemSubBrand = m.subBrand || getNormalizedSubBrand(m);
        const prev = mukuSubBrandTotals.get(itemSubBrand) || {
          name: itemSubBrand,
          count: 0,
          photoCount: 0,
        };
        prev.count += 1;
        if (m.imageUrl) prev.photoCount += 1;
        mukuSubBrandTotals.set(itemSubBrand, prev);
      }
    }

    const subBrandCounts = sortSubBrandStats(Array.from(mukuSubBrandTotals.values()), (x) => x.name);
    cachedTaxonomyOverview = { brandCounts, categoryCounts, genderCounts, subBrandCounts };
    return cachedTaxonomyOverview;
  } catch {
    return null;
  }
}

/** Perbarui foto URL pada Dexie & RAM cache lokal setelah auto-heal dari server berhasil */
export async function updateOfflineFamilyImages(
  updatedItems: Array<{ sku: string; imageUrl?: string | null; images?: string[] }>,
  article?: string | null
): Promise<void> {
  if (!updatedItems || updatedItems.length === 0) return;
  try {
    await ensureDbOpenSafe();
    const bySku = new Map(updatedItems.map((it) => [it.sku, it]));
    const skus = Array.from(bySku.keys());

    const existingProds = await db.products.bulkGet(skus);
    const toPut: CachedProduct[] = [];
    for (let i = 0; i < existingProds.length; i++) {
      const ex = existingProds[i];
      if (!ex) continue;
      const upd = bySku.get(ex.sku);
      if (!upd) continue;
      const nextImg = upd.imageUrl || (upd.images && upd.images[0]) || ex.imageUrl;
      const nextGallery = upd.images && upd.images.length > 0 ? upd.images : nextImg ? [nextImg] : ex.images;
      toPut.push({
        ...ex,
        imageUrl: nextImg,
        images: nextGallery,
      });
    }
    if (toPut.length > 0) {
      await db.products.bulkPut(toPut);
    }

    const rep = updatedItems.find((it) => it.imageUrl);
    const repImg = rep?.imageUrl || null;
    if (repImg) {
      const models = await db.models
        .filter((m) => Boolean((article && m.article === article) || bySku.has(m.sku)))
        .toArray();
      if (models.length > 0) {
        const nextModels = models.map((m) => ({
          ...m,
          imageUrl: bySku.get(m.sku)?.imageUrl || repImg,
        }));
        await db.models.bulkPut(nextModels);
        if (memoryModelsCache) {
          const modelMap = new Map(nextModels.map((m) => [m.key, m]));
          memoryModelsCache = memoryModelsCache
            .map((m) => modelMap.get(m.key) || m)
            .sort(compareBrowseItems);
        }
      }
    }
  } catch (err) {
    console.warn("[OfflineDB] Gagal update cache foto lokal:", err);
  }
}

/** Tempelkan foto yang baru ditemukan ke model artikel di RAM + IndexedDB (kartu katalog tidak abu-abu lagi, tanpa re-download snapshot) */
export async function patchLocalModelImage(
  article: string | null | undefined,
  sku: string | null | undefined,
  rawUrl: string | null | undefined,
  forceOverwrite: boolean = false
): Promise<void> {
  const url = sanitizeRetailImageUrl(rawUrl);
  if (!url || !sku) return;
  try {
    const art = isValidRetailArticle(article, sku) ? String(article).trim().toUpperCase() : "";
    const matches = (m: CachedArticleModel) =>
      art ? String(m.article || "").trim().toUpperCase() === art : m.sku === sku;
    const toPut: CachedArticleModel[] = [];
    if (memoryModelsCache) {
      for (let i = 0; i < memoryModelsCache.length; i++) {
        const m = memoryModelsCache[i];
        if ((!forceOverwrite && m.imageUrl) || !matches(m)) continue;
        m.imageUrl = url;
        toPut.push(m);
      }
    }
    if (toPut.length === 0 && !memoryModelsCache) {
      await ensureDbOpenSafe();
      const rows = await db.models
        .filter((m) => (forceOverwrite || !m.imageUrl) && matches(m))
        .toArray();
      rows.forEach((m) => toPut.push({ ...m, imageUrl: url }));
    }
    if (toPut.length > 0) {
      await ensureDbOpenSafe();
      await db.models
        .bulkPut(toPut.map(({ _searchHay, ...rest }) => rest as CachedArticleModel))
        .catch(() => {});
    }
  } catch (err) {
    console.warn("[OfflineDB] Gagal patch foto model lokal:", err);
  }
}
