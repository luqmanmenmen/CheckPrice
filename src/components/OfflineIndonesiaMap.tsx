"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import "leaflet/dist/leaflet.css";
import {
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
  Layers,
  ExternalLink,
  Maximize2,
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

type TileLayerStyle = "GOOGLE_ROAD" | "GOOGLE_HYBRID" | "OSM";

const PAKUWON_COORD = { lat: -7.2896, lng: 112.6747, name: "SUKO 719 Pakuwon Mall" };
const TP_COORD = { lat: -7.2624, lng: 112.7393, name: "SUKO 720 Tunjungan Plaza" };
const SURABAYA_CENTER: [number, number] = [-7.275, 112.725];
const INDONESIA_CENTER: [number, number] = [-2.5, 118.0];

const TILE_CONFIGS: Record<
  TileLayerStyle,
  { label: string; url: string; subdomains?: string[]; maxZoom: number; attribution: string }
> = {
  GOOGLE_ROAD: {
    label: "Google Maps",
    url: "https://mt{s}.google.com/vt/lyrs=m&hl=id&x={x}&y={y}&z={z}",
    subdomains: ["0", "1", "2", "3"],
    maxZoom: 20,
    attribution: "&copy; Google Maps",
  },
  GOOGLE_HYBRID: {
    label: "Satelit",
    url: "https://mt{s}.google.com/vt/lyrs=y&hl=id&x={x}&y={y}&z={z}",
    subdomains: ["0", "1", "2", "3"],
    maxZoom: 20,
    attribution: "&copy; Google Satellite",
  },
  OSM: {
    label: "OpenStreetMap",
    url: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
    maxZoom: 19,
    attribution: "&copy; OpenStreetMap contributors",
  },
};

function formatRupiah(n: number) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function hashOffsetDeg(seed: string): { dLat: number; dLng: number } {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) | 0;
  const angle = ((h & 0xff) / 255) * Math.PI * 2;
  const dist = 0.00035 + (((h >> 8) & 0x0f) / 15) * 0.00045; // ~40-90 meter jitter hanya jika koordinat persis sama
  return { dLat: Math.cos(angle) * dist, dLng: Math.sin(angle) * dist };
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
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<any>(null);
  const leafletRef = useRef<any>(null);
  const tileLayerRef = useRef<any>(null);
  const overlayGroupRef = useRef<any>(null);

  const [mapReady, setMapReady] = useState(false);
  const [tileStyle, setTileStyle] = useState<TileLayerStyle>("GOOGLE_ROAD");
  const [showRadiusRings, setShowRadiusRings] = useState(true);
  const [showHotspots, setShowHotspots] = useState(true);
  const [copiedCoord, setCopiedCoord] = useState(false);

  const validVisitors = useMemo(
    () => visitors.filter((v) => v.lat !== null && v.lng !== null),
    [visitors]
  );

  const selectedVisitor = useMemo(
    () => visitors.find((v) => v.visitorId === selectedVisitorId) || null,
    [visitors, selectedVisitorId]
  );

  // 1. Inisialisasi Leaflet Map sekali di client-side
  useEffect(() => {
    let mounted = true;
    (async () => {
      if (!mapContainerRef.current || mapRef.current) return;
      const L = (await import("leaflet")).default;
      if (!mounted || !mapContainerRef.current) return;
      leafletRef.current = L;

      const map = L.map(mapContainerRef.current, {
        center: mode === "SURABAYA" ? SURABAYA_CENTER : INDONESIA_CENTER,
        zoom: mode === "SURABAYA" ? 12 : 5,
        zoomControl: true,
        attributionControl: true,
      });

      const cfg = TILE_CONFIGS[tileStyle];
      const tl = L.tileLayer(cfg.url, {
        maxZoom: cfg.maxZoom,
        ...(cfg.subdomains ? { subdomains: cfg.subdomains } : {}),
        attribution: cfg.attribution,
      }).addTo(map);

      const overlay = L.layerGroup().addTo(map);

      mapRef.current = map;
      tileLayerRef.current = tl;
      overlayGroupRef.current = overlay;
      setMapReady(true);

      // Pastikan ukuran peta rapi setelah layout selesai
      setTimeout(() => map.invalidateSize(), 250);
    })();

    return () => {
      mounted = false;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        tileLayerRef.current = null;
        overlayGroupRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // 2. Ganti Tile Layer (Google Maps Jalan / Satelit Hybrid / OpenStreetMap)
  useEffect(() => {
    if (!mapReady || !mapRef.current || !leafletRef.current) return;
    const L = leafletRef.current;
    const map = mapRef.current;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_CONFIGS[tileStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      maxZoom: cfg.maxZoom,
      ...(cfg.subdomains ? { subdomains: cfg.subdomains } : {}),
      attribution: cfg.attribution,
    }).addTo(map);
  }, [tileStyle, mapReady]);

  // 3. Pindah View saat Mode berubah (Surabaya Raya <-> Seluruh Indonesia)
  useEffect(() => {
    if (!mapReady || !mapRef.current) return;
    if (mode === "SURABAYA") {
      mapRef.current.flyTo(SURABAYA_CENTER, 12, { duration: 0.7 });
    } else {
      mapRef.current.flyTo(INDONESIA_CENTER, 5, { duration: 0.7 });
    }
  }, [mode, mapReady]);

  // 4. Fokus saat klik baris Hotspot atau Tabel Pengunjung
  useEffect(() => {
    if (!mapReady || !mapRef.current || !focusCoord) return;
    mapRef.current.flyTo([focusCoord.lat, focusCoord.lng], 14, { duration: 0.7 });
  }, [focusCoord, mapReady]);

  // 5. Render Ulang Seluruh Pin Toko, Ring Radius, Zona Hotspot Iklan & Titik Pengunjung
  useEffect(() => {
    if (!mapReady || !overlayGroupRef.current || !leafletRef.current) return;
    const L = leafletRef.current;
    const group = overlayGroupRef.current;
    group.clearLayers();

    // A. Ring Radius Jarak Nyata dari SUKO Pakuwon Mall (3 km, 5 km, 10 km)
    if (showRadiusRings) {
      [
        { km: 3, color: "#0E4DA4", opacity: 0.55 },
        { km: 5, color: "#2563EB", opacity: 0.4 },
        { km: 10, color: "#64748B", opacity: 0.3 },
      ].forEach((r) => {
        L.circle([PAKUWON_COORD.lat, PAKUWON_COORD.lng], {
          radius: r.km * 1000,
          color: r.color,
          weight: 1.5,
          opacity: r.opacity,
          dashArray: "6 6",
          fill: false,
          interactive: false,
        }).addTo(group);
      });
    }

    // B. Zona Hotspot Iklan (Lingkaran Radius Rekomendasi Iklan)
    if (showHotspots) {
      hotspots.forEach((h) => {
        if (h.lat === null || h.lng === null) return;
        const isOrderZone = h.orderedVisitors > 0;
        L.circle([h.lat, h.lng], {
          radius: Math.max(800, Math.min(4000, h.recommendedRadiusKm * 380)),
          color: isOrderZone ? "#EA580C" : "#2563EB",
          weight: 1.2,
          opacity: 0.5,
          fillColor: isOrderZone ? "#F59E0B" : "#3B82F6",
          fillOpacity: isOrderZone ? 0.24 : 0.16,
          interactive: false,
        }).addTo(group);
      });
    }

    // C. Pin Toko Resmi SUKO Pakuwon Mall & Tunjungan Plaza
    const createStoreIcon = (title: string, primary: boolean) =>
      L.divIcon({
        className: "suko-store-pin",
        html: `<div style="display:inline-flex;align-items:center;gap:4px;background:${
          primary ? "#0B3B8C" : "#1D4ED8"
        };color:#fff;font-weight:900;font-size:10px;padding:3px 7px;border-radius:999px;border:2px solid #fff;box-shadow:0 3px 10px rgba(11,59,140,0.45);white-space:nowrap;">★ ${title}</div>`,
        iconSize: [110, 24],
        iconAnchor: [55, 12],
      });

    L.marker([PAKUWON_COORD.lat, PAKUWON_COORD.lng], {
      icon: createStoreIcon("SUKO Pakuwon", true),
      zIndexOffset: 500,
    }).addTo(group);

    L.marker([TP_COORD.lat, TP_COORD.lng], {
      icon: createStoreIcon("SUKO TP", false),
      zIndexOffset: 450,
    }).addTo(group);

    // D. Pin Titik Pengunjung & Pemesan (dengan jitter halus jika ada pin bertumpuk persis sama)
    const dupTracker = new Map<string, number>();
    validVisitors.forEach((v) => {
      const baseLat = v.lat as number;
      const baseLng = v.lng as number;
      const key = `${baseLat.toFixed(4)},${baseLng.toFixed(4)}`;
      const dupIdx = dupTracker.get(key) || 0;
      dupTracker.set(key, dupIdx + 1);
      const off = dupIdx > 0 ? hashOffsetDeg(v.visitorId) : { dLat: 0, dLng: 0 };
      const lat = baseLat + off.dLat;
      const lng = baseLng + off.dLng;

      const isSelected = selectedVisitorId === v.visitorId;
      const bg = v.hasOrdered
        ? "#10B981" // Hijau-Emas = Sudah Pesan
        : v.locationSource === "GPS"
          ? "#2563EB" // Biru = GPS Akurat
          : "#8B5CF6"; // Ungu = Estimasi IP
      const border = v.hasOrdered ? "#FEF08A" : "#FFFFFF";
      const size = isSelected ? 22 : v.hasOrdered ? 18 : 14;
      const ringShadow = isSelected
        ? `0 0 0 6px ${bg}55, 0 3px 10px rgba(0,0,0,0.35)`
        : v.hasOrdered
          ? `0 0 0 4px rgba(16,185,129,0.35), 0 2px 6px rgba(0,0,0,0.3)`
          : `0 2px 6px rgba(0,0,0,0.3)`;

      const icon = L.divIcon({
        className: "suko-visitor-pin",
        html: `<div style="width:${size}px;height:${size}px;border-radius:999px;background:${bg};border:2.5px solid ${border};box-shadow:${ringShadow};cursor:pointer;transition:transform 0.15s;"></div>`,
        iconSize: [size, size],
        iconAnchor: [size / 2, size / 2],
      });

      const marker = L.marker([lat, lng], {
        icon,
        zIndexOffset: isSelected ? 900 : v.hasOrdered ? 700 : 600,
      }).addTo(group);

      marker.bindTooltip(
        `<div style="font-size:11px;font-weight:800;">${
          v.lastCustomerName || (v.hasOrdered ? "Pemesan SUKO" : "Pengunjung /shop")
        }</div><div style="font-size:10px;color:#475569;">${v.areaLabel} • ${v.deviceBrandModel}</div>`,
        { direction: "top", offset: [0, -8] }
      );

      marker.on("click", () => {
        onSelectVisitor?.(v);
      });
    });
  }, [mapReady, validVisitors, hotspots, showRadiusRings, showHotspots, selectedVisitorId, onSelectVisitor]);

  const handleFitAllVisitors = () => {
    if (!mapRef.current || !leafletRef.current || validVisitors.length === 0) return;
    const L = leafletRef.current;
    const pts: [number, number][] = validVisitors.map((v) => [v.lat as number, v.lng as number]);
    pts.push([PAKUWON_COORD.lat, PAKUWON_COORD.lng]);
    const bounds = L.latLngBounds(pts);
    mapRef.current.fitBounds(bounds, { padding: [50, 50], maxZoom: 15 });
  };

  const copyCoordText = (lat: number, lng: number) => {
    navigator.clipboard?.writeText(`${lat.toFixed(5)}, ${lng.toFixed(5)}`).catch(() => {});
    setCopiedCoord(true);
    setTimeout(() => setCopiedCoord(false), 1800);
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
      {/* Toolbar Peta Interaktif */}
      <div className="px-3.5 py-2.5 bg-slate-900 text-white flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <button
            type="button"
            onClick={() => onModeChange("SURABAYA")}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
              mode === "SURABAYA"
                ? "bg-[#0E4DA4] text-white shadow-xs"
                : "bg-white/10 text-slate-300 hover:bg-white/20"
            }`}
          >
            Surabaya Raya
          </button>
          <button
            type="button"
            onClick={() => onModeChange("INDONESIA")}
            className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all cursor-pointer ${
              mode === "INDONESIA"
                ? "bg-[#0E4DA4] text-white shadow-xs"
                : "bg-white/10 text-slate-300 hover:bg-white/20"
            }`}
          >
            Seluruh Indonesia
          </button>

          {/* Switcher Gaya Peta Asli: Google Maps / Satelit / OpenStreetMap */}
          <div className="flex items-center bg-white/10 rounded-lg p-0.5 ml-0.5">
            {(["GOOGLE_ROAD", "GOOGLE_HYBRID", "OSM"] as TileLayerStyle[]).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setTileStyle(st)}
                className={`px-2 py-1 rounded-md text-[10px] font-black transition-all cursor-pointer inline-flex items-center gap-1 ${
                  tileStyle === st
                    ? "bg-white text-slate-900"
                    : "text-slate-300 hover:text-white"
                }`}
              >
                {st === "GOOGLE_ROAD" && <Layers className="w-3 h-3" />}
                {TILE_CONFIGS[st].label}
              </button>
            ))}
          </div>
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
            Hotspot
          </button>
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
          <button
            type="button"
            onClick={() =>
              mapRef.current?.flyTo([PAKUWON_COORD.lat, PAKUWON_COORD.lng], 13, { duration: 0.6 })
            }
            className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
            title="Fokus ke SUKO Pakuwon Mall"
          >
            <Crosshair className="w-3.5 h-3.5" />
            Pakuwon
          </button>
          {validVisitors.length > 0 && (
            <button
              type="button"
              onClick={handleFitAllVisitors}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 text-emerald-200 border border-emerald-400/30 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              title="Sesuaikan peta ke semua titik pengunjung"
            >
              <Maximize2 className="w-3 h-3" />
              Semua Titik ({validVisitors.length})
            </button>
          )}
        </div>
      </div>

      {/* Area Peta Leaflet Asli */}
      <div className="relative w-full h-[430px] sm:h-[520px] bg-slate-100">
        <div ref={mapContainerRef} className="w-full h-full z-0" />

        {/* Legenda Peta */}
        <div className="absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-xs border border-slate-200 rounded-xl px-3 py-2 shadow-md flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-bold text-slate-700 pointer-events-auto">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 ring-2 ring-amber-200" />
            Sudah Pesan / Order
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-blue-600" />
            GPS Akurat
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-violet-500" />
            Estimasi IP
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-full bg-[#0B3B8C]" />
            Toko SUKO
          </span>
        </div>

        {/* Kartu Inspector saat Pin Pengunjung Diklik */}
        {selectedVisitor && (
          <div className="absolute top-3 right-3 z-[450] w-[295px] max-w-[calc(100%-24px)] bg-white/98 backdrop-blur-xs rounded-2xl border border-blue-200 shadow-2xl p-3.5 text-xs">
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
                <div className="grid grid-cols-2 gap-1.5 mt-1">
                  <button
                    type="button"
                    onClick={() => copyCoordText(selectedVisitor.lat as number, selectedVisitor.lng as number)}
                    className="h-8 rounded-lg bg-[#0E4DA4] hover:bg-[#0B3B8C] text-white font-black text-[10px] inline-flex items-center justify-center gap-1 cursor-pointer"
                  >
                    {copiedCoord ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                    {copiedCoord ? "Disalin!" : "Salin Pin Iklan"}
                  </button>
                  <a
                    href={`https://www.google.com/maps?q=${selectedVisitor.lat},${selectedVisitor.lng}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="h-8 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-black text-[10px] inline-flex items-center justify-center gap-1"
                  >
                    Google Maps <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
