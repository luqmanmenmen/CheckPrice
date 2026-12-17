"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  RefreshCw,
  Download,
  Users,
  ShoppingBag,
  MapPin,
  Smartphone,
  Target,
  Navigation,
  Copy,
  Check,
  Search,
  Globe,
  TrendingUp,
  Eye,
  Monitor,
  Tablet,
  Crosshair,
  ExternalLink,
} from "lucide-react";
import OfflineIndonesiaMap, {
  MapVisitorPoint,
  MapAdHotspot,
} from "@/components/OfflineIndonesiaMap";

interface BreakdownItem {
  label: string;
  count: number;
  pct: number;
}

interface AnalyticsResponse {
  success: boolean;
  days: number;
  generatedAt: string;
  summary: {
    uniqueVisitors: number;
    totalVisits: number;
    totalViews: number;
    totalCartAdds: number;
    totalCheckouts: number;
    orderedVisitors: number;
    totalOrderValue: number;
    conversionRatePct: number;
    surabayaVisitors: number;
    outsideVisitors: number;
    gpsVerifiedCount: number;
    ipApproxCount: number;
    active24hCount: number;
  };
  breakdowns: {
    deviceTypes: BreakdownItem[];
    osList: BreakdownItem[];
    brands: BreakdownItem[];
    browsers: BreakdownItem[];
    referrers: BreakdownItem[];
  };
  adHotspots: (MapAdHotspot & {
    visits: number;
    checkouts: number;
    conversionPct: number;
    gpsCount: number;
    priorityScore: number;
  })[];
  visitors: (MapVisitorPoint & {
    firstSeenAt: string;
    lastMemberNumber: string | null;
    screenResolution: string | null;
    city: string | null;
    locality: string | null;
    province: string | null;
  })[];
}

function formatRupiah(n: number) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function formatRelative(iso: string) {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return "-";
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return "Baru saja";
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} jam lalu`;
  return d.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function ShopVisitorAnalyticsPage() {
  const [data, setData] = useState<AnalyticsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [days, setDays] = useState<number>(30);
  const [mapMode, setMapMode] = useState<"SURABAYA" | "INDONESIA">("SURABAYA");
  const [filterMode, setFilterMode] = useState<
    "ALL" | "ORDERED" | "GPS" | "SURABAYA" | "OUTSIDE"
  >("ALL");
  const [searchTerm, setSearchTerm] = useState("");
  const [selectedVisitorId, setSelectedVisitorId] = useState<string | null>(null);
  const [focusCoord, setFocusCoord] = useState<{ lat: number; lng: number; label?: string } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>("");

  const fetchAnalytics = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const res = await fetch(`/api/admin/shop-analytics?days=${days}`, {
          cache: "no-store",
        });
        const json = await res.json();
        if (res.ok && json?.success) {
          setData(json);
        }
      } catch (err) {
        console.error("Failed loading shop analytics:", err);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [days]
  );

  useEffect(() => {
    fetchAnalytics(false);
    const t = setInterval(() => fetchAnalytics(true), 30000);
    return () => clearInterval(t);
  }, [fetchAnalytics]);

  const filteredVisitors = useMemo(() => {
    const list = data?.visitors || [];
    const q = searchTerm.trim().toLowerCase();
    return list.filter((v) => {
      if (filterMode === "ORDERED" && !v.hasOrdered) return false;
      if (filterMode === "GPS" && v.locationSource !== "GPS") return false;
      if (filterMode === "SURABAYA" && !v.isSurabaya) return false;
      if (filterMode === "OUTSIDE" && v.isSurabaya) return false;
      if (q) {
        const hay = [
          v.lastCustomerName,
          v.areaLabel,
          v.deviceBrandModel,
          v.osName,
          v.browserName,
          v.referrer,
          v.lastViewedProduct,
          v.lastAddress,
        ]
          .filter(Boolean)
          .join(" ")
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, filterMode, searchTerm]);

  const filteredHotspots = useMemo(() => {
    const list = data?.adHotspots || [];
    if (filterMode === "ORDERED") return list.filter((h) => h.orderedVisitors > 0);
    if (filterMode === "SURABAYA") return list.filter((h) => h.isSurabaya);
    if (filterMode === "OUTSIDE") return list.filter((h) => !h.isSurabaya);
    return list;
  }, [data, filterMode]);

  const copyPin = (key: string, lat: number, lng: number, radiusKm: number) => {
    const text = `${lat.toFixed(5)}, ${lng.toFixed(5)} (Radius ${radiusKm} km)`;
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(""), 1800);
  };

  const handleExportCsv = () => {
    if (!filteredVisitors.length) return;
    const headers = [
      "VisitorID",
      "TerakhirAkses",
      "NamaPemesan",
      "StatusOrder",
      "JumlahOrder",
      "TotalNilaiOrder",
      "JumlahAkses",
      "ProdukDilihat",
      "SumberLokasi",
      "AreaLokasi",
      "Surabaya",
      "Latitude",
      "Longitude",
      "JarakPakuwonKm",
      "TipeDevice",
      "ModelDevice",
      "OS",
      "Browser",
      "SumberTrafik",
      "ProdukTerakhir",
      "AlamatTerakhir",
    ];
    const esc = (v: unknown) => `"${String(v ?? "").replace(/"/g, '""')}"`;
    const rows = filteredVisitors.map((v) =>
      [
        v.visitorId,
        v.lastSeenAt,
        v.lastCustomerName || "",
        v.hasOrdered ? "SUDAH PESAN" : "PENGUNJUNG",
        v.checkoutCount,
        v.totalOrderValue,
        v.visitCount,
        v.productViewCount,
        v.locationSource,
        v.areaLabel,
        v.isSurabaya ? "YA" : "LUAR SURABAYA",
        v.lat ?? "",
        v.lng ?? "",
        v.distanceKm ?? "",
        v.deviceType,
        v.deviceBrandModel,
        v.osName,
        v.browserName,
        v.referrer,
        v.lastViewedProduct || "",
        v.lastAddress || "",
      ]
        .map(esc)
        .join(",")
    );
    const csv = "\uFEFF" + [headers.join(","), ...rows].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `rekap-pengunjung-iklan-shop-${days}hari.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const s = data?.summary;

  return (
    <div className="min-h-screen bg-[#F4F7FB] pb-20">
      {/* Header Bar */}
      <div className="bg-gradient-to-r from-[#082A6B] via-[#0B3B8C] to-[#0E4DA4] text-white sticky top-0 z-30 shadow-md">
        <div className="max-w-7xl mx-auto px-3 sm:px-5 py-3 flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex items-center gap-2.5 min-w-0">
            <Link
              href="/super-admin"
              className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-sm sm:text-base font-black tracking-tight truncate">
                  Analitik Pengunjung, Device &amp; Peta Iklan /shop
                </h1>
                <span className="px-2 py-0.5 rounded-full bg-emerald-400/20 text-emerald-200 border border-emerald-300/30 text-[9px] font-black uppercase">
                  Google Maps • Satelit • Live
                </span>
              </div>
              <p className="text-[11px] text-blue-100 truncate">
                Rekap sebaran titik lokasi akses &amp; pemesan untuk akurasi targeting iklan (Meta / TikTok / Google Ads)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap">
            <div className="flex items-center bg-white/10 rounded-xl p-0.5 border border-white/15">
              {[7, 30, 90, 365].map((d) => (
                <button
                  key={d}
                  type="button"
                  onClick={() => setDays(d)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-all ${
                    days === d ? "bg-white text-[#0B3B8C]" : "text-blue-100 hover:bg-white/10"
                  }`}
                >
                  {d === 365 ? "1 Thn" : `${d} Hr`}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => fetchAnalytics(true)}
              disabled={refreshing}
              className="h-8 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? "animate-spin" : ""}`} />
              <span className="hidden sm:inline">Refresh</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!filteredVisitors.length}
              className="h-8 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              CSV
            </button>
          </div>
        </div>
      </div>

      <main className="max-w-7xl mx-auto px-3 sm:px-5 pt-4 flex flex-col gap-4">
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-12 flex flex-col items-center justify-center gap-3 text-slate-500">
            <RefreshCw className="w-8 h-8 animate-spin text-[#0E4DA4]" />
            <p className="text-sm font-bold">Memuat data analitik pengunjung &amp; peta offline...</p>
          </div>
        ) : (
          <>
            {/* KPI Executive Cards */}
            <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5">
              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="text-[10px] font-black uppercase">Pengunjung Unik</span>
                  <Users className="w-4 h-4 text-[#0E4DA4]" />
                </div>
                <p className="text-2xl font-black text-slate-900 tabular-nums">
                  {s?.uniqueVisitors ?? 0}
                </p>
                <p className="text-[10px] font-bold text-emerald-600 mt-0.5">
                  {s?.active24hCount ?? 0} aktif 24 jam
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="text-[10px] font-black uppercase">Total Akses</span>
                  <Eye className="w-4 h-4 text-sky-600" />
                </div>
                <p className="text-2xl font-black text-slate-900 tabular-nums">
                  {s?.totalVisits ?? 0}
                </p>
                <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                  {s?.totalViews ?? 0} klik produk • {s?.totalCartAdds ?? 0} keranjang
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-emerald-200 bg-emerald-50/30 p-3.5 shadow-2xs">
                <div className="flex items-center justify-between text-emerald-700 mb-1">
                  <span className="text-[10px] font-black uppercase">Sudah Pesan</span>
                  <ShoppingBag className="w-4 h-4 text-emerald-600" />
                </div>
                <p className="text-2xl font-black text-emerald-700 tabular-nums">
                  {s?.orderedVisitors ?? 0}
                </p>
                <p className="text-[10px] font-bold text-emerald-700 mt-0.5">
                  {s?.totalCheckouts ?? 0}x checkout ({s?.conversionRatePct ?? 0}%)
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="text-[10px] font-black uppercase">Estimasi Order</span>
                  <TrendingUp className="w-4 h-4 text-amber-600" />
                </div>
                <p className="text-lg font-black text-[#0B3B8C] tabular-nums leading-8 truncate">
                  {formatRupiah(s?.totalOrderValue ?? 0)}
                </p>
                <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                  Akumulasi checkout WA
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="text-[10px] font-black uppercase">Surabaya vs Luar</span>
                  <Globe className="w-4 h-4 text-indigo-600" />
                </div>
                <p className="text-xl font-black text-slate-900 tabular-nums">
                  {s?.surabayaVisitors ?? 0}{" "}
                  <span className="text-xs font-bold text-slate-400">/ {s?.outsideVisitors ?? 0}</span>
                </p>
                <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                  Surabaya / Luar Kota
                </p>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs">
                <div className="flex items-center justify-between text-slate-400 mb-1">
                  <span className="text-[10px] font-black uppercase">Akurasi Lokasi</span>
                  <Navigation className="w-4 h-4 text-blue-600" />
                </div>
                <p className="text-xl font-black text-slate-900 tabular-nums">
                  {s?.gpsVerifiedCount ?? 0}{" "}
                  <span className="text-xs font-bold text-slate-400">GPS</span>
                </p>
                <p className="text-[10px] font-bold text-slate-500 mt-0.5">
                  +{s?.ipApproxCount ?? 0} estimasi IP
                </p>
              </div>
            </section>

            {/* Filter Bar */}
            <section className="bg-white rounded-2xl border border-slate-200 p-2.5 flex flex-wrap items-center justify-between gap-2 shadow-2xs">
              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {(
                  [
                    { k: "ALL", label: `Semua (${data?.visitors.length ?? 0})` },
                    { k: "ORDERED", label: `Sudah Pesan (${s?.orderedVisitors ?? 0})` },
                    { k: "GPS", label: `GPS Akurat (${s?.gpsVerifiedCount ?? 0})` },
                    { k: "SURABAYA", label: `Surabaya (${s?.surabayaVisitors ?? 0})` },
                    { k: "OUTSIDE", label: `Luar Surabaya (${s?.outsideVisitors ?? 0})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.k}
                    type="button"
                    onClick={() => setFilterMode(tab.k)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black whitespace-nowrap cursor-pointer transition-all ${
                      filterMode === tab.k
                        ? "bg-[#0B3B8C] text-white shadow-xs"
                        : "bg-slate-100 text-slate-600 hover:bg-blue-50"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              <div className="relative flex-1 min-w-[200px] max-w-xs">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Cari kota, kecamatan, HP, nama..."
                  className="w-full h-8 pl-8 pr-3 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                />
              </div>
            </section>

            {/* PETA OFFLINE INTERAKTIF */}
            <OfflineIndonesiaMap
              visitors={filteredVisitors}
              hotspots={filteredHotspots}
              mode={mapMode}
              onModeChange={setMapMode}
              selectedVisitorId={selectedVisitorId}
              onSelectVisitor={(v) => setSelectedVisitorId(v?.visitorId || null)}
              focusCoord={focusCoord}
            />

            {/* Grid 2 Kolom: Rekomendasi Titik Iklan + Analitik Device & Trafik */}
            <section className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              {/* Rekomendasi Titik Iklan (Ad Targeting Radar) */}
              <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-gradient-to-r from-amber-50/70 to-white">
                  <div className="flex items-center gap-2">
                    <div className="w-8 h-8 rounded-xl bg-amber-500 text-white flex items-center justify-center shadow-xs">
                      <Target className="w-4 h-4" />
                    </div>
                    <div>
                      <h2 className="text-sm font-black text-slate-900">
                        Rekomendasi Titik Lokasi Iklan (Hotspot)
                      </h2>
                      <p className="text-[11px] text-slate-500">
                        Urutan prioritas tertinggi dari gabungan jumlah pemesan + kepadatan pengunjung
                      </p>
                    </div>
                  </div>
                </div>

                {filteredHotspots.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500">
                    Belum ada data titik lokasi pada filter ini. Begitu pelanggan membuka{" "}
                    <Link href="/shop" className="text-[#0E4DA4] font-bold underline">
                      /shop
                    </Link>
                    , titik lokasi dan rekomendasi iklan akan otomatis muncul di sini.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 max-h-[430px] overflow-y-auto">
                    {filteredHotspots.map((h, idx) => (
                      <div
                        key={h.areaLabel}
                        className="px-4 py-3 hover:bg-blue-50/40 transition-colors flex flex-wrap items-center justify-between gap-2.5"
                      >
                        <div className="flex items-start gap-2.5 min-w-0 flex-1">
                          <span
                            className={`w-6 h-6 rounded-lg text-[11px] font-black flex items-center justify-center shrink-0 mt-0.5 ${
                              idx === 0
                                ? "bg-amber-400 text-amber-950"
                                : idx === 1
                                  ? "bg-slate-200 text-slate-800"
                                  : idx === 2
                                    ? "bg-orange-200 text-orange-900"
                                    : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-xs font-black text-slate-900 truncate">
                                {h.areaLabel}
                              </p>
                              <span
                                className={`px-1.5 py-0.5 rounded-md text-[9px] font-black ${
                                  h.isSurabaya
                                    ? "bg-blue-100 text-[#0B3B8C]"
                                    : "bg-slate-100 text-slate-600"
                                }`}
                              >
                                {h.isSurabaya ? "SURABAYA" : "LUAR KOTA"}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-md text-[9px] font-black bg-amber-100 text-amber-800">
                                Saran Radius {h.recommendedRadiusKm} km
                              </span>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600 mt-1">
                              <span>
                                <strong>{h.visitors}</strong> pengunjung ({h.visits}x akses)
                              </span>
                              <span className={h.orderedVisitors > 0 ? "text-emerald-700 font-bold" : ""}>
                                <strong>{h.orderedVisitors}</strong> pesan ({h.conversionPct}%)
                              </span>
                              {h.orderValue > 0 && (
                                <span className="text-[#0B3B8C] font-bold">
                                  {formatRupiah(h.orderValue)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        {h.lat !== null && h.lng !== null && (
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setMapMode(h.isSurabaya ? "SURABAYA" : "INDONESIA");
                                setFocusCoord({
                                  lat: h.lat as number,
                                  lng: h.lng as number,
                                  label: h.areaLabel,
                                });
                              }}
                              className="h-7 px-2.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-[#0B3B8C] text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              <Crosshair className="w-3 h-3" />
                              Lihat Peta
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                copyPin(
                                  h.areaLabel,
                                  h.lat as number,
                                  h.lng as number,
                                  h.recommendedRadiusKm
                                )
                              }
                              className="h-7 px-2.5 rounded-lg bg-[#0E4DA4] hover:bg-[#0B3B8C] text-white text-[10px] font-black inline-flex items-center gap-1 cursor-pointer"
                            >
                              {copiedKey === h.areaLabel ? (
                                <Check className="w-3 h-3" />
                              ) : (
                                <Copy className="w-3 h-3" />
                              )}
                              {copiedKey === h.areaLabel ? "Disalin" : "Salin Pin"}
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Analitik Perangkat (Device, OS, Brand, Browser, Sumber Trafik) */}
              <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 shadow-2xs p-4 flex flex-col gap-4">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-100">
                  <div className="w-8 h-8 rounded-xl bg-[#0B3B8C] text-white flex items-center justify-center">
                    <Smartphone className="w-4 h-4" />
                  </div>
                  <div>
                    <h2 className="text-sm font-black text-slate-900">
                      Analisis Device &amp; Sumber Trafik
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Tipe HP/Laptop, OS, Browser &amp; asal klik iklan
                    </p>
                  </div>
                </div>

                {/* Tipe Perangkat */}
                <div>
                  <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                    Jenis Perangkat
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    {["Mobile", "Desktop", "Tablet"].map((dt) => {
                      const found = data?.breakdowns.deviceTypes.find((x) => x.label === dt);
                      return (
                        <div
                          key={dt}
                          className="rounded-xl bg-slate-50 border border-slate-100 p-2.5 text-center"
                        >
                          <div className="flex justify-center text-[#0E4DA4] mb-1">
                            {dt === "Desktop" ? (
                              <Monitor className="w-4 h-4" />
                            ) : dt === "Tablet" ? (
                              <Tablet className="w-4 h-4" />
                            ) : (
                              <Smartphone className="w-4 h-4" />
                            )}
                          </div>
                          <p className="text-base font-black text-slate-900 tabular-nums">
                            {found?.count ?? 0}
                          </p>
                          <p className="text-[10px] font-bold text-slate-500">
                            {dt} ({found?.pct ?? 0}%)
                          </p>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Brand/Model Device + OS + Sumber Trafik */}
                {[
                  { title: "Merk / Model Perangkat Terbanyak", list: data?.breakdowns.brands || [], color: "bg-[#0E4DA4]" },
                  { title: "Browser & Aplikasi Pembuka", list: data?.breakdowns.browsers || [], color: "bg-sky-500" },
                  { title: "Sumber Trafik (Referrer)", list: data?.breakdowns.referrers || [], color: "bg-emerald-500" },
                ].map((sec) => (
                  <div key={sec.title}>
                    <p className="text-[10px] font-black text-slate-400 uppercase tracking-wider mb-1.5">
                      {sec.title}
                    </p>
                    {sec.list.length === 0 ? (
                      <p className="text-[11px] text-slate-400 italic">Belum ada data</p>
                    ) : (
                      <div className="flex flex-col gap-1.5">
                        {sec.list.slice(0, 5).map((item) => (
                          <div key={item.label} className="text-[11px]">
                            <div className="flex items-center justify-between font-bold text-slate-700 mb-0.5">
                              <span className="truncate pr-2">{item.label}</span>
                              <span className="tabular-nums shrink-0 text-slate-500">
                                {item.count} ({item.pct}%)
                              </span>
                            </div>
                            <div className="h-1.5 rounded-full bg-slate-100 overflow-hidden">
                              <div
                                className={`h-full rounded-full ${sec.color}`}
                                style={{ width: `${Math.max(4, item.pct)}%` }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* Tabel Rekap Pengunjung & Pemesan */}
            <section className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-black text-slate-900">
                    Log Pengunjung &amp; Pemesan Website /shop ({filteredVisitors.length})
                  </h2>
                  <p className="text-[11px] text-slate-500">
                    Klik baris untuk menyorot titik lokasi orang tersebut di Peta Offline
                  </p>
                </div>
                <Link
                  href="/shop"
                  target="_blank"
                  className="text-xs font-black text-[#0E4DA4] hover:underline inline-flex items-center gap-1"
                >
                  Buka /shop <ExternalLink className="w-3.5 h-3.5" />
                </Link>
              </div>

              {filteredVisitors.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  Belum ada log pengunjung pada filter ini.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs border-collapse">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-[10px] font-black text-slate-500 uppercase">
                        <th className="py-2.5 px-3">Pengunjung / Pemesan</th>
                        <th className="py-2.5 px-3">Lokasi &amp; Jarak</th>
                        <th className="py-2.5 px-3">Perangkat &amp; Browser</th>
                        <th className="py-2.5 px-3">Aktivitas</th>
                        <th className="py-2.5 px-3">Terakhir Akses</th>
                        <th className="py-2.5 px-3 text-right">Peta</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {filteredVisitors.slice(0, 120).map((v) => {
                        const isSel = selectedVisitorId === v.visitorId;
                        return (
                          <tr
                            key={v.visitorId}
                            onClick={() => {
                              setSelectedVisitorId(v.visitorId);
                              if (v.lat !== null && v.lng !== null) {
                                setMapMode(v.isSurabaya ? "SURABAYA" : "INDONESIA");
                                setFocusCoord({ lat: v.lat, lng: v.lng, label: v.areaLabel });
                                window.scrollTo({ top: 180, behavior: "smooth" });
                              }
                            }}
                            className={`cursor-pointer transition-colors ${
                              isSel ? "bg-blue-50" : "hover:bg-slate-50"
                            }`}
                          >
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded-md text-[9px] font-black uppercase ${
                                    v.hasOrdered
                                      ? "bg-emerald-100 text-emerald-700"
                                      : "bg-slate-100 text-slate-600"
                                  }`}
                                >
                                  {v.hasOrdered ? `ORDER ${v.checkoutCount}x` : "VISITOR"}
                                </span>
                                <span className="font-bold text-slate-900">
                                  {v.lastCustomerName || `Pengunjung #${v.visitorId.slice(-5).toUpperCase()}`}
                                </span>
                              </div>
                              {v.totalOrderValue > 0 && (
                                <p className="text-[10px] font-black text-emerald-700 mt-0.5">
                                  Total {formatRupiah(v.totalOrderValue)} • {v.lastShippingMethod || "-"}
                                </p>
                              )}
                              {v.lastViewedProduct && (
                                <p className="text-[10px] text-slate-400 truncate max-w-[230px]">
                                  Lihat: {v.lastViewedProduct}
                                </p>
                              )}
                            </td>

                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-1">
                                <MapPin
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    v.locationSource === "GPS"
                                      ? "text-blue-600"
                                      : v.locationSource === "IP"
                                        ? "text-violet-500"
                                        : "text-slate-300"
                                  }`}
                                />
                                <span className="font-bold text-slate-800">{v.areaLabel}</span>
                              </div>
                              <p className="text-[10px] text-slate-500 mt-0.5">
                                {v.locationSource === "GPS"
                                  ? `GPS Akurat${v.accuracyMeters ? ` (±${v.accuracyMeters}m)` : ""}`
                                  : v.locationSource === "IP"
                                    ? "Estimasi IP"
                                    : "Belum ada koordinat"}
                                {v.distanceKm !== null ? ` • ~${v.distanceKm} km` : ""}
                              </p>
                            </td>

                            <td className="py-2.5 px-3">
                              <p className="font-bold text-slate-800">
                                {v.deviceBrandModel} ({v.deviceType})
                              </p>
                              <p className="text-[10px] text-slate-500">
                                {v.osName} • {v.browserName} • {v.referrer}
                              </p>
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span className="font-bold text-slate-700">{v.visitCount}x</span> akses •{" "}
                              <span className="font-bold text-slate-700">{v.productViewCount}</span> klik
                            </td>

                            <td className="py-2.5 px-3 whitespace-nowrap text-slate-500 font-semibold">
                              {formatRelative(v.lastSeenAt)}
                            </td>

                            <td className="py-2.5 px-3 text-right">
                              {v.lat !== null && v.lng !== null ? (
                                <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-blue-50 text-[#0B3B8C] text-[10px] font-black">
                                  <Crosshair className="w-3 h-3" />
                                  Titik
                                </span>
                              ) : (
                                <span className="text-[10px] text-slate-300">-</span>
                              )}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}
