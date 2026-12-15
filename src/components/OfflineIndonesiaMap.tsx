"use client";

import React, { useMemo, useState, useRef } from "react";
import {
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Crosshair,
  Flame,
  Radar,
  Copy,
  Check,
  Smartphone,
  Monitor,
  Tablet,
  ShoppingBag,
  MapPin,
  X,
} from "lucide-react";

export interface MapVisitorPoint {
  visitorId: string;
  lastSeenAt: string;
  visitCount: number;
  productViewCount: number;
  cartAddCount: number;
  checkoutCount: number;
  totalOrderValue: number;
  hasOrdered: boolean;
  lastCustomerName: string | null;
  lastAddress: string | null;
  lastShippingMethod: string | null;
  lastViewedProduct: string | null;
  deviceType: string;
  osName: string;
  browserName: string;
  deviceBrandModel: string;
  referrer: string;
  locationSource: string;
  lat: number | null;
  lng: number | null;
  accuracyMeters: number | null;
  areaLabel: string;
  isSurabaya: boolean;
  distanceKm: number | null;
}

export interface MapAdHotspot {
  areaLabel: string;
  city: string;
  locality: string;
  isSurabaya: boolean;
  visitors: number;
  orderedVisitors: number;
  orderValue: number;
  lat: number | null;
  lng: number | null;
  recommendedRadiusKm: number;
}

interface OfflineIndonesiaMapProps {
  visitors: MapVisitorPoint[];
  hotspots: MapAdHotspot[];
  mode: "SURABAYA" | "INDONESIA";
  onModeChange: (m: "SURABAYA" | "INDONESIA") => void;
  selectedVisitorId?: string | null;
  onSelectVisitor?: (v: MapVisitorPoint | null) => void;
  focusCoord?: { lat: number; lng: number; label?: string } | null;
}

const VIEW_W = 1000;
const VIEW_H = 620;

const BOUNDS = {
  SURABAYA: { minLat: -7.45, maxLat: -7.14, minLng: 112.52, maxLng: 112.92 },
  INDONESIA: { minLat: -11.4, maxLat: 6.4, minLng: 94.6, maxLng: 141.4 },
};

const PAKUWON_COORD = { lat: -7.2896, lng: 112.6747, name: "SUKO Pakuwon Mall" };
const TP_COORD = { lat: -7.2624, lng: 112.7393, name: "SUKO Tunjungan Plaza" };

// Poligon geografis offline akurat (lat, lng) — Surabaya, Gresik, Sidoarjo & Madura
const SURABAYA_LAND_MAIN: [number, number][] = [
  [-7.46, 112.50],
  [-7.13, 112.50],
  [-7.14, 112.62],
  [-7.16, 112.655],
  [-7.195, 112.662],
  [-7.205, 112.685],
  [-7.212, 112.725], // Tanjung Perak
  [-7.202, 112.742],
  [-7.212, 112.782], // Kaki Suramadu Sby
  [-7.232, 112.796], // Pantai Kenjeran
  [-7.272, 112.805], // Pamurbaya / Mulyorejo
  [-7.318, 112.815], // Wonorejo / Rungkut Timur
  [-7.352, 112.812], // Muara Tambak Oso / Juanda
  [-7.400, 112.808], // Sidoarjo Timur
  [-7.46, 112.800],
];

const MADURA_SOUTH_LAND: [number, number][] = [
  [-7.13, 112.695],
  [-7.152, 112.712], // Kamal
  [-7.165, 112.745],
  [-7.164, 112.782], // Kaki Suramadu Madura
  [-7.168, 112.835],
  [-7.160, 112.93],
  [-7.13, 112.93],
];

// Garis jalan arteri & tol utama Surabaya Raya (lat, lng)
const SURABAYA_ROADS: { name: string; dashed?: boolean; pts: [number, number][] }[] = [
  {
    name: "Tol Surabaya-Gempol",
    pts: [
      [-7.218, 112.722],
      [-7.258, 112.705],
      [-7.295, 112.702],
      [-7.345, 112.720],
      [-7.415, 112.715],
      [-7.45, 112.712],
    ],
  },
  {
    name: "Tol Surabaya-Gresik",
    pts: [
      [-7.245, 112.710],
      [-7.238, 112.668],
      [-7.215, 112.630],
      [-7.175, 112.605],
    ],
  },
  {
    name: "Poros Barat HR Muhammad - Pakuwon",
    pts: [
      [-7.2896, 112.6747],
      [-7.284, 112.702],
      [-7.282, 112.732],
      [-7.2624, 112.7393],
    ],
  },
  {
    name: "MERR (Surabaya Timur)",
    pts: [
      [-7.222, 112.782],
      [-7.265, 112.782],
      [-7.310, 112.780],
      [-7.348, 112.780],
    ],
  },
  {
    name: "Jl. Ahmad Yani - Tunjungan",
    pts: [
      [-7.348, 112.728],
      [-7.305, 112.735],
      [-7.2624, 112.7393],
      [-7.228, 112.738],
    ],
  },
  {
    name: "Jembatan Suramadu",
    dashed: true,
    pts: [
      [-7.212, 112.780],
      [-7.164, 112.780],
    ],
  },
];

// Label Kecamatan Surabaya & Kota Penyangga
const SURABAYA_LABELS: { name: string; lat: number; lng: number; major?: boolean }[] = [
  { name: "Wiyung", lat: -7.312, lng: 112.685 },
  { name: "Lakarsantri", lat: -7.308, lng: 112.642 },
  { name: "Sambikerep", lat: -7.274, lng: 112.650 },
  { name: "Benowo", lat: -7.235, lng: 112.635 },
  { name: "Dukuh Pakis", lat: -7.291, lng: 112.704 },
  { name: "Tandes", lat: -7.256, lng: 112.680 },
  { name: "Wonokromo", lat: -7.302, lng: 112.736 },
  { name: "Tegalsari", lat: -7.273, lng: 112.738 },
  { name: "Gubeng", lat: -7.278, lng: 112.758 },
  { name: "Tambaksari", lat: -7.252, lng: 112.762 },
  { name: "Kenjeran", lat: -7.228, lng: 112.776 },
  { name: "Mulyorejo", lat: -7.267, lng: 112.790 },
  { name: "Sukolilo", lat: -7.295, lng: 112.788 },
  { name: "Rungkut", lat: -7.326, lng: 112.784 },
  { name: "Gayungan", lat: -7.334, lng: 112.725 },
  { name: "GRESIK", lat: -7.166, lng: 112.638, major: true },
  { name: "SIDOARJO", lat: -7.425, lng: 112.718, major: true },
  { name: "BANGKALAN (MADURA)", lat: -7.148, lng: 112.765, major: true },
];

// Poligon kepulauan Indonesia offline (lat, lng)
const INDONESIA_ISLANDS: { name: string; pts: [number, number][] }[] = [
  {
    name: "Sumatra",
    pts: [
      [5.55, 95.32], [4.2, 96.2], [1.8, 98.5], [-0.9, 100.3], [-3.8, 102.2],
      [-5.9, 105.7], [-5.2, 105.9], [-3.1, 106.0], [-1.0, 104.3], [1.2, 102.4],
      [3.7, 98.9], [5.2, 97.5],
    ],
  },
  {
    name: "Jawa",
    pts: [
      [-6.1, 105.8], [-6.1, 106.9], [-6.7, 108.6], [-6.8, 111.0], [-7.2, 112.7],
      [-7.7, 114.4], [-8.5, 114.4], [-8.3, 112.4], [-7.9, 110.3], [-7.7, 108.5],
      [-7.0, 106.4], [-6.6, 105.6],
    ],
  },
  {
    name: "Bali",
    pts: [[-8.1, 114.5], [-8.3, 115.6], [-8.8, 115.2], [-8.4, 114.5]],
  },
  {
    name: "Nusa Tenggara",
    pts: [
      [-8.3, 116.1], [-8.4, 117.5], [-8.4, 119.0], [-8.5, 121.0],
      [-8.4, 123.5], [-9.2, 124.8], [-10.3, 123.6], [-9.6, 119.8], [-8.9, 116.2],
    ],
  },
  {
    name: "Kalimantan",
    pts: [
      [1.9, 109.0], [4.2, 115.5], [4.3, 117.8], [1.0, 118.9], [-1.2, 116.9],
      [-3.8, 116.1], [-3.5, 114.5], [-3.1, 111.6], [-1.5, 110.0], [0.2, 109.0],
    ],
  },
  {
    name: "Sulawesi",
    pts: [
      [1.5, 125.1], [0.4, 123.2], [0.6, 120.2], [-1.0, 119.3], [-3.5, 118.9],
      [-5.5, 119.5], [-5.2, 120.4], [-3.2, 120.5], [-4.8, 122.4], [-3.2, 122.5],
      [-1.8, 121.6], [-0.4, 122.8], [1.0, 124.5],
    ],
  },
  {
    name: "Maluku",
    pts: [[1.6, 127.8], [0.2, 128.6], [-3.3, 130.5], [-3.7, 128.1], [-1.5, 127.5]],
  },
  {
    name: "Papua",
    pts: [
      [-0.8, 131.0], [-1.4, 134.1], [-2.5, 136.5], [-2.5, 141.0], [-8.5, 141.0],
      [-8.2, 138.0], [-5.2, 137.0], [-4.1, 134.0], [-2.5, 132.2],
    ],
  },
];

const INDONESIA_CITIES: { name: string; lat: number; lng: number; highlight?: boolean }[] = [
  { name: "Medan", lat: 3.595, lng: 98.672 },
  { name: "Palembang", lat: -2.976, lng: 104.775 },
  { name: "Jakarta", lat: -6.208, lng: 106.845 },
  { name: "Bandung", lat: -6.917, lng: 107.619 },
  { name: "Semarang", lat: -6.966, lng: 110.419 },
  { name: "Yogyakarta", lat: -7.795, lng: 110.369 },
  { name: "SURABAYA", lat: -7.2896, lng: 112.6747, highlight: true },
  { name: "Denpasar", lat: -8.670, lng: 115.212 },
  { name: "Balikpapan", lat: -1.237, lng: 116.852 },
  { name: "Makassar", lat: -5.147, lng: 119.432 },
  { name: "Manado", lat: 1.474, lng: 124.842 },
  { name: "Jayapura", lat: -2.591, lng: 140.669 },
];

function projectCoord(lat: number, lng: number, mode: "SURABAYA" | "INDONESIA"): { x: number; y: number } {
  const b = BOUNDS[mode];
  const x = ((lng - b.minLng) / (b.maxLng - b.minLng)) * VIEW_W;
  const y = ((b.maxLat - lat) / (b.maxLat - b.minLat)) * VIEW_H;
  return { x, y };
}

function kmToSvgRadius(km: number, mode: "SURABAYA" | "INDONESIA"): number {
  const b = BOUNDS[mode];
  const degLat = km / 111.0;
  return (degLat / (b.maxLat - b.minLat)) * VIEW_H;
}

function ptsToPath(pts: [number, number][], mode: "SURABAYA" | "INDONESIA", close = true): string {
  if (pts.length === 0) return "";
  return (
    pts
      .map(([lat, lng], i) => {
        const { x, y } = projectCoord(lat, lng, mode);
        return `${i === 0 ? "M" : "L"} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(" ") + (close ? " Z" : "")
  );
}

function formatRupiah(n: number) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function hashJitter(seed: string): { dx: number; dy: number } {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const angle = ((h & 0xff) / 255) * Math.PI * 2;
  const rad = (((h >> 8) & 0x0f) / 15) * 6;
  return { dx: Math.cos(angle) * rad, dy: Math.sin(angle) * rad };
}

export default function OfflineIndonesiaMap({
  visitors,
  hotspots,
  mode,
  onModeChange,
  selectedVisitorId,
  onSelectVisitor,
  focusCoord,
}: OfflineIndonesiaMapProps) {
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const [showRadiusRings, setShowRadiusRings] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [copiedCoord, setCopiedCoord] = useState(false);

  const draggingRef = useRef(false);
  const lastPtrRef = useRef({ x: 0, y: 0 });

  const selectedVisitor = useMemo(
    () => visitors.find((v) => v.visitorId === selectedVisitorId) || null,
    [visitors, selectedVisitorId]
  );

  // Hitung titik pengunjung yang masuk bounding box mode peta saat ini
  const plottedVisitors = useMemo(() => {
    const b = BOUNDS[mode];
    const padLat = mode === "SURABAYA" ? 0.04 : 1.0;
    const padLng = mode === "SURABAYA" ? 0.04 : 1.0;
    const coordCountMap = new Map<string, number>();

    return visitors
      .filter((v) => v.lat !== null && v.lng !== null)
      .filter(
        (v) =>
          (v.lat as number) >= b.minLat - padLat &&
          (v.lat as number) <= b.maxLat + padLat &&
          (v.lng as number) >= b.minLng - padLng &&
          (v.lng as number) <= b.maxLng + padLng
      )
      .map((v) => {
        const base = projectCoord(v.lat as number, v.lng as number, mode);
        const key = `${Math.round(base.x / 4)}:${Math.round(base.y / 4)}`;
        const dupIdx = coordCountMap.get(key) || 0;
        coordCountMap.set(key, dupIdx + 1);
        const jitter = dupIdx > 0 ? hashJitter(v.visitorId) : { dx: 0, dy: 0 };
        return {
          ...v,
          x: base.x + jitter.dx,
          y: base.y + jitter.dy,
        };
      });
  }, [visitors, mode]);

  const plottedHotspots = useMemo(() => {
    const b = BOUNDS[mode];
    return hotspots
      .filter((h) => h.lat !== null && h.lng !== null)
      .filter(
        (h) =>
          (h.lat as number) >= b.minLat &&
          (h.lat as number) <= b.maxLat &&
          (h.lng as number) >= b.minLng &&
          (h.lng as number) <= b.maxLng
      )
      .map((h) => ({
        ...h,
        ...projectCoord(h.lat as number, h.lng as number, mode),
        radiusPx: Math.min(95, Math.max(22, kmToSvgRadius(h.recommendedRadiusKm, mode) * 0.45)),
      }));
  }, [hotspots, mode]);

  const resetView = () => {
    setZoom(1);
    setPan({ x: 0, y: 0 });
  };

  const focusOnCoord = (lat: number, lng: number, targetZoom = 2.1) => {
    const { x, y } = projectCoord(lat, lng, mode);
    setZoom(targetZoom);
    setPan({
      x: VIEW_W / 2 - x * targetZoom,
      y: VIEW_H / 2 - y * targetZoom,
    });
  };

  React.useEffect(() => {
    if (!focusCoord) return;
    focusOnCoord(focusCoord.lat, focusCoord.lng, mode === "SURABAYA" ? 2.0 : 2.8);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusCoord, mode]);

  const handlePointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if ((e.target as HTMLElement)?.dataset?.pin === "1") return;
    draggingRef.current = true;
    lastPtrRef.current = { x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draggingRef.current) return;
    const dx = e.clientX - lastPtrRef.current.x;
    const dy = e.clientY - lastPtrRef.current.y;
    lastPtrRef.current = { x: e.clientX, y: e.clientY };
    setPan((prev) => ({ x: prev.x + dx, y: prev.y + dy }));
  };

  const handlePointerUp = (e: React.PointerEvent<SVGSVGElement>) => {
    draggingRef.current = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {}
  };

  const handleZoomStep = (factor: number) => {
    setZoom((prev) => {
      const next = Math.min(5, Math.max(0.85, Math.round(prev * factor * 100) / 100));
      const ratio = next / prev;
      setPan((p) => ({
        x: VIEW_W / 2 - (VIEW_W / 2 - p.x) * ratio,
        y: VIEW_H / 2 - (VIEW_H / 2 - p.y) * ratio,
      }));
      return next;
    });
  };

  const copyCoordText = (lat: number, lng: number) => {
    navigator.clipboard?.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`).catch(() => {});
    setCopiedCoord(true);
    setTimeout(() => setCopiedCoord(false), 1800);
  };

  const pakuwonPt = projectCoord(PAKUWON_COORD.lat, PAKUWON_COORD.lng, mode);
  const tpPt = projectCoord(TP_COORD.lat, TP_COORD.lng, mode);

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Toolbar Peta Offline */}
      <div className="px-3.5 py-2.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onModeChange("SURABAYA");
              resetView();
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
              mode === "SURABAYA"
                ? "bg-[#0E4DA4] text-white shadow-xs"
                : "bg-white/10 text-slate-300 hover:bg-white/20"
            }`}
          >
            Peta Surabaya Raya (Detail)
          </button>
          <button
            type="button"
            onClick={() => {
              onModeChange("INDONESIA");
              resetView();
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
              mode === "INDONESIA"
                ? "bg-[#0E4DA4] text-white shadow-xs"
                : "bg-white/10 text-slate-300 hover:bg-white/20"
            }`}
          >
            Peta Seluruh Indonesia
          </button>
        </div>

        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => setShowHotspots((v) => !v)}
            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
              showHotspots ? "bg-amber-500/20 text-amber-300 border border-amber-400/40" : "bg-white/10 text-slate-300"
            }`}
          >
            <Flame className="w-3.5 h-3.5" />
            Hotspot Iklan
          </button>
          {mode === "SURABAYA" && (
            <button
              type="button"
              onClick={() => setShowRadiusRings((v) => !v)}
              className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                showRadiusRings ? "bg-sky-500/20 text-sky-300 border border-sky-400/40" : "bg-white/10 text-slate-300"
              }`}
            >
              <Radar className="w-3.5 h-3.5" />
              Radius km
            </button>
          )}
          <div className="flex items-center bg-white/10 rounded-lg p-0.5">
            <button
              type="button"
              onClick={() => handleZoomStep(1.3)}
              className="p-1.5 hover:bg-white/15 rounded-md cursor-pointer"
              title="Perbesar Peta"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => handleZoomStep(0.76)}
              className="p-1.5 hover:bg-white/15 rounded-md cursor-pointer"
              title="Perkecil Peta"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => focusOnCoord(PAKUWON_COORD.lat, PAKUWON_COORD.lng, mode === "SURABAYA" ? 1.5 : 3.2)}
              className="p-1.5 hover:bg-white/15 rounded-md cursor-pointer"
              title="Fokus ke SUKO Pakuwon Mall"
            >
              <Crosshair className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={resetView}
              className="p-1.5 hover:bg-white/15 rounded-md cursor-pointer"
              title="Reset Posisi Peta"
            >
              <RotateCcw className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Kanvas SVG Peta Offline */}
      <div className="relative w-full h-[400px] sm:h-[490px] bg-[#DCEAF8] select-none overflow-hidden">
        <svg
          viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
          className="w-full h-full touch-none cursor-grab active:cursor-grabbing"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        >
          <defs>
            <pattern id="offlineMapGrid" width="40" height="40" patternUnits="userSpaceOnUse">
              <path d="M 40 0 L 0 0 0 40" fill="none" stroke="rgba(14,77,164,0.08)" strokeWidth="1" />
            </pattern>
            <radialGradient id="hotspotOrderGrad">
              <stop offset="0%" stopColor="rgba(245, 158, 11, 0.55)" />
              <stop offset="65%" stopColor="rgba(239, 68, 68, 0.22)" />
              <stop offset="100%" stopColor="rgba(239, 68, 68, 0)" />
            </radialGradient>
            <radialGradient id="hotspotVisitGrad">
              <stop offset="0%" stopColor="rgba(14, 77, 164, 0.40)" />
              <stop offset="65%" stopColor="rgba(59, 130, 246, 0.16)" />
              <stop offset="100%" stopColor="rgba(59, 130, 246, 0)" />
            </radialGradient>
          </defs>

          {/* Latar Laut + Grid Koordinat */}
          <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="#CFE4F7" />
          <rect x="0" y="0" width={VIEW_W} height={VIEW_H} fill="url(#offlineMapGrid)" />

          <g transform={`translate(${pan.x}, ${pan.y}) scale(${zoom})`}>
            {mode === "SURABAYA" ? (
              <>
                {/* Daratan Utama Surabaya - Gresik - Sidoarjo */}
                <path
                  d={ptsToPath(SURABAYA_LAND_MAIN, "SURABAYA", true)}
                  fill="#F6F8FB"
                  stroke="#94B4D8"
                  strokeWidth={1.6 / zoom}
                />
                {/* Pulau Madura (Bangkalan) */}
                <path
                  d={ptsToPath(MADURA_SOUTH_LAND, "SURABAYA", true)}
                  fill="#EFF3F8"
                  stroke="#94B4D8"
                  strokeWidth={1.4 / zoom}
                />

                {/* Label Perairan Selat Madura */}
                <text
                  x={projectCoord(-7.185, 112.835, "SURABAYA").x}
                  y={projectCoord(-7.185, 112.835, "SURABAYA").y}
                  fill="#4B7BB0"
                  fontSize={11 / Math.sqrt(zoom)}
                  fontWeight="700"
                  fontStyle="italic"
                  textAnchor="middle"
                  opacity="0.7"
                >
                  SELAT MADURA
                </text>

                {/* Jaringan Jalan Utama & Tol */}
                {SURABAYA_ROADS.map((rd) => (
                  <path
                    key={rd.name}
                    d={ptsToPath(rd.pts, "SURABAYA", false)}
                    fill="none"
                    stroke={rd.dashed ? "#0E4DA4" : "#CBD5E1"}
                    strokeWidth={(rd.dashed ? 2.4 : 2.2) / zoom}
                    strokeDasharray={rd.dashed ? `${4 / zoom} ${3 / zoom}` : undefined}
                    strokeLinecap="round"
                  />
                ))}

                {/* Ring Radius Iklan dari SUKO Pakuwon Mall (3km, 5km, 10km, 15km) */}
                {showRadiusRings &&
                  [3, 5, 10, 15].map((km) => {
                    const r = kmToSvgRadius(km, "SURABAYA");
                    return (
                      <g key={km}>
                        <circle
                          cx={pakuwonPt.x}
                          cy={pakuwonPt.y}
                          r={r}
                          fill="none"
                          stroke="#0E4DA4"
                          strokeOpacity={km <= 5 ? 0.35 : 0.2}
                          strokeWidth={1.2 / zoom}
                          strokeDasharray={`${5 / zoom} ${4 / zoom}`}
                        />
                        <text
                          x={pakuwonPt.x + r * 0.72}
                          y={pakuwonPt.y - r * 0.72}
                          fill="#0B3B8C"
                          fontSize={9.5 / Math.sqrt(zoom)}
                          fontWeight="800"
                          opacity="0.75"
                        >
                          {km} km
                        </text>
                      </g>
                    );
                  })}

                {/* Label Kecamatan Surabaya & Sekitarnya */}
                {SURABAYA_LABELS.map((lb) => {
                  const pt = projectCoord(lb.lat, lb.lng, "SURABAYA");
                  return (
                    <text
                      key={lb.name}
                      x={pt.x}
                      y={pt.y}
                      fill={lb.major ? "#475569" : "#64748B"}
                      fontSize={(lb.major ? 11.5 : 9.5) / Math.sqrt(zoom)}
                      fontWeight={lb.major ? "900" : "700"}
                      textAnchor="middle"
                      pointerEvents="none"
                      opacity={lb.major ? 0.85 : 0.78}
                    >
                      {lb.name}
                    </text>
                  );
                })}
              </>
            ) : (
              <>
                {/* Poligon Kepulauan Indonesia */}
                {INDONESIA_ISLANDS.map((isl) => (
                  <path
                    key={isl.name}
                    d={ptsToPath(isl.pts, "INDONESIA", true)}
                    fill="#F6F8FB"
                    stroke="#8FB0D6"
                    strokeWidth={1.3 / zoom}
                  />
                ))}
                {/* Label Kota Besar Indonesia */}
                {INDONESIA_CITIES.map((ct) => {
                  const pt = projectCoord(ct.lat, ct.lng, "INDONESIA");
                  return (
                    <g key={ct.name} pointerEvents="none">
                      <circle
                        cx={pt.x}
                        cy={pt.y}
                        r={(ct.highlight ? 3.5 : 2.2) / Math.sqrt(zoom)}
                        fill={ct.highlight ? "#0B3B8C" : "#64748B"}
                      />
                      <text
                        x={pt.x + 5 / Math.sqrt(zoom)}
                        y={pt.y + 3 / Math.sqrt(zoom)}
                        fill={ct.highlight ? "#0B3B8C" : "#475569"}
                        fontSize={(ct.highlight ? 10.5 : 9) / Math.sqrt(zoom)}
                        fontWeight={ct.highlight ? "900" : "700"}
                      >
                        {ct.name}
                      </text>
                    </g>
                  );
                })}
              </>
            )}

            {/* Layer Zona Hotspot Iklan (Heatmap) */}
            {showHotspots &&
              plottedHotspots.map((h) => (
                <g key={`hs-${h.areaLabel}`} pointerEvents="none">
                  <circle
                    cx={h.x}
                    cy={h.y}
                    r={h.radiusPx / Math.sqrt(zoom)}
                    fill={h.orderedVisitors > 0 ? "url(#hotspotOrderGrad)" : "url(#hotspotVisitGrad)"}
                  />
                </g>
              ))}

            {/* Pin Toko Resmi SUKO Pakuwon Mall & Tunjungan Plaza */}
            <g pointerEvents="none">
              <circle
                cx={pakuwonPt.x}
                cy={pakuwonPt.y}
                r={9 / Math.sqrt(zoom)}
                fill="#0B3B8C"
                stroke="#FFFFFF"
                strokeWidth={2.5 / Math.sqrt(zoom)}
              />
              <text
                x={pakuwonPt.x}
                y={pakuwonPt.y + 3 / Math.sqrt(zoom)}
                textAnchor="middle"
                fill="#FFFFFF"
                fontSize={8 / Math.sqrt(zoom)}
                fontWeight="900"
              >
                ★
              </text>
              <rect
                x={pakuwonPt.x + 11 / Math.sqrt(zoom)}
                y={pakuwonPt.y - 9 / Math.sqrt(zoom)}
                width={106 / Math.sqrt(zoom)}
                height={18 / Math.sqrt(zoom)}
                rx={5 / Math.sqrt(zoom)}
                fill="#0B3B8C"
              />
              <text
                x={pakuwonPt.x + 16 / Math.sqrt(zoom)}
                y={pakuwonPt.y + 3 / Math.sqrt(zoom)}
                fill="#FFFFFF"
                fontSize={8.5 / Math.sqrt(zoom)}
                fontWeight="900"
              >
                SUKO Pakuwon
              </text>

              {mode === "SURABAYA" && (
                <>
                  <circle
                    cx={tpPt.x}
                    cy={tpPt.y}
                    r={6 / Math.sqrt(zoom)}
                    fill="#1E6CE0"
                    stroke="#FFFFFF"
                    strokeWidth={2 / Math.sqrt(zoom)}
                  />
                  <text
                    x={tpPt.x + 9 / Math.sqrt(zoom)}
                    y={tpPt.y + 3 / Math.sqrt(zoom)}
                    fill="#0B3B8C"
                    fontSize={8.5 / Math.sqrt(zoom)}
                    fontWeight="800"
                  >
                    SUKO TP
                  </text>
                </>
              )}
            </g>

            {/* Pin Titik Pengunjung & Pemesan */}
            {plottedVisitors.map((v) => {
              const isSelected = selectedVisitorId === v.visitorId;
              const fill = v.hasOrdered
                ? "#10B981" // Hijau-Emas = Sudah Pesan!
                : v.locationSource === "GPS"
                  ? "#2563EB" // Biru = GPS Akurat
                  : "#8B5CF6"; // Ungu = Estimasi IP
              const stroke = v.hasOrdered ? "#FEF08A" : "#FFFFFF";
              const baseR = v.hasOrdered ? 7.5 : v.locationSource === "GPS" ? 6 : 5;
              const r = (isSelected ? baseR + 3 : baseR) / Math.sqrt(zoom);

              return (
                <g
                  key={v.visitorId}
                  data-pin="1"
                  className="cursor-pointer"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectVisitor?.(v);
                  }}
                >
                  {(v.hasOrdered || isSelected) && (
                    <circle
                      data-pin="1"
                      cx={v.x}
                      cy={v.y}
                      r={r * 1.9}
                      fill={fill}
                      opacity={isSelected ? 0.35 : 0.22}
                    />
                  )}
                  <circle
                    data-pin="1"
                    cx={v.x}
                    cy={v.y}
                    r={r}
                    fill={fill}
                    stroke={stroke}
                    strokeWidth={(isSelected ? 3 : 2) / Math.sqrt(zoom)}
                  />
                </g>
              );
            })}
          </g>
        </svg>

        {/* Badge Mode Offline + Statistik Titik Terpetakan */}
        <div className="absolute top-3 left-3 flex flex-wrap items-center gap-1.5 pointer-events-none">
          <span className="px-2.5 py-1 rounded-full bg-slate-900/85 backdrop-blur-xs text-white text-[10px] font-black shadow-sm">
            MAP OFFLINE • {plottedVisitors.length} Titik Terpetakan
          </span>
        </div>

        {/* Legenda Peta */}
        <div className="absolute bottom-3 left-3 bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl px-3 py-2 shadow-md flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-bold text-slate-700">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-amber-200" />
            Sudah Pesan / Order
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
            Pengunjung GPS Akurat
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-violet-500" />
            Estimasi IP (Tanpa GPS)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0B3B8C]" />
            Toko SUKO
          </span>
        </div>

        {/* Kartu Inspector saat Titik Diklik */}
        {selectedVisitor && (
          <div className="absolute top-3 right-3 z-20 w-[290px] max-w-[calc(100%-24px)] bg-white/98 backdrop-blur-xs rounded-2xl border border-blue-200 shadow-xl p-3.5 text-xs">
            <div className="flex items-start justify-between gap-2 pb-2 border-b border-slate-100">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5 flex-wrap">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                      selectedVisitor.hasOrdered
                        ? "bg-emerald-100 text-emerald-700"
                        : selectedVisitor.locationSource === "GPS"
                          ? "bg-blue-100 text-[#0B3B8C]"
                          : "bg-violet-100 text-violet-700"
                    }`}
                  >
                    {selectedVisitor.hasOrdered
                      ? `SUDAH PESAN (${selectedVisitor.checkoutCount}x)`
                      : selectedVisitor.locationSource === "GPS"
                        ? "GPS AKURAT"
                        : "ESTIMASI IP"}
                  </span>
                  <span className="text-[10px] text-slate-400 font-mono">
                    {selectedVisitor.visitorId.slice(0, 10)}
                  </span>
                </div>
                <p className="font-black text-slate-900 mt-1 truncate">
                  {selectedVisitor.lastCustomerName || "Pengunjung Katalog /shop"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onSelectVisitor?.(null)}
                className="p-1 rounded-full hover:bg-slate-100 text-slate-400 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-1.5 mt-2 text-[11px] text-slate-700">
              <div className="flex items-start gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-[#0E4DA4] shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold text-slate-800 leading-tight">{selectedVisitor.areaLabel}</p>
                  {selectedVisitor.distanceKm !== null && (
                    <p className="text-[10px] text-slate-500">
                      Jarak ~{selectedVisitor.distanceKm} km dari Pakuwon
                      {selectedVisitor.accuracyMeters ? ` • akurasi ±${selectedVisitor.accuracyMeters}m` : ""}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1.5">
                {selectedVisitor.deviceType === "Desktop" ? (
                  <Monitor className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                ) : selectedVisitor.deviceType === "Tablet" ? (
                  <Tablet className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                ) : (
                  <Smartphone className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                )}
                <span className="truncate font-semibold">
                  {selectedVisitor.deviceBrandModel} • {selectedVisitor.osName} • {selectedVisitor.browserName}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-1.5 pt-1">
                <div className="rounded-lg bg-slate-50 border border-slate-100 p-1.5 text-center">
                  <p className="text-[9px] font-bold text-slate-400">AKSES</p>
                  <p className="font-black text-slate-800">{selectedVisitor.visitCount}x</p>
                </div>
                <div className="rounded-lg bg-slate-50 border border-slate-100 p-1.5 text-center">
                  <p className="text-[9px] font-bold text-slate-400">LIHAT</p>
                  <p className="font-black text-slate-800">{selectedVisitor.productViewCount}</p>
                </div>
                <div className="rounded-lg bg-emerald-50 border border-emerald-100 p-1.5 text-center">
                  <p className="text-[9px] font-bold text-emerald-600">ORDER</p>
                  <p className="font-black text-emerald-700">{selectedVisitor.checkoutCount}x</p>
                </div>
              </div>

              {selectedVisitor.totalOrderValue > 0 && (
                <div className="rounded-lg bg-emerald-50 border border-emerald-200 px-2.5 py-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-bold text-emerald-800 inline-flex items-center gap-1">
                    <ShoppingBag className="w-3.5 h-3.5" />
                    Total Order
                  </span>
                  <span className="font-black text-emerald-700">
                    {formatRupiah(selectedVisitor.totalOrderValue)}
                  </span>
                </div>
              )}

              {selectedVisitor.lastViewedProduct && (
                <p className="text-[10px] text-slate-500 line-clamp-2">
                  Produk terakhir: <strong className="text-slate-700">{selectedVisitor.lastViewedProduct}</strong>
                </p>
              )}

              {selectedVisitor.lastAddress && (
                <p className="text-[10px] text-slate-500 line-clamp-2">
                  Alamat: <strong className="text-slate-700">{selectedVisitor.lastAddress}</strong>
                </p>
              )}

              {selectedVisitor.lat !== null && selectedVisitor.lng !== null && (
                <button
                  type="button"
                  onClick={() => copyCoordText(selectedVisitor.lat as number, selectedVisitor.lng as number)}
                  className="mt-1 w-full h-8 rounded-lg bg-[#0E4DA4] hover:bg-[#0B3B8C] text-white font-black text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedCoord ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedCoord
                    ? "Koordinat Disalin!"
                    : `Salin Titik Iklan (${selectedVisitor.lat.toFixed(4)}, ${selectedVisitor.lng.toFixed(4)})`}
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
