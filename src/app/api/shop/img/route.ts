/**
 * Protected Media Stream: GET /api/shop/img?t=<encrypted-token>
 * ============================================================================
 * - Hanya melayani permintaan canvas internal dari halaman `/shop` (wajib header
 *   `x-shop-render: 1` + validasi Referer/Origin same-origin).
 * - Membuka URL ini langsung di tab baru / klik kanan / curl -> 403 Forbidden.
 * - Mengembalikan byte terenkripsi (`application/octet-stream`) sehingga tidak
 *   bisa di-preview atau di-save langsung sebagai file gambar dari DevTools Network!
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import { verifyShopImageToken, obfuscateImageBytes } from "@/lib/shopImageGuard";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    // 1. Tolak akses langsung (Open in New Tab / Save Link As / wget / curl tanpa header renderer)
    const renderHdr = request.headers.get("x-shop-render");
    const secDest = (request.headers.get("sec-fetch-dest") || "").toLowerCase();
    const secMode = (request.headers.get("sec-fetch-mode") || "").toLowerCase();
    const secSite = (request.headers.get("sec-fetch-site") || "").toLowerCase();
    const referer = (request.headers.get("referer") || "").toLowerCase();
    const host = (request.headers.get("host") || "").toLowerCase();

    if (renderHdr !== "1") {
      return new NextResponse("Forbidden", { status: 403 });
    }
    if (secDest === "document" || secDest === "image" || secMode === "navigate" || secSite === "cross-site") {
      return new NextResponse("Forbidden", { status: 403 });
    }
    if (referer && host && !referer.includes(host)) {
      return new NextResponse("Forbidden", { status: 403 });
    }

    const token = request.nextUrl.searchParams.get("t") || "";
    const targetUrl = verifyShopImageToken(token);
    if (!targetUrl) {
      return new NextResponse("Expired or Invalid Token", { status: 403 });
    }

    const upstream = await fetch(targetUrl, {
      headers: {
        "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
        Accept: "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
      },
      cache: "no-store",
      signal: AbortSignal.timeout(9000),
    });

    if (!upstream.ok) {
      return new NextResponse("Not Found", { status: 404 });
    }

    const contentType = (upstream.headers.get("content-type") || "image/jpeg").split(";")[0].trim();
    if (!contentType.startsWith("image/")) {
      return new NextResponse("Invalid Media", { status: 415 });
    }

    const arrBuf = await upstream.arrayBuffer();
    const rawBuf = Buffer.from(arrBuf);
    if (rawBuf.length < 100) {
      return new NextResponse("Empty Media", { status: 404 });
    }

    // Enkripsi byte dengan seed acak per request sehingga respons di Network tab tidak bisa dibuka sebagai JPG/PNG!
    const seed = (crypto.randomBytes(1)[0] || 0x4b) | 0x01;
    const masked = obfuscateImageBytes(rawBuf, seed);

    return new NextResponse(new Uint8Array(masked), {
      status: 200,
      headers: {
        "Content-Type": "application/octet-stream",
        "X-Shop-Mime": contentType,
        "Cache-Control": "no-store, no-cache, must-revalidate, private",
        "Pragma": "no-cache",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": "inline",
      },
    });
  } catch {
    return new NextResponse("Media Unavailable", { status: 502 });
  }
}
