/**
 * API Route: /api/admin/stock-movement
 * ============================================================================
 * Arsitektur: PYTHON YANG MIKIR (50 Worker Paralel v2), VERCEL HANYA DISPLAY.
 * - GET  : Membaca 1 berkas JSON matang `analytics/stock-movement-summary.json`
 *          + telemetry live `logs/stock-movement-live.json` (~2 row read Turso!)
 *          dilengkapi Auto-Heal Stale Lock Detector (0% risiko UI terkunci).
 * - POST : Menyalakan mesin 50-Worker Python `stock_movement_engine.py` di
 *          GitHub Actions, termasuk mode `self-heal` & `unlock` 1-klik.
 * ============================================================================
 */

import { NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { verifyToken } from '@/lib/auth';
import { readTursoStorageJson, readTursoStorageText, writeTursoStorage } from '@/lib/tursoStorage';
import { dispatchToGitHubRunner } from '@/lib/githubDispatcher';
import { invokePythonLiveEngine } from '@/lib/pyLiveBridge';

export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const REPO_OWNER = 'luqmanmenmen';
const REPO_NAME = 'CheckPrice';

// Cache ringan 5 menit untuk enrichment Barcode 13-digit resmi per-SKU SUKO dari Turso Cloud
const BARCODE_CACHE_TTL_MS = 5 * 60 * 1000;
let sukoBarcodeCache: { map: Map<string, string>; expiresAt: number } | null = null;

async function getSukoBarcodeMap(): Promise<Map<string, string>> {
  if (sukoBarcodeCache && Date.now() < sukoBarcodeCache.expiresAt) {
    return sukoBarcodeCache.map;
  }
  const map = new Map<string, string>();
  try {
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT sku, barcode FROM Product WHERE (UPPER(COALESCE(brand,'')) LIKE '%SUKO%' OR UPPER(COALESCE(dept,'')) LIKE '%SUKO%') AND barcode IS NOT NULL AND barcode != ''`
    )) as Array<{ sku: string; barcode: string }>;
    for (const r of rows) {
      const s = String(r?.sku || '').trim();
      const b = String(r?.barcode || '').trim();
      if (s && b) map.set(s, b);
    }
    sukoBarcodeCache = { map, expiresAt: Date.now() + BARCODE_CACHE_TTL_MS };
  } catch (err) {
    console.warn('[STOCK-MOVEMENT] Gagal enrich barcode map:', err);
  }
  return map;
}

function attachBarcodesToSummary(summary: any, bcMap: Map<string, string>): any {
  if (!summary || bcMap.size === 0) return summary;
  const fillItem = (it: any) => {
    if (!it || typeof it !== 'object') return it;
    if (it.barcode) return it;
    const sku = String(it.sku || '').trim();
    const bc = sku ? bcMap.get(sku) || '' : '';
    return bc ? { ...it, barcode: bc } : it;
  };
  const fillTopMap = (topObj: any) => {
    if (!topObj || typeof topObj !== 'object') return topObj;
    const out: Record<string, any> = {};
    for (const [divKey, tabs] of Object.entries(topObj)) {
      if (!tabs || typeof tabs !== 'object') {
        out[divKey] = tabs;
        continue;
      }
      const nextTabs: Record<string, any> = {};
      for (const [tabKey, arr] of Object.entries(tabs as Record<string, any>)) {
        nextTabs[tabKey] = Array.isArray(arr) ? arr.map(fillItem) : arr;
      }
      out[divKey] = nextTabs;
    }
    return out;
  };

  return {
    ...summary,
    articles: Array.isArray(summary.articles) ? summary.articles.map(fillItem) : summary.articles,
    skuMovements: Array.isArray(summary.skuMovements)
      ? summary.skuMovements.map(fillItem)
      : summary.skuMovements,
    top10ByDivision: fillTopMap(summary.top10ByDivision),
    top10NormalByDivision: fillTopMap(summary.top10NormalByDivision),
    top10PromoByDivision: fillTopMap(summary.top10PromoByDivision),
    top10ByDivisionAmount: fillTopMap(summary.top10ByDivisionAmount),
    top10NormalByDivisionAmount: fillTopMap(summary.top10NormalByDivisionAmount),
    top10PromoByDivisionAmount: fillTopMap(summary.top10PromoByDivisionAmount),
  };
}

const SENSITIVE_SOURCE_RE =
  /(storehub\.mdsretailing\.id|mdsretailing\.id|mds\s*bisa|mds\s*retailing|\bmds\b|storehub|matahari\.com|matahari|suko\.id|shopify|M223515|M223708)/gi;

function maskSourcePrivacy(input: unknown): string {
  const raw = String(input ?? '').trim();
  if (!raw) return '';
  return raw.replace(SENSITIVE_SOURCE_RE, 'luqman.org');
}

function sanitizeLiveStatus(liveStatus: any): any {
  if (!liveStatus || typeof liveStatus !== 'object') return null;
  return {
    ...liveStatus,
    stageLabel: liveStatus.stageLabel ? maskSourcePrivacy(liveStatus.stageLabel) : liveStatus.stageLabel,
  };
}

async function getGitHubToken(): Promise<string> {
  let token = (process.env.GITHUB_TOKEN || process.env.GH_PAT || '').trim();
  if (!token) {
    token = ((await readTursoStorageText('secrets/gh_token.txt').catch(() => null)) || '').trim();
  }
  return token;
}

async function hasActiveGitHubWorkflowRun(): Promise<boolean | null> {
  const githubToken = await getGitHubToken();
  if (!githubToken) return null;
  try {
    const res = await fetch(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/runs?per_page=6`,
      {
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${githubToken}`,
          'User-Agent': 'PriceChecker-StockMovementGuard',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(4500),
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    const runs = Array.isArray(data?.workflow_runs) ? data.workflow_runs : [];
    return runs.some((r: any) =>
      ['in_progress', 'queued', 'pending', 'waiting', 'requested'].includes(
        String(r?.status || '').toLowerCase()
      )
    );
  } catch {
    return null;
  }
}

async function cancelStuckGitHubRuns(): Promise<number[]> {
  const githubToken = await getGitHubToken();
  if (!githubToken) return [];

  const headers = {
    Accept: 'application/vnd.github+json',
    Authorization: `Bearer ${githubToken}`,
    'User-Agent': 'PriceChecker-StockMovementSelfHeal',
  };

  try {
    const listRes = await fetch(
      `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/runs?per_page=8`,
      { headers, cache: 'no-store', signal: AbortSignal.timeout(7000) }
    );
    if (!listRes.ok) return [];
    const data = await listRes.json();
    const activeRuns = (data.workflow_runs || []).filter((r: any) =>
      ['in_progress', 'queued', 'pending', 'waiting', 'requested'].includes(
        String(r?.status || '').toLowerCase()
      )
    );
    if (activeRuns.length === 0) return [];

    const cancelledNumbers: number[] = [];
    await Promise.allSettled(
      activeRuns.map(async (run: any) => {
        const res = await fetch(
          `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/runs/${run.id}/cancel`,
          { method: 'POST', headers, signal: AbortSignal.timeout(5500) }
        );
        if (res.ok || res.status === 202) {
          cancelledNumbers.push(Number(run.run_number || run.id));
        }
      })
    );
    if (cancelledNumbers.length > 0) {
      await new Promise((r) => setTimeout(r, 1200));
    }
    return cancelledNumbers;
  } catch {
    return [];
  }
}

async function maybeAutoHealStaleLiveStatus(liveStatus: any): Promise<any> {
  if (!liveStatus || (liveStatus.status !== 'queued' && liveStatus.status !== 'running')) {
    return sanitizeLiveStatus(liveStatus);
  }

  const refIso = liveStatus.updatedAt || liveStatus.startedAt;
  const ageMs = refIso ? Date.now() - new Date(refIso).getTime() : 0;
  const totalRunMs = liveStatus.startedAt ? Date.now() - new Date(liveStatus.startedAt).getTime() : ageMs;

  const isSuspectStale =
    (liveStatus.status === 'queued' && ageMs > 180_000) ||
    (liveStatus.status === 'running' && ageMs > 210_000) ||
    totalRunMs > 28 * 60_000;

  if (!isSuspectStale) {
    return sanitizeLiveStatus(liveStatus);
  }

  const activeOnGitHub = totalRunMs > 28 * 60_000 ? false : await hasActiveGitHubWorkflowRun();
  if (activeOnGitHub === false) {
    const nowIso = new Date().toISOString();
    const healedPayload = {
      ...liveStatus,
      status: 'error',
      errorCode: 'STALE_LOCK_AUTO_HEALED',
      staleHealed: true,
      percent: 100,
      stageLabel:
        'Proses sebelumnya terhenti atau dibatalkan di runner. Kunci antrean sudah dibuka otomatis — siap dijalankan ulang atau klik Self-Heal.',
      updatedAt: nowIso,
    };
    await writeTursoStorage(
      'logs/stock-movement-live.json',
      JSON.stringify(healedPayload),
      'application/json'
    ).catch(() => {});
    return sanitizeLiveStatus(healedPayload);
  }

  return sanitizeLiveStatus(liveStatus);
}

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

    const rawLiveStatus = await readTursoStorageJson<any>('logs/stock-movement-live.json').catch(() => null);
    const liveStatus = await maybeAutoHealStaleLiveStatus(rawLiveStatus);

    if (liveOnly) {
      return NextResponse.json({
        success: true,
        liveStatus,
      });
    }

    const rawSummary = await readTursoStorageJson<any>('analytics/stock-movement-summary.json').catch(() => null);
    if (!rawSummary) {
      return NextResponse.json({
        success: true,
        empty: true,
        message: 'Belum ada Base Data pergerakan stok SUKO. Tekan tombol Set Base Baru (50 Worker) untuk memulai.',
        liveStatus,
      });
    }

    const bcMap = await getSukoBarcodeMap();
    const summary = attachBarcodesToSummary(rawSummary, bcMap);

    return NextResponse.json({
      success: true,
      empty: false,
      summary,
      liveStatus,
    });
  } catch (error: any) {
    console.error('[STOCK-MOVEMENT GET] Error:', error);
    return NextResponse.json(
      { success: false, error: 'Gagal memuat data pergerakan stok SUKO dari server.' },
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
    const reqAction = String(body.action || 'run').trim().toLowerCase();
    const mode = body.mode === 'per-sku' ? 'per-sku' : 'hybrid';
    const workers = Math.max(10, Math.min(60, Number(body.workers) || 50));
    const setBase = Boolean(body.setBase);
    const rebuildOnly = Boolean(body.rebuildOnly) || reqAction === 'switch-promo-session';
    const rawPromoSession = String(body.promoSession || 'auto').trim().toLowerCase();
    const promoSession: 'auto' | 'prev' | 'current' =
      rawPromoSession === 'prev' || rawPromoSession === 'current' ? rawPromoSession : 'auto';

    // Mode 1: Unlock instan antrean yang nyangkut tanpa menyalakan runner baru
    if (reqAction === 'unlock') {
      const cancelledRuns = await cancelStuckGitHubRuns();
      const nowIso = new Date().toISOString();
      const unlockedStatus = {
        status: 'idle',
        mode,
        setBase: false,
        workers,
        percent: 0,
        checkedSkus: 0,
        totalSkus: 0,
        changedSkus: 0,
        speedPerSec: 0,
        stageLabel: 'Kunci antrean berhasil direset. Siap menjalankan 50 Worker SUKO.',
        updatedAt: nowIso,
      };
      await writeTursoStorage(
        'logs/stock-movement-live.json',
        JSON.stringify(unlockedStatus),
        'application/json'
      );
      return NextResponse.json({
        success: true,
        unlocked: true,
        cancelledRuns,
        liveStatus: unlockedStatus,
        message:
          cancelledRuns.length > 0
            ? `Kunci antrean dibuka & run nyangkut (${cancelledRuns.map((n) => `#${n}`).join(', ')}) dihentikan.`
            : 'Kunci antrean berhasil dibuka.',
      });
    }

    // Mode 2: Self-Heal Penuh (Batalkan run macet + Refresh sesi login server luqman.org + Dispatch ulang bersih)
    if (reqAction === 'self-heal') {
      const cancelledRuns = await cancelStuckGitHubRuns();
      let freshCookie = '';
      let healedCookie = false;
      try {
        const pyAuth: any = await invokePythonLiveEngine(
          { action: 'refresh-cookie', account: 'suko' },
          { requestUrl: request.url, timeoutMs: 8000 }
        );
        freshCookie = String(pyAuth?.cookie || '');
        healedCookie = Boolean(freshCookie && freshCookie.includes('mso_session='));
      } catch {
        // Aman: di GitHub Actions runner, MultiSessionStockClient v2 punya React 19 auto-login mandiri!
      }

      const result = await dispatchToGitHubRunner({
        action: 'stock-movement',
        force: true,
        sessionCookie: freshCookie,
        movementMode: mode,
        workers,
        setBase,
        promoSession,
        rebuildOnly,
        userId: auth.user.id,
      });

      const cancelInfo =
        cancelledRuns.length > 0 ? ` (hentikan run #${cancelledRuns.join(', #')})` : '';
      const cookieInfo = healedCookie ? ' + sesi server luqman.org diperbarui' : '';

      return NextResponse.json(
        {
          ...result.payload,
          selfHealed: true,
          cancelledRuns,
          healedCookie,
          message: result.ok
            ? `🔧 Self-Heal berhasil${cancelInfo}${cookieInfo} — ${workers} Worker SUKO dijalankan ulang!`
            : maskSourcePrivacy(result.payload?.error || 'Gagal menjalankan Self-Heal.'),
        },
        { status: result.status }
      );
    }

    // Mode 3: Eksekusi normal 50-Worker SUKO atau switch sesi File Promo Excel
    const result = await dispatchToGitHubRunner({
      action: 'stock-movement',
      force: true,
      movementMode: mode,
      workers,
      setBase,
      promoSession,
      rebuildOnly,
      userId: auth.user.id,
    });

    return NextResponse.json(
      {
        ...result.payload,
        message:
          reqAction === 'switch-promo-session' && result.ok
            ? `Menyusun ulang Top 10 mengikuti sesi ${promoSession === 'prev' ? 'Minggu Kemarin' : promoSession === 'current' ? 'Promo Hari Ini' : 'Otomatis'} (±15 detik)...`
            : result.payload?.message,
        error: result.payload?.error ? maskSourcePrivacy(result.payload.error) : undefined,
      },
      { status: result.status }
    );
  } catch (error: any) {
    console.error('[STOCK-MOVEMENT POST] Error:', error);
    return NextResponse.json(
      {
        success: false,
        error: maskSourcePrivacy(error?.message || 'Gagal menyalakan mesin 50 worker SUKO.'),
      },
      { status: 500 }
    );
  }
}
