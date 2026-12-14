"use client";

import { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  Activity,
  Zap,
  RefreshCw,
  Download,
  Search,
  TrendingDown,
  TrendingUp,
  AlertTriangle,
  Boxes,
  Layers,
  Cpu,
  Trophy,
  Package,
  Loader2,
  CheckCircle2,
  Clock,
} from "lucide-react";

type DivisionKey = "ALL" | "MEN_CASUAL" | "LADIES_CASUAL" | "SUKO_GO" | "KIDS_GIRL" | "KIDS_BOY";
type PeriodKey = "today" | "7d" | "30d";
type Top10TabKey = "top10Out" | "top10In" | "top10Critical" | "top10HighestStock";

interface ArticleMovementItem {
  rank?: number;
  article: string;
  sku: string;
  description: string;
  division: string;
  divisionLabel: string;
  dept: string;
  imageUrl?: string | null;
  hargaNormal: number;
  hargaPromo?: number | null;
  diskon?: string | null;
  variantCount: number;
  colors: string[];
  sizes: string[];
  openingStock: number;
  currentStock: number;
  dayOut: number;
  dayIn: number;
  weekOut: number;
  weekIn: number;
  monthOut: number;
  monthIn: number;
  netToday: number;
  movedVariantCount: number;
}

interface SkuMovementItem {
  sku: string;
  article: string;
  description: string;
  division: string;
  divisionLabel: string;
  dept: string;
  color: string;
  size: string;
  openingStock: number;
  currentStock: number;
  dayOut: number;
  dayIn: number;
  weekOut: number;
  weekIn: number;
  monthOut: number;
  monthIn: number;
  netToday: number;
  hargaNormal: number;
  hargaPromo?: number | null;
  diskon?: string | null;
  imageUrl?: string | null;
}

interface DivisionSummary {
  division: DivisionKey;
  label: string;
  totalArticles: number;
  totalSkus: number;
  openingStock: number;
  currentStock: number;
  dayOut: number;
  dayIn: number;
  weekOut: number;
  weekIn: number;
  monthOut: number;
  monthIn: number;
  movedArticlesToday: number;
  criticalArticles: number;
  outOfStockArticles: number;
}

interface LiveStatus {
  status: string;
  mode?: string;
  workers?: number;
  percent?: number;
  checkedSkus?: number;
  totalSkus?: number;
  changedSkus?: number;
  speedPerSec?: number;
  stageLabel?: string;
  startedAt?: string;
  updatedAt?: string;
}

const DIVISION_TABS: Array<{ key: DivisionKey; label: string; short: string; accent: string }> = [
  { key: "ALL", label: "Semua 5 Divisi", short: "Semua (5)", accent: "from-slate-800 to-slate-900" },
  { key: "MEN_CASUAL", label: "Men Casual", short: "Men Casual", accent: "from-blue-600 to-indigo-700" },
  { key: "LADIES_CASUAL", label: "Ladies Casual", short: "Ladies Casual", accent: "from-rose-500 to-pink-600" },
  { key: "SUKO_GO", label: "SUKO GO", short: "SUKO GO", accent: "from-emerald-600 to-teal-700" },
  { key: "KIDS_GIRL", label: "Kids Girl", short: "Kids Girl", accent: "from-fuchsia-500 to-purple-600" },
  { key: "KIDS_BOY", label: "Kids Boy", short: "Kids Boy", accent: "from-amber-500 to-orange-600" },
];

const DIVISION_BADGE_STYLES: Record<string, string> = {
  MEN_CASUAL: "bg-blue-100 text-blue-800 border-blue-200",
  LADIES_CASUAL: "bg-rose-100 text-rose-800 border-rose-200",
  SUKO_GO: "bg-emerald-100 text-emerald-800 border-emerald-200",
  KIDS_GIRL: "bg-fuchsia-100 text-fuchsia-800 border-fuchsia-200",
  KIDS_BOY: "bg-amber-100 text-amber-800 border-amber-200",
};

function formatNumber(n: number | null | undefined) {
  return Number(n || 0).toLocaleString("id-ID");
}

function formatRupiah(n: number | null | undefined) {
  return new Intl.NumberFormat("id-ID", {
    style: "currency",
    currency: "IDR",
    maximumFractionDigits: 0,
  }).format(Number(n || 0));
}

function formatWibDateTime(iso?: string | null) {
  if (!iso) return "-";
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString("id-ID", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export default function PergerakanStokPage() {
  const [summary, setSummary] = useState<any>(null);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  const [selectedDivision, setSelectedDivision] = useState<DivisionKey>("ALL");
  const [period, setPeriod] = useState<PeriodKey>("today");
  const [top10Tab, setTop10Tab] = useState<Top10TabKey>("top10Out");
  const [pingMode, setPingMode] = useState<"hybrid" | "per-sku">("hybrid");
  const [workerCount, setWorkerCount] = useState<number>(50);

  const [detailTab, setDetailTab] = useState<"articles" | "skus">("articles");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "out" | "in" | "critical" | "empty">("all");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const showToast = (msg: string, type: "success" | "error" | "info" = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 4500);
  };

  const fetchSummary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/admin/stock-movement", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Gagal memuat data pergerakan stok");
      } else {
        setError("");
        setSummary(data.empty ? null : data.summary);
        setLiveStatus(data.liveStatus || null);
      }
    } catch {
      setError("Gagal terhubung ke server.");
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSummary(false);
  }, [fetchSummary]);

  const isWorkerRunning = useMemo(() => {
    if (!liveStatus) return false;
    if (liveStatus.status !== "queued" && liveStatus.status !== "running") return false;
    if (liveStatus.updatedAt) {
      const ageMs = Date.now() - new Date(liveStatus.updatedAt).getTime();
      if (ageMs > 30 * 60 * 1000) return false;
    }
    return true;
  }, [liveStatus]);

  useEffect(() => {
    if (!isWorkerRunning) return;
    const timer = setInterval(async () => {
      try {
        const res = await fetch("/api/admin/stock-movement?liveOnly=1", { cache: "no-store" });
        const data = await res.json();
        if (data?.success && data.liveStatus) {
          setLiveStatus(data.liveStatus);
          if (data.liveStatus.status === "done") {
            fetchSummary(true);
            showToast("Rekap pergerakan stok 50 worker selesai diperbarui!", "success");
          }
        }
      } catch {}
    }, 3500);
    return () => clearInterval(timer);
  }, [isWorkerRunning, fetchSummary]);

  const handleStartCrawl = async () => {
    if (dispatching || isWorkerRunning) return;
    setDispatching(true);
    try {
      const res = await fetch("/api/admin/stock-movement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: pingMode, workers: workerCount }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        showToast(
          `Mesin ${workerCount} Worker (${pingMode === "per-sku" ? "Ping 1-per-1 Semua SKU" : "Cepat Matriks + Fallback SKU"}) berhasil dinyalakan!`,
          "success"
        );
        setLiveStatus({
          status: "queued",
          mode: pingMode,
          workers: workerCount,
          percent: 4,
          checkedSkus: 0,
          totalSkus: summary?.kpis?.totalSukoSkus || 0,
          stageLabel: `Menyiapkan ${workerCount} worker paralel untuk ping semua SKU di Server luqman.org...`,
          updatedAt: new Date().toISOString(),
        });
      } else {
        showToast(data.error || "Gagal menyalakan mesin 50 worker.", "error");
      }
    } catch {
      showToast("Koneksi gagal saat menyalakan mesin.", "error");
    } finally {
      setDispatching(false);
    }
  };

  const outKey = period === "today" ? "dayOut" : period === "7d" ? "weekOut" : "monthOut";
  const inKey = period === "today" ? "dayIn" : period === "7d" ? "weekIn" : "monthIn";
  const periodLabel = period === "today" ? "Hari Ini" : period === "7d" ? "7 Hari Terakhir" : "30 Hari Terakhir";

  const divisions: DivisionSummary[] = summary?.divisions || [];
  const activeDivStats = useMemo(() => {
    if (!summary?.kpis) return null;
    if (selectedDivision === "ALL") {
      return {
        label: "Semua 5 Divisi",
        totalArticles: summary.kpis.fiveDivisionsArticles,
        totalSkus: summary.kpis.fiveDivisionsSkus,
        currentStock: summary.kpis.totalCurrentStock,
        openingStock: summary.kpis.totalOpeningStock,
        outVal: summary.kpis[outKey] || 0,
        inVal: summary.kpis[inKey] || 0,
        criticalArticles: summary.kpis.criticalArticles || 0,
      };
    }
    const found = divisions.find((d) => d.division === selectedDivision);
    if (!found) return null;
    return {
      label: found.label,
      totalArticles: found.totalArticles,
      totalSkus: found.totalSkus,
      currentStock: found.currentStock,
      openingStock: found.openingStock,
      outVal: (found as any)[outKey] || 0,
      inVal: (found as any)[inKey] || 0,
      criticalArticles: found.criticalArticles || 0,
    };
  }, [summary, selectedDivision, divisions, outKey, inKey]);

  const top10Bundle = summary?.top10ByDivision?.[selectedDivision]?.[period] || {
    top10Out: [],
    top10In: [],
    top10Critical: [],
    top10HighestStock: [],
  };
  const activeTop10List: ArticleMovementItem[] = top10Bundle[top10Tab] || [];

  const filteredArticles: ArticleMovementItem[] = useMemo(() => {
    const raw: ArticleMovementItem[] = summary?.articles || [];
    const q = search.trim().toLowerCase();
    return raw.filter((a) => {
      if (selectedDivision !== "ALL" && a.division !== selectedDivision) return false;
      if (statusFilter === "out" && Number((a as any)[outKey] || 0) <= 0) return false;
      if (statusFilter === "in" && Number((a as any)[inKey] || 0) <= 0) return false;
      if (statusFilter === "critical" && !(a.currentStock >= 1 && a.currentStock <= 10)) return false;
      if (statusFilter === "empty" && a.currentStock > 0) return false;
      if (q) {
        const hay = `${a.article} ${a.sku} ${a.description} ${a.divisionLabel} ${a.dept}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary, selectedDivision, statusFilter, search, outKey, inKey]);

  const filteredSkus: SkuMovementItem[] = useMemo(() => {
    const raw: SkuMovementItem[] = summary?.skuMovements || [];
    const q = search.trim().toLowerCase();
    return raw.filter((s) => {
      if (selectedDivision !== "ALL" && s.division !== selectedDivision) return false;
      if (statusFilter === "out" && Number((s as any)[outKey] || 0) <= 0) return false;
      if (statusFilter === "in" && Number((s as any)[inKey] || 0) <= 0) return false;
      if (statusFilter === "critical" && !(s.currentStock >= 1 && s.currentStock <= 5)) return false;
      if (statusFilter === "empty" && s.currentStock > 0) return false;
      if (q) {
        const hay = `${s.sku} ${s.article} ${s.description} ${s.color} ${s.size} ${s.divisionLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary, selectedDivision, statusFilter, search, outKey, inKey]);

  const activeList = detailTab === "articles" ? filteredArticles : filteredSkus;
  const totalPages = Math.max(1, Math.ceil(activeList.length / PAGE_SIZE));
  const pagedList = activeList.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [selectedDivision, statusFilter, search, detailTab, period]);

  const handleExportCsv = () => {
    if (!filteredArticles.length) return;
    const headers = [
      "Divisi",
      "Artikel",
      "SKU Perwakilan",
      "Nama Produk",
      "Varian",
      "Stok Awal Hari",
      "Sisa Stok",
      `Keluar (${periodLabel})`,
      `Masuk (${periodLabel})`,
      "Harga Normal",
      "Harga Promo",
    ];
    const rows = filteredArticles.map((a) => [
      a.divisionLabel,
      a.article,
      a.sku,
      `"${String(a.description || "").replace(/"/g, '""')}"`,
      a.variantCount,
      a.openingStock,
      a.currentStock,
      (a as any)[outKey] || 0,
      (a as any)[inKey] || 0,
      a.hargaNormal,
      a.hargaPromo || "",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `rekap-pergerakan-stok-${selectedDivision.toLowerCase()}-${summary?.dateWib || "latest"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const telemetry = summary?.workerTelemetry;

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {/* Toast */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg text-xs font-bold text-white flex items-center gap-2 ${
            toast.type === "success"
              ? "bg-emerald-600"
              : toast.type === "error"
              ? "bg-rose-600"
              : "bg-slate-800"
          }`}
        >
          {toast.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Activity className="w-4 h-4 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}

      <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 flex flex-col gap-4">
        {/* Header Executive */}
        <div className="bg-gradient-to-br from-slate-900 via-slate-900 to-indigo-950 rounded-2xl p-4 sm:p-5 text-white shadow-lg border border-slate-800">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <Link
                href="/super-admin"
                className="p-2 rounded-xl bg-white/10 hover:bg-white/20 transition-colors mt-0.5 shrink-0"
              >
                <ArrowLeft className="w-5 h-5 text-white" />
              </Link>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h1 className="text-lg sm:text-xl font-black tracking-tight">
                    Rekap Pergerakan Stok &amp; Top 10
                  </h1>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-black uppercase tracking-wider">
                    50 Workers • 5 Divisi
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  Menelusuri seluruh artikel &amp; SKU di Server luqman.org secara paralel — fokus <strong>Men Casual, Ladies Casual, SUKO GO, Kids Girl, &amp; Kids Boy</strong>.
                </p>
                {summary?.generatedAt && (
                  <p className="text-[11px] text-slate-400 mt-1 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5" />
                    Update terakhir: <span className="text-slate-200 font-semibold">{formatWibDateTime(summary.generatedAt)}</span>
                    {summary?.kpis?.runsToday > 0 && (
                      <span className="text-emerald-300">• {summary.kpis.runsToday}× tarikan hari ini</span>
                    )}
                  </p>
                )}
              </div>
            </div>

            {/* Kontrol Mesin 50 Worker */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pingMode}
                onChange={(e) => setPingMode(e.target.value as "hybrid" | "per-sku")}
                className="bg-slate-800 text-white text-xs font-bold px-3 py-2.5 rounded-xl border border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                title="Mode penelusuran SKU"
              >
                <option value="hybrid">⚡ Cepat (Matriks + Fallback SKU)</option>
                <option value="per-sku">🔍 Strict Ping 1-per-1 Semua SKU</option>
              </select>

              <select
                value={workerCount}
                onChange={(e) => setWorkerCount(Number(e.target.value))}
                className="bg-slate-800 text-white text-xs font-bold px-2.5 py-2.5 rounded-xl border border-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                title="Jumlah worker paralel"
              >
                <option value={25}>25 Worker</option>
                <option value={40}>40 Worker</option>
                <option value={50}>50 Worker</option>
              </select>

              <button
                type="button"
                onClick={handleStartCrawl}
                disabled={dispatching || isWorkerRunning}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-400 hover:to-teal-400 text-slate-950 font-black text-xs shadow-md transition-all disabled:opacity-60 cursor-pointer"
              >
                {dispatching || isWorkerRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                {isWorkerRunning
                  ? `Berjalan (${liveStatus?.percent || 0}%)...`
                  : dispatching
                  ? "Menyalakan..."
                  : `Tarik Stok (${workerCount} Worker)`}
              </button>

              <button
                type="button"
                onClick={() => fetchSummary(false)}
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                title="Muat ulang laporan"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!filteredArticles.length}
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer"
                title="Unduh Excel CSV"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">CSV</span>
              </button>
            </div>
          </div>

          {/* Live Progress Bar 50 Worker */}
          {isWorkerRunning && liveStatus && (
            <div className="mt-4 bg-slate-800/80 rounded-xl p-3 border border-emerald-500/30">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
                <span className="font-bold text-emerald-300 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {liveStatus.stageLabel || "50 Worker sedang menelusuri SKU di Server luqman.org..."}
                </span>
                <span className="font-mono font-bold text-slate-200">
                  {formatNumber(liveStatus.checkedSkus)} / {formatNumber(liveStatus.totalSkus)} SKU
                  {liveStatus.speedPerSec ? ` • ${liveStatus.speedPerSec} SKU/dtk` : ""}
                </span>
              </div>
              <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(4, liveStatus.percent || 4))}%` }}
                />
              </div>
            </div>
          )}
        </div>

        {/* Loading / Error / Empty */}
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-14 flex flex-col items-center gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
            <p className="text-sm font-bold text-slate-600">Memuat rekap pergerakan stok &amp; Top 10...</p>
          </div>
        ) : error ? (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 text-center text-rose-700 font-bold text-sm">
            {error}
          </div>
        ) : !summary ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Cpu className="w-7 h-7" />
            </div>
            <h2 className="font-black text-slate-800 text-base">Belum Ada Data Rekap Pergerakan Stok</h2>
            <p className="text-xs text-slate-500 max-w-md">
              Tekan tombol <strong>Tarik Stok (50 Worker)</strong> di atas agar sistem menganalisis seluruh artikel &amp; SKU DB, mem-ping stok live di Server luqman.org secara paralel, lalu menyusun Top 10 untuk 5 divisi.
            </p>
          </div>
        ) : (
          <>
            {/* 5 KPI Cards Utama */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
              <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-2xs">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Analisis DB (5 Divisi)</span>
                  <Layers className="w-4 h-4 text-indigo-500" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.totalArticles)} <span className="text-xs font-bold text-slate-500">Art</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {formatNumber(activeDivStats?.totalSkus)} SKU • Total DB {formatNumber(summary.kpis?.totalDbSkus)} SKU
                </p>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-rose-200/80 shadow-2xs">
                <div className="flex items-center justify-between text-rose-600 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Stok Keluar ({periodLabel})</span>
                  <TrendingDown className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-rose-600 tabular-nums">
                  -{formatNumber(activeDivStats?.outVal)} <span className="text-xs font-bold">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Pergerakan berkurang / terjual
                </p>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-emerald-200/80 shadow-2xs">
                <div className="flex items-center justify-between text-emerald-600 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Stok Masuk ({periodLabel})</span>
                  <TrendingUp className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-emerald-600 tabular-nums">
                  +{formatNumber(activeDivStats?.inVal)} <span className="text-xs font-bold">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Restock / barang masuk baru
                </p>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-2xs">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Sisa Stok Fisik</span>
                  <Boxes className="w-4 h-4 text-amber-500" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.currentStock)} <span className="text-xs font-bold text-slate-500">pcs</span>
                </p>
                <p className="text-[11px] text-amber-600 font-semibold mt-0.5 tabular-nums">
                  {formatNumber(activeDivStats?.criticalArticles)} artikel stok kritis (1–10 pcs)
                </p>
              </div>

              <div className="col-span-2 lg:col-span-1 bg-gradient-to-br from-indigo-50 to-white rounded-2xl p-3.5 border border-indigo-200 shadow-2xs">
                <div className="flex items-center justify-between text-indigo-700 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Mesin Worker</span>
                  <Cpu className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-indigo-950 tabular-nums">
                  {telemetry?.workersConfigured || 50} <span className="text-xs font-bold text-indigo-600">Worker</span>
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                  {telemetry?.pingedSkus > 0
                    ? `${formatNumber(telemetry.pingedSkus)} SKU (${telemetry.speedSkusPerSec} SKU/dtk • ${telemetry.elapsedSec}d)`
                    : "Siap dijalankan (baseline DB aktif)"}
                </p>
              </div>
            </div>

            {/* Filter 5 Divisi + Periode */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Activity className="w-4 h-4 text-indigo-600" />
                  <h2 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                    Ringkasan &amp; Filter 5 Divisi Target
                  </h2>
                </div>
                <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                  {(
                    [
                      { k: "today", l: "Hari Ini" },
                      { k: "7d", l: "7 Hari" },
                      { k: "30d", l: "30 Hari" },
                    ] as Array<{ k: PeriodKey; l: string }>
                  ).map((pOpt) => (
                    <button
                      key={pOpt.k}
                      type="button"
                      onClick={() => setPeriod(pOpt.k)}
                      className={`px-3 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                        period === pOpt.k
                          ? "bg-slate-900 text-white shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {pOpt.l}
                    </button>
                  ))}
                </div>
              </div>

              {/* Grid 6 Kartu Divisi (ALL + 5 Divisi) */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {DIVISION_TABS.map((tab) => {
                  const isActive = selectedDivision === tab.key;
                  const dRow = tab.key === "ALL" ? null : divisions.find((x) => x.division === tab.key);
                  const arts = tab.key === "ALL" ? summary.kpis?.fiveDivisionsArticles : dRow?.totalArticles || 0;
                  const skus = tab.key === "ALL" ? summary.kpis?.fiveDivisionsSkus : dRow?.totalSkus || 0;
                  const outV = tab.key === "ALL" ? summary.kpis?.[outKey] || 0 : (dRow as any)?.[outKey] || 0;
                  const inV = tab.key === "ALL" ? summary.kpis?.[inKey] || 0 : (dRow as any)?.[inKey] || 0;
                  const stk = tab.key === "ALL" ? summary.kpis?.totalCurrentStock || 0 : dRow?.currentStock || 0;

                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setSelectedDivision(tab.key)}
                      className={`text-left p-3 rounded-xl border transition-all cursor-pointer ${
                        isActive
                          ? `bg-gradient-to-br ${tab.accent} text-white border-transparent shadow-md`
                          : "bg-slate-50 hover:bg-white border-slate-200 text-slate-800"
                      }`}
                    >
                      <p className={`text-xs font-black truncate ${isActive ? "text-white" : "text-slate-900"}`}>
                        {tab.short}
                      </p>
                      <p className={`text-[10px] font-semibold mt-0.5 tabular-nums ${isActive ? "text-white/80" : "text-slate-500"}`}>
                        {formatNumber(arts)} Art • {formatNumber(skus)} SKU
                      </p>
                      <div className="flex items-center justify-between gap-1 mt-2 pt-1.5 border-t border-current/15 text-[10px] font-black tabular-nums">
                        <span className={isActive ? "text-rose-200" : "text-rose-600"}>-{formatNumber(outV)}</span>
                        <span className={isActive ? "text-emerald-200" : "text-emerald-600"}>+{formatNumber(inV)}</span>
                        <span className={isActive ? "text-white/90" : "text-slate-600"}>{formatNumber(stk)}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* TOP 10 LEADERBOARD */}
            <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-2xs">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
                <div className="flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-sm sm:text-base font-black text-slate-900">
                      Top 10 — {activeDivStats?.label || "Semua 5 Divisi"} ({periodLabel})
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      Peringkat otomatis dihitung Python dari hasil ping seluruh SKU &amp; artikel.
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {(
                    [
                      { k: "top10Out", label: "🔥 Top 10 Keluar" },
                      { k: "top10In", label: "📦 Top 10 Masuk" },
                      { k: "top10Critical", label: "🚨 Top 10 Kritis" },
                      { k: "top10HighestStock", label: "🏔️ Top 10 Stok Terbanyak" },
                    ] as Array<{ k: Top10TabKey; label: string }>
                  ).map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      onClick={() => setTop10Tab(t.k)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all cursor-pointer ${
                        top10Tab === t.k
                          ? "bg-slate-900 text-white border-slate-900 shadow-2xs"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {activeTop10List.length === 0 ? (
                <div className="rounded-xl bg-slate-50 border border-dashed border-slate-200 p-8 text-center flex flex-col items-center gap-2">
                  <AlertTriangle className="w-7 h-7 text-amber-500" />
                  <p className="text-sm font-bold text-slate-700">
                    {top10Tab === "top10Out"
                      ? `Belum ada pergerakan stok keluar tercatat untuk ${activeDivStats?.label} pada periode ${periodLabel}.`
                      : top10Tab === "top10In"
                      ? `Belum ada stok masuk tercatat untuk ${activeDivStats?.label} pada periode ${periodLabel}.`
                      : "Belum ada data pada kategori ini."}
                  </p>
                  <p className="text-xs text-slate-500 max-w-md">
                    Jalankan <strong>Tarik Stok (50 Worker)</strong> minimal 2× (misal pagi &amp; sore/malam) agar sistem mendeteksi selisih penurunan/penambahan stok secara real-time, atau lihat tab <strong>Top 10 Stok Terbanyak</strong> / <strong>Top 10 Kritis</strong>.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {activeTop10List.map((item, idx) => {
                    const rank = item.rank || idx + 1;
                    const outVal = Number((item as any)[outKey] || 0);
                    const inVal = Number((item as any)[inKey] || 0);
                    const rankColor =
                      rank === 1
                        ? "bg-amber-400 text-amber-950"
                        : rank === 2
                        ? "bg-slate-300 text-slate-900"
                        : rank === 3
                        ? "bg-orange-300 text-orange-950"
                        : "bg-slate-100 text-slate-700";
                    return (
                      <div
                        key={`${item.division}-${item.article}-${rank}`}
                        className="flex items-center gap-3 p-3 rounded-xl border border-slate-200 bg-white hover:border-indigo-300 hover:shadow-sm transition-all"
                      >
                        {/* Rank */}
                        <div
                          className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${rankColor}`}
                        >
                          #{rank}
                        </div>

                        {/* Foto Produk */}
                        <div className="w-12 h-14 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                          {item.imageUrl ? (
                            <img
                              src={item.imageUrl}
                              alt={item.description}
                              className="w-full h-full object-cover object-top"
                              loading="lazy"
                              referrerPolicy="no-referrer"
                            />
                          ) : (
                            <Package className="w-5 h-5 text-slate-400" />
                          )}
                        </div>

                        {/* Info Produk */}
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="font-mono text-[10px] font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                              {item.article}
                            </span>
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.5 rounded border ${
                                DIVISION_BADGE_STYLES[item.division] || "bg-slate-100 text-slate-700 border-slate-200"
                              }`}
                            >
                              {item.divisionLabel}
                            </span>
                            <span className="text-[10px] text-slate-400 font-semibold">
                              {item.variantCount} var
                            </span>
                          </div>
                          <p className="text-xs font-bold text-slate-800 truncate mt-1" title={item.description}>
                            {item.description}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                            <span>
                              Awal <strong className="text-slate-700">{formatNumber(item.openingStock)}</strong> → Sisa{" "}
                              <strong className={item.currentStock <= 5 ? "text-rose-600" : "text-slate-900"}>
                                {formatNumber(item.currentStock)} pcs
                              </strong>
                            </span>
                            {item.hargaNormal > 0 && (
                              <span className="text-slate-400">
                                • {formatRupiah(item.hargaPromo || item.hargaNormal)}
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Angka Highlight */}
                        <div className="flex flex-col items-end shrink-0 gap-1">
                          {top10Tab === "top10Out" && (
                            <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 font-black text-sm tabular-nums">
                              -{formatNumber(outVal)}
                            </span>
                          )}
                          {top10Tab === "top10In" && (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 font-black text-sm tabular-nums">
                              +{formatNumber(inVal)}
                            </span>
                          )}
                          {top10Tab === "top10Critical" && (
                            <span className="px-2.5 py-1 rounded-lg bg-amber-100 text-amber-800 font-black text-sm tabular-nums">
                              {formatNumber(item.currentStock)} pcs
                            </span>
                          )}
                          {top10Tab === "top10HighestStock" && (
                            <span className="px-2.5 py-1 rounded-lg bg-indigo-100 text-indigo-800 font-black text-sm tabular-nums">
                              {formatNumber(item.currentStock)} pcs
                            </span>
                          )}
                          {(outVal > 0 || inVal > 0) && top10Tab !== "top10Out" && top10Tab !== "top10In" && (
                            <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                              -{formatNumber(outVal)} / +{formatNumber(inVal)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tabel Detail Lengkap Artikel & SKU */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailTab("articles")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "articles" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Semua Artikel ({formatNumber(filteredArticles.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("skus")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "skus" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Detail Varian SKU ({formatNumber(filteredSkus.length)})
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative flex-1 sm:w-64">
                    <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={search}
                      onChange={(e) => setSearch(e.target.value)}
                      placeholder="Cari artikel, SKU, nama..."
                      className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                  <select
                    value={statusFilter}
                    onChange={(e) => setStatusFilter(e.target.value as any)}
                    className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  >
                    <option value="all">Semua Status</option>
                    <option value="out">Ada Stok Keluar (-)</option>
                    <option value="in">Ada Stok Masuk (+)</option>
                    <option value="critical">Stok Kritis</option>
                    <option value="empty">Stok Habis (0)</option>
                  </select>
                </div>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 text-[10px] font-black uppercase tracking-wider text-slate-500 border-b border-slate-200">
                      <th className="py-2.5 px-3">Produk</th>
                      <th className="py-2.5 px-3">Divisi</th>
                      {detailTab === "skus" && <th className="py-2.5 px-3">Warna / Size</th>}
                      <th className="py-2.5 px-3 text-right">Awal Hari</th>
                      <th className="py-2.5 px-3 text-right">Sisa Stok</th>
                      <th className="py-2.5 px-3 text-right">Keluar ({periodLabel})</th>
                      <th className="py-2.5 px-3 text-right">Masuk ({periodLabel})</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-xs">
                    {pagedList.length === 0 ? (
                      <tr>
                        <td colSpan={detailTab === "skus" ? 7 : 6} className="py-10 text-center text-slate-400 font-semibold">
                          Tidak ada data yang cocok dengan filter.
                        </td>
                      </tr>
                    ) : (
                      pagedList.map((row: any, i: number) => {
                        const outV = Number(row[outKey] || 0);
                        const inV = Number(row[inKey] || 0);
                        return (
                          <tr key={`${row.sku}-${row.article}-${i}`} className="hover:bg-slate-50/80">
                            <td className="py-2.5 px-3">
                              <div className="flex items-center gap-2.5">
                                <div className="w-9 h-10 rounded-lg bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center">
                                  {row.imageUrl ? (
                                    <img
                                      src={row.imageUrl}
                                      alt={row.description}
                                      className="w-full h-full object-cover object-top"
                                      loading="lazy"
                                      referrerPolicy="no-referrer"
                                    />
                                  ) : (
                                    <Package className="w-4 h-4 text-slate-300" />
                                  )}
                                </div>
                                <div className="min-w-0">
                                  <p className="font-bold text-slate-800 truncate max-w-[240px] sm:max-w-sm">
                                    {row.description}
                                  </p>
                                  <p className="text-[10px] font-mono text-slate-500">
                                    ART: <strong>{row.article}</strong> • SKU: {row.sku}
                                    {detailTab === "articles" && row.variantCount ? ` • ${row.variantCount} varian` : ""}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 whitespace-nowrap">
                              <span
                                className={`text-[10px] font-bold px-2 py-0.5 rounded border ${
                                  DIVISION_BADGE_STYLES[row.division] || "bg-slate-100 text-slate-700 border-slate-200"
                                }`}
                              >
                                {row.divisionLabel}
                              </span>
                            </td>
                            {detailTab === "skus" && (
                              <td className="py-2.5 px-3 whitespace-nowrap font-semibold text-slate-600">
                                {row.color} • {row.size}
                              </td>
                            )}
                            <td className="py-2.5 px-3 text-right font-semibold text-slate-600 tabular-nums">
                              {formatNumber(row.openingStock)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-black tabular-nums">
                              <span className={row.currentStock <= 0 ? "text-rose-600" : row.currentStock <= 5 ? "text-amber-600" : "text-slate-900"}>
                                {formatNumber(row.currentStock)}
                              </span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-black tabular-nums">
                              {outV > 0 ? (
                                <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700">-{formatNumber(outV)}</span>
                              ) : (
                                <span className="text-slate-300">0</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 text-right font-black tabular-nums">
                              {inV > 0 ? (
                                <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">+{formatNumber(inV)}</span>
                              ) : (
                                <span className="text-slate-300">0</span>
                              )}
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {totalPages > 1 && (
                <div className="p-3 border-t border-slate-200 bg-slate-50 flex items-center justify-between text-xs">
                  <button
                    type="button"
                    disabled={page <= 1}
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Sebelumnya
                  </button>
                  <span className="font-bold text-slate-500">
                    Hal {page} dari {totalPages} ({formatNumber(activeList.length)} item)
                  </span>
                  <button
                    type="button"
                    disabled={page >= totalPages}
                    onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                    className="px-3 py-1.5 rounded-lg bg-white border border-slate-200 font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                  >
                    Selanjutnya
                  </button>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
