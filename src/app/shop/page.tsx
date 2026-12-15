"use client";

import { useState, useEffect, useMemo, useCallback, useRef } from "react";
import {
  Search,
  ShoppingCart,
  MessageCircle,
  Sparkles,
  Flame,
  CheckCircle2,
  XCircle,
  X,
  Plus,
  Minus,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Loader2,
  ShieldCheck,
  ShoppingBag,
  ArrowUpDown,
  Tag,
  Package,
  SlidersHorizontal,
  MapPin,
  Store,
  Truck,
  CreditCard,
  User,
  Check,
  Clock,
  Receipt,
  Navigation,
  AlertTriangle,
  Lock,
} from "lucide-react";
import {
  isJunkRetailImageDimensions,
} from "@/lib/imageController";
import { buildAdminUniqueProductUrl } from "@/lib/shopLinkCode";

const WA_PHONE_INTL = "6285771123000";
const WA_PHONE_DISPLAY = "0857-7112-3000";
const CART_STORAGE_KEY = "suko_ecommerce_cart_v1";
const CUSTOMER_STORAGE_KEY = "suko_ecommerce_customer_v1";
const ORDERS_STORAGE_KEY = "suko_ecommerce_orders_v1";
const VISITOR_STORAGE_KEY = "suko_shop_visitor_id_v1";

function getOrCreateShopVisitorId(): string {
  if (typeof window === "undefined") return "";
  try {
    let vid = localStorage.getItem(VISITOR_STORAGE_KEY) || "";
    if (!vid || vid.length < 8) {
      const rand = Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      vid = `v_${rand}`;
      localStorage.setItem(VISITOR_STORAGE_KEY, vid);
    }
    return vid;
  } catch {
    return `v_${Date.now().toString(36)}`;
  }
}

function sendShopTrackEvent(event: string, extra?: Record<string, unknown>) {
  if (typeof window === "undefined") return;
  try {
    const visitorId = getOrCreateShopVisitorId();
    if (!visitorId) return;
    const payload = {
      visitorId,
      event,
      screen: `${window.screen?.width || 0}x${window.screen?.height || 0}`,
      referrer: document.referrer || "",
      ...(extra || {}),
    };
    fetch("/api/shop/track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

interface RegionOption {
  id: string;
  name: string;
  postalCode?: string;
}

interface ShippingMethodOption {
  id: string;
  label: string;
  desc: string;
  requiresSurabaya: boolean;
}

const SHIPPING_METHODS: ShippingMethodOption[] = [
  {
    id: "INSTANT",
    label: "Instan / Same Day (GoSend / GrabExpress)",
    desc: "Khusus Area Kota Surabaya • Wajib Lokasi Akurat",
    requiresSurabaya: true,
  },
  {
    id: "SPX",
    label: "Shopee Express / SPX (Instan / Same Day)",
    desc: "Khusus Area Kota Surabaya • Wajib Lokasi Akurat",
    requiresSurabaya: true,
  },
  {
    id: "JNE",
    label: "JNE (Reguler / YES)",
    desc: "Tersedia untuk Surabaya & Luar Surabaya (Seluruh Indonesia)",
    requiresSurabaya: false,
  },
  {
    id: "JNT",
    label: "J&T Express (Reguler)",
    desc: "Tersedia untuk Surabaya & Luar Surabaya (Seluruh Indonesia)",
    requiresSurabaya: false,
  },
  {
    id: "SICEPAT",
    label: "SiCepat / AnterAja (Reguler)",
    desc: "Tersedia untuk Surabaya & Luar Surabaya (Seluruh Indonesia)",
    requiresSurabaya: false,
  },
];

const DEFAULT_REGULAR_SHIPPING =
  SHIPPING_METHODS.find((m) => !m.requiresSurabaya)?.label || "JNE (Reguler / YES)";

type GeoVerifyStatus = "idle" | "checking" | "surabaya" | "outside" | "denied" | "error";

interface GeoVerifyInfo {
  cityLabel: string;
  distanceKm: number | null;
  accuracyMeters: number | null;
}

interface LocationPopupState {
  reason: "require_location" | "outside_surabaya" | "outside_address";
  requestedMethod?: string;
}

const PICKUP_TIME_OPTIONS = [
  "Hari Ini (Ambil Langsung di Toko)",
  "Besok (Konfirmasi Jam via WA)",
  "Jadwal Lain (Diskusi dengan Admin WA)",
];

interface ShopCardProduct {
  key: string;
  article: string;
  sku: string;
  title: string;
  brandGroup: string;
  subBrand: string;
  categoryKey: string;
  gender: string;
  imageUrl: string | null;
  hargaNormal: number;
  hargaPromo: number | null;
  effectivePrice: number;
  discountPct: number;
  hasPriceRange?: boolean;
  promoLabel: string | null;
  colors: string[];
  sizes: string[];
  variantCount: number;
  isReady: boolean;
}

interface ShopVariant {
  sku: string;
  color: string;
  size: string;
  isReady: boolean;
  hargaNormal: number;
  hargaPromo: number | null;
  effectivePrice: number;
  discountPct: number;
  hasPriceRange?: boolean;
  promoLabel: string | null;
  imageUrl: string | null;
}

interface ShopProductDetail {
  article: string;
  repSku: string;
  title: string;
  brand: string;
  brandGroup: string;
  dept: string;
  isReady: boolean;
  hargaNormal: number;
  hargaPromo: number | null;
  effectivePrice: number;
  discountPct: number;
  hasPriceRange?: boolean;
  promoLabel: string | null;
  colors: string[];
  colorImages: Record<string, string[]>;
  gallery: string[];
  variants: ShopVariant[];
}

interface CartItem {
  sku: string;
  article: string;
  title: string;
  color: string;
  size: string;
  price: number;
  hargaNormal: number;
  imageUrl: string | null;
  qty: number;
  selected?: boolean;
}

interface CheckedOutOrder {
  id: string;
  createdAt: string;
  customerName: string;
  fulfillmentLabel: string;
  totalQty: number;
  totalPrice: number;
  items: CartItem[];
  waMessage: string;
}

const CATEGORY_STRIP = [
  { key: "ALL", gender: "ALL", promo: false, label: "Semua", emoji: "🛍️" },
  { key: "ALL", gender: "ALL", promo: true, label: "Flash Sale", emoji: "⚡" },
  { key: "ALL", gender: "MEN", promo: false, label: "Pria", emoji: "👔" },
  { key: "ALL", gender: "LADIES", promo: false, label: "Wanita", emoji: "👗" },
  { key: "ALL", gender: "BOYS", promo: false, label: "Boy", emoji: "👦" },
  { key: "ALL", gender: "GIRLS", promo: false, label: "Girl", emoji: "👧" },
  { key: "SPORT", gender: "ALL", promo: false, label: "SUKO GO", emoji: "🏃" },
  { key: "ATASAN", gender: "ALL", promo: false, label: "Atasan", emoji: "👕" },
  { key: "CELANA", gender: "ALL", promo: false, label: "Celana", emoji: "👖" },
  { key: "JAKET", gender: "ALL", promo: false, label: "Jaket", emoji: "🧥" },
  { key: "DRESS_ROK", gender: "ALL", promo: false, label: "Dress & Rok", emoji: "🌸" },
  { key: "TAS_AKSESORIS", gender: "ALL", promo: false, label: "Tas & Acc", emoji: "👜" },
];

function formatRupiah(n: number | null | undefined) {
  return "Rp" + Number(n || 0).toLocaleString("id-ID");
}

function buildWaUrl(text: string) {
  return `https://wa.me/${WA_PHONE_INTL}?text=${encodeURIComponent(text)}`;
}

// Cache biner gambar sementara di memori JS (hilang saat tab ditutup, 0% tersimpan sebagai file/URL publik)
const shopDecodedBlobCache = new Map<string, Blob>();
const SHOP_BLOB_CACHE_MAX = 120;

async function fetchProtectedShopImageBlob(signedPath: string): Promise<Blob | null> {
  if (!signedPath || !signedPath.startsWith("/api/shop/img?t=")) return null;
  const cached = shopDecodedBlobCache.get(signedPath);
  if (cached) return cached;

  const res = await fetch(signedPath, {
    method: "GET",
    headers: { "x-shop-render": "1" },
    cache: "no-store",
    credentials: "same-origin",
  });
  if (!res.ok) return null;

  const mime = res.headers.get("x-shop-mime") || "image/jpeg";
  const enc = new Uint8Array(await res.arrayBuffer());
  if (enc.length < 16) return null;

  const seed = enc[1];
  if ((enc[0] ^ seed) !== 0x53) return null;

  const plain = new Uint8Array(enc.length - 2);
  for (let i = 0; i < plain.length; i++) {
    plain[i] = enc[i + 2] ^ ((seed + i * 17) & 0xff);
  }
  const blob = new Blob([plain], { type: mime });
  if (shopDecodedBlobCache.size >= SHOP_BLOB_CACHE_MAX) {
    const oldest = shopDecodedBlobCache.keys().next().value;
    if (oldest !== undefined) shopDecodedBlobCache.delete(oldest);
  }
  shopDecodedBlobCache.set(signedPath, blob);
  return blob;
}

function ShopImage({
  src,
  alt,
  className = "w-full h-full",
}: {
  src?: string | null;
  alt: string;
  sku?: string;
  article?: string;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [inView, setInView] = useState(false);
  const [status, setStatus] = useState<"idle" | "loading" | "ready" | "error">("idle");

  const validTokenPath = useMemo(() => {
    const s = String(src || "").trim();
    return s.startsWith("/api/shop/img?t=") ? s : "";
  }, [src]);

  useEffect(() => {
    if (!validTokenPath) {
      setStatus("error");
      return;
    }
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === "undefined") {
      setInView(true);
      return;
    }
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setInView(true);
          obs.disconnect();
        }
      },
      { rootMargin: "220px" }
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [validTokenPath]);

  useEffect(() => {
    if (!inView || !validTokenPath) return;
    let cancelled = false;
    setStatus("loading");

    (async () => {
      try {
        const blob = await fetchProtectedShopImageBlob(validTokenPath);
        if (cancelled) return;
        if (!blob) {
          setStatus("error");
          return;
        }
        const bitmap = await createImageBitmap(blob);
        if (cancelled) {
          bitmap.close();
          return;
        }
        if (isJunkRetailImageDimensions(bitmap.width, bitmap.height)) {
          bitmap.close();
          setStatus("error");
          return;
        }

        const canvas = canvasRef.current;
        const box = containerRef.current;
        if (!canvas || !box) {
          bitmap.close();
          return;
        }

        const dpr = Math.min(2, window.devicePixelRatio || 1);
        const cssW = Math.max(120, box.clientWidth || 300);
        const cssH = Math.max(150, box.clientHeight || 375);
        canvas.width = Math.round(cssW * dpr);
        canvas.height = Math.round(cssH * dpr);

        const ctx = canvas.getContext("2d");
        if (!ctx) {
          bitmap.close();
          setStatus("error");
          return;
        }

        // Render proporsional ala `object-cover object-top`
        const scale = Math.max(canvas.width / bitmap.width, canvas.height / bitmap.height);
        const drawW = bitmap.width * scale;
        const drawH = bitmap.height * scale;
        const dx = (canvas.width - drawW) / 2;
        const dy = 0; // object-top agar wajah/bagian atas produk selalu utuh

        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(bitmap, dx, dy, drawW, drawH);
        bitmap.close();

        // Watermark diagonal halus anti-curi foto (tetap bersih & jernih dilihat customer)
        if (cssW >= 110) {
          ctx.save();
          ctx.translate(canvas.width / 2, canvas.height / 2);
          ctx.rotate(-Math.PI / 6);
          ctx.font = `800 ${Math.max(11, Math.round(canvas.width * 0.055))}px sans-serif`;
          ctx.fillStyle = "rgba(11, 59, 140, 0.11)";
          ctx.textAlign = "center";
          ctx.fillText("SUKO PAKUWON", 0, 0);
          ctx.restore();
        }

        setStatus("ready");
      } catch {
        if (!cancelled) setStatus("error");
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [inView, validTokenPath]);

  return (
    <div
      ref={containerRef}
      aria-label={alt}
      onContextMenu={(e) => e.preventDefault()}
      onDragStart={(e) => e.preventDefault()}
      style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none", userSelect: "none" }}
      className={`relative select-none overflow-hidden bg-slate-100 ${className}`}
    >
      {status === "error" || !validTokenPath ? (
        <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-300 gap-1 p-3">
          <Package className="w-8 h-8" />
          <span className="text-[10px] font-bold text-slate-400">SUKO</span>
        </div>
      ) : (
        <>
          <canvas
            ref={canvasRef}
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            className={`w-full h-full block transition-opacity duration-200 ${status === "ready" ? "opacity-100" : "opacity-0"
              }`}
          />
          {status !== "ready" && (
            <div className="absolute inset-0 bg-slate-100 animate-pulse flex items-center justify-center">
              <Package className="w-6 h-6 text-slate-300" />
            </div>
          )}
          {/* Lapisan perisai transparan memblokir long-press / klik kanan langsung ke elemen canvas */}
          <div
            onContextMenu={(e) => e.preventDefault()}
            onDragStart={(e) => e.preventDefault()}
            className="absolute inset-0 z-10 bg-transparent select-none"
          />
        </>
      )}
    </div>
  );
}

export default function SukoEcommerceShopPage() {
  const [items, setItems] = useState<ShopCardProduct[]>([]);
  const [flashSale, setFlashSale] = useState<ShopCardProduct[]>([]);
  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Default prioritas barang READY saja (`onlyReady = true`) dengan tema Putih-Biru SUKO
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeStripIdx, setActiveStripIdx] = useState(0);
  const [brandFilter, setBrandFilter] = useState<"SUKO" | "ALL">("SUKO");
  const [category, setCategory] = useState("ALL");
  const [gender, setGender] = useState("ALL");
  const [onlyPromo, setOnlyPromo] = useState(false);
  const [onlyReady, setOnlyReady] = useState(true);
  const [sort, setSort] = useState<"RECOMMENDED" | "DISCOUNT" | "PRICE_ASC" | "PRICE_DESC">("RECOMMENDED");
  const [page, setPage] = useState(1);

  // Detail Modal + Auto Live-Sync Stock & Foto
  const [detailLoading, setDetailLoading] = useState(false);
  const [activeProduct, setActiveProduct] = useState<ShopProductDetail | null>(null);
  const [liveSyncing, setLiveSyncing] = useState(false);
  const [liveSyncDone, setLiveSyncDone] = useState(false);
  const [selectedColor, setSelectedColor] = useState("");
  const [selectedSize, setSelectedSize] = useState("");
  const [detailQty, setDetailQty] = useState(1);
  const [activePhotoIdx, setActivePhotoIdx] = useState(0);

  // Cart Drawer, Riwayat Checkout Lokal (Tanpa Login) & Checkout WA
  const [cart, setCart] = useState<CartItem[]>([]);
  const [orderHistory, setOrderHistory] = useState<CheckedOutOrder[]>([]);
  const [drawerTab, setDrawerTab] = useState<"cart" | "orders">("cart");
  const [cartOpen, setCartOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [memberNumber, setMemberNumber] = useState("");
  const [streetDetail, setStreetDetail] = useState("");
  const [customerNote, setCustomerNote] = useState("");

  // Dropdown Berjenjang Wilayah Seluruh Indonesia (ala daftar CPNS)
  const [provinces, setProvinces] = useState<RegionOption[]>([]);
  const [regencies, setRegencies] = useState<RegionOption[]>([]);
  const [districts, setDistricts] = useState<RegionOption[]>([]);
  const [villages, setVillages] = useState<RegionOption[]>([]);
  const [postalOptions, setPostalOptions] = useState<RegionOption[]>([]);

  const [selectedProvinceId, setSelectedProvinceId] = useState("");
  const [selectedProvinceName, setSelectedProvinceName] = useState("");
  const [selectedRegencyId, setSelectedRegencyId] = useState("");
  const [selectedRegencyName, setSelectedRegencyName] = useState("");
  const [selectedDistrictId, setSelectedDistrictId] = useState("");
  const [selectedDistrictName, setSelectedDistrictName] = useState("");
  const [selectedVillageId, setSelectedVillageId] = useState("");
  const [selectedVillageName, setSelectedVillageName] = useState("");
  const [selectedPostalCode, setSelectedPostalCode] = useState("");
  const [loadingRegionLevel, setLoadingRegionLevel] = useState<string>("");

  // Metode Penerimaan (di bawah sendiri): Pickup di Toko vs Pengiriman + Metode Ekspedisi
  const [fulfillmentType, setFulfillmentType] = useState<"PICKUP" | "DELIVERY">("PICKUP");
  const [shippingMethod, setShippingMethod] = useState<string>(DEFAULT_REGULAR_SHIPPING);
  const [pickupTime, setPickupTime] = useState<string>(PICKUP_TIME_OPTIONS[0]);

  // Verifikasi Lokasi Akurat (GPS) untuk Pengiriman Khusus Area Kota Surabaya (Instan / Same Day & SPX)
  const [geoStatus, setGeoStatus] = useState<GeoVerifyStatus>("idle");
  const [geoInfo, setGeoInfo] = useState<GeoVerifyInfo | null>(null);
  const [locationPopup, setLocationPopup] = useState<LocationPopupState | null>(null);
  const [pendingInstantMethod, setPendingInstantMethod] = useState<string | null>(null);

  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  const syncSeqRef = useRef(0);

  const showToast = useCallback((msg: string, type: "success" | "error" | "info" = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Proteksi anti-download & anti-inspect shortcut global khusus halaman /shop
  useEffect(() => {
    const blockContext = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      const tag = target.tagName.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select") return;
      e.preventDefault();
    };
    const blockKeys = (e: KeyboardEvent) => {
      const k = e.key.toLowerCase();
      if (
        e.key === "F12" ||
        ((e.ctrlKey || e.metaKey) && (k === "s" || k === "u")) ||
        ((e.ctrlKey || e.metaKey) && e.shiftKey && (k === "i" || k === "j" || k === "c"))
      ) {
        e.preventDefault();
      }
    };
    const blockDrag = (e: DragEvent) => {
      e.preventDefault();
    };
    document.addEventListener("contextmenu", blockContext);
    document.addEventListener("keydown", blockKeys);
    document.addEventListener("dragstart", blockDrag);
    return () => {
      document.removeEventListener("contextmenu", blockContext);
      document.removeEventListener("keydown", blockKeys);
      document.removeEventListener("dragstart", blockDrag);
    };
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          setCart(
            parsed.map((item: any) => ({
              ...item,
              selected: item?.selected !== false,
            }))
          );
        }
      }
      const savedOrders = localStorage.getItem(ORDERS_STORAGE_KEY);
      if (savedOrders) {
        const parsedOrders = JSON.parse(savedOrders);
        if (Array.isArray(parsedOrders)) setOrderHistory(parsedOrders);
      }
      const savedCust = localStorage.getItem(CUSTOMER_STORAGE_KEY);
      if (savedCust) {
        const c = JSON.parse(savedCust);
        if (c && typeof c === "object") {
          if (c.customerName) setCustomerName(String(c.customerName));
          if (c.memberNumber) setMemberNumber(String(c.memberNumber));
          if (c.streetDetail) setStreetDetail(String(c.streetDetail));
          if (c.fulfillmentType === "DELIVERY" || c.fulfillmentType === "PICKUP") {
            setFulfillmentType(c.fulfillmentType);
          }
          if (c.shippingMethod && SHIPPING_METHODS.some((m) => m.label === String(c.shippingMethod))) {
            setShippingMethod(String(c.shippingMethod));
          }
        }
      }
    } catch { }
  }, []);

  // =========================================================================
  // AKSES LOKASI AKURAT (GPS) — DETEKSI SURABAYA VS LUAR SURABAYA
  // =========================================================================
  const isAddressOutsideSurabaya = useMemo(() => {
    if (selectedRegencyId && selectedRegencyId !== "35.78") return true;
    if (selectedRegencyName && !/\bsurabaya\b/i.test(selectedRegencyName)) return true;
    return false;
  }, [selectedRegencyId, selectedRegencyName]);

  const canUseSurabayaInstant = geoStatus === "surabaya" && !isAddressOutsideSurabaya;

  const selectedShippingObj = useMemo(
    () => SHIPPING_METHODS.find((m) => m.label === shippingMethod) || SHIPPING_METHODS[2],
    [shippingMethod]
  );

  // Otomatis nonaktifkan pilihan Instan/SPX jika lokasi tidak terverifikasi di Surabaya atau alamat di luar Surabaya
  useEffect(() => {
    if (!canUseSurabayaInstant && selectedShippingObj?.requiresSurabaya) {
      setShippingMethod(DEFAULT_REGULAR_SHIPPING);
    }
  }, [canUseSurabayaInstant, selectedShippingObj]);

  const requestAccurateLocation = useCallback(
    async (opts?: { silent?: boolean; autoSelectMethod?: string }) => {
      if (typeof window === "undefined" || !("geolocation" in navigator)) {
        setGeoStatus("error");
        if (!opts?.silent) {
          showToast("Browser Anda tidak mendukung akses GPS / Lokasi Akurat.", "error");
        }
        return;
      }

      setGeoStatus("checking");
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          try {
            const res = await fetch("/api/shop/geo-check", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({
                lat: pos.coords.latitude,
                lng: pos.coords.longitude,
                accuracy: pos.coords.accuracy,
              }),
            });
            const data = await res.json();
            if (!res.ok || !data?.success) {
              setGeoStatus("error");
              if (!opts?.silent) showToast("Gagal memverifikasi titik lokasi. Coba lagi.", "error");
              return;
            }

            const info: GeoVerifyInfo = {
              cityLabel: String(data.cityLabel || (data.isSurabaya ? "Kota Surabaya" : "Luar Surabaya")),
              distanceKm: typeof data.distanceKm === "number" ? data.distanceKm : null,
              accuracyMeters: typeof data.accuracyMeters === "number" ? data.accuracyMeters : null,
            };
            setGeoInfo(info);

            // Rekam lokasi GPS akurat ke analitik Super Admin (/super-admin/analitik-shop)
            sendShopTrackEvent("geo", {
              lat: pos.coords.latitude,
              lng: pos.coords.longitude,
              accuracyMeters: pos.coords.accuracy,
              city: data.city || "",
              locality: data.locality || "",
              province: data.province || "",
              isSurabaya: Boolean(data.isSurabaya),
              distanceKm: data.distanceKm,
            });

            if (data.isSurabaya) {
              setGeoStatus("surabaya");
              const desired = opts?.autoSelectMethod || pendingInstantMethod;
              setPendingInstantMethod(null);
              if (desired && !isAddressOutsideSurabaya) {
                setShippingMethod(desired);
                setLocationPopup(null);
                showToast(`Lokasi terverifikasi: ${info.cityLabel}. Pengiriman Instan / SPX aktif!`, "success");
              } else {
                setLocationPopup(null);
                if (!opts?.silent) {
                  showToast(`Lokasi terverifikasi di ${info.cityLabel}.`, "success");
                }
              }
            } else {
              setGeoStatus("outside");
              setPendingInstantMethod(null);
              setShippingMethod((cur) => {
                const obj = SHIPPING_METHODS.find((m) => m.label === cur);
                return obj?.requiresSurabaya ? DEFAULT_REGULAR_SHIPPING : cur;
              });
              if (opts?.autoSelectMethod || !opts?.silent) {
                setLocationPopup({
                  reason: "outside_surabaya",
                  requestedMethod: opts?.autoSelectMethod,
                });
              }
            }
          } catch {
            setGeoStatus("error");
            if (!opts?.silent) showToast("Koneksi verifikasi lokasi terganggu. Coba lagi.", "error");
          }
        },
        (err) => {
          if (err.code === err.PERMISSION_DENIED) {
            setGeoStatus("denied");
            if (!opts?.silent) {
              setLocationPopup({
                reason: "require_location",
                requestedMethod: opts?.autoSelectMethod || pendingInstantMethod || undefined,
              });
            }
          } else {
            setGeoStatus("error");
            if (!opts?.silent) {
              showToast("Gagal membaca sinyal GPS akurat. Pastikan GPS perangkat menyala.", "error");
            }
          }
        },
        {
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 60000,
        }
      );
    },
    [isAddressOutsideSurabaya, pendingInstantMethod, showToast]
  );

  // Otomatis minta akses lokasi akurat & rekam kunjungan saat pengunjung pertama kali masuk ke /shop
  const geoAutoTriggeredRef = useRef(false);
  useEffect(() => {
    if (geoAutoTriggeredRef.current || typeof window === "undefined") return;
    geoAutoTriggeredRef.current = true;

    // Rekam kunjungan awal (device, OS, browser, referrer + IP Geo fallback di server)
    const navAny = navigator as any;
    if (navAny.userAgentData?.getHighEntropyValues) {
      navAny.userAgentData
        .getHighEntropyValues(["model", "platform"])
        .then((vals: any) => {
          const hint = [vals?.model].filter(Boolean).join(" ").trim();
          sendShopTrackEvent("visit", hint ? { deviceHint: hint } : undefined);
        })
        .catch(() => sendShopTrackEvent("visit"));
    } else {
      sendShopTrackEvent("visit");
    }

    if (!("geolocation" in navigator)) {
      setGeoStatus("error");
      return;
    }
    if (navAny.permissions?.query) {
      navAny.permissions
        .query({ name: "geolocation" })
        .then((perm: any) => {
          if (perm.state === "denied") {
            setGeoStatus("denied");
          } else {
            requestAccurateLocation({ silent: true });
          }
        })
        .catch(() => {
          requestAccurateLocation({ silent: true });
        });
    } else {
      requestAccurateLocation({ silent: true });
    }
  }, [requestAccurateLocation]);

  const handleSelectShippingMethod = (method: ShippingMethodOption) => {
    if (!method.requiresSurabaya) {
      setShippingMethod(method.label);
      return;
    }
    if (isAddressOutsideSurabaya) {
      setLocationPopup({
        reason: "outside_address",
        requestedMethod: method.label,
      });
      return;
    }
    if (geoStatus === "outside") {
      setLocationPopup({
        reason: "outside_surabaya",
        requestedMethod: method.label,
      });
      return;
    }
    if (geoStatus !== "surabaya") {
      setPendingInstantMethod(method.label);
      setLocationPopup({
        reason: "require_location",
        requestedMethod: method.label,
      });
      return;
    }
    setShippingMethod(method.label);
  };

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch { }
  }, [cart]);

  useEffect(() => {
    try {
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orderHistory));
    } catch { }
  }, [orderHistory]);

  useEffect(() => {
    try {
      localStorage.setItem(
        CUSTOMER_STORAGE_KEY,
        JSON.stringify({
          customerName,
          memberNumber,
          streetDetail,
          fulfillmentType,
          shippingMethod,
        })
      );
    } catch { }
  }, [customerName, memberNumber, streetDetail, fulfillmentType, shippingMethod]);

  // Muat daftar 38 Provinsi Indonesia begitu Keranjang dibuka
  useEffect(() => {
    if (!cartOpen || provinces.length > 0) return;
    let active = true;
    setLoadingRegionLevel("provinces");
    fetch("/api/shop/regions?level=provinces")
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.success && Array.isArray(d.items)) {
          setProvinces(d.items);
        }
      })
      .catch(() => { })
      .finally(() => {
        if (active) setLoadingRegionLevel("");
      });
    return () => {
      active = false;
    };
  }, [cartOpen, provinces.length]);

  const handleProvinceChange = async (provId: string) => {
    const found = provinces.find((p) => p.id === provId);
    setSelectedProvinceId(provId);
    setSelectedProvinceName(found?.name || "");
    setRegencies([]);
    setDistricts([]);
    setVillages([]);
    setPostalOptions([]);
    setSelectedRegencyId("");
    setSelectedRegencyName("");
    setSelectedDistrictId("");
    setSelectedDistrictName("");
    setSelectedVillageId("");
    setSelectedVillageName("");
    setSelectedPostalCode("");
    if (!provId) return;

    setLoadingRegionLevel("regencies");
    try {
      const res = await fetch(`/api/shop/regions?level=regencies&provinceId=${encodeURIComponent(provId)}`);
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) setRegencies(data.items);
    } catch {
      showToast("Gagal memuat daftar Kota/Kabupaten.", "error");
    } finally {
      setLoadingRegionLevel("");
    }
  };

  const handleRegencyChange = async (regId: string) => {
    const found = regencies.find((r) => r.id === regId);
    setSelectedRegencyId(regId);
    setSelectedRegencyName(found?.name || "");
    setDistricts([]);
    setVillages([]);
    setPostalOptions([]);
    setSelectedDistrictId("");
    setSelectedDistrictName("");
    setSelectedVillageId("");
    setSelectedVillageName("");
    setSelectedPostalCode("");
    if (!regId) return;

    setLoadingRegionLevel("districts");
    try {
      const res = await fetch(`/api/shop/regions?level=districts&regencyId=${encodeURIComponent(regId)}`);
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) setDistricts(data.items);
    } catch {
      showToast("Gagal memuat daftar Kecamatan.", "error");
    } finally {
      setLoadingRegionLevel("");
    }
  };

  const handleDistrictChange = async (disId: string) => {
    const found = districts.find((d) => d.id === disId);
    setSelectedDistrictId(disId);
    setSelectedDistrictName(found?.name || "");
    setVillages([]);
    setPostalOptions([]);
    setSelectedVillageId("");
    setSelectedVillageName("");
    setSelectedPostalCode("");
    if (!disId) return;

    setLoadingRegionLevel("villages");
    try {
      const res = await fetch(`/api/shop/regions?level=villages&districtId=${encodeURIComponent(disId)}`);
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) setVillages(data.items);
    } catch {
      showToast("Gagal memuat daftar Kelurahan/Desa.", "error");
    } finally {
      setLoadingRegionLevel("");
    }
  };

  const handleVillageChange = async (vilId: string) => {
    const found = villages.find((v) => v.id === vilId);
    const vilName = found?.name || "";
    setSelectedVillageId(vilId);
    setSelectedVillageName(vilName);
    setPostalOptions([]);
    setSelectedPostalCode("");
    if (!vilId) return;

    // Instan 0ms jika data Kelurahan resmi Kepmendagri sudah menyertakan Kode Pos eksak
    if (found?.postalCode && /^\d{5}$/.test(found.postalCode)) {
      const exactOpt: RegionOption = {
        id: found.postalCode,
        name: `${found.postalCode} — Kel/Desa ${vilName}`,
      };
      setPostalOptions([exactOpt]);
      setSelectedPostalCode(found.postalCode);
      return;
    }

    setLoadingRegionLevel("postal");
    try {
      const qs = new URLSearchParams({
        level: "postal",
        villageId: vilId,
        regencyId: selectedRegencyId,
        districtId: selectedDistrictId,
        villageName: vilName,
      });
      const res = await fetch(`/api/shop/regions?${qs.toString()}`);
      const data = await res.json();
      if (data?.success && Array.isArray(data.items)) {
        setPostalOptions(data.items);
        if (data.recommended) {
          setSelectedPostalCode(String(data.recommended));
        } else if (data.items[0]?.id) {
          setSelectedPostalCode(String(data.items[0].id));
        }
      }
    } catch {
      showToast("Gagal memuat opsi Kode Pos.", "error");
    } finally {
      setLoadingRegionLevel("");
    }
  };

  useEffect(() => {
    const t = setTimeout(() => {
      setSearchQuery(searchInput.trim());
      setPage(1);
    }, 350);
    return () => clearTimeout(t);
  }, [searchInput]);

  const fetchProducts = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({
        brand: brandFilter,
        category,
        gender,
        sort,
        page: String(page),
        limit: "24",
        onlyReady: onlyReady ? "1" : "0",
      });
      if (onlyPromo) params.set("onlyPromo", "1");
      if (searchQuery) params.set("q", searchQuery);

      const res = await fetch(`/api/shop/products?${params.toString()}`, { cache: "no-store" });
      const data = await res.json();
      if (data?.success) {
        setItems(data.items || []);
        if (Array.isArray(data.flashSale) && data.flashSale.length > 0) {
          setFlashSale(data.flashSale);
        } else if (page === 1 && !searchQuery && !onlyPromo && category === "ALL" && gender === "ALL") {
          setFlashSale([]);
        }
        setMeta(data.meta || null);
      }
    } catch {
      showToast("Gagal memuat katalog produk.", "error");
    } finally {
      setLoading(false);
    }
  }, [brandFilter, category, gender, onlyPromo, onlyReady, sort, page, searchQuery, showToast]);

  useEffect(() => {
    fetchProducts();
  }, [fetchProducts]);

  const applyStripFilter = (idx: number) => {
    const st = CATEGORY_STRIP[idx];
    if (!st) return;
    setActiveStripIdx(idx);
    setCategory(st.key);
    setGender(st.gender);
    setOnlyPromo(st.promo);
    setPage(1);
  };

  // =========================================================================
  // KLIK PRODUK -> BUKA DETAIL + AUTO LIVE-SYNC STOK & FOTO TERBARU!
  // =========================================================================
  const openProductDetail = async (card: ShopCardProduct) => {
    const reqSeq = ++syncSeqRef.current;
    sendShopTrackEvent("view_product", {
      productTitle: `${card.title} (${card.article})`,
    });
    setDetailLoading(true);
    setLiveSyncDone(false);
    setLiveSyncing(false);
    setSelectedColor("");
    setSelectedSize("");
    setDetailQty(1);
    setActivePhotoIdx(0);

    setActiveProduct({
      article: card.article,
      repSku: card.sku,
      title: card.title,
      brand: card.subBrand,
      brandGroup: card.brandGroup,
      dept: card.brandGroup,
      isReady: card.isReady,
      hargaNormal: card.hargaNormal,
      hargaPromo: card.hargaPromo,
      effectivePrice: card.effectivePrice,
      discountPct: card.discountPct,
      promoLabel: card.promoLabel,
      colors: card.colors.length ? card.colors : ["DEFAULT"],
      colorImages: card.imageUrl ? { [card.colors[0] || "DEFAULT"]: [card.imageUrl] } : {},
      gallery: card.imageUrl ? [card.imageUrl] : [],
      variants: [],
    });

    try {
      const res = await fetch(`/api/shop/product/${encodeURIComponent(card.article || card.sku)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (reqSeq !== syncSeqRef.current) return;

      if (!res.ok || !data?.success || !data?.product) {
        showToast("Detail produk tidak ditemukan.", "error");
        setDetailLoading(false);
        return;
      }

      const prod: ShopProductDetail = data.product;
      setActiveProduct(prod);

      const firstReadyVar = prod.variants.find((v) => v.isReady) || null;
      const initColor = firstReadyVar?.color || prod.colors[0] || "";
      const initSize = firstReadyVar?.size || "";
      setSelectedColor(initColor);
      setSelectedSize(initSize);
      setActivePhotoIdx(0);
      setDetailLoading(false);

      // Langsung picu Live Sync Stok & Update Gambar Terbaru otomatis!
      setLiveSyncing(true);
      try {
        const syncRes = await fetch("/api/shop/live-sync", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sku: prod.repSku,
            article: prod.article,
            brandGroup: prod.brandGroup,
            targetColor: initColor,
            needImageHeal: prod.gallery.length === 0,
          }),
        });
        const syncData = await syncRes.json();
        if (reqSeq !== syncSeqRef.current) return;

        if (syncRes.ok && syncData?.success) {
          const statusMap: Record<
            string,
            {
              isReady: boolean;
              hargaNormal?: number;
              hargaPromo?: number | null;
              effectivePrice?: number;
              discountPct?: number;
              promoLabel?: string | null;
              imageUrl: string | null;
              images?: string[];
            }
          > = syncData.variantStatusBySku || {};

          setActiveProduct((prev) => {
            if (!prev || prev.article !== prod.article) return prev;
            const updatedVariants = prev.variants.map((v) => {
              const liveV = statusMap[v.sku];
              if (!liveV) return v;
              return {
                ...v,
                isReady: liveV.isReady,
                hargaNormal: liveV.hargaNormal && liveV.hargaNormal > 0 ? liveV.hargaNormal : v.hargaNormal,
                hargaPromo: liveV.hargaPromo !== undefined ? liveV.hargaPromo : v.hargaPromo,
                effectivePrice:
                  liveV.effectivePrice && liveV.effectivePrice > 0 ? liveV.effectivePrice : v.effectivePrice,
                discountPct: typeof liveV.discountPct === "number" ? liveV.discountPct : v.discountPct,
                promoLabel: liveV.promoLabel !== undefined ? liveV.promoLabel : v.promoLabel,
                imageUrl: liveV.imageUrl || v.imageUrl,
              };
            });
            const anyNowReady = updatedVariants.some((v) => v.isReady);
            return {
              ...prev,
              isReady: anyNowReady,
              ...(syncData.summaryPrice
                ? {
                  hargaNormal: syncData.summaryPrice.hargaNormal,
                  hargaPromo: syncData.summaryPrice.hargaPromo,
                  effectivePrice: syncData.summaryPrice.effectivePrice,
                  discountPct: syncData.summaryPrice.discountPct,
                  promoLabel: syncData.summaryPrice.promoLabel,
                }
                : {}),
              colorImages:
                syncData.colorImages && Object.keys(syncData.colorImages).length > 0
                  ? syncData.colorImages
                  : prev.colorImages,
              gallery:
                Array.isArray(syncData.gallery) && syncData.gallery.length > 0
                  ? syncData.gallery
                  : prev.gallery,
              variants: updatedVariants,
            };
          });

          const freshMainImg =
            Array.isArray(syncData.gallery) && syncData.gallery[0] ? syncData.gallery[0] : null;
          const sp = syncData.summaryPrice;
          setItems((prevItems) =>
            prevItems.map((it) =>
              it.article === prod.article
                ? {
                  ...it,
                  isReady: Boolean(syncData.anyReady),
                  imageUrl: freshMainImg || it.imageUrl,
                  hasPriceRange: Boolean(syncData.hasPriceRange ?? it.hasPriceRange),
                  ...(sp
                    ? {
                      hargaNormal: sp.hargaNormal,
                      hargaPromo: sp.hargaPromo,
                      effectivePrice: sp.effectivePrice,
                      discountPct: sp.discountPct,
                      promoLabel: sp.promoLabel,
                    }
                    : {}),
                }
                : it
            )
          );
          setFlashSale((prevFs) =>
            prevFs.map((it) =>
              it.article === prod.article
                ? {
                  ...it,
                  isReady: Boolean(syncData.anyReady),
                  imageUrl: freshMainImg || it.imageUrl,
                  hasPriceRange: Boolean(syncData.hasPriceRange ?? it.hasPriceRange),
                  ...(sp
                    ? {
                      hargaNormal: sp.hargaNormal,
                      hargaPromo: sp.hargaPromo,
                      effectivePrice: sp.effectivePrice,
                      discountPct: sp.discountPct,
                      promoLabel: sp.promoLabel,
                    }
                    : {}),
                }
                : it
            )
          );
          setLiveSyncDone(true);
        }
      } catch {
      } finally {
        if (reqSeq === syncSeqRef.current) {
          setLiveSyncing(false);
        }
      }
    } catch {
      if (reqSeq === syncSeqRef.current) {
        setDetailLoading(false);
        showToast("Gagal memuat detail produk.", "error");
      }
    }
  };

  const sizesForSelectedColor = useMemo(() => {
    if (!activeProduct) return [];
    return activeProduct.variants.filter((v) => v.color === selectedColor);
  }, [activeProduct, selectedColor]);

  // Pastikan pilihan warna & ukuran selalu mengarah ke varian READY (tidak pernah terkunci di OOS)
  useEffect(() => {
    if (!activeProduct || activeProduct.variants.length === 0) return;
    const isCurrentReady = activeProduct.variants.some(
      (v) => v.color === selectedColor && v.size === selectedSize && v.isReady
    );
    if (!isCurrentReady) {
      const readySameColor = activeProduct.variants.find(
        (v) => v.color === selectedColor && v.isReady
      );
      const anyReady = readySameColor || activeProduct.variants.find((v) => v.isReady);
      if (anyReady) {
        if (anyReady.color !== selectedColor) setSelectedColor(anyReady.color);
        if (anyReady.size !== selectedSize) setSelectedSize(anyReady.size);
      } else if (selectedSize !== "") {
        setSelectedSize("");
      }
    }
  }, [activeProduct, selectedColor, selectedSize]);

  const selectedVariant = useMemo(() => {
    if (!activeProduct) return null;
    if (!selectedSize) {
      return sizesForSelectedColor.find((v) => v.isReady) || null;
    }
    return (
      activeProduct.variants.find((v) => v.color === selectedColor && v.size === selectedSize && v.isReady) ||
      sizesForSelectedColor.find((v) => v.isReady) ||
      null
    );
  }, [activeProduct, selectedColor, selectedSize, sizesForSelectedColor]);

  const activePhotos = useMemo(() => {
    if (!activeProduct) return [];
    const colPhotos = activeProduct.colorImages?.[selectedColor] || [];
    if (colPhotos.length > 0) return colPhotos;
    if (selectedVariant?.imageUrl) return [selectedVariant.imageUrl];
    return activeProduct.gallery || [];
  }, [activeProduct, selectedColor, selectedVariant]);

  const handleSelectColor = (col: string) => {
    if (!activeProduct) return;
    const varsInCol = activeProduct.variants.filter((v) => v.color === col);
    if (!varsInCol.some((v) => v.isReady)) return;
    setSelectedColor(col);
    setActivePhotoIdx(0);
    const sameSizeReady = varsInCol.find((v) => v.size === selectedSize && v.isReady);
    const anyReadyInCol = varsInCol.find((v) => v.isReady);
    const chosen = sameSizeReady || anyReadyInCol || null;
    setSelectedSize(chosen ? chosen.size : "");

    // Jika warna yang baru dipilih belum punya foto, otomatis tarik dari server + simpan permanen ke DB Cloud & Offline DB!
    const existingColImgs = activeProduct.colorImages?.[col] || [];
    if (existingColImgs.length === 0 && chosen) {
      const targetArt = activeProduct.article;
      const targetBg = activeProduct.brandGroup;
      setLiveSyncing(true);
      fetch("/api/shop/live-sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          sku: chosen.sku,
          article: targetArt,
          brandGroup: targetBg,
          targetColor: col,
          needImageHeal: true,
        }),
      })
        .then((r) => r.json())
        .then((syncData) => {
          if (!syncData?.success) return;
          const statusMap: Record<string, { isReady: boolean; imageUrl: string | null; images?: string[] }> =
            syncData.variantStatusBySku || {};
          setActiveProduct((prev) => {
            if (!prev || prev.article !== targetArt) return prev;
            return {
              ...prev,
              colorImages:
                syncData.colorImages && Object.keys(syncData.colorImages).length > 0
                  ? syncData.colorImages
                  : prev.colorImages,
              gallery:
                Array.isArray(syncData.gallery) && syncData.gallery.length > 0
                  ? syncData.gallery
                  : prev.gallery,
            };
          });
        })
        .catch(() => { })
        .finally(() => setLiveSyncing(false));
    }
  };

  const addToCart = (openCartAfter = false) => {
    if (!activeProduct || !selectedVariant) {
      showToast("Pilih warna dan ukuran terlebih dahulu.", "info");
      return;
    }
    if (!selectedVariant.isReady) {
      showToast("Maaf, ukuran ini sedang Out of Stock. Pilih ukuran lain yang Ready!", "error");
      return;
    }

    const thumb = activePhotos[0] || selectedVariant.imageUrl || activeProduct.gallery[0] || null;
    setCart((prev) => {
      const idx = prev.findIndex((c) => c.sku === selectedVariant.sku);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = {
          ...next[idx],
          qty: next[idx].qty + detailQty,
          price: selectedVariant.effectivePrice,
          selected: true,
        };
        return next;
      }
      return [
        ...prev,
        {
          sku: selectedVariant.sku,
          article: activeProduct.article,
          title: activeProduct.title,
          color: selectedVariant.color,
          size: selectedVariant.size,
          price: selectedVariant.effectivePrice,
          hargaNormal: selectedVariant.hargaNormal,
          imageUrl: thumb,
          qty: detailQty,
          selected: true,
        },
      ];
    });

    sendShopTrackEvent("add_cart", {
      productTitle: `${activeProduct.title} (${selectedVariant.color} ${selectedVariant.size})`,
    });
    showToast(`Ditambahkan ke keranjang: ${activeProduct.title} (${selectedVariant.color} • ${selectedVariant.size})`, "success");
    if (openCartAfter) {
      setActiveProduct(null);
      setDrawerTab("cart");
      setCartOpen(true);
    }
  };

  const toggleCartItemSelected = (sku: string) => {
    setCart((prev) =>
      prev.map((c) => (c.sku === sku ? { ...c, selected: c.selected === false ? true : false } : c))
    );
  };

  const allCartSelected = useMemo(
    () => cart.length > 0 && cart.every((c) => c.selected !== false),
    [cart]
  );

  const toggleSelectAllCart = () => {
    const nextVal = !allCartSelected;
    setCart((prev) => prev.map((c) => ({ ...c, selected: nextVal })));
  };

  const updateCartQty = (sku: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.sku === sku ? { ...c, qty: Math.max(0, c.qty + delta) } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const removeFromCart = (sku: string) => {
    setCart((prev) => prev.filter((c) => c.sku !== sku));
  };

  const totalCartItems = useMemo(() => cart.reduce((s, c) => s + c.qty, 0), [cart]);
  const totalCartPrice = useMemo(() => cart.reduce((s, c) => s + c.price * c.qty, 0), [cart]);

  const checkedCartItems = useMemo(() => cart.filter((c) => c.selected !== false), [cart]);
  const checkedTotalQty = useMemo(() => checkedCartItems.reduce((s, c) => s + c.qty, 0), [checkedCartItems]);
  const checkedTotalPrice = useMemo(
    () => checkedCartItems.reduce((s, c) => s + c.price * c.qty, 0),
    [checkedCartItems]
  );

  const resetToStoreHome = useCallback(() => {
    setCartOpen(false);
    setDrawerTab("cart");
    setActiveProduct(null);
    setSearchInput("");
    setSearchQuery("");
    setActiveStripIdx(0);
    setBrandFilter("SUKO");
    setCategory("ALL");
    setGender("ALL");
    setOnlyPromo(false);
    setOnlyReady(true);
    setSort("RECOMMENDED");
    setPage(1);
    setCustomerNote("");
    if (typeof window !== "undefined") {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, []);

  const handleCheckoutWhatsApp = () => {
    if (cart.length === 0) {
      window.open(
        buildWaUrl("Halo Kak, saya ingin tanya produk SUKO di Katalog Online."),
        "_blank",
        "noopener,noreferrer"
      );
      return;
    }

    if (checkedCartItems.length === 0) {
      showToast("Centang minimal 1 produk yang ingin di-checkout ya!", "error");
      return;
    }

    if (!customerName.trim()) {
      showToast("Mohon isi Nama Lengkap terlebih dahulu.", "error");
      return;
    }

    if (fulfillmentType === "DELIVERY") {
      // Guard keras: Pengiriman Instan / Same Day & Shopee Express (SPX) wajib lokasi GPS Surabaya + alamat Surabaya
      if (selectedShippingObj?.requiresSurabaya) {
        if (isAddressOutsideSurabaya) {
          setLocationPopup({ reason: "outside_address", requestedMethod: selectedShippingObj.label });
          return;
        }
        if (geoStatus === "outside") {
          setLocationPopup({ reason: "outside_surabaya", requestedMethod: selectedShippingObj.label });
          return;
        }
        if (geoStatus !== "surabaya") {
          setPendingInstantMethod(selectedShippingObj.label);
          setLocationPopup({ reason: "require_location", requestedMethod: selectedShippingObj.label });
          return;
        }
      }

      if (
        !selectedProvinceName ||
        !selectedRegencyName ||
        !selectedDistrictName ||
        !selectedVillageName ||
        !selectedPostalCode
      ) {
        showToast(
          "Mohon lengkapi pilihan Alamat (Provinsi s/d Kelurahan & Kode Pos) untuk pengiriman.",
          "error"
        );
        return;
      }
    }

    const regionParts = [
      streetDetail.trim(),
      selectedVillageName ? `Kel. ${selectedVillageName}` : "",
      selectedDistrictName ? `Kec. ${selectedDistrictName}` : "",
      selectedRegencyName,
      selectedProvinceName,
      selectedPostalCode ? `Kode Pos ${selectedPostalCode}` : "",
    ].filter(Boolean);
    const fullAddressStr = regionParts.join(", ");

    const lines: string[] = [
      "Halo Kak, saya ingin pesan produk berikut dari *Catalog Produk SUKO Pakuwon Surabaya*:",
      "",
    ];
    checkedCartItems.forEach((c, idx) => {
      const uniqueCheckLink = buildAdminUniqueProductUrl(c.sku);
      lines.push(
        `${idx + 1}. *${c.title}*`,
        `   • Kode: ${c.article} (SKU: ${c.sku})`,
        `   • Varian: ${c.color} • Size ${c.size}`,
        `   • Qty: ${c.qty} pcs × ${formatRupiah(c.price)} = *${formatRupiah(c.price * c.qty)}*`,
        ...(uniqueCheckLink ? [`   • Cek Produk: ${uniqueCheckLink}`] : []),
        ""
      );
    });
    lines.push(
      "────────────────────",
      `🛒 Total Pesanan: *${checkedTotalQty} pcs*`,
      `💰 Estimasi Total: *${formatRupiah(checkedTotalPrice)}*`,
      "",
      "👤 *DATA PEMESAN*",
      `• Nama: ${customerName.trim()}`,
      `• No. Member: ${memberNumber.trim() || "Belum ada / Non-Member"}`
    );
    if (fullAddressStr) {
      lines.push(`• Alamat: ${fullAddressStr}`);
    }
    const fulfillmentLabel =
      fulfillmentType === "PICKUP"
        ? `Ambil di Toko (${pickupTime})`
        : `Pengiriman (${shippingMethod})`;
    lines.push(
      "",
      fulfillmentType === "PICKUP" ? "🏪 *METODE: AMBIL DI TOKO (PICKUP)*" : "🚚 *METODE: PENGIRIMAN KURIR*",
      fulfillmentType === "PICKUP"
        ? `• Jadwal Ambil: ${pickupTime}`
        : `• Ekspedisi: ${shippingMethod}`
    );
    if (fulfillmentType === "DELIVERY") {
      const locNote =
        geoStatus === "surabaya" && geoInfo
          ? `Terverifikasi GPS Surabaya (${geoInfo.cityLabel}${geoInfo.distanceKm !== null ? `, ~${geoInfo.distanceKm} km` : ""})`
          : geoStatus === "outside" && geoInfo
            ? `GPS Luar Surabaya (${geoInfo.cityLabel}) — Reguler`
            : "Lokasi GPS belum aktif — Reguler";
      lines.push(`• Status Lokasi: ${locNote}`);
    }
    if (customerNote.trim()) {
      lines.push(`• Catatan: ${customerNote.trim()}`);
    }
    lines.push("", "Mohon konfirmasi & proses pesanannya ya Kak. Terima kasih!");

    const waMessage = lines.join("\n");

    // 1. Simpan barang yang di-checkout ke cache Riwayat Pesanan browser (tanpa login)
    const newOrder: CheckedOutOrder = {
      id: `ORD-${Date.now().toString(36).toUpperCase()}`,
      createdAt: new Date().toISOString(),
      customerName: customerName.trim(),
      fulfillmentLabel,
      totalQty: checkedTotalQty,
      totalPrice: checkedTotalPrice,
      items: checkedCartItems.map((it) => ({ ...it })),
      waMessage,
    };
    setOrderHistory((prev) => [newOrder, ...prev].slice(0, 25));

    // 2. Hapus HANYA barang yang di-checkout dari keranjang; yang tidak dicentang tetap tersimpan!
    const checkedSkuSet = new Set(checkedCartItems.map((it) => it.sku));
    const remainingItems = cart.filter((it) => !checkedSkuSet.has(it.sku));
    setCart(remainingItems);

    // 3. Rekam konversi pesanan ke analitik Super Admin (untuk peta titik pemesan & iklan)
    sendShopTrackEvent("checkout", {
      customerName: customerName.trim(),
      memberNumber: memberNumber.trim(),
      address: fullAddressStr,
      shippingMethod: fulfillmentLabel,
      orderValue: checkedTotalPrice,
      provinceName: selectedProvinceName,
      regencyName: selectedRegencyName,
      districtName: selectedDistrictName,
    });

    // 4. Buka WhatsApp konfirmasi & reset tampilan halaman kembali ke beranda awal
    window.open(buildWaUrl(waMessage), "_blank", "noopener,noreferrer");
    resetToStoreHome();

    showToast(
      remainingItems.length > 0
        ? `Checkout ${checkedTotalQty} pcs terkirim ke WA! Sisa ${remainingItems.length} produk belum dicentang tetap tersimpan di keranjang.`
        : `Checkout ${checkedTotalQty} pcs terkirim ke WA! Keranjang direset & pesanan tersimpan di riwayat.`,
      "success"
    );
  };

  const handleChatProductWa = () => {
    if (!activeProduct) return;
    const targetSku = selectedVariant?.sku || activeProduct.repSku;
    const uniqueCheckLink = buildAdminUniqueProductUrl(targetSku);
    const varTxt = selectedVariant
      ? `Varian: ${selectedVariant.color} • Size ${selectedVariant.size} (SKU: ${selectedVariant.sku})`
      : `Kode Artikel: ${activeProduct.article}`;
    const msg = `Halo Kak, saya tertarik dengan produk *${activeProduct.title}* (${activeProduct.article}).\n${varTxt}\nHarga: ${formatRupiah(
      selectedVariant?.effectivePrice || activeProduct.effectivePrice
    )}${uniqueCheckLink ? `\nCek Produk: ${uniqueCheckLink}` : ""}\nApakah bisa langsung diproses?`;
    window.open(buildWaUrl(msg), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="min-h-screen w-full max-w-[100vw] overflow-x-hidden bg-[#F4F7FB] text-slate-900 pb-24">
      {/* Toast Feedback */}
      {toast && (
        <div
          className={`fixed top-16 left-3 right-3 sm:left-auto sm:right-4 z-[80] sm:max-w-sm px-4 py-3 rounded-xl shadow-2xl text-xs font-bold text-white flex items-center gap-2 animate-in fade-in slide-in-from-top-2 ${toast.type === "success"
            ? "bg-emerald-600"
            : toast.type === "error"
              ? "bg-rose-600"
              : "bg-[#0B3B8C]"
            }`}
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <ShoppingBag className="w-4 h-4 shrink-0" />
          )}
          <span className="line-clamp-2">{toast.msg}</span>
        </div>
      )}

      {/* =====================================================================
          HEADER STICKY PUTIH-BIRU KHAS LOGO SUKO
         ===================================================================== */}
      <header className="sticky top-0 z-40 bg-white border-b border-blue-100 shadow-[0_2px_12px_rgba(11,59,140,0.06)]">
        {/* Top Utility Strip Biru SUKO (Desktop) */}
        <div className="hidden sm:block bg-[#0B3B8C] text-white">
          <div className="max-w-7xl mx-auto px-4 py-1.5 flex items-center justify-between text-[11px] font-semibold">
            <div className="flex items-center gap-3 text-blue-100">
              <span className="flex items-center gap-1 text-white font-bold">
                <ShieldCheck className="w-3.5 h-3.5 text-sky-300" />
                Catalog Produk SUKO Pakuwon Surabaya • 100% Original
              </span>
              <span className="opacity-40">|</span>
              <span>Prioritas Koleksi Ready Stock &amp; Cek Foto Real-Time</span>
            </div>
            <a
              href={buildWaUrl("Halo Kak, saya mau tanya katalog SUKO Online.")}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 hover:text-sky-200 font-bold text-white transition-colors"
            >
              <MessageCircle className="w-3.5 h-3.5 text-emerald-300" />
              Admin WhatsApp: {WA_PHONE_DISPLAY}
            </a>
          </div>
        </div>

        {/* Main Search & Cart Bar Putih Bersih */}
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2.5 flex items-center gap-2 sm:gap-3.5">
          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              setSearchQuery("");
              setOnlyReady(true);
              applyStripFilter(0);
            }}
            className="flex items-center gap-1.5 shrink-0 cursor-pointer"
          >
            <img src="/suko-logo.png" alt="SUKO" className="h-7 sm:h-9 w-auto object-contain" />
            <span className="hidden md:inline px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[10px] font-black text-[#0B3B8C] tracking-wider uppercase">
              STORE
            </span>
          </button>

          {/* Search Input Putih-Biru SUKO */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center h-10 bg-[#F4F7FB] border border-[#0E4DA4]/25 focus-within:border-[#0E4DA4] focus-within:bg-white rounded-xl p-1 transition-all">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari produk SUKO..."
                className="flex-1 min-w-0 px-2.5 text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none bg-transparent"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  className="p-1 text-slate-400 hover:text-slate-600 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchQuery(searchInput.trim());
                  setPage(1);
                }}
                className="h-8 px-3 sm:px-4 rounded-lg bg-[#0E4DA4] hover:bg-[#0B3B8C] text-white flex items-center justify-center transition-colors cursor-pointer shrink-0"
                aria-label="Cari produk"
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Cart Button Biru SUKO */}
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="relative w-10 h-10 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200/80 text-[#0B3B8C] flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="Buka Keranjang Belanja"
          >
            <ShoppingCart className="w-5 h-5" />
            {totalCartItems > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-[19px] h-[19px] px-1 rounded-full bg-[#0E4DA4] text-white border-2 border-white text-[10px] font-black flex items-center justify-center tabular-nums">
                {totalCartItems}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-2.5 sm:px-4 pt-3 sm:pt-4 flex flex-col gap-3.5 sm:gap-4">
        {/* =====================================================================
            STRIP STATUS LOKASI AKURAT (SURABAYA INSTAN / LUAR SURABAYA REGULER)
           ===================================================================== */}
        <div
          className={`rounded-xl border px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] font-bold shadow-2xs ${
            geoStatus === "surabaya"
              ? "bg-emerald-50/90 border-emerald-200 text-emerald-800"
              : geoStatus === "outside"
                ? "bg-amber-50/95 border-amber-200 text-amber-900"
                : "bg-blue-50/90 border-blue-200 text-[#0B3B8C]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {geoStatus === "checking" ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0 text-[#0E4DA4]" />
            ) : geoStatus === "surabaya" ? (
              <Navigation className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
            ) : geoStatus === "outside" ? (
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 text-amber-600" />
            ) : (
              <MapPin className="w-3.5 h-3.5 shrink-0 text-[#0E4DA4]" />
            )}
            <span className="truncate sm:whitespace-normal">
              {geoStatus === "checking"
                ? "Mendeteksi lokasi akurat Anda untuk cek layanan pengiriman Instan / Same Day Surabaya..."
                : geoStatus === "surabaya" && geoInfo
                  ? `Lokasi Terverifikasi: ${geoInfo.cityLabel}${geoInfo.distanceKm !== null ? ` (~${geoInfo.distanceKm} km dari Pakuwon)` : ""} • Instan / SPX Aktif`
                  : geoStatus === "outside" && geoInfo
                    ? `Lokasi terdeteksi di luar Surabaya (${geoInfo.cityLabel}) • Pengiriman Instan / SPX nonaktif, tersedia Reguler (JNE / J&T / SiCepat)`
                    : "Aktifkan Lokasi Akurat (GPS) untuk pengiriman Instan / Same Day & Shopee Express (Khusus Area Surabaya)"}
            </span>
          </div>
          <button
            type="button"
            disabled={geoStatus === "checking"}
            onClick={() => requestAccurateLocation({ silent: false })}
            className={`h-7 px-2.5 rounded-lg text-[10px] font-black shrink-0 inline-flex items-center gap-1 transition-colors cursor-pointer disabled:opacity-60 ${
              geoStatus === "surabaya"
                ? "bg-white border border-emerald-200 text-emerald-700 hover:bg-emerald-100"
                : geoStatus === "outside"
                  ? "bg-white border border-amber-300 text-amber-800 hover:bg-amber-100"
                  : "bg-[#0E4DA4] text-white hover:bg-[#0B3B8C]"
            }`}
          >
            <Navigation className="w-3 h-3" />
            {geoStatus === "surabaya" || geoStatus === "outside" ? "Cek Ulang" : "Aktifkan Lokasi"}
          </button>
        </div>

        {/* =====================================================================
            HERO BANNER PUTIH-BIRU KHAS SUKO
           ===================================================================== */}
        {!searchQuery && page === 1 && (
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="lg:col-span-2 rounded-2xl bg-gradient-to-br from-[#082A6B] via-[#0E4DA4] to-[#1E6CE0] text-white p-5 sm:p-6 shadow-sm relative overflow-hidden flex flex-col justify-between min-h-[160px]">
              <div className="absolute -right-10 -bottom-10 w-48 h-48 rounded-full bg-white/10 pointer-events-none" />
              <div className="absolute right-14 top-3 w-24 h-24 rounded-full bg-sky-300/15 pointer-events-none" />
              <div className="relative z-10">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/15 backdrop-blur-xs text-[10px] font-black uppercase tracking-wider text-sky-100 border border-white/20">
                  <Sparkles className="w-3 h-3 text-sky-200" />
                  Catalog Produk SUKO Pakuwon Surabaya • 100% Original
                </span>
                <h1 className="text-xl sm:text-2xl font-black tracking-tight mt-2.5 leading-tight">
                  Belanja Koleksi SUKO Ready Stock Lebih Cepat &amp; Praktis!
                </h1>
                <p className="text-xs sm:text-sm text-blue-100 mt-1 max-w-xl">
                  Klik produk untuk cek status <strong className="text-emerald-300">READY</strong> &amp; foto terbaru secara live, masukkan ke keranjang, lalu checkout langsung via WhatsApp!
                </p>
              </div>
              <div className="relative z-10 flex flex-wrap items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => applyStripFilter(1)}
                  className="h-9 px-3.5 rounded-xl bg-white text-[#0B3B8C] font-black text-xs shadow-xs hover:bg-blue-50 inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5 text-[#0E4DA4] shrink-0" />
                  Flash Sale
                </button>
                <a
                  href={buildWaUrl("Halo Kak, saya mau dibantu pilihkan produk SUKO yang ready hari ini.")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="h-9 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-black text-xs shadow-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                  <span>Chat WA</span>
                  <span className="hidden sm:inline">{WA_PHONE_DISPLAY}</span>
                </a>
              </div>
            </div>

            <div className="hidden lg:flex flex-col gap-3">
              <div className="flex-1 rounded-2xl bg-white border border-blue-100 p-4 flex flex-col justify-between shadow-2xs">
                <span className="text-[10px] font-black uppercase tracking-wider bg-emerald-50 text-emerald-700 border border-emerald-200 px-2.5 py-0.5 rounded-full w-fit flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  PRIORITAS READY STOCK
                </span>
                <div>
                  <p className="font-black text-base text-[#0B3B8C]">
                    Hanya Barang Ready Aktif
                  </p>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    Katalog otomatis menampilkan produk yang siap dipesan hari ini
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="flex-1 rounded-2xl bg-gradient-to-r from-[#0B3B8C] to-[#1353B5] text-white p-4 text-left flex flex-col justify-between hover:brightness-110 transition-all cursor-pointer shadow-2xs"
              >
                <span className="text-[10px] font-black uppercase tracking-wider bg-white/15 text-sky-100 px-2.5 py-0.5 rounded-full w-fit">
                  🛒 KERANJANG BELANJA
                </span>
                <div>
                  <p className="font-black text-base">
                    {totalCartItems > 0
                      ? `${totalCartItems} Item • ${formatRupiah(totalCartPrice)}`
                      : "Keranjang Siap Dipakai"}
                  </p>
                  <p className="text-[11px] text-blue-100 mt-0.5">
                    Checkout praktis langsung ke WhatsApp Admin
                  </p>
                </div>
              </button>
            </div>
          </section>
        )}

        {/* =====================================================================
            STRIP KATEGORI IKONIK PUTIH-BIRU SUKO
           ===================================================================== */}
        <section className="bg-white rounded-2xl p-3 sm:p-4 shadow-2xs border border-blue-100/80">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-xs font-black uppercase tracking-wider text-[#0B3B8C]">
              Kategori Pilihan
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setBrandFilter("SUKO");
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${brandFilter === "SUKO"
                  ? "bg-[#0E4DA4] text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-blue-50"
                  }`}
              >
                Khusus SUKO
              </button>
              <button
                type="button"
                onClick={() => {
                  setBrandFilter("ALL");
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${brandFilter === "ALL"
                  ? "bg-[#0B3B8C] text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-blue-50"
                  }`}
              >
                Semua Koleksi
              </button>
            </div>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
            {CATEGORY_STRIP.map((c, idx) => {
              const active = activeStripIdx === idx;
              return (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => applyStripFilter(idx)}
                  className={`flex flex-col items-center justify-center min-w-[74px] sm:min-w-[86px] py-2 px-2 rounded-xl border transition-all shrink-0 cursor-pointer ${active
                    ? "bg-[#EFF6FF] border-[#0E4DA4] text-[#0B3B8C] shadow-2xs"
                    : "bg-slate-50/70 border-slate-200/70 text-slate-700 hover:bg-white hover:border-blue-200"
                    }`}
                >
                  <span className="text-lg sm:text-xl leading-none">{c.emoji}</span>
                  <span className="text-[11px] font-extrabold mt-1.5 whitespace-nowrap">
                    {c.label}
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        {/* =====================================================================
            FLASH SALE / PROMO SPESIAL READY SHELF
           ===================================================================== */}
        {flashSale.length > 0 && !searchQuery && page === 1 && !onlyPromo && (
          <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-2xs border border-blue-100/80">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-base sm:text-lg font-black italic tracking-tight text-[#0B3B8C] flex items-center gap-1">
                  <Flame className="w-5 h-5 text-[#0E4DA4] fill-[#1D63DC]" />
                  FLASH SALE READY
                </span>
                <span className="px-2 py-0.5 rounded-md bg-blue-50 border border-blue-200 text-[#0E4DA4] text-[10px] font-black">
                  PROMO HARI INI
                </span>
              </div>
              <button
                type="button"
                onClick={() => applyStripFilter(1)}
                className="text-xs font-extrabold text-[#0E4DA4] hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                Lihat Semua <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2.5 overflow-x-auto pb-1.5 [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none]">
              {flashSale.map((item) => (
                <button
                  key={`fs-${item.key}`}
                  type="button"
                  onClick={() => openProductDetail(item)}
                  className="w-[144px] sm:w-[168px] shrink-0 text-left rounded-xl border border-slate-200/80 bg-white hover:border-[#0E4DA4] hover:shadow-md transition-all overflow-hidden flex flex-col cursor-pointer group"
                >
                  <div className="relative aspect-[4/5] w-full bg-slate-100 overflow-hidden">
                    <ShopImage src={item.imageUrl} alt={item.title} sku={item.sku} article={item.article} />
                    <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-[#0B3B8C] text-white font-black text-[10px] shadow-xs">
                      -{item.discountPct}%
                    </span>
                    <span
                      className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md font-black text-[9px] uppercase tracking-wider shadow-xs ${item.isReady ? "bg-emerald-500 text-white" : "bg-rose-600 text-white"
                        }`}
                    >
                      {item.isReady ? "READY" : "OUT OF STOCK"}
                    </span>
                  </div>
                  <div className="p-2 flex flex-col gap-1">
                    <p className="text-[11px] font-bold text-slate-800 line-clamp-1 group-hover:text-[#0E4DA4]">
                      {item.title}
                    </p>
                    <p className="text-sm font-black text-[#0B3B8C] tabular-nums">
                      {formatRupiah(item.effectivePrice)}
                    </p>
                    <p className="text-[10px] text-slate-400 line-through tabular-nums">
                      {formatRupiah(item.hargaNormal)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          </section>
        )}

        {/* =====================================================================
            SORT & FILTER BAR 1-BARIS HORIZONTAL SLIDE RINGKAS (PUTIH-BIRU SUKO)
           ===================================================================== */}
        <section className="bg-white rounded-2xl px-2.5 py-2 border border-blue-100 shadow-2xs flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs overflow-x-auto [&::-webkit-scrollbar]:hidden [-ms-overflow-style:none] [scrollbar-width:none] flex-1 min-w-0">
            {(
              [
                { k: "RECOMMENDED", label: "Rekomendasi" },
                { k: "DISCOUNT", label: "Diskon" },
                { k: "PRICE_ASC", label: "Termurah" },
                { k: "PRICE_DESC", label: "Termahal" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.k}
                type="button"
                onClick={() => {
                  setSort(opt.k);
                  setPage(1);
                }}
                className={`h-8 px-3.5 rounded-full font-bold whitespace-nowrap shrink-0 transition-colors cursor-pointer ${sort === opt.k
                  ? "bg-[#0E4DA4] text-white shadow-2xs"
                  : "bg-[#F4F7FB] text-slate-700 hover:bg-blue-50"
                  }`}
              >
                {opt.label}
              </button>
            ))}

            <span className="h-4 w-px bg-slate-200 shrink-0 mx-0.5" />

            <button
              type="button"
              onClick={() => {
                setOnlyReady((v) => !v);
                setPage(1);
              }}
              className={`h-8 px-3.5 rounded-full font-extrabold border inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${onlyReady
                ? "bg-emerald-600 text-white border-emerald-600"
                : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
            >
              <SlidersHorizontal className="w-3 h-3 shrink-0" />
              <span>{onlyReady ? "Ready Saja" : "Semua"}</span>
            </button>
          </div>

          {meta && (
            <span className="hidden md:inline text-[11px] font-bold text-slate-500 whitespace-nowrap tabular-nums shrink-0 pr-1">
              {Number(meta.total || 0).toLocaleString("id-ID")} produk
            </span>
          )}
        </section>

        {/* =====================================================================
            GRID PRODUK UTAMA PUTIH-BIRU SUKO
           ===================================================================== */}
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-3">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="bg-white rounded-xl border border-blue-100/70 overflow-hidden animate-pulse">
                <div className="aspect-[4/5] bg-slate-200" />
                <div className="p-2.5 space-y-2">
                  <div className="h-3 bg-slate-200 rounded w-4/5" />
                  <div className="h-4 bg-slate-200 rounded w-1/2" />
                  <div className="h-7 bg-slate-100 rounded w-full" />
                </div>
              </div>
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="bg-white rounded-2xl border border-blue-100 p-12 text-center flex flex-col items-center gap-2.5">
            <Package className="w-10 h-10 text-blue-200" />
            <p className="text-sm font-black text-slate-700">Produk ready tidak ditemukan</p>
            <p className="text-xs text-slate-500">
              Coba kata kunci lain, ubah kategori, atau tampilkan juga produk Out of Stock.
            </p>
            <div className="flex flex-wrap items-center justify-center gap-2 mt-1">
              {onlyReady && (
                <button
                  type="button"
                  onClick={() => {
                    setOnlyReady(false);
                    setPage(1);
                  }}
                  className="px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Lihat Termasuk Out of Stock
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchInput("");
                  setSearchQuery("");
                  setOnlyReady(true);
                  applyStripFilter(0);
                }}
                className="px-4 py-2 rounded-xl bg-[#0E4DA4] text-white text-xs font-black cursor-pointer"
              >
                Reset Filter
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-3">
              {items.map((item) => (
                <div
                  key={item.key}
                  onClick={() => openProductDetail(item)}
                  className="bg-white rounded-xl border border-slate-200/80 hover:border-[#0E4DA4] hover:-translate-y-0.5 hover:shadow-md transition-all overflow-hidden flex flex-col cursor-pointer group"
                >
                  {/* Foto Produk + Status Ready (Hijau) / Out of Stock (Merah) */}
                  <div className="relative aspect-[4/5] w-full bg-slate-100 overflow-hidden">
                    <ShopImage src={item.imageUrl} alt={item.title} sku={item.sku} article={item.article} />

                    {/* Status Ketersediaan (TANPA ANGKA STOK) */}
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider shadow-xs flex items-center gap-1 ${item.isReady
                        ? "bg-emerald-500 text-white"
                        : "bg-rose-600 text-white"
                        }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      {item.isReady ? "READY" : "OUT OF STOCK"}
                    </span>

                    {/* Diskon Badge Biru SUKO */}
                    {item.discountPct > 0 && (
                      <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-[#0B3B8C] text-white font-black text-[10px] shadow-xs">
                        -{item.discountPct}%
                      </span>
                    )}

                    {!item.isReady && (
                      <div className="absolute inset-0 bg-slate-900/20 pointer-events-none" />
                    )}
                  </div>

                  {/* Info Produk */}
                  <div className="p-2.5 flex-1 flex flex-col justify-between gap-2 min-w-0">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1 mb-1 min-w-0 overflow-hidden">
                        <span className="px-1.5 py-0.5 rounded bg-[#0B3B8C] text-white text-[9px] font-black shrink-0">
                          {item.subBrand || "SUKO"}
                        </span>
                        {item.promoLabel && (
                          <span className="px-1.5 py-0.5 rounded bg-blue-50 border border-blue-200 text-[#0E4DA4] text-[9px] font-black truncate min-w-0">
                            {item.promoLabel}
                          </span>
                        )}
                      </div>
                      <h3 className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug group-hover:text-[#0E4DA4]">
                        {item.title}
                      </h3>
                    </div>

                    <div className="flex flex-col gap-1.5 min-w-0">
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-sm sm:text-[15px] font-black text-[#0B3B8C] tabular-nums">
                          {item.hasPriceRange ? "Mulai " : ""}
                          {formatRupiah(item.effectivePrice)}
                        </span>
                        {item.hargaPromo && item.hargaPromo < item.hargaNormal && (
                          <span className="text-[10px] text-slate-400 line-through tabular-nums">
                            {formatRupiah(item.hargaNormal)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1 text-[10px] min-w-0">
                        <span
                          className={`font-black inline-flex items-center gap-1 whitespace-nowrap ${item.isReady ? "text-emerald-600" : "text-rose-600"
                            }`}
                        >
                          {item.isReady ? (
                            <>
                              <CheckCircle2 className="w-3 h-3 shrink-0" /> Ready
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3 h-3 shrink-0" /> Out of Stock
                            </>
                          )}
                        </span>
                        <span className="text-slate-400 font-semibold truncate">
                          {item.colors.length > 0 ? `${item.colors.length} warna` : "Varian"}
                        </span>
                      </div>

                      {/* Tombol Tambah Produk / Out of Stock (OOS blok abu-abu teks merah, tidak bisa diklik) */}
                      <button
                        type="button"
                        disabled={!item.isReady}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!item.isReady) return;
                          openProductDetail(item);
                        }}
                        className={`w-full h-8 rounded-lg text-[11px] font-black flex items-center justify-center gap-1 whitespace-nowrap transition-colors ${item.isReady
                          ? "bg-[#EFF6FF] hover:bg-[#0E4DA4] text-[#0B3B8C] hover:text-white border border-blue-200 cursor-pointer"
                          : "bg-slate-200 text-rose-600 border border-slate-300 cursor-not-allowed"
                          }`}
                      >
                        {item.isReady ? (
                          <>
                            <ShoppingCart className="w-3.5 h-3.5 shrink-0" />
                            <span>+ Keranjang</span>
                          </>
                        ) : (
                          <span>Out of Stock</span>
                        )}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination */}
            {meta && meta.totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 pt-3 pb-6">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="h-9 px-3 rounded-xl bg-white border border-blue-100 text-xs font-bold text-[#0B3B8C] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <ChevronLeft className="w-4 h-4 shrink-0" />
                  <span>Sebelumnya</span>
                </button>
                <span className="h-9 px-3 rounded-xl bg-white border border-blue-100 text-xs font-black text-[#0B3B8C] tabular-nums inline-flex items-center whitespace-nowrap">
                  {page} / {meta.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= meta.totalPages}
                  onClick={() => {
                    setPage((p) => Math.min(meta.totalPages, p + 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="h-9 px-3 rounded-xl bg-white border border-blue-100 text-xs font-bold text-[#0B3B8C] disabled:opacity-40 cursor-pointer inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <span>Selanjutnya</span>
                  <ChevronRight className="w-4 h-4 shrink-0" />
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {/* =====================================================================
          STICKY BOTTOM BAR RAPI & SEJAJAR (TINGGI IDENTIK h-11, 0% OFFSIDE!)
         ===================================================================== */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white/95 backdrop-blur-md border-t border-blue-100 shadow-[0_-4px_20px_rgba(11,59,140,0.08)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 pt-2.5 pb-[calc(0.625rem+env(safe-area-inset-bottom))] grid grid-cols-2 sm:flex sm:items-center gap-2.5">
          <a
            href={buildWaUrl("Halo Kak, saya ingin bertanya mengenai produk di Katalog Online SUKO.")}
            target="_blank"
            rel="noopener noreferrer"
            className="h-11 px-3 sm:px-5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs transition-colors whitespace-nowrap min-w-0 sm:shrink-0"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">Chat WA</span>
            <span className="hidden sm:inline text-emerald-100 font-bold">({WA_PHONE_DISPLAY})</span>
          </a>

          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="h-11 px-3 sm:px-5 rounded-xl bg-gradient-to-r from-[#0B3B8C] to-[#1D63DC] hover:brightness-105 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 shadow-xs transition-all cursor-pointer whitespace-nowrap min-w-0 sm:flex-1"
          >
            <ShoppingCart className="w-4 h-4 shrink-0" />
            <span className="truncate">
              {totalCartItems > 0
                ? `Keranjang (${totalCartItems}) • ${formatRupiah(totalCartPrice)}`
                : "Keranjang"}
            </span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          PRODUCT DETAIL MODAL PUTIH-BIRU SUKO + AUTO LIVE-SYNC STOK & GAMBAR
         ===================================================================== */}
      {activeProduct && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/70 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setActiveProduct(null)}
        >
          <div
            className="bg-white w-full sm:max-w-4xl max-h-[92dvh] rounded-t-3xl sm:rounded-3xl shadow-2xl overflow-hidden flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header Modal */}
            <div className="px-4 py-3 border-b border-blue-100 flex items-center justify-between gap-2 bg-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-[#0B3B8C] text-white text-[10px] font-black">
                  {activeProduct.article}
                </span>
                {liveSyncing ? (
                  <span className="text-[11px] font-bold text-[#0E4DA4] flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Memverifikasi harga, promo &amp; status terbaru...
                  </span>
                ) : liveSyncDone ? (
                  <span className="text-[11px] font-extrabold text-emerald-600 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Harga, Promo &amp; Status Terverifikasi Live
                  </span>
                ) : (
                  <span className="text-[11px] font-semibold text-slate-500 truncate">
                    Detail Produk SUKO
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => setActiveProduct(null)}
                className="p-1.5 rounded-xl bg-slate-100 hover:bg-blue-50 text-slate-600 cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body Detail */}
            <div className="flex-1 overflow-y-auto p-4 sm:p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
              {/* Kiri: Galeri Multi-Angle */}
              <div className="flex flex-col gap-2.5">
                <div className="relative aspect-[4/5] w-full rounded-2xl bg-slate-100 border border-slate-200 overflow-hidden">
                  <ShopImage
                    src={activePhotos[activePhotoIdx] || activePhotos[0] || null}
                    alt={activeProduct.title}
                    sku={selectedVariant?.sku || activeProduct.repSku}
                    article={activeProduct.article}
                  />

                  {/* Badge Status Besar READY (Hijau) / OUT OF STOCK (Merah) */}
                  <span
                    className={`absolute top-3 left-3 px-3 py-1 rounded-lg text-xs font-black uppercase tracking-wider shadow-md flex items-center gap-1.5 ${(selectedVariant ? selectedVariant.isReady : activeProduct.isReady)
                      ? "bg-emerald-500 text-white"
                      : "bg-rose-600 text-white"
                      }`}
                  >
                    <span className="w-2 h-2 rounded-full bg-white" />
                    {(selectedVariant ? selectedVariant.isReady : activeProduct.isReady)
                      ? "READY STOCK"
                      : "OUT OF STOCK"}
                  </span>

                  {activePhotos.length > 1 && (
                    <>
                      <button
                        type="button"
                        onClick={() =>
                          setActivePhotoIdx((i) => (i - 1 + activePhotos.length) % activePhotos.length)
                        }
                        className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#0B3B8C]/70 hover:bg-[#0B3B8C] text-white flex items-center justify-center cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivePhotoIdx((i) => (i + 1) % activePhotos.length)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-[#0B3B8C]/70 hover:bg-[#0B3B8C] text-white flex items-center justify-center cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-full bg-[#0B3B8C]/80 text-white text-[10px] font-bold">
                        {activePhotoIdx + 1} / {activePhotos.length}
                      </span>
                    </>
                  )}
                </div>

                {activePhotos.length > 1 && (
                  <div className="flex gap-2 overflow-x-auto pb-1">
                    {activePhotos.map((u, idx) => (
                      <button
                        key={u}
                        type="button"
                        onClick={() => setActivePhotoIdx(idx)}
                        className={`w-14 h-16 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${activePhotoIdx === idx ? "border-[#0E4DA4]" : "border-slate-200 opacity-70"
                          }`}
                      >
                        <ShopImage src={u} alt={`${activeProduct.title} ${idx + 1}`} />
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Kanan: Harga, Status, Warna, Size, Qty */}
              <div className="flex flex-col gap-4">
                <div>
                  <h2 className="text-lg sm:text-xl font-black text-slate-900 leading-snug">
                    {activeProduct.title}
                  </h2>

                  {/* Box Harga Putih-Biru SUKO */}
                  <div className="mt-3 p-3.5 rounded-2xl bg-[#F4F7FB] border border-blue-100 flex flex-wrap items-baseline gap-2.5">
                    <span className="text-2xl sm:text-3xl font-black text-[#0B3B8C] tabular-nums">
                      {formatRupiah(selectedVariant?.effectivePrice || activeProduct.effectivePrice)}
                    </span>
                    {(selectedVariant?.hargaPromo || activeProduct.hargaPromo) &&
                      (selectedVariant?.hargaNormal || activeProduct.hargaNormal) >
                      (selectedVariant?.effectivePrice || activeProduct.effectivePrice) && (
                        <>
                          <span className="text-sm text-slate-400 line-through tabular-nums">
                            {formatRupiah(selectedVariant?.hargaNormal || activeProduct.hargaNormal)}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#0E4DA4] text-white text-[10px] font-black">
                            HEMAT {selectedVariant?.discountPct || activeProduct.discountPct}%
                          </span>
                        </>
                      )}
                  </div>

                  {/* Status Ketersediaan Tegas (HIJAU vs MERAH — 0% ANGKA STOK) */}
                  <div className="mt-3 flex items-center gap-2">
                    {(selectedVariant ? selectedVariant.isReady : activeProduct.isReady) ? (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-black">
                        <CheckCircle2 className="w-4 h-4" />
                        STATUS: READY — Siap Dipesan Sekarang
                      </div>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 text-xs font-black">
                        <XCircle className="w-4 h-4" />
                        STATUS: OUT OF STOCK — Varian Habis
                      </div>
                    )}
                  </div>
                </div>

                {detailLoading ? (
                  <div className="py-8 flex items-center justify-center gap-2 text-xs font-bold text-slate-500">
                    <Loader2 className="w-4 h-4 animate-spin text-[#0E4DA4]" />
                    Memuat pilihan warna &amp; ukuran...
                  </div>
                ) : (
                  <>
                    {/* Pemilih Warna (OOS: blok abu-abu, teks merah tanpa coret, tidak bisa diklik) */}
                    <div>
                      <p className="text-xs font-black text-slate-700 mb-2">
                        Pilih Warna:{" "}
                        <span className="text-[#0E4DA4]">{selectedColor || "-"}</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {activeProduct.colors.map((col) => {
                          const colHasReady = activeProduct.variants.some(
                            (v) => v.color === col && v.isReady
                          );
                          const isSelected = selectedColor === col && colHasReady;
                          return (
                            <button
                              key={col}
                              type="button"
                              disabled={!colHasReady}
                              onClick={() => {
                                if (!colHasReady) return;
                                handleSelectColor(col);
                              }}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 ${!colHasReady
                                ? "bg-slate-200 border-slate-300 text-rose-600 cursor-not-allowed"
                                : isSelected
                                  ? "bg-[#EFF6FF] border-[#0E4DA4] text-[#0B3B8C] ring-2 ring-[#0E4DA4]/20 cursor-pointer"
                                  : "bg-white border-slate-200 text-slate-700 hover:border-blue-300 cursor-pointer"
                                }`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${colHasReady ? "bg-emerald-500" : "bg-rose-600"
                                  }`}
                              />
                              <span>{col}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Pemilih Ukuran (Ready = Hijau, OOS = Blok Abu-Abu + Teks Merah Tanpa Coret & Tidak Bisa Diklik) */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-black text-slate-700">
                          Pilih Ukuran:{" "}
                          <span className="text-[#0E4DA4]">{selectedSize || "-"}</span>
                        </p>
                        <div className="flex items-center gap-2.5 text-[10px] font-bold">
                          <span className="text-emerald-600 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Ready
                          </span>
                          <span className="text-rose-600 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-rose-600" /> Out of Stock
                          </span>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                        {sizesForSelectedColor.map((v) => {
                          const isSelected = selectedSize === v.size && v.isReady;
                          return (
                            <button
                              key={v.sku}
                              type="button"
                              disabled={!v.isReady}
                              onClick={() => {
                                if (!v.isReady) return;
                                setSelectedSize(v.size);
                              }}
                              className={`py-2 px-2 rounded-xl border text-center transition-all flex flex-col items-center justify-center ${!v.isReady
                                ? "bg-slate-200 border-slate-300 text-rose-600 cursor-not-allowed"
                                : isSelected
                                  ? "bg-emerald-600 border-emerald-600 text-white shadow-xs cursor-pointer"
                                  : "bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:border-emerald-500 cursor-pointer"
                                }`}
                            >
                              <span className="text-xs font-black">
                                {v.size}
                              </span>
                              <span
                                className={`text-[9px] font-extrabold mt-0.5 ${!v.isReady
                                  ? "text-rose-600"
                                  : isSelected
                                    ? "text-white/90"
                                    : "text-emerald-600"
                                  }`}
                              >
                                {v.isReady ? "READY" : "OOS"}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Jumlah Beli */}
                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      <span className="text-xs font-black text-slate-700">Jumlah Pesanan</span>
                      <div className="flex items-center border border-blue-200 rounded-xl overflow-hidden bg-white">
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                          className="w-9 h-9 flex items-center justify-center text-[#0B3B8C] hover:bg-blue-50 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-10 text-center text-sm font-black tabular-nums">
                          {detailQty}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.min(20, q + 1))}
                          className="w-9 h-9 flex items-center justify-center text-[#0B3B8C] hover:bg-blue-50 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Bottom Action Bar di Modal Detail (Sejajar h-11, 1 Baris, 0% Offside) */}
            <div className="px-3.5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] sm:px-6 sm:py-3.5 border-t border-blue-100 bg-white flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleChatProductWa}
                className="w-11 sm:w-auto sm:px-4 h-11 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-black text-xs flex items-center justify-center gap-1.5 cursor-pointer shrink-0 whitespace-nowrap"
                title={`Chat Admin WA ${WA_PHONE_DISPLAY}`}
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span className="hidden sm:inline">Chat WA</span>
              </button>

              <button
                type="button"
                disabled={!selectedVariant?.isReady || detailLoading}
                onClick={() => addToCart(false)}
                className={`flex-1 min-w-0 h-11 px-2.5 sm:px-3 rounded-xl border font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${!selectedVariant?.isReady || detailLoading
                  ? "bg-slate-200 border-slate-300 text-rose-600 cursor-not-allowed"
                  : "bg-[#EFF6FF] hover:bg-blue-100 border-[#0E4DA4] text-[#0B3B8C] cursor-pointer"
                  }`}
              >
                <ShoppingCart className="w-4 h-4 shrink-0" />
                <span className="truncate">{!selectedVariant?.isReady && !detailLoading ? "Out of Stock" : "+ Keranjang"}</span>
              </button>

              <button
                type="button"
                disabled={!selectedVariant?.isReady || detailLoading}
                onClick={() => addToCart(true)}
                className={`flex-1 min-w-0 h-11 px-2.5 sm:px-3 rounded-xl border font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 whitespace-nowrap shadow-xs transition-colors ${!selectedVariant?.isReady || detailLoading
                  ? "bg-slate-200 border-slate-300 text-rose-600 cursor-not-allowed shadow-none"
                  : "bg-[#0E4DA4] hover:bg-[#0B3B8C] border-[#0E4DA4] text-white cursor-pointer"
                  }`}
              >
                <Tag className="w-4 h-4 shrink-0" />
                <span className="truncate">{!selectedVariant?.isReady && !detailLoading ? "Out of Stock" : "Beli Sekarang"}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          CART DRAWER BIRU-PUTIH SUKO + CHECKOUT KE WHATSAPP 085771123000
         ===================================================================== */}
      {cartOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex justify-end"
          onClick={() => setCartOpen(false)}
        >
          <div
            className="bg-white w-full max-w-md h-full flex flex-col shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3.5 border-b border-blue-900/20 flex items-center justify-between bg-[#0B3B8C] text-white">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5" />
                <h2 className="font-black text-sm sm:text-base">
                  Keranjang &amp; Pesanan
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Tab Keranjang vs Riwayat Sudah Checkout (Tersimpan di Cache Browser Tanpa Login) */}
            <div className="grid grid-cols-2 bg-blue-50/70 p-1.5 gap-1.5 border-b border-blue-100">
              <button
                type="button"
                onClick={() => setDrawerTab("cart")}
                className={`h-9 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${drawerTab === "cart"
                  ? "bg-[#0E4DA4] text-white shadow-2xs"
                  : "bg-white text-slate-600 hover:bg-blue-50"
                  }`}
              >
                <ShoppingCart className="w-3.5 h-3.5" />
                <span>Keranjang ({totalCartItems})</span>
              </button>
              <button
                type="button"
                onClick={() => setDrawerTab("orders")}
                className={`h-9 rounded-xl text-xs font-black flex items-center justify-center gap-1.5 transition-all cursor-pointer ${drawerTab === "orders"
                  ? "bg-[#0E4DA4] text-white shadow-2xs"
                  : "bg-white text-slate-600 hover:bg-blue-50"
                  }`}
              >
                <Receipt className="w-3.5 h-3.5" />
                <span>Sudah Checkout ({orderHistory.length})</span>
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {drawerTab === "orders" ? (
                orderHistory.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-14 gap-2.5">
                    <div className="w-16 h-16 rounded-full bg-blue-50 text-blue-300 flex items-center justify-center">
                      <Receipt className="w-8 h-8" />
                    </div>
                    <p className="font-black text-slate-700 text-sm">Belum ada riwayat checkout</p>
                    <p className="text-xs text-slate-500 max-w-xs">
                      Produk yang sudah kamu konfirmasi ke WhatsApp akan tersimpan otomatis di perangkat ini tanpa perlu login!
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-col gap-3">
                    {orderHistory.map((ord) => (
                      <div
                        key={ord.id}
                        className="rounded-2xl border border-blue-100 bg-[#F8FAFC] p-3 flex flex-col gap-2"
                      >
                        <div className="flex items-center justify-between gap-2 pb-2 border-b border-blue-100/80">
                          <div className="min-w-0">
                            <p className="text-[11px] font-black text-[#0B3B8C] flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                              {ord.id}
                            </p>
                            <p className="text-[10px] text-slate-500 flex items-center gap-1 mt-0.5">
                              <Clock className="w-3 h-3" />
                              {new Date(ord.createdAt).toLocaleString("id-ID", {
                                day: "numeric",
                                month: "short",
                                hour: "2-digit",
                                minute: "2-digit",
                              })}{" "}
                              • {ord.fulfillmentLabel}
                            </p>
                          </div>
                          <span className="text-xs font-black text-[#0B3B8C] tabular-nums shrink-0">
                            {formatRupiah(ord.totalPrice)}
                          </span>
                        </div>

                        <div className="flex flex-col gap-1.5">
                          {ord.items.map((it) => (
                            <div key={`${ord.id}-${it.sku}`} className="flex items-center gap-2 text-[11px]">
                              <div className="w-8 h-10 rounded-lg overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                                <ShopImage src={it.imageUrl} alt={it.title} sku={it.sku} article={it.article} />
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="font-bold text-slate-800 truncate">{it.title}</p>
                                <p className="text-[10px] text-slate-500">
                                  {it.color} • Size {it.size} • {it.qty} pcs
                                </p>
                              </div>
                              <span className="font-extrabold text-slate-700 tabular-nums shrink-0">
                                {formatRupiah(it.price * it.qty)}
                              </span>
                            </div>
                          ))}
                        </div>

                        <button
                          type="button"
                          onClick={() => window.open(buildWaUrl(ord.waMessage), "_blank", "noopener,noreferrer")}
                          className="mt-1 w-full h-8 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] font-black flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          Kirim Ulang Konfirmasi ke WA
                        </button>
                      </div>
                    ))}

                    <button
                      type="button"
                      onClick={() => setOrderHistory([])}
                      className="text-[11px] font-bold text-slate-400 hover:text-rose-600 py-1 cursor-pointer"
                    >
                      Hapus Riwayat Pesanan
                    </button>
                  </div>
                )
              ) : cart.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center py-14 gap-2.5">
                  <div className="w-16 h-16 rounded-full bg-blue-50 text-blue-300 flex items-center justify-center">
                    <ShoppingCart className="w-8 h-8" />
                  </div>
                  <p className="font-black text-slate-700 text-sm">Keranjang masih kosong</p>
                  <p className="text-xs text-slate-500 max-w-xs">
                    Klik produk yang kamu suka, pilih warna &amp; ukuran yang <strong className="text-emerald-600">READY</strong>, lalu tekan <strong>+ Keranjang</strong>!
                  </p>
                </div>
              ) : (
                <>
                  {/* Pilih Semua ala Shopee: hanya barang yang dicentang ikut checkout */}
                  <div className="flex items-center justify-between px-1">
                    <button
                      type="button"
                      onClick={toggleSelectAllCart}
                      className="flex items-center gap-2 text-xs font-black text-[#0B3B8C] cursor-pointer"
                    >
                      <span
                        className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-colors ${allCartSelected
                          ? "bg-[#0E4DA4] border-[#0E4DA4] text-white"
                          : "bg-white border-slate-300"
                          }`}
                      >
                        {allCartSelected && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                      </span>
                      <span>
                        Pilih Semua ({checkedCartItems.length}/{cart.length})
                      </span>
                    </button>
                    <span className="text-[10px] font-semibold text-slate-400">
                      Yang tidak dicentang tetap tersimpan
                    </span>
                  </div>

                  {cart.map((c) => {
                    const isChecked = c.selected !== false;
                    return (
                      <div
                        key={c.sku}
                        className={`flex items-start gap-2.5 p-3 rounded-2xl border transition-all ${isChecked
                          ? "border-[#0E4DA4]/40 bg-[#F8FAFC]"
                          : "border-slate-200 bg-white opacity-70"
                          }`}
                      >
                        <button
                          type="button"
                          onClick={() => toggleCartItemSelected(c.sku)}
                          aria-label={`Pilih ${c.title}`}
                          className="pt-1 shrink-0 cursor-pointer"
                        >
                          <span
                            className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-colors ${isChecked
                              ? "bg-[#0E4DA4] border-[#0E4DA4] text-white"
                              : "bg-white border-slate-300"
                              }`}
                          >
                            {isChecked && <Check className="w-3.5 h-3.5 stroke-[3]" />}
                          </span>
                        </button>

                        <div className="w-14 h-18 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
                          <ShopImage src={c.imageUrl} alt={c.title} sku={c.sku} article={c.article} />
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col justify-between">
                          <div>
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-xs font-black text-slate-800 line-clamp-2">
                                {c.title}
                              </p>
                              <button
                                type="button"
                                onClick={() => removeFromCart(c.sku)}
                                className="p-1 text-slate-400 hover:text-rose-600 cursor-pointer shrink-0"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            </div>
                            <p className="text-[11px] font-bold text-slate-500 mt-0.5">
                              {c.color} • Size {c.size}
                            </p>
                            {!isChecked && (
                              <p className="text-[10px] font-semibold text-amber-600 mt-0.5">
                                Disimpan dulu (tidak ikut checkout)
                              </p>
                            )}
                          </div>

                          <div className="flex items-center justify-between mt-2">
                            <span className="text-sm font-black text-[#0B3B8C] tabular-nums">
                              {formatRupiah(c.price * c.qty)}
                            </span>
                            <div className="flex items-center border border-blue-200 rounded-lg bg-white overflow-hidden">
                              <button
                                type="button"
                                onClick={() => updateCartQty(c.sku, -1)}
                                className="w-7 h-7 flex items-center justify-center text-[#0B3B8C] hover:bg-blue-50 cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <span className="w-7 text-center text-xs font-black tabular-nums">
                                {c.qty}
                              </span>
                              <button
                                type="button"
                                onClick={() => updateCartQty(c.sku, 1)}
                                className="w-7 h-7 flex items-center justify-center text-[#0B3B8C] hover:bg-blue-50 cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}

                  {/* ==========================================================
                      FORM DATA PEMESAN, ALAMAT SELURUH INDONESIA (OPSI ALA CPNS),
                      NO. MEMBER, & METODE PICKUP / PENGIRIMAN DI BAGIAN BAWAH
                     ========================================================== */}
                  <div className="mt-1 pt-3.5 border-t border-blue-100 flex flex-col gap-3">
                    {/* Bagian 1: Identitas & Nomor Member */}
                    <div className="rounded-2xl bg-[#F8FAFC] border border-blue-100 p-3 flex flex-col gap-2.5">
                      <p className="text-[11px] font-black text-[#0B3B8C] uppercase tracking-wider flex items-center gap-1.5">
                        <User className="w-3.5 h-3.5" />
                        Data Pemesan &amp; Member
                      </p>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Nama Lengkap <span className="text-rose-500">*</span>
                        </label>
                        <input
                          type="text"
                          value={customerName}
                          onChange={(e) => setCustomerName(e.target.value)}
                          placeholder="Masukkan nama lengkap..."
                          className="w-full h-9 px-3 text-xs bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                        />
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1 flex items-center gap-1">
                          <CreditCard className="w-3 h-3 text-[#0E4DA4]" />
                          Nomor Member <span className="text-[10px] font-normal text-slate-400">(Opsional)</span>
                        </label>
                        <input
                          type="text"
                          value={memberNumber}
                          onChange={(e) => setMemberNumber(e.target.value)}
                          placeholder="Nomor member / No. HP terdaftar..."
                          className="w-full h-9 px-3 text-xs bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                        />
                      </div>
                    </div>

                    {/* Bagian 2: Alamat Berjenjang Seluruh Indonesia (Opsi Dropdown + Kode Pos Otomatis) */}
                    <div className="rounded-2xl bg-[#F8FAFC] border border-blue-100 p-3 flex flex-col gap-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-black text-[#0B3B8C] uppercase tracking-wider flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5" />
                          Alamat Lengkap (Indonesia)
                        </p>
                        {loadingRegionLevel && (
                          <span className="text-[10px] font-bold text-[#0E4DA4] flex items-center gap-1">
                            <Loader2 className="w-3 h-3 animate-spin" /> Memuat...
                          </span>
                        )}
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Provinsi {fulfillmentType === "DELIVERY" && <span className="text-rose-500">*</span>}
                        </label>
                        <select
                          value={selectedProvinceId}
                          onChange={(e) => handleProvinceChange(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-semibold bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                        >
                          <option value="">-- Pilih Provinsi --</option>
                          {provinces.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Kota / Kabupaten {fulfillmentType === "DELIVERY" && <span className="text-rose-500">*</span>}
                        </label>
                        <select
                          value={selectedRegencyId}
                          disabled={!selectedProvinceId || loadingRegionLevel === "regencies"}
                          onChange={(e) => handleRegencyChange(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-semibold bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4] disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          <option value="">
                            {!selectedProvinceId
                              ? "-- Pilih Provinsi Dahulu --"
                              : loadingRegionLevel === "regencies"
                                ? "Memuat Kota/Kab..."
                                : "-- Pilih Kota / Kabupaten --"}
                          </option>
                          {regencies.map((r) => (
                            <option key={r.id} value={r.id}>
                              {r.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Kecamatan {fulfillmentType === "DELIVERY" && <span className="text-rose-500">*</span>}
                          </label>
                          <select
                            value={selectedDistrictId}
                            disabled={!selectedRegencyId || loadingRegionLevel === "districts"}
                            onChange={(e) => handleDistrictChange(e.target.value)}
                            className="w-full h-9 px-2.5 text-xs font-semibold bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4] disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            <option value="">
                              {!selectedRegencyId
                                ? "-- Pilih Kota/Kab --"
                                : loadingRegionLevel === "districts"
                                  ? "Memuat..."
                                  : "-- Pilih Kecamatan --"}
                            </option>
                            {districts.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Kelurahan / Desa {fulfillmentType === "DELIVERY" && <span className="text-rose-500">*</span>}
                          </label>
                          <select
                            value={selectedVillageId}
                            disabled={!selectedDistrictId || loadingRegionLevel === "villages"}
                            onChange={(e) => handleVillageChange(e.target.value)}
                            className="w-full h-9 px-2.5 text-xs font-semibold bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4] disabled:bg-slate-100 disabled:text-slate-400"
                          >
                            <option value="">
                              {!selectedDistrictId
                                ? "-- Pilih Kecamatan --"
                                : loadingRegionLevel === "villages"
                                  ? "Memuat..."
                                  : "-- Pilih Kelurahan/Desa --"}
                            </option>
                            {villages.map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.name}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Kode Pos (Otomatis Sesuai Wilayah){" "}
                          {fulfillmentType === "DELIVERY" && <span className="text-rose-500">*</span>}
                        </label>
                        <select
                          value={selectedPostalCode}
                          disabled={!selectedVillageId || loadingRegionLevel === "postal"}
                          onChange={(e) => setSelectedPostalCode(e.target.value)}
                          className="w-full h-9 px-2.5 text-xs font-bold bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4] disabled:bg-slate-100 disabled:text-slate-400"
                        >
                          <option value="">
                            {!selectedVillageId
                              ? "-- Pilih Kelurahan/Desa Dahulu --"
                              : loadingRegionLevel === "postal"
                                ? "Mencari Kode Pos..."
                                : postalOptions.length === 0
                                  ? "-- Kode Pos Tidak Ditemukan --"
                                  : "-- Pilih Kode Pos --"}
                          </option>
                          {postalOptions.map((kp) => (
                            <option key={kp.id} value={kp.id}>
                              {kp.name}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Detail Jalan / No. Rumah / Patokan
                        </label>
                        <input
                          type="text"
                          value={streetDetail}
                          onChange={(e) => setStreetDetail(e.target.value)}
                          placeholder="Nama jalan, nomor rumah, RT/RW..."
                          className="w-full h-9 px-3 text-xs bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                        />
                      </div>
                    </div>

                    {/* Bagian 3 (Paling Bawah): Pickup di Toko vs Pengiriman + Metode Ekspedisi */}
                    <div className="rounded-2xl bg-[#F8FAFC] border border-blue-100 p-3 flex flex-col gap-2.5">
                      <p className="text-[11px] font-black text-[#0B3B8C] uppercase tracking-wider">
                        Pilih Pengambilan / Pengiriman
                      </p>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setFulfillmentType("PICKUP")}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${fulfillmentType === "PICKUP"
                            ? "bg-[#EFF6FF] border-[#0E4DA4] text-[#0B3B8C] ring-2 ring-[#0E4DA4]/20"
                            : "bg-white border-slate-200 text-slate-600 hover:border-blue-200"
                            }`}
                        >
                          <Store className="w-4 h-4 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-black leading-tight">Ambil di Toko</p>
                            <p className="text-[10px] opacity-75 truncate">Pickup Langsung</p>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setFulfillmentType("DELIVERY")}
                          className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer flex items-center gap-2 ${fulfillmentType === "DELIVERY"
                            ? "bg-[#EFF6FF] border-[#0E4DA4] text-[#0B3B8C] ring-2 ring-[#0E4DA4]/20"
                            : "bg-white border-slate-200 text-slate-600 hover:border-blue-200"
                            }`}
                        >
                          <Truck className="w-4 h-4 shrink-0" />
                          <div className="min-w-0">
                            <p className="text-xs font-black leading-tight">Pengiriman</p>
                            <p className="text-[10px] opacity-75 truncate">Kurir / Ekspedisi</p>
                          </div>
                        </button>
                      </div>

                      {fulfillmentType === "PICKUP" ? (
                        <div>
                          <label className="block text-[11px] font-bold text-slate-600 mb-1">
                            Rencana Waktu Ambil di Toko
                          </label>
                          <select
                            value={pickupTime}
                            onChange={(e) => setPickupTime(e.target.value)}
                            className="w-full h-9 px-2.5 text-xs font-semibold bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                          >
                            {PICKUP_TIME_OPTIONS.map((opt) => (
                              <option key={opt} value={opt}>
                                {opt}
                              </option>
                            ))}
                          </select>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <label className="block text-[11px] font-bold text-slate-600">
                              Metode Pengiriman / Kurir <span className="text-rose-500">*</span>
                            </label>
                            <button
                              type="button"
                              disabled={geoStatus === "checking"}
                              onClick={() => requestAccurateLocation({ silent: false })}
                              className="text-[10px] font-black text-[#0E4DA4] hover:underline inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
                            >
                              {geoStatus === "checking" ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Navigation className="w-3 h-3" />
                              )}
                              {geoStatus === "surabaya" ? "Perbarui GPS" : "Aktifkan GPS Akurat"}
                            </button>
                          </div>

                          {/* Info Status GPS di Bagian Pengiriman */}
                          <div
                            className={`rounded-xl border px-2.5 py-2 text-[10px] font-bold flex items-start gap-2 ${
                              canUseSurabayaInstant
                                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                : geoStatus === "outside" || isAddressOutsideSurabaya
                                  ? "bg-rose-50 border-rose-200 text-rose-700"
                                  : "bg-amber-50 border-amber-200 text-amber-800"
                            }`}
                          >
                            {canUseSurabayaInstant ? (
                              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
                            ) : (
                              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                            )}
                            <span className="leading-snug">
                              {canUseSurabayaInstant && geoInfo
                                ? `Lokasi terverifikasi di ${geoInfo.cityLabel}. Pengiriman Instan / Same Day & Shopee Express aktif!`
                                : isAddressOutsideSurabaya
                                  ? `Alamat tujuan (${selectedRegencyName}) di luar Kota Surabaya. Pengiriman Instan / Same Day & Shopee Express dinonaktifkan — silakan pakai Reguler (JNE / J&T / SiCepat).`
                                  : geoStatus === "outside" && geoInfo
                                    ? `Lokasi GPS Anda terdeteksi di luar Surabaya (${geoInfo.cityLabel}). Pengiriman Instan / Same Day & Shopee Express dinonaktifkan — silakan pakai Reguler (JNE / J&T / SiCepat).`
                                    : "Lokasi GPS belum aktif. Untuk memilih Instan / Same Day atau Shopee Express, wajib aktifkan Lokasi Akurat terlebih dahulu (khusus area Surabaya)."}
                            </span>
                          </div>

                          {/* Daftar Kartu Pilihan Ekspedisi */}
                          <div className="flex flex-col gap-1.5">
                            {SHIPPING_METHODS.map((m) => {
                              const isLockedOutside =
                                m.requiresSurabaya && (geoStatus === "outside" || isAddressOutsideSurabaya);
                              const isLockedNoGps =
                                m.requiresSurabaya && !isLockedOutside && geoStatus !== "surabaya";
                              const isLocked = isLockedOutside || isLockedNoGps;
                              const isActive = !isLocked && shippingMethod === m.label;

                              return (
                                <button
                                  key={m.id}
                                  type="button"
                                  onClick={() => handleSelectShippingMethod(m)}
                                  className={`w-full text-left p-2.5 rounded-xl border transition-all flex items-start justify-between gap-2 cursor-pointer ${
                                    isLocked
                                      ? "bg-slate-100 border-slate-200 text-slate-500 hover:border-rose-300"
                                      : isActive
                                        ? "bg-[#EFF6FF] border-[#0E4DA4] text-[#0B3B8C] ring-2 ring-[#0E4DA4]/20"
                                        : "bg-white border-blue-100 text-slate-700 hover:border-blue-300"
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      {isLocked ? (
                                        <Lock className="w-3.5 h-3.5 text-rose-500 shrink-0" />
                                      ) : isActive ? (
                                        <CheckCircle2 className="w-3.5 h-3.5 text-[#0E4DA4] shrink-0" />
                                      ) : (
                                        <Truck className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                      )}
                                      <span
                                        className={`text-[11px] font-black leading-tight ${
                                          isLocked ? "text-rose-600" : ""
                                        }`}
                                      >
                                        {m.label}
                                      </span>
                                    </div>
                                    <p className="text-[10px] opacity-80 mt-0.5 leading-snug">{m.desc}</p>
                                  </div>
                                  <span
                                    className={`text-[9px] font-black px-2 py-0.5 rounded-full shrink-0 uppercase tracking-wide ${
                                      isLockedOutside
                                        ? "bg-rose-100 text-rose-700 border border-rose-200"
                                        : isLockedNoGps
                                          ? "bg-amber-100 text-amber-800 border border-amber-200"
                                          : m.requiresSurabaya
                                            ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
                                            : "bg-blue-50 text-[#0B3B8C] border border-blue-200"
                                    }`}
                                  >
                                    {isLockedOutside
                                      ? "Nonaktif"
                                      : isLockedNoGps
                                        ? "Wajib GPS"
                                        : m.requiresSurabaya
                                          ? "Surabaya"
                                          : "Reguler"}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Catatan Tambahan (Opsional)
                        </label>
                        <input
                          type="text"
                          value={customerNote}
                          onChange={(e) => setCustomerNote(e.target.value)}
                          placeholder="Catatan khusus untuk admin..."
                          className="w-full h-9 px-3 text-xs bg-white border border-blue-200/80 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#0E4DA4]"
                        />
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Footer Checkout WhatsApp (Hanya tampil di tab Keranjang) */}
            {drawerTab === "cart" && (
              <div className="p-4 border-t border-blue-100 bg-white flex flex-col gap-2.5">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-bold text-slate-500">
                    Total Dipilih ({checkedTotalQty} pcs)
                  </span>
                  <span className="text-lg font-black text-[#0B3B8C] tabular-nums">
                    {formatRupiah(checkedTotalPrice)}
                  </span>
                </div>

                <button
                  type="button"
                  disabled={cart.length > 0 && checkedCartItems.length === 0}
                  onClick={handleCheckoutWhatsApp}
                  className="w-full py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 disabled:text-slate-400 disabled:cursor-not-allowed text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer"
                >
                  <MessageCircle className="w-5 h-5" />
                  {cart.length > 0
                    ? `Checkout (${checkedTotalQty}) via WhatsApp`
                    : `Chat Admin WhatsApp (${WA_PHONE_DISPLAY})`}
                </button>

                {cart.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setCart([])}
                    className="text-[11px] font-bold text-slate-400 hover:text-rose-600 py-1 cursor-pointer"
                  >
                    Kosongkan Semua Keranjang
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* =====================================================================
          POPUP WAJIB AKTIFKAN LOKASI AKURAT / PERINGATAN LUAR SURABAYA
         ===================================================================== */}
      {locationPopup && (
        <div
          className="fixed inset-0 z-[70] bg-slate-950/70 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLocationPopup(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-white rounded-3xl shadow-2xl border border-blue-100 overflow-hidden"
          >
            <div
              className={`px-5 py-4 text-white flex items-center justify-between ${
                locationPopup.reason === "require_location"
                  ? "bg-gradient-to-r from-[#082A6B] to-[#0E4DA4]"
                  : "bg-gradient-to-r from-rose-600 to-rose-700"
              }`}
            >
              <div className="flex items-center gap-2.5">
                {locationPopup.reason === "require_location" ? (
                  <Navigation className="w-5 h-5 shrink-0" />
                ) : (
                  <AlertTriangle className="w-5 h-5 shrink-0" />
                )}
                <h3 className="text-sm font-black tracking-tight">
                  {locationPopup.reason === "require_location"
                    ? "Wajib Aktifkan Lokasi Akurat (GPS)"
                    : "Pengiriman Instan / SPX Khusus Surabaya"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setLocationPopup(null)}
                className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 flex items-center justify-center cursor-pointer"
                aria-label="Tutup popup lokasi"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 flex flex-col gap-3.5 text-slate-700">
              {locationPopup.reason === "require_location" ? (
                <>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Untuk memilih pengiriman{" "}
                    <strong className="text-[#0B3B8C]">
                      {locationPopup.requestedMethod || "Instan / Same Day & Shopee Express (SPX)"}
                    </strong>
                    , Anda wajib mengaktifkan <strong>akses Lokasi Akurat (GPS)</strong> terlebih dahulu.
                  </p>
                  <div className="rounded-xl bg-blue-50 border border-blue-100 p-3 text-xs text-[#0B3B8C] leading-relaxed">
                    <strong>Kenapa harus aktifkan lokasi?</strong> Layanan <strong>Instan / Same Day</strong> dan{" "}
                    <strong>Shopee Express (SPX)</strong> hanya tersedia di dalam area <strong>Kota Surabaya</strong>.
                    Untuk wilayah di luar Surabaya, pengiriman menggunakan kurir <strong>Reguler (JNE / J&amp;T / SiCepat)</strong>.
                  </div>
                  {geoStatus === "denied" && (
                    <div className="rounded-xl bg-amber-50 border border-amber-200 p-3 text-[11px] text-amber-900 leading-relaxed">
                      <strong>Izin lokasi sedang diblokir di browser Anda:</strong> Ketuk ikon{" "}
                      <strong>Gembok / Pengaturan Situs</strong> di sebelah kiri alamat website pada browser Anda → pilih{" "}
                      <strong>Lokasi → Izinkan</strong>, lalu tekan tombol <em>Aktifkan Lokasi Akurat</em> di bawah.
                    </div>
                  )}
                </>
              ) : locationPopup.reason === "outside_address" ? (
                <>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Alamat pengiriman yang Anda pilih berada di{" "}
                    <strong className="text-rose-600">{selectedRegencyName || "Luar Kota Surabaya"}</strong>.
                  </p>
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 leading-relaxed">
                    Pengiriman <strong>Instan / Same Day (GoSend / Grab)</strong> dan{" "}
                    <strong>Shopee Express (SPX)</strong> tidak tersedia di luar Kota Surabaya. Silakan gunakan
                    ekspedisi <strong>Reguler (JNE / J&amp;T / SiCepat)</strong> yang melayani seluruh Indonesia.
                  </div>
                </>
              ) : (
                <>
                  <p className="text-xs sm:text-sm leading-relaxed">
                    Lokasi Anda saat ini terdeteksi di luar Kota Surabaya:{" "}
                    <strong className="text-rose-600">
                      {geoInfo?.cityLabel || "Luar Surabaya"}
                      {geoInfo?.distanceKm !== null && geoInfo?.distanceKm !== undefined
                        ? ` (~${geoInfo.distanceKm} km dari Pakuwon)`
                        : ""}
                    </strong>
                    .
                  </p>
                  <div className="rounded-xl bg-rose-50 border border-rose-200 p-3 text-xs text-rose-800 leading-relaxed">
                    Karena di luar area <strong>Kota Surabaya</strong>, layanan <strong>Instan / Same Day</strong> dan{" "}
                    <strong>Shopee Express (SPX)</strong> otomatis dinonaktifkan. Silakan pilih pengiriman{" "}
                    <strong>Reguler lewat JNE, J&amp;T Express, atau SiCepat</strong>.
                  </div>
                </>
              )}

              <div className="flex flex-col gap-2 pt-1">
                {locationPopup.reason !== "outside_address" && (
                  <button
                    type="button"
                    disabled={geoStatus === "checking"}
                    onClick={() =>
                      requestAccurateLocation({
                        silent: false,
                        autoSelectMethod: locationPopup.requestedMethod || SHIPPING_METHODS[0].label,
                      })
                    }
                    className="w-full h-11 rounded-xl bg-[#0E4DA4] hover:bg-[#0B3B8C] text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-sm cursor-pointer disabled:opacity-60"
                  >
                    {geoStatus === "checking" ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Navigation className="w-4 h-4" />
                    )}
                    {locationPopup.reason === "require_location"
                      ? "Aktifkan Lokasi Akurat Sekarang"
                      : "Cek Ulang Lokasi GPS Saya"}
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setShippingMethod(DEFAULT_REGULAR_SHIPPING);
                    setLocationPopup(null);
                    showToast("Metode pengiriman dialihkan ke JNE (Reguler / YES).", "info");
                  }}
                  className="w-full h-11 rounded-xl bg-slate-100 hover:bg-blue-50 border border-slate-200 hover:border-blue-200 text-slate-800 font-black text-xs sm:text-sm flex items-center justify-center gap-2 cursor-pointer"
                >
                  <Truck className="w-4 h-4 text-[#0E4DA4]" />
                  Gunakan Pengiriman Reguler (JNE / J&amp;T)
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
