"use client";

import { useState, useEffect } from "react";
import { ArrowLeft, UserCircle2, LogOut, Search, Activity, PauseCircle, Database, PackagePlus, DollarSign, FileSpreadsheet, ChevronRight, Boxes, TrendingUp, Tag, PackageSearch, Sparkles, RefreshCw, Bot, Trophy, ShieldCheck, ShoppingBag, MapPin, AlertTriangle, ExternalLink, CheckCircle2 } from "lucide-react";
import AnimatedLogoutButton from "@/components/AnimatedLogoutButton";
import Link from "next/link";

type User = {
  id: string | number;
  nik: string;
  name: string;
  role: string;
  status: string;
  isOnline?: boolean;
  loginCount?: number;
  lastLogin?: string | null;
  lastActive?: string | null;
};

function formatRelativeTime(dateString: string | null | undefined): { text: string; isRecent: boolean; fullDate: string } {
  if (!dateString) return { text: "Belum pernah", isRecent: false, fullDate: "-" };
  const d = new Date(dateString);
  if (isNaN(d.getTime())) return { text: "-", isRecent: false, fullDate: "-" };

  const now = new Date();
  const diffMs = now.getTime() - d.getTime();
  const diffSec = Math.floor(diffMs / 1000);
  const diffMin = Math.floor(diffSec / 60);
  const diffHour = Math.floor(diffMin / 60);
  const diffDay = Math.floor(diffHour / 24);

  const fullDate = d.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });

  if (diffSec < 60) return { text: "Baru saja", isRecent: true, fullDate };
  if (diffMin < 60) return { text: `${diffMin} mnt lalu`, isRecent: diffMin <= 5, fullDate };
  if (diffHour < 24) return { text: `${diffHour} jam lalu`, isRecent: false, fullDate };
  if (diffDay === 1) return { text: `Kemarin, ${d.toLocaleTimeString("id-ID", { hour: "2-digit", minute: "2-digit" })}`, isRecent: false, fullDate };
  if (diffDay < 7) return { text: `${diffDay} hari lalu`, isRecent: false, fullDate };
  return { 
    text: d.toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }), 
    isRecent: false, 
    fullDate 
  };
}

export default function SuperAdminDashboard() {
  const [users, setUsers] = useState<User[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentUserNik, setCurrentUserNik] = useState<string | null>(null);
  const [sukoSnap, setSukoSnap] = useState<any>(null);
  const [mismatchItems, setMismatchItems] = useState<any[]>([]);
  const [mismatchOpen, setMismatchOpen] = useState(false);

  const fetchPriceMismatches = async () => {
    try {
      const res = await fetch("/api/admin/price-mismatch", { cache: "no-store" });
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) {
        setMismatchItems(data.items);
      }
    } catch {}
  };

  const handleResolveMismatch = async (sku?: string) => {
    try {
      await fetch("/api/admin/price-mismatch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(sku ? { sku } : { resolveAll: true }),
      });
      fetchPriceMismatches();
    } catch {}
  };

  const fetchUsers = async () => {
    try {
      const res = await fetch("/api/admin/users");
      const data = await res.json();
      if (data.success) {
        setUsers(data.users);
      }
    } catch (error) {
      console.error("Failed to fetch users:", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchUsers();
    
    // Get current user for role-based rendering
    fetch("/api/auth/me").then(res => res.json()).then(data => {
      if (data.user) setCurrentUserNik(data.user.nik);
    }).catch(() => {});

    // Ambil ringkasan ringan SUKO Top 10 Dashboard (1 row read Storage JSON)
    fetch("/api/admin/stock-movement", { cache: "no-store" })
      .then((res) => res.json())
      .then((data) => {
        if (data?.success && data?.summary) setSukoSnap(data.summary);
      })
      .catch(() => {});

    // Ambil notifikasi selisih harga (File Promo Excel ≠ Server Kasir)
    fetchPriceMismatches();

    // Poll every 10 seconds
    const interval = setInterval(fetchUsers, 10000);
    return () => clearInterval(interval);
  }, []);

  const handleLogoutClick = async () => {
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      window.location.href = "/login";
    } catch (error) {
      console.error("Logout failed:", error);
    }
  };

  const filteredUsers = users.filter(
    (u) =>
      u.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.nik.toLowerCase().includes(searchQuery.toLowerCase())
  );

  return (
    <div className="min-h-screen bg-slate-50 p-4 pb-24 max-w-2xl mx-auto flex flex-col gap-4">
      {/* Header */}
      <div className="bg-gradient-to-r from-slate-900 to-slate-800 rounded-2xl p-4 text-white flex justify-between items-center shadow-lg">
        <div className="flex items-center gap-3">
          <Link href="/spv-gateway" className="p-2 -ml-2 rounded-full hover:bg-slate-700/50 transition-colors mr-1">
            <ArrowLeft className="w-5 h-5 text-slate-300" />
          </Link>
          <div className="w-10 h-10 rounded-full bg-slate-700 flex items-center justify-center border-2 border-slate-600">
            <UserCircle2 className="w-6 h-6 text-slate-300" />
          </div>
          <div>
            <h1 className="font-bold text-lg leading-tight">Luqman Arif</h1>
            <p className="text-xs text-indigo-400 font-bold tracking-wide uppercase">Developer</p>
          </div>
        </div>
        <div className="scale-75 origin-right">
          <AnimatedLogoutButton onLogout={handleLogoutClick} />
        </div>
      </div>

      {/* Stats Summary */}
      <div className="grid grid-cols-2 gap-3">
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex flex-col items-center justify-center">
          <div className="w-8 h-8 rounded-full bg-green-100 flex items-center justify-center mb-1">
            <Activity className="w-4 h-4 text-green-600" />
          </div>
          <span className="text-2xl font-black text-slate-800">
            {users.filter(u => u.status === 'ACTIVE' && u.role !== 'SUPERVISOR').length}
          </span>
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Staf Aktif</span>
        </div>
        <div className="bg-white p-4 rounded-xl shadow-sm border border-slate-200 flex flex-col items-center justify-center">
          <div className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center mb-1">
            <PauseCircle className="w-4 h-4 text-amber-600" />
          </div>
          <span className="text-2xl font-black text-slate-800">
            {users.filter(u => u.status === 'BREAK' && u.role !== 'SUPERVISOR').length}
          </span>
          <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">Sedang Rehat</span>
        </div>
      </div>

      {/* Widget Notifikasi Selisih Harga: File Promo Excel ≠ Server Kasir */}
      {mismatchItems.length > 0 && (
        <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-4 shadow-sm flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div className="flex items-start gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <p className="text-sm font-black text-amber-950">
                  ⚠️ Peringatan Selisih Harga ({mismatchItems.length} SKU)
                </p>
                <p className="text-[11px] text-amber-800 mt-0.5">
                  Ditemukan perbedaan antara <strong>File Promo Excel</strong> dan <strong>Harga Server Kasir Live</strong>. Harap cek agar POP &amp; kasir sinkron.
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => setMismatchOpen((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-black cursor-pointer"
              >
                {mismatchOpen ? "Tutup" : "Lihat Daftar"}
              </button>
              <button
                type="button"
                onClick={() => handleResolveMismatch()}
                className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 hover:bg-amber-100 text-amber-900 text-[11px] font-bold cursor-pointer"
                title="Tandai semua sudah dicek"
              >
                Bersihkan
              </button>
            </div>
          </div>

          {mismatchOpen && (
            <div className="flex flex-col gap-2 max-h-80 overflow-y-auto pr-1">
              {mismatchItems.map((it) => (
                <div
                  key={it.sku}
                  className="rounded-xl bg-white border border-amber-200 p-2.5 flex items-center justify-between gap-2 text-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-mono text-[10px] font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                        {it.article || it.sku}
                      </span>
                      <span className="font-mono text-[10px] text-slate-500">SKU: {it.sku}</span>
                      <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                        {it.mismatchType === "EXCEL_PROMO_SERVER_NORMAL"
                          ? "Excel Promo ≠ Kasir Normal"
                          : it.mismatchType === "EXCEL_NORMAL_SERVER_PROMO"
                            ? "Excel Normal ≠ Kasir Promo"
                            : "Nominal Promo Beda"}
                      </span>
                    </div>
                    <p className="font-bold text-slate-900 truncate mt-0.5">
                      {it.description || it.sku} {it.color ? `(${it.color})` : ""}
                    </p>
                    <p className="text-[10px] text-slate-600 mt-0.5">
                      Excel:{" "}
                      <strong className="text-amber-800">
                        {it.excelPromo
                          ? `Rp ${Number(it.excelPromo).toLocaleString("id-ID")}`
                          : `Normal Rp ${Number(it.excelNormal || 0).toLocaleString("id-ID")}`}
                      </strong>{" "}
                      vs Kasir:{" "}
                      <strong className="text-blue-800">
                        {it.serverPromo
                          ? `Rp ${Number(it.serverPromo).toLocaleString("id-ID")}`
                          : `Normal Rp ${Number(it.serverNormal || 0).toLocaleString("id-ID")}`}
                      </strong>
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <Link
                      href={`/?q=${encodeURIComponent(it.sku)}`}
                      target="_blank"
                      className="px-2 py-1 rounded-lg bg-blue-50 hover:bg-blue-600 text-blue-800 hover:text-white text-[10px] font-black inline-flex items-center gap-1 transition-colors"
                    >
                      Cek <ExternalLink className="w-3 h-3" />
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleResolveMismatch(it.sku)}
                      className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                      title="Tandai sudah dicek"
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Manajemen Data Section */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
        <div className="flex items-center gap-2 mb-4">
          <Database className="w-5 h-5 text-indigo-600" />
          <h2 className="font-bold text-slate-800">Manajemen Data</h2>
        </div>
        <div className="flex flex-col gap-3">
          {/* Menu Karyawan - Langsung tampil instan tanpa jeda delay */}
          {(currentUserNik === null || currentUserNik === "22054178") && (
            <Link href="/super-admin/users" className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50 hover:bg-purple-50 hover:border-purple-100 transition-all group">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-full bg-purple-100 text-purple-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                  <UserCircle2 className="w-5 h-5" />
                </div>
                <div>
                  <p className="font-bold text-slate-800 text-sm">Manajemen Karyawan</p>
                  <p className="text-[10px] text-slate-500">Daftarkan akun, PIN, dan Toko Karyawan</p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-purple-600 transition-colors" />
            </Link>
          )}

          {/* Menu Tunggal: Sinkronisasi Ritel (MDS BISA, Foto, Promo Cloud) */}
          <Link href="/super-admin/sinkronisasi-harian" className="flex items-center justify-between p-3.5 rounded-xl border border-slate-200/80 bg-gradient-to-r from-indigo-50/50 via-white to-blue-50/40 hover:border-indigo-300 hover:shadow-sm transition-all group">
            <div className="flex items-center gap-3">
              <div className="w-11 h-11 rounded-xl bg-indigo-600 text-white flex items-center justify-center group-hover:scale-105 transition-transform shadow-md shadow-indigo-200">
                <RefreshCw className="w-5 h-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <p className="font-bold text-slate-800 text-sm">Sinkronisasi Ritel</p>
                  <span className="px-1.5 py-0.5 text-[9px] font-black bg-indigo-100 text-indigo-700 rounded-md uppercase tracking-wider">
                    All-in-One
                  </span>
                </div>
                <p className="text-[11px] text-slate-500 mt-0.5">by luqman org (Barcode & Stok) • Foto Katalog • Promo Cloud</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-indigo-600 group-hover:translate-x-0.5 transition-all" />
          </Link>

          <Link href="/shop" className="flex items-center justify-between p-3.5 rounded-xl border border-blue-200 bg-gradient-to-r from-[#EFF6FF] via-white to-sky-50/50 hover:border-[#0E4DA4] hover:shadow-xs transition-all group mt-3">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-[#0B3B8C] text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-slate-800 text-sm">Toko Online E-Commerce (/shop)</p>
                  <span className="px-1.5 py-0.5 text-[9px] font-black bg-blue-100 text-[#0B3B8C] rounded-md uppercase tracking-wider">
                    Publik • SUKO Blue
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">Prioritas Ready Stock • Ready/OOS Live • Keranjang &amp; Checkout WA 085771123000</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-[#0B3B8C] group-hover:translate-x-0.5 transition-all" />
          </Link>

          <Link href="/super-admin/wa-cs" className="flex items-center justify-between p-3.5 rounded-xl border border-emerald-200 bg-emerald-50/70 hover:bg-emerald-100/80 transition-all group shadow-xs mt-3">
            <div className="flex items-center gap-3.5">
              <div className="w-11 h-11 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform">
                <Bot className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-bold text-slate-800 text-sm">Auto CS WhatsApp (AI)</p>
                  <span className="px-1.5 py-0.5 text-[9px] font-black bg-emerald-100 text-emerald-800 rounded-md uppercase tracking-wider">
                    Halo BCA + Foto
                  </span>
                </div>
                <p className="text-[11px] text-slate-600 mt-0.5">Saklar ON/OFF • Whitelist Grup Dummy & Member • Simulator Chat Live</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-emerald-700 group-hover:translate-x-0.5 transition-all" />
          </Link>
        </div>
      </div>

      {/* Laporan & Analitik Section */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4">
        <div className="flex items-center gap-2 mb-4">
          <Activity className="w-5 h-5 text-rose-600" />
          <h2 className="font-bold text-slate-800">Laporan & Analitik</h2>
        </div>
        <div className="flex flex-col gap-3">
          <Link
            href="/super-admin/pergerakan-stok"
            className="flex flex-col gap-3 p-4 rounded-2xl border border-slate-200 bg-gradient-to-br from-slate-900 via-[#0F2338] to-slate-900 text-white hover:shadow-lg transition-all group"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-400 text-amber-950 flex items-center justify-center group-hover:scale-105 transition-transform shadow-sm shrink-0">
                  <Trophy className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <p className="font-black text-white text-sm">SUKO Stock &amp; Top 10 Dashboard</p>
                    <span className="px-1.5 py-0.5 text-[9px] font-black bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 rounded-md uppercase tracking-wider flex items-center gap-1">
                      <ShieldCheck className="w-3 h-3" />
                      100% Valid • 50W
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Top 10 Men Casual • Ladies Casual • Kids Boy • Kids Girl • SUKO GO
                  </p>
                </div>
              </div>
              <ChevronRight className="w-5 h-5 text-slate-300 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
            </div>

            {sukoSnap?.divisions?.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-1.5 pt-2 border-t border-white/10">
                {(["MEN_CASUAL", "LADIES_CASUAL", "KIDS_BOY", "KIDS_GIRL", "SUKO_GO"] as const).map((dk) => {
                  const dv = sukoSnap.divisions.find((x: any) => x.division === dk);
                  if (!dv) return null;
                  return (
                    <div key={dk} className="px-2.5 py-1.5 rounded-xl bg-white/8 border border-white/10">
                      <p className="text-[10px] font-bold text-slate-300 truncate">{dv.label}</p>
                      <p className="text-xs font-black text-white tabular-nums mt-0.5">
                        {Number(dv.currentStock || 0).toLocaleString("id-ID")}{" "}
                        <span className="text-[9px] font-normal text-slate-300">pcs</span>
                      </p>
                    </div>
                  );
                })}
              </div>
            )}
          </Link>

          <Link
            href="/super-admin/analitik-shop"
            className="flex items-center justify-between p-3.5 rounded-2xl border border-blue-200 bg-gradient-to-r from-[#082A6B] via-[#0B3B8C] to-[#0E4DA4] text-white hover:shadow-lg transition-all group"
          >
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-white/15 border border-white/20 text-sky-200 flex items-center justify-center group-hover:scale-105 transition-transform shrink-0">
                <MapPin className="w-5 h-5" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <p className="font-black text-white text-sm">Analitik Pengunjung &amp; Peta Iklan /shop</p>
                  <span className="px-1.5 py-0.5 text-[9px] font-black bg-emerald-400/20 text-emerald-200 border border-emerald-300/30 rounded-md uppercase tracking-wider">
                    Google Maps • Targeting Ads
                  </span>
                </div>
                <p className="text-[11px] text-blue-100 mt-0.5">
                  Rekap Device, Lokasi GPS/IP, Titik Pemesan &amp; Rekomendasi Radius Iklan
                </p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-blue-200 group-hover:text-white group-hover:translate-x-0.5 transition-all shrink-0" />
          </Link>

          <Link href="/super-admin/saran-po" className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-100 transition-all group">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-indigo-100 text-indigo-600 flex items-center justify-center group-hover:scale-110 transition-transform shadow-sm">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <p className="font-bold text-slate-800 text-sm">Inbox Saran PO</p>
                <p className="text-[10px] text-slate-500">Rekomendasi pesanan AI (Syarat: 14 Hari Data)</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-indigo-600 transition-colors" />
          </Link>

          <Link href="/super-admin/rekap-pergerakan" className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50 hover:bg-rose-50 hover:border-rose-100 transition-all group">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-rose-100 text-rose-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                <TrendingUp className="w-5 h-5" />
              </div>
              <div>
                <p className="font-bold text-slate-800 text-sm">Rekap Pergerakan</p>
                <p className="text-[10px] text-slate-500">Analisis Fast Move & Slow Move</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-rose-600 transition-colors" />
          </Link>

          <Link href="/super-admin/promo-analysis" className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50 hover:bg-fuchsia-50 hover:border-fuchsia-100 transition-all group">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-fuchsia-100 text-fuchsia-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                <Tag className="w-5 h-5" />
              </div>
              <div>
                <p className="font-bold text-slate-800 text-sm">Analisis Promo Aktif</p>
                <p className="text-[10px] text-slate-500">Ukur efektivitas kenaikan sales promo</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-fuchsia-600 transition-colors" />
          </Link>

          <Link href="/super-admin/rekap-stok" className="flex items-center justify-between p-3 rounded-lg border border-slate-100 bg-slate-50 hover:bg-amber-50 hover:border-amber-100 transition-all group">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-amber-100 text-amber-600 flex items-center justify-center group-hover:scale-110 transition-transform">
                <PackageSearch className="w-5 h-5" />
              </div>
              <div>
                <p className="font-bold text-slate-800 text-sm">Rekap Stok</p>
                <p className="text-[10px] text-slate-500">Lihat sisa stok seluruh barang</p>
              </div>
            </div>
            <ChevronRight className="w-5 h-5 text-slate-400 group-hover:text-amber-600 transition-colors" />
          </Link>
        </div>
      </div>

      {/* Search Bar */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 w-5 h-5" />
        <input
          type="text"
          placeholder="Cari nama atau NIK..."
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          className="w-full bg-white border border-slate-200 rounded-xl pl-10 pr-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-slate-900 transition-shadow shadow-sm"
        />
      </div>

      {/* Staff On Duty List */}
      <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
        <div className="p-3 bg-slate-100 border-b border-slate-200 flex justify-between items-center">
          <h2 className="text-xs font-bold text-slate-500 uppercase tracking-wider">Staff On Duty (Online)</h2>
          <span className="text-[10px] font-bold text-slate-400">
            {filteredUsers.filter(u => u.role !== 'SUPERVISOR' && (u.status === 'ACTIVE' || u.status === 'BREAK')).length} Staf Aktif
          </span>
        </div>
        
        {loading ? (
          <div className="p-8 flex justify-center">
            <div className="w-6 h-6 border-2 border-slate-900 border-t-transparent rounded-full animate-spin"></div>
          </div>
        ) : filteredUsers.filter(u => u.role !== 'SUPERVISOR' && (u.status === 'ACTIVE' || u.status === 'BREAK')).length === 0 ? (
          <div className="p-8 text-center text-slate-400 text-sm flex flex-col items-center justify-center gap-1.5">
            <div className="w-8 h-8 rounded-full bg-slate-100 flex items-center justify-center text-slate-400 mb-1">
              <Activity className="w-4 h-4" />
            </div>
            <p className="font-semibold text-slate-600">Tidak ada staff yang sedang online saat ini.</p>
            <p className="text-xs text-slate-400">Staff yang sedang membuka aplikasi akan otomatis muncul di sini.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {filteredUsers.filter(u => u.role !== 'SUPERVISOR' && (u.status === 'ACTIVE' || u.status === 'BREAK')).map((user) => {
              const loginInfo = formatRelativeTime(user.lastLogin);
              const activeInfo = formatRelativeTime(user.lastActive);
              return (
              <div key={user.id} className="p-4 flex items-center justify-between hover:bg-slate-50 transition-colors">
                <div className="flex flex-col">
                  <span className="font-bold text-slate-800 text-sm">{user.name}</span>
                  <span className="text-xs text-slate-500 font-medium">{user.nik} &bull; {user.role === 'CREW_STORE' ? 'Sales Area' : 'Gudang'}</span>
                  <div className="flex items-center gap-3 mt-1.5 text-[11px] text-slate-400">
                    <span title={`Login: ${loginInfo.fullDate}`}>🔑 Login: <strong className="text-slate-600 font-semibold">{user.loginCount || 1}x ({loginInfo.text})</strong></span>
                    <span title={`Aktivitas: ${activeInfo.fullDate}`}>⚡ Aktif: <strong className="text-emerald-600 font-bold">{activeInfo.text}</strong></span>
                  </div>
                </div>
                <div>
                  <div className={`px-2.5 py-1 rounded-full text-[10px] font-bold uppercase tracking-wider border flex items-center gap-1.5 ${
                    user.status === 'ACTIVE' 
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200' 
                      : 'bg-amber-50 text-amber-600 border-amber-200'
                  }`}>
                    <div className={`w-1.5 h-1.5 rounded-full ${user.status === 'ACTIVE' ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'}`} />
                    {user.status === 'ACTIVE' ? 'Online' : 'Rehat'}
                  </div>
                </div>
              </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

