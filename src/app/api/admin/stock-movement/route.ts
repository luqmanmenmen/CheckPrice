/**
 * API Route: /api/admin/stock-movement
 * ============================================================================
 * Arsitektur: PYTHON YANG MIKIR (50 Worker Paralel), VERCEL HANYA DISPLAY.
 * - GET  : Membaca 1 berkas JSON matang `analytics/stock-movement-summary.json`
 *          + telemetry live `logs/stock-movement-live.json` (2 row read Turso!).
 * - POST : Menyalakan mesin 50-Worker Python `stock_movement_engine.py` di
 *          GitHub Actions untuk ping semua SKU & rekap Top 10 5 Divisi.
 * ============================================================================
 */

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { verifyToken } from '@/lib/auth';
import { readTursoStorageJson } from '@/lib/tursoStorage';
import { dispatchToGitHubRunner } from '@/lib/githubDispatcher';

export const dynamic = 'force-dynamic';

async function getAuthorizedAdmin() {
  const cookieStore = await cookies();
  const token = cookieStore.get('token')?.value;
  const legacySessionId = cookieStore.get('sessionId')?.value;

  let user = null;
  if (token) {
    const session = await verifyToken(token);
    if (session?.userId) {
      user = await prisma.user.findUnique({ where: { id: session.userId } });
    }
  } else if (legacySessionId) {
    user = await prisma.user.findFirst({ where: { sessionId: legacySessionId, status: 'ACTIVE' } });
  }

  if (!user) return { ok: false as const, status: 401, error: 'Unauthorized - Silakan login kembali' };
  const isSuperOrDev = user.role === 'SUPERVISOR' || user.nik === '22054178';
  if (!isSuperOrDev) {
    return { ok: false as const, status: 403, error: 'Forbidden - Khusus Supervisor / Developer' };
  }
  return { ok: true as const, user };
}

export async function GET(request: Request) {
  const auth = await getAuthorizedAdmin();
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  try {
    const { searchParams } = new URL(request.url);
    const liveOnly = searchParams.get('liveOnly') === '1';

    const liveStatus = await readTursoStorageJson<any>('logs/stock-movement-live.json').catch(() => null);
    if (liveOnly) {
      return NextResponse.json({
        success: true,
        liveStatus: liveStatus || null,
      });
    }

    const summary = await readTursoStorageJson<any>('analytics/stock-movement-summary.json').catch(() => null);
    if (!summary) {
      return NextResponse.json({
        success: true,
        empty: true,
        message: 'Belum ada rekap pergerakan stok. Tekan tombol Tarik Pergerakan Stok (50 Worker) untuk memulai.',
        liveStatus: liveStatus || null,
      });
    }

    return NextResponse.json({
      success: true,
      empty: false,
      summary,
      liveStatus: liveStatus || null,
    });
  } catch (error: any) {
    console.error('[STOCK-MOVEMENT GET] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal memuat data pergerakan stok dari server.' },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  const auth = await getAuthorizedAdmin();
  if (!auth.ok) {
    return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const mode = body.mode === 'per-sku' ? 'per-sku' : 'hybrid';
    const workers = Math.max(10, Math.min(60, Number(body.workers) || 50));
    const setBase = Boolean(body.setBase);

    const result = await dispatchToGitHubRunner({
      action: 'stock-movement',
      force: true,
      movementMode: mode,
      workers,
      setBase,
      userId: auth.user.id,
    });

    return NextResponse.json(result.payload, { status: result.status });
  } catch (error: any) {
    console.error('[STOCK-MOVEMENT POST] Error:', error);
    return NextResponse.json(
      { success: false, error: error?.message || 'Gagal menyalakan mesin 50 worker.' },
      { status: 500 }
    );
  }
}
