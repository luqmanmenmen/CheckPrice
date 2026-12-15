/**
 * src/lib/shopLinkCode.ts
 * ============================================================================
 * Generator & Decoder Link Unik Produk Khusus Admin (`/c/<kode-unik>`).
 * - Menghasilkan kode unik ringkas & non-tebak untuk setiap SKU produk
 *   (berbeda dari `/shop` agar Admin Luqman bisa langsung klik dari pesan WA).
 * - 100% deterministik & 0ms (tidak memblokir popup WhatsApp di HP/browser).
 * ============================================================================
 */

const XOR_SALT = BigInt("0x5A3C91E7");
const OFFSET = BigInt("1048576"); // 2^20 agar panjang token selalu rapi (7-9 karakter)

function checksumChar(str: string): string {
  let sum = 7;
  for (let i = 0; i < str.length; i++) {
    sum = (sum * 31 + str.charCodeAt(i)) % 36;
  }
  return sum.toString(36);
}

/** Mengubah SKU menjadi kode link unik ringkas (misal: `45313428` -> `p1m8x4k2a`) */
export function encodeAdminProductToken(sku: string): string {
  const clean = String(sku || "").trim();
  if (!clean) return "";

  if (/^\d{1,14}$/.test(clean)) {
    // Pertahankan info jumlah leading zero (mis. 07123456) pada digit pertama
    const leadingZeros = clean.length - clean.replace(/^0+/, "").length;
    const numeric = BigInt(clean || "0");
    const scrambled = (numeric ^ XOR_SALT) + OFFSET;
    const body = `${leadingZeros}${scrambled.toString(36)}`;
    return `p${body}${checksumChar(body)}`;
  }

  // Fallback untuk SKU alfanumerik (URL-safe hex terbalik)
  let hex = "";
  for (let i = 0; i < clean.length; i++) {
    hex += clean.charCodeAt(i).toString(16).padStart(2, "0");
  }
  const rev = hex.split("").reverse().join("");
  return `a${rev}${checksumChar(rev)}`;
}

/** Mendekode kembali kode link unik (`/c/<kode>`) menjadi SKU asli */
export function decodeAdminProductToken(token: string): string | null {
  const raw = String(token || "").trim().toLowerCase();
  if (!raw || raw.length < 3) return null;

  if (raw.startsWith("p")) {
    const body = raw.slice(1, -1);
    const chk = raw.slice(-1);
    if (body.length < 2 || checksumChar(body) !== chk) return null;
    const leadingZeros = parseInt(body[0], 10);
    if (Number.isNaN(leadingZeros) || leadingZeros < 0 || leadingZeros > 9) return null;
    const base36Part = body.slice(1);
    if (!/^[0-9a-z]+$/.test(base36Part)) return null;
    try {
      let val = BigInt(0);
      for (const ch of base36Part) {
        const d = parseInt(ch, 36);
        if (Number.isNaN(d)) return null;
        val = val * BigInt(36) + BigInt(d);
      }
      if (val < OFFSET) return null;
      const numeric = (val - OFFSET) ^ XOR_SALT;
      if (numeric < BigInt(0)) return null;
      return "0".repeat(leadingZeros) + numeric.toString(10);
    } catch {
      return null;
    }
  }

  if (raw.startsWith("a")) {
    const rev = raw.slice(1, -1);
    const chk = raw.slice(-1);
    if (rev.length < 2 || rev.length % 2 !== 0 || checksumChar(rev) !== chk) return null;
    const hex = rev.split("").reverse().join("");
    try {
      let out = "";
      for (let i = 0; i < hex.length; i += 2) {
        out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
      }
      return out || null;
    } catch {
      return null;
    }
  }

  // Fallback ramah jika seseorang langsung memasukkan SKU mentah
  if (/^[a-z0-9\-_]{4,24}$/i.test(raw)) {
    return token.trim();
  }
  return null;
}

/** Membangun URL unik lengkap khusus pengecekan Admin Luqman (bukan /shop!) */
export function buildAdminUniqueProductUrl(sku: string): string {
  const token = encodeAdminProductToken(sku);
  if (!token) return "";
  const origin =
    typeof window !== "undefined" && window.location?.origin
      ? window.location.origin
      : "https://www.luqmanganteng.my.id";
  return `${origin}/c/${token}`;
}
