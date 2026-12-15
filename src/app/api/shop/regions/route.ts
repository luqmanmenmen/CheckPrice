/**
 * API Publik Wilayah Seluruh Indonesia + Kode Pos: GET /api/shop/regions
 * ============================================================================
 * Menyediakan dropdown berjenjang ala CPNS (38 Provinsi -> Kab/Kota -> Kecamatan
 * -> Kelurahan/Desa -> Kode Pos resmi) dengan in-memory cache 6 jam + fallback.
 * ============================================================================
 */

import { NextRequest, NextResponse } from "next/server";

export const dynamic = "force-dynamic";

interface RegionOption {
  id: string;
  name: string;
}

const REGION_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 jam
const REGION_CACHE_MAX = 400;
const regionCache = new Map<string, { items: RegionOption[]; expiresAt: number }>();

function getCached(key: string): RegionOption[] | null {
  const hit = regionCache.get(key);
  if (!hit) return null;
  if (Date.now() > hit.expiresAt) {
    regionCache.delete(key);
    return null;
  }
  return hit.items;
}

function setCached(key: string, items: RegionOption[]) {
  if (regionCache.size >= REGION_CACHE_MAX) {
    const oldest = regionCache.keys().next().value;
    if (oldest !== undefined) regionCache.delete(oldest);
  }
  regionCache.set(key, { items, expiresAt: Date.now() + REGION_CACHE_TTL_MS });
}

async function fetchCloudAlertList(url: string): Promise<RegionOption[]> {
  const res = await fetch(url, {
    headers: { Accept: "application/json", "User-Agent": "SUKO-Online-Store/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const arr = Array.isArray(data?.result) ? data.result : [];
  return arr
    .map((r: any) => ({
      id: String(r?.id ?? "").trim(),
      name: String(r?.text ?? r?.name ?? "").trim(),
    }))
    .filter((x: RegionOption) => x.id && x.name)
    .sort((a: RegionOption, b: RegionOption) => a.name.localeCompare(b.name, "id-ID"));
}

async function fetchWilayahIdFallback(path: string): Promise<RegionOption[]> {
  const res = await fetch(`https://wilayah.id/api/${path}`, {
    headers: { Accept: "application/json", "User-Agent": "SUKO-Online-Store/1.0" },
    cache: "no-store",
    signal: AbortSignal.timeout(7000),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  const arr = Array.isArray(data?.data) ? data.data : [];
  return arr
    .map((r: any) => ({
      id: `wid:${String(r?.code ?? "").trim()}`,
      name: String(r?.name ?? "").trim(),
    }))
    .filter((x: RegionOption) => x.id !== "wid:" && x.name)
    .sort((a: RegionOption, b: RegionOption) => a.name.localeCompare(b.name, "id-ID"));
}

function normalizePlaceName(s: string): string {
  return String(s || "")
    .toLowerCase()
    .replace(/\b(kabupaten|kab\.?|kota|adm\.?|administrasi|kecamatan|kec\.?|kelurahan|kel\.?|desa)\b/g, "")
    .replace(/[^a-z0-9]/g, "");
}

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const level = (searchParams.get("level") || "provinces").toLowerCase();
    const provinceId = (searchParams.get("provinceId") || "").trim();
    const regencyId = (searchParams.get("regencyId") || "").trim();
    const districtId = (searchParams.get("districtId") || "").trim();
    const villageName = (searchParams.get("villageName") || "").trim();
    const districtName = (searchParams.get("districtName") || "").trim();
    const regencyName = (searchParams.get("regencyName") || "").trim();

    if (level === "provinces") {
      const ck = "provinces";
      const cached = getCached(ck);
      if (cached) return NextResponse.json({ success: true, items: cached, cached: true });

      let items: RegionOption[] = [];
      try {
        items = await fetchCloudAlertList("https://alamat.thecloudalert.com/api/provinsi/get/");
      } catch {
        items = await fetchWilayahIdFallback("provinces.json");
      }
      if (items.length > 0) setCached(ck, items);
      return NextResponse.json({ success: true, items });
    }

    if (level === "regencies") {
      if (!provinceId) return NextResponse.json({ success: true, items: [] });
      const ck = `reg:${provinceId}`;
      const cached = getCached(ck);
      if (cached) return NextResponse.json({ success: true, items: cached, cached: true });

      let items: RegionOption[] = [];
      if (provinceId.startsWith("wid:")) {
        items = await fetchWilayahIdFallback(`regencies/${encodeURIComponent(provinceId.slice(4))}.json`);
      } else {
        items = await fetchCloudAlertList(
          `https://alamat.thecloudalert.com/api/kabkota/get/?d_provinsi_id=${encodeURIComponent(provinceId)}`
        );
      }
      if (items.length > 0) setCached(ck, items);
      return NextResponse.json({ success: true, items });
    }

    if (level === "districts") {
      if (!regencyId) return NextResponse.json({ success: true, items: [] });
      const ck = `dis:${regencyId}`;
      const cached = getCached(ck);
      if (cached) return NextResponse.json({ success: true, items: cached, cached: true });

      let items: RegionOption[] = [];
      if (regencyId.startsWith("wid:")) {
        items = await fetchWilayahIdFallback(`districts/${encodeURIComponent(regencyId.slice(4))}.json`);
      } else {
        items = await fetchCloudAlertList(
          `https://alamat.thecloudalert.com/api/kecamatan/get/?d_kabkota_id=${encodeURIComponent(regencyId)}`
        );
      }
      if (items.length > 0) setCached(ck, items);
      return NextResponse.json({ success: true, items });
    }

    if (level === "villages") {
      if (!districtId) return NextResponse.json({ success: true, items: [] });
      const ck = `vil:${districtId}`;
      const cached = getCached(ck);
      if (cached) return NextResponse.json({ success: true, items: cached, cached: true });

      let items: RegionOption[] = [];
      if (districtId.startsWith("wid:")) {
        items = await fetchWilayahIdFallback(`villages/${encodeURIComponent(districtId.slice(4))}.json`);
      } else {
        items = await fetchCloudAlertList(
          `https://alamat.thecloudalert.com/api/kelurahan/get/?d_kecamatan_id=${encodeURIComponent(districtId)}`
        );
      }
      if (items.length > 0) setCached(ck, items);
      return NextResponse.json({ success: true, items });
    }

    if (level === "postal") {
      const ck = `pos:${regencyId}:${districtId}:${normalizePlaceName(villageName)}`;
      const cached = getCached(ck);
      if (cached) return NextResponse.json({ success: true, items: cached, cached: true });

      const exactCodes: string[] = [];
      const broadCodes: string[] = [];
      const normVil = normalizePlaceName(villageName);
      const normDis = normalizePlaceName(districtName);
      const normReg = normalizePlaceName(regencyName);

      // Jalur 1: Cari kode pos eksak per Kelurahan/Desa via indeks pencarian resmi
      const searchTerms = [
        villageName && districtName ? `${villageName} ${districtName}` : "",
        villageName || districtName,
      ].filter(Boolean);

      for (const kw of searchTerms) {
        if (exactCodes.length > 0) break;
        try {
          const res = await fetch(
            `https://alamat.thecloudalert.com/api/cari/index/?keyword=${encodeURIComponent(kw)}`,
            {
              headers: { Accept: "application/json", "User-Agent": "SUKO-Online-Store/1.0" },
              cache: "no-store",
              signal: AbortSignal.timeout(6000),
            }
          );
          if (!res.ok) continue;
          const data = await res.json();
          const list = Array.isArray(data?.result) ? data.result : [];
          for (const row of list) {
            const kp = String(row?.kodepos || "").trim();
            if (!/^\d{5}$/.test(kp)) continue;
            const rVil = normalizePlaceName(row?.desakel || "");
            const rDis = normalizePlaceName(row?.kecamatan || "");
            const rReg = normalizePlaceName(row?.kabkota || "");

            const matchVil = !normVil || rVil === normVil || rVil.includes(normVil) || normVil.includes(rVil);
            const matchDis = !normDis || rDis === normDis || rDis.includes(normDis) || normDis.includes(rDis);
            const matchReg = !normReg || rReg === normReg || rReg.includes(normReg) || normReg.includes(rReg);

            if (matchVil && matchDis && matchReg) {
              if (!exactCodes.includes(kp)) exactCodes.push(kp);
            } else if (matchDis && matchReg) {
              if (!broadCodes.includes(kp)) broadCodes.push(kp);
            }
          }
        } catch {}
      }

      // Jalur 2: Daftar kode pos resmi per Kab/Kota + Kecamatan
      if (regencyId && districtId && !regencyId.startsWith("wid:") && !districtId.startsWith("wid:")) {
        try {
          const list2 = await fetchCloudAlertList(
            `https://alamat.thecloudalert.com/api/kodepos/get/?d_kabkota_id=${encodeURIComponent(
              regencyId
            )}&d_kecamatan_id=${encodeURIComponent(districtId)}`
          );
          for (const it of list2) {
            const kp = it.name.trim();
            if (/^\d{5}$/.test(kp) && !exactCodes.includes(kp) && !broadCodes.includes(kp)) {
              broadCodes.push(kp);
            }
          }
        } catch {}
      }

      const merged = [...exactCodes, ...broadCodes];
      const items: RegionOption[] = merged.map((kp) => ({
        id: kp,
        name: villageName ? `${kp} — Kel. ${villageName}` : kp,
      }));
      if (items.length > 0) setCached(ck, items);
      return NextResponse.json({ success: true, items, recommended: exactCodes[0] || merged[0] || "" });
    }

    return NextResponse.json({ success: false, error: "Level wilayah tidak valid" }, { status: 400 });
  } catch (err: any) {
    console.error("[SHOP REGIONS GET] Error:", err);
    return NextResponse.json({ success: false, items: [], error: "Gagal memuat data wilayah." }, { status: 500 });
  }
}
