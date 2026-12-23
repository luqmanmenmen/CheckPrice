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
  LayoutGrid,
  Maximize2,
  X,
  Eye,
  ChevronRight,
  Tag,
  BadgePercent,
  Columns2,
  ExternalLink,
  Barcode,
  Hash,
  FileText,
} from "lucide-react";
import { exportSukoTop10NormalPricePdf, PdfDivisionSectionInput } from "@/lib/sukoTop10Pdf";

type DivisionKey = "ALL" | "MEN_CASUAL" | "LADIES_CASUAL" | "KIDS_BOY" | "KIDS_GIRL" | "SUKO_GO";
type ConcreteDivisionKey = Exclude<DivisionKey, "ALL">;
type Top10TabKey = "top10Out" | "top10HighestStock" | "top10Critical" | "top10In";
type PriceSegmentMode = "SPLIT" | "NORMAL" | "PROMO";
type Top10LevelMode = "ARTICLE" | "SKU";
type Top10MetricMode = "AMOUNT" | "QTY";

function resolveEffectiveUnitPrice(item: {
  isPromo?: boolean;
  hargaNormal?: number | null;
  hargaPromo?: number | null;
  effectivePrice?: number | null;
}): number {
  const eff = Number(item.effectivePrice || 0);
  if (eff > 0) return eff;
  const hn = Number(item.hargaNormal || 0);
  const hp = Number(item.hargaPromo || 0);
  if (isPromoPriceItem(item) && hp > 0 && (hn <= 0 || hp < hn)) return hp;
  return hn > 0 ? hn : 0;
}

function getItemAmount(
  item: {
    weekOut: number;
    weekIn: number;
    currentStock: number;
    baseStock?: number;
    hargaNormal?: number | null;
    hargaPromo?: number | null;
    effectivePrice?: number | null;
    isPromo?: boolean;
    weekOutAmount?: number;
    weekInAmount?: number;
    currentStockAmount?: number;
  },
  field: "out" | "in" | "stock"
): number {
  if (field === "out" && typeof item.weekOutAmount === "number") return item.weekOutAmount;
  if (field === "in" && typeof item.weekInAmount === "number") return item.weekInAmount;
  if (field === "stock" && typeof item.currentStockAmount === "number") return item.currentStockAmount;
  const unitPrice = resolveEffectiveUnitPrice(item);
  const qty = field === "out" ? item.weekOut : field === "in" ? item.weekIn : item.currentStock;
  return Math.max(0, Number(qty || 0)) * unitPrice;
}

function buildSaAppProductUrl(skuOrBarcode?: string | null): string {
  const clean = String(skuOrBarcode || "").trim();
  return clean ? `/?q=${encodeURIComponent(clean)}` : "/";
}

function buildRankedTop10Skus(
  skuList: SkuMovementItem[],
  tab: Top10TabKey,
  metric: Top10MetricMode = "AMOUNT"
): (SkuMovementItem & { rank: number })[] {
  const useAmount = metric === "AMOUNT";
  let list: SkuMovementItem[] = [];
  if (tab === "top10Out") {
    list = skuList
      .filter((s) => s.weekOut > 0)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "out") - getItemAmount(a, "out") ||
            b.weekOut - a.weekOut ||
            getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            a.sku.localeCompare(b.sku)
          : b.weekOut - a.weekOut || b.currentStock - a.currentStock || a.sku.localeCompare(b.sku)
      );
  } else if (tab === "top10In") {
    list = skuList
      .filter((s) => s.weekIn > 0)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "in") - getItemAmount(a, "in") ||
            b.weekIn - a.weekIn ||
            getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            a.sku.localeCompare(b.sku)
          : b.weekIn - a.weekIn || b.currentStock - a.currentStock || a.sku.localeCompare(b.sku)
      );
  } else if (tab === "top10Critical") {
    list = skuList
      .filter((s) => s.currentStock >= 1 && s.currentStock <= 5)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "out") - getItemAmount(a, "out") ||
            getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            a.currentStock - b.currentStock ||
            a.sku.localeCompare(b.sku)
          : b.weekOut - a.weekOut || a.currentStock - b.currentStock || a.sku.localeCompare(b.sku)
      );
  } else {
    list = skuList
      .filter((s) => s.currentStock > 0)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            getItemAmount(b, "out") - getItemAmount(a, "out") ||
            b.currentStock - a.currentStock ||
            a.sku.localeCompare(b.sku)
          : b.currentStock - a.currentStock || b.weekOut - a.weekOut || a.sku.localeCompare(b.sku)
      );
  }
  return list.slice(0, 10).map((item, idx) => ({ ...item, rank: idx + 1 }));
}

function isPromoPriceItem(item: {
  isPromo?: boolean;
  hargaNormal?: number | null;
  hargaPromo?: number | null;
  diskon?: string | null;
}): boolean {
  if (typeof item.isPromo === "boolean") return item.isPromo;
  const hp = Number(item.hargaPromo || 0);
  const hn = Number(item.hargaNormal || 0);
  if (hp > 0 && (hn <= 0 || hp < hn)) return true;
  const dsk = String(item.diskon || "").trim().toLowerCase();
  if (dsk && !["-", "0", "0%", "normal", "none", "null", "n/a"].includes(dsk)) return true;
  return false;
}

function buildRankedTop10(
  artList: ArticleMovementItem[],
  tab: Top10TabKey,
  metric: Top10MetricMode = "AMOUNT"
): ArticleMovementItem[] {
  const useAmount = metric === "AMOUNT";
  let list: ArticleMovementItem[] = [];
  if (tab === "top10Out") {
    list = artList
      .filter((a) => a.weekOut > 0)
      .sort((a, b) => {
        const pa = a.isBulkPullback ? 1 : 0;
        const pb = b.isBulkPullback ? 1 : 0;
        if (pa !== pb) return pa - pb;
        if (useAmount) {
          const diffAmt = getItemAmount(b, "out") - getItemAmount(a, "out");
          if (diffAmt !== 0) return diffAmt;
          if (b.weekOut !== a.weekOut) return b.weekOut - a.weekOut;
          const diffCurAmt = getItemAmount(b, "stock") - getItemAmount(a, "stock");
          if (diffCurAmt !== 0) return diffCurAmt;
          return a.article.localeCompare(b.article);
        }
        if (b.weekOut !== a.weekOut) return b.weekOut - a.weekOut;
        if (b.movedVariantCount !== a.movedVariantCount) return b.movedVariantCount - a.movedVariantCount;
        if (b.currentStock !== a.currentStock) return b.currentStock - a.currentStock;
        return a.article.localeCompare(b.article);
      });
  } else if (tab === "top10In") {
    list = artList
      .filter((a) => a.weekIn > 0)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "in") - getItemAmount(a, "in") ||
            b.weekIn - a.weekIn ||
            getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            a.article.localeCompare(b.article)
          : b.weekIn - a.weekIn || b.currentStock - a.currentStock || a.article.localeCompare(b.article)
      );
  } else if (tab === "top10Critical") {
    list = artList
      .filter((a) => a.currentStock >= 1 && a.currentStock <= 10)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "out") - getItemAmount(a, "out") ||
            getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            a.currentStock - b.currentStock ||
            a.article.localeCompare(b.article)
          : b.weekOut - a.weekOut ||
            a.currentStock - b.currentStock ||
            b.variantCount - a.variantCount ||
            a.article.localeCompare(b.article)
      );
  } else {
    list = artList
      .filter((a) => a.currentStock > 0)
      .sort((a, b) =>
        useAmount
          ? getItemAmount(b, "stock") - getItemAmount(a, "stock") ||
            getItemAmount(b, "out") - getItemAmount(a, "out") ||
            b.currentStock - a.currentStock ||
            a.article.localeCompare(b.article)
          : b.currentStock - a.currentStock || b.weekOut - a.weekOut || a.article.localeCompare(b.article)
      );
  }
  return list.slice(0, 10).map((item, idx) => ({ ...item, rank: idx + 1 }));
}

interface ArticleMovementItem {
  rank?: number;
  article: string;
  sku: string;
  barcode?: string | null;
  description: string;
  division: string;
  divisionLabel: string;
  dept: string;
  imageUrl?: string | null;
  hargaNormal: number;
  hargaPromo?: number | null;
  diskon?: string | null;
  isPromo?: boolean;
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
  baseStockAmount?: number;
  currentStockAmount?: number;
  weekOutAmount?: number;
  weekInAmount?: number;
  effectivePrice?: number;
  netChange: number;
  movedVariantCount: number;
}

interface SkuMovementItem {
  rank?: number;
  sku: string;
  barcode?: string | null;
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
  baseStockAmount?: number;
  currentStockAmount?: number;
  weekOutAmount?: number;
  weekInAmount?: number;
  effectivePrice?: number;
  netChange: number;
  isNewArrival?: boolean;
  isPromo?: boolean;
  hargaNormal: number;
  hargaPromo?: number | null;
  diskon?: string | null;
  imageUrl?: string | null;
}

interface DivisionSummary {
  division: ConcreteDivisionKey;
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

interface DivisionTheme {
  key: ConcreteDivisionKey;
  label: string;
  subtitle: string;
  headerBg: string;
  pillClass: string;
  barClass: string;
  ringClass: string;
  softBg: string;
}

const DIVISION_CONFIGS: DivisionTheme[] = [
  {
    key: "MEN_CASUAL",
    label: "Men Casual",
    subtitle: "Koleksi Pria Casual & Workwear",
    headerBg: "from-blue-600 to-indigo-700",
    pillClass: "bg-blue-50 text-blue-700 border-blue-200",
    barClass: "bg-blue-600",
    ringClass: "ring-blue-500/30 border-blue-400",
    softBg: "bg-blue-50/60",
  },
  {
    key: "LADIES_CASUAL",
    label: "Ladies Casual",
    subtitle: "Koleksi Wanita Casual, Blouse & Dress",
    headerBg: "from-rose-500 to-pink-600",
    pillClass: "bg-rose-50 text-rose-700 border-rose-200",
    barClass: "bg-rose-500",
    ringClass: "ring-rose-500/30 border-rose-400",
    softBg: "bg-rose-50/60",
  },
  {
    key: "KIDS_BOY",
    label: "Kids Boy",
    subtitle: "Koleksi Anak Laki-Laki (SUKO Boys)",
    headerBg: "from-amber-500 to-orange-600",
    pillClass: "bg-amber-50 text-amber-800 border-amber-200",
    barClass: "bg-amber-500",
    ringClass: "ring-amber-500/30 border-amber-400",
    softBg: "bg-amber-50/60",
  },
  {
    key: "KIDS_GIRL",
    label: "Kids Girl",
    subtitle: "Koleksi Anak Perempuan (SUKO Girls)",
    headerBg: "from-fuchsia-500 to-purple-600",
    pillClass: "bg-fuchsia-50 text-fuchsia-700 border-fuchsia-200",
    barClass: "bg-fuchsia-500",
    ringClass: "ring-fuchsia-500/30 border-fuchsia-400",
    softBg: "bg-fuchsia-50/60",
  },
  {
    key: "SUKO_GO",
    label: "SUKO GO",
    subtitle: "Koleksi Activewear & Sports SUKO",
    headerBg: "from-emerald-600 to-teal-700",
    pillClass: "bg-emerald-50 text-emerald-700 border-emerald-200",
    barClass: "bg-emerald-600",
    ringClass: "ring-emerald-500/30 border-emerald-400",
    softBg: "bg-emerald-50/60",
  },
];

const DIVISION_THEME_MAP: Record<string, DivisionTheme> = Object.fromEntries(
  DIVISION_CONFIGS.map((d) => [d.key, d])
);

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
  "FREE SIZE": 20,
};

function sortSizeToken(a: string, b: string) {
  const oa = SIZE_ORDER[a.toUpperCase()] ?? 99;
  const ob = SIZE_ORDER[b.toUpperCase()] ?? 99;
  if (oa !== ob) return oa - ob;
  return a.localeCompare(b, "id-ID", { numeric: true });
}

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

function toHighResPhotoUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    if (u.searchParams.has("width")) {
      u.searchParams.set("width", "1400");
      return u.toString();
    }
    if (u.searchParams.has("w")) {
      u.searchParams.set("w", "1400");
      return u.toString();
    }
  } catch {
    // non-absolute or relative URL
  }
  return rawUrl;
}

function SafeProductThumb({
  src,
  alt,
  sizeClass,
  iconClass = "w-4 h-4 text-slate-300",
  onPreview,
}: {
  src?: string | null;
  alt: string;
  sizeClass: string;
  iconClass?: string;
  onPreview?: (cleanSrc: string) => void;
}) {
  const cleanSrc = useMemo(() => normalizeThumbUrl(src), [src]);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setFailed(false);
  }, [cleanSrc]);

  const canZoom = Boolean(cleanSrc && !failed && onPreview);

  return (
    <div
      role={canZoom ? "button" : undefined}
      tabIndex={canZoom ? 0 : undefined}
      title={canZoom ? "Klik untuk lihat foto penuh" : undefined}
      onClick={
        canZoom
          ? (e) => {
              e.preventDefault();
              e.stopPropagation();
              onPreview!(cleanSrc!);
            }
          : undefined
      }
      onKeyDown={
        canZoom
          ? (e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                onPreview!(cleanSrc!);
              }
            }
          : undefined
      }
      className={`${sizeClass} relative rounded-xl bg-slate-100 border border-slate-200/80 overflow-hidden shrink-0 flex items-center justify-center ${
        canZoom ? "cursor-zoom-in group/thumb hover:ring-2 hover:ring-[#0E4DA4]/60 transition-all" : ""
      }`}
    >
      {cleanSrc && !failed ? (
        <>
          <img
            src={cleanSrc}
            alt={alt}
            className={`w-full h-full object-cover object-top ${
              canZoom ? "transition-transform duration-200 group-hover/thumb:scale-105" : ""
            }`}
            loading="lazy"
            referrerPolicy="no-referrer"
            onError={() => setFailed(true)}
          />
          {canZoom && (
            <span className="pointer-events-none absolute bottom-0.5 right-0.5 w-4 h-4 rounded-md bg-slate-900/70 text-white flex items-center justify-center opacity-0 group-hover/thumb:opacity-100 transition-opacity">
              <Maximize2 className="w-2.5 h-2.5" />
            </span>
          )}
        </>
      ) : (
        <Package className={iconClass} />
      )}
    </div>
  );
}

export default function PergerakanStokDashboardPage() {
  const [summary, setSummary] = useState<any>(null);
  const [liveStatus, setLiveStatus] = useState<LiveStatus | null>(null);
  const [dismissedErrorAt, setDismissedErrorAt] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [dispatching, setDispatching] = useState(false);
  const [selfHealing, setSelfHealing] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);
  const [confirmResetBase, setConfirmResetBase] = useState(false);
  const [inspectedArticle, setInspectedArticle] = useState<ArticleMovementItem | null>(null);
  const [lightboxPhoto, setLightboxPhoto] = useState<{
    src: string;
    title: string;
    subtitle?: string;
    sku?: string;
    barcode?: string | null;
    priceText?: string;
  } | null>(null);
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  useEffect(() => {
    if (!lightboxPhoto) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setLightboxPhoto(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [lightboxPhoto]);

  // Mode Papan Top 10: "board" menampilkan semua divisi berdampingan (Men, Ladies, Boy, Girl, SUKO GO)
  const [boardLayout, setBoardLayout] = useState<"multi-board" | "single-focus">("multi-board");
  const [selectedDivision, setSelectedDivision] = useState<DivisionKey>("ALL");
  const [top10Tab, setTop10Tab] = useState<Top10TabKey>("top10Out");
  const [top10Level, setTop10Level] = useState<Top10LevelMode>("ARTICLE");
  const [top10Metric, setTop10Metric] = useState<Top10MetricMode>("AMOUNT");
  const [priceSegment, setPriceSegment] = useState<PriceSegmentMode>("SPLIT");
  const [tablePriceFilter, setTablePriceFilter] = useState<"all" | "normal" | "promo">("all");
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
        setError(data.error || "Gagal memuat Dashboard Pergerakan Stok SUKO");
      } else {
        setError("");
        setSummary(data.empty ? null : data.summary);
        setLiveStatus(data.liveStatus || null);

        const isBaseNow = Boolean(data.summary?.kpis?.isBaseStage);
        if (!didInitTabRef.current && data.summary) {
          didInitTabRef.current = true;
          prevWasBaseStageRef.current = isBaseNow;
          setTop10Tab(isBaseNow ? "top10HighestStock" : "top10Out");
        } else if (prevWasBaseStageRef.current === true && !isBaseNow) {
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
                ? "Base Data Qty SUKO hari ini berhasil dikunci!"
                : "Tarikan live SUKO selesai & seluruh Papan Top 10 diperbarui!",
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
            ? `Menyalakan ${workerCount} Worker SUKO untuk mengunci Base Data Qty baru!`
            : `Menyalakan ${workerCount} Worker SUKO untuk tarik data & hitung Top 10 per divisi!`,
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

  const handleSwitchPromoSession = async (targetSession: "prev" | "current") => {
    if (dispatching) return;
    setDispatching(true);
    try {
      const res = await fetch("/api/admin/stock-movement", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "switch-promo-session",
          promoSession: targetSession,
          rebuildOnly: true,
          mode: pingMode,
          workers: workerCount,
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setLiveStatus(data.liveStatus || null);
        showToast(
          data.message ||
            (targetSession === "prev"
              ? "Memproses ulang Top 10 menggunakan harga Sesi Week Kemarin..."
              : "Memproses ulang Top 10 menggunakan harga Promo Hari Ini..."),
          "success"
        );
      } else {
        showToast(data.error || "Gagal mengganti acuan sesi promo.", "error");
      }
    } catch {
      showToast("Koneksi gagal saat mengganti sesi promo.", "error");
    } finally {
      setDispatching(false);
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

  // Seluruh SKU terhidrasi untuk pencarian & modal validasi per-warna/size
  const allHydratedSkus: SkuMovementItem[] = useMemo(() => {
    const raw: any[] = summary?.skuMovements || [];
    const divLabelMap: Record<string, string> = {
      MEN_CASUAL: "Men Casual",
      LADIES_CASUAL: "Ladies Casual",
      SUKO_GO: "SUKO GO",
      KIDS_GIRL: "Kids Girl",
      KIDS_BOY: "Kids Boy",
    };
    return raw.map((rawItem) => {
      const div = rawItem.division || "";
      const cur = Number(rawItem.currentStock || 0);
      const base = Number(rawItem.baseStock || 0);
      const wOut = Number(rawItem.weekOut || 0);
      const wIn = Number(rawItem.weekIn || 0);
      const parentArt = articleLookup.get(`${div}::${rawItem.article}`) || articleLookup.get(rawItem.article);
      return {
        sku: rawItem.sku,
        barcode: rawItem.barcode || parentArt?.barcode || null,
        article: rawItem.article,
        description: rawItem.description || parentArt?.description || rawItem.article || rawItem.sku,
        division: div,
        divisionLabel: rawItem.divisionLabel || parentArt?.divisionLabel || divLabelMap[div] || div,
        dept: rawItem.dept || parentArt?.dept || "SUKO",
        color: rawItem.color || "-",
        size: rawItem.size || "-",
        baseStock: base,
        currentStock: cur,
        rawCurrentStock: rawItem.rawCurrentStock,
        weekOut: wOut,
        weekIn: wIn,
        baseStockAmount: typeof rawItem.baseStockAmount === "number" ? rawItem.baseStockAmount : undefined,
        currentStockAmount: typeof rawItem.currentStockAmount === "number" ? rawItem.currentStockAmount : undefined,
        weekOutAmount: typeof rawItem.weekOutAmount === "number" ? rawItem.weekOutAmount : undefined,
        weekInAmount: typeof rawItem.weekInAmount === "number" ? rawItem.weekInAmount : undefined,
        effectivePrice: typeof rawItem.effectivePrice === "number" ? rawItem.effectivePrice : undefined,
        netChange: typeof rawItem.netChange === "number" ? rawItem.netChange : cur - base,
        isNewArrival: Boolean(rawItem.isNewArrival),
        isPromo: typeof rawItem.isPromo === "boolean" ? rawItem.isPromo : undefined,
        hargaNormal: typeof rawItem.hargaNormal === "number" && rawItem.hargaNormal > 0 ? rawItem.hargaNormal : parentArt?.hargaNormal || 0,
        hargaPromo:
          rawItem.isPromo === false
            ? null
            : rawItem.hargaPromo !== undefined
              ? rawItem.hargaPromo
              : parentArt?.hargaPromo ?? null,
        diskon:
          rawItem.isPromo === false
            ? null
            : rawItem.diskon !== undefined
              ? rawItem.diskon
              : parentArt?.diskon ?? null,
        imageUrl: rawItem.imageUrl || parentArt?.imageUrl || null,
      };
    });
  }, [summary, articleLookup]);

  // Rincian SKU per warna & size untuk modal bukti validitas saat item Top 10 diklik
  const inspectedVariantsByColor = useMemo(() => {
    if (!inspectedArticle) return [];
    const matching = allHydratedSkus.filter(
      (s) => s.article === inspectedArticle.article && s.division === inspectedArticle.division
    );
    const grouped = new Map<string, SkuMovementItem[]>();
    for (const s of matching) {
      const col = s.color || "DEFAULT";
      const list = grouped.get(col) || [];
      list.push(s);
      grouped.set(col, list);
    }
    return Array.from(grouped.entries())
      .map(([color, items]) => ({
        color,
        totalBase: items.reduce((acc, x) => acc + x.baseStock, 0),
        totalCurrent: items.reduce((acc, x) => acc + x.currentStock, 0),
        totalOut: items.reduce((acc, x) => acc + x.weekOut, 0),
        totalIn: items.reduce((acc, x) => acc + x.weekIn, 0),
        items: items.sort((a, b) => sortSizeToken(a.size, b.size)),
      }))
      .sort((a, b) => b.totalOut - a.totalOut || b.totalCurrent - a.totalCurrent || a.color.localeCompare(b.color));
  }, [inspectedArticle, allHydratedSkus]);

  // Ranking SKU paling banyak keluar / stok terbanyak di dalam modal artikel
  const inspectedTopSkus = useMemo(() => {
    if (!inspectedArticle) return [];
    const matching = allHydratedSkus.filter(
      (s) => s.article === inspectedArticle.article && s.division === inspectedArticle.division
    );
    return [...matching]
      .sort(
        (a, b) =>
          b.weekOut - a.weekOut ||
          b.currentStock - a.currentStock ||
          sortSizeToken(a.size, b.size)
      )
      .slice(0, 8);
  }, [inspectedArticle, allHydratedSkus]);

  // Pembagian Top 10 Per-SKU (Normal Price vs Produk Promo) per Divisi
  const segmentedTop10Skus = useMemo(() => {
    const divKeys: DivisionKey[] = [
      "ALL",
      "MEN_CASUAL",
      "LADIES_CASUAL",
      "KIDS_BOY",
      "KIDS_GIRL",
      "SUKO_GO",
    ];
    const normalByDiv: Record<string, (SkuMovementItem & { rank: number })[]> = {};
    const promoByDiv: Record<string, (SkuMovementItem & { rank: number })[]> = {};
    for (const dk of divKeys) {
      const sub = dk === "ALL" ? allHydratedSkus : allHydratedSkus.filter((s) => s.division === dk);
      normalByDiv[dk] = buildRankedTop10Skus(
        sub.filter((s) => !isPromoPriceItem(s)),
        top10Tab,
        top10Metric
      );
      promoByDiv[dk] = buildRankedTop10Skus(
        sub.filter((s) => isPromoPriceItem(s)),
        top10Tab,
        top10Metric
      );
    }
    return { normalByDiv, promoByDiv };
  }, [allHydratedSkus, top10Tab, top10Metric]);

  // Pembagian Top 10 Normal Price vs Top 10 Produk Promo per Divisi (pakai hasil Python jika ada, atau hitung identik dari summary.articles)
  const segmentedTop10 = useMemo(() => {
    const rawArts: ArticleMovementItem[] = summary?.articles || [];
    const divKeys: DivisionKey[] = [
      "ALL",
      "MEN_CASUAL",
      "LADIES_CASUAL",
      "KIDS_BOY",
      "KIDS_GIRL",
      "SUKO_GO",
    ];
    const normalByDiv: Record<string, ArticleMovementItem[]> = {};
    const promoByDiv: Record<string, ArticleMovementItem[]> = {};
    const countsByDiv: Record<
      string,
      {
        normalArticles: number;
        promoArticles: number;
        normalStock: number;
        promoStock: number;
        normalOut: number;
        promoOut: number;
        normalOutAmount: number;
        promoOutAmount: number;
        normalStockAmount: number;
        promoStockAmount: number;
      }
    > = {};

    for (const dk of divKeys) {
      const sub = dk === "ALL" ? rawArts : rawArts.filter((a) => a.division === dk);
      const normSub = sub.filter((a) => !isPromoPriceItem(a));
      const promSub = sub.filter((a) => isPromoPriceItem(a));

      countsByDiv[dk] = {
        normalArticles: normSub.length,
        promoArticles: promSub.length,
        normalStock: normSub.reduce((acc, x) => acc + Number(x.currentStock || 0), 0),
        promoStock: promSub.reduce((acc, x) => acc + Number(x.currentStock || 0), 0),
        normalOut: normSub.reduce((acc, x) => acc + Number(x.weekOut || 0), 0),
        promoOut: promSub.reduce((acc, x) => acc + Number(x.weekOut || 0), 0),
        normalOutAmount: normSub.reduce((acc, x) => acc + getItemAmount(x, "out"), 0),
        promoOutAmount: promSub.reduce((acc, x) => acc + getItemAmount(x, "out"), 0),
        normalStockAmount: normSub.reduce((acc, x) => acc + getItemAmount(x, "stock"), 0),
        promoStockAmount: promSub.reduce((acc, x) => acc + getItemAmount(x, "stock"), 0),
      };

      const pyNormal =
        top10Metric === "AMOUNT"
          ? summary?.top10NormalByDivisionAmount?.[dk]?.[top10Tab]
          : summary?.top10NormalByDivision?.[dk]?.[top10Tab];
      const pyPromo =
        top10Metric === "AMOUNT"
          ? summary?.top10PromoByDivisionAmount?.[dk]?.[top10Tab]
          : summary?.top10PromoByDivision?.[dk]?.[top10Tab];
      normalByDiv[dk] = Array.isArray(pyNormal) ? pyNormal : buildRankedTop10(normSub, top10Tab, top10Metric);
      promoByDiv[dk] = Array.isArray(pyPromo) ? pyPromo : buildRankedTop10(promSub, top10Tab, top10Metric);
    }

    return { normalByDiv, promoByDiv, countsByDiv };
  }, [summary, top10Tab, top10Metric]);

  const filteredArticles: ArticleMovementItem[] = useMemo(() => {
    const raw: ArticleMovementItem[] = summary?.articles || [];
    const q = search.trim().toLowerCase();
    return raw.filter((a) => {
      if (selectedDivision !== "ALL" && a.division !== selectedDivision) return false;
      const promoFlag = isPromoPriceItem(a);
      if (tablePriceFilter === "normal" && promoFlag) return false;
      if (tablePriceFilter === "promo" && !promoFlag) return false;
      if (statusFilter === "out" && a.weekOut <= 0) return false;
      if (statusFilter === "in" && a.weekIn <= 0) return false;
      if (statusFilter === "critical" && !(a.currentStock >= 1 && a.currentStock <= 10)) return false;
      if (statusFilter === "empty" && a.currentStock > 0) return false;
      if (statusFilter === "new" && !a.isNewArrival) return false;
      if (q) {
        const hay = `${a.article} ${a.sku} ${a.barcode || ""} ${a.description} ${a.divisionLabel} ${a.dept}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [summary, selectedDivision, tablePriceFilter, statusFilter, search]);

  const filteredSkus: SkuMovementItem[] = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allHydratedSkus.filter((s) => {
      if (selectedDivision !== "ALL" && s.division !== selectedDivision) return false;
      const promoFlag = isPromoPriceItem(s);
      if (tablePriceFilter === "normal" && promoFlag) return false;
      if (tablePriceFilter === "promo" && !promoFlag) return false;
      if (statusFilter === "out" && s.weekOut <= 0) return false;
      if (statusFilter === "in" && s.weekIn <= 0) return false;
      if (statusFilter === "critical" && !(s.currentStock >= 1 && s.currentStock <= 5)) return false;
      if (statusFilter === "empty" && s.currentStock > 0) return false;
      if (statusFilter === "new" && !s.isNewArrival) return false;
      if (q) {
        const hay = `${s.sku} ${s.barcode || ""} ${s.article} ${s.description} ${s.color} ${s.size} ${s.divisionLabel}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [allHydratedSkus, selectedDivision, tablePriceFilter, statusFilter, search]);

  const activeList = detailTab === "articles" ? filteredArticles : filteredSkus;
  const totalPages = Math.max(1, Math.ceil(activeList.length / PAGE_SIZE));
  const pagedList = activeList.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);

  useEffect(() => {
    setPage(1);
  }, [selectedDivision, tablePriceFilter, statusFilter, search, detailTab]);

  const handleSelectDivision = (div: DivisionKey) => {
    setSelectedDivision(div);
    if (div === "ALL") {
      setBoardLayout("multi-board");
    } else {
      setBoardLayout("single-focus");
    }
  };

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
        "Tipe Harga",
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
        isPromoPriceItem(s) ? "PROMO" : "NORMAL PRICE",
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
      "Tipe Harga",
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
      isPromoPriceItem(a) ? "PROMO" : "NORMAL PRICE",
      a.hargaNormal,
      a.hargaPromo || "",
    ]);
    const csv = [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
    const blob = new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `suko-top-pergerakan-${selectedDivision.toLowerCase()}-${kpis?.baseDateWib || "base"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const canExportCsv = detailTab === "skus" ? filteredSkus.length > 0 : filteredArticles.length > 0;
  const lastLiveTimestamp = telemetry?.completedAt || summary?.generatedAt || kpis?.baseCapturedAt;

  const handleExportNormalPricePdf = async () => {
    if (exportingPdf || !summary) return;
    setExportingPdf(true);
    try {
      const divRgbMap: Record<ConcreteDivisionKey, [number, number, number]> = {
        MEN_CASUAL: [37, 99, 235],
        LADIES_CASUAL: [225, 29, 72],
        KIDS_BOY: [217, 119, 6],
        KIDS_GIRL: [162, 28, 175],
        SUKO_GO: [5, 150, 105],
      };

      const targetDivs: DivisionTheme[] =
        selectedDivision === "ALL"
          ? DIVISION_CONFIGS
          : DIVISION_CONFIGS.filter((d) => d.key === selectedDivision);

      // Jika tab aktif top10Out tapi masih Base Stage (0 keluar), otomatis gunakan Stok Live Terbanyak agar PDF tetap terisi rapi
      const activeTotalRows = targetDivs.reduce((sum, cfg) => {
        const list =
          top10Level === "SKU"
            ? segmentedTop10Skus.normalByDiv[cfg.key] || []
            : segmentedTop10.normalByDiv[cfg.key] || [];
        return sum + list.length;
      }, 0);

      const useFallbackHighest = activeTotalRows === 0 && top10Tab === "top10Out";
      const effectiveTab: Top10TabKey = useFallbackHighest ? "top10HighestStock" : top10Tab;

      const rawArts: ArticleMovementItem[] = summary?.articles || [];
      const sections: PdfDivisionSectionInput[] = targetDivs.map((cfg) => {
        if (top10Level === "SKU") {
          const list = useFallbackHighest
            ? buildRankedTop10Skus(
                allHydratedSkus.filter((s) => s.division === cfg.key && !isPromoPriceItem(s)),
                "top10HighestStock",
                top10Metric
              )
            : segmentedTop10Skus.normalByDiv[cfg.key] || [];
          return {
            divisionKey: cfg.key,
            divisionLabel: cfg.label,
            accentRgb: divRgbMap[cfg.key],
            rows: list.map((it, idx) => ({
              rank: it.rank || idx + 1,
              article: it.article,
              sku: it.sku,
              barcode: it.barcode || "",
              description: it.description,
              color: it.color,
              size: it.size,
              imageUrl: it.imageUrl,
              hargaNormal: Number(it.hargaNormal || 0),
              baseStock: Number(it.baseStock || 0),
              currentStock: Number(it.currentStock || 0),
              weekOut: Number(it.weekOut || 0),
              weekIn: Number(it.weekIn || 0),
              weekOutAmount: getItemAmount(it, "out"),
            })),
          };
        }

        const list = useFallbackHighest
          ? buildRankedTop10(
              rawArts.filter((a) => a.division === cfg.key && !isPromoPriceItem(a)),
              "top10HighestStock",
              top10Metric
            )
          : segmentedTop10.normalByDiv[cfg.key] || [];
        return {
          divisionKey: cfg.key,
          divisionLabel: cfg.label,
          accentRgb: divRgbMap[cfg.key],
          rows: list.map((it, idx) => ({
            rank: it.rank || idx + 1,
            article: it.article,
            sku: it.sku,
            barcode: it.barcode || "",
            description: it.description,
            imageUrl: it.imageUrl,
            hargaNormal: Number(it.hargaNormal || 0),
            baseStock: Number(it.baseStock || 0),
            currentStock: Number(it.currentStock || 0),
            weekOut: Number(it.weekOut || 0),
            weekIn: Number(it.weekIn || 0),
            weekOutAmount: getItemAmount(it, "out"),
          })),
        };
      });

      const nonEmptySections = sections.filter((s) => s.rows.length > 0);
      if (nonEmptySections.length === 0) {
        showToast("Belum ada data Normal Price yang bisa diekspor ke PDF.", "error");
        return;
      }

      showToast("Menyiapkan foto produk & merakit laporan PDF Top 10 Normal Price...", "info");
      const kpiMeta = (summary as any)?.kpis;
      const promoSessionLabel =
        kpiMeta?.promoSessionMode === "PREVIOUS_WEEK"
          ? `Sesi Week Kemarin (${kpiMeta?.excelPromoPeriod || "Minggu Lalu"})`
          : `Sesi Aktif (${kpiMeta?.excelPromoPeriod || "Terbaru"})`;
      const res = await exportSukoTop10NormalPricePdf({
        levelLabel: top10Level === "SKU" ? "Per SKU (Warna & Size)" : "Per Artikel",
        metricLabel:
          top10Metric === "AMOUNT" ? "Urut By Amount (Rp Tertinggi)" : "Urut By Qty (Pcs Terbanyak)",
        tabTitle: top10ModeTitle[effectiveTab],
        promoSessionLabel,
        baseDateLabel: formatWibDateTime(kpis?.baseCapturedAt),
        liveDateLabel: formatWibDateTime(lastLiveTimestamp),
        scopeLabel: activeDivStats?.label || "Semua 5 Divisi SUKO",
        sections: nonEmptySections,
      });

      showToast(
        `PDF berhasil diunduh: ${res.fileName} (${res.totalItems} item, ${res.loadedImages} foto produk tersemat)${
          useFallbackHighest ? " • Menggunakan Stok Live Terbanyak karena Base Data masih 0 keluar" : ""
        }`,
        "success"
      );
    } catch (err) {
      console.error("[EXPORT PDF NORMAL PRICE] Error:", err);
      showToast("Gagal membuat laporan PDF. Coba ulangi beberapa saat lagi.", "error");
    } finally {
      setExportingPdf(false);
    }
  };

  const top10ModeTitle: Record<Top10TabKey, string> = {
    top10Out: "Top 10 Paling Laris / Keluar Terbanyak",
    top10HighestStock: "Top 10 Stok Live Terbanyak Saat Ini",
    top10Critical: "Top 10 Stok Kritis (1–10 pcs • Siap Restock)",
    top10In: "Top 10 Barang Masuk / Restock Terbanyak",
  };

  const renderMetricBadge = (item: {
    weekOut: number;
    weekIn: number;
    currentStock: number;
    hargaNormal?: number | null;
    hargaPromo?: number | null;
    effectivePrice?: number | null;
    isPromo?: boolean;
    weekOutAmount?: number;
    weekInAmount?: number;
    currentStockAmount?: number;
  }) => {
    const outAmt = getItemAmount(item, "out");
    const inAmt = getItemAmount(item, "in");
    const stockAmt = getItemAmount(item, "stock");
    const isAmountFirst = top10Metric === "AMOUNT";

    if (top10Tab === "top10Out") {
      return (
        <div className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700 text-right tabular-nums leading-tight">
          <p className="font-black text-xs">
            {isAmountFirst ? `-${formatRupiah(outAmt)}` : `-${formatNumber(item.weekOut)} pcs`}
          </p>
          <p className="text-[10px] font-bold text-rose-600/90 mt-0.5">
            {isAmountFirst ? `Qty: -${formatNumber(item.weekOut)} pcs` : formatRupiah(outAmt)}
          </p>
        </div>
      );
    }
    if (top10Tab === "top10In") {
      return (
        <div className="px-2.5 py-1 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-700 text-right tabular-nums leading-tight">
          <p className="font-black text-xs">
            {isAmountFirst ? `+${formatRupiah(inAmt)}` : `+${formatNumber(item.weekIn)} pcs`}
          </p>
          <p className="text-[10px] font-bold text-emerald-600/90 mt-0.5">
            {isAmountFirst ? `Qty: +${formatNumber(item.weekIn)} pcs` : formatRupiah(inAmt)}
          </p>
        </div>
      );
    }
    if (top10Tab === "top10Critical") {
      return (
        <div className="px-2.5 py-1 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 text-right tabular-nums leading-tight">
          <p className="font-black text-xs">
            {isAmountFirst ? `-${formatRupiah(outAmt)}` : `Sisa ${formatNumber(item.currentStock)} pcs`}
          </p>
          <p className="text-[10px] font-bold text-amber-700/90 mt-0.5">
            {isAmountFirst
              ? `Sisa ${formatNumber(item.currentStock)} pcs • -${formatNumber(item.weekOut)}`
              : formatRupiah(stockAmt)}
          </p>
        </div>
      );
    }
    return (
      <div className="px-2.5 py-1 rounded-lg bg-slate-900 text-white text-right tabular-nums leading-tight">
        <p className="font-black text-xs">
          {isAmountFirst ? formatRupiah(stockAmt) : `${formatNumber(item.currentStock)} pcs`}
        </p>
        <p className="text-[10px] font-semibold text-slate-300 mt-0.5">
          {isAmountFirst ? `Stok: ${formatNumber(item.currentStock)} pcs` : formatRupiah(stockAmt)}
        </p>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 pb-20">
      {/* Toast Notifikasi */}
      {toast && (
        <div
          className={`fixed top-4 right-4 z-50 max-w-sm px-4 py-3 rounded-2xl shadow-xl text-xs font-bold text-white flex items-center gap-2.5 ${
            toast.type === "success" ? "bg-emerald-600" : toast.type === "error" ? "bg-rose-600" : "bg-slate-900"
          }`}
        >
          {toast.type === "success" ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Activity className="w-4 h-4 shrink-0" />}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* Modal Konfirmasi Kunci Base Data Baru */}
      {confirmResetBase && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl max-w-md w-full p-6 shadow-2xl border border-slate-200">
            <div className="flex items-center gap-3 text-amber-600 mb-3">
              <div className="w-10 h-10 rounded-2xl bg-amber-100 flex items-center justify-center shrink-0">
                <BookmarkCheck className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-base font-black text-slate-900">Kunci Base Data Qty Baru?</h3>
                <p className="text-[11px] text-slate-500 font-semibold">Reset titik nol siklus mingguan SUKO</p>
              </div>
            </div>
            <p className="text-xs text-slate-600 leading-relaxed">
              Mesin <strong>{workerCount} Worker</strong> akan menarik stok live seluruh SKU SUKO dari server sekarang, menyimpan arsip minggu berjalan, lalu mengunci posisi stok terbaru sebagai <strong>Base Data Qty (0 keluar / 0 masuk) + Shadow Backup</strong> untuk dibandingkan pada tarikan Senin pagi.
            </p>
            <div className="flex items-center justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={() => setConfirmResetBase(false)}
                className="px-4 py-2.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={() => triggerEngine(true)}
                className="px-4 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-black shadow-sm cursor-pointer"
              >
                Ya, Kunci Base Data Baru
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Photo Lightbox Modal (Klik foto mana saja untuk lihat full HD) */}
      {lightboxPhoto && (
        <div
          className="fixed inset-0 z-[120] bg-slate-950/92 backdrop-blur-md flex flex-col items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150"
          onClick={() => setLightboxPhoto(null)}
        >
          <div
            className="w-full max-w-4xl flex flex-col items-center gap-3"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header Info & Tombol Tutup */}
            <div className="w-full flex items-center justify-between gap-3 bg-white/10 border border-white/15 backdrop-blur-sm rounded-2xl px-4 py-2.5 text-white">
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-black truncate">{lightboxPhoto.title}</p>
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate-200 mt-0.5">
                  {lightboxPhoto.subtitle && (
                    <span className="font-mono font-bold text-amber-300">{lightboxPhoto.subtitle}</span>
                  )}
                  {lightboxPhoto.barcode && (
                    <span className="font-mono text-slate-300 inline-flex items-center gap-1">
                      <Barcode className="w-3 h-3" />
                      {lightboxPhoto.barcode}
                    </span>
                  )}
                  {lightboxPhoto.priceText && (
                    <span className="font-black text-emerald-300">{lightboxPhoto.priceText}</span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {lightboxPhoto.sku && (
                  <Link
                    href={`/?q=${encodeURIComponent(lightboxPhoto.sku)}`}
                    target="_blank"
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-black inline-flex items-center gap-1.5 transition-colors"
                  >
                    <span>App SA</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </Link>
                )}
                <button
                  type="button"
                  onClick={() => setLightboxPhoto(null)}
                  title="Tutup (Esc)"
                  className="w-9 h-9 rounded-xl bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition-colors"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {/* Gambar Full HD */}
            <div className="relative w-full flex items-center justify-center bg-black/40 rounded-2xl border border-white/10 p-2 sm:p-4 max-h-[80vh] overflow-hidden">
              <img
                src={toHighResPhotoUrl(lightboxPhoto.src)}
                alt={lightboxPhoto.title}
                className="max-h-[76vh] max-w-full w-auto h-auto object-contain rounded-xl shadow-2xl select-none"
                referrerPolicy="no-referrer"
              />
            </div>
            <p className="text-[11px] text-slate-400 font-medium">
              Ketuk area gelap di luar foto atau tekan <kbd className="px-1.5 py-0.5 rounded bg-white/10 text-slate-200 font-mono text-[10px]">Esc</kbd> untuk menutup
            </p>
          </div>
        </div>
      )}

      {/* Modal Bukti Validitas Artikel: Matriks Per-Warna & Size Lengkap dengan Kode SKU */}
      {inspectedArticle && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-center justify-center p-3 sm:p-5"
          onClick={() => setInspectedArticle(null)}
        >
          <div
            className="bg-white rounded-3xl max-w-3xl w-full max-h-[88vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="p-4 sm:p-5 border-b border-slate-200 flex items-start justify-between gap-4 bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-3.5 min-w-0">
                <SafeProductThumb
                  src={inspectedArticle.imageUrl}
                  alt={inspectedArticle.description}
                  sizeClass="w-16 h-20"
                  iconClass="w-6 h-6 text-slate-400"
                  onPreview={(src) =>
                    setLightboxPhoto({
                      src,
                      title: inspectedArticle.description,
                      subtitle: `${inspectedArticle.article} • SKU ${inspectedArticle.sku}`,
                      sku: inspectedArticle.sku,
                      barcode: inspectedArticle.barcode,
                      priceText:
                        inspectedArticle.hargaPromo && inspectedArticle.hargaPromo < inspectedArticle.hargaNormal
                          ? `${formatRupiah(inspectedArticle.hargaPromo)} (Normal ${formatRupiah(inspectedArticle.hargaNormal)})`
                          : inspectedArticle.hargaNormal > 0
                            ? formatRupiah(inspectedArticle.hargaNormal)
                            : undefined,
                    })
                  }
                />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="font-mono text-xs font-black bg-slate-900 text-white px-2 py-0.5 rounded-md">
                      ART: {inspectedArticle.article}
                    </span>
                    <span className="font-mono text-[11px] font-bold bg-blue-50 text-blue-800 border border-blue-200 px-2 py-0.5 rounded-md">
                      SKU: {inspectedArticle.sku}
                    </span>
                    {inspectedArticle.barcode && (
                      <span className="font-mono text-[11px] font-bold bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded-md inline-flex items-center gap-1">
                        <Barcode className="w-3 h-3" />
                        {inspectedArticle.barcode}
                      </span>
                    )}
                    <span
                      className={`text-[11px] font-extrabold px-2 py-0.5 rounded-md border ${
                        DIVISION_THEME_MAP[inspectedArticle.division]?.pillClass ||
                        "bg-slate-100 text-slate-700 border-slate-200"
                      }`}
                    >
                      {inspectedArticle.divisionLabel}
                    </span>
                    <span className="text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-md flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {inspectedArticle.variantCount} SKU Terverifikasi
                    </span>
                  </div>
                  <h3 className="text-sm sm:text-base font-black text-slate-900 mt-1.5 leading-snug">
                    {inspectedArticle.description}
                  </h3>
                  <div className="flex flex-wrap items-center gap-2 mt-1.5 text-xs">
                    {inspectedArticle.hargaPromo && inspectedArticle.hargaPromo < inspectedArticle.hargaNormal ? (
                      <>
                        <span className="font-black text-rose-600">{formatRupiah(inspectedArticle.hargaPromo)}</span>
                        <span className="line-through text-slate-400">{formatRupiah(inspectedArticle.hargaNormal)}</span>
                      </>
                    ) : (
                      <span className="font-bold text-slate-700">{formatRupiah(inspectedArticle.hargaNormal)}</span>
                    )}
                    <span className="text-slate-300">•</span>
                    <span className="text-slate-500 font-semibold">Dept: {inspectedArticle.dept}</span>
                    <Link
                      href={buildSaAppProductUrl(inspectedArticle.sku || inspectedArticle.barcode)}
                      target="_blank"
                      className="ml-1 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0E4DA4] hover:bg-[#0B3B8C] text-white text-[11px] font-black shadow-2xs transition-colors"
                    >
                      <ExternalLink className="w-3 h-3" />
                      Lihat di Katalog App Toko SA
                    </Link>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setInspectedArticle(null)}
                className="p-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-500 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Ringkasan Akuntansi Artikel */}
            <div className="grid grid-cols-4 gap-2 p-3.5 bg-white border-b border-slate-100 text-center shrink-0">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/70">
                <p className="text-[10px] font-bold uppercase text-slate-500">Base Awal</p>
                <p className="text-base font-black text-slate-900 tabular-nums mt-0.5">
                  {formatNumber(inspectedArticle.baseStock)} <span className="text-[10px] font-semibold">pcs</span>
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-rose-50/70 border border-rose-200/70">
                <p className="text-[10px] font-bold uppercase text-rose-600">Keluar (-)</p>
                <p className="text-base font-black text-rose-600 tabular-nums mt-0.5">
                  -{formatNumber(inspectedArticle.weekOut)} <span className="text-[10px] font-semibold">pcs</span>
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/70">
                <p className="text-[10px] font-bold uppercase text-emerald-600">Masuk (+)</p>
                <p className="text-base font-black text-emerald-600 tabular-nums mt-0.5">
                  +{formatNumber(inspectedArticle.weekIn)} <span className="text-[10px] font-semibold">pcs</span>
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-indigo-50/80 border border-indigo-200/80">
                <p className="text-[10px] font-bold uppercase text-indigo-700">Stok Live</p>
                <p className="text-base font-black text-indigo-950 tabular-nums mt-0.5">
                  {formatNumber(inspectedArticle.currentStock)} <span className="text-[10px] font-semibold">pcs</span>
                </p>
              </div>
            </div>

            {/* Rincian Matriks Warna & Size Per SKU (anti-gepeng: block layout + min-h-0 overflow-y-auto) */}
            <div className="p-4 sm:p-5 overflow-y-auto flex-1 min-h-0 space-y-4">
              {/* Ranking SKU Paling Banyak Keluar / Teraktif di Artikel Ini */}
              {inspectedTopSkus.length > 0 && (
                <div className="rounded-2xl border border-blue-200 bg-blue-50/40 p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                    <div>
                      <h4 className="text-xs font-black text-[#0B3B8C] uppercase tracking-wide flex items-center gap-1.5">
                        <Trophy className="w-3.5 h-3.5 text-amber-500" />
                        Analisis Per-SKU: Urutan SKU Keluar Terbanyak / Stok Teraktif
                      </h4>
                      <p className="text-[10px] text-slate-500">
                        Klik kartu SKU mana saja untuk langsung melihat produk ini di Katalog App Toko SA
                      </p>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {inspectedTopSkus.map((v, idx) => (
                      <Link
                        key={`top-sku-${v.sku}`}
                        href={buildSaAppProductUrl(v.sku)}
                        target="_blank"
                        className="p-2.5 rounded-xl bg-white border border-blue-100 hover:border-[#0E4DA4] hover:shadow-xs transition-all flex items-center justify-between gap-2 group"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`w-6 h-6 rounded-lg text-[10px] font-black flex items-center justify-center shrink-0 ${
                              idx === 0
                                ? "bg-amber-400 text-amber-950"
                                : idx === 1
                                  ? "bg-slate-300 text-slate-900"
                                  : idx === 2
                                    ? "bg-orange-300 text-orange-950"
                                    : "bg-slate-100 text-slate-600"
                            }`}
                          >
                            #{idx + 1}
                          </span>
                          <div className="min-w-0">
                            <p className="text-[11px] font-black text-slate-900 truncate group-hover:text-[#0E4DA4]">
                              {v.color} • Size {v.size}
                            </p>
                            <p className="font-mono text-[10px] text-slate-500 truncate">
                              SKU: <strong>{v.sku}</strong>
                              {v.barcode ? ` • BC: ${v.barcode}` : ""}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0 text-[10px] font-black tabular-nums">
                          {v.weekOut > 0 ? (
                            <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-700">
                              -{formatNumber(v.weekOut)} keluar
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white">
                              {formatNumber(v.currentStock)} pcs
                            </span>
                          )}
                          <ExternalLink className="w-3 h-3 text-slate-400 group-hover:text-[#0E4DA4]" />
                        </div>
                      </Link>
                    ))}
                  </div>
                </div>
              )}

              {inspectedVariantsByColor.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-6">Rincian varian SKU tidak ditemukan.</p>
              ) : (
                inspectedVariantsByColor.map((grp) => (
                  <div key={grp.color} className="rounded-2xl border border-slate-200 overflow-hidden bg-white">
                    <div className="px-3.5 py-2.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-xs font-black text-slate-800 uppercase tracking-wide">
                        Warna: {grp.color} ({grp.items.length} Size)
                      </span>
                      <div className="flex items-center gap-2 text-[11px] font-bold tabular-nums">
                        <span className="text-slate-500">Base {formatNumber(grp.totalBase)}</span>
                        {grp.totalOut > 0 && <span className="text-rose-600">-{formatNumber(grp.totalOut)} keluar</span>}
                        {grp.totalIn > 0 && <span className="text-emerald-600">+{formatNumber(grp.totalIn)}</span>}
                        <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white">
                          Live {formatNumber(grp.totalCurrent)} pcs
                        </span>
                      </div>
                    </div>
                    <div className="p-3 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                      {grp.items.map((v) => (
                        <Link
                          key={v.sku}
                          href={buildSaAppProductUrl(v.sku)}
                          target="_blank"
                          title={`Klik untuk buka SKU ${v.sku} di Katalog App Toko SA`}
                          className={`p-2.5 rounded-xl border text-xs flex flex-col justify-between transition-all hover:border-[#0E4DA4] hover:shadow-xs group ${
                            v.currentStock > 0
                              ? "bg-white border-slate-200"
                              : "bg-slate-50/80 border-slate-200/60 opacity-80"
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white font-black text-[11px]">
                              Size {v.size}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[10px] font-black text-[#0E4DA4] opacity-80 group-hover:opacity-100">
                              App SA <ExternalLink className="w-3 h-3" />
                            </span>
                          </div>

                          <div className="mt-2 font-mono text-[10px] text-slate-600 space-y-0.5">
                            <p className="truncate">
                              SKU: <strong className="text-slate-900">{v.sku}</strong>
                            </p>
                            {v.barcode && (
                              <p className="truncate text-slate-500 flex items-center gap-1">
                                <Barcode className="w-3 h-3 shrink-0" />
                                <span>{v.barcode}</span>
                              </p>
                            )}
                          </div>

                          <div className="mt-2 pt-1.5 border-t border-slate-100 flex items-end justify-between">
                            <div>
                              <p className="text-[10px] text-slate-400 font-semibold">
                                Base: {formatNumber(v.baseStock)}
                              </p>
                              <p
                                className={`text-sm font-black tabular-nums ${
                                  v.currentStock <= 0
                                    ? "text-rose-500"
                                    : v.currentStock <= 3
                                      ? "text-amber-600"
                                      : "text-slate-900"
                                }`}
                              >
                                {formatNumber(v.currentStock)} pcs
                              </p>
                            </div>
                            <div className="flex flex-col items-end text-[10px] font-black tabular-nums">
                              {v.weekOut > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-600">
                                  -{formatNumber(v.weekOut)} keluar
                                </span>
                              )}
                              {v.weekIn > 0 && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-600 mt-0.5">
                                  +{formatNumber(v.weekIn)} masuk
                                </span>
                              )}
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Top Sticky Modern Navbar */}
      <div className="bg-white border-b border-slate-200/90 sticky top-0 z-30 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 py-3.5 flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Link
              href="/super-admin"
              className="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors shrink-0"
              title="Kembali ke Master Control"
            >
              <ArrowLeft className="w-4 h-4" />
            </Link>
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h1 className="text-base sm:text-lg font-black tracking-tight text-slate-900">
                  SUKO Stock Intelligence &amp; Top 10 Dashboard
                </h1>
                <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase tracking-wider flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
                  100% Valid Live • 50 Workers
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium mt-0.5">
                Update stok live terakhir: <strong className="text-slate-700">{formatWibDateTime(lastLiveTimestamp)}</strong> • Fokus validasi <strong>Men Casual, Ladies Casual, Boy, Girl, &amp; SUKO GO</strong>
              </p>
            </div>
          </div>

          {/* Command Controls */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={pingMode}
              onChange={(e) => setPingMode(e.target.value as "hybrid" | "per-sku")}
              className="bg-slate-50 text-slate-700 text-xs font-bold px-3 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value="hybrid">⚡ Cepat (Matriks + SKU/UPC)</option>
              <option value="per-sku">🔍 Strict 1-per-1 Semua SKU</option>
            </select>

            <select
              value={workerCount}
              onChange={(e) => setWorkerCount(Number(e.target.value))}
              className="bg-slate-50 text-slate-700 text-xs font-bold px-2.5 py-2 rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-slate-900"
            >
              <option value={25}>25 Worker</option>
              <option value={40}>40 Worker</option>
              <option value={50}>50 Worker</option>
            </select>

            <button
              type="button"
              onClick={() => triggerEngine(false)}
              disabled={dispatching || selfHealing || isWorkerRunning}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white font-black text-xs shadow-xs transition-all disabled:opacity-60 cursor-pointer"
              title="Tarik stok live sekarang & perbarui Top 10 terhadap Base Data aktif"
            >
              {dispatching || isWorkerRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Zap className="w-3.5 h-3.5 text-emerald-400" />
              )}
              {isWorkerRunning ? `Menarik (${liveStatus?.percent || 0}%)...` : "Tarik Data Mingguan"}
            </button>

            <button
              type="button"
              onClick={() => setConfirmResetBase(true)}
              disabled={dispatching || selfHealing || isWorkerRunning}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 text-xs font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
              title="Kunci stok live saat ini sebagai titik nol Base Data minggu baru"
            >
              <BookmarkCheck className="w-3.5 h-3.5" />
              <span>Set Base Baru</span>
            </button>

            <button
              type="button"
              onClick={() => handleSelfHeal(false)}
              disabled={selfHealing}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-cyan-50 hover:bg-cyan-100 text-cyan-800 border border-cyan-200 text-xs font-extrabold transition-colors disabled:opacity-50 cursor-pointer"
              title="Self-Heal: pulihkan sesi login Server luqman.org & tarik ulang bersih"
            >
              {selfHealing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
              <span>Self-Heal</span>
            </button>

            <button
              type="button"
              onClick={() => fetchSummary(false)}
              className="p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors cursor-pointer"
              title="Refresh data"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? "animate-spin" : ""}`} />
            </button>

            <button
              type="button"
              onClick={handleExportNormalPricePdf}
              disabled={exportingPdf || !summary}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black shadow-xs transition-colors disabled:opacity-40 cursor-pointer"
              title="Unduh Laporan PDF Top 10 Normal Price lengkap dengan Foto Produk, SKU, Barcode, Qty & Amount Terjual"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              <span>{exportingPdf ? "Membuat PDF..." : "PDF Top 10 Normal"}</span>
            </button>

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={!canExportCsv}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold transition-colors disabled:opacity-40 cursor-pointer"
              title="Unduh laporan Excel CSV"
            >
              <Download className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">CSV</span>
            </button>
          </div>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-3 sm:px-6 pt-5 flex flex-col gap-5">
        {/* Live Progress Bar 50 Worker */}
        {isWorkerRunning && liveStatus && (
          <div className="bg-slate-900 text-white rounded-2xl p-4 shadow-md border border-slate-800">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs mb-2">
              <span className="font-bold text-emerald-300 flex items-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                {liveStatus.stageLabel || "50 Worker sedang memverifikasi stok SKU SUKO di Server luqman.org..."}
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
                    >
                      <Unlock className="w-3 h-3" />
                      Reset
                    </button>
                  </div>
                )}
              </div>
            </div>
            <div className="w-full h-2.5 bg-slate-800 rounded-full overflow-hidden">
              <div
                className="h-full bg-gradient-to-r from-emerald-400 to-cyan-400 transition-all duration-500"
                style={{ width: `${Math.min(100, Math.max(4, liveStatus.percent || 4))}%` }}
              />
            </div>
          </div>
        )}

        {/* Banner Peringatan Auto-Guard & Self-Heal */}
        {!isWorkerRunning && showLiveErrorBanner && liveStatus && (
          <div className="bg-amber-50 rounded-2xl p-4 border border-amber-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-start gap-3 text-amber-900">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <p className="font-black">Proteksi Integritas Base Data Aktif</p>
                <p className="text-amber-800 mt-0.5">{liveStatus.stageLabel}</p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => handleSelfHeal(Boolean(liveStatus.setBase))}
                disabled={selfHealing}
                className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white font-black text-xs flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                {selfHealing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Wrench className="w-3.5 h-3.5" />}
                Self-Heal &amp; Coba Lagi
              </button>
              <button
                type="button"
                onClick={() => setDismissedErrorAt(liveStatus.updatedAt || "dismissed")}
                className="px-3 py-2 rounded-xl bg-white border border-amber-200 hover:bg-amber-100 text-amber-800 font-bold text-xs cursor-pointer"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <div className="bg-white rounded-3xl border border-slate-200 p-16 flex flex-col items-center gap-3">
            <Loader2 className="w-8 h-8 animate-spin text-slate-900" />
            <p className="text-sm font-bold text-slate-600">Memuat Dashboard Top 10 SUKO...</p>
          </div>
        ) : error ? (
          <div className="bg-rose-50 border border-rose-200 rounded-3xl p-8 flex flex-col items-center gap-3 text-center">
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
          <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center flex flex-col items-center gap-3">
            <div className="w-14 h-14 rounded-2xl bg-slate-100 text-slate-800 flex items-center justify-center">
              <Cpu className="w-7 h-7" />
            </div>
            <h2 className="font-black text-slate-900 text-base">Belum Ada Base Data Mingguan SUKO</h2>
            <p className="text-xs text-slate-500 max-w-md">
              Klik <strong>Set Base Baru</strong> di kanan atas untuk mengunci stok live hari ini, lalu klik <strong>Tarik Data Mingguan</strong> pada Senin pagi untuk melihat Top 10 pergerakan tiap divisi.
            </p>
          </div>
        ) : (
          <>
            {/* Status Siklus Mingguan & Validitas Akuntansi */}
            <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 sm:px-5 shadow-[0_1px_3px_rgba(15,23,42,0.03)] flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div className="flex items-start sm:items-center gap-3 text-xs">
                <div
                  className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                    kpis?.isBaseStage ? "bg-amber-100 text-amber-700" : "bg-emerald-100 text-emerald-700"
                  }`}
                >
                  <CalendarRange className="w-4 h-4" />
                </div>
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-black text-slate-900">
                      Base Data Aktif: {formatWibDateTime(kpis?.baseCapturedAt)}
                    </span>
                    {activeDivStats?.isBalanced && (
                      <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-black flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" />
                        Akuntansi Seimbang (Base + Masuk - Keluar = Live)
                      </span>
                    )}
                  </div>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    {kpis?.isBaseStage ? (
                      <>
                        Stok hari ini sudah terkunci sebagai <strong>Titik Nol ({formatNumber(kpis?.totalBaseStock)} pcs)</strong>. Klik <strong>Tarik Data Mingguan</strong> hari Senin pagi untuk langsung melihat Top 10 terjual/keluar tiap divisi!
                      </>
                    ) : (
                      <>
                        Dibandingkan terhadap tarikan live <strong>{formatWibDateTime(kpis?.lastComparedAt)}</strong> ({kpis?.compareRunsCount}× pembaruan minggu ini).
                      </>
                    )}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600 shrink-0">
                <span
                  title={`Sumber arsip sesi promo: ${(summary as any)?.kpis?.promoSourceFolder || "File Promo Aktif"}`}
                  className={`px-2.5 py-1 rounded-lg border font-semibold flex items-center gap-1.5 ${
                    (summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                      ? "bg-indigo-50 text-indigo-800 border-indigo-200"
                      : "bg-emerald-50 text-emerald-800 border-emerald-200"
                  }`}
                >
                  <span>
                    📅 Acuan Promo:{" "}
                    {(summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                      ? "Sesi Week Kemarin"
                      : "Sesi Aktif"}{" "}
                    ({(summary as any)?.kpis?.excelPromoPeriod || "Minggu Berjalan"})
                  </span>
                </span>
                {((summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK" ||
                  ((summary as any)?.kpis?.availablePromoSessions?.length || 0) > 1) && (
                  <button
                    type="button"
                    disabled={dispatching}
                    onClick={() =>
                      handleSwitchPromoSession(
                        (summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                          ? "current"
                          : "prev"
                      )
                    }
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-700 font-bold transition disabled:opacity-50"
                    title={
                      (summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                        ? "Beralih menghitung Top 10 memakai harga normal & promo file terbaru hari ini"
                        : "Kembalikan perhitungan Top 10 ke arsip file harga normal & promo Week Kemarin"
                    }
                  >
                    {dispatching
                      ? "Memproses..."
                      : (summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                      ? "Pakai Promo Hari Ini"
                      : "Ikuti Week Kemarin"}
                  </button>
                )}
                <span className="px-2.5 py-1 rounded-lg bg-slate-100 border border-slate-200 font-mono">
                  Cakupan Server: {telemetry?.coveragePct || 100}% ({formatNumber(telemetry?.activeVerifiedSkus || telemetry?.pingedSkus || kpis?.totalSukoSkus)} SKU Aktif)
                </span>
              </div>
            </div>

            {/* 5 Bento KPI Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-5 gap-3">
              <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between text-slate-400 mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Stok Live Hari Ini</span>
                  <Boxes className="w-4 h-4 text-indigo-600" />
                </div>
                <p className="text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.currentStock)}{" "}
                  <span className="text-xs font-bold text-slate-400">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1 font-medium">
                  {activeDivStats?.label}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-4 border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between text-slate-400 mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-amber-700">Base Data Awal</span>
                  <BookmarkCheck className="w-4 h-4 text-amber-600" />
                </div>
                <p className="text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.baseStock)}{" "}
                  <span className="text-xs font-bold text-slate-400">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1 font-medium">
                  Acuan {kpis?.baseDateWib}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-4 border border-rose-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-rose-600">Keluar Mingguan</span>
                  <TrendingDown className="w-4 h-4 text-rose-600" />
                </div>
                <p className="text-2xl font-black text-rose-600 tabular-nums">
                  -{formatNumber(activeDivStats?.weekOut)}{" "}
                  <span className="text-xs font-bold">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1 font-medium">
                  {kpis?.isBaseStage ? "Siap dihitung Senin pagi" : "Terjual / keluar sejak Base"}
                </p>
              </div>

              <div className="bg-white rounded-2xl p-4 border border-emerald-200/80 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-600">Masuk Mingguan</span>
                  <TrendingUp className="w-4 h-4 text-emerald-600" />
                </div>
                <p className="text-2xl font-black text-emerald-600 tabular-nums">
                  +{formatNumber(activeDivStats?.weekIn)}{" "}
                  <span className="text-xs font-bold">pcs</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1 font-medium">
                  Restock &amp; New Arrival
                </p>
              </div>

              <div className="col-span-2 lg:col-span-1 bg-white rounded-2xl p-4 border border-slate-200/90 shadow-[0_1px_2px_rgba(15,23,42,0.03)]">
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-500">Artikel &amp; SKU Valid</span>
                  <Layers className="w-4 h-4 text-slate-700" />
                </div>
                <p className="text-2xl font-black text-slate-900 tabular-nums">
                  {formatNumber(activeDivStats?.totalArticles)}{" "}
                  <span className="text-xs font-bold text-slate-400">Artikel</span>
                </p>
                <p className="text-[11px] text-slate-500 mt-1 font-medium tabular-nums">
                  {formatNumber(activeDivStats?.totalSkus)} SKU • Kritis: {formatNumber(activeDivStats?.criticalArticles)}
                </p>
              </div>
            </div>

            {/* Filter Chip Divisi & Kategori Peringkat Top 10 */}
            <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-[0_1px_3px_rgba(15,23,42,0.04)] flex flex-col gap-4">
              <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
                <div className="flex items-center gap-2.5">
                  <div className="w-10 h-10 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                    <Trophy className="w-5 h-5" />
                  </div>
                  <div>
                    <h2 className="text-base font-black text-slate-900">
                      Papan Top 10 Divisi SUKO — {top10ModeTitle[top10Tab]}
                      <span className="ml-2 inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-black bg-emerald-50 text-emerald-700 border border-emerald-200 align-middle">
                        {top10Metric === "AMOUNT" ? "Ranking: By Amount (Rp)" : "Ranking: By Qty (Pcs)"}
                      </span>
                    </h2>
                    <p className="text-xs text-slate-500">
                      Klik produk mana pun untuk membuka <strong>Bukti Validasi Per-Warna, Size &amp; Kode SKU</strong> • Filter <strong>By Amount / By Qty</strong> tetap menampilkan keduanya
                    </p>
                  </div>
                </div>

                {/* Pilihan Kategori Top 10 */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {/* Switcher Ranking #1-10: By Amount (Rp) vs By Qty (Pcs) */}
                  <div className="flex items-center bg-slate-100 border border-slate-200 rounded-xl p-0.5 mr-1">
                    <button
                      type="button"
                      onClick={() => setTop10Metric("AMOUNT")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                        top10Metric === "AMOUNT"
                          ? "bg-emerald-600 text-white shadow-2xs"
                          : "text-slate-600 hover:bg-white"
                      }`}
                    >
                      💰 By Amount (Rp)
                    </button>
                    <button
                      type="button"
                      onClick={() => setTop10Metric("QTY")}
                      className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
                        top10Metric === "QTY"
                          ? "bg-slate-900 text-white shadow-2xs"
                          : "text-slate-600 hover:bg-white"
                      }`}
                    >
                      📦 By Qty (Pcs)
                    </button>
                  </div>
                  {(
                    [
                      { k: "top10Out", label: "🔥 Top 10 Keluar" },
                      { k: "top10HighestStock", label: "🏔️ Top 10 Stok Terbanyak" },
                      { k: "top10Critical", label: "🚨 Top 10 Stok Kritis" },
                      { k: "top10In", label: "📦 Top 10 Masuk" },
                    ] as Array<{ k: Top10TabKey; label: string }>
                  ).map((t) => (
                    <button
                      key={t.k}
                      type="button"
                      onClick={() => setTop10Tab(t.k)}
                      className={`px-3 py-1.5 rounded-xl text-xs font-extrabold border transition-all cursor-pointer ${
                        top10Tab === t.k
                          ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                          : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
                      }`}
                    >
                      {t.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Strip Pemilih Divisi + Pemisah Segmen Harga (Normal Price vs Promo) */}
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSelectDivision("ALL")}
                      className={`px-3.5 py-2 rounded-xl text-xs font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                        selectedDivision === "ALL" && boardLayout === "multi-board"
                          ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                          : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                      }`}
                    >
                      <LayoutGrid className="w-3.5 h-3.5" />
                      Semua Papan Per Divisi (5)
                    </button>

                    {DIVISION_CONFIGS.map((cfg) => {
                      const dStat = divisions.find((d) => d.division === cfg.key);
                      const isFocused = selectedDivision === cfg.key;
                      return (
                        <button
                          key={cfg.key}
                          type="button"
                          onClick={() => handleSelectDivision(cfg.key)}
                          className={`px-3 py-2 rounded-xl text-xs font-extrabold border transition-all cursor-pointer flex items-center gap-1.5 ${
                            isFocused
                              ? `bg-gradient-to-r ${cfg.headerBg} text-white border-transparent shadow-xs`
                              : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                          }`}
                        >
                          <span>{cfg.label}</span>
                          <span
                            className={`text-[10px] px-1.5 py-0.2 rounded-md font-mono ${
                              isFocused ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                            }`}
                          >
                            {formatNumber(dStat?.totalArticles || 0)}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Switcher Segmen Harga: Pisah 2 (Normal Price + Promo) / Normal Price Saja / Produk Promo Saja */}
                {(() => {
                  const activeCounts = segmentedTop10.countsByDiv[selectedDivision] || {
                    normalArticles: 0,
                    promoArticles: 0,
                    normalStock: 0,
                    promoStock: 0,
                    normalOut: 0,
                    promoOut: 0,
                  };
                  return (
                    <div className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-2xl bg-slate-50 border border-slate-200/80">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {/* Switcher Level Analisis: Per Artikel vs Per SKU (Warna & Size) */}
                        <div className="flex items-center bg-white border border-slate-200 rounded-xl p-0.5 mr-1">
                          <button
                            type="button"
                            onClick={() => setTop10Level("ARTICLE")}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black flex items-center gap-1 transition-all cursor-pointer ${
                              top10Level === "ARTICLE"
                                ? "bg-indigo-600 text-white shadow-2xs"
                                : "text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            <Layers className="w-3 h-3" />
                            Per Artikel
                          </button>
                          <button
                            type="button"
                            onClick={() => setTop10Level("SKU")}
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-black flex items-center gap-1 transition-all cursor-pointer ${
                              top10Level === "SKU"
                                ? "bg-indigo-600 text-white shadow-2xs"
                                : "text-slate-600 hover:bg-slate-100"
                            }`}
                          >
                            <Hash className="w-3 h-3" />
                            Per SKU (Warna/Size)
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setPriceSegment("SPLIT")}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                            priceSegment === "SPLIT"
                              ? "bg-slate-900 text-white border-slate-900 shadow-xs"
                              : "bg-white text-slate-700 border-slate-200 hover:bg-slate-100"
                          }`}
                        >
                          <Columns2 className="w-3.5 h-3.5" />
                          <span>Pisah 2: Normal Price + Promo</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPriceSegment("NORMAL")}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                            priceSegment === "NORMAL"
                              ? "bg-blue-700 text-white border-blue-700 shadow-xs"
                              : "bg-white text-blue-800 border-blue-200 hover:bg-blue-50"
                          }`}
                        >
                          <Tag className="w-3.5 h-3.5" />
                          <span>Normal Price Saja</span>
                          <span
                            className={`text-[10px] px-1.5 rounded-md font-mono ${
                              priceSegment === "NORMAL" ? "bg-white/20 text-white" : "bg-blue-100 text-blue-800"
                            }`}
                          >
                            {formatNumber(activeCounts.normalArticles)} Art
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPriceSegment("PROMO")}
                          className={`px-3 py-1.5 rounded-xl text-xs font-black border flex items-center gap-1.5 transition-all cursor-pointer ${
                            priceSegment === "PROMO"
                              ? "bg-rose-600 text-white border-rose-600 shadow-xs"
                              : "bg-white text-rose-700 border-rose-200 hover:bg-rose-50"
                          }`}
                        >
                          <BadgePercent className="w-3.5 h-3.5" />
                          <span>Produk Promo Saja</span>
                          <span
                            className={`text-[10px] px-1.5 rounded-md font-mono ${
                              priceSegment === "PROMO" ? "bg-white/20 text-white" : "bg-rose-100 text-rose-700"
                            }`}
                          >
                            {formatNumber(activeCounts.promoArticles)} Art
                          </span>
                        </button>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-[11px] font-bold text-slate-600">
                        <span className="px-2.5 py-1 rounded-lg bg-blue-50 border border-blue-200 text-blue-800">
                          Normal: <strong>{formatNumber(activeCounts.normalStock)} pcs</strong>
                        </span>
                        <span className="px-2.5 py-1 rounded-lg bg-rose-50 border border-rose-200 text-rose-700">
                          Promo: <strong>{formatNumber(activeCounts.promoStock)} pcs</strong>
                        </span>
                      </div>
                    </div>
                  );
                })()}
              </div>

              {/* ================================================================
                  MODE 1: PAPAN TOP 10 BERDAMPINGAN PER DIVISI (DIPISAH NORMAL PRICE & PROMO)
                 ================================================================ */}
              {boardLayout === "multi-board" && selectedDivision === "ALL" ? (
                <div className="flex flex-col gap-6 mt-1">
                  {(priceSegment === "SPLIT"
                    ? (["NORMAL", "PROMO"] as const)
                    : priceSegment === "NORMAL"
                      ? (["NORMAL"] as const)
                      : (["PROMO"] as const)
                  ).map((seg) => {
                    const isPromoSeg = seg === "PROMO";
                    const segTotals = segmentedTop10.countsByDiv["ALL"] || {
                      normalArticles: 0,
                      promoArticles: 0,
                      normalStock: 0,
                      promoStock: 0,
                      normalOut: 0,
                      promoOut: 0,
                      normalOutAmount: 0,
                      promoOutAmount: 0,
                      normalStockAmount: 0,
                      promoStockAmount: 0,
                    };

                    return (
                      <div key={seg} className="flex flex-col gap-3">
                        {/* Header Seksi: Normal Price vs Produk Promo */}
                        <div
                          className={`rounded-2xl px-4 py-3 border flex flex-wrap items-center justify-between gap-2 ${
                            isPromoSeg
                              ? "bg-gradient-to-r from-rose-50 via-white to-amber-50/70 border-rose-200"
                              : "bg-gradient-to-r from-blue-50 via-white to-indigo-50/70 border-blue-200"
                          }`}
                        >
                          <div className="flex items-center gap-2.5">
                            <div
                              className={`w-8 h-8 rounded-xl flex items-center justify-center text-white shrink-0 ${
                                isPromoSeg ? "bg-rose-600" : "bg-blue-700"
                              }`}
                            >
                              {isPromoSeg ? <BadgePercent className="w-4 h-4" /> : <Tag className="w-4 h-4" />}
                            </div>
                            <div>
                              <h3
                                className={`text-sm font-black tracking-tight ${
                                  isPromoSeg ? "text-rose-900" : "text-blue-950"
                                }`}
                              >
                                {isPromoSeg
                                  ? "Top 10 PRODUK PROMO — Per Divisi SUKO"
                                  : "Top 10 NORMAL PRICE (Fokus Utama) — Per Divisi SUKO"}
                              </h3>
                              <p className="text-[11px] text-slate-600">
                                {isPromoSeg
                                  ? `${formatNumber(segTotals.promoArticles)} Artikel Promo • Keluar -${formatNumber(segTotals.promoOut)} pcs (${formatRupiah(segTotals.promoOutAmount)}) • Stok ${formatNumber(segTotals.promoStock)} pcs`
                                  : `${formatNumber(segTotals.normalArticles)} Artikel Normal • Keluar -${formatNumber(segTotals.normalOut)} pcs (${formatRupiah(segTotals.normalOutAmount)}) • Stok ${formatNumber(segTotals.normalStock)} pcs`}
                              </p>
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            {!isPromoSeg && (
                              <button
                                type="button"
                                onClick={handleExportNormalPricePdf}
                                disabled={exportingPdf}
                                className="px-3 py-1.5 rounded-xl bg-blue-700 hover:bg-blue-800 text-white text-[11px] font-black inline-flex items-center gap-1.5 shadow-2xs transition-colors cursor-pointer disabled:opacity-50"
                              >
                                {exportingPdf ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <FileText className="w-3.5 h-3.5" />
                                )}
                                <span>{exportingPdf ? "Merakit PDF..." : "Tarik PDF Normal Price"}</span>
                              </button>
                            )}
                            <span
                              className={`px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider ${
                                isPromoSeg
                                  ? "bg-rose-100 text-rose-700 border border-rose-200"
                                  : "bg-blue-100 text-blue-800 border border-blue-200"
                              }`}
                            >
                              {isPromoSeg ? "Khusus Harga Promo" : "Khusus Normal Price"}
                            </span>
                            {(summary as any)?.kpis?.promoClassificationSource === "EXCEL_PROMO" && (
                              <span
                                title={`Klasifikasi Normal vs Promo mengacu 100% pada arsip File Promo Excel (${(summary as any)?.kpis?.excelPromoPeriod || "Minggu Aktif"})`}
                                className={`px-2.5 py-1 rounded-full text-[10px] font-black border ${
                                  (summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                                    ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                                    : "bg-emerald-50 text-emerald-700 border-emerald-200"
                                }`}
                              >
                                {(summary as any)?.kpis?.promoSessionMode === "PREVIOUS_WEEK"
                                  ? "Sesi Week Kemarin"
                                  : "Acuan File Promo Excel"}
                                {(summary as any)?.kpis?.excelPromoPeriod
                                  ? ` • ${(summary as any).kpis.excelPromoPeriod}`
                                  : ""}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                          {DIVISION_CONFIGS.map((cfg) => {
                            const divCnt = segmentedTop10.countsByDiv[cfg.key] || {
                              normalArticles: 0,
                              promoArticles: 0,
                              normalStock: 0,
                              promoStock: 0,
                              normalOut: 0,
                              promoOut: 0,
                              normalOutAmount: 0,
                              promoOutAmount: 0,
                              normalStockAmount: 0,
                              promoStockAmount: 0,
                            };
                            const divList: ArticleMovementItem[] = isPromoSeg
                              ? segmentedTop10.promoByDiv[cfg.key] || []
                              : segmentedTop10.normalByDiv[cfg.key] || [];
                            const divSkuList = isPromoSeg
                              ? segmentedTop10Skus.promoByDiv[cfg.key] || []
                              : segmentedTop10Skus.normalByDiv[cfg.key] || [];
                            const isEmptyDiv = top10Level === "SKU" ? divSkuList.length === 0 : divList.length === 0;

                            return (
                              <div
                                key={`${seg}-${cfg.key}`}
                                className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden flex flex-col shadow-[0_1px_2px_rgba(15,23,42,0.03)]"
                              >
                                {/* Header Divisi */}
                                <div
                                  className={`bg-gradient-to-r ${cfg.headerBg} px-4 py-3 text-white flex items-center justify-between gap-2`}
                                >
                                  <div>
                                    <div className="flex items-center gap-2 flex-wrap">
                                      <h4 className="text-sm sm:text-base font-black tracking-tight">
                                        Top 10 {cfg.label}
                                      </h4>
                                      <span
                                        className={`px-2 py-0.5 rounded-full text-[10px] font-black uppercase ${
                                          isPromoSeg
                                            ? "bg-rose-950/35 text-amber-200 border border-amber-300/40"
                                            : "bg-white/25 text-white border border-white/30"
                                        }`}
                                      >
                                        {isPromoSeg ? "PROMO" : "NORMAL PRICE"}
                                      </span>
                                    </div>
                                    <p className="text-[11px] text-white/85 mt-0.5">
                                      {isPromoSeg
                                        ? `${formatNumber(divCnt.promoArticles)} Art Promo • Keluar -${formatNumber(divCnt.promoOut)} pcs (${formatRupiah(divCnt.promoOutAmount)})`
                                        : `${formatNumber(divCnt.normalArticles)} Art Normal • Keluar -${formatNumber(divCnt.normalOut)} pcs (${formatRupiah(divCnt.normalOutAmount)})`}
                                    </p>
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleSelectDivision(cfg.key)}
                                    className="px-2.5 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white text-[11px] font-bold flex items-center gap-1 transition-colors cursor-pointer shrink-0"
                                    title={`Fokus penuh ke ${cfg.label}`}
                                  >
                                    <Maximize2 className="w-3 h-3" />
                                    <span>Fokus</span>
                                  </button>
                                </div>

                                {/* Isi 10 Peringkat Divisi (Mode Per Artikel vs Per SKU) */}
                                {isEmptyDiv ? (
                                  <div className="p-7 text-center flex flex-col items-center justify-center gap-2 flex-1 bg-slate-50/50">
                                    <Clock className="w-6 h-6 text-slate-400" />
                                    <p className="text-xs font-bold text-slate-700">
                                      {kpis?.isBaseStage && top10Tab === "top10Out"
                                        ? `Base Data ${cfg.label} (${isPromoSeg ? "Promo" : "Normal Price"}) sudah terkunci hari ini.`
                                        : `Belum ada ${top10Level === "SKU" ? "SKU" : "produk"} ${isPromoSeg ? "Promo" : "Normal Price"} pada tab ini di ${cfg.label}.`}
                                    </p>
                                    {kpis?.isBaseStage && top10Tab === "top10Out" && (
                                      <button
                                        type="button"
                                        onClick={() => setTop10Tab("top10HighestStock")}
                                        className="mt-1 px-3 py-1.5 rounded-xl bg-slate-900 text-white text-[11px] font-bold cursor-pointer"
                                      >
                                        Lihat Top 10 Stok Terbanyak →
                                      </button>
                                    )}
                                  </div>
                                ) : top10Level === "SKU" ? (
                                  <div className="divide-y divide-slate-100">
                                    {divSkuList.map((skuItem, idx) => {
                                      const rank = skuItem.rank || idx + 1;
                                      const badgeRank =
                                        rank === 1
                                          ? "bg-amber-400 text-amber-950 ring-2 ring-amber-200"
                                          : rank === 2
                                            ? "bg-slate-300 text-slate-900"
                                            : rank === 3
                                              ? "bg-orange-300 text-orange-950"
                                              : "bg-slate-100 text-slate-600";
                                      return (
                                        <Link
                                          key={`sku-${seg}-${cfg.key}-${skuItem.sku}-${rank}`}
                                          href={buildSaAppProductUrl(skuItem.sku)}
                                          target="_blank"
                                          className="w-full text-left px-3.5 py-2.5 hover:bg-blue-50/40 transition-colors flex items-center gap-3 group"
                                        >
                                          <div
                                            className={`w-7 h-7 rounded-lg font-black text-[11px] flex items-center justify-center shrink-0 ${badgeRank}`}
                                          >
                                            #{rank}
                                          </div>
                                          <SafeProductThumb
                                            src={skuItem.imageUrl}
                                            alt={skuItem.description}
                                            sizeClass="w-10 h-12"
                                            iconClass="w-4 h-4 text-slate-300"
                                            onPreview={(src) =>
                                              setLightboxPhoto({
                                                src,
                                                title: skuItem.description,
                                                subtitle: `SKU ${skuItem.sku} • ${skuItem.color} / ${skuItem.size}`,
                                                sku: skuItem.sku,
                                                barcode: skuItem.barcode,
                                                priceText:
                                                  skuItem.hargaPromo && skuItem.hargaPromo < skuItem.hargaNormal
                                                    ? `${formatRupiah(skuItem.hargaPromo)} (Normal ${formatRupiah(skuItem.hargaNormal)})`
                                                    : skuItem.hargaNormal > 0
                                                      ? formatRupiah(skuItem.hargaNormal)
                                                      : undefined,
                                              })
                                            }
                                          />
                                          <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              <span className="font-mono text-[10px] font-black text-white bg-slate-900 px-1.5 py-0.2 rounded">
                                                SKU: {skuItem.sku}
                                              </span>
                                              <span className="text-[10px] font-black px-1.5 py-0.2 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                                {skuItem.color} • {skuItem.size}
                                              </span>
                                              {skuItem.barcode && (
                                                <span className="font-mono text-[9px] text-slate-500 inline-flex items-center gap-0.5">
                                                  <Barcode className="w-3 h-3" />
                                                  {skuItem.barcode}
                                                </span>
                                              )}
                                            </div>
                                            <p className="text-xs font-bold text-slate-800 truncate mt-0.5 group-hover:text-[#0E4DA4]">
                                              {skuItem.description}
                                            </p>
                                            <p className="text-[10px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-1">
                                              <span>
                                                Base <strong>{formatNumber(skuItem.baseStock)}</strong> → Live{" "}
                                                <strong className="text-slate-800">
                                                  {formatNumber(skuItem.currentStock)} pcs
                                                </strong>
                                              </span>
                                              {skuItem.hargaNormal > 0 && (
                                                <span>
                                                  •{" "}
                                                  {isPromoSeg &&
                                                  skuItem.hargaPromo &&
                                                  skuItem.hargaPromo < skuItem.hargaNormal ? (
                                                    <>
                                                      <strong className="text-rose-600">
                                                        {formatRupiah(skuItem.hargaPromo)}
                                                      </strong>{" "}
                                                      <span className="line-through text-slate-400">
                                                        {formatRupiah(skuItem.hargaNormal)}
                                                      </span>
                                                    </>
                                                  ) : (
                                                    <strong className="text-slate-700">
                                                      {formatRupiah(skuItem.hargaNormal)}
                                                    </strong>
                                                  )}
                                                </span>
                                              )}
                                            </p>
                                          </div>
                                          <div className="flex flex-col items-end gap-1 shrink-0">
                                            {renderMetricBadge(skuItem)}
                                            <span className="text-[9px] font-black text-[#0E4DA4] inline-flex items-center gap-0.5">
                                              App SA <ExternalLink className="w-2.5 h-2.5" />
                                            </span>
                                          </div>
                                        </Link>
                                      );
                                    })}
                                  </div>
                                ) : (
                                  <div className="divide-y divide-slate-100">
                                    {divList.map((item, idx) => {
                                      const rank = item.rank || idx + 1;
                                      const badgeRank =
                                        rank === 1
                                          ? "bg-amber-400 text-amber-950 ring-2 ring-amber-200"
                                          : rank === 2
                                            ? "bg-slate-300 text-slate-900"
                                            : rank === 3
                                              ? "bg-orange-300 text-orange-950"
                                              : "bg-slate-100 text-slate-600";

                                      return (
                                        <div
                                          key={`${seg}-${cfg.key}-${item.article}-${rank}`}
                                          onClick={() => setInspectedArticle(item)}
                                          className="w-full text-left px-3.5 py-2.5 hover:bg-slate-50 transition-colors flex items-center gap-3 group cursor-pointer"
                                        >
                                          <div
                                            className={`w-7 h-7 rounded-lg font-black text-[11px] flex items-center justify-center shrink-0 ${badgeRank}`}
                                          >
                                            #{rank}
                                          </div>

                                          <SafeProductThumb
                                            src={item.imageUrl}
                                            alt={item.description}
                                            sizeClass="w-10 h-12"
                                            iconClass="w-4 h-4 text-slate-300"
                                            onPreview={(src) =>
                                              setLightboxPhoto({
                                                src,
                                                title: item.description,
                                                subtitle: `${item.article} • SKU ${item.sku}`,
                                                sku: item.sku,
                                                barcode: item.barcode,
                                                priceText:
                                                  item.hargaPromo && item.hargaPromo < item.hargaNormal
                                                    ? `${formatRupiah(item.hargaPromo)} (Normal ${formatRupiah(item.hargaNormal)})`
                                                    : item.hargaNormal > 0
                                                      ? formatRupiah(item.hargaNormal)
                                                      : undefined,
                                              })
                                            }
                                          />

                                          <div className="flex-1 min-w-0">
                                            <div className="flex items-center gap-1.5 flex-wrap">
                                              <span className="font-mono text-[10px] font-black text-slate-700 bg-slate-100 border border-slate-200 px-1.5 py-0.2 rounded">
                                                {item.article}
                                              </span>
                                              <span className="font-mono text-[10px] font-bold text-blue-800 bg-blue-50 border border-blue-100 px-1.5 py-0.2 rounded">
                                                SKU: {item.sku}
                                              </span>
                                              <span className="text-[10px] text-slate-400 font-semibold">
                                                {item.variantCount} SKU
                                              </span>
                                              {isPromoSeg ? (
                                                <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-rose-100 text-rose-700">
                                                  {item.diskon || "PROMO"}
                                                </span>
                                              ) : (
                                                <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-blue-50 text-blue-700 border border-blue-100">
                                                  NORMAL
                                                </span>
                                              )}
                                              {item.isNewArrival && (
                                                <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-emerald-100 text-emerald-800">
                                                  BARU
                                                </span>
                                              )}
                                              {item.isBulkPullback && (
                                                <span className="text-[9px] font-black px-1.5 py-0.2 rounded bg-amber-100 text-amber-800">
                                                  ⚠️ Pullback
                                                </span>
                                              )}
                                            </div>
                                            <p className="text-xs font-bold text-slate-800 truncate mt-0.5 group-hover:text-indigo-700">
                                              {item.description}
                                            </p>
                                            <p className="text-[10px] text-slate-500 mt-0.5 tabular-nums flex flex-wrap items-center gap-1">
                                              <span>
                                                Base <strong>{formatNumber(item.baseStock)}</strong> → Live{" "}
                                                <strong className="text-slate-800">
                                                  {formatNumber(item.currentStock)} pcs
                                                </strong>
                                              </span>
                                              {item.barcode && (
                                                <span className="font-mono text-[9px] text-slate-500 inline-flex items-center gap-0.5">
                                                  • <Barcode className="w-2.5 h-2.5" />
                                                  {item.barcode}
                                                </span>
                                              )}
                                              {item.hargaNormal > 0 && (
                                                <span>
                                                  •{" "}
                                                  {isPromoSeg &&
                                                  item.hargaPromo &&
                                                  item.hargaPromo < item.hargaNormal ? (
                                                    <>
                                                      <strong className="text-rose-600">
                                                        {formatRupiah(item.hargaPromo)}
                                                      </strong>{" "}
                                                      <span className="line-through text-slate-400">
                                                        {formatRupiah(item.hargaNormal)}
                                                      </span>
                                                    </>
                                                  ) : (
                                                    <strong className="text-slate-700">
                                                      {formatRupiah(item.hargaNormal)}
                                                    </strong>
                                                  )}
                                                </span>
                                              )}
                                            </p>
                                          </div>

                                          <div className="flex flex-col items-end gap-1 shrink-0">
                                            {renderMetricBadge(item)}
                                            <Link
                                              href={buildSaAppProductUrl(item.sku || item.barcode)}
                                              target="_blank"
                                              onClick={(e) => e.stopPropagation()}
                                              className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-[#0E4DA4] text-[#0B3B8C] hover:text-white text-[9px] font-black inline-flex items-center gap-0.5 transition-colors"
                                              title={`Buka SKU ${item.sku} di Katalog App Toko SA`}
                                            >
                                              App SA <ExternalLink className="w-2.5 h-2.5" />
                                            </Link>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* ================================================================
                   MODE 2: FOKUS PENUH 1 DIVISI PILIHAN (BERDAMPINGAN NORMAL VS PROMO)
                   ================================================================ */
                <div
                  className={
                    priceSegment === "SPLIT"
                      ? "grid grid-cols-1 xl:grid-cols-2 gap-4"
                      : "flex flex-col gap-3"
                  }
                >
                  {(priceSegment === "SPLIT"
                    ? (["NORMAL", "PROMO"] as const)
                    : priceSegment === "NORMAL"
                      ? (["NORMAL"] as const)
                      : (["PROMO"] as const)
                  ).map((seg) => {
                    const isPromoSeg = seg === "PROMO";
                    const focusList: ArticleMovementItem[] = isPromoSeg
                      ? segmentedTop10.promoByDiv[selectedDivision] || []
                      : segmentedTop10.normalByDiv[selectedDivision] || [];
                    const focusSkuList = isPromoSeg
                      ? segmentedTop10Skus.promoByDiv[selectedDivision] || []
                      : segmentedTop10Skus.normalByDiv[selectedDivision] || [];
                    const isEmptyFocus = top10Level === "SKU" ? focusSkuList.length === 0 : focusList.length === 0;
                    const divCnt = segmentedTop10.countsByDiv[selectedDivision] || {
                      normalArticles: 0,
                      promoArticles: 0,
                      normalStock: 0,
                      promoStock: 0,
                      normalOut: 0,
                      promoOut: 0,
                    };

                    return (
                      <div
                        key={`focus-${seg}`}
                        className={`rounded-2xl border overflow-hidden flex flex-col bg-white ${
                          isPromoSeg ? "border-rose-200" : "border-blue-200"
                        }`}
                      >
                        <div
                          className={`px-4 py-3 flex items-center justify-between gap-2 text-white ${
                            isPromoSeg
                              ? "bg-gradient-to-r from-rose-600 to-amber-600"
                              : "bg-gradient-to-r from-[#082A6B] to-[#0E4DA4]"
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            {isPromoSeg ? <BadgePercent className="w-4 h-4" /> : <Tag className="w-4 h-4" />}
                            <div>
                              <h3 className="text-sm font-black">
                                {isPromoSeg
                                  ? `Top 10 PRODUK PROMO — ${activeDivStats?.label}`
                                  : `Top 10 NORMAL PRICE — ${activeDivStats?.label}`}
                              </h3>
                              <p className="text-[11px] text-white/85">
                                {isPromoSeg
                                  ? `${formatNumber(divCnt.promoArticles)} Artikel Promo • Live ${formatNumber(divCnt.promoStock)} pcs`
                                  : `${formatNumber(divCnt.normalArticles)} Artikel Normal • Live ${formatNumber(divCnt.normalStock)} pcs`}
                              </p>
                            </div>
                          </div>
                          {!isPromoSeg && (
                            <button
                              type="button"
                              onClick={handleExportNormalPricePdf}
                              disabled={exportingPdf}
                              className="px-3 py-1.5 rounded-xl bg-white/15 hover:bg-white/25 text-white border border-white/25 text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 shrink-0"
                            >
                              {exportingPdf ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <FileText className="w-3.5 h-3.5" />
                              )}
                              <span>{exportingPdf ? "Merakit PDF..." : "Tarik PDF"}</span>
                            </button>
                          )}
                        </div>

                        {isEmptyFocus ? (
                          <div className="p-10 text-center flex flex-col items-center gap-2 bg-slate-50/60">
                            <AlertTriangle className="w-6 h-6 text-amber-500" />
                            <p className="text-xs sm:text-sm font-bold text-slate-800">
                              {kpis?.isBaseStage && top10Tab === "top10Out"
                                ? `Base Data ${activeDivStats?.label} (${isPromoSeg ? "Promo" : "Normal Price"}) sudah terkunci hari ini.`
                                : `Belum ada ${top10Level === "SKU" ? "SKU" : "artikel"} ${isPromoSeg ? "Produk Promo" : "Normal Price"} pada kategori ini.`}
                            </p>
                            {kpis?.isBaseStage && top10Tab === "top10Out" && (
                              <button
                                type="button"
                                onClick={() => setTop10Tab("top10HighestStock")}
                                className="mt-1 px-4 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold cursor-pointer"
                              >
                                Tampilkan Top 10 Stok Terbanyak Sekarang
                              </button>
                            )}
                          </div>
                        ) : top10Level === "SKU" ? (
                          <div
                            className={
                              priceSegment === "SPLIT"
                                ? "divide-y divide-slate-100"
                                : "grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5"
                            }
                          >
                            {focusSkuList.map((skuItem, idx) => {
                              const rank = skuItem.rank || idx + 1;
                              const rankColor =
                                rank === 1
                                  ? "bg-amber-400 text-amber-950"
                                  : rank === 2
                                    ? "bg-slate-300 text-slate-900"
                                    : rank === 3
                                      ? "bg-orange-300 text-orange-950"
                                      : "bg-slate-100 text-slate-700";
                              return (
                                <Link
                                  key={`focus-sku-${seg}-${skuItem.sku}-${rank}`}
                                  href={buildSaAppProductUrl(skuItem.sku)}
                                  target="_blank"
                                  className={`text-left flex items-center gap-3 p-3 transition-all group ${
                                    priceSegment === "SPLIT"
                                      ? "w-full hover:bg-blue-50/40"
                                      : "rounded-2xl border border-slate-200 bg-white hover:border-[#0E4DA4] hover:shadow-sm"
                                  }`}
                                >
                                  <div
                                    className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${rankColor}`}
                                  >
                                    #{rank}
                                  </div>
                                  <SafeProductThumb
                                    src={skuItem.imageUrl}
                                    alt={skuItem.description}
                                    sizeClass="w-11 h-14"
                                    iconClass="w-5 h-5 text-slate-400"
                                    onPreview={(src) =>
                                      setLightboxPhoto({
                                        src,
                                        title: skuItem.description,
                                        subtitle: `SKU ${skuItem.sku} • ${skuItem.color} / Size ${skuItem.size}`,
                                        sku: skuItem.sku,
                                        barcode: skuItem.barcode,
                                        priceText:
                                          skuItem.hargaPromo && skuItem.hargaPromo < skuItem.hargaNormal
                                            ? `${formatRupiah(skuItem.hargaPromo)} (Normal ${formatRupiah(skuItem.hargaNormal)})`
                                            : skuItem.hargaNormal > 0
                                              ? formatRupiah(skuItem.hargaNormal)
                                              : undefined,
                                      })
                                    }
                                  />
                                  <div className="flex-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono text-[10px] font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                                        SKU: {skuItem.sku}
                                      </span>
                                      <span className="text-[10px] font-black px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-800 border border-indigo-200">
                                        {skuItem.color} • Size {skuItem.size}
                                      </span>
                                      {skuItem.barcode && (
                                        <span className="font-mono text-[10px] text-slate-500 inline-flex items-center gap-0.5">
                                          <Barcode className="w-3 h-3" />
                                          {skuItem.barcode}
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs sm:text-sm font-black text-slate-900 truncate mt-1 group-hover:text-[#0E4DA4]">
                                      {skuItem.description}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                                      <span>
                                        Base <strong className="text-slate-700">{formatNumber(skuItem.baseStock)}</strong> → Live{" "}
                                        <strong className="text-slate-900">{formatNumber(skuItem.currentStock)} pcs</strong>
                                      </span>
                                      {skuItem.hargaNormal > 0 && (
                                        <span>
                                          •{" "}
                                          {isPromoSeg && skuItem.hargaPromo && skuItem.hargaPromo < skuItem.hargaNormal ? (
                                            <>
                                              <strong className="text-rose-600">{formatRupiah(skuItem.hargaPromo)}</strong>{" "}
                                              <span className="line-through text-slate-400">
                                                {formatRupiah(skuItem.hargaNormal)}
                                              </span>
                                            </>
                                          ) : (
                                            <strong className="text-slate-700">{formatRupiah(skuItem.hargaNormal)}</strong>
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div className="flex flex-col items-end gap-1 shrink-0">
                                    {renderMetricBadge(skuItem)}
                                    <span className="text-[10px] font-black text-[#0E4DA4] flex items-center gap-0.5">
                                      App SA <ExternalLink className="w-3 h-3" />
                                    </span>
                                  </div>
                                </Link>
                              );
                            })}
                          </div>
                        ) : (
                          <div
                            className={
                              priceSegment === "SPLIT"
                                ? "divide-y divide-slate-100"
                                : "grid grid-cols-1 md:grid-cols-2 gap-3 p-3.5"
                            }
                          >
                            {focusList.map((item, idx) => {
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
                                  key={`focus-${seg}-${item.division}-${item.article}-${rank}`}
                                  onClick={() => setInspectedArticle(item)}
                                  className={`text-left flex items-center gap-3 p-3 transition-all group cursor-pointer ${
                                    priceSegment === "SPLIT"
                                      ? "w-full hover:bg-slate-50"
                                      : "rounded-2xl border border-slate-200 bg-white hover:border-slate-400 hover:shadow-sm"
                                  }`}
                                >
                                  <div
                                    className={`w-8 h-8 rounded-xl font-black text-xs flex items-center justify-center shrink-0 ${rankColor}`}
                                  >
                                    #{rank}
                                  </div>

                                  <SafeProductThumb
                                    src={item.imageUrl}
                                    alt={item.description}
                                    sizeClass="w-11 h-14"
                                    iconClass="w-5 h-5 text-slate-400"
                                    onPreview={(src) =>
                                      setLightboxPhoto({
                                        src,
                                        title: item.description,
                                        subtitle: `${item.article} • SKU ${item.sku}`,
                                        sku: item.sku,
                                        barcode: item.barcode,
                                        priceText:
                                          item.hargaPromo && item.hargaPromo < item.hargaNormal
                                            ? `${formatRupiah(item.hargaPromo)} (Normal ${formatRupiah(item.hargaNormal)})`
                                            : item.hargaNormal > 0
                                              ? formatRupiah(item.hargaNormal)
                                              : undefined,
                                      })
                                    }
                                  />

                                  <div className="flex-1 min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className="font-mono text-[10px] font-black bg-slate-900 text-white px-1.5 py-0.5 rounded">
                                        {item.article}
                                      </span>
                                      <span className="font-mono text-[10px] font-bold bg-blue-50 text-blue-800 border border-blue-200 px-1.5 py-0.5 rounded">
                                        SKU: {item.sku}
                                      </span>
                                      <span className="text-[10px] text-slate-400 font-semibold">
                                        {item.variantCount} SKU ({item.colors?.length || 1} warna)
                                      </span>
                                      {isPromoSeg ? (
                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-rose-100 text-rose-700">
                                          {item.diskon || "PROMO"}
                                        </span>
                                      ) : (
                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 border border-blue-200">
                                          NORMAL PRICE
                                        </span>
                                      )}
                                    </div>
                                    <p className="text-xs sm:text-sm font-black text-slate-900 truncate mt-1 group-hover:text-indigo-700">
                                      {item.description}
                                    </p>
                                    <div className="flex flex-wrap items-center gap-1.5 mt-0.5 text-[11px] text-slate-500">
                                      <span>
                                        Base <strong className="text-slate-700">{formatNumber(item.baseStock)}</strong> → Live{" "}
                                        <strong className="text-slate-900">{formatNumber(item.currentStock)} pcs</strong>
                                      </span>
                                      {item.barcode && (
                                        <span className="font-mono text-[10px] text-slate-500 inline-flex items-center gap-0.5">
                                          • <Barcode className="w-3 h-3" />
                                          {item.barcode}
                                        </span>
                                      )}
                                      {item.hargaNormal > 0 && (
                                        <span>
                                          •{" "}
                                          {isPromoSeg && item.hargaPromo && item.hargaPromo < item.hargaNormal ? (
                                            <>
                                              <strong className="text-rose-600">{formatRupiah(item.hargaPromo)}</strong>{" "}
                                              <span className="line-through text-slate-400">
                                                {formatRupiah(item.hargaNormal)}
                                              </span>
                                            </>
                                          ) : (
                                            <strong className="text-slate-700">{formatRupiah(item.hargaNormal)}</strong>
                                          )}
                                        </span>
                                      )}
                                    </div>
                                  </div>

                                  <div className="flex flex-col items-end gap-1 shrink-0">
                                    {renderMetricBadge(item)}
                                    <Link
                                      href={buildSaAppProductUrl(item.sku || item.barcode)}
                                      target="_blank"
                                      onClick={(e) => e.stopPropagation()}
                                      className="px-2 py-0.5 rounded-md bg-blue-50 hover:bg-[#0E4DA4] text-[#0B3B8C] hover:text-white text-[10px] font-black flex items-center gap-0.5 transition-colors"
                                    >
                                      App SA <ExternalLink className="w-3 h-3" />
                                    </Link>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Tabel Lengkap Penelusuran Artikel, Detail SKU, & Arsip Mingguan */}
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-[0_1px_3px_rgba(15,23,42,0.04)] overflow-hidden">
              <div className="p-4 border-b border-slate-200 flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailTab("articles")}
                    className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "articles" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Semua Artikel ({formatNumber(filteredArticles.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("skus")}
                    className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "skus" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Detail Per-SKU ({formatNumber(filteredSkus.length)})
                  </button>
                  <button
                    type="button"
                    onClick={() => setDetailTab("archive")}
                    className={`px-3.5 py-2 rounded-xl text-xs font-black cursor-pointer transition-colors ${
                      detailTab === "archive" ? "bg-slate-900 text-white" : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    }`}
                  >
                    Arsip Mingguan ({weeklyArchive.length})
                  </button>
                </div>

                {detailTab !== "archive" && (
                  <div className="flex flex-wrap items-center gap-2">
                    <div className="relative flex-1 sm:w-72">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder="Cari artikel, SKU, warna, produk..."
                        className="w-full pl-9 pr-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900"
                      />
                    </div>
                    <select
                      value={tablePriceFilter}
                      onChange={(e) => setTablePriceFilter(e.target.value as any)}
                      className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="all">Semua Harga</option>
                      <option value="normal">Normal Price Saja</option>
                      <option value="promo">Produk Promo Saja</option>
                    </select>
                    <select
                      value={statusFilter}
                      onChange={(e) => setStatusFilter(e.target.value as any)}
                      className="px-3 py-2 text-xs font-bold bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-slate-900"
                    >
                      <option value="all">Semua Status</option>
                      <option value="out">Ada Keluar (-)</option>
                      <option value="in">Ada Masuk (+)</option>
                      <option value="new">New Arrival</option>
                      <option value="critical">Stok Kritis</option>
                      <option value="empty">Stok Habis (0)</option>
                    </select>
                  </div>
                )}
              </div>

              {detailTab === "archive" ? (
                <div className="p-6">
                  {weeklyArchive.length === 0 ? (
                    <p className="text-xs text-slate-500 text-center py-8">
                      Belum ada arsip minggu sebelumnya. Arsip otomatis tersimpan setiap kali Anda menekan <strong>Set Base Baru</strong> setelah siklus perbandingan mingguan berjalan.
                    </p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {weeklyArchive.map((arc: any, idx: number) => (
                        <div key={idx} className="p-4 rounded-2xl border border-slate-200 bg-slate-50">
                          <div className="flex items-center justify-between text-xs font-black text-slate-900">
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
                        <tr className="bg-slate-50/90 text-[10px] font-black uppercase tracking-wider text-slate-500 border-b border-slate-200">
                          <th className="py-3 px-4">Produk SUKO</th>
                          <th className="py-3 px-3">Divisi Valid</th>
                          {detailTab === "skus" && <th className="py-3 px-3">Warna / Size</th>}
                          <th className="py-3 px-3 text-right">Base Qty</th>
                          <th className="py-3 px-3 text-right">Live Qty</th>
                          <th className="py-3 px-3 text-right">Keluar (-)</th>
                          <th className="py-3 px-4 text-right">Masuk (+)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 text-xs">
                        {pagedList.length === 0 ? (
                          <tr>
                            <td colSpan={detailTab === "skus" ? 7 : 6} className="py-12 text-center text-slate-400 font-semibold">
                              Tidak ada data yang cocok dengan filter pencarian.
                            </td>
                          </tr>
                        ) : (
                          pagedList.map((row: any, i: number) => (
                            <tr
                              key={`${row.sku}-${row.article}-${i}`}
                              onClick={() => {
                                if (detailTab === "articles") {
                                  setInspectedArticle(row);
                                } else {
                                  const parent =
                                    articleLookup.get(`${row.division}::${row.article}`) ||
                                    articleLookup.get(row.article);
                                  if (parent) setInspectedArticle(parent);
                                }
                              }}
                              className="hover:bg-slate-50/90 cursor-pointer transition-colors"
                            >
                              <td className="py-2.5 px-4">
                                <div className="flex items-center gap-3">
                                  <SafeProductThumb
                                    src={row.imageUrl}
                                    alt={row.description}
                                    sizeClass="w-9 h-11"
                                    iconClass="w-4 h-4 text-slate-300"
                                    onPreview={(src) =>
                                      setLightboxPhoto({
                                        src,
                                        title: row.description,
                                        subtitle: `${row.article} • SKU ${row.sku}`,
                                        sku: row.sku,
                                        barcode: row.barcode,
                                        priceText:
                                          row.hargaPromo && row.hargaPromo < row.hargaNormal
                                            ? `${formatRupiah(row.hargaPromo)} (Normal ${formatRupiah(row.hargaNormal)})`
                                            : row.hargaNormal > 0
                                              ? formatRupiah(row.hargaNormal)
                                              : undefined,
                                      })
                                    }
                                  />
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <p className="font-bold text-slate-900 truncate max-w-[230px] sm:max-w-md">
                                        {row.description}
                                      </p>
                                      {row.isNewArrival && (
                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-emerald-100 text-emerald-800">
                                          <Sparkles className="w-2.5 h-2.5 inline mr-0.5" />
                                          BARU
                                        </span>
                                      )}
                                      {row.isBulkPullback && (
                                        <span className="text-[9px] font-black px-1.5 py-0.5 rounded bg-amber-100 text-amber-800">
                                          ⚠️ Pullback
                                        </span>
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-500 mt-0.5">
                                      <span>
                                        ART: <strong>{row.article}</strong> • SKU: <strong className="text-slate-800">{row.sku}</strong>
                                      </span>
                                      {row.barcode && (
                                        <span className="inline-flex items-center gap-0.5 text-slate-500">
                                          • <Barcode className="w-3 h-3" />
                                          {row.barcode}
                                        </span>
                                      )}
                                      {detailTab === "articles" && row.variantCount ? (
                                        <span>• {row.variantCount} SKU</span>
                                      ) : null}
                                      <Link
                                        href={buildSaAppProductUrl(row.sku || row.barcode)}
                                        target="_blank"
                                        onClick={(e) => e.stopPropagation()}
                                        className="px-1.5 py-0.2 rounded bg-blue-50 hover:bg-[#0E4DA4] text-[#0B3B8C] hover:text-white font-sans font-black inline-flex items-center gap-0.5 transition-colors"
                                      >
                                        App SA <ExternalLink className="w-2.5 h-2.5" />
                                      </Link>
                                    </div>
                                  </div>
                                </div>
                              </td>
                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <span
                                  className={`text-[10px] font-extrabold px-2 py-0.5 rounded-md border ${
                                    DIVISION_THEME_MAP[row.division]?.pillClass ||
                                    "bg-slate-100 text-slate-700 border-slate-200"
                                  }`}
                                >
                                  {row.divisionLabel}
                                </span>
                              </td>
                              {detailTab === "skus" && (
                                <td className="py-2.5 px-3 whitespace-nowrap font-bold text-slate-700">
                                  {row.color} • {row.size}
                                </td>
                              )}
                              <td className="py-2.5 px-3 text-right font-semibold text-slate-500 tabular-nums">
                                {formatNumber(row.baseStock)}
                              </td>
                              <td className="py-2.5 px-3 text-right font-black tabular-nums">
                                <span
                                  className={
                                    row.currentStock <= 0
                                      ? "text-rose-500"
                                      : row.currentStock <= 5
                                      ? "text-amber-600"
                                      : "text-slate-900"
                                  }
                                >
                                  {formatNumber(row.currentStock)}
                                </span>
                              </td>
                              <td className="py-2.5 px-3 text-right font-black tabular-nums">
                                {row.weekOut > 0 ? (
                                  <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-700">
                                    -{formatNumber(row.weekOut)}
                                  </span>
                                ) : (
                                  <span className="text-slate-300">0</span>
                                )}
                              </td>
                              <td className="py-2.5 px-4 text-right font-black tabular-nums">
                                {row.weekIn > 0 ? (
                                  <span className="px-2 py-0.5 rounded-md bg-emerald-50 border border-emerald-200 text-emerald-700">
                                    +{formatNumber(row.weekIn)}
                                  </span>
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
                    <div className="p-3.5 border-t border-slate-200 bg-slate-50/70 flex items-center justify-between text-xs">
                      <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage((p) => Math.max(1, p - 1))}
                        className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
                      >
                        Sebelumnya
                      </button>
                      <span className="font-bold text-slate-500">
                        Hal {page} dari {totalPages} ({formatNumber(activeList.length)} baris)
                      </span>
                      <button
                        type="button"
                        disabled={page >= totalPages}
                        onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                        className="px-3.5 py-1.5 rounded-xl bg-white border border-slate-200 font-bold text-slate-700 disabled:opacity-40 cursor-pointer"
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
