/**
 * API Publik E-Commerce: GET /api/shop/product/[article]
 * ============================================================================
 * Mengembalikan detail 1 artikel & seluruh varian Warna/Size untuk modal Shopee.
 * ZERO STOCK-NUMBER LEAKAGE: Setiap varian HANYA membawa `isReady: boolean`,
 * tidak pernah mengirim jumlah stok angka ke pelanggan!
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import { prisma as db } from "@/lib/prisma";
import { sanitizeRetailImageUrl, sanitizeRetailImageList } from "@/lib/imageController";
import { signShopImageUrl, signShopImageList } from "@/lib/shopImageGuard";

export const dynamic = "force-dynamic";

function sanitizePrice(val: unknown): number {
  const n = Number(val || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return n >= 1_000_000_000 ? Math.round(n / 1_000_000) : Math.round(n);
}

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

const SIZE_ORDER: Record<string, number> = {
  XXS: 1,
  XS: 2,
  S: 3,
  M: 4,
  L: 5,
  XL: 6,
  XXL: 7,
  "2XL": 7,
  "3XL": 8,
  "100": 10,
  "110": 11,
  "120": 12,
  "130": 13,
  "140": 14,
  "150": 15,
  "160": 16,
  F: 20,
  "FREE SIZE": 20,
};

function compareSizes(a: string, b: string) {
  const oa = SIZE_ORDER[a.toUpperCase()] ?? 99;
  const ob = SIZE_ORDER[b.toUpperCase()] ?? 99;
  if (oa !== ob) return oa - ob;
  return a.localeCompare(b, "id-ID", { numeric: true });
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ article: string }> }
) {
  try {
    const { article } = await params;
    const key = decodeURIComponent(article || "").trim();
    if (!key) {
      return NextResponse.json({ success: false, error: "Kode produk kosong" }, { status: 400 });
    }

    // Cari berdasarkan article terlebih dahulu, fallback ke SKU tunggal bila produk orphan
    let variants = await db.product.findMany({
      where: { article: key },
      select: {
        sku: true,
        article: true,
        description: true,
        brand: true,
        dept: true,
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
      orderBy: [{ color: "asc" }, { size: "asc" }],
      take: 150,
    });

    if (variants.length === 0) {
      const bySku = await db.product.findUnique({
        where: { sku: key },
        select: {
          sku: true,
          article: true,
          description: true,
          brand: true,
          dept: true,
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
      });
      if (bySku) {
        if (bySku.article && bySku.article !== "0" && bySku.article !== "-") {
          variants = await db.product.findMany({
            where: { article: bySku.article },
            select: {
              sku: true,
              article: true,
              description: true,
              brand: true,
              dept: true,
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
        } else {
          variants = [bySku];
        }
      }
    }

    if (variants.length === 0) {
      return NextResponse.json({ success: false, error: "Produk tidak ditemukan" }, { status: 404 });
    }

    const todayWib = new Date(Date.now() + 7 * 60 * 60 * 1000).toISOString().slice(0, 10);
    const first = variants[0];
    const cleanTitle = String(first.description || "").split(":")[0].trim() || first.description;

    const colorImagesMap: Record<string, string[]> = {};
    const allGallery: string[] = [];

    const safeVariants = variants
      .map((v) => {
        const col = String(v.color || "DEFAULT").trim().toUpperCase();
        const sz = String(v.size || "ALL SIZE").trim().toUpperCase();
        const hargaNormal = sanitizePrice(v.hargaNormal);
        const rawPromo = sanitizePrice(v.hargaPromo);
        const validPromo =
          rawPromo > 0 &&
          hargaNormal > 0 &&
          rawPromo < hargaNormal &&
          (!v.toDate || String(v.toDate).slice(0, 10) >= todayWib);
        const imgs = parseImagesList(v.images, v.imageUrl);
        if (!colorImagesMap[col]) colorImagesMap[col] = [];
        for (const u of imgs) {
          if (!colorImagesMap[col].includes(u)) colorImagesMap[col].push(u);
          if (!allGallery.includes(u)) allGallery.push(u);
        }

        // HANYA kirim boolean `isReady` — JANGAN PERNAH kirim angka `stok`!
        return {
          sku: v.sku,
          color: col,
          size: sz,
          isReady: Number(v.stok || 0) > 0,
          hargaNormal,
          hargaPromo: validPromo ? rawPromo : null,
          effectivePrice: validPromo ? rawPromo : hargaNormal,
          discountPct:
            validPromo && hargaNormal > 0
              ? Math.max(1, Math.min(95, Math.round(((hargaNormal - rawPromo) / hargaNormal) * 100)))
              : 0,
          promoLabel: validPromo ? v.diskon || null : null,
          imageUrl: signShopImageUrl(imgs[0] || sanitizeRetailImageUrl(v.imageUrl) || null),
        };
      })
      .sort((a, b) => a.color.localeCompare(b.color) || compareSizes(a.size, b.size));

    const signedColorImages: Record<string, string[]> = {};
    for (const [ck, cUrls] of Object.entries(colorImagesMap)) {
      signedColorImages[ck] = signShopImageList(cUrls);
    }
    const signedGallery = signShopImageList(allGallery);

    const colors = Array.from(new Set(safeVariants.map((v) => v.color)));
    const anyReady = safeVariants.some((v) => v.isReady);

    const bestPromoVariant =
      safeVariants.find((v) => v.isReady && v.hargaPromo) ||
      safeVariants.find((v) => v.hargaPromo) ||
      safeVariants.find((v) => v.isReady) ||
      safeVariants[0];

    const brandUp = `${first.brand || ""} ${first.dept || ""}`.toUpperCase();
    const brandGroup = brandUp.includes("SUKO") ? "SUKO" : brandUp.includes("ZES") ? "ZES" : "MUKU";

    return NextResponse.json({
      success: true,
      product: {
        article: first.article || first.sku,
        repSku: bestPromoVariant?.sku || first.sku,
        title: cleanTitle,
        brand: first.brand || "SUKO",
        brandGroup,
        dept: first.dept || "SUKO",
        isReady: anyReady,
        hargaNormal: bestPromoVariant?.hargaNormal || 0,
        hargaPromo: bestPromoVariant?.hargaPromo || null,
        effectivePrice: bestPromoVariant?.effectivePrice || 0,
        discountPct: bestPromoVariant?.discountPct || 0,
        promoLabel: bestPromoVariant?.promoLabel || null,
        colors,
        colorImages: signedColorImages,
        gallery: signedGallery,
        variants: safeVariants,
      },
    });
  } catch (err: any) {
    console.error("[SHOP PRODUCT DETAIL GET] Error:", err);
    return NextResponse.json(
      { success: false, error: "Gagal memuat detail produk." },
      { status: 500 }
    );
  }
}
