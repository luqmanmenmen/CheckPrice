/**
 * src/lib/priceMismatchDb.ts
 * ============================================================================
 * Deteksi & Penyimpanan Notifikasi Selisih Harga antara:
 *   - Data File Promo Excel (yang diunggah via WA Bot / Web Admin)
 *   - Harga Live Server Kasir (hasil pengecekan real-time)
 *
 * Catatan Privasi Sumber:
 *   Selalu gunakan istilah bersih "File Promo Excel" dan "Server Kasir" —
 *   JANGAN pernah menyebut nama sistem internal pihak ketiga di UI / pesan.
 * ============================================================================
 */

import prisma from "@/lib/prisma";

let mismatchTableReady = false;

export async function ensurePriceMismatchTable(): Promise<void> {
  if (mismatchTableReady) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS PriceMismatchAlert (
      sku TEXT PRIMARY KEY,
      article TEXT,
      barcode TEXT,
      description TEXT,
      color TEXT,
      brand TEXT,
      mismatchType TEXT NOT NULL,
      excelNormal INTEGER NOT NULL DEFAULT 0,
      excelPromo INTEGER,
      excelDiskon TEXT,
      excelAcara TEXT,
      excelToDate TEXT,
      serverNormal INTEGER NOT NULL DEFAULT 0,
      serverPromo INTEGER,
      serverDiskon TEXT,
      message TEXT,
      source TEXT NOT NULL DEFAULT 'LIVE_SCAN',
      detectedAt TEXT NOT NULL,
      resolved INTEGER NOT NULL DEFAULT 0
    )
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS idx_price_mismatch_active ON PriceMismatchAlert(resolved, detectedAt DESC)`
  );
  mismatchTableReady = true;
}

export type PriceMismatchType =
  | "EXCEL_PROMO_SERVER_NORMAL"
  | "EXCEL_NORMAL_SERVER_PROMO"
  | "PROMO_PRICE_DIFFERENT";

export interface PriceMismatchPayload {
  detected: true;
  type: PriceMismatchType;
  sku: string;
  article: string | null;
  barcode: string | null;
  description: string | null;
  color: string | null;
  brand: string | null;
  excelNormal: number;
  excelPromo: number | null;
  excelDiskon: string | null;
  excelAcara: string | null;
  excelToDate: string | null;
  serverNormal: number;
  serverPromo: number | null;
  serverDiskon: string | null;
  message: string;
  detectedAt: string;
}

function normRp(v: unknown): number {
  const n = Number(v || 0);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.round(n);
}

function cleanDiskon(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const low = s.toLowerCase();
  if (["-", "0", "0%", "normal", "normal price", "reguler", "regular", "none", "null"].includes(low)) {
    return null;
  }
  return s;
}

function isToDateExpired(toDate?: string | null): boolean {
  const raw = String(toDate || "").trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return false;
  const todayWib = new Date(Date.now() + 7 * 3600 * 1000).toISOString().slice(0, 10);
  return raw < todayWib;
}

function fmtRp(n: number): string {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

export function detectPriceMismatch(
  beforeRow: {
    sku: string;
    article?: string | null;
    barcode?: string | null;
    description?: string | null;
    color?: string | null;
    brand?: string | null;
    hargaNormal?: number | null;
    hargaPromo?: number | null;
    diskon?: string | null;
    acara?: string | null;
    toDate?: string | null;
    hargaSource?: string | null;
  },
  serverAfter: {
    hargaNormal?: number | null;
    hargaPromo?: number | null;
    diskon?: string | null;
  }
): PriceMismatchPayload | null {
  // Jika sumber sebelum sinkron sudah murni dari LIVE_SYNC / tidak ada promo Excel aktif,
  // tetap deteksi bila sebelumnya punya promo aktif (misal dari upload Excel / WA Promo) dan belum kadaluwarsa!
  const beforeSource = String(beforeRow.hargaSource || "").toUpperCase();
  const isFromExcelOrFile =
    !beforeSource ||
    beforeSource.includes("EXCEL") ||
    beforeSource.includes("PROMO") ||
    beforeSource.includes("WA") ||
    beforeSource.includes("PQ") ||
    beforeSource.includes("MANUAL");

  const excelNormal = normRp(beforeRow.hargaNormal);
  const rawExcelPromo = normRp(beforeRow.hargaPromo);
  const expired = isToDateExpired(beforeRow.toDate);
  const excelDiskon = expired ? null : cleanDiskon(beforeRow.diskon);
  const excelPromo =
    !expired && rawExcelPromo > 0 && (excelNormal <= 0 || rawExcelPromo < excelNormal)
      ? rawExcelPromo
      : null;

  const serverNormal = normRp(serverAfter.hargaNormal) || excelNormal;
  const rawServerPromo = normRp(serverAfter.hargaPromo);
  const serverDiskon = cleanDiskon(serverAfter.diskon);
  const serverPromo =
    rawServerPromo > 0 && (serverNormal <= 0 || rawServerPromo < serverNormal)
      ? rawServerPromo
      : null;

  const excelHasPromo = Boolean(excelPromo || excelDiskon);
  const serverHasPromo = Boolean(serverPromo || serverDiskon);

  // Kasus 1: Di File Promo Excel PROMO (masih berlaku), tapi di Server Kasir masih NORMAL!
  if (excelHasPromo && !serverHasPromo) {
    const excelLabel = excelPromo
      ? `${fmtRp(excelPromo)}${excelDiskon ? ` (${excelDiskon})` : ""}`
      : excelDiskon || "Promo Excel";
    return {
      detected: true,
      type: "EXCEL_PROMO_SERVER_NORMAL",
      sku: beforeRow.sku,
      article: beforeRow.article || null,
      barcode: beforeRow.barcode || null,
      description: beforeRow.description || null,
      color: beforeRow.color || null,
      brand: beforeRow.brand || null,
      excelNormal,
      excelPromo,
      excelDiskon,
      excelAcara: beforeRow.acara || null,
      excelToDate: beforeRow.toDate || null,
      serverNormal,
      serverPromo: null,
      serverDiskon: null,
      message: `File Promo Excel tertera ${excelLabel}, tetapi di Server Kasir Live masih Normal (${fmtRp(serverNormal)}). Kemungkinan server kasir belum terupdate — harap konfirmasi SPV/Kasir!`,
      detectedAt: new Date().toISOString(),
    };
  }

  // Kasus 2: Di File Promo Excel masih NORMAL (hanya laporkan bila berasal dari data Excel/DB non-live), tapi di Server Kasir ada PROMO!
  if (!excelHasPromo && serverHasPromo && isFromExcelOrFile && excelNormal > 0) {
    const serverLabel = serverPromo
      ? `${fmtRp(serverPromo)}${serverDiskon ? ` (${serverDiskon})` : ""}`
      : serverDiskon || "Promo Kasir";
    return {
      detected: true,
      type: "EXCEL_NORMAL_SERVER_PROMO",
      sku: beforeRow.sku,
      article: beforeRow.article || null,
      barcode: beforeRow.barcode || null,
      description: beforeRow.description || null,
      color: beforeRow.color || null,
      brand: beforeRow.brand || null,
      excelNormal,
      excelPromo: null,
      excelDiskon: null,
      excelAcara: null,
      excelToDate: beforeRow.toDate || null,
      serverNormal,
      serverPromo,
      serverDiskon,
      message: `Di File Promo Excel harga masih Normal (${fmtRp(excelNormal)}), tetapi di Server Kasir Live aktif promo ${serverLabel}. Cek kecocokan POP display!`,
      detectedAt: new Date().toISOString(),
    };
  }

  // Kasus 3: Keduanya promo, tapi nominal harga promonya berbeda >= Rp 1.000!
  if (excelPromo && serverPromo && Math.abs(excelPromo - serverPromo) >= 1000) {
    return {
      detected: true,
      type: "PROMO_PRICE_DIFFERENT",
      sku: beforeRow.sku,
      article: beforeRow.article || null,
      barcode: beforeRow.barcode || null,
      description: beforeRow.description || null,
      color: beforeRow.color || null,
      brand: beforeRow.brand || null,
      excelNormal,
      excelPromo,
      excelDiskon,
      excelAcara: beforeRow.acara || null,
      excelToDate: beforeRow.toDate || null,
      serverNormal,
      serverPromo,
      serverDiskon,
      message: `Nominal promo berbeda! File Promo Excel: ${fmtRp(excelPromo)} vs Server Kasir Live: ${fmtRp(serverPromo)}. Harap verifikasi sebelum transaksi / cetak POP!`,
      detectedAt: new Date().toISOString(),
    };
  }

  return null;
}

export async function recordPriceMismatchAlert(
  mismatch: PriceMismatchPayload,
  source: "LIVE_SCAN" | "BATCH_SYNC" = "LIVE_SCAN"
): Promise<void> {
  try {
    await ensurePriceMismatchTable();
    await prisma.$executeRawUnsafe(
      `INSERT INTO PriceMismatchAlert (
        sku, article, barcode, description, color, brand, mismatchType,
        excelNormal, excelPromo, excelDiskon, excelAcara, excelToDate,
        serverNormal, serverPromo, serverDiskon, message, source, detectedAt, resolved
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
      ON CONFLICT(sku) DO UPDATE SET
        article = COALESCE(excluded.article, PriceMismatchAlert.article),
        barcode = COALESCE(excluded.barcode, PriceMismatchAlert.barcode),
        description = COALESCE(excluded.description, PriceMismatchAlert.description),
        color = COALESCE(excluded.color, PriceMismatchAlert.color),
        brand = COALESCE(excluded.brand, PriceMismatchAlert.brand),
        mismatchType = excluded.mismatchType,
        excelNormal = excluded.excelNormal,
        excelPromo = excluded.excelPromo,
        excelDiskon = excluded.excelDiskon,
        excelAcara = excluded.excelAcara,
        excelToDate = excluded.excelToDate,
        serverNormal = excluded.serverNormal,
        serverPromo = excluded.serverPromo,
        serverDiskon = excluded.serverDiskon,
        message = excluded.message,
        source = excluded.source,
        detectedAt = excluded.detectedAt,
        resolved = 0`,
      mismatch.sku,
      mismatch.article,
      mismatch.barcode,
      mismatch.description,
      mismatch.color,
      mismatch.brand,
      mismatch.type,
      mismatch.excelNormal,
      mismatch.excelPromo,
      mismatch.excelDiskon,
      mismatch.excelAcara,
      mismatch.excelToDate,
      mismatch.serverNormal,
      mismatch.serverPromo,
      mismatch.serverDiskon,
      mismatch.message,
      source,
      mismatch.detectedAt
    );
  } catch (err) {
    console.warn("[PRICE MISMATCH] Gagal simpan alert:", err);
  }
}

export async function resolvePriceMismatchSku(sku: string): Promise<void> {
  try {
    await ensurePriceMismatchTable();
    await prisma.$executeRawUnsafe(
      `UPDATE PriceMismatchAlert SET resolved = 1 WHERE sku = ? AND resolved = 0`,
      String(sku || "").trim()
    );
  } catch {}
}
