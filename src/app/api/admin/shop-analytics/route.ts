/**
 * API Analitik Pengunjung, Device, Lokasi & Titik Iklan `/shop`:
 * GET /api/admin/shop-analytics (Khusus SUPERVISOR / Super Admin)
 * ============================================================================
 * Mengagregasi data dari tabel `ShopVisitor` di Turso Cloud:
 * - KPI ringkasan (Pengunjung unik, total kunjungan, sudah checkout, nilai order,
 *   rasio Surabaya vs Luar Surabaya, GPS vs IP, pengunjung aktif 24 jam).
 * - Rekomendasi Titik Iklan (Ad Targeting Hotspots): dikelompokkan per area
 *   (Kecamatan/Kota) lengkap dengan centroid `lat, lng`, rekomendasi radius km,
 *   jumlah pengunjung, jumlah pemesan, nilai order, dan rasio konversi.
 * - Breakdown Device (Mobile/Desktop/Tablet), OS, Brand/Model, Browser/In-App,
 *   dan Sumber Trafik (Referrer).
 * - Daftar lengkap titik pengunjung untuk Peta Offline Interaktif & tabel audit.
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { verifyToken } from "@/lib/auth";
import { ensureShopVisitorTable } from "@/lib/shopAnalyticsDb";

export const dynamic = "force-dynamic";

interface RawVisitorRow {
  visitorId: string;
  firstSeenAt: string;
  lastSeenAt: string;
  visitCount: number;
  productViewCount: number;
  cartAddCount: number;
  checkoutCount: number;
  totalOrderValue: number;
  lastCustomerName: string | null;
  lastMemberNumber: string | null;
  lastAddress: string | null;
  lastShippingMethod: string | null;
  lastViewedProduct: string | null;
  deviceType: string;
  osName: string;
  browserName: string;
  deviceBrandModel: string;
  screenResolution: string | null;
  referrer: string | null;
  locationSource: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  city: string | null;
  locality: string | null;
  province: string | null;
  isSurabaya: number;
  distanceKm: number | null;
  ipHash: string | null;
}

function topCounts(items: string[], limit = 10): { label: string; count: number; pct: number }[] {
  const map = new Map<string, number>();
  const total = Math.max(1, items.length);
  for (const raw of items) {
    const k = String(raw || "Lainnya").trim() || "Lainnya";
    map.set(k, (map.get(k) || 0) + 1);
  }
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([label, count]) => ({
      label,
      count,
      pct: Math.round((count / total) * 100),
    }));
}

export async function GET(request: NextRequest) {
  try {
    const token = request.cookies.get("token")?.value;
    if (!token) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    const session = await verifyToken(token);
    if (!session || (session.role !== "SUPERVISOR" && session.nik !== "22054178")) {
      return NextResponse.json({ error: "Forbidden" }, { status: 403 });
    }

    const { searchParams } = new URL(request.url);
    const daysParam = Number(searchParams.get("days") || "30");
    const days = Number.isFinite(daysParam) && daysParam > 0 && daysParam <= 365 ? daysParam : 30;

    await ensureShopVisitorTable();

    const cutoffIso = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const rows = (await prisma.$queryRawUnsafe(
      `SELECT
        visitorId, firstSeenAt, lastSeenAt, visitCount, productViewCount, cartAddCount,
        checkoutCount, totalOrderValue, lastCustomerName, lastMemberNumber, lastAddress,
        lastShippingMethod, lastViewedProduct, deviceType, osName, browserName,
        deviceBrandModel, screenResolution, referrer, locationSource, lat, lng,
        accuracyMeters, city, locality, province, isSurabaya, distanceKm, ipHash
       FROM ShopVisitor
       WHERE lastSeenAt >= ?
       ORDER BY lastSeenAt DESC
       LIMIT 1000`,
      cutoffIso
    )) as RawVisitorRow[];

    const nowMs = Date.now();
    const last24hMs = nowMs - 24 * 60 * 60 * 1000;

    let totalVisits = 0;
    let totalViews = 0;
    let totalCartAdds = 0;
    let totalCheckouts = 0;
    let totalOrderValue = 0;
    let orderedVisitors = 0;
    let surabayaVisitors = 0;
    let outsideVisitors = 0;
    let gpsVerifiedCount = 0;
    let ipApproxCount = 0;
    let active24hCount = 0;

    // Agregasi Hotspot Lokasi untuk Rekomendasi Titik Iklan
    const hotspotMap = new Map<
      string,
      {
        areaLabel: string;
        city: string;
        locality: string;
        isSurabaya: boolean;
        visitors: number;
        visits: number;
        orderedVisitors: number;
        checkouts: number;
        orderValue: number;
        latSum: number;
        lngSum: number;
        coordCount: number;
        gpsCount: number;
      }
    >();

    const normalizedVisitors = rows.map((r) => {
      const visitCount = Number(r.visitCount || 1);
      const productViewCount = Number(r.productViewCount || 0);
      const cartAddCount = Number(r.cartAddCount || 0);
      const checkoutCount = Number(r.checkoutCount || 0);
      const orderVal = Number(r.totalOrderValue || 0);
      const isSby = Number(r.isSurabaya || 0) === 1;
      const lat = typeof r.lat === "number" && Number.isFinite(r.lat) ? r.lat : null;
      const lng = typeof r.lng === "number" && Number.isFinite(r.lng) ? r.lng : null;

      totalVisits += visitCount;
      totalViews += productViewCount;
      totalCartAdds += cartAddCount;
      totalCheckouts += checkoutCount;
      totalOrderValue += orderVal;
      if (checkoutCount > 0) orderedVisitors++;
      if (isSby) surabayaVisitors++;
      else if (r.city || lat !== null) outsideVisitors++;

      if (r.locationSource === "GPS") gpsVerifiedCount++;
      else if (r.locationSource === "IP") ipApproxCount++;

      const seenMs = new Date(r.lastSeenAt).getTime();
      if (Number.isFinite(seenMs) && seenMs >= last24hMs) active24hCount++;

      const cleanCity = (r.city || (isSby ? "Kota Surabaya" : "")).trim();
      const cleanLoc = (r.locality || "").trim();
      const areaLabel =
        cleanLoc && cleanCity && cleanLoc.toLowerCase() !== cleanCity.toLowerCase()
          ? `${cleanLoc}, ${cleanCity}`
          : cleanCity || cleanLoc || "Lokasi Belum Terdeteksi";

      if (cleanCity || cleanLoc || (lat !== null && lng !== null)) {
        const key = areaLabel.toLowerCase();
        const cur = hotspotMap.get(key) || {
          areaLabel,
          city: cleanCity || "Indonesia",
          locality: cleanLoc,
          isSurabaya: isSby,
          visitors: 0,
          visits: 0,
          orderedVisitors: 0,
          checkouts: 0,
          orderValue: 0,
          latSum: 0,
          lngSum: 0,
          coordCount: 0,
          gpsCount: 0,
        };
        cur.visitors += 1;
        cur.visits += visitCount;
        if (checkoutCount > 0) cur.orderedVisitors += 1;
        cur.checkouts += checkoutCount;
        cur.orderValue += orderVal;
        if (lat !== null && lng !== null) {
          cur.latSum += lat;
          cur.lngSum += lng;
          cur.coordCount += 1;
        }
        if (r.locationSource === "GPS") cur.gpsCount += 1;
        hotspotMap.set(key, cur);
      }

      return {
        visitorId: r.visitorId,
        firstSeenAt: r.firstSeenAt,
        lastSeenAt: r.lastSeenAt,
        visitCount,
        productViewCount,
        cartAddCount,
        checkoutCount,
        totalOrderValue: orderVal,
        hasOrdered: checkoutCount > 0,
        lastCustomerName: r.lastCustomerName,
        lastMemberNumber: r.lastMemberNumber,
        lastAddress: r.lastAddress,
        lastShippingMethod: r.lastShippingMethod,
        lastViewedProduct: r.lastViewedProduct,
        deviceType: r.deviceType || "Mobile",
        osName: r.osName || "Unknown",
        browserName: r.browserName || "Unknown",
        deviceBrandModel: r.deviceBrandModel || "Unknown",
        screenResolution: r.screenResolution,
        referrer: r.referrer || "Direct / Link WA",
        locationSource: r.locationSource || "NONE",
        lat,
        lng,
        accuracyMeters: r.accuracyMeters,
        city: cleanCity || null,
        locality: cleanLoc || null,
        province: r.province,
        areaLabel,
        isSurabaya: isSby,
        distanceKm: typeof r.distanceKm === "number" ? r.distanceKm : null,
      };
    });

    // Urutkan Hotspot Iklan: skor prioritas = (pemesan * 5) + pengunjung + (gps * 0.5)
    const adHotspots = Array.from(hotspotMap.values())
      .map((h) => {
        const avgLat = h.coordCount > 0 ? Math.round((h.latSum / h.coordCount) * 100000) / 100000 : null;
        const avgLng = h.coordCount > 0 ? Math.round((h.lngSum / h.coordCount) * 100000) / 100000 : null;
        const conversionPct = h.visitors > 0 ? Math.round((h.orderedVisitors / h.visitors) * 100) : 0;
        const priorityScore = h.orderedVisitors * 5 + h.visitors + h.gpsCount * 0.5;
        const recommendedRadiusKm = h.isSurabaya
          ? h.locality
            ? 3
            : 5
          : 10;
        return {
          areaLabel: h.areaLabel,
          city: h.city,
          locality: h.locality,
          isSurabaya: h.isSurabaya,
          visitors: h.visitors,
          visits: h.visits,
          orderedVisitors: h.orderedVisitors,
          checkouts: h.checkouts,
          orderValue: h.orderValue,
          conversionPct,
          gpsCount: h.gpsCount,
          lat: avgLat,
          lng: avgLng,
          recommendedRadiusKm,
          priorityScore,
        };
      })
      .sort((a, b) => b.priorityScore - a.priorityScore)
      .slice(0, 25);

    const uniqueVisitors = normalizedVisitors.length;

    return NextResponse.json({
      success: true,
      days,
      generatedAt: new Date().toISOString(),
      summary: {
        uniqueVisitors,
        totalVisits,
        totalViews,
        totalCartAdds,
        totalCheckouts,
        orderedVisitors,
        totalOrderValue,
        conversionRatePct: uniqueVisitors > 0 ? Math.round((orderedVisitors / uniqueVisitors) * 1000) / 10 : 0,
        surabayaVisitors,
        outsideVisitors,
        gpsVerifiedCount,
        ipApproxCount,
        active24hCount,
      },
      breakdowns: {
        deviceTypes: topCounts(normalizedVisitors.map((v) => v.deviceType), 5),
        osList: topCounts(normalizedVisitors.map((v) => v.osName), 8),
        brands: topCounts(normalizedVisitors.map((v) => v.deviceBrandModel), 10),
        browsers: topCounts(normalizedVisitors.map((v) => v.browserName), 8),
        referrers: topCounts(normalizedVisitors.map((v) => v.referrer), 8),
      },
      adHotspots,
      visitors: normalizedVisitors,
    });
  } catch (err: any) {
    console.error("[ADMIN SHOP ANALYTICS GET] Error:", err);
    return NextResponse.json(
      { success: false, error: "Gagal memuat analitik pengunjung shop." },
      { status: 500 }
    );
  }
}
