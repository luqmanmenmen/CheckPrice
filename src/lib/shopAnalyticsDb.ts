/**
 * src/lib/shopAnalyticsDb.ts
 * ============================================================================
 * Lapisan Database Turso Cloud untuk Analitik Pengunjung, Device, Lokasi,
 * dan Rekomendasi Titik Iklan Halaman E-Commerce `/shop`.
 * - Auto-create tabel `ShopVisitor` & index secara aman (idempoten).
 * - Parser User-Agent akurat (Mobile/Tablet/Desktop, OS, Brand/Model, Browser,
 *   In-App Instagram/TikTok/WhatsApp/Facebook).
 * ============================================================================
 */

import prisma from "@/lib/prisma";

let tableInitialized = false;

export async function ensureShopVisitorTable(): Promise<void> {
  if (tableInitialized) return;
  await prisma.$executeRawUnsafe(`
    CREATE TABLE IF NOT EXISTS ShopVisitor (
      visitorId TEXT PRIMARY KEY,
      firstSeenAt TEXT NOT NULL,
      lastSeenAt TEXT NOT NULL,
      visitCount INTEGER NOT NULL DEFAULT 1,
      productViewCount INTEGER NOT NULL DEFAULT 0,
      cartAddCount INTEGER NOT NULL DEFAULT 0,
      checkoutCount INTEGER NOT NULL DEFAULT 0,
      totalOrderValue INTEGER NOT NULL DEFAULT 0,
      lastCustomerName TEXT,
      lastMemberNumber TEXT,
      lastAddress TEXT,
      lastShippingMethod TEXT,
      lastViewedProduct TEXT,
      deviceType TEXT NOT NULL DEFAULT 'Mobile',
      osName TEXT NOT NULL DEFAULT 'Unknown',
      browserName TEXT NOT NULL DEFAULT 'Unknown',
      deviceBrandModel TEXT NOT NULL DEFAULT 'Unknown',
      screenResolution TEXT,
      referrer TEXT DEFAULT 'Direct',
      locationSource TEXT NOT NULL DEFAULT 'NONE',
      lat REAL,
      lng REAL,
      accuracyMeters INTEGER,
      city TEXT,
      locality TEXT,
      province TEXT,
      isSurabaya INTEGER NOT NULL DEFAULT 0,
      distanceKm REAL,
      ipHash TEXT,
      userAgent TEXT
    )
  `);
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS idx_shop_visitor_last_seen ON ShopVisitor(lastSeenAt DESC)`
  );
  await prisma.$executeRawUnsafe(
    `CREATE INDEX IF NOT EXISTS idx_shop_visitor_checkout ON ShopVisitor(checkoutCount DESC)`
  );
  tableInitialized = true;
}

export interface ParsedDeviceInfo {
  deviceType: "Mobile" | "Tablet" | "Desktop";
  osName: string;
  browserName: string;
  deviceBrandModel: string;
}

export function parseUserAgentDevice(rawUa: string, deviceHint?: string): ParsedDeviceInfo {
  const ua = String(rawUa || "");
  const low = ua.toLowerCase();

  // 1. Device Type
  let deviceType: "Mobile" | "Tablet" | "Desktop" = "Desktop";
  if (/ipad|tablet|playbook|silk|(android(?!.*mobile))/i.test(ua)) {
    deviceType = "Tablet";
  } else if (/mobile|iphone|ipod|android|blackberry|iemobile|opera mini|windows phone/i.test(ua)) {
    deviceType = "Mobile";
  }

  // 2. OS Name & Version
  let osName = "Lainnya";
  const iosMatch = ua.match(/OS (\d+)[._](\d+)/i);
  const andMatch = ua.match(/Android\s+([\d.]+)/i);
  if (/iphone|ipad|ipod/i.test(ua)) {
    osName = iosMatch ? `iOS ${iosMatch[1]}.${iosMatch[2]}` : "iOS";
  } else if (/android/i.test(ua)) {
    osName = andMatch ? `Android ${andMatch[1].split(".").slice(0, 2).join(".")}` : "Android";
  } else if (/windows nt 10/i.test(ua)) {
    osName = "Windows 10/11";
  } else if (/windows/i.test(ua)) {
    osName = "Windows";
  } else if (/mac os x/i.test(ua)) {
    osName = "macOS";
  } else if (/linux/i.test(ua)) {
    osName = "Linux";
  }

  // 3. Browser / In-App Container (penting untuk analisis sumber trafik iklan!)
  let browserName = "Browser Lain";
  if (/instagram/i.test(ua)) browserName = "Instagram App";
  else if (/bytedancewebview|musical_ly|tiktok/i.test(ua)) browserName = "TikTok App";
  else if (/fban|fbav|fb_iab/i.test(ua)) browserName = "Facebook App";
  else if (/whatsapp/i.test(ua)) browserName = "WhatsApp";
  else if (/line\//i.test(ua)) browserName = "LINE App";
  else if (/edg\//i.test(ua) || /edga\//i.test(ua) || /edgios\//i.test(ua)) browserName = "Microsoft Edge";
  else if (/samsungbrowser/i.test(ua)) browserName = "Samsung Internet";
  else if (/opr\/|opera/i.test(ua)) browserName = "Opera";
  else if (/firefox|fxios/i.test(ua)) browserName = "Firefox";
  else if (/crios|chrome/i.test(ua)) browserName = "Chrome";
  else if (/safari/i.test(ua)) browserName = "Safari";

  // 4. Device Brand / Model
  let deviceBrandModel = String(deviceHint || "").trim();
  if (!deviceBrandModel) {
    if (/iphone/i.test(ua)) deviceBrandModel = "Apple iPhone";
    else if (/ipad/i.test(ua)) deviceBrandModel = "Apple iPad";
    else if (/macintosh/i.test(ua)) deviceBrandModel = "Apple Mac";
    else if (/sm-[a-z0-9]+|samsung/i.test(ua)) {
      const sm = ua.match(/SM-[A-Z0-9]+/i);
      deviceBrandModel = sm ? `Samsung ${sm[0].toUpperCase()}` : "Samsung Galaxy";
    } else if (/redmi|poco|mi\s\d|xiaomi|22\d{5}|23\d{5}|24\d{5}/i.test(ua)) {
      const m = ua.match(/(Redmi[^;)]+|POCO[^;)]+|Mi\s+[A-Za-z0-9\s]+)/i);
      deviceBrandModel = m ? m[1].trim().slice(0, 32) : "Xiaomi / Redmi";
    } else if (/cph\d+|oppo/i.test(ua)) {
      const m = ua.match(/CPH\d+/i);
      deviceBrandModel = m ? `OPPO ${m[0].toUpperCase()}` : "OPPO";
    } else if (/v\d{4}|vivo/i.test(ua)) {
      const m = ua.match(/\bV\d{4}[A-Z]?\b/i);
      deviceBrandModel = m ? `Vivo ${m[0].toUpperCase()}` : "Vivo";
    } else if (/rmx\d+|realme/i.test(ua)) {
      const m = ua.match(/RMX\d+/i);
      deviceBrandModel = m ? `Realme ${m[0].toUpperCase()}` : "Realme";
    } else if (/infinix|tecno|itel/i.test(ua)) {
      const m = ua.match(/(Infinix|TECNO|itel)[^;)]*/i);
      deviceBrandModel = m ? m[0].trim().slice(0, 32) : "Infinix / Tecno";
    } else if (/pixel/i.test(ua)) {
      const m = ua.match(/Pixel\s*[A-Za-z0-9\s]*/i);
      deviceBrandModel = m ? `Google ${m[0].trim().slice(0, 24)}` : "Google Pixel";
    } else if (/huawei|honor/i.test(ua)) {
      deviceBrandModel = "Huawei / Honor";
    } else if (/windows/i.test(ua)) {
      deviceBrandModel = "Windows PC / Laptop";
    } else if (low.includes("android")) {
      const genericModel = ua.match(/Android\s+[\d.]+;\s*([^;)]+)/i);
      const cand = genericModel?.[1]?.replace(/\s*Build\/.*/i, "").trim();
      deviceBrandModel = cand && cand.toLowerCase() !== "k" ? cand.slice(0, 32) : "Android Device";
    } else {
      deviceBrandModel = deviceType === "Desktop" ? "Komputer / Laptop" : "Perangkat Mobile";
    }
  }

  return { deviceType, osName, browserName, deviceBrandModel };
}

export function classifyReferrer(rawRef?: string | null, browserName?: string): string {
  const r = String(rawRef || "").toLowerCase();
  if (r.includes("instagram") || browserName === "Instagram App") return "Instagram";
  if (r.includes("tiktok") || browserName === "TikTok App") return "TikTok";
  if (r.includes("facebook") || r.includes("fb.") || browserName === "Facebook App") return "Facebook";
  if (r.includes("wa.me") || r.includes("whatsapp") || browserName === "WhatsApp") return "WhatsApp";
  if (r.includes("google.")) return "Google";
  if (r.includes("shopee")) return "Shopee";
  if (r.includes("youtube") || r.includes("youtu.be")) return "YouTube";
  if (r.includes("luqmanganteng")) return "Internal / Direct";
  if (r.startsWith("http")) {
    try {
      return new URL(r).hostname.replace(/^www\./, "");
    } catch {}
  }
  return "Direct / Link WA";
}

export function haversineKmFromPakuwon(lat: number, lng: number): number {
  const PAKUWON_LAT = -7.2896;
  const PAKUWON_LNG = 112.6747;
  const R = 6371;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat - PAKUWON_LAT);
  const dLon = toRad(lng - PAKUWON_LNG);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(PAKUWON_LAT)) * Math.cos(toRad(lat)) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
  return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a)) * 10) / 10;
}
