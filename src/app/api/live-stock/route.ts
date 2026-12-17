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

async function evaluateAndRecordMismatch(
  beforeRow: any,
  result: any
): Promise<PriceMismatchPayload | null> {
  if (!beforeRow || !result?.success || result?.storeOffline) return null;
  // Hanya bandingkan jika live server benar-benar mengecek promo/harga (bukan fallback offline)
  const promoChecked = result.promoChecked !== false;
  if (!promoChecked) return null;

  const liveNormal = result?.data?.hargaNormal ?? result?.hargaNormal ?? null;
  const livePromo =
    result?.livePromo?.hargaPromo !== undefined
      ? result.livePromo.hargaPromo
      : result?.data?.hargaPromo ?? result?.hargaPromo ?? null;
  const liveDiskon =
    result?.livePromo?.diskon !== undefined
      ? result.livePromo.diskon
      : result?.data?.diskon ?? null;

  const mismatch = detectPriceMismatch(beforeRow, {
    hargaNormal: liveNormal,
    hargaPromo: livePromo,
    diskon: liveDiskon,
  });

  if (mismatch) {
    await recordPriceMismatchAlert(mismatch, 'LIVE_SCAN').catch(() => {});
    return mismatch;
  }
  await resolvePriceMismatchSku(beforeRow.sku).catch(() => {});
  return null;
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
        const priceMismatch = await evaluateAndRecordMismatch(beforeSnapshot, result);
        if (priceMismatch) result.priceMismatch = priceMismatch;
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
      const priceMismatch = await evaluateAndRecordMismatch(beforeSnapshot, result);
      if (priceMismatch) result.priceMismatch = priceMismatch;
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
    const priceMismatch = await evaluateAndRecordMismatch(beforeSnapshot, result);
    if (priceMismatch) result.priceMismatch = priceMismatch;
  }
  return NextResponse.json(result);
}
