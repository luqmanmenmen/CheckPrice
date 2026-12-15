/**
 * API Publik E-Commerce: GET /api/shop/products
 * ============================================================================
 * - 100% Publik (pelanggan bisa akses langsung tanpa login karyawan).
 * - ZERO STOCK-NUMBER LEAKAGE: Tidak pernah mengirim angka stok (`stok` / `articleTotalStok`)
 *   ke browser! Hanya mengirim boolean `isReady: true | false` ("READY" vs "OUT OF STOCK").
 * - Mendukung pencarian cerdas, filter kategori, gender/divisi, flash sale/promo, & sorting ala Shopee.
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma as db } from "@/lib/prisma";
import {
  classifyProductGender,
  BrandGroupKey,
  CategoryKey,
  GenderKey,
} from "@/lib/productTaxonomy";
import { sanitizeRetailImageUrl } from "@/lib/imageController";
import { signShopImageUrl } from "@/lib/shopImageGuard";
import {
  SHOP_CACHE_TTL_MS,
  SHOP_CACHE_MAX,
  shopProductsCache,
  getShopReadySetCache,
  setShopReadySetCache,
  ReadyArticlePriceMeta,
} from "@/lib/shopCacheControl";

export const dynamic = "force-dynamic";

function mergeReadyPriceMeta(
  existing: ReadyArticlePriceMeta | undefined,
  hargaNormal: number,
  hargaPromo: number | null,
  promoLabel: string | null
): ReadyArticlePriceMeta {
  const promoValid = hargaPromo !== null && hargaPromo > 0 && hargaNormal > 0 && hargaPromo < hargaNormal;
  const eff = promoValid ? (hargaPromo as number) : hargaNormal;
  const discPct = promoValid && hargaNormal > 0 ? Math.max(1, Math.min(95, Math.round(((hargaNormal - eff) / hargaNormal) * 100))) : 0;

  if (!existing) {
    return {
      minEffectivePrice: eff,
      maxEffectivePrice: eff,
      bestNormalPrice: hargaNormal,
      bestPromoPrice: promoValid ? eff : null,
      bestDiscountPct: discPct,
      bestPromoLabel: promoValid ? promoLabel || `-${discPct}%` : null,
      hasPriceRange: false,
    };
  }

  const nextMin = eff > 0 && (existing.minEffectivePrice <= 0 || eff < existing.minEffectivePrice) ? eff : existing.minEffectivePrice;
  const nextMax = eff > existing.maxEffectivePrice ? eff : existing.maxEffectivePrice;
  const useThisAsBest = eff > 0 && (existing.minEffectivePrice <= 0 || eff < existing.minEffectivePrice);

  return {
    minEffectivePrice: nextMin,
    maxEffectivePrice: nextMax,
    bestNormalPrice: useThisAsBest ? hargaNormal : existing.bestNormalPrice,
    bestPromoPrice: useThisAsBest ? (promoValid ? eff : null) : existing.bestPromoPrice,
    bestDiscountPct: useThisAsBest ? discPct : existing.bestDiscountPct,
    bestPromoLabel: useThisAsBest ? (promoValid ? promoLabel || `-${discPct}%` : null) : existing.bestPromoLabel,
    hasPriceRange: nextMin > 0 && nextMax > nextMin,
  };
}

async function getLiveReadySnapshot(todayWib: string) {
  const hit = getShopReadySetCache();
  if (hit) return hit;

  const activeRows = await db.product.findMany({
    where: { stok: { gt: 0 } },
    select: {
      article: true,
      sku: true,
      hargaNormal: true,
      hargaPromo: true,
      diskon: true,
      toDate: true,
    },
  });

  const articles = new Set<string>();
  const skus = new Set<string>();
  const priceByArticle = new Map<string, ReadyArticlePriceMeta>();
  const priceBySku = new Map<string, ReadyArticlePriceMeta>();

  for (const r of activeRows) {
    const skuKey = String(r.sku || "").trim();
    const hNorm = sanitizePrice(r.hargaNormal);
    const rawP = sanitizePrice(r.hargaPromo);
    const hPromo =
      rawP > 0 && hNorm > 0 && rawP < hNorm && isPromoValidToday(r.toDate, todayWib) ? rawP : null;
    const pLbl = hPromo ? String(r.diskon || "").trim() || null : null;

    if (skuKey) {
      skus.add(skuKey);
      priceBySku.set(skuKey, mergeReadyPriceMeta(priceBySku.get(skuKey), hNorm, hPromo, pLbl));
    }
    if (r.article) {
      const ca = String(r.article).trim().toUpperCase();
      if (ca && ca !== "0" && ca !== "-") {
        articles.add(ca);
        priceByArticle.set(ca, mergeReadyPriceMeta(priceByArticle.get(ca), hNorm, hPromo, pLbl));
      }
    }
  }
  setShopReadySetCache(articles, skus, priceByArticle, priceBySku);
  return { articles, skus, priceByArticle, priceBySku, expiresAt: Date.now() + SHOP_CACHE_TTL_MS };
}

const DUMMY_RE = /^(DUMMY\d*|SUKO123|ITEM TIDAK DIGUNAKAN|0|00|000|-)$/i;

function parseStringArray(val: unknown): string[] {
  if (Array.isArray(val)) {
    return val.map((x) => String(x || "").trim()).filter(Boolean);
  }
  if (typeof val === "string" && val.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return parsed.map((x) => String(x || "").trim()).filter(Boolean);
      }
    } catch {}
  }
  return [];
}

function cleanDisplayTitle(raw: string): string {
  const base = String(raw || "").split(":")[0].trim();
  return base || String(raw || "").trim();
}

function sanitizePrice(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n >= 1_000_000_000 ? Math.round(n / 1_000_000) : Math.round(n);
}

function isPromoValidToday(toDate: string | null | undefined, todayWib: string): boolean {
  if (!toDate) return true;
  const clean = String(toDate).trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return true;
  return clean >= todayWib;
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();
    const rawBrand = (searchParams.get("brand") || "SUKO").toUpperCase();
    const brandGroup: BrandGroupKey =
      rawBrand === "ALL" || rawBrand === "MUKU" || rawBrand === "ZES" || rawBrand === "SUKO"
        ? (rawBrand as BrandGroupKey)
        : "SUKO";
    const category = (searchParams.get("category") || "ALL").toUpperCase() as CategoryKey;
    const gender = (searchParams.get("gender") || "ALL").toUpperCase() as GenderKey;
    const onlyPromo = searchParams.get("onlyPromo") === "1";
    // Default prioritaskan barang READY saja (kecuali caller secara eksplisit kirim onlyReady=0)
    const onlyReady = searchParams.get("onlyReady") !== "0";
    const sort = (searchParams.get("sort") || "RECOMMENDED").toUpperCase();
    const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
    const limit = Math.min(48, Math.max(8, parseInt(searchParams.get("limit") || "24", 10) || 24));

    const cacheKey = `${brandGroup}|${category}|${gender}|${onlyPromo ? 1 : 0}|${onlyReady ? 1 : 0}|${sort}|${q.toLowerCase()}|p=${page}|l=${limit}`;
    const hit = shopProductsCache.get(cacheKey);
    if (hit && Date.now() <= hit.expiresAt) {
      return NextResponse.json({ ...hit.payload, cached: true });
    }

    const where: any = {};
    if (brandGroup !== "ALL") {
      where.brandGroup = brandGroup;
    }
    if (category !== "ALL") {
      where.categoryKey = category;
    }

    const todayWib = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);

    // Ambil paralel CatalogArticle + Snapshot READY & Harga Aktual Varian READY (`Product.stok > 0`)
    const [rows, readySnap] = await Promise.all([
      db.catalogArticle.findMany({
        where,
        orderBy: { sortRank: "asc" },
        take: brandGroup === "SUKO" ? 2500 : 4000,
      }),
      getLiveReadySnapshot(todayWib),
    ]);

    const qLower = q.toLowerCase();
    const qTokens = qLower.split(/\s+/).filter(Boolean);

    const mapped = [];
    const flashSalePool = [];
    const categoryCounts: Record<string, number> = { ALL: 0 };
    const genderCounts: Record<string, number> = { ALL: 0, MEN: 0, LADIES: 0, BOYS: 0, GIRLS: 0 };

    for (const row of rows) {
      const artCode = String(row.article || row.sku || "").trim().toUpperCase();
      const descRaw = String(row.description || "").trim();
      const descUp = descRaw.toUpperCase();
      if (
        !artCode ||
        DUMMY_RE.test(artCode) ||
        descUp.includes("SKU DUMMY") ||
        descUp.includes("ITEM TIDAK DIGUNAKAN")
      ) {
        continue;
      }

      const isReady = readySnap.articles.has(artCode) || readySnap.skus.has(String(row.sku || "").trim());
      const readyPriceMeta = readySnap.priceByArticle.get(artCode) || readySnap.priceBySku.get(String(row.sku || "").trim());

      // Prioritaskan harga & promo KHUSUS dari varian yang benar-benar READY (0% promo warna habis menipu di kartu depan!)
      const hargaNormal = readyPriceMeta?.bestNormalPrice || sanitizePrice(row.hargaNormal);
      const rawPromo = readyPriceMeta
        ? (readyPriceMeta.bestPromoPrice || 0)
        : sanitizePrice(row.hargaPromo);
      const promoActive = readyPriceMeta
        ? Boolean(readyPriceMeta.bestPromoPrice && readyPriceMeta.bestPromoPrice < hargaNormal)
        : rawPromo > 0 && hargaNormal > 0 && rawPromo < hargaNormal && isPromoValidToday(row.toDate, todayWib);
      const effectivePrice = promoActive ? rawPromo : hargaNormal;
      const discountPct =
        promoActive && hargaNormal > 0
          ? Math.max(1, Math.min(95, Math.round(((hargaNormal - rawPromo) / hargaNormal) * 100)))
          : 0;
      const hasPriceRange = Boolean(readyPriceMeta?.hasPriceRange);
      const resolvedPromoLabel = promoActive
        ? readyPriceMeta?.bestPromoLabel || row.articlePromoLabel || row.diskon || `Hemat ${discountPct}%`
        : null;

      const resolvedGender = classifyProductGender(row);
      const rawCleanImage = sanitizeRetailImageUrl(row.imageUrl);
      const cleanImage = signShopImageUrl(rawCleanImage);
      const colors = parseStringArray(row.articleColors);
      const sizes = parseStringArray(row.articleSizes);
      const title = cleanDisplayTitle(descRaw);

      // Hitung jumlah kategori & gender untuk filter bar (sebelum filter search)
      categoryCounts.ALL += 1;
      categoryCounts[row.categoryKey] = (categoryCounts[row.categoryKey] || 0) + 1;
      genderCounts.ALL += 1;
      if (resolvedGender in genderCounts) {
        genderCounts[resolvedGender] += 1;
      }

      // Kumpulkan kandidat Flash Sale (punya foto bersih + ready + promo besar)
      if (promoActive && isReady && cleanImage && discountPct >= 15) {
        flashSalePool.push({
          key: row.key,
          article: artCode,
          sku: row.sku,
          title,
          brandGroup: row.brandGroup,
          subBrand: row.subBrand,
          categoryKey: row.categoryKey,
          gender: resolvedGender,
          imageUrl: cleanImage,
          hargaNormal,
          hargaPromo: rawPromo,
          effectivePrice,
          discountPct,
          hasPriceRange,
          promoLabel: resolvedPromoLabel,
          colors: colors.slice(0, 8),
          sizes: sizes.slice(0, 8),
          variantCount: row.articleGroupCount || 1,
          isReady: true,
        });
      }

      if (gender !== "ALL" && resolvedGender !== gender) continue;
      if (onlyPromo && !promoActive) continue;
      if (onlyReady && !isReady) continue;

      if (qTokens.length > 0) {
        const hay = `${artCode} ${row.sku} ${title} ${row.subBrand} ${row.dept || ""} ${colors.join(" ")}`.toLowerCase();
        const allMatch = qTokens.every((t) => hay.includes(t));
        if (!allMatch) continue;
      }

      mapped.push({
        key: row.key,
        article: artCode,
        sku: row.sku,
        title,
        brandGroup: row.brandGroup,
        subBrand: row.subBrand,
        categoryKey: row.categoryKey,
        gender: resolvedGender,
        imageUrl: cleanImage,
        hargaNormal,
        hargaPromo: promoActive ? rawPromo : null,
        effectivePrice,
        discountPct,
        hasPriceRange,
        promoLabel: resolvedPromoLabel,
        colors: colors.slice(0, 10),
        sizes: sizes.slice(0, 10),
        variantCount: row.articleGroupCount || 1,
        isReady,
        _sortRank: row.sortRank || 999999,
      });
    }

    // Pengurutan ala Shopee: Rekomendasi (Ready + Foto + Promo dulu), Diskon Terbesar, Harga Termurah/Termahal
    mapped.sort((a, b) => {
      if (sort === "PRICE_ASC") {
        if (a.isReady !== b.isReady) return a.isReady ? -1 : 1;
        return (a.effectivePrice || 9999999) - (b.effectivePrice || 9999999);
      }
      if (sort === "PRICE_DESC") {
        if (a.isReady !== b.isReady) return a.isReady ? -1 : 1;
        return (b.effectivePrice || 0) - (a.effectivePrice || 0);
      }
      if (sort === "DISCOUNT") {
        if (a.isReady !== b.isReady) return a.isReady ? -1 : 1;
        if (b.discountPct !== a.discountPct) return b.discountPct - a.discountPct;
        return (Boolean(b.imageUrl) ? 1 : 0) - (Boolean(a.imageUrl) ? 1 : 0);
      }
      // RECOMMENDED: Ready & punya foto selalu di atas OOS/tanpa foto
      if (a.isReady !== b.isReady) return a.isReady ? -1 : 1;
      const aHasImg = a.imageUrl ? 1 : 0;
      const bHasImg = b.imageUrl ? 1 : 0;
      if (aHasImg !== bHasImg) return bHasImg - aHasImg;
      if ((a.discountPct > 0) !== (b.discountPct > 0)) return a.discountPct > 0 ? -1 : 1;
      return a._sortRank - b._sortRank;
    });

    flashSalePool.sort((a, b) => b.discountPct - a.discountPct || a.effectivePrice - b.effectivePrice);

    const total = mapped.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const safePage = Math.min(page, totalPages);
    const items = mapped
      .slice((safePage - 1) * limit, safePage * limit)
      .map(({ _sortRank, ...rest }) => rest);

    const payload = {
      success: true,
      items,
      flashSale: page === 1 && !q ? flashSalePool.slice(0, 12) : [],
      meta: {
        total,
        page: safePage,
        limit,
        totalPages,
        brandGroup,
        category,
        gender,
        onlyPromo,
        onlyReady,
        categoryCounts,
        genderCounts,
      },
    };

    if (shopProductsCache.size >= SHOP_CACHE_MAX) {
      const oldest = shopProductsCache.keys().next().value;
      if (oldest !== undefined) shopProductsCache.delete(oldest);
    }
    shopProductsCache.set(cacheKey, { payload, expiresAt: Date.now() + SHOP_CACHE_TTL_MS });

    return NextResponse.json(payload);
  } catch (err: any) {
    console.error("[SHOP PRODUCTS GET] Error:", err);
    return NextResponse.json(
      { success: false, error: "Gagal memuat katalog toko online." },
      { status: 500 }
    );
  }
}
