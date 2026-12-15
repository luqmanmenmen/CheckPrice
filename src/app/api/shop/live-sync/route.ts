/**
 * API Publik E-Commerce: POST /api/shop/live-sync
 * ============================================================================
 * Dipicu otomatis ketika pelanggan mengklik sebuah produk di halaman /shop
 * (persis seperti fitur Live Sync + Auto Heal Gambar pada Price Checker!).
 * - Memperbarui stok seluruh varian warna/size langsung dari server ke Turso DB.
 * - Jika foto produk/warna kosong atau rusak, otomatis menarik foto terbaru (`heal-image`).
 * - ZERO STOCK-NUMBER LEAKAGE: Hanya mengembalikan status `isReady: boolean`
 *   ("READY" hijau / "OUT OF STOCK" merah) + URL foto terbaru ke browser pelanggan!
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma as db } from "@/lib/prisma";
import { invokePythonLiveEngine, FastLiveVariantInput } from "@/lib/pyLiveBridge";
import { sanitizeRetailImageList, sanitizeRetailImageUrl } from "@/lib/imageController";
import { signShopImageUrl, signShopImageList } from "@/lib/shopImageGuard";
import { invalidateShopProductsCache } from "@/lib/shopCacheControl";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

function parseImagesList(rawImages: unknown, fallbackUrl?: string | null): string[] {
  const rawList: string[] = [];
  if (Array.isArray(rawImages)) {
    for (const u of rawImages) rawList.push(String(u || ""));
  } else if (typeof rawImages === "string" && rawImages.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(rawImages);
      if (Array.isArray(parsed)) {
        for (const u of parsed) rawList.push(String(u || ""));
      }
    } catch {}
  }
  if (fallbackUrl) {
    if (fallbackUrl.trim().startsWith("[")) {
      try {
        const parsed = JSON.parse(fallbackUrl);
        if (Array.isArray(parsed)) {
          for (const u of parsed) rawList.push(String(u || ""));
        }
      } catch {}
    } else {
      rawList.unshift(fallbackUrl);
    }
  }
  return sanitizeRetailImageList(rawList);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const sku = String(body?.sku || "").trim();
    const article = String(body?.article || "").trim();
    const brandGroup = String(body?.brandGroup || "SUKO").trim().toUpperCase();
    const targetColor = String(body?.targetColor || "").trim();
    const forceHealImage = Boolean(body?.needImageHeal);

    if (!sku && !article) {
      return NextResponse.json({ success: false, error: "SKU atau artikel wajib diisi" }, { status: 400 });
    }

    // 1. Ambil daftar varian saat ini dari DB untuk dikirim ke fast-stock matrix engine
    const currentVariants = await db.product.findMany({
      where: article ? { article } : { sku },
      select: {
        sku: true,
        color: true,
        size: true,
        stok: true,
        imageUrl: true,
        images: true,
      },
      take: 150,
    });

    const primarySku = sku || currentVariants[0]?.sku || "";
    if (!primarySku) {
      return NextResponse.json({ success: false, error: "Produk tidak ditemukan" }, { status: 404 });
    }

    const familyVariants: FastLiveVariantInput[] = currentVariants.map((v) => ({
      sku: v.sku,
      color: v.color,
      size: v.size,
      stok: v.stok,
    }));

    const hasMissingPhoto =
      forceHealImage ||
      currentVariants.some((v) => {
        const imgs = parseImagesList(v.images, v.imageUrl);
        return imgs.length === 0;
      });

    // Jika targetColor diset, cari SKU yang memang milik warna tersebut agar heal-image menarik foto warna yang tepat!
    const normTargetCol = targetColor.toUpperCase();
    const colorMatchedVar = normTargetCol
      ? currentVariants.find((v) => String(v.color || "").trim().toUpperCase() === normTargetCol)
      : null;
    const imageHealSku = colorMatchedVar?.sku || primarySku;

    // 2. Jalankan Paralel:
    //    (a) Live Scan SKU warna aktif -> verifikasi HARGA NORMAL + PROMO AKTIF HARI INI langsung dari server kasir!
    //    (b) Fast Stock Matrix -> perbarui status READY/OOS seluruh warna & size artikel tersebut!
    //    (c) Heal Image (jika foto warna/artikel kosong) -> tarik & simpan foto terbaru!
    const [priceScanRes, stockSyncRes, imageHealRes] = await Promise.allSettled([
      invokePythonLiveEngine(
        {
          action: "scan",
          sku: imageHealSku,
          withImages: false,
          maxSeconds: 5.0,
          preferredAccount: brandGroup === "MUKU" ? "muku" : brandGroup === "SUKO" ? "suko" : undefined,
        },
        { requestUrl: req.url, timeoutMs: 11000 }
      ),
      invokePythonLiveEngine(
        {
          action: "fast-stock",
          sku: primarySku,
          article: article || null,
          brandGroup,
          familyVariants,
        },
        { requestUrl: req.url, timeoutMs: 13000 }
      ),
      hasMissingPhoto
        ? invokePythonLiveEngine(
            {
              action: "heal-image",
              sku: imageHealSku,
              article: article || "",
              targetColor,
              force: forceHealImage,
            },
            { requestUrl: req.url, timeoutMs: 12000 }
          )
        : Promise.resolve(null),
    ]);

    const priceSynced =
      priceScanRes.status === "fulfilled" && Boolean((priceScanRes.value as any)?.success);
    const stockOk =
      priceSynced ||
      (stockSyncRes.status === "fulfilled" && Boolean((stockSyncRes.value as any)?.success));
    const imageHealed =
      imageHealRes.status === "fulfilled" && Boolean((imageHealRes.value as any)?.healed);

    // 3. Baca kembali state terbaru (stok, harga normal, harga promo & foto) dari DB Turso!
    const refreshed = await db.product.findMany({
      where: article ? { article } : { sku: primarySku },
      select: {
        sku: true,
        color: true,
        size: true,
        stok: true,
        hargaNormal: true,
        hargaPromo: true,
        diskon: true,
        toDate: true,
        imageUrl: true,
        images: true,
      },
      take: 150,
    });

    const todayWib = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const sanitizeP = (val: unknown) => {
      const n = Number(val || 0);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return n >= 1_000_000_000 ? Math.round(n / 1_000_000) : Math.round(n);
    };

    const colorImagesMap: Record<string, string[]> = {};
    const allGallery: string[] = [];
    const variantStatusBySku: Record<
      string,
      {
        isReady: boolean;
        hargaNormal: number;
        hargaPromo: number | null;
        effectivePrice: number;
        discountPct: number;
        promoLabel: string | null;
        imageUrl: string | null;
        images: string[];
      }
    > = {};

    let anyReady = false;
    let totalSyncedStockInternal = 0;
    let bestReadyNormal = 0;
    let bestReadyPromo: number | null = null;
    let bestReadyPromoLabel: string | null = null;
    let minReadyEff = 0;
    let maxReadyEff = 0;

    for (const v of refreshed) {
      const col = String(v.color || "DEFAULT").trim().toUpperCase();
      const qtyNum = Math.max(0, Number(v.stok || 0));
      totalSyncedStockInternal += qtyNum;
      const isReady = qtyNum > 0;
      if (isReady) anyReady = true;

      const hNorm = sanitizeP(v.hargaNormal);
      const rawP = sanitizeP(v.hargaPromo);
      const validPromo =
        rawP > 0 &&
        hNorm > 0 &&
        rawP < hNorm &&
        (!v.toDate || String(v.toDate).slice(0, 10) >= todayWib);
      const effPrice = validPromo ? rawP : hNorm;
      const discPct =
        validPromo && hNorm > 0 ? Math.max(1, Math.min(95, Math.round(((hNorm - rawP) / hNorm) * 100))) : 0;
      const pLbl = validPromo ? String(v.diskon || "").trim() || `-${discPct}%` : null;

      if (isReady && effPrice > 0) {
        if (minReadyEff === 0 || effPrice < minReadyEff) {
          minReadyEff = effPrice;
          bestReadyNormal = hNorm;
          bestReadyPromo = validPromo ? rawP : null;
          bestReadyPromoLabel = pLbl;
        }
        if (effPrice > maxReadyEff) maxReadyEff = effPrice;
      }

      const imgs = parseImagesList(v.images, v.imageUrl);
      if (!colorImagesMap[col]) colorImagesMap[col] = [];
      for (const u of imgs) {
        if (!colorImagesMap[col].includes(u)) colorImagesMap[col].push(u);
        if (!allGallery.includes(u)) allGallery.push(u);
      }

      variantStatusBySku[v.sku] = {
        isReady,
        hargaNormal: hNorm,
        hargaPromo: validPromo ? rawP : null,
        effectivePrice: effPrice,
        discountPct: discPct,
        promoLabel: pLbl,
        imageUrl: signShopImageUrl(imgs[0] || sanitizeRetailImageUrl(v.imageUrl) || null),
        images: signShopImageList(imgs),
      };
    }

    const signedColorImages: Record<string, string[]> = {};
    for (const [ck, cUrls] of Object.entries(colorImagesMap)) {
      signedColorImages[ck] = signShopImageList(cUrls);
    }
    const signedGallery = signShopImageList(allGallery);

    // Sinkronkan juga CatalogArticle di Turso Cloud DB (stok + harga/promo + foto utama) & bersihkan cache server!
    if (article && (stockOk || priceSynced || imageHealed || allGallery.length > 0)) {
      const updateData: Record<string, any> = {};
      if (stockOk) {
        updateData.articleTotalStok = totalSyncedStockInternal;
        updateData.stok = totalSyncedStockInternal;
      }
      if (priceSynced && bestReadyNormal > 0) {
        updateData.hargaNormal = bestReadyNormal;
        updateData.hargaPromo = bestReadyPromo;
        updateData.diskon = bestReadyPromoLabel;
        updateData.articlePromoLabel = bestReadyPromoLabel;
        updateData.articleHasPromo = Boolean(bestReadyPromo);
      }
      if (allGallery[0] && imageHealed) {
        updateData.imageUrl = allGallery[0];
      }
      if (Object.keys(updateData).length > 0) {
        await db.catalogArticle
          .updateMany({
            where: { OR: [{ article }, { key: article.toUpperCase() }] },
            data: updateData,
          })
          .catch(() => {});
      } else if (allGallery[0]) {
        await db.catalogArticle
          .updateMany({
            where: {
              OR: [{ article }, { key: article.toUpperCase() }],
              AND: [{ OR: [{ imageUrl: null }, { imageUrl: "" }] }],
            },
            data: { imageUrl: allGallery[0] },
          })
          .catch(() => {});
      }
      if (stockOk || priceSynced || imageHealed) {
        invalidateShopProductsCache();
      }
    }

    return NextResponse.json({
      success: true,
      synced: stockOk,
      priceSynced,
      imageHealed,
      anyReady,
      hasPriceRange: minReadyEff > 0 && maxReadyEff > minReadyEff,
      summaryPrice:
        bestReadyNormal > 0
          ? {
              hargaNormal: bestReadyNormal,
              hargaPromo: bestReadyPromo,
              effectivePrice: bestReadyPromo || bestReadyNormal,
              discountPct:
                bestReadyPromo && bestReadyNormal > 0
                  ? Math.max(1, Math.min(95, Math.round(((bestReadyNormal - bestReadyPromo) / bestReadyNormal) * 100)))
                  : 0,
              promoLabel: bestReadyPromoLabel,
            }
          : null,
      checkedAt: todayWib,
      colorImages: signedColorImages,
      gallery: signedGallery,
      variantStatusBySku,
    });
  } catch (err: any) {
    console.error("[SHOP LIVE-SYNC POST] Error:", err);
    return NextResponse.json(
      { success: false, synced: false, error: "Gagal memeriksa ketersediaan terbaru." },
      { status: 500 }
    );
  }
}
