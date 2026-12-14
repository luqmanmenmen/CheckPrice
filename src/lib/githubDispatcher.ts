/**
 * src/lib/githubDispatcher.ts
 * ============================================================================
 * Pusat Dispatch ke GitHub Actions Python Runner (0% Eksekusi Berat di Vercel, 100% Turso Cloud)
 * Mengirim sinyal `workflow_dispatch` ke `.github/workflows/retail-sync-engine.yml`
 * untuk 4 Kategori Utama:
 * 1. KATEGORI 1 — SCRAB (`scrab` | `mds-bisa` | `muku-scrab` | `photos`)
 * 2. KATEGORI 2 — TURBO MATRIX STOCK & PERGERAKAN 50-WORKER (`stock-only` | `suko-stock` | `muku-stock` | `stock-movement`)
 * 3. KATEGORI 3 — UPDATE PROMO EMAIL (`promo` | `upcoming-promo`)
 * 4. KATEGORI 4 — CATALOG BRAIN & SNAPSHOT (`catalog` | `analytics` | `all`)
 * ============================================================================
 */

import { prisma } from '@/lib/prisma';
import { APP_VERSION } from '@/lib/version';
import { readTursoStorageText } from '@/lib/tursoStorage';

const REPO_OWNER = 'luqmanmenmen';
const REPO_NAME = 'CheckPrice';
const WORKFLOW_ID = 'retail-sync-engine.yml';

export type SyncActionType = 'scrab' | 'mds-bisa' | 'muku-scrab' | 'stock-only' | 'suko-stock' | 'muku-stock' | 'stock-movement' | 'photos' | 'promo' | 'upcoming-promo' | 'catalog' | 'analytics' | 'all';

export async function dispatchToGitHubRunner(params: {
  action: SyncActionType;
  force?: boolean;
  promoUrl?: string;
  sessionCookie?: string;
  movementMode?: 'hybrid' | 'per-sku';
  workers?: number;
  setBase?: boolean;
  userId?: string | null;
}) {
  const { action, force = true, promoUrl = '', sessionCookie = '', movementMode = 'hybrid', workers = 50, setBase = false, userId = null } = params;
  const cleanMode = movementMode === 'per-sku' ? 'per-sku' : 'hybrid';
  const cleanWorkers = String(Math.max(4, Math.min(64, Number(workers) || 50)));

  let githubToken = process.env.GITHUB_TOKEN || process.env.GH_PAT;

  // Fallback: Ambil token dari Turso Storage jika belum di-set di Vercel env
  if (!githubToken) {
    try {
      const savedToken = await readTursoStorageText('secrets/gh_token.txt');
      if (savedToken && savedToken.trim()) {
        githubToken = savedToken.trim();
      }
    } catch (e) {
      console.warn('[GITHUB-DISPATCH] Gagal membaca fallback token dari Turso Storage:', e);
    }
  }

  if (!githubToken) {
    if (action === 'stock-movement') {
    try {
      const { writeTursoStorage } = await import('@/lib/tursoStorage');
      const nowIso = new Date().toISOString();
      await writeTursoStorage(
        'logs/stock-movement-live.json',
        JSON.stringify({
          status: 'queued',
          mode: cleanMode,
          setBase: Boolean(setBase),
          workers: Number(cleanWorkers),
          percent: 3,
          checkedSkus: 0,
          totalSkus: 0,
          changedSkus: 0,
          speedPerSec: 0,
          stageLabel: setBase
            ? `Menyalakan ${cleanWorkers} Worker khusus SUKO untuk mengunci Base Data Qty baru...`
            : `Menyalakan ${cleanWorkers} Worker khusus SUKO (${cleanMode === 'per-sku' ? 'Ping 1-per-1 Semua SKU' : 'Cepat Matriks + Fallback Per-SKU'})...`,
          startedAt: nowIso,
          updatedAt: nowIso,
        }),
        'application/json'
      );
    } catch {}
  }

  return {
      ok: false,
      status: 400,
      payload: {
        success: false,
        error: 'GITHUB_TOKEN belum dikonfigurasi di Environment Variable (Vercel).',
        manualUrl: `https://github.com/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_ID}`,
        help: 'Anda dapat menjalankan sync langsung dari tab Actions di GitHub atau tambahkan GITHUB_TOKEN di Vercel Settings.',
      },
    };
  }

  // Ambil session cookie sesuai akun (Mu+Ku vs SUKO) dari Turso Storage jika ada
  let mdsCookie = sessionCookie;
  const isMukuAction = action === 'muku-scrab' || action === 'muku-stock';
  const cookiePath = isMukuAction ? 'secrets/mds_cookie_muku.txt' : 'secrets/mds_cookie.txt';
  if (!mdsCookie && (isMukuAction || action === 'scrab' || action === 'mds-bisa' || action === 'stock-only' || action === 'suko-stock' || action === 'stock-movement' || action === 'all')) {
    try {
      const savedCookie = await readTursoStorageText(cookiePath);
      if (savedCookie && savedCookie.trim()) {
        mdsCookie = savedCookie.trim();
      }
    } catch (e) {
      console.warn(`[GITHUB-DISPATCH] Gagal membaca fallback ${cookiePath} dari Turso Storage:`, e);
    }
  }

  const dispatchUrl = `https://api.github.com/repos/${REPO_OWNER}/${REPO_NAME}/actions/workflows/${WORKFLOW_ID}/dispatches`;

  const ghRes = await fetch(dispatchUrl, {
    method: 'POST',
    headers: {
      'Accept': 'application/vnd.github.v3+json',
      'Authorization': `Bearer ${githubToken}`,
      'User-Agent': 'PriceChecker-Supervisor-Engine',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ref: 'main',
      inputs: {
        action,
        promo_url: promoUrl,
        force: String(force),
        session_cookie: mdsCookie,
        movement_mode: cleanMode,
        workers: cleanWorkers,
        set_base: String(Boolean(setBase)),
      },
    }),
  });

  if (!ghRes.ok) {
    const errText = await ghRes.text();
    if (action === 'stock-movement') {
    try {
      const { writeTursoStorage } = await import('@/lib/tursoStorage');
      const nowIso = new Date().toISOString();
      await writeTursoStorage(
        'logs/stock-movement-live.json',
        JSON.stringify({
          status: 'queued',
          mode: cleanMode,
          setBase: Boolean(setBase),
          workers: Number(cleanWorkers),
          percent: 3,
          checkedSkus: 0,
          totalSkus: 0,
          changedSkus: 0,
          speedPerSec: 0,
          stageLabel: setBase
            ? `Menyalakan ${cleanWorkers} Worker khusus SUKO untuk mengunci Base Data Qty baru...`
            : `Menyalakan ${cleanWorkers} Worker khusus SUKO (${cleanMode === 'per-sku' ? 'Ping 1-per-1 Semua SKU' : 'Cepat Matriks + Fallback Per-SKU'})...`,
          startedAt: nowIso,
          updatedAt: nowIso,
        }),
        'application/json'
      );
    } catch {}
  }

  return {
      ok: false,
      status: ghRes.status,
      payload: {
        success: false,
        error: `GitHub API menolak request (${ghRes.status}): ${errText}`,
      },
    };
  }

  const typeMap: Record<SyncActionType, string> = {
    'scrab': 'SCRAB_BRUTAL_TRIGGER',
    'mds-bisa': 'MDS_BISA_SYNC_TRIGGER',
    'muku-scrab': 'MUKU_SCRAP_TRIGGER',
    'stock-only': 'STOCK_SYNC_TRIGGER',
    'suko-stock': 'SUKO_STOCK_TRIGGER',
    'muku-stock': 'MUKU_STOCK_TRIGGER',
    'stock-movement': 'STOCK_MOVEMENT_50W_TRIGGER',
    'photos': 'PHOTO_SYNC_TRIGGER',
    'promo': 'PROMO_SYNC_TRIGGER',
    'upcoming-promo': 'UPCOMING_POP_DRAFT_TRIGGER',
    'catalog': 'CATALOG_BUNDLE_TRIGGER',
    'analytics': 'ANALYTICS_PRECOMPUTE_TRIGGER',
    'all': 'FULL_SYNC_TRIGGER',
  };

  const labelMap: Record<SyncActionType, string> = {
    'scrab': `KATEGORI 1: Brutal Scrab SUKO + Mu+Ku + Foto 7-Jalur [v${APP_VERSION}]`,
    'mds-bisa': `KATEGORI 1A: Scrab Data & Barcode SUKO Saja [v${APP_VERSION}]`,
    'muku-scrab': `KATEGORI 1D: Scrab Produk Mu+Ku + Stok Turbo Matrix + Foto [v${APP_VERSION}]`,
    'stock-only': `KATEGORI 2: Update Stock Semua (SUKO + Mu+Ku • Turbo Matrix) [v${APP_VERSION}]`,
    'suko-stock': `KATEGORI 2A: Update Stock SUKO Saja (Turbo Matrix) [v${APP_VERSION}]`,
    'muku-stock': `KATEGORI 2B: Update Stock Mu+Ku Saja (Turbo Matrix + Promo Live) [v${APP_VERSION}]`,
    'stock-movement': `KATEGORI 2M: Rekap Pergerakan Stok 50-Worker & Top 10 (5 Divisi) [v${APP_VERSION}]`,
    'photos': `KATEGORI 1C: Brutal Scrab Foto 7-Jalur & Pulihkan URL 404 [v${APP_VERSION}]`,
    'promo': `KATEGORI 3: Update Promo Email (Parser + Gemini AI) [v${APP_VERSION}]`,
    'upcoming-promo': `KATEGORI 6: Persiapan POP H-2/H-1 (Aman, Tidak Ubah Promo Berjalan) [v${APP_VERSION}]`,
    'catalog': `KATEGORI 4: Catalog Brain & Offline Snapshot (.json.gz) [v${APP_VERSION}]`,
    'analytics': `KATEGORI 5: Python Admin Analytics, Pivot Audit, & Saran PO [v${APP_VERSION}]`,
    'all': `ALL TRIGGER (SUKO + Mu+Ku • Turbo Matrix + Foto + Promo + Snapshot) [v${APP_VERSION}]`,
  };

  if (userId) {
    try {
      await prisma.syncHistory.create({
        data: {
          userId,
          type: typeMap[action] || 'MDS_BISA_SYNC_TRIGGER',
          fileName: `GitHub Python Runner — ${labelMap[action] || action}`,
          status: 'SUCCESS',
          records: 0,
        },
      });
    } catch (e) {
      console.warn('[GITHUB-DISPATCH] Gagal mencatat SyncHistory trigger:', e);
    }
  }

  // Catat marker live instan ke Turso Storage saat promo dipicu agar banner progress langsung muncul (< 5 detik)
  if (action === 'promo' || action === 'upcoming-promo') {
    try {
      const { writeTursoStorage } = await import('@/lib/tursoStorage');
      const nowIso = new Date().toISOString();
      const rawName = promoUrl
        ? decodeURIComponent(promoUrl.split('/').pop() || 'Promo Terbaru')
        : 'Folder Promo Terbaru';
      const payloadLive = {
        status: 'queued',
        action,
        promoName: rawName,
        promoUrl: promoUrl || '',
        triggeredAt: nowIso,
        updatedAt: nowIso,
        percent: 10,
        stageLabel: 'File promo masuk ke Turso — menyiapkan mesin update otomatis...',
      };
      await writeTursoStorage(
        'logs/promo-sync-live.json',
        JSON.stringify(payloadLive),
        'application/json'
      );
    } catch {}
  }

  if (action === 'stock-movement') {
    try {
      const { writeTursoStorage } = await import('@/lib/tursoStorage');
      const nowIso = new Date().toISOString();
      await writeTursoStorage(
        'logs/stock-movement-live.json',
        JSON.stringify({
          status: 'queued',
          mode: cleanMode,
          setBase: Boolean(setBase),
          workers: Number(cleanWorkers),
          percent: 3,
          checkedSkus: 0,
          totalSkus: 0,
          changedSkus: 0,
          speedPerSec: 0,
          stageLabel: setBase
            ? `Menyalakan ${cleanWorkers} Worker khusus SUKO untuk mengunci Base Data Qty baru...`
            : `Menyalakan ${cleanWorkers} Worker khusus SUKO (${cleanMode === 'per-sku' ? 'Ping 1-per-1 Semua SKU' : 'Cepat Matriks + Fallback Per-SKU'})...`,
          startedAt: nowIso,
          updatedAt: nowIso,
        }),
        'application/json'
      );
    } catch {}
  }

  return {
    ok: true,
    status: 200,
    payload: {
      success: true,
      action,
      engineVersion: APP_VERSION,
      message: `🚀 Engine Python v${APP_VERSION} di GitHub Actions [${labelMap[action] || action.toUpperCase()}] berhasil dinyalakan!`,
      actionsUrl: `https://github.com/${REPO_OWNER}/${REPO_NAME}/actions`,
    },
  };
}
