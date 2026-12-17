import { NextRequest, NextResponse } from 'next/server';
import prisma from '@/lib/prisma';
import { invokePythonLiveEngine, FastLiveVariantInput } from '@/lib/pyLiveBridge';
import { invalidateShopProductsCache } from '@/lib/shopCacheControl';
import {
  detectPriceMismatch,
  recordPriceMismatchAlert,
  resolvePriceMismatchSku,
  PriceMismatchPayload,
} from '@/lib/priceMismatchDb';
import {
  getActiveExcelPromoMapBySkus,
  ExcelPromoInfo,
} from '@/lib/excelPromoDb';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

async function fetchBeforeProductSnapshot(sku: string) {
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT sku, article, barcode, description, color, brand,
              "hargaNormal", "hargaPromo", diskon, acara, "toDate", "hargaNormalSource" AS "hargaSource"
       FROM "Product" WHERE sku = ? LIMIT 1`,
      String(sku || '').trim()
    )) as any[];
    return rows?.[0] || null;
  } catch {
    return null;
  }
}

async function enrichLiveResultAndEvaluateMismatch(
  sku: string,
  beforeRow: any,
  result: any
): Promise<void> {
  if (!result?.success) return;

  // 1. Ambil lapisan promo aktif dari tabel `ExcelPromo` untuk SKU utama & seluruh sibling
  const candidateSkus = new Set<string>([String(sku || '').trim()]);
  if (result?.data?.sku) candidateSkus.add(String(result.data.sku).trim());
  if (Array.isArray(result?.siblings)) {
    for (const sib of result.siblings) {
      if (sib?.sku) candidateSkus.add(String(sib.sku).trim());
    }
  }
  const epMap = await getActiveExcelPromoMapBySkus(Array.from(candidateSkus));
  const mainSkuKey = String(result?.data?.sku || sku || '').trim();
  const mainExcelPromo: ExcelPromoInfo | null = epMap.get(mainSkuKey) || epMap.get(String(sku || '').trim()) || null;

  result.excelPromo = mainExcelPromo;
  if (result.data && typeof result.data === 'object') {
    result.data.excelPromo = mainExcelPromo;
  }
  if (Array.isArray(result.siblings)) {
    result.siblings = result.siblings.map((sib: any) => ({
      ...sib,
      excelPromo: epMap.get(String(sib?.sku || '').trim()) || null,
    }));
  }

  // 2. Bandingkan ExcelPromo (utama, anti-timpa!) vs harga Live Server Kasir
  if (result?.storeOffline) return;
  const promoChecked = result.promoChecked !== false;
  if (!promoChecked) return;

  const excelBaseline = mainExcelPromo
    ? {
        sku: mainSkuKey,
        article: result?.data?.article ?? beforeRow?.article ?? mainExcelPromo.article ?? null,
        barcode: result?.data?.barcode ?? beforeRow?.barcode ?? null,
        description: result?.data?.description ?? beforeRow?.description ?? null,
        color: result?.data?.color ?? beforeRow?.color ?? null,
        brand: result?.data?.brand ?? beforeRow?.brand ?? null,
        hargaNormal: mainExcelPromo.hargaNormal || beforeRow?.hargaNormal || result?.data?.hargaNormal || 0,
        hargaPromo: mainExcelPromo.hargaPromo,
        diskon: mainExcelPromo.diskon,
        acara: mainExcelPromo.acara,
        toDate: mainExcelPromo.toDate,
        hargaSource: 'EXCEL_PROMO',
      }
    : beforeRow;

  if (!excelBaseline) return;

  const liveNormal = result?.data?.hargaNormal ?? result?.hargaNormal ?? null;
  const livePromo =
    result?.livePromo?.hargaPromo !== undefined
      ? result.livePromo.hargaPromo
      : result?.data?.hargaPromo ?? result?.hargaPromo ?? null;
  const liveDiskon =
    result?.livePromo?.diskon !== undefined
      ? result.livePromo.diskon
      : result?.data?.diskon ?? null;

  const mismatch = detectPriceMismatch(excelBaseline, {
    hargaNormal: liveNormal,
    hargaPromo: livePromo,
    diskon: liveDiskon,
  });

  if (mismatch) {
    await recordPriceMismatchAlert(mismatch, 'LIVE_SCAN').catch(() => {});
    result.priceMismatch = mismatch;
  } else {
    await resolvePriceMismatchSku(excelBaseline.sku).catch(() => {});
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({}));
    const sku = body.sku || req.nextUrl.searchParams.get('sku');

    if (!sku) {
      return NextResponse.json({ success: false, error: 'SKU produk wajib diisi' }, { status: 400 });
    }

    const familyVariants: FastLiveVariantInput[] = Array.isArray(body.familyVariants)
      ? body.familyVariants
          .filter((v: any) => v && v.sku)
          .map((v: any) => ({
            sku: String(v.sku).trim(),
            color: v.color ? String(v.color).trim() : null,
            size: v.size ? String(v.size).trim() : null,
            stok: typeof v.stok === 'number' ? v.stok : undefined,
          }))
      : [];

    const brandGroup = typeof body.brandGroup === 'string' ? body.brandGroup.trim().toUpperCase() : null;

    if (body.action === 'expand-family') {
      const result = await invokePythonLiveEngine(
        {
          action: 'expand-family',
          sku: String(sku),
          article: typeof body.article === 'string' ? body.article : null,
          brandGroup,
          maxSeconds: 14.0,
        },
        { requestUrl: req.url, timeoutMs: 18000 }
      );
      return NextResponse.json(result);
    }

    // Ambil snapshot harga File Promo Excel di DB SEBELUM ditimpa oleh hasil live server kasir
    const beforeSnapshot = await fetchBeforeProductSnapshot(String(sku));

    if (body.fastMode === true) {
      const result: any = await invokePythonLiveEngine(
        {
          action: 'fast-stock',
          sku: String(sku),
          familyVariants,
          article: typeof body.article === 'string' ? body.article : null,
          brandGroup,
        },
        { requestUrl: req.url, timeoutMs: 14000 }
      );
      if (result?.success) {
        invalidateShopProductsCache();
        await enrichLiveResultAndEvaluateMismatch(String(sku), beforeSnapshot, result);
      }
      return NextResponse.json(result);
    }

    const result: any = await invokePythonLiveEngine(
      {
        action: 'scan',
        sku: String(sku),
        withImages: body.withImages !== false,
        maxSeconds: 7.5,
        preferredAccount: brandGroup === 'MUKU' ? 'muku' : brandGroup === 'SUKO' ? 'suko' : undefined,
      },
      { requestUrl: req.url, timeoutMs: 14000 }
    );
    if (result?.success) {
      invalidateShopProductsCache();
      await enrichLiveResultAndEvaluateMismatch(String(sku), beforeSnapshot, result);
    }
    return NextResponse.json(result);
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Gagal memeriksa stok live',
      },
      { status: 500 }
    );
  }
}

export async function GET(req: NextRequest) {
  const sku = req.nextUrl.searchParams.get('sku');
  if (!sku) {
    return NextResponse.json({ success: false, error: 'SKU produk wajib diisi' }, { status: 400 });
  }

  const withImages = req.nextUrl.searchParams.get('withImages') !== '0';
  const beforeSnapshot = await fetchBeforeProductSnapshot(String(sku));
  const result: any = await invokePythonLiveEngine(
    {
      action: 'scan',
      sku: String(sku),
      withImages,
      maxSeconds: 7.5,
    },
    { requestUrl: req.url, timeoutMs: 14000 }
  );
  if (result?.success) {
    await enrichLiveResultAndEvaluateMismatch(String(sku), beforeSnapshot, result);
  }
  return NextResponse.json(result);
}
