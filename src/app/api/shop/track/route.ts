/**
 * Endpoint Telemetry Publik `/shop`: POST /api/shop/track
 * ============================================================================
 * Merekam kunjungan, jenis perangkat (HP/Laptop, OS, Browser, Model), lokasi
 * (GPS akurat bila diizinkan, atau fallback estimasi IP Vercel Geo Headers),
 * produk yang dilihat, tambah keranjang, hingga checkout pemesanan untuk
 * dashboard analitik & penentuan titik iklan di Super Admin.
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import prisma from "@/lib/prisma";
import {
  ensureShopVisitorTable,
  parseUserAgentDevice,
  classifyReferrer,
  haversineKmFromPakuwon,
} from "@/lib/shopAnalyticsDb";

export const dynamic = "force-dynamic";

function safeStr(v: unknown, maxLen = 160): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  return s.slice(0, maxLen);
}

function decodeHeaderSafe(v: string | null): string | null {
  if (!v) return null;
  try {
    return decodeURIComponent(v).trim() || null;
  } catch {
    return v.trim() || null;
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const rawVisitorId = String(body?.visitorId || "").trim();
    const visitorId = rawVisitorId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
    if (!visitorId || visitorId.length < 6) {
      return NextResponse.json({ success: false, error: "Invalid visitorId" }, { status: 400 });
    }

    const eventType = String(body?.event || "visit").toLowerCase();
    const ua = request.headers.get("user-agent") || "";
    const deviceHint = safeStr(body?.deviceHint, 64) || undefined;
    const screenResolution = safeStr(body?.screen, 32);
    const parsedDev = parseUserAgentDevice(ua, deviceHint);
    const referrer = classifyReferrer(safeStr(body?.referrer, 240), parsedDev.browserName);

    // Hash IP satu arah (privacy-safe) untuk identifikasi unik tanpa menyimpan IP mentah
    const rawIp =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
      request.headers.get("x-real-ip") ||
      "";
    const ipHash = rawIp
      ? crypto.createHash("sha256").update(`suko-shop-${rawIp}`).digest("hex").slice(0, 16)
      : null;

    // Lokasi fallback otomatis dari Vercel Geo Headers (tersedia di setiap request production)
    const ipLatRaw = Number(request.headers.get("x-vercel-ip-latitude"));
    const ipLngRaw = Number(request.headers.get("x-vercel-ip-longitude"));
    const ipCity = decodeHeaderSafe(request.headers.get("x-vercel-ip-city"));
    const ipRegion = decodeHeaderSafe(request.headers.get("x-vercel-ip-country-region"));
    const hasIpCoord =
      Number.isFinite(ipLatRaw) &&
      Number.isFinite(ipLngRaw) &&
      (ipLatRaw !== 0 || ipLngRaw !== 0) &&
      ipLatRaw >= -12 &&
      ipLatRaw <= 7 &&
      ipLngRaw >= 94 &&
      ipLngRaw <= 142;

    // Lokasi GPS Akurat dari payload (jika event === "geo" atau disertakan)
    const gpsLat = Number(body?.lat);
    const gpsLng = Number(body?.lng);
    const hasGps =
      Number.isFinite(gpsLat) &&
      Number.isFinite(gpsLng) &&
      (gpsLat !== 0 || gpsLng !== 0) &&
      gpsLat >= -90 &&
      gpsLat <= 90 &&
      gpsLng >= -180 &&
      gpsLng <= 180;

    const nowIso = new Date().toISOString();
    await ensureShopVisitorTable();

    // Cek apakah visitor sudah pernah tercatat
    const existingRows = (await prisma.$queryRawUnsafe(
      `SELECT visitorId, locationSource, lat, lng, city, locality, province, isSurabaya, distanceKm FROM ShopVisitor WHERE visitorId = ? LIMIT 1`,
      visitorId
    )) as any[];
    const existing = existingRows?.[0] || null;

    // Tentukan lokasi terbaik: GPS > existing GPS > IP Geo Vercel
    let locSource = existing?.locationSource || "NONE";
    let lat: number | null = typeof existing?.lat === "number" ? existing.lat : null;
    let lng: number | null = typeof existing?.lng === "number" ? existing.lng : null;
    let accuracyMeters: number | null = null;
    let city: string | null = existing?.city || null;
    let locality: string | null = existing?.locality || null;
    let province: string | null = existing?.province || null;
    let isSurabaya: number = Number(existing?.isSurabaya || 0);
    let distanceKm: number | null = typeof existing?.distanceKm === "number" ? existing.distanceKm : null;

    if (hasGps) {
      locSource = "GPS";
      lat = Math.round(gpsLat * 100000) / 100000;
      lng = Math.round(gpsLng * 100000) / 100000;
      accuracyMeters = Number.isFinite(Number(body?.accuracyMeters))
        ? Math.round(Number(body.accuracyMeters))
        : null;
      city = safeStr(body?.city, 80) || city;
      locality = safeStr(body?.locality, 80) || locality;
      province = safeStr(body?.province, 80) || province;
      isSurabaya = body?.isSurabaya ? 1 : 0;
      distanceKm =
        typeof body?.distanceKm === "number"
          ? Math.round(body.distanceKm * 10) / 10
          : haversineKmFromPakuwon(lat, lng);
    } else if (locSource !== "GPS" && hasIpCoord) {
      locSource = "IP";
      lat = Math.round(ipLatRaw * 10000) / 10000;
      lng = Math.round(ipLngRaw * 10000) / 10000;
      city = ipCity || city || "Indonesia";
      province = ipRegion || province;
      isSurabaya = /\bsurabaya\b/i.test(city || "") ? 1 : 0;
      distanceKm = haversineKmFromPakuwon(lat, lng);
    }

    const incVisit = eventType === "visit" ? 1 : 0;
    const incView = eventType === "view_product" ? 1 : 0;
    const incCart = eventType === "add_cart" ? 1 : 0;
    const incCheckout = eventType === "checkout" ? 1 : 0;
    const addOrderVal =
      eventType === "checkout" && Number.isFinite(Number(body?.orderValue))
        ? Math.max(0, Math.round(Number(body.orderValue)))
        : 0;

    const lastCustomerName = safeStr(body?.customerName, 80);
    const lastMemberNumber = safeStr(body?.memberNumber, 40);
    const lastAddress = safeStr(body?.address, 220);
    const lastShippingMethod = safeStr(body?.shippingMethod, 80);
    const lastViewedProduct = safeStr(body?.productTitle, 120);

    // Jika checkout menyertakan kota/alamat dan belum punya city, perkaya data kota!
    if (eventType === "checkout") {
      const reqCity = safeStr(body?.regencyName, 80);
      const reqDist = safeStr(body?.districtName, 80);
      const reqProv = safeStr(body?.provinceName, 80);
      if (reqCity && locSource !== "GPS") {
        city = reqCity;
        if (reqDist) locality = reqDist;
        if (reqProv) province = reqProv;
        isSurabaya = /\bsurabaya\b/i.test(reqCity) ? 1 : 0;
      }
    }

    if (!existing) {
      await prisma.$executeRawUnsafe(
        `INSERT INTO ShopVisitor (
          visitorId, firstSeenAt, lastSeenAt, visitCount, productViewCount, cartAddCount,
          checkoutCount, totalOrderValue, lastCustomerName, lastMemberNumber, lastAddress,
          lastShippingMethod, lastViewedProduct, deviceType, osName, browserName,
          deviceBrandModel, screenResolution, referrer, locationSource, lat, lng,
          accuracyMeters, city, locality, province, isSurabaya, distanceKm, ipHash, userAgent
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        visitorId,
        nowIso,
        nowIso,
        Math.max(1, incVisit),
        incView,
        incCart,
        incCheckout,
        addOrderVal,
        lastCustomerName,
        lastMemberNumber,
        lastAddress,
        lastShippingMethod,
        lastViewedProduct,
        parsedDev.deviceType,
        parsedDev.osName,
        parsedDev.browserName,
        parsedDev.deviceBrandModel,
        screenResolution,
        referrer,
        locSource,
        lat,
        lng,
        accuracyMeters,
        city,
        locality,
        province,
        isSurabaya,
        distanceKm,
        ipHash,
        ua.slice(0, 260)
      );
    } else {
      await prisma.$executeRawUnsafe(
        `UPDATE ShopVisitor SET
          lastSeenAt = ?,
          visitCount = visitCount + ?,
          productViewCount = productViewCount + ?,
          cartAddCount = cartAddCount + ?,
          checkoutCount = checkoutCount + ?,
          totalOrderValue = totalOrderValue + ?,
          lastCustomerName = COALESCE(?, lastCustomerName),
          lastMemberNumber = COALESCE(?, lastMemberNumber),
          lastAddress = COALESCE(?, lastAddress),
          lastShippingMethod = COALESCE(?, lastShippingMethod),
          lastViewedProduct = COALESCE(?, lastViewedProduct),
          deviceType = ?,
          osName = ?,
          browserName = ?,
          deviceBrandModel = ?,
          screenResolution = COALESCE(?, screenResolution),
          locationSource = ?,
          lat = ?,
          lng = ?,
          accuracyMeters = COALESCE(?, accuracyMeters),
          city = COALESCE(?, city),
          locality = COALESCE(?, locality),
          province = COALESCE(?, province),
          isSurabaya = ?,
          distanceKm = COALESCE(?, distanceKm),
          ipHash = COALESCE(?, ipHash)
        WHERE visitorId = ?`,
        nowIso,
        incVisit,
        incView,
        incCart,
        incCheckout,
        addOrderVal,
        lastCustomerName,
        lastMemberNumber,
        lastAddress,
        lastShippingMethod,
        lastViewedProduct,
        parsedDev.deviceType,
        parsedDev.osName,
        parsedDev.browserName,
        parsedDev.deviceBrandModel,
        screenResolution,
        locSource,
        lat,
        lng,
        accuracyMeters,
        city,
        locality,
        province,
        isSurabaya,
        distanceKm,
        ipHash,
        visitorId
      );
    }

    return NextResponse.json({ success: true });
  } catch (err: any) {
    console.error("[SHOP TRACK POST] Error:", err);
    return NextResponse.json({ success: false }, { status: 200 });
  }
}
