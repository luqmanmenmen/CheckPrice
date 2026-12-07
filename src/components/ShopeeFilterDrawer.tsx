"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  SlidersHorizontal,
  X,
  Check,
  Search,
  ChevronDown,
  ChevronUp,
  ArrowUpDown,
  ArrowUp,
  ArrowDown,
  Tag,
  RotateCcw,
  Store,
  Sparkles,
} from "lucide-react";
import {
  BrandGroupKey,
  CategoryKey,
  GenderKey,
  BRAND_GROUP_OPTIONS,
  MUKU_SUB_BRANDS,
  CATEGORY_OPTIONS,
  CATEGORY_LABELS,
  GENDER_OPTIONS,
  GENDER_LABELS,
  SubBrandCount,
  getBrandGroupMeta,
} from "@/lib/productTaxonomy";
import { BrandLogoBadge } from "@/components/BrandLogoBadge";

export type PriceSortValue = "DEFAULT" | "ASC" | "DESC";
export type QuickResultFilter = "ALL" | "STOCK" | "PROMO";

export interface CatalogFilterPayload {
  brandGroup: BrandGroupKey;
  subBrand: string;
  category: CategoryKey;
  gender: GenderKey;
  minPrice: number;
  maxPrice: number;
  priceSort: PriceSortValue;
  resultFilter: QuickResultFilter;
}

export const SHOPEE_PRICE_PRESETS = [
  { id: "UNDER_100K", label: "≤ Rp 100rb", min: 0, max: 100000 },
  { id: "100K_200K", label: "Rp 100rb – 200rb", min: 100001, max: 200000 },
  { id: "200K_300K", label: "Rp 200rb – 300rb", min: 200001, max: 300000 },
  { id: "OVER_300K", label: "> Rp 300rb", min: 300001, max: 0 },
] as const;

export function parseNominalRp(raw: string): number {
  const clean = String(raw || "").trim();
  if (!clean) return 0;
  const digits = clean.replace(/[^0-9]/g, "");
  return digits ? Math.max(0, parseInt(digits, 10) || 0) : 0;
}

export function formatNominalInput(raw: string | number): string {
  const num = typeof raw === "number" ? Math.max(0, Math.round(raw)) : parseNominalRp(raw);
  return num > 0 ? num.toLocaleString("id-ID") : "";
}

export function formatPriceRangeBadge(
  minPrice: number,
  maxPrice: number,
  priceSort: PriceSortValue = "DEFAULT"
): string {
  const parts: string[] = [];
  if (minPrice > 0 && maxPrice > 0) {
    parts.push(`Rp ${minPrice.toLocaleString("id-ID")}–${maxPrice.toLocaleString("id-ID")}`);
  } else if (minPrice > 0) {
    parts.push(`≥ Rp ${minPrice.toLocaleString("id-ID")}`);
  } else if (maxPrice > 0) {
    parts.push(`≤ Rp ${maxPrice.toLocaleString("id-ID")}`);
  }
  if (priceSort === "ASC") parts.push("Termurah ↑");
  else if (priceSort === "DESC") parts.push("Termahal ↓");
  return parts.join(" • ");
}

export function countActiveCatalogFilters(f: CatalogFilterPayload): number {
  let n = 0;
  if (f.brandGroup !== "ALL") n += 1;
  if (f.subBrand) n += 1;
  if (f.category !== "ALL") n += 1;
  if (f.gender !== "ALL") n += 1;
  if (f.minPrice > 0 || f.maxPrice > 0) n += 1;
  if (f.priceSort !== "DEFAULT") n += 1;
  if (f.resultFilter !== "ALL") n += 1;
  return n;
}

function SelectedCornerCheck() {
  return (
    <span
      aria-hidden="true"
      className="pointer-events-none absolute top-0 right-0 w-4 h-4 bg-orange-600 text-white rounded-bl-lg rounded-tr-[7px] flex items-center justify-center shadow-2xs"
    >
      <Check className="w-2.5 h-2.5 stroke-[3]" />
    </span>
  );
}

interface ShopeeSortFilterBarProps {
  filters: CatalogFilterPayload;
  onOpenDrawer: () => void;
  onQuickSortChange: (nextSort: PriceSortValue) => void;
  onQuickPromoToggle: () => void;
  onQuickRelatedClick: () => void;
  onQuickPriceRangeApply: (minPrice: number, maxPrice: number) => void;
  onRemoveFilter: (key: "brandGroup" | "subBrand" | "category" | "gender" | "price" | "sort" | "resultFilter") => void;
  onResetAll: () => void;
  onSelectCategoryQuick: (cat: CategoryKey) => void;
  taxonomyCategoryCounts?: Record<string, number> | null;
  renderCategoryIcon?: (catKey: CategoryKey, className?: string) => React.ReactNode;
}

/**
 * Bar Sort & Filter Ringkas bergaya Shopee:
 * 1 baris utama [ Terkait | Promo | Harga ↕ | Filter (N) ] + input nominal harga langsung + strip kategori + chip aktif.
 */
export function ShopeeSortFilterBar({
  filters,
  onOpenDrawer,
  onQuickSortChange,
  onQuickPromoToggle,
  onQuickRelatedClick,
  onQuickPriceRangeApply,
  onRemoveFilter,
  onResetAll,
  onSelectCategoryQuick,
  taxonomyCategoryCounts,
  renderCategoryIcon,
}: ShopeeSortFilterBarProps) {
  const [inlineMinText, setInlineMinText] = useState(() => formatNominalInput(filters.minPrice));
  const [inlineMaxText, setInlineMaxText] = useState(() => formatNominalInput(filters.maxPrice));

  useEffect(() => {
    setInlineMinText(formatNominalInput(filters.minPrice));
  }, [filters.minPrice]);

  useEffect(() => {
    setInlineMaxText(formatNominalInput(filters.maxPrice));
  }, [filters.maxPrice]);

  const applyInlineNominalValues = (rawMin: number, rawMax: number) => {
    let minVal = Math.max(0, rawMin);
    let maxVal = Math.max(0, rawMax);
    if (maxVal > 0 && minVal > maxVal) {
      const tmp = minVal;
      minVal = maxVal;
      maxVal = tmp;
    }
    setInlineMinText(formatNominalInput(minVal));
    setInlineMaxText(formatNominalInput(maxVal));
    onQuickPriceRangeApply(minVal, maxVal);
  };

  const handleSubmitInlinePrice = (e: React.FormEvent) => {
    e.preventDefault();
    applyInlineNominalValues(parseNominalRp(inlineMinText), parseNominalRp(inlineMaxText));
  };
  const activeCount = countActiveCatalogFilters(filters);
  const isRelatedActive = filters.priceSort === "DEFAULT" && filters.resultFilter !== "PROMO";
  const isPromoActive = filters.resultFilter === "PROMO";
  const isPriceSortActive = filters.priceSort !== "DEFAULT";

  const handleCyclePriceSort = () => {
    if (filters.priceSort === "DEFAULT") onQuickSortChange("ASC");
    else if (filters.priceSort === "ASC") onQuickSortChange("DESC");
    else onQuickSortChange("DEFAULT");
  };

  const activeChips: Array<{
    key: "brandGroup" | "subBrand" | "category" | "gender" | "price" | "sort" | "resultFilter";
    label: string;
    tone: string;
  }> = [];

  if (filters.brandGroup !== "ALL") {
    const meta = getBrandGroupMeta(filters.brandGroup);
    activeChips.push({
      key: "brandGroup",
      label:
        filters.brandGroup === "SUKO" || filters.brandGroup === "ZES"
          ? `Merk: ${meta.shortLabel} (Monostore)`
          : `Toko: ${meta.shortLabel}`,
      tone: "bg-blue-50 text-blue-800 border-blue-200",
    });
  }
  if (filters.subBrand) {
    activeChips.push({
      key: "subBrand",
      label: `Merk: ${filters.subBrand}`,
      tone: "bg-orange-50 text-orange-800 border-orange-200",
    });
  }
  if (filters.category !== "ALL") {
    activeChips.push({
      key: "category",
      label: `Kategori: ${CATEGORY_LABELS[filters.category]}`,
      tone: "bg-indigo-50 text-indigo-800 border-indigo-200",
    });
  }
  if (filters.minPrice > 0 || filters.maxPrice > 0) {
    activeChips.push({
      key: "price",
      label: `Harga: ${formatPriceRangeBadge(filters.minPrice, filters.maxPrice)}`,
      tone: "bg-emerald-50 text-emerald-800 border-emerald-200",
    });
  }
  if (filters.priceSort !== "DEFAULT") {
    activeChips.push({
      key: "sort",
      label: filters.priceSort === "ASC" ? "Urut: Termurah ↑" : "Urut: Termahal ↓",
      tone: "bg-sky-50 text-sky-800 border-sky-200",
    });
  }
  if (filters.gender !== "ALL") {
    activeChips.push({
      key: "gender",
      label: `Segmen: ${GENDER_LABELS[filters.gender]}`,
      tone: "bg-purple-50 text-purple-800 border-purple-200",
    });
  }
  if (filters.resultFilter !== "ALL") {
    activeChips.push({
      key: "resultFilter",
      label: filters.resultFilter === "PROMO" ? "Sedang Promo" : "Ready Stok",
      tone: "bg-rose-50 text-rose-800 border-rose-200",
    });
  }

  return (
    <div className="flex flex-col gap-2 pt-1 border-t border-slate-100">
      {/* Bar Utama Bergaya Shopee: [ Terkait | Promo | Harga ↕ | Filter (N) ] */}
      <div className="grid grid-cols-4 items-stretch rounded-xl border border-slate-200/90 bg-slate-50/70 overflow-hidden divide-x divide-slate-200/80">
        <button
          type="button"
          onClick={onQuickRelatedClick}
          className={`relative py-2.5 px-2 text-xs font-extrabold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            isRelatedActive
              ? "bg-white text-orange-600 shadow-2xs"
              : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
          }`}
        >
          <span>Terkait</span>
          {isRelatedActive && (
            <span className="absolute bottom-0 inset-x-3 h-[2.5px] rounded-t-full bg-orange-600" />
          )}
        </button>

        <button
          type="button"
          onClick={onQuickPromoToggle}
          className={`relative py-2.5 px-2 text-xs font-extrabold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            isPromoActive
              ? "bg-white text-rose-600 shadow-2xs"
              : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
          }`}
        >
          <Tag className="w-3.5 h-3.5 shrink-0" />
          <span>Promo</span>
          {isPromoActive && (
            <span className="absolute bottom-0 inset-x-3 h-[2.5px] rounded-t-full bg-rose-600" />
          )}
        </button>

        <button
          type="button"
          onClick={handleCyclePriceSort}
          className={`relative py-2.5 px-2 text-xs font-extrabold transition-all flex items-center justify-center gap-1 cursor-pointer ${
            isPriceSortActive
              ? "bg-white text-orange-600 shadow-2xs"
              : "text-slate-600 hover:bg-white/70 hover:text-slate-900"
          }`}
          title="Ketuk untuk urutkan Harga Termurah / Termahal"
        >
          <span>
            {filters.priceSort === "ASC"
              ? "Termurah"
              : filters.priceSort === "DESC"
              ? "Termahal"
              : "Harga"}
          </span>
          {filters.priceSort === "ASC" ? (
            <ArrowUp className="w-3.5 h-3.5 text-orange-600 shrink-0" />
          ) : filters.priceSort === "DESC" ? (
            <ArrowDown className="w-3.5 h-3.5 text-orange-600 shrink-0" />
          ) : (
            <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />
          )}
          {isPriceSortActive && (
            <span className="absolute bottom-0 inset-x-3 h-[2.5px] rounded-t-full bg-orange-600" />
          )}
        </button>

        <button
          type="button"
          onClick={onOpenDrawer}
          className={`relative py-2.5 px-2 text-xs font-black transition-all flex items-center justify-center gap-1.5 cursor-pointer ${
            activeCount > 0
              ? "bg-gradient-to-r from-orange-500 to-rose-600 text-white shadow-xs"
              : "bg-white text-slate-800 hover:bg-orange-50 hover:text-orange-700"
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
          <span>Filter</span>
          {activeCount > 0 && (
            <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-white text-orange-600 text-[10px] font-black flex items-center justify-center leading-none tabular-nums shadow-2xs">
              {activeCount}
            </span>
          )}
        </button>
      </div>

      {/* Bar Input Nominal Harga Langsung (Ketik Rp Min - Rp Max instan tanpa harus buka drawer) */}
      <form
        onSubmit={handleSubmitInlinePrice}
        className="flex items-center gap-1.5 rounded-xl border border-slate-200/90 bg-slate-50/90 px-2 py-1.5"
      >
        <span className="text-[10px] font-black text-slate-500 uppercase tracking-tight shrink-0 hidden sm:inline">
          Harga
        </span>
        <div className="relative flex-1 min-w-0">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
            Rp
          </span>
          <input
            type="text"
            inputMode="numeric"
            placeholder="Min (mis. 50.000)"
            value={inlineMinText}
            onChange={(e) => setInlineMinText(formatNominalInput(e.target.value))}
            className="w-full pl-6 pr-5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400/40 focus:border-orange-500"
          />
          {inlineMinText && (
            <button
              type="button"
              onClick={() => applyInlineNominalValues(0, parseNominalRp(inlineMaxText))}
              aria-label="Hapus harga minimum"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <span className="text-slate-400 font-black text-xs shrink-0">—</span>
        <div className="relative flex-1 min-w-0">
          <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
            Rp
          </span>
          <input
            type="text"
            inputMode="numeric"
            placeholder="Max (mis. 200.000)"
            value={inlineMaxText}
            onChange={(e) => setInlineMaxText(formatNominalInput(e.target.value))}
            className="w-full pl-6 pr-5 py-1 rounded-lg border border-slate-200 bg-white text-[11px] font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400/40 focus:border-orange-500"
          />
          {inlineMaxText && (
            <button
              type="button"
              onClick={() => applyInlineNominalValues(parseNominalRp(inlineMinText), 0)}
              aria-label="Hapus harga maksimum"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        <button
          type="submit"
          className="px-2.5 py-1 rounded-lg bg-orange-600 hover:bg-orange-700 text-white text-[11px] font-black shrink-0 transition-colors cursor-pointer shadow-2xs"
        >
          Terapkan
        </button>
      </form>

      {/* Strip Kategori Cepat 1 Baris (Ringkas & Instan 1-Ketuk) */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
        {CATEGORY_OPTIONS.map((cat) => {
          const isActive = filters.category === cat.key;
          const countVal = taxonomyCategoryCounts?.[cat.key];
          return (
            <button
              key={cat.key}
              type="button"
              onClick={() => onSelectCategoryQuick(cat.key)}
              className={`text-[11px] font-bold px-2.5 py-1.5 rounded-full border transition-all whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1.5 ${
                isActive
                  ? "bg-orange-600 text-white border-orange-600 shadow-xs"
                  : "bg-white text-slate-700 border-slate-200 hover:border-orange-300 hover:text-orange-700"
              }`}
            >
              {renderCategoryIcon &&
                renderCategoryIcon(
                  cat.key,
                  `w-3.5 h-3.5 shrink-0 ${isActive ? "text-amber-200" : "text-slate-400"}`
                )}
              <span>{cat.shortLabel}</span>
              {typeof countVal === "number" && (filters.category === "ALL" || isActive) && countVal > 0 && (
                <span
                  className={`text-[9px] px-1.5 py-0.2 rounded-full tabular-nums ${
                    isActive ? "bg-white/20 text-white" : "bg-slate-100 text-slate-500"
                  }`}
                >
                  {countVal.toLocaleString("id-ID")}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Strip Chip Filter Aktif (Muncul otomatis saat ≥1 filter aktif — 1-tap hapus per filter!) */}
      {activeChips.length > 0 && (
        <div className="flex items-center gap-1.5 overflow-x-auto pt-0.5">
          <span className="text-[10px] font-extrabold text-slate-400 uppercase shrink-0">Aktif:</span>
          {activeChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={() => onRemoveFilter(chip.key)}
              className={`inline-flex items-center gap-1 text-[10px] font-extrabold px-2.5 py-1 rounded-full border whitespace-nowrap shrink-0 cursor-pointer transition-all hover:opacity-80 ${chip.tone}`}
            >
              <span>{chip.label}</span>
              <X className="w-3 h-3 shrink-0" />
            </button>
          ))}
          <button
            type="button"
            onClick={onResetAll}
            className="inline-flex items-center gap-1 text-[10px] font-black text-rose-600 hover:text-rose-700 px-2 py-1 rounded-full bg-rose-50 hover:bg-rose-100 border border-rose-200 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RotateCcw className="w-2.5 h-2.5" />
            <span>Hapus Semua</span>
          </button>
        </div>
      )}
    </div>
  );
}

interface ShopeeFilterDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  currentFilters: CatalogFilterPayload;
  onApply: (next: CatalogFilterPayload) => void;
  brandCounts?: Record<string, number> | null;
  categoryCounts?: Record<string, number> | null;
  genderCounts?: Record<string, number> | null;
  subBrandCounts?: SubBrandCount[] | null;
  renderCategoryIcon?: (catKey: CategoryKey, className?: string) => React.ReactNode;
}

/**
 * Slide-Over Filter Drawer Bergaya Shopee (Kanan ke Kiri, Draft State + Sticky Footer "Atur Ulang" & "Pakai")
 * Mendukung penuh: Toko, Kategori, Merk (Smart Monostore 1 Merk vs Multibrand 488+ Searchable), Batas Harga, Segmen, & Status.
 */
export function ShopeeFilterDrawer({
  isOpen,
  onClose,
  currentFilters,
  onApply,
  brandCounts,
  categoryCounts,
  genderCounts,
  subBrandCounts,
  renderCategoryIcon,
}: ShopeeFilterDrawerProps) {
  const [mounted, setMounted] = useState(false);
  const [draft, setDraft] = useState<CatalogFilterPayload>(currentFilters);
  const [minText, setMinText] = useState("");
  const [maxText, setMaxText] = useState("");
  const [brandQuery, setBrandQuery] = useState("");
  const [showAllCats, setShowAllCats] = useState(false);
  const [showAllBrands, setShowAllBrands] = useState(false);
  const wasOpenRef = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setMounted(true);
  }, []);

  // Hanya sinkronkan draft saat drawer BARU dibuka (false -> true) agar ketikan nominal harga tidak hilang saat parent re-render
  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setDraft(currentFilters);
      setMinText(formatNominalInput(currentFilters.minPrice));
      setMaxText(formatNominalInput(currentFilters.maxPrice));
      setBrandQuery("");
      setShowAllBrands(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, currentFilters]);

  useEffect(() => {
    if (!isOpen) return undefined;
    document.body.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = "";
      window.removeEventListener("keydown", onKey);
    };
  }, [isOpen]);

  const allSubBrands = useMemo<SubBrandCount[]>(() => {
    if (subBrandCounts && subBrandCounts.length > 0) return subBrandCounts;
    return MUKU_SUB_BRANDS.map((name) => ({ name, count: 0, photoCount: 0 }));
  }, [subBrandCounts]);

  const filteredBrands = useMemo(() => {
    const q = brandQuery.trim().toUpperCase();
    if (!q) return showAllBrands ? allSubBrands : allSubBrands.slice(0, 12);
    return allSubBrands.filter((b) => b.name.toUpperCase().includes(q)).slice(0, 60);
  }, [allSubBrands, brandQuery, showAllBrands]);

  const isMonostoreDraft = draft.brandGroup === "SUKO" || draft.brandGroup === "ZES";
  const visibleCategories = showAllCats ? CATEGORY_OPTIONS : CATEGORY_OPTIONS.slice(0, 7);

  const syncPriceFromInputs = (nextMinStr: string, nextMaxStr: string) => {
    const pMin = parseNominalRp(nextMinStr);
    const pMax = parseNominalRp(nextMaxStr);
    setDraft((prev) => ({ ...prev, minPrice: pMin, maxPrice: pMax }));
  };

  const handleResetDraft = () => {
    const clean: CatalogFilterPayload = {
      brandGroup: "ALL",
      subBrand: "",
      category: "ALL",
      gender: "ALL",
      minPrice: 0,
      maxPrice: 0,
      priceSort: "DEFAULT",
      resultFilter: "ALL",
    };
    setDraft(clean);
    setMinText("");
    setMaxText("");
    setBrandQuery("");
  };

  const handleApplyDraft = () => {
    let finalMin = parseNominalRp(minText);
    let finalMax = parseNominalRp(maxText);
    if (finalMax > 0 && finalMin > finalMax) {
      const tmp = finalMin;
      finalMin = finalMax;
      finalMax = tmp;
    }
    onApply({
      ...draft,
      minPrice: finalMin,
      maxPrice: finalMax,
    });
    onClose();
  };

  if (!mounted || !isOpen) return null;

  const draftActiveCount = countActiveCatalogFilters(draft);

  return createPortal(
    <div className="fixed inset-0 z-[99980] flex justify-end">
      {/* Backdrop gelap halus */}
      <div
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/55 backdrop-blur-[2px] animate-in fade-in duration-200"
      />

      {/* Drawer Panel Kanan bergaya Shopee */}
      <aside
        role="dialog"
        aria-modal="true"
        aria-label="Filter Pencarian Produk"
        className="relative z-10 w-[89vw] max-w-[410px] h-[100dvh] bg-white shadow-2xl flex flex-col animate-in slide-in-from-right duration-250"
      >
        {/* Header Sticky */}
        <div className="px-4 py-3.5 border-b border-slate-100 bg-gradient-to-r from-orange-500 via-orange-600 to-rose-600 text-white flex items-center justify-between shrink-0 pt-[max(0.875rem,env(safe-area-inset-top))]">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="w-4 h-4 text-amber-200" />
            <h2 className="text-sm font-black tracking-wide uppercase">Filter Pencarian</h2>
            {draftActiveCount > 0 && (
              <span className="bg-white/20 text-white text-[10px] font-black px-2 py-0.5 rounded-full tabular-nums">
                {draftActiveCount} aktif
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup filter"
            className="p-1.5 rounded-full bg-white/15 hover:bg-white/25 text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body Scrollable */}
        <div className="flex-1 overflow-y-auto divide-y divide-slate-100 px-4 py-2 space-y-1">
          {/* 1. TOKO / KONSEP */}
          <section className="py-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
                <Store className="w-3.5 h-3.5 text-orange-600" />
                Toko / Konsep
              </h3>
              <span className="text-[10px] font-semibold text-slate-400">Monostore & Multibrand</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {BRAND_GROUP_OPTIONS.map((opt) => {
                const isSelected = draft.brandGroup === opt.key;
                const cnt = brandCounts?.[opt.key];
                const isMono = opt.key === "SUKO" || opt.key === "ZES";
                return (
                  <button
                    key={opt.key}
                    type="button"
                    onClick={() => {
                      const nextBg: BrandGroupKey = opt.key;
                      setDraft((prev) => ({
                        ...prev,
                        brandGroup: nextBg,
                        subBrand: nextBg === "MUKU" ? prev.subBrand : "",
                      }));
                    }}
                    className={`relative rounded-lg border px-3 py-2.5 text-left transition-all cursor-pointer ${
                      isSelected
                        ? "border-orange-600 bg-orange-50/70 text-orange-950 shadow-2xs"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100/80"
                    }`}
                  >
                    {isSelected && <SelectedCornerCheck />}
                    <div className="text-xs font-black leading-tight">{opt.shortLabel}</div>
                    <div className="text-[10px] text-slate-500 font-semibold mt-0.5 flex items-center justify-between gap-1">
                      <span>{isMono ? "1 Merk" : opt.key === "MUKU" ? "Multibrand" : "Semua"}</span>
                      {typeof cnt === "number" && (
                        <span className="tabular-nums text-[9px] text-slate-400">
                          {cnt.toLocaleString("id-ID")}
                        </span>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 2. KATEGORI PRODUK (Atasan, Celana/Bawahan, Jaket, dll.) */}
          <section className="py-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">Kategori</h3>
              <button
                type="button"
                onClick={() => setShowAllCats((v) => !v)}
                className="text-[11px] font-bold text-orange-600 hover:text-orange-700 inline-flex items-center gap-0.5 cursor-pointer"
              >
                <span>{showAllCats ? "Ringkas" : "Lihat Semua"}</span>
                {showAllCats ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
              {visibleCategories.map((cat) => {
                const isSelected = draft.category === cat.key;
                const cnt = categoryCounts?.[cat.key];
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        category: prev.category === cat.key && cat.key !== "ALL" ? "ALL" : cat.key,
                      }))
                    }
                    className={`relative rounded-lg border px-2.5 py-2 text-left transition-all cursor-pointer flex items-center gap-1.5 min-w-0 ${
                      isSelected
                        ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100/80 font-bold"
                    }`}
                  >
                    {isSelected && <SelectedCornerCheck />}
                    {renderCategoryIcon &&
                      renderCategoryIcon(
                        cat.key,
                        `w-3.5 h-3.5 shrink-0 ${isSelected ? "text-orange-600" : "text-slate-400"}`
                      )}
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] truncate leading-tight">{cat.shortLabel}</div>
                      {typeof cnt === "number" && cnt > 0 && (
                        <div className="text-[9px] text-slate-400 font-semibold tabular-nums">
                          {cnt.toLocaleString("id-ID")} Art
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 3. MERK (Smart Monostore 1 Merk vs Multibrand 488+ Searchable) */}
          <section className="py-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">Merk</h3>
              {!isMonostoreDraft && (
                <span className="text-[10px] font-bold text-slate-400 tabular-nums">
                  {allSubBrands.length.toLocaleString("id-ID")} Merk
                </span>
              )}
            </div>

            {isMonostoreDraft ? (
              <div className="rounded-xl border border-orange-200 bg-orange-50/60 px-3 py-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <BrandLogoBadge brandName={draft.brandGroup} size="md" />
                  <div className="min-w-0">
                    <div className="text-xs font-black text-slate-900">
                      Monostore <span className="text-[10px] font-bold text-orange-700">• 1 Merk Resmi</span>
                    </div>
                    <p className="text-[10px] text-slate-500 font-medium">
                      Toko {draft.brandGroup} hanya memiliki 1 merk resmi.
                    </p>
                  </div>
                </div>
                <span className="w-5 h-5 rounded-full bg-orange-600 text-white flex items-center justify-center shrink-0">
                  <Check className="w-3 h-3 stroke-[3]" />
                </span>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* Input Cari Merk Instan */}
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={brandQuery}
                    onChange={(e) => setBrandQuery(e.target.value)}
                    placeholder="Cari merk... (Nevada, Cole, Connexion, Savro)"
                    className="w-full pl-8 pr-8 py-2 rounded-lg border border-slate-200 bg-slate-50 focus:bg-white text-xs font-semibold text-slate-800 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400/40 focus:border-orange-500"
                  />
                  {brandQuery && (
                    <button
                      type="button"
                      onClick={() => setBrandQuery("")}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>

                {/* Grid Merk Pilihan */}
                <div className="grid grid-cols-3 gap-1.5 max-h-48 overflow-y-auto pr-0.5">
                  {!brandQuery && (
                    <button
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, subBrand: "" }))}
                      className={`relative rounded-lg border px-2 py-2 text-center transition-all cursor-pointer ${
                        !draft.subBrand
                          ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                          : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 font-bold"
                      }`}
                    >
                      {!draft.subBrand && <SelectedCornerCheck />}
                      <div className="text-[10px] truncate">Semua Merk</div>
                    </button>
                  )}
                  {filteredBrands.map((b) => {
                    const isSelected = draft.subBrand === b.name;
                    return (
                      <button
                        key={b.name}
                        type="button"
                        onClick={() =>
                          setDraft((prev) => {
                            const nextSub = prev.subBrand === b.name ? "" : b.name;
                            return {
                              ...prev,
                              brandGroup: nextSub ? "MUKU" : prev.brandGroup,
                              subBrand: nextSub,
                            };
                          })
                        }
                        className={`relative rounded-lg border px-1.5 py-2 text-center transition-all cursor-pointer flex flex-col items-center justify-center gap-1 ${
                          isSelected
                            ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                            : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 font-bold"
                        }`}
                      >
                        {isSelected && <SelectedCornerCheck />}
                        <BrandLogoBadge brandName={b.name} size="xs" compact />
                        <div className="text-[10px] truncate w-full leading-tight">{b.name}</div>
                        {b.count > 0 && (
                          <div className="text-[9px] text-slate-400 font-semibold tabular-nums leading-none">
                            {b.count.toLocaleString("id-ID")}
                          </div>
                        )}
                      </button>
                    );
                  })}
                </div>

                {!brandQuery && allSubBrands.length > 12 && (
                  <button
                    type="button"
                    onClick={() => setShowAllBrands((v) => !v)}
                    className="w-full py-1.5 text-[11px] font-bold text-orange-600 hover:text-orange-700 bg-orange-50/50 hover:bg-orange-50 rounded-lg border border-orange-100 flex items-center justify-center gap-1 cursor-pointer transition-colors"
                  >
                    <span>
                      {showAllBrands
                        ? "Tampilkan Lebih Sedikit"
                        : `Lihat Semua ${allSubBrands.length.toLocaleString("id-ID")} Merk`}
                    </span>
                    {showAllBrands ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  </button>
                )}
              </div>
            )}
          </section>

          {/* 4. BATAS HARGA (Signature Shopee MIN — MAX + Preset Chips + Urutkan) */}
          <section className="py-3 space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">Batas Harga (Rp)</h3>
              <span className="text-[10px] font-semibold text-emerald-700">Termasuk Harga Promo</span>
            </div>

            {/* Kotak Input Nominal MIN — MAX bergaya Shopee (Format Ribuan Otomatis) */}
            <div className="rounded-xl bg-slate-100/80 p-2.5 flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
                  Rp
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="MIN"
                  value={minText}
                  onChange={(e) => {
                    const formatted = formatNominalInput(e.target.value);
                    setMinText(formatted);
                    syncPriceFromInputs(formatted, maxText);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleApplyDraft();
                    }
                  }}
                  className="w-full pl-7 pr-6 py-2 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400/40 focus:border-orange-500"
                />
                {minText && (
                  <button
                    type="button"
                    onClick={() => {
                      setMinText("");
                      syncPriceFromInputs("", maxText);
                    }}
                    aria-label="Hapus nominal minimum"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
              <span className="text-slate-400 font-black text-sm shrink-0">—</span>
              <div className="relative flex-1 min-w-0">
                <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-[10px] font-bold text-slate-400 pointer-events-none">
                  Rp
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  placeholder="MAX"
                  value={maxText}
                  onChange={(e) => {
                    const formatted = formatNominalInput(e.target.value);
                    setMaxText(formatted);
                    syncPriceFromInputs(minText, formatted);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleApplyDraft();
                    }
                  }}
                  className="w-full pl-7 pr-6 py-2 rounded-lg border border-slate-200 bg-white text-xs font-bold text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-orange-400/40 focus:border-orange-500"
                />
                {maxText && (
                  <button
                    type="button"
                    onClick={() => {
                      setMaxText("");
                      syncPriceFromInputs(minText, "");
                    }}
                    aria-label="Hapus nominal maksimum"
                    className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Grid 2x2 Preset Rentang Harga */}
            <div className="grid grid-cols-2 gap-2">
              {SHOPEE_PRICE_PRESETS.map((preset) => {
                const isSelected = draft.minPrice === preset.min && draft.maxPrice === preset.max;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      if (isSelected) {
                        setMinText("");
                        setMaxText("");
                        setDraft((prev) => ({ ...prev, minPrice: 0, maxPrice: 0 }));
                      } else {
                        setMinText(formatNominalInput(preset.min));
                        setMaxText(formatNominalInput(preset.max));
                        setDraft((prev) => ({ ...prev, minPrice: preset.min, maxPrice: preset.max }));
                      }
                    }}
                    className={`relative rounded-lg border px-3 py-2 text-center text-[11px] transition-all cursor-pointer ${
                      isSelected
                        ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 font-bold"
                    }`}
                  >
                    {isSelected && <SelectedCornerCheck />}
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Urutkan Harga */}
            <div className="pt-1">
              <div className="text-[10px] font-extrabold text-slate-400 uppercase tracking-wider mb-1.5">
                Urutkan Berdasarkan Harga
              </div>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { key: "DEFAULT", label: "Terkait" },
                    { key: "ASC", label: "Termurah ↑" },
                    { key: "DESC", label: "Termahal ↓" },
                  ] as const
                ).map((s) => {
                  const isSelected = draft.priceSort === s.key;
                  return (
                    <button
                      key={s.key}
                      type="button"
                      onClick={() => setDraft((prev) => ({ ...prev, priceSort: s.key }))}
                      className={`relative rounded-lg border px-2 py-2 text-center text-[11px] transition-all cursor-pointer ${
                        isSelected
                          ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                          : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 font-bold"
                      }`}
                    >
                      {isSelected && <SelectedCornerCheck />}
                      {s.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* 5. SEGMEN GENDER */}
          <section className="py-3 space-y-2.5">
            <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider">Segmen</h3>
            <div className="grid grid-cols-3 gap-1.5">
              {GENDER_OPTIONS.map((gen) => {
                const isSelected = draft.gender === gen.key;
                const cnt = genderCounts?.[gen.key];
                return (
                  <button
                    key={gen.key}
                    type="button"
                    onClick={() =>
                      setDraft((prev) => ({
                        ...prev,
                        gender: prev.gender === gen.key && gen.key !== "ALL" ? "ALL" : gen.key,
                      }))
                    }
                    className={`relative rounded-lg border px-2.5 py-2 text-center transition-all cursor-pointer ${
                      isSelected
                        ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 font-bold"
                    }`}
                  >
                    {isSelected && <SelectedCornerCheck />}
                    <div className="text-[11px]">{gen.shortLabel}</div>
                    {typeof cnt === "number" && (
                      <div className="text-[9px] text-slate-400 font-semibold tabular-nums">
                        {cnt.toLocaleString("id-ID")}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          {/* 6. STATUS PROMO & STOK */}
          <section className="py-3 space-y-2.5 pb-6">
            <h3 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-orange-600" />
              Status Produk
            </h3>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { key: "ALL", label: "Semua" },
                  { key: "PROMO", label: "Sedang Promo" },
                  { key: "STOCK", label: "Ready Stok" },
                ] as const
              ).map((st) => {
                const isSelected = draft.resultFilter === st.key;
                return (
                  <button
                    key={st.key}
                    type="button"
                    onClick={() => setDraft((prev) => ({ ...prev, resultFilter: st.key }))}
                    className={`relative rounded-lg border px-2 py-2 text-center text-[11px] transition-all cursor-pointer ${
                      isSelected
                        ? "border-orange-600 bg-orange-50/75 text-orange-950 font-black"
                        : "border-slate-200 bg-slate-50/70 text-slate-700 hover:bg-slate-100 font-bold"
                    }`}
                  >
                    {isSelected && <SelectedCornerCheck />}
                    {st.label}
                  </button>
                );
              })}
            </div>
          </section>
        </div>

        {/* Sticky Footer Action Bar — Signature Shopee ("Atur Ulang" & "Pakai") */}
        <div className="px-4 py-3 border-t border-slate-200 bg-white flex items-center gap-2.5 shrink-0 pb-[max(0.75rem,env(safe-area-inset-bottom))] shadow-[0_-4px_12px_rgba(15,23,42,0.06)]">
          <button
            type="button"
            onClick={handleResetDraft}
            className="flex-1 py-3 rounded-xl border-2 border-orange-500 text-orange-600 hover:bg-orange-50 font-black text-xs uppercase tracking-wide transition-all active:scale-98 cursor-pointer flex items-center justify-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Atur Ulang</span>
          </button>
          <button
            type="button"
            onClick={handleApplyDraft}
            className="flex-[1.4] py-3 rounded-xl bg-gradient-to-r from-orange-500 via-orange-600 to-rose-600 hover:from-orange-600 hover:to-rose-700 text-white font-black text-xs uppercase tracking-wide shadow-md shadow-orange-200 transition-all active:scale-98 cursor-pointer flex items-center justify-center gap-1.5"
          >
            <span>Pakai{draftActiveCount > 0 ? ` (${draftActiveCount})` : ""}</span>
          </button>
        </div>
      </aside>
    </div>,
    document.body
  );
}
