"use client";

import React from "react";
import { ResolvedBrandGroup, getBrandGroupMeta } from "@/lib/productTaxonomy";

interface BrandVisualStyle {
  display: string;
  monogram: string;
  bg: string;
  text: string;
  border: string;
  emblemBg: string;
  emblemText: string;
  fontStyle?: string;
}

const FORBIDDEN_BRAND_STRINGS = new Set([
  "",
  "-",
  "NONE",
  "NULL",
  "LAINNYA",
  "DEFAULT",
  "MDS",
  "MDS RETAIL",
  "MDS RETAILING",
  "MDS BISA",
  "STOREHUB",
  "MATAHARI",
  "SHOPIFY",
]);

const BRAND_VISUAL_REGISTRY: Record<string, BrandVisualStyle> = {
  NEVADA: {
    display: "NEVADA",
    monogram: "N",
    bg: "bg-red-600",
    text: "text-white",
    border: "border-red-700",
    emblemBg: "bg-white",
    emblemText: "text-red-600",
    fontStyle: "font-black tracking-wider italic",
  },
  "LITTLE M": {
    display: "little M",
    monogram: "LM",
    bg: "bg-sky-500",
    text: "text-white",
    border: "border-sky-600",
    emblemBg: "bg-amber-300",
    emblemText: "text-sky-900",
    fontStyle: "font-black tracking-wide",
  },
  COLE: {
    display: "COLE",
    monogram: "C",
    bg: "bg-slate-900",
    text: "text-white",
    border: "border-slate-800",
    emblemBg: "bg-amber-400",
    emblemText: "text-slate-950",
    fontStyle: "font-black tracking-[0.18em]",
  },
  CONNEXION: {
    display: "CONNEXION",
    monogram: "CX",
    bg: "bg-zinc-950",
    text: "text-white",
    border: "border-zinc-800",
    emblemBg: "bg-rose-500",
    emblemText: "text-white",
    fontStyle: "font-extrabold tracking-[0.16em]",
  },
  DISNEY: {
    display: "Disney",
    monogram: "D",
    bg: "bg-blue-700",
    text: "text-white",
    border: "border-blue-800",
    emblemBg: "bg-amber-300",
    emblemText: "text-blue-950",
    fontStyle: "font-serif font-black italic tracking-wide",
  },
  CARDINAL: {
    display: "CARDINAL",
    monogram: "CD",
    bg: "bg-red-800",
    text: "text-amber-100",
    border: "border-red-900",
    emblemBg: "bg-amber-400",
    emblemText: "text-red-950",
    fontStyle: "font-black tracking-[0.14em]",
  },
  "ST YVES": {
    display: "ST. YVES",
    monogram: "SY",
    bg: "bg-stone-900",
    text: "text-amber-200",
    border: "border-stone-700",
    emblemBg: "bg-amber-200",
    emblemText: "text-stone-950",
    fontStyle: "font-serif font-bold tracking-[0.15em]",
  },
  EXPAND: {
    display: "EXPAND",
    monogram: "EX",
    bg: "bg-zinc-900",
    text: "text-orange-400",
    border: "border-zinc-700",
    emblemBg: "bg-orange-500",
    emblemText: "text-white",
    fontStyle: "font-black tracking-widest",
  },
  EXIT: {
    display: "EXIT",
    monogram: "EX",
    bg: "bg-fuchsia-700",
    text: "text-white",
    border: "border-fuchsia-800",
    emblemBg: "bg-white",
    emblemText: "text-fuchsia-700",
    fontStyle: "font-black tracking-[0.16em]",
  },
  "EXIT GIRLS": {
    display: "EXIT GIRLS",
    monogram: "EG",
    bg: "bg-pink-600",
    text: "text-white",
    border: "border-pink-700",
    emblemBg: "bg-pink-100",
    emblemText: "text-pink-700",
    fontStyle: "font-black tracking-wider",
  },
  CHARACTER: {
    display: "CHARACTER",
    monogram: "CH",
    bg: "bg-violet-600",
    text: "text-white",
    border: "border-violet-700",
    emblemBg: "bg-yellow-300",
    emblemText: "text-violet-950",
    fontStyle: "font-black tracking-wide",
  },
  MAXMURAH: {
    display: "MAXMURAH",
    monogram: "MM",
    bg: "bg-amber-500",
    text: "text-slate-950",
    border: "border-amber-600",
    emblemBg: "bg-red-600",
    emblemText: "text-white",
    fontStyle: "font-black tracking-wider",
  },
  AERO: {
    display: "AERO",
    monogram: "AE",
    bg: "bg-blue-950",
    text: "text-white",
    border: "border-blue-900",
    emblemBg: "bg-red-600",
    emblemText: "text-white",
    fontStyle: "font-black tracking-[0.18em]",
  },
  MARVEL: {
    display: "MARVEL",
    monogram: "M",
    bg: "bg-red-700",
    text: "text-white",
    border: "border-red-800",
    emblemBg: "bg-white",
    emblemText: "text-red-700",
    fontStyle: "font-black tracking-tighter",
  },
  "T ZONE": {
    display: "T-ZONE",
    monogram: "TZ",
    bg: "bg-indigo-700",
    text: "text-white",
    border: "border-indigo-800",
    emblemBg: "bg-cyan-300",
    emblemText: "text-indigo-950",
    fontStyle: "font-black tracking-widest",
  },
  AOS: {
    display: "AOS",
    monogram: "AO",
    bg: "bg-teal-800",
    text: "text-white",
    border: "border-teal-900",
    emblemBg: "bg-white",
    emblemText: "text-teal-800",
    fontStyle: "font-black tracking-[0.2em]",
  },
  LOIS: {
    display: "Lois",
    monogram: "L",
    bg: "bg-indigo-900",
    text: "text-white",
    border: "border-indigo-950",
    emblemBg: "bg-red-600",
    emblemText: "text-white",
    fontStyle: "font-serif font-black italic tracking-wide",
  },
  DETAILS: {
    display: "DETAILS",
    monogram: "DT",
    bg: "bg-rose-950",
    text: "text-rose-100",
    border: "border-rose-900",
    emblemBg: "bg-rose-200",
    emblemText: "text-rose-950",
    fontStyle: "font-bold tracking-[0.18em]",
  },
  PIPINIKO: {
    display: "PIPINIKO",
    monogram: "PP",
    bg: "bg-orange-500",
    text: "text-white",
    border: "border-orange-600",
    emblemBg: "bg-white",
    emblemText: "text-orange-600",
    fontStyle: "font-black tracking-wide",
  },
  "THE GABS": {
    display: "THE GABS",
    monogram: "TG",
    bg: "bg-neutral-900",
    text: "text-white",
    border: "border-neutral-800",
    emblemBg: "bg-emerald-400",
    emblemText: "text-neutral-950",
    fontStyle: "font-black tracking-widest",
  },
  GABS: {
    display: "GABS",
    monogram: "GB",
    bg: "bg-neutral-800",
    text: "text-white",
    border: "border-neutral-700",
    emblemBg: "bg-amber-300",
    emblemText: "text-neutral-950",
    fontStyle: "font-black tracking-widest",
  },
  EPRISE: {
    display: "EPRISE",
    monogram: "EP",
    bg: "bg-purple-900",
    text: "text-purple-100",
    border: "border-purple-800",
    emblemBg: "bg-amber-300",
    emblemText: "text-purple-950",
    fontStyle: "font-serif font-bold tracking-[0.15em]",
  },
  "AMERICAN JEANS": {
    display: "AMERICAN JEANS",
    monogram: "AJ",
    bg: "bg-blue-900",
    text: "text-white",
    border: "border-blue-950",
    emblemBg: "bg-red-600",
    emblemText: "text-white",
    fontStyle: "font-black tracking-wider",
  },
  VOLO: {
    display: "VOLO",
    monogram: "VL",
    bg: "bg-cyan-800",
    text: "text-white",
    border: "border-cyan-900",
    emblemBg: "bg-white",
    emblemText: "text-cyan-900",
    fontStyle: "font-black italic tracking-[0.18em]",
  },
  ANNISA: {
    display: "ANNISA",
    monogram: "AN",
    bg: "bg-emerald-800",
    text: "text-emerald-50",
    border: "border-emerald-900",
    emblemBg: "bg-amber-200",
    emblemText: "text-emerald-950",
    fontStyle: "font-serif font-bold tracking-[0.14em]",
  },
  MINIMAL: {
    display: "MINIMAL",
    monogram: "MN",
    bg: "bg-white",
    text: "text-slate-900",
    border: "border-slate-900",
    emblemBg: "bg-slate-900",
    emblemText: "text-white",
    fontStyle: "font-bold tracking-[0.22em]",
  },
  "ARJUNA WEDA": {
    display: "ARJUNA WEDA",
    monogram: "AW",
    bg: "bg-amber-950",
    text: "text-amber-200",
    border: "border-amber-900",
    emblemBg: "bg-amber-400",
    emblemText: "text-amber-950",
    fontStyle: "font-serif font-bold tracking-wider",
  },
  "LOGO JEANS": {
    display: "LOGO JEANS",
    monogram: "LJ",
    bg: "bg-sky-900",
    text: "text-white",
    border: "border-sky-950",
    emblemBg: "bg-amber-400",
    emblemText: "text-sky-950",
    fontStyle: "font-black tracking-wider",
  },
  "NINETY DEGREES": {
    display: "90°",
    monogram: "90",
    bg: "bg-slate-800",
    text: "text-lime-300",
    border: "border-slate-700",
    emblemBg: "bg-lime-400",
    emblemText: "text-slate-950",
    fontStyle: "font-black tracking-wider",
  },
  CROCODILE: {
    display: "CROCODILE",
    monogram: "CR",
    bg: "bg-green-800",
    text: "text-white",
    border: "border-green-900",
    emblemBg: "bg-white",
    emblemText: "text-green-800",
    fontStyle: "font-serif font-black tracking-wider",
  },
  DUST: {
    display: "DUST",
    monogram: "DS",
    bg: "bg-stone-700",
    text: "text-stone-50",
    border: "border-stone-800",
    emblemBg: "bg-stone-200",
    emblemText: "text-stone-900",
    fontStyle: "font-black tracking-[0.22em]",
  },
  "STAR WARS": {
    display: "STAR WARS",
    monogram: "SW",
    bg: "bg-black",
    text: "text-yellow-400",
    border: "border-yellow-500/60",
    emblemBg: "bg-yellow-400",
    emblemText: "text-black",
    fontStyle: "font-black tracking-widest",
  },
  WARDAH: {
    display: "Wardah",
    monogram: "W",
    bg: "bg-teal-600",
    text: "text-white",
    border: "border-teal-700",
    emblemBg: "bg-white",
    emblemText: "text-teal-700",
    fontStyle: "font-serif font-bold italic tracking-wide",
  },
  "MAKE OVER": {
    display: "MAKE OVER",
    monogram: "MO",
    bg: "bg-black",
    text: "text-white",
    border: "border-zinc-700",
    emblemBg: "bg-white",
    emblemText: "text-black",
    fontStyle: "font-black tracking-[0.14em]",
  },
  SAVRO: {
    display: "SAVRO",
    monogram: "SV",
    bg: "bg-amber-950",
    text: "text-amber-100",
    border: "border-amber-800",
    emblemBg: "bg-amber-400",
    emblemText: "text-amber-950",
    fontStyle: "font-serif font-black tracking-[0.18em]",
  },
  "NA-YOUNG": {
    display: "NA-YOUNG",
    monogram: "NY",
    bg: "bg-rose-500",
    text: "text-white",
    border: "border-rose-600",
    emblemBg: "bg-white",
    emblemText: "text-rose-600",
    fontStyle: "font-black tracking-widest",
  },
  NAYOUNG: {
    display: "NA-YOUNG",
    monogram: "NY",
    bg: "bg-rose-500",
    text: "text-white",
    border: "border-rose-600",
    emblemBg: "bg-white",
    emblemText: "text-rose-600",
    fontStyle: "font-black tracking-widest",
  },
  "BOMB BOOGIE": {
    display: "BOMBBOOGIE",
    monogram: "BB",
    bg: "bg-zinc-900",
    text: "text-yellow-400",
    border: "border-zinc-700",
    emblemBg: "bg-yellow-400",
    emblemText: "text-zinc-950",
    fontStyle: "font-black tracking-wider",
  },
  "YONGKI KOMALADI": {
    display: "YONGKI KOMALADI",
    monogram: "YK",
    bg: "bg-stone-900",
    text: "text-white",
    border: "border-stone-700",
    emblemBg: "bg-rose-600",
    emblemText: "text-white",
    fontStyle: "font-black tracking-wider",
  },
  "PIERRE CARDIN": {
    display: "PIERRE CARDIN",
    monogram: "PC",
    bg: "bg-rose-950",
    text: "text-amber-200",
    border: "border-rose-900",
    emblemBg: "bg-amber-300",
    emblemText: "text-rose-950",
    fontStyle: "font-serif font-bold tracking-wider",
  },
  "BYRCH & CO": {
    display: "BYRCH & CO",
    monogram: "BC",
    bg: "bg-stone-800",
    text: "text-stone-100",
    border: "border-stone-700",
    emblemBg: "bg-amber-300",
    emblemText: "text-stone-900",
    fontStyle: "font-black tracking-wider",
  },
  SHINY: {
    display: "SHINY",
    monogram: "SH",
    bg: "bg-purple-800",
    text: "text-white",
    border: "border-purple-900",
    emblemBg: "bg-pink-200",
    emblemText: "text-purple-950",
    fontStyle: "font-black tracking-[0.16em]",
  },
  FLADEO: {
    display: "FLADEO",
    monogram: "FL",
    bg: "bg-red-700",
    text: "text-white",
    border: "border-red-800",
    emblemBg: "bg-white",
    emblemText: "text-red-700",
    fontStyle: "font-black italic tracking-wider",
  },
  RODEO: {
    display: "RODEO",
    monogram: "RD",
    bg: "bg-blue-800",
    text: "text-white",
    border: "border-blue-900",
    emblemBg: "bg-amber-300",
    emblemText: "text-blue-950",
    fontStyle: "font-black tracking-widest",
  },
  "RODEO JUNIOR BOYS": {
    display: "RODEO JR",
    monogram: "RJ",
    bg: "bg-blue-700",
    text: "text-white",
    border: "border-blue-800",
    emblemBg: "bg-amber-300",
    emblemText: "text-blue-950",
    fontStyle: "font-black tracking-wider",
  },
  "EN-JI": {
    display: "EN-JI",
    monogram: "EJ",
    bg: "bg-pink-700",
    text: "text-white",
    border: "border-pink-800",
    emblemBg: "bg-white",
    emblemText: "text-pink-700",
    fontStyle: "font-black tracking-widest",
  },
};

const FALLBACK_PALETTES = [
  { bg: "bg-slate-800", text: "text-white", border: "border-slate-700", emblemBg: "bg-sky-300", emblemText: "text-slate-950" },
  { bg: "bg-indigo-800", text: "text-white", border: "border-indigo-900", emblemBg: "bg-amber-300", emblemText: "text-indigo-950" },
  { bg: "bg-emerald-800", text: "text-white", border: "border-emerald-900", emblemBg: "bg-emerald-100", emblemText: "text-emerald-950" },
  { bg: "bg-rose-800", text: "text-white", border: "border-rose-900", emblemBg: "bg-rose-100", emblemText: "text-rose-950" },
  { bg: "bg-amber-800", text: "text-white", border: "border-amber-900", emblemBg: "bg-amber-200", emblemText: "text-amber-950" },
  { bg: "bg-teal-800", text: "text-white", border: "border-teal-900", emblemBg: "bg-teal-100", emblemText: "text-teal-950" },
  { bg: "bg-violet-800", text: "text-white", border: "border-violet-900", emblemBg: "bg-violet-100", emblemText: "text-violet-950" },
  { bg: "bg-cyan-800", text: "text-white", border: "border-cyan-900", emblemBg: "bg-cyan-100", emblemText: "text-cyan-950" },
];

function computeMonogram(name: string): string {
  const words = name
    .replace(/[^A-Z0-9\s]/gi, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return "M";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

function hashBrandIdx(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) {
    h = (h * 31 + name.charCodeAt(i)) >>> 0;
  }
  return h % FALLBACK_PALETTES.length;
}

export function resolveBrandVisual(rawBrand?: string | null): BrandVisualStyle | null {
  const clean = String(rawBrand || "").trim().toUpperCase();
  if (!clean || FORBIDDEN_BRAND_STRINGS.has(clean)) return null;
  if (BRAND_VISUAL_REGISTRY[clean]) return BRAND_VISUAL_REGISTRY[clean];
  // Partial match for variants like "CROCODILE JUNIOR" -> CROCODILE, "NA-YOUNG ..." -> NA-YOUNG
  for (const key of Object.keys(BRAND_VISUAL_REGISTRY)) {
    if (key.length >= 4 && clean.includes(key)) {
      return {
        ...BRAND_VISUAL_REGISTRY[key],
        display: clean.length <= 16 ? clean : BRAND_VISUAL_REGISTRY[key].display,
      };
    }
  }
  const pal = FALLBACK_PALETTES[hashBrandIdx(clean)];
  return {
    display: clean,
    monogram: computeMonogram(clean),
    ...pal,
    fontStyle: "font-black tracking-wider",
  };
}

/**
 * Lencana Logo Merk (Raster resmi untuk SUKO/Mu+Ku/ZES, Emblem + Wordmark Vektor tajam untuk 488+ merk Mu+Ku).
 */
export function BrandLogoBadge({
  brandName,
  size = "sm",
  compact = false,
}: {
  brandName?: string | null;
  size?: "xs" | "sm" | "md";
  compact?: boolean;
}) {
  const clean = String(brandName || "").trim().toUpperCase();
  if (!clean || FORBIDDEN_BRAND_STRINGS.has(clean)) return null;

  // Logo resmi raster untuk 3 konsep toko utama
  if (clean === "SUKO" || clean === "MUKU" || clean === "MU+KU" || clean === "ZES") {
    const key: ResolvedBrandGroup = clean === "SUKO" ? "SUKO" : clean === "ZES" ? "ZES" : "MUKU";
    const meta = getBrandGroupMeta(key);
    const imgSize = size === "xs" ? "w-3 h-3" : size === "md" ? "w-4 h-4" : "w-3.5 h-3.5";
    const padSize = size === "xs" ? "px-1.5 py-0.5 text-[9px]" : size === "md" ? "px-2.5 py-1 text-[11px]" : "px-2 py-0.5 text-[10px]";
    return (
      <span className={`inline-flex items-center gap-1.5 font-black rounded-md border shrink-0 shadow-2xs ${padSize} ${meta.badgeClass}`}>
        {meta.logoUrl && (
          <img
            src={meta.logoUrl}
            alt={meta.shortLabel}
            className={`${imgSize} rounded-[3px] object-cover bg-white shrink-0`}
          />
        )}
        <span>{meta.shortLabel}</span>
      </span>
    );
  }

  const vis = resolveBrandVisual(clean);
  if (!vis) return null;

  const boxClass =
    size === "xs"
      ? "px-1.5 py-0.5 text-[9px] gap-1 rounded"
      : size === "md"
      ? "px-2.5 py-1 text-[11px] gap-1.5 rounded-lg"
      : "px-2 py-0.5 text-[10px] gap-1.5 rounded-md";

  const emblemClass =
    size === "xs"
      ? "w-3.5 h-3.5 text-[7px] rounded-[3px]"
      : size === "md"
      ? "w-5 h-5 text-[9px] rounded-md"
      : "w-4 h-4 text-[8px] rounded-[4px]";

  return (
    <span
      className={`inline-flex items-center border shrink-0 shadow-2xs ${boxClass} ${vis.bg} ${vis.text} ${vis.border}`}
      title={`Merk: ${vis.display}`}
    >
      <span
        className={`inline-flex items-center justify-center font-black leading-none shrink-0 ${emblemClass} ${vis.emblemBg} ${vis.emblemText}`}
      >
        {vis.monogram}
      </span>
      {!compact && (
        <span className={`leading-none whitespace-nowrap max-w-[130px] truncate ${vis.fontStyle || "font-black"}`}>
          {vis.display}
        </span>
      )}
    </span>
  );
}

/**
 * Pasangan Logo Konsep Toko + Logo Merk Asli (khusus tampilan Scan Detail & Kartu Produk):
 * - Monostore (SUKO / ZES) -> tampil 1 logo resmi SUKO / ZES.
 * - Multibrand (Mu+Ku)     -> tampil [ Logo Mu+Ku ] × [ Logo Merk Produk (mis. NEVADA, CONNEXION, COLE, SAVRO, dll.) ]!
 */
export function StoreAndBrandLogoPair({
  brandGroup,
  subBrand,
  size = "sm",
}: {
  brandGroup: ResolvedBrandGroup;
  subBrand?: string | null;
  size?: "xs" | "sm" | "md";
}) {
  const cleanSub = String(subBrand || "").trim().toUpperCase();
  const isMono = brandGroup === "SUKO" || brandGroup === "ZES";
  const showSecondBrand =
    !isMono &&
    Boolean(cleanSub) &&
    !FORBIDDEN_BRAND_STRINGS.has(cleanSub) &&
    cleanSub !== "MUKU" &&
    cleanSub !== "MU+KU";

  return (
    <div className="inline-flex items-center gap-1 flex-wrap min-w-0">
      <BrandLogoBadge brandName={brandGroup} size={size} />
      {showSecondBrand && (
        <>
          <span className="text-[10px] font-black text-slate-300 select-none shrink-0">×</span>
          <BrandLogoBadge brandName={cleanSub} size={size} />
        </>
      )}
    </div>
  );
}
