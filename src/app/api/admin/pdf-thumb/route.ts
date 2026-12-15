/**
 * Admin PDF Thumbnail Proxy: GET /api/admin/pdf-thumb?url=<encoded-https-url>
 * ============================================================================
 * Khusus Supervisor/Admin yang sudah login — mengambil foto produk dari server
 * tanpa kendala CORS agar dapat ditanam sebagai gambar asli di laporan PDF.
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import { verifyToken } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const token = request.cookies.get("token")?.value;
    if (!token) return new NextResponse("Unauthorized", { status: 401 });
    const session = await verifyToken(token);
    if (!session || (session.role !== "SUPERVISOR" && session.nik !== "22054178")) {
      return new NextResponse("Forbidden", { status: 403 });
    }

    const rawUrl = (request.nextUrl.searchParams.get("url") || "").trim();
    if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
      return new NextResponse("Invalid URL", { status: 400 });
    }

    const upstream = await fetch(rawUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "image/jpeg,image/png,image/webp,image/*,*/*;q=0.8",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(7000),
    });

    if (!upstream.ok) {
      return new NextResponse("Not Found", { status: 404 });
    }

    const ct = (upstream.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
    if (!ct.startsWith("image/")) {
      return new NextResponse("Unsupported Media", { status: 415 });
    }

    const buf = await upstream.arrayBuffer();
    if (buf.byteLength < 100) {
      return new NextResponse("Empty", { status: 404 });
    }

    return new NextResponse(new Uint8Array(buf), {
      status: 200,
      headers: {
        "Content-Type": ct,
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch {
    return new NextResponse("Upstream Failed", { status: 502 });
  }
}
