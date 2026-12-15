import { NextResponse } from "next/server";
import { prisma as db } from "@/lib/prisma";
import { invokePythonLiveEngine } from "@/lib/pyLiveBridge";
import { sanitizeRetailImageUrl } from "@/lib/imageController";
import { invalidateShopProductsCache } from "@/lib/shopCacheControl";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

export async function POST(req: Request) {
  try {
    const body = await req.json().catch(() => ({}));
    const sku = typeof body?.sku === "string" ? body.sku.trim() : "";
    const article = typeof body?.article === "string" ? body.article.trim() : "";
    const barcode = typeof body?.barcode === "string" ? body.barcode.trim() : "";
    const targetColor = typeof body?.targetColor === "string" ? body.targetColor.trim() : "";
    const force = Boolean(body?.force);

    if (!sku && !article && !barcode) {
      return NextResponse.json(
        { success: false, healed: false, error: "sku atau article wajib diisi" },
        { status: 400 }
      );
    }

    const result: any = await invokePythonLiveEngine(
      { action: "heal-image", sku, article, barcode, targetColor, force },
      { requestUrl: req.url, timeoutMs: 14000 }
    );

    // Pastikan foto yang baru ditemukan langsung tersimpan permanen di CatalogArticle Turso Cloud & flush cache /shop!
    const cleanImg = sanitizeRetailImageUrl(result?.imageUrl || result?.images?.[0]);
    if (result?.healed && cleanImg) {
      const artCode = String(article || result?.data?.article || "").trim();
      const targetSku = String(sku || result?.data?.sku || "").trim();
      try {
        if (artCode && artCode !== "0" && artCode !== "-") {
          await db.catalogArticle.updateMany({
            where: force
              ? { OR: [{ article: artCode }, { key: artCode.toUpperCase() }, ...(targetSku ? [{ sku: targetSku }] : [])] }
              : {
                  AND: [
                    { OR: [{ article: artCode }, { key: artCode.toUpperCase() }, ...(targetSku ? [{ sku: targetSku }] : [])] },
                    { OR: [{ imageUrl: null }, { imageUrl: "" }] },
                  ],
                },
            data: { imageUrl: cleanImg },
          });
        } else if (targetSku) {
          await db.catalogArticle.updateMany({
            where: force
              ? { sku: targetSku }
              : { sku: targetSku, OR: [{ imageUrl: null }, { imageUrl: "" }] },
            data: { imageUrl: cleanImg },
          });
        }
      } catch {}
      invalidateShopProductsCache();
    }

    return NextResponse.json(result);
  } catch (err: any) {
    console.error("[API HEAL-IMAGE] Error:", err);
    return NextResponse.json(
      { success: false, healed: false, error: "Gagal memulihkan foto produk" },
      { status: 500 }
    );
  }
}
