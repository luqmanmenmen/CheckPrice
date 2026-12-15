/**
 * src/lib/shopImageGuard.ts
 * ============================================================================
 * Proteksi Foto Ketat Khusus `/shop` (Server-Side Token & Byte Obfuscation):
 * - Menyembunyikan 100% URL asli gambar dari Inspect Element & JSON API.
 * - Menghasilkan token berbatas waktu bertanda-tangan HMAC-SHA256.
 * - Membungkus byte gambar dengan XOR key per-request sehingga di DevTools
 *   Network tidak tampil sebagai gambar siap-unduh.
 * ============================================================================
 */

import crypto from "crypto";

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000; // 24 jam (aman karena wajib header x-shop-render + same-origin + XOR stream)

function getGuardSecret(): string {
  return (
    process.env.SHOP_IMG_SECRET ||
    process.env.JWT_SECRET_KEY ||
    "suko-pakuwon-img-guard-994178-secret"
  );
}

function getAesKey(): Buffer {
  return crypto.createHash("sha256").update(getGuardSecret()).digest();
}

/** Enkripsi URL asli menjadi token singkat URL-safe + tanda tangan integritas */
export function signShopImageUrl(rawUrl?: string | null): string | null {
  const clean = String(rawUrl || "").trim();
  if (!clean) return null;
  if (clean.startsWith("/api/shop/img?t=")) return clean;
  if (!/^https?:\/\//i.test(clean)) return null;

  const payload = JSON.stringify({
    u: clean,
    e: Date.now() + TOKEN_TTL_MS,
  });

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", getAesKey(), iv);
  const enc = Buffer.concat([cipher.update(payload, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  const token = Buffer.concat([iv, tag, enc]).toString("base64url");
  return `/api/shop/img?t=${token}`;
}

export function signShopImageList(urls?: (string | null | undefined)[] | null): string[] {
  if (!Array.isArray(urls) || urls.length === 0) return [];
  const out: string[] = [];
  for (const u of urls) {
    const signed = signShopImageUrl(u);
    if (signed) out.push(signed);
  }
  return out;
}

/** Dekripsi & verifikasi token di `/api/shop/img` */
export function verifyShopImageToken(token: string): string | null {
  try {
    const buf = Buffer.from(String(token || "").trim(), "base64url");
    if (buf.length < 30) return null;
    const iv = buf.subarray(0, 12);
    const tag = buf.subarray(12, 28);
    const enc = buf.subarray(28);

    const decipher = crypto.createDecipheriv("aes-256-gcm", getAesKey(), iv);
    decipher.setAuthTag(tag);
    const dec = Buffer.concat([decipher.update(enc), decipher.final()]).toString("utf8");
    const parsed = JSON.parse(dec);
    if (!parsed || typeof parsed.u !== "string" || typeof parsed.e !== "number") return null;
    if (Date.now() > parsed.e) return null;
    if (!/^https?:\/\//i.test(parsed.u)) return null;
    return parsed.u;
  } catch {
    return null;
  }
}

/** Obfuskasi byte gambar menggunakan 1-byte rolling XOR mask (cepat O(n) & tahan preview Network tab) */
export function obfuscateImageBytes(raw: Buffer, seedByte: number): Buffer {
  const out = Buffer.allocUnsafe(raw.length + 2);
  // Header 2 byte: magic 'S' (0x53) ^ seed dan seedByte itu sendiri
  out[0] = 0x53 ^ seedByte;
  out[1] = seedByte;
  for (let i = 0; i < raw.length; i++) {
    out[i + 2] = raw[i] ^ ((seedByte + (i * 17)) & 0xff);
  }
  return out;
}
