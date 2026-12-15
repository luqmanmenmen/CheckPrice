/**
 * API Verifikasi Lokasi Akurat Pengunjung /shop: POST /api/shop/geo-check
 * ============================================================================
 * Menerima koordinat GPS akurat (lat, lng, accuracy) dari browser pengunjung,
 * memverifikasi apakah berada di dalam area Kota Surabaya (reverse geocode +
 * validasi batas geografis Surabaya), serta menghitung jarak ke SUKO Pakuwon Mall.
 *
 * Dipakai untuk mengaktifkan/menonaktifkan pengiriman Instan/Same Day &
 * Shopee Express (SPX) yang khusus melayani area Kota Surabaya.
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

// Titik toko SUKO Pakuwon Mall Surabaya
const PAKUWON_LAT = -7.2892;
const PAKUWON_LNG = 112.6756;

// Batas geografis ketat Kota Surabaya (fallback jika layanan reverse-geocode timeout)
const SBY_MIN_LAT = -7.352;
const SBY_MAX_LAT = -7.193;
const SBY_MIN_LNG = 112.600;
const SBY_MAX_LNG = 112.840;

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}

function isInsideSurabayaBbox(lat: number, lng: number): boolean {
  return lat >= SBY_MIN_LAT && lat <= SBY_MAX_LAT && lng >= SBY_MIN_LNG && lng <= SBY_MAX_LNG;
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json().catch(() => ({}));
    const lat = Number(body?.lat);
    const lng = Number(body?.lng);
    const accuracy = Number.isFinite(Number(body?.accuracy)) ? Math.round(Number(body.accuracy)) : null;

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return NextResponse.json(
        { success: false, error: "Koordinat lokasi tidak valid." },
        { status: 400 }
      );
    }

    const distanceKm = haversineKm(lat, lng, PAKUWON_LAT, PAKUWON_LNG);

    let isSurabaya: boolean | null = null;
    let city = "";
    let locality = "";
    let province = "";

    // Jalur 1: BigDataCloud Reverse Geocode (cepat < 300ms, akurat bedakan Surabaya vs Sidoarjo/Gresik)
    try {
      const url = `https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${encodeURIComponent(
        String(lat)
      )}&longitude=${encodeURIComponent(String(lng))}&localityLanguage=id`;
      const res = await fetch(url, {
        headers: { Accept: "application/json", "User-Agent": "SUKO-Online-Store/1.0" },
        cache: "no-store",
        signal: AbortSignal.timeout(4500),
      });
      if (res.ok) {
        const data = await res.json();
        const admins: any[] = Array.isArray(data?.localityInfo?.administrative)
          ? data.localityInfo.administrative
          : [];

        const adminCity = admins.find((a) => a?.adminLevel === 5 || a?.adminLevel === 6)?.name || "";
        const adminProv = admins.find((a) => a?.adminLevel === 4)?.name || "";

        city = String(adminCity || data?.city || "").trim();
        locality = String(data?.locality || "").trim();
        province = String(adminProv || data?.principalSubdivision || "").trim();

        const combinedCity = `${city} ${String(data?.city || "")}`.toLowerCase();
        const combinedAll = `${combinedCity} ${admins.map((a) => String(a?.name || "")).join(" ")}`.toLowerCase();

        // Pastikan benar-benar Kota Surabaya (bukan Sidoarjo / Gresik / Bangkalan / kota lain)
        const mentionsOtherNeighbor =
          /\b(sidoarjo|gresik|bangkalan|mojokerto|lamongan|pasuruan|malang|jakarta|bandung|semarang|yogyakarta|depok|bekasi|tangerang|bogor)\b/i.test(
            combinedCity
          );
        const mentionsSurabaya = /\bsurabaya\b/i.test(combinedAll);

        if (mentionsSurabaya && !mentionsOtherNeighbor) {
          isSurabaya = true;
        } else if (city || locality || province) {
          isSurabaya = false;
        }
      }
    } catch {}

    // Jalur 2 (Fallback): OpenStreetMap Nominatim jika Jalur 1 belum menghasilkan kepastian
    if (isSurabaya === null) {
      try {
        const nomUrl = `https://nominatim.openstreetmap.org/reverse?format=json&lat=${encodeURIComponent(
          String(lat)
        )}&lon=${encodeURIComponent(String(lng))}&zoom=12&addressdetails=1`;
        const res = await fetch(nomUrl, {
          headers: {
            Accept: "application/json",
            "User-Agent": "SUKO-Pakuwon-Catalog/1.0 (contact@luqmanganteng.my.id)",
          },
          cache: "no-store",
          signal: AbortSignal.timeout(4500),
        });
        if (res.ok) {
          const data = await res.json();
          const addr = data?.address || {};
          city = String(addr.city || addr.county || addr.town || addr.municipality || "").trim();
          locality = String(addr.suburb || addr.city_district || addr.village || "").trim();
          province = String(addr.state || "").trim();
          isSurabaya = /\bsurabaya\b/i.test(city) && !/\b(sidoarjo|gresik)\b/i.test(city);
        }
      } catch {}
    }

    // Jalur 3 (Fallback Terakhir): Batas Geografis Ketat Kota Surabaya
    if (isSurabaya === null) {
      isSurabaya = isInsideSurabayaBbox(lat, lng);
      if (!city) city = isSurabaya ? "Kota Surabaya" : "Luar Kota Surabaya";
    }

    // Jika jarak > 30 km dari Pakuwon Mall Surabaya, pasti di luar Kota Surabaya
    if (distanceKm > 30) {
      isSurabaya = false;
    }

    const labelParts = [
      locality && locality.toLowerCase() !== city.toLowerCase() ? locality : "",
      city || (isSurabaya ? "Kota Surabaya" : "Luar Surabaya"),
    ].filter(Boolean);

    return NextResponse.json({
      success: true,
      isSurabaya,
      city: city || (isSurabaya ? "Kota Surabaya" : "Luar Surabaya"),
      locality,
      province,
      cityLabel: labelParts.join(", "),
      distanceKm,
      accuracyMeters: accuracy,
    });
  } catch (err: any) {
    console.error("[SHOP GEO CHECK] Error:", err);
    return NextResponse.json(
      { success: false, error: "Gagal memverifikasi lokasi." },
      { status: 500 }
    );
  }
}
