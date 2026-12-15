"use client";

import { useEffect, useState, useMemo, useCallback } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import {
  ArrowLeft,
  RefreshCw,
  CheckCircle2,
  XCircle,
  Package,
  Loader2,
  Barcode,
  Copy,
  Check,
  ExternalLink,
  Layers,
  Tag,
} from "lucide-react";
import { decodeAdminProductToken } from "@/lib/shopLinkCode";
import { sanitizeRetailImageUrl, sanitizeRetailImageList } from "@/lib/imageController";

interface AdminVariant {
  sku: string;
  barcode?: string | null;
  article?: string | null;
  description: string;
  brand?: string | null;
  dept?: string | null;
  color?: string | null;
  size?: string | null;
  stok: number;
  hargaNormal: number;
  hargaPromo?: number | null;
  diskon?: string | null;
  imageUrl?: string | null;
  images?: string[] | string | null;
}

const SIZE_ORDER: Record<string, number> = {
  XXS: 1,
  XS: 2,
  S: 3,
  M: 4,
  L: 5,
  XL: 6,
  XXL: 7,
  "2XL": 7,
  "3XL": 8,
  "100": 10,
  "110": 11,
  "120": 12,
  "130": 13,
  "140": 14,
  "150": 15,
  "160": 16,
  F: 20,
};

function sortSize(a: string, b: string) {
  const oa = SIZE_ORDER[a.toUpperCase()] ?? 99;
  const ob = SIZE_ORDER[b.toUpperCase()] ?? 99;
  if (oa !== ob) return oa - ob;
  return a.localeCompare(b, "id-ID", { numeric: true });
}

function formatRupiah(n: number | null | undefined) {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

function extractMainPhoto(v?: AdminVariant | null): string | null {
  if (!v) return null;
  const arr: string[] = [];
  if (Array.isArray(v.images)) {
    for (const u of v.images) arr.push(String(u || ""));
  } else if (typeof v.images === "string" && v.images.trim().startsWith("[")) {
    try {
      const parsed = JSON.parse(v.images);
      if (Array.isArray(parsed)) parsed.forEach((u) => arr.push(String(u || "")));
    } catch {}
  }
  if (v.imageUrl) arr.unshift(v.imageUrl);
  const clean = sanitizeRetailImageList(arr);
  return clean[0] || sanitizeRetailImageUrl(v.imageUrl) || null;
}

export default function AdminQuickCheckProductPage() {
  const params = useParams();
  const rawCode = typeof params?.code === "string" ? params.code : "";
  const decodedSku = useMemo(() => decodeAdminProductToken(rawCode), [rawCode]);

  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncMsg, setSyncMsg] = useState("");
  const [error, setError] = useState("");
  const [primaryProduct, setPrimaryProduct] = useState<AdminVariant | null>(null);
  const [siblings, setSiblings] = useState<AdminVariant[]>([]);
  const [copiedSku, setCopiedSku] = useState(false);

  const loadProduct = useCallback(
    async (triggerLive = true) => {
      if (!decodedSku) {
        setError("Kode link produk tidak valid.");
        setLoading(false);
        return;
      }
      setLoading(true);
      setError("");
      try {
        const res = await fetch(`/api/product/${encodeURIComponent(decodedSku)}`, {
          cache: "no-store",
        });
        const data = await res.json();
        if (!res.ok) {
          setError(data?.error || "Produk tidak ditemukan di database.");
          setLoading(false);
          return;
        }

        const extractProd = (payload: any): AdminVariant | null => {
          if (!payload) return null;
          if (payload.product && typeof payload.product === "object") return payload.product;
          if (Array.isArray(payload.data)) return payload.data[0] || null;
          if (payload.data && typeof payload.data === "object" && payload.data.sku) return payload.data;
          return null;
        };

        const prod: AdminVariant | null = extractProd(data);
        const sibs: AdminVariant[] = Array.isArray(data?.siblings)
          ? data.siblings
          : prod
          ? [prod]
          : [];

        if (!prod) {
          setError("Produk tidak ditemukan.");
          setLoading(false);
          return;
        }

        setPrimaryProduct(prod);
        setSiblings(sibs);
        setLoading(false);

        if (triggerLive) {
          setSyncing(true);
          setSyncMsg("Menyinkronkan stok live terbaru dari server...");
          try {
            const brandUp = `${prod.brand || ""} ${prod.dept || ""}`.toUpperCase();
            const brandGroup = brandUp.includes("SUKO") ? "SUKO" : brandUp.includes("ZES") ? "ZES" : "MUKU";
            const liveRes = await fetch("/api/live-stock", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                sku: prod.sku,
                article: prod.article || null,
                brandGroup,
                fastMode: true,
                familyVariants: sibs.map((s) => ({
                  sku: s.sku,
                  color: s.color || null,
                  size: s.size || null,
                  stok: s.stok,
                })),
              }),
            });
            const liveData = await liveRes.json();
            if (liveRes.ok && liveData?.success) {
              // Muat ulang angka stok terbaru dari DB
              const reRes = await fetch(`/api/product/${encodeURIComponent(decodedSku)}`, {
                cache: "no-store",
              });
              const reData = await reRes.json();
              const refreshedProd = extractProd(reData);
              if (reRes.ok && refreshedProd) {
                setPrimaryProduct(refreshedProd);
                setSiblings(Array.isArray(reData.siblings) ? reData.siblings : [refreshedProd]);
                setSyncMsg("Stok & data produk sudah sinkron live terbaru!");
              }
            } else {
              setSyncMsg("Menampilkan data tersimpan terakhir.");
            }
          } catch {
            setSyncMsg("Menampilkan data tersimpan terakhir.");
          } finally {
            setSyncing(false);
          }
        }
      } catch {
        setError("Gagal terhubung ke server.");
        setLoading(false);
      }
    },
    [decodedSku]
  );

  useEffect(() => {
    loadProduct(true);
  }, [loadProduct]);

  const groupedByColor = useMemo(() => {
    const map = new Map<string, AdminVariant[]>();
    for (const s of siblings) {
      const col = String(s.color || "DEFAULT").trim().toUpperCase();
      const arr = map.get(col) || [];
      arr.push(s);
      map.set(col, arr);
    }
    const targetColor = String(primaryProduct?.color || "").trim().toUpperCase();
    return Array.from(map.entries())
      .map(([color, items]) => ({
        color,
        isTargetColor: color === targetColor,
        totalStok: items.reduce((acc, x) => acc + Math.max(0, Number(x.stok || 0)), 0),
        items: items.sort((a, b) => sortSize(String(a.size || ""), String(b.size || ""))),
      }))
      .sort((a, b) => (a.isTargetColor === b.isTargetColor ? b.totalStok - a.totalStok : a.isTargetColor ? -1 : 1));
  }, [siblings, primaryProduct]);

  const totalArticleStock = useMemo(
    () => siblings.reduce((acc, x) => acc + Math.max(0, Number(x.stok || 0)), 0),
    [siblings]
  );

  const mainPhoto = useMemo(() => {
    return (
      extractMainPhoto(primaryProduct) ||
      siblings.map((s) => extractMainPhoto(s)).find(Boolean) ||
      null
    );
  }, [primaryProduct, siblings]);

  const handleCopySku = () => {
    if (!primaryProduct?.sku) return;
    navigator.clipboard?.writeText(primaryProduct.sku).catch(() => {});
    setCopiedSku(true);
    setTimeout(() => setCopiedSku(false), 1800);
  };

  return (
    <div className="min-h-screen bg-[#F4F7FB] pb-16">
      <div className="max-w-3xl mx-auto px-3 sm:px-5 pt-4 flex flex-col gap-4">
        {/* Header Admin Quick Check */}
        <div className="bg-[#0B3B8C] text-white rounded-2xl p-4 shadow-md flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <Link
              href="/"
              className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 flex items-center justify-center shrink-0"
              title="Ke Price Checker"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <p className="text-[10px] font-black uppercase tracking-wider text-sky-200">
                Link Cek Cepat Admin • Khusus Luqman
              </p>
              <h1 className="text-sm sm:text-base font-black truncate">
                Inspeksi Pesanan Customer {decodedSku ? `(SKU ${decodedSku})` : ""}
              </h1>
            </div>
          </div>

          <button
            type="button"
            disabled={syncing || loading}
            onClick={() => loadProduct(true)}
            className="h-9 px-3 rounded-xl bg-white text-[#0B3B8C] hover:bg-blue-50 font-black text-xs inline-flex items-center gap-1.5 shrink-0 cursor-pointer disabled:opacity-60"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? "animate-spin" : ""}`} />
            <span>Sinkron Live</span>
          </button>
        </div>

        {loading ? (
          <div className="bg-white rounded-2xl border border-blue-100 p-12 flex flex-col items-center gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-[#0E4DA4]" />
            <p className="text-xs font-bold text-slate-600">Membuka detail produk pesanan...</p>
          </div>
        ) : error || !primaryProduct ? (
          <div className="bg-white rounded-2xl border border-rose-200 p-8 text-center flex flex-col items-center gap-2">
            <XCircle className="w-8 h-8 text-rose-500" />
            <p className="text-sm font-black text-rose-700">{error || "Produk tidak ditemukan."}</p>
            <Link
              href="/"
              className="mt-2 px-4 py-2 rounded-xl bg-[#0B3B8C] text-white text-xs font-black"
            >
              Buka Price Checker Utama
            </Link>
          </div>
        ) : (
          <>
            {/* Status Bar Live Sync */}
            {(syncing || syncMsg) && (
              <div
                className={`px-3.5 py-2.5 rounded-xl border text-xs font-bold flex items-center gap-2 ${
                  syncing
                    ? "bg-blue-50 border-blue-200 text-[#0B3B8C]"
                    : "bg-emerald-50 border-emerald-200 text-emerald-700"
                }`}
              >
                {syncing ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <CheckCircle2 className="w-4 h-4 shrink-0" />
                )}
                <span>{syncMsg}</span>
              </div>
            )}

            {/* Kartu Produk Utama Pesanan Customer */}
            <div className="bg-white rounded-2xl border border-blue-100 shadow-xs p-4 sm:p-5 flex flex-col sm:flex-row gap-4">
              <div className="w-full sm:w-44 aspect-[4/5] rounded-2xl bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                {mainPhoto ? (
                  <img
                    src={mainPhoto}
                    alt={primaryProduct.description}
                    className="w-full h-full object-cover object-top"
                    referrerPolicy="no-referrer"
                  />
                ) : (
                  <Package className="w-10 h-10 text-slate-300" />
                )}
              </div>

              <div className="flex-1 min-w-0 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="px-2 py-0.5 rounded-md bg-[#0B3B8C] text-white font-mono text-[11px] font-black">
                      ART: {primaryProduct.article || "-"}
                    </span>
                    <button
                      type="button"
                      onClick={handleCopySku}
                      className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[#0B3B8C] font-mono text-[11px] font-black inline-flex items-center gap-1 cursor-pointer"
                    >
                      SKU: {primaryProduct.sku}
                      {copiedSku ? <Check className="w-3 h-3 text-emerald-600" /> : <Copy className="w-3 h-3" />}
                    </button>
                    {primaryProduct.barcode && (
                      <span className="px-2 py-0.5 rounded-md bg-slate-100 text-slate-700 font-mono text-[11px] font-bold inline-flex items-center gap-1">
                        <Barcode className="w-3.5 h-3.5" />
                        {primaryProduct.barcode}
                      </span>
                    )}
                  </div>

                  <h2 className="text-base sm:text-lg font-black text-slate-900 mt-2 leading-snug">
                    {String(primaryProduct.description || "").split(":")[0]}
                  </h2>
                  <p className="text-xs text-slate-500 font-semibold mt-0.5">
                    {primaryProduct.brand || "SUKO"} • {primaryProduct.dept || "-"}
                  </p>

                  {/* Highlight Varian yang Dipilih Customer */}
                  <div className="mt-3 p-3 rounded-xl bg-[#EFF6FF] border border-[#0E4DA4]/30 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-[10px] font-black uppercase tracking-wider text-[#0E4DA4]">
                        Varian Dipilih Customer
                      </p>
                      <p className="text-sm font-black text-[#0B3B8C] mt-0.5">
                        {primaryProduct.color || "-"} • Size {primaryProduct.size || "-"}
                      </p>
                    </div>
                    <div
                      className={`px-3 py-1.5 rounded-xl font-black text-sm tabular-nums ${
                        primaryProduct.stok > 0
                          ? "bg-emerald-600 text-white"
                          : "bg-rose-600 text-white"
                      }`}
                    >
                      Stok Real: {primaryProduct.stok} pcs
                    </div>
                  </div>
                </div>

                {/* Harga & Link ke Price Checker */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-100">
                  <div className="flex items-baseline gap-2">
                    {primaryProduct.hargaPromo && primaryProduct.hargaPromo < primaryProduct.hargaNormal ? (
                      <>
                        <span className="text-xl font-black text-[#0B3B8C] tabular-nums">
                          {formatRupiah(primaryProduct.hargaPromo)}
                        </span>
                        <span className="text-xs text-slate-400 line-through tabular-nums">
                          {formatRupiah(primaryProduct.hargaNormal)}
                        </span>
                        {primaryProduct.diskon && (
                          <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700 text-[10px] font-black">
                            <Tag className="w-3 h-3 inline mr-0.5" />
                            {primaryProduct.diskon}
                          </span>
                        )}
                      </>
                    ) : (
                      <span className="text-xl font-black text-[#0B3B8C] tabular-nums">
                        {formatRupiah(primaryProduct.hargaNormal)}
                      </span>
                    )}
                  </div>

                  <Link
                    href={`/`}
                    onClick={() => {
                      try {
                        sessionStorage.setItem("pending_quick_search", primaryProduct.sku);
                      } catch {}
                    }}
                    className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-black inline-flex items-center gap-1.5"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    Price Checker
                  </Link>
                </div>
              </div>
            </div>

            {/* Matriks Stok Real Seluruh Warna & Size Artikel Ini */}
            <div className="bg-white rounded-2xl border border-blue-100 shadow-xs p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-black uppercase tracking-wider text-[#0B3B8C] flex items-center gap-1.5">
                  <Layers className="w-4 h-4" />
                  Stok Real Semua Warna &amp; Size ({siblings.length} Varian)
                </h3>
                <span className="text-xs font-black text-slate-700 tabular-nums">
                  Total Artikel: {totalArticleStock} pcs
                </span>
              </div>

              <div className="flex flex-col gap-3">
                {groupedByColor.map((grp) => (
                  <div
                    key={grp.color}
                    className={`rounded-xl border overflow-hidden ${
                      grp.isTargetColor ? "border-[#0E4DA4] ring-2 ring-[#0E4DA4]/15" : "border-slate-200"
                    }`}
                  >
                    <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-xs">
                      <span className="font-black text-slate-800">
                        {grp.color}
                        {grp.isTargetColor && (
                          <span className="ml-2 px-1.5 py-0.5 rounded bg-[#0E4DA4] text-white text-[9px]">
                            WARNA PESANAN
                          </span>
                        )}
                      </span>
                      <span className="font-bold text-slate-600 tabular-nums">{grp.totalStok} pcs</span>
                    </div>
                    <div className="p-2.5 grid grid-cols-3 sm:grid-cols-5 gap-2">
                      {grp.items.map((v) => {
                        const isTarget = v.sku === primaryProduct.sku;
                        return (
                          <div
                            key={v.sku}
                            className={`p-2 rounded-xl border text-center ${
                              isTarget
                                ? "bg-[#EFF6FF] border-[#0E4DA4] ring-2 ring-[#0E4DA4]/20"
                                : v.stok > 0
                                ? "bg-white border-slate-200"
                                : "bg-slate-100 border-slate-200 opacity-75"
                            }`}
                          >
                            <p className="text-xs font-black text-slate-900">{v.size || "-"}</p>
                            <p
                              className={`text-sm font-black tabular-nums mt-0.5 ${
                                v.stok > 0 ? "text-emerald-600" : "text-rose-600"
                              }`}
                            >
                              {v.stok} pcs
                            </p>
                            <p className="text-[9px] font-mono text-slate-400 mt-0.5 truncate">#{v.sku}</p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
