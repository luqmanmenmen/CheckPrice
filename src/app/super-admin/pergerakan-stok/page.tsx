"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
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
  BookmarkCheck,
  CalendarRange,
  Wrench,
  ShieldCheck,
  Unlock,
  Sparkles,
} from "lucide-react";

type DivisionKey = "ALL" | "MEN_CASUAL" | "LADIES_CASUAL" | "SUKO_GO" | "KIDS_GIRL" | "KIDS_BOY";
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
  minusVariantCount?: number;
  isNewArrival?: boolean;
  isBulkPullback?: boolean;
  colors: string[];
  sizes: string[];
  baseStock: number;
  currentStock: number;
  weekOut: number;
  weekIn: number;
  netChange: number;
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
  baseStock: number;
  currentStock: number;
  rawCurrentStock?: number;
  weekOut: number;
  weekIn: number;
  netChange: number;
  isNewArrival?: boolean;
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
  baseStock: number;
  currentStock: number;
  weekOut: number;
  weekIn: number;
  netChange?: number;
  isBalanced?: boolean;
  movedArticles: number;
  criticalArticles: number;
  outOfStockArticles: number;
}

interface LiveStatus {
  status: string;
  errorCode?: string;
  staleHealed?: boolean;
  mode?: string;
  setBase?: boolean;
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
  { key: "ALL", label: "Semua 5 Divisi SUKO", short: "Semua (5)", accent: "from-slate-800 to-slate-900" },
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

function normalizeThumbUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === "[]" || s === "null") return null;
  if (s.startsWith("[")) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr) && arr.length > 0 && typeof arr[0] === "string") {
        return arr[0].trim() || null;
      }
    } catch {
      return null;
    }
  }
  return s;
}

function SafeProductThumb({
  src,
  alt,
  sizeClass,
  iconClass = "w-4 h-4 text-slate-300",
}: {
  src?: string | null;
  alt: string;
  sizeClass: string;
  iconClass?: string;
}) {
  const cleanSrc = useMemo(() => normalizeThumbUrl(src), [src]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [cleanSrc]);

  return (
    <div
      className={`${sizeClass} rounded-lg bg-slate-100 border border-slate-200 overflow-hidden shrink-0 flex items-center justify-center`}
    >
      {cleanSrc && !failed ? (
        <img
          src={cleanSrc}
          alt={alt}
          className="w-full h-full object-cover object-top"
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
        />
      ) : (
        <Package className={iconClass} />
      )}
    </div>
  );
}

export default function PergerakanStokPage() {
  const [summary, setSummary] = useState<any>(null);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [dismissedErrorAt, setDismissedErrorAt] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [selfHealing, setSelfHealing] = useState(false);
  const [confirmResetBase, setConfirmResetBase] = useState(false);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  const [selectedDivision, setSelectedDivision] = useState<DivisionKey>("ALL");
  const [top10Tab, setTop10Tab] = useState<Top10TabKey>("top10Out");
  const [pingMode, setPingMode] = useState<"hybrid" | "per-sku">("hybrid");
  const [workerCount, setWorkerCount] = useState<number>(50);

  const [detailTab, setDetailTab] = useState<"articles" | "skus" | "archive">("articles");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"all" | "out" | "in" | "critical" | "empty" | "new">("all");
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 25;

  const didInitTabRef = useRef(false);
  const prevWasBaseStageRef = useRef<boolean | null>(null);

  const showToast = useCallback((msg: string, type: "success" | "error" | "info" = "info") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 5000);
  }, []);

  const fetchSummary = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const res = await fetch("/api/admin/stock-movement", { cache: "no-store" });
      const data = await res.json();
      if (!res.ok || !data.success) {
        setError(data.error || "Gagal memuat data pergerakan stok SUKO");
      } else {
        setError("");
        setSummary(data.empty ? null : data.summary);
        setLiveStatus(data.liveStatus || null);

        const isBaseNow = Boolean(data.summary?.kpis?.isBaseStage);
        if (!didInitTabRef.current && data.summary) {
          didInitTabRef.current = true;
          prevWasBaseStageRef.current = isBaseNow;
          if (isBaseNow) {
            setTop10Tab("top10HighestStock");
          }
        } else if (prevWasBaseStageRef.current === true && !isBaseNow) {
          // Otomatis lompat ke Top 10 Keluar begitu tarikan mingguan pertama selesai!
          prevWasBaseStageRef.current = false;
          setTop10Tab("top10Out");
        } else if (data.summary) {
          prevWasBaseStageRef.current = isBaseNow;
        }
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

  const liveAgeSec = useMemo(() => {
    if (!liveStatus?.updatedAt) return 0;
    return Math.max(0, Math.round((Date.now() - new Date(liveStatus.updatedAt).getTime()) / 1000));
  }, [liveStatus]);

  const isWorkerRunning = useMemo(() => {
    if (!liveStatus) return false;
    if (liveStatus.status !== "queued" && liveStatus.status !== "running") return false;
    if (liveStatus.updatedAt) {
      const ageMs = Date.now() - new Date(liveStatus.updatedAt).getTime();
      if (ageMs > 28 * 60 * 1000) return false;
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
            showToast(
              data.liveStatus.setBase
                ? "Base Data Qty SUKO baru berhasil dikunci!"
                : "Tarikan mingguan SUKO selesai & Top 10 diperbarui!",
              "success"
            );
          } else if (data.liveStatus.status === "error") {
            fetchSummary(true);
            showToast(
              data.liveStatus.stageLabel || "Proses berhenti karena kendala koneksi — silakan klik Self-Heal.",
              "error"
            );
          }
        }
      } catch {}
    }, 3500);
    return () => clearInterval(timer);
  }, [isWorkerRunning, fetchSummary, showToast]);

  const triggerEngine = async (setBase: boolean) => {
    if (dispatching || selfHealing || isWorkerRunning) return;
    setConfirmResetBase(false);
    setDispatching(true);
    try {
      const res = await fetch("/api/admin/stock-movement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "run", mode: pingMode, workers: workerCount, setBase }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setDismissedErrorAt("");
        showToast(
          setBase
            ? `Menyalakan ${workerCount} Worker khusus SUKO untuk mengunci Base Data Qty baru!`
            : `Menyalakan ${workerCount} Worker khusus SUKO untuk tarik data & hitung pergerakan mingguan!`,
          "success"
        );
        setLiveStatus({
          status: "queued",
          mode: pingMode,
          setBase,
          workers: workerCount,
          percent: 4,
          checkedSkus: 0,
          totalSkus: summary?.kpis?.totalSukoSkus || 0,
          stageLabel: setBase
            ? `Menyiapkan ${workerCount} worker untuk mengunci Base Data Qty SUKO...`
            : `Menyiapkan ${workerCount} worker untuk membandingkan qty live SUKO vs Base Data...`,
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

  const handleSelfHeal = async (setBase = false) => {
    if (selfHealing) return;
    setSelfHealing(true);
    try {
      const res = await fetch("/api/admin/stock-movement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "self-heal",
          mode: pingMode,
          workers: workerCount,
          setBase,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setDismissedErrorAt("");
        showToast(
          data.message || `Self-Heal berhasil — ${workerCount} Worker SUKO dijalankan ulang secara bersih!`,
          "success"
        );
        setLiveStatus({
          status: "queued",
          mode: pingMode,
          setBase,
          workers: workerCount,
          percent: 5,
          checkedSkus: 0,
          totalSkus: summary?.kpis?.totalSukoSkus || 0,
          stageLabel: `🔧 Self-Heal aktif: memulihkan sesi Server luqman.org & menyalakan ${workerCount} worker SUKO...`,
          updatedAt: new Date().toISOString(),
        });
      } else {
        showToast(data.error || data.message || "Gagal menjalankan Self-Heal.", "error");
      }
    } catch {
      showToast("Koneksi gagal saat menjalankan Self-Heal.", "error");
    } finally {
      setSelfHealing(false);
    }
  };

  const handleUnlockQueue = async () => {
    if (selfHealing) return;
    setSelfHealing(true);
    try {
      const res = await fetch("/api/admin/stock-movement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "unlock", mode: pingMode, workers: workerCount }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setLiveStatus(data.liveStatus || null);
        showToast(data.message || "Kunci antrean berhasil dibuka!", "info");
      } else {
        showToast(data.error || "Gagal membuka kunci antrean.", "error");
      }
    } catch {
      showToast("Koneksi gagal saat mereset kunci.", "error");
    } finally {
      setSelfHealing(false);
    }
  };

  const kpis = summary?.kpis;
  const divisions: DivisionSummary[] = summary?.divisions || [];
  const weeklyArchive: any[] = summary?.weeklyArchive || [];
  const telemetry = summary?.workerTelemetry;

  const showLiveErrorBanner =
    liveStatus?.status === "error" &&
    Boolean(liveStatus.stageLabel) &&
    liveStatus.updatedAt !== dismissedErrorAt;

  const activeDivStats = useMemo(() => {
    if (!kpis) return null;
    if (selectedDivision === "ALL") {
      return {
        label: "Semua 5 Divisi SUKO",
        totalArticles: kpis.fiveDivisionsArticles,
        totalSkus: kpis.fiveDivisionsSkus,
        baseStock: kpis.totalBaseStock,
        currentStock: kpis.totalCurrentStock,
        weekOut: kpis.weekOut || 0,
        weekIn: kpis.weekIn || 0,
        isBalanced: kpis.isAccountingBalanced !== false,
        criticalArticles: kpis.criticalArticles || 0,
      };
    }
    const found = divisions.find((d) => d.division === selectedDivision);
    if (!found) return null;
    return {
      label: found.label,
      totalArticles: found.totalArticles,
      totalSkus: found.totalSkus,
      baseStock: found.baseStock,
      currentStock: found.currentStock,
      weekOut: found.weekOut || 0,
      weekIn: found.weekIn || 0,
      isBalanced: found.isBalanced !== false,
      criticalArticles: found.criticalArticles || 0,
    };
  }, [kpis, selectedDivision, divisions]);

  const top10Bundle = summary?.top10ByDivision?.[selectedDivision] || {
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
      if (statusFilter === "out" && a.weekOut <= 0) return false;
      if (statusFilter === "in" && a.weekIn <= 0) return false;
      if (statusFilter === "critical" && !(a.currentStock >= 1 && a.currentStock <= 10)) return false;
      if (statusFilter === "empty" && a.currentStock > 0) return false;
      if (statusFilter === "new" && !a.isNewArrival) return false;
      if (q) {
        const hay = `${a.article} ${a.sku} ${a.description} ${a.divisionLabel} ${a.dept}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary, selectedDivision, statusFilter, search]);

  const articleLookup = useMemo(() => {
    const map = new Map<string, ArticleMovementItem>();
    const rawArts: ArticleMovementItem[] = summary?.articles || [];
    for (const a of rawArts) {
      map.set(`${a.division}::${a.article}`, a);
      if (!map.has(a.article)) {
        map.set(a.article, a);
      }
    }
    return map;
  }, [summary]);

  const filteredSkus: SkuMovementItem[] = useMemo(() => {
    const raw: any[] = summary?.skuMovements || [];
    const divLabelMap: Record<string, string> = {
      MEN_CASUAL: "Men Casual",
      LADIES_CASUAL: "Ladies Casual",
      SUKO_GO: "SUKO GO",
      KIDS_GIRL: "Kids Girl",
      KIDS_BOY: "Kids Boy",
    };
    const q = search.trim().toLowerCase();
    const out: SkuMovementItem[] = [];
    for (const rawItem of raw) {
      const div = rawItem.division || "";
      if (selectedDivision !== "ALL" && div !== selectedDivision) continue;
      const cur = Number(rawItem.currentStock || 0);
      const base = Number(rawItem.baseStock || 0);
      const wOut = Number(rawItem.weekOut || 0);
      const wIn = Number(rawItem.weekIn || 0);
      if (statusFilter === "out" && wOut <= 0) continue;
      if (statusFilter === "in" && wIn <= 0) continue;
      if (statusFilter === "critical" && !(cur >= 1 && cur <= 5)) continue;
      if (statusFilter === "empty" && cur > 0) continue;
      if (statusFilter === "new" && !rawItem.isNewArrival) continue;

      const parentArt = articleLookup.get(`${div}::${rawItem.article}`) || articleLookup.get(rawItem.article);
      const description = rawItem.description || parentArt?.description || rawItem.article || rawItem.sku;
      const divisionLabel = rawItem.divisionLabel || parentArt?.divisionLabel || divLabelMap[div] || div;
      const color = rawItem.color || "-";
      const size = rawItem.size || "-";

      if (q) {
        const hay = `${rawItem.sku} ${rawItem.article} ${description} ${color} ${size} ${divisionLabel}`.toLowerCase();
        if (!hay.includes(q)) continue;
      }

      out.push({
        sku: rawItem.sku,
        article: rawItem.article,
        description,
        division: div,
        divisionLabel,
        dept: rawItem.dept || parentArt?.dept || "SUKO",
        color,
        size,
        baseStock: base,
        currentStock: cur,
        rawCurrentStock: rawItem.rawCurrentStock,
        weekOut: wOut,
        weekIn: wIn,
        netChange: typeof rawItem.netChange === "number" ? rawItem.netChange : cur - base,
        isNewArrival: Boolean(rawItem.isNewArrival),
        hargaNormal: typeof rawItem.hargaNormal === "number" ? rawItem.hargaNormal : parentArt?.hargaNormal || 0,
        hargaPromo: rawItem.hargaPromo !== undefined ? rawItem.hargaPromo : parentArt?.hargaPromo ?? null,
        diskon: rawItem.diskon !== undefined ? rawItem.diskon : parentArt?.diskon ?? null,
        imageUrl: rawItem.imageUrl || parentArt?.imageUrl || null,
      });
    }
    return out;
  }, [summary, articleLookup, selectedDivision, statusFilter, search]);

  const activeList = detailTab === "articles" ? filteredArticles : filteredSkus;
  const totalPages = Math.max(1, Math.ceil(activeList.length / PAGE_SIZE));
  const pagedList = activeList.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [selectedDivision, statusFilter, search, detailTab]);

  const handleExportCsv = () => {
    if (detailTab === "skus") {
      if (!filteredSkus.length) return;
      const headers = [
        "Divisi SUKO",
        "Artikel",
        "SKU",
        "Nama Produk",
        "Warna",
        "Size",
        `Base Qty (${kpis?.baseDateWib || "-"})`,
        "Live Qty Sekarang",
        "Keluar Mingguan (-)",
        "Masuk Mingguan (+)",
        "Selisih Bersih",
        "Status Baru",
        "Harga Normal",
        "Harga Promo",
      ];
      const rows = filteredSkus.map((s) => [
        s.divisionLabel,
        s.article,
        s.sku,
        `"${String(s.description || "").replace(/"/g, '""')}"`,
        `"${String(s.color || "-").replace(/"/g, '""')}"`,
        `"${String(s.size || "-").replace(/"/g, '""')}"`,
        s.baseStock,
        s.currentStock,
        s.weekOut,
        s.weekIn,
        s.netChange,
        s.isNewArrival ? "NEW ARRIVAL" : "EXISTING",
        s.hargaNormal,
        s.hargaPromo || "",
      ]);
      const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
      const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `suko-detail-sku-${selectedDivision.toLowerCase()}-${kpis?.baseDateWib || "base"}.csv`;
      link.click();
      URL.revokeObjectURL(url);
      return;
    }

    if (!filteredArticles.length) return;
    const headers = [
      "Divisi SUKO",
      "Artikel",
      "SKU Perwakilan",
      "Nama Produk",
      "Varian",
      `Base Qty (${kpis?.baseDateWib || "-"})`,
      "Live Qty Sekarang",
      "Keluar Mingguan (-)",
      "Masuk Mingguan (+)",
      "Selisih Bersih",
      "Catatan",
      "Harga Normal",
      "Harga Promo",
    ];
    const rows = filteredArticles.map((a) => [
      a.divisionLabel,
      a.article,
      a.sku,
      `"${String(a.description || "").replace(/"/g, '""')}"`,
      a.variantCount,
      a.baseStock,
      a.currentStock,
      a.weekOut,
      a.weekIn,
      a.netChange,
      a.isBulkPullback ? "INDIKASI PULLBACK GUDANG" : a.isNewArrival ? "NEW ARRIVAL" : "ORGANIK",
      a.hargaNormal,
      a.hargaPromo || "",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `suko-pergerakan-artikel-${selectedDivision.toLowerCase()}-${kpis?.baseDateWib || "base"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const canExportCsv = detailTab === "skus" ? filteredSkus.length > 0 : filteredArticles.length > 0;

  return (
    <div className="min-h-screen bg-slate-50 pb-20">
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 max-w-sm px-4 py-3 rounded-xl shadow-lg text-xs font-bold text-white flex items-center gap-2 ${
            toast.type === "success" ? "bg-emerald-600" : toast.type === "error" ? "bg-rose-600" : "bg-slate-800"
          }`}
        >
          {toast.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Activity className="w-4 h-4 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Modal Konfirmasi Set Base Data Baru */}
      {confirmResetBase && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-5 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-2.5 text-amber-600 mb-2">
              <BookmarkCheck className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-black text-slate-900">Set Base Data Qty Baru (Minggu Baru)?</h3>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Sistem akan mem-ping seluruh SKU SUKO memakai <strong>{workerCount} Worker</strong>, mengarsipkan rekap minggu berjalan (jika sudah dibandingkan), lalu <strong>mengunci qty live saat ini sebagai Base Data Qty baru + Shadow Backup (0 keluar / 0 masuk)</strong> untuk dibandingkan pada tarikan Senin pagi berikutnya.
            </p>
            <div className="flex items-center justify-end gap-2 mt-5">
              <button
                type="button"
                onClick={() => setConfirmResetBase(false)}
                className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => triggerEngine(true)}
                className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black cursor-pointer"
              >
                Ya, Kunci Base Data Baru
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="max-w-6xl mx-auto px-3 sm:px-6 pt-4 flex flex-col gap-4">
        {/* Header Executive */}
        <div className="bg-gradient-to-br from-slate-900 via-[#0E2439] to-[#0E3A5D] rounded-2xl p-4 sm:p-5 text-white shadow-lg border border-slate-800">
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
                    Rekap Pergerakan Stok Mingguan SUKO &amp; Top 10
                  </h1>
                  <span className="px-2 py-0.5 rounded-md bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 text-[10px] font-black uppercase tracking-wider">
                    Khusus SUKO • 50 Workers v2
                  </span>
                </div>
                <p className="text-xs text-slate-300 mt-1">
                  Siklus mingguan (Base Data Qty → Update Senin Pagi) di Server luqman.org — fokus <strong>Men Casual, Ladies Casual, SUKO GO, Kids Girl, &amp; Kids Boy</strong> dengan proteksi Auto-Heal.
                </p>
              </div>
            </div>

            {/* Kontrol Mesin 50 Worker + Self-Heal */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={pingMode}
                onChange={(e) => setPingMode(e.target.value as "hybrid" | "per-sku")}
                className="bg-slate-800/90 text-white text-xs font-bold px-3 py-2.5 rounded-xl border border-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-400"
              >
                <option value="hybrid">⚡ Cepat (Matriks + Fallback SKU/UPC)</option>
                <option value="per-sku">🔍 Strict Ping 1-per-1 Semua SKU</option>
              </select>

              <select
                value={workerCount}
                onChange={(e) => setWorkerCount(Number(e.target.value))}
                className="bg-slate-800/90 text-white text-xs font-bold px-2.5 py-2.5 rounded-xl border border-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan-400"
              >
                <option value={25}>25 Worker</option>
                <option value={40}>40 Worker</option>
                <option value={50}>50 Worker</option>
              </select>

              <button
                type="button"
                onClick={() => triggerEngine(false)}
                disabled={dispatching || selfHealing || isWorkerRunning}
                className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-gradient-to-r from-emerald-400 to-teal-400 hover:from-emerald-300 hover:to-teal-300 text-slate-950 font-black text-xs shadow-md transition-all disabled:opacity-60 cursor-pointer"
                title="Tarik qty live sekarang lalu bandingkan dengan Base Data Qty aktif (mis. setiap Senin pagi)"
              >
                {dispatching || isWorkerRunning ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Zap className="w-4 h-4" />
                )}
                {isWorkerRunning
                  ? `Berjalan (${liveStatus?.percent || 0}%)...`
                  : "Tarik Data Mingguan"}
              </button>

              <button
                type="button"
                onClick={() => setConfirmResetBase(true)}
                disabled={dispatching || selfHealing || isWorkerRunning}
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border border-amber-400/35 text-xs font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
                title="Kunci qty live sekarang sebagai Base Data baru (mulai minggu baru dari 0)"
              >
                <BookmarkCheck className="w-4 h-4" />
                <span>Set Base Baru</span>
              </button>

              <button
                type="button"
                onClick={() => handleSelfHeal(false)}
                disabled={selfHealing}
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border border-cyan-400/35 text-xs font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
                title="Self-Heal: batalkan antrean nyangkut, perbarui sesi login Server luqman.org, dan tarik ulang secara bersih"
              >
                {selfHealing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Wrench className="w-4 h-4" />}
                <span className="hidden sm:inline">Self-Heal</span>
              </button>

              <button
                type="button"
                onClick={() => fetchSummary(false)}
                className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white transition-colors cursor-pointer"
                title="Muat ulang"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
              </button>

              <button
                type="button"
                onClick={handleExportCsv}
                disabled={!canExportCsv}
                className="flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer"
                title={detailTab === "skus" ? "Unduh CSV Detail SKU SUKO" : "Unduh CSV Artikel SUKO"}
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">CSV</span>
              </button>
            </div>
          </div>

          {/* Banner Status Base Data Mingguan + Indikator Akuntansi Seimbang */}
          {kpis && (
            <div
              className={`mt-4 rounded-xl p-3 border flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs ${
                kpis.isBaseStage
                  ? "bg-amber-500/15 border-amber-400/40 text-amber-100"
                  : "bg-emerald-500/15 border-emerald-400/40 text-emerald-100"
              }`}
            >
              <div className="flex items-center gap-2.5">
                <CalendarRange className="w-4 h-4 shrink-0" />
                <div>
                  <span className="font-black">
                    Base Data Qty Aktif: {formatWibDateTime(kpis.baseCapturedAt)}
                  </span>
                  <span className="mx-2 opacity-60">|</span>
                  {kpis.isBaseStage ? (
                    <span>
                      Status: <strong>Titik Nol (Base Terkunci + Backup — {formatNumber(kpis.totalBaseStock)} pcs di 5 divisi)</strong>. Klik <strong>Tarik Data Mingguan</strong> di Senin pagi untuk melihat pergerakan &amp; Top 10!
                    </span>
                  ) : (
                    <span>
                      Dibandingkan dengan Tarikan Live: <strong>{formatWibDateTime(kpis.lastComparedAt)}</strong> ({kpis.compareRunsCount}× tarikan).
                    </span>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {activeDivStats?.isBalanced && (
                  <span className="px-2 py-0.5 rounded-md bg-emerald-400/20 border border-emerald-300/35 text-emerald-200 text-[10px] font-black flex items-center gap-1">
                    <ShieldCheck className="w-3.5 h-3.5" />
                    Akuntansi Seimbang
                  </span>
                )}
                <span className="text-[11px] font-mono text-white/80 flex items-center gap-1">
                  <Clock className="w-3.5 h-3.5" />
                  Base: {kpis.baseDateWib}
                </span>
              </div>
            </div>
          )}

          {/* Live Progress Bar 50 Worker + Anti-Stuck Recovery */}
          {isWorkerRunning && liveStatus && (
            <div className="mt-3 bg-slate-900/80 rounded-xl p-3 border border-emerald-400/40">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-1.5">
                <span className="font-bold text-emerald-300 flex items-center gap-2">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  {liveStatus.stageLabel || "50 Worker sedang menelusuri SKU SUKO di Server luqman.org..."}
                </span>
                <div className="flex items-center gap-2">
                  <span className="font-mono font-bold text-slate-200">
                    {formatNumber(liveStatus.checkedSkus)} / {formatNumber(liveStatus.totalSkus)} SKU
                    {liveStatus.speedPerSec ? ` • ${liveStatus.speedPerSec} SKU/dtk` : ""}
                  </span>
                  {liveAgeSec > 75 && (
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelfHeal(Boolean(liveStatus.setBase))}
                        disabled={selfHealing}
                        className="px-2.5 py-1 rounded-lg bg-cyan-500/25 hover:bg-cyan-500/40 border border-cyan-400/40 text-cyan-200 text-[11px] font-black flex items-center gap-1 cursor-pointer"
                      >
                        <Wrench className="w-3 h-3" />
                        Restart Self-Heal
                      </button>
                      <button
                        type="button"
                        onClick={handleUnlockQueue}
                        disabled={selfHealing}
                        className="px-2 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                        title="Buka kunci antrean jika runner dibatalkan manual"
                      >
                        <Unlock className="w-3 h-3" />
                        Reset
                      </button>
                    </div>
                  )}
                </div>
              </div>
              <div className="w-full h-2 bg-slate-700 rounded-full overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all duration-500"
                  style={{ width: `${Math.min(100, Math.max(4, liveStatus.percent || 4))}%` }}
                />
              </div>
            </div>
          )}

          {/* Banner Peringatan Proteksi Integritas & 1-Click Self-Heal */}
          {!isWorkerRunning && showLiveErrorBanner && liveStatus && (
            <div className="mt-3 bg-amber-950/75 rounded-xl p-3 border border-amber-400/50 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
              <div className="flex items-start gap-2.5 text-amber-100">
                <AlertTriangle className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
                <div>
                  <p className="font-black text-amber-200">Proteksi Base Data &amp; Auto-Guard Aktif</p>
                  <p className="text-[11px] text-amber-100/90 mt-0.5">{liveStatus.stageLabel}</p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelfHeal(Boolean(liveStatus.setBase))}
                  disabled={selfHealing}
                  className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  {selfHealing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                  Self-Heal &amp; Coba Lagi
                </button>
                <button
                  type="button"
                  onClick={() => setDismissedErrorAt(liveStatus.updatedAt || "dismissed")}
                  className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-white/80 font-bold text-[11px] cursor-pointer"
                >
                  Tutup
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Loading / Error / Empty */}
        {loading ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-14 flex flex-col items-center gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-indigo-600" />
            <p className="text-sm font-bold text-slate-600">Memuat Base Data &amp; Pergerakan Mingguan SUKO...</p>
          </div>
        ) : error ? (
          <div className="bg-rose-50 border border-rose-200 rounded-2xl p-6 flex flex-col items-center gap-3 text-center">
            <p className="text-rose-700 font-bold text-sm">{error}</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => fetchSummary(false)}
                className="px-4 py-2 rounded-xl bg-white border border-rose-200 text-rose-700 text-xs font-bold hover:bg-rose-100 cursor-pointer"
              >
                Muat Ulang
              </button>
              <button
                type="button"
                onClick={() => handleSelfHeal(false)}
                disabled={selfHealing}
                className="px-4 py-2 rounded-xl bg-rose-600 text-white text-xs font-black hover:bg-rose-700 flex items-center gap-1.5 cursor-pointer"
              >
                <Wrench className="w-3.5 h-3.5" />
                Jalankan Self-Heal
              </button>
            </div>
          </div>
        ) : !summary ? (
          <div className="bg-white rounded-2xl border border-slate-200 p-10 text-center flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
              <Cpu className="w-7 h-7" />
            </div>
            <h2 className="font-black text-slate-800 text-base">Belum Ada Base Data Mingguan SUKO</h2>
            <p className="text-xs text-slate-500 max-w-md">
              Klik <strong>Set Base Baru</strong> untuk menarik &amp; mengunci Base Data Qty seluruh SKU SUKO saat ini, lalu klik <strong>Tarik Data Mingguan</strong> pada Senin pagi untuk melihat Top 10 pergerakan stok!
            </p>
          </div>
        ) : (
          <>
            {/* 5 KPI Cards Khusus SUKO */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-2.5 sm:gap-3">
              <div className="bg-white rounded-2xl p-3.5 border border-slate-200 shadow-2xs">
                <div className="flex items-center justify-between text-slate-500 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Cakupan SUKO</span>
                  <Layers className="w-4 h-4 text-indigo-500" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.totalArticles)} <span className="text-xs font-bold text-slate-500">Art</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  {formatNumber(activeDivStats?.totalSkus)} SKU • Total SUKO {formatNumber(kpis?.totalSukoSkus)} SKU
                </p>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-amber-200/80 shadow-2xs">
                <div className="flex items-center justify-between text-amber-700 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Base Data Qty</span>
                  <BookmarkCheck className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.baseStock)} <span className="text-xs font-bold text-slate-500">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                  Stok sekarang: <strong>{formatNumber(activeDivStats?.currentStock)} pcs</strong>
                </p>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-rose-200/80 shadow-2xs">
                <div className="flex items-center justify-between text-rose-600 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Keluar (Minggu Ini)</span>
                  <TrendingDown className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-rose-600 tabular-nums">
                  -{formatNumber(activeDivStats?.weekOut)} <span className="text-xs font-bold">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {kpis?.isBaseStage ? "Menunggu tarikan Senin pagi" : `Sejak Base ${kpis?.baseDateWib}`}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-3.5 border border-emerald-200/80 shadow-2xs">
                <div className="flex items-center justify-between text-emerald-600 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">Masuk (Minggu Ini)</span>
                  <TrendingUp className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-emerald-600 tabular-nums">
                  +{formatNumber(activeDivStats?.weekIn)} <span className="text-xs font-bold">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Restock / New Arrival tengah minggu
                </p>
              </div>

              <div className="col-span-2 lg:col-span-1 bg-gradient-to-br from-indigo-50 to-white rounded-2xl p-3.5 border border-indigo-200 shadow-2xs">
                <div className="flex items-center justify-between text-indigo-700 mb-1">
                  <span className="text-[10px] font-black uppercase tracking-wider">50 Worker SUKO</span>
                  <Cpu className="w-4 h-4" />
                </div>
                <p className="text-xl sm:text-2xl font-black text-indigo-950 tabular-nums">
                  {telemetry?.pingedSkus > 0 ? `${telemetry.coveragePct}%` : "Siap"}
                </p>
                <p className="text-[11px] text-slate-600 mt-0.5 tabular-nums">
                  {telemetry?.pingedSkus > 0
                    ? `${formatNumber(telemetry.pingedSkus)} SKU • ${telemetry.speedSkusPerSec} SKU/dtk (${telemetry.elapsedSec}d)`
                    : "50 worker paralel siap pakai"}
                </p>
              </div>
            </div>

            {/* Selector 5 Divisi SUKO */}
            <div className="bg-white rounded-2xl border border-slate-200 p-3.5 shadow-2xs flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Boxes className="w-4 h-4 text-indigo-600" />
                  <h2 className="text-xs font-black text-slate-800 uppercase tracking-wider">
                    5 Divisi Target SUKO (0% Artikel Terbelah • Base • Keluar • Masuk)
                  </h2>
                </div>
                <span className="text-[11px] font-semibold text-slate-400">
                  Klik divisi untuk fokus Top 10 &amp; tabel
                </span>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
                {DIVISION_TABS.map((tab) => {
                  const isActive = selectedDivision === tab.key;
                  const dRow = tab.key === "ALL" ? null : divisions.find((x) => x.division === tab.key);
                  const arts = tab.key === "ALL" ? kpis?.fiveDivisionsArticles : dRow?.totalArticles || 0;
                  const skus = tab.key === "ALL" ? kpis?.fiveDivisionsSkus : dRow?.totalSkus || 0;
                  const outV = tab.key === "ALL" ? kpis?.weekOut || 0 : dRow?.weekOut || 0;
                  const inV = tab.key === "ALL" ? kpis?.weekIn || 0 : dRow?.weekIn || 0;
                  const stk = tab.key === "ALL" ? kpis?.totalCurrentStock || 0 : dRow?.currentStock || 0;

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
                        <span className={isActive ? "text-white/90" : "text-slate-700"}>{formatNumber(stk)}</span>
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
                      Top 10 — {activeDivStats?.label || "Semua 5 Divisi SUKO"}
                    </h2>
                    <p className="text-[11px] text-slate-500">
                      {kpis?.isBaseStage
                        ? `Base Data Qty dikunci (${kpis.baseDateWib}) — Top 10 Pergerakan Keluar/Masuk otomatis terisi saat tarikan Senin pagi.`
                        : `Perbandingan Base ${kpis?.baseDateWib} → Live ${formatWibDateTime(kpis?.lastComparedAt)}`}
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
                    {kpis?.isBaseStage
                      ? `Base Data Qty SUKO sudah terkunci rapi (${formatNumber(activeDivStats?.baseStock)} pcs)!`
                      : `Belum ada data pada kategori ini untuk ${activeDivStats?.label}.`}
                  </p>
                  <p className="text-xs text-slate-500 max-w-md">
                    {kpis?.isBaseStage
                      ? "Nanti di hari Senin pagi, cukup klik tombol Tarik Data Mingguan di atas — sistem 50 worker langsung menghitung selisih keluar/masuk dan mengisi Top 10 ini secara otomatis."
                      : "Lihat tab Top 10 Stok Terbanyak atau Top 10 Kritis untuk memantau posisi stok saat ini."}
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                  {activeTop10List.map((item, idx) => {
                    const rank = item.rank || idx + 1;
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
                        <div
                          className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${rankColor}`}
                        >
                          #{rank}
                        </div>

                        <SafeProductThumb
                          src={item.imageUrl}
                          alt={item.description}
                          sizeClass="w-12 h-14"
                          iconClass="w-5 h-5 text-slate-400"
                        />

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
                            {item.isNewArrival && (
                              <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200 flex items-center gap-0.5">
                                <Sparkles className="w-2.5 h-2.5" />
                                BARU
                              </span>
                            )}
                            {item.isBulkPullback && (
                              <span
                                className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200"
                                title="Habis serentak dari stok besar — indikasi tarik/retur gudang"
                              >
                                ⚠️ Indikasi Pullback
                              </span>
                            )}
                          </div>
                          <p className="text-xs font-bold text-slate-800 truncate mt-1" title={item.description}>
                            {item.description}
                          </p>
                          <div className="flex flex-wrap items-center gap-2 mt-1 text-[11px] text-slate-500">
                            <span>
                              Base <strong className="text-slate-700">{formatNumber(item.baseStock)}</strong> → Live{" "}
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

                        <div className="flex flex-col items-end shrink-0 gap-1">
                          {top10Tab === "top10Out" && (
                            <span className="px-2.5 py-1 rounded-lg bg-rose-100 text-rose-700 font-black text-sm tabular-nums">
                              -{formatNumber(item.weekOut)}
                            </span>
                          )}
                          {top10Tab === "top10In" && (
                            <span className="px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-700 font-black text-sm tabular-nums">
                              +{formatNumber(item.weekIn)}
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
                          {(item.weekOut > 0 || item.weekIn > 0) && top10Tab !== "top10Out" && top10Tab !== "top10In" && (
                            <span className="text-[10px] font-bold text-slate-500 tabular-nums">
                              -{formatNumber(item.weekOut)} / +{formatNumber(item.weekIn)}
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tabel Detail Artikel, Varian SKU, & Arsip Mingguan */}
            <div className="bg-white rounded-2xl border border-slate-200 shadow-2xs overflow-hidden">
              <div className="p-3.5 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailTab("articles")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "articles" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Artikel SUKO ({formatNumber(filteredArticles.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("skus")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "skus" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Detail SKU ({formatNumber(filteredSkus.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("archive")}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "archive" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Arsip Mingguan ({weeklyArchive.length})
                  </button>
                </div>

                {detailTab !== "archive" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 sm:w-64">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Cari artikel, SKU, warna, nama..."
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                      />
                    </div>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as any)}
                      className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    >
                      <option value="all">Semua Status</option>
                      <option value="out">Ada Keluar (-)</option>
                      <option value="in">Ada Masuk (+)</option>
                      <option value="new">New Arrival Tengah Minggu</option>
                      <option value="critical">Stok Kritis</option>
                      <option value="empty">Stok Habis (0)</option>
                    </select>
                  </div>
                )}
              </div>

              {detailTab === "archive" ? (
                <div className="p-4">
                  {weeklyArchive.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-8">
                      Belum ada arsip minggu sebelumnya. Arsip otomatis tersimpan setiap kali Anda menekan <strong>Set Base Baru</strong> setelah perbandingan mingguan selesai.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {weeklyArchive.map((arc: any, idx: number) => (
                        <div key={idx} className="p-3.5 rounded-xl border border-slate-200 bg-slate-50">
                          <div className="flex items-center justify-between text-xs font-black text-slate-800">
                            <span>Periode: {arc.baseDateWib} → {arc.comparedDateWib}</span>
                            <span className="text-rose-600">-{formatNumber(arc.weekOut)} pcs</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1">
                            Base {formatNumber(arc.totalBaseStock)} pcs → Akhir {formatNumber(arc.totalCurrentStock)} pcs • Masuk +{formatNumber(arc.weekIn)} pcs
                          </p>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="bg-slate-50 text-[10px] font-black uppercase tracking-wider text-slate-500 border-b border-slate-200">
                          <th className="py-2.5 px-3">Produk SUKO</th>
                          <th className="py-2.5 px-3">Divisi</th>
                          {detailTab === "skus" && <th className="py-2.5 px-3">Warna / Size</th>}
                          <th className="py-2.5 px-3 text-right">Base Qty</th>
                          <th className="py-2.5 px-3 text-right">Live Qty</th>
                          <th className="py-2.5 px-3 text-right">Keluar (-)</th>
                          <th className="py-2.5 px-3 text-right">Masuk (+)</th>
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
                          pagedList.map((row: any, i: number) => (
                            <tr key={`${row.sku}-${row.article}-${i}`} className="hover:bg-slate-50/80">
                              <td className="py-2.5 px-3">
                                <div className="flex items-center gap-2.5">
                                  <SafeProductThumb
                                    src={row.imageUrl}
                                    alt={row.description}
                                    sizeClass="w-9 h-10"
                                    iconClass="w-4 h-4 text-slate-300"
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="font-bold text-slate-800 truncate max-w-[220px] sm:max-w-sm">
                                        {row.description}
                                      </p>
                                      {row.isNewArrival && (
                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800 border border-emerald-200">
                                          BARU
                                        </span>
                                      )}
                                      {row.isBulkPullback && (
                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-200">
                                          ⚠️ Pullback
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-[10px] font-mono text-slate-500">
                                      ART: <strong>{row.article}</strong> • SKU: {row.sku}
                                      {detailTab === "articles" && row.variantCount ? ` • ${row.variantCount} varian` : ""}
                                      {row.minusVariantCount > 0 ? ` • ${row.minusVariantCount} minus POS` : ""}
                                      {detailTab === "skus" && typeof row.rawCurrentStock === "number" && row.rawCurrentStock < 0
                                        ? ` • POS: ${row.rawCurrentStock}`
                                        : ""}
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
                                {formatNumber(row.baseStock)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-black tabular-nums">
                                <span className={row.currentStock <= 0 ? "text-rose-600" : row.currentStock <= 5 ? "text-amber-600" : "text-slate-900"}>
                                  {formatNumber(row.currentStock)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-black tabular-nums">
                                {row.weekOut > 0 ? (
                                  <span className="px-2 py-0.5 rounded bg-rose-100 text-rose-700">-{formatNumber(row.weekOut)}</span>
                                ) : (
                                  <span className="text-slate-300">0</span>
                                )}
                              </td>
                              <td className="py-2.5 px-3 text-right font-black tabular-nums">
                                {row.weekIn > 0 ? (
                                  <span className="px-2 py-0.5 rounded bg-emerald-100 text-emerald-700">+{formatNumber(row.weekIn)}</span>
                                ) : (
                                  <span className="text-slate-300">0</span>
                                )}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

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
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
