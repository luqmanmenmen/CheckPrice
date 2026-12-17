/**
 * Admin API Notifikasi Selisih Harga (File Promo Excel ≠ Server Kasir):
 * GET  /api/admin/price-mismatch  -> Ambil daftar produk yang selisih harga
 * POST /api/admin/price-mismatch  -> Tandai sudah dicek (resolve 1 SKU atau semua)
 */

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyToken } from "@/lib/auth";
import { ensurePriceMismatchTable } from "@/lib/priceMismatchDb";

export const dynamic = "force-dynamic";

async function checkAdmin(req: NextRequest) {
  const token = req.cookies.get("token")?.value;
  if (!token) return null;
  const session = await verifyToken(token);
  if (!session || (session.role !== "SUPERVISOR" && session.nik !== "22054178")) return null;
  return session;
}

export async function GET(req: NextRequest) {
  const admin = await checkAdmin(req);
  if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });

  try {
    await ensurePriceMismatchTable();
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT
        sku, article, barcode, description, color, brand, mismatchType,
        excelNormal, excelPromo, excelDiskon, excelAcara, excelToDate,
        serverNormal, serverPromo, serverDiskon, message, source, detectedAt
       FROM PriceMismatchAlert
       WHERE resolved = 0
       ORDER BY detectedAt DESC
       LIMIT 150`
    )) as any[];

    const counts = {
      total: rows.length,
      excelPromoServerNormal: rows.filter((r) => r.mismatchType === "EXCEL_PROMO_SERVER_NORMAL").length,
      excelNormalServerPromo: rows.filter((r) => r.mismatchType === "EXCEL_NORMAL_SERVER_PROMO").length,
      promoPriceDifferent: rows.filter((r) => r.mismatchType === "PROMO_PRICE_DIFFERENT").length,
    };

    return NextResponse.json({
      success: true,
      counts,
      items: rows,
    });
  } catch (err: any) {
    console.error("[ADMIN PRICE MISMATCH GET]", err);
    return NextResponse.json({ success: false, items: [], counts: { total: 0 } }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const admin = await checkAdmin(req);
  if (!admin) return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });

  try {
    await ensurePriceMismatchTable();
    const body = await req.json().catch(() => ({}));
    const sku = String(body?.sku || "").trim();
    if (body?.resolveAll) {
      await prisma.$executeRawUnsafe(`UPDATE PriceMismatchAlert SET resolved = 1 WHERE resolved = 0`);
    } else if (sku) {
      await prisma.$executeRawUnsafe(`UPDATE PriceMismatchAlert SET resolved = 1 WHERE sku = ?`, sku);
    }
    return NextResponse.json({ success: true });
  } catch (err: any) {
    return NextResponse.json({ success: false, error: err?.message || "Gagal memperbarui status." }, { status: 500 });
  }
}
