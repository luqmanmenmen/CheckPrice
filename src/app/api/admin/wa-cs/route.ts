import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";
import { readTursoStorageJson } from "@/lib/tursoStorage";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

interface CloudBridgeMeta {
  wakeUrl?: string;
  restartUrl?: string;
  token?: string;
}

async function wakeCloudWaBridge(forceRestart = false): Promise<{
  attempted: boolean;
  woken?: boolean;
  stage?: string;
  error?: string;
}> {
  try {
    const meta =
      (await readTursoStorageJson<CloudBridgeMeta>("secrets/cloud-wa-bridge.json").catch(() => null)) || {};
    const wakeUrl = String(meta.wakeUrl || process.env.WA_BRIDGE_WAKE_URL || "")
      .trim()
      .replace(/\/+$/, "");
    const restartUrl = String(meta.restartUrl || process.env.WA_BRIDGE_RESTART_URL || "").trim();
    const token = String(meta.token || process.env.WA_BRIDGE_WAKE_TOKEN || "").trim();

    if (!wakeUrl && !restartUrl) {
      return { attempted: false };
    }

    const headers: Record<string, string> = { Accept: "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;

    if (wakeUrl) {
      const target = wakeUrl.endsWith("/wake") || wakeUrl.endsWith("/health") ? wakeUrl : `${wakeUrl}/wake`;
      const wakeRes = await fetch(target, {
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(5500),
      }).catch(() => null);
      if (wakeRes?.ok) {
        return { attempted: true, woken: true, stage: "RUNNING" };
      }
    }

    if (forceRestart && restartUrl) {
      const rstRes = await fetch(restartUrl, {
        method: "POST",
        headers,
        cache: "no-store",
        signal: AbortSignal.timeout(5500),
      }).catch(() => null);
      return { attempted: true, woken: Boolean(rstRes?.ok), stage: rstRes?.ok ? "STARTING" : "UNREACHABLE" };
    }

    return { attempted: true, woken: false, stage: "OFFLINE" };
  } catch (err: any) {
    return { attempted: true, woken: false, error: err?.message || "Wake error" };
  }
}

function normalizeOrigin(raw: string): string {
  const clean = raw.trim().replace(/\/+$/, "");
  if (clean === "https://luqmanganteng.my.id" || clean === "http://luqmanganteng.my.id") {
    return "https://www.luqmanganteng.my.id";
  }
  return clean;
}

function resolvePyWaCsEndpoint(requestUrl?: string): string {
  if (requestUrl) {
    try {
      const u = new URL(requestUrl);
      if (u.origin && !u.origin.includes("localhost") && !u.origin.includes("127.0.0.1")) {
        return `${normalizeOrigin(u.origin)}/api/py_wa_cs`;
      }
    } catch {}
  }
  const prod = (process.env.NEXT_PUBLIC_APP_URL || "").trim().replace(/\/+$/, "");
  if (prod && prod.startsWith("http")) {
    return `${normalizeOrigin(prod)}/api/py_wa_cs`;
  }
  const vercelUrl = (process.env.VERCEL_URL || "").trim();
  if (vercelUrl) {
    return `https://${vercelUrl.replace(/^https?:\/\//, "")}/api/py_wa_cs`;
  }
  return "https://www.luqmanganteng.my.id/api/py_wa_cs";
}

function getWaCsSecret(): string {
  return (
    process.env.WA_CS_SECRET ||
    process.env.WEBHOOK_SECRET ||
    "B4mb4ng123!Aman"
  ).trim();
}

async function authorizeAdmin(req: NextRequest): Promise<boolean> {
  const token = req.cookies.get("token")?.value;
  if (!token) return false;
  const payload = await verifyToken(token);
  if (!payload) return false;
  return payload.role === "SUPERVISOR" || payload.nik === "22054178";
}

async function callPythonWaCs(req: NextRequest, body: Record<string, unknown>, timeoutMs = 15000) {
  const endpoint = resolvePyWaCsEndpoint(req.url);
  const res = await fetch(endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-WA-CS-Secret": getWaCsSecret(),
    },
    body: JSON.stringify(body),
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  try {
    return { status: res.status, data: JSON.parse(text) };
  } catch {
    return {
      status: res.status || 502,
      data: {
        success: false,
        error: `Python WA CS Engine HTTP ${res.status}`,
        raw: text.slice(0, 180),
      },
    };
  }
}

export async function GET(req: NextRequest) {
  try {
    if (!(await authorizeAdmin(req))) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    const { status, data } = await callPythonWaCs(req, {
      action: "get-config",
      includeLogs: true,
    });
    if (data?.success && !data?.bridge?.bridgeOnline) {
      const wake = await wakeCloudWaBridge(false);
      if (wake.attempted) data.cloudWake = wake;
    }
    return NextResponse.json(data, { status: status >= 200 && status < 600 ? status : 200 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Gagal menghubungi Python WA CS Engine" },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    if (!(await authorizeAdmin(req))) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    const body = await req.json().catch(() => ({}));
    const allowedActions = new Set([
      "get-config",
      "save-config",
      "toggle",
      "wake-bridge",
      "upsert-group",
      "remove-group",
      "clear-logs",
      "simulate",
      "request-pairing",
      "request-logout",
      "auto-share-trigger-now",
      "auto-share-preview",
      "auto-share-generate-plan",
      "auto-share-prepare-tomorrow",
      "auto-share-sync-plan",
      "auto-share-update-item",
      "request-group-scan",
    ]);
    const action = String(body?.action || "").trim().toLowerCase();
    if (!allowedActions.has(action)) {
      return NextResponse.json({ success: false, error: "Action tidak dikenali" }, { status: 400 });
    }

    if (action === "wake-bridge") {
      const wake = await wakeCloudWaBridge(Boolean(body?.forceRestart));
      const { status, data } = await callPythonWaCs(req, { action: "get-config", includeLogs: false }, 12000);
      return NextResponse.json({ ...data, cloudWake: wake }, { status: status >= 200 && status < 600 ? status : 200 });
    }

    const timeoutMs =
      action === "auto-share-generate-plan" ||
      action === "auto-share-prepare-tomorrow" ||
      action === "auto-share-sync-plan"
        ? 28000
        : action === "simulate"
        ? 22000
        : 12000;
    const { status, data } = await callPythonWaCs(req, body, timeoutMs);

    // Saat user menekan AKTIF / Nyalakan Share / Buat Kode Pairing / Trigger Share di Web Dashboard:
    // otomatis bangunkan Cloud Bridge 24/7 tanpa perlu buka PC atau Antigravity!
    const shouldWake =
      (action === "toggle" && body?.enabled !== false) ||
      (action === "save-config" && Boolean(body?.config?.enabled || body?.config?.autoShareEnabled)) ||
      action === "request-pairing" ||
      action === "auto-share-trigger-now" ||
      action === "request-group-scan";
    if (shouldWake) {
      const wake = await wakeCloudWaBridge(false);
      if (wake.attempted && data && typeof data === "object") {
        data.cloudWake = wake;
      }
    }

    return NextResponse.json(data, { status: status >= 200 && status < 600 ? status : 200 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Gagal memproses permintaan WA CS" },
      { status: 500 }
    );
  }
}
