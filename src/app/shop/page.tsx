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
  RefreshCw,
  ShoppingBag,
  ArrowUpDown,
  Tag,
  Package,
  SlidersHorizontal,
} from "lucide-react";
import {
  sanitizeRetailImageUrl,
  isJunkRetailImageDimensions,
  reportJunkImageToServer,
} from "@/lib/imageController";

const WA_PHONE_INTL = "6285771123000";
const WA_PHONE_DISPLAY = "0857-7112-3000";
const CART_STORAGE_KEY = "suko_ecommerce_cart_v1";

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
}

const CATEGORY_STRIP = [
  { key: "ALL", gender: "ALL", promo: false, label: "Semua", emoji: "🛍️" },
  { key: "ALL", gender: "ALL", promo: true, label: "Flash Sale", emoji: "⚡" },
  { key: "ALL", gender: "MEN", promo: false, label: "Pria", emoji: "👔" },
  { key: "ALL", gender: "LADIES", promo: false, label: "Wanita", emoji: "👗" },
  { key: "ALL", gender: "BOYS", promo: false, label: "Anak Laki", emoji: "👦" },
  { key: "ALL", gender: "GIRLS", promo: false, label: "Anak Pr", emoji: "👧" },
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

function ShopImage({
  src,
  alt,
  sku,
  article,
  className = "w-full h-full object-cover object-top",
}: {
  src?: string | null;
  alt: string;
  sku?: string;
  article?: string;
  className?: string;
}) {
  const cleanUrl = useMemo(() => sanitizeRetailImageUrl(src), [src]);
  const [broken, setBroken] = useState(false);

  useEffect(() => {
    setBroken(false);
  }, [cleanUrl]);

  if (!cleanUrl || broken) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center bg-slate-100 text-slate-300 gap-1 p-3">
        <Package className="w-8 h-8" />
        <span className="text-[10px] font-bold text-slate-400">SUKO</span>
      </div>
    );
  }

  return (
    <img
      src={cleanUrl}
      alt={alt}
      className={className}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setBroken(true)}
      onLoad={(e) => {
        const img = e.currentTarget;
        if (isJunkRetailImageDimensions(img.naturalWidth, img.naturalHeight)) {
          setBroken(true);
          reportJunkImageToServer({
            imageUrl: cleanUrl,
            sku: sku || null,
            article: article || null,
            width: img.naturalWidth,
            height: img.naturalHeight,
          });
        }
      }}
    />
  );
}

export default function SukoEcommerceShopPage() {
  const [items, setItems] = useState<ShopCardProduct[]>([]);
  const [flashSale, setFlashSale] = useState<ShopCardProduct[]>([]);
  const [meta, setMeta] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  // Filter & Search state ala Shopee
  const [searchInput, setSearchInput] = useState("");
  const [searchQuery, setSearchQuery] = useState("");
  const [activeStripIdx, setActiveStripIdx] = useState(0);
  const [brandFilter, setBrandFilter] = useState<"SUKO" | "ALL">("SUKO");
  const [category, setCategory] = useState("ALL");
  const [gender, setGender] = useState("ALL");
  const [onlyPromo, setOnlyPromo] = useState(false);
  const [onlyReady, setOnlyReady] = useState(false);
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

  // Cart Drawer & Checkout WA
  const [cart, setCart] = useState<CartItem[]>([]);
  const [cartOpen, setCartOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [customerNote, setCustomerNote] = useState("");
  const [toast, setToast] = useState<{ msg: string; type: "success" | "error" | "info" } | null>(null);

  const syncSeqRef = useRef(0);

  const showToast = useCallback((msg: string, type: "success" | "error" | "info" = "success") => {
    setToast({ msg, type });
    setTimeout(() => setToast(null), 3200);
  }, []);

  // Load & Persist Cart di localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem(CART_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) setCart(parsed);
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart));
    } catch {}
  }, [cart]);

  // Debounce pencarian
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
      });
      if (onlyPromo) params.set("onlyPromo", "1");
      if (onlyReady) params.set("onlyReady", "1");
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
    setDetailLoading(true);
    setLiveSyncDone(false);
    setLiveSyncing(false);
    setDetailQty(1);
    setActivePhotoIdx(0);

    // Tampilkan kerangka cepat instan sementara detail penuh & live sync dimuat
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

      const firstReadyVar = prod.variants.find((v) => v.isReady) || prod.variants[0];
      const initColor = firstReadyVar?.color || prod.colors[0] || "";
      const initSize = firstReadyVar?.size || "";
      setSelectedColor(initColor);
      setSelectedSize(initSize);
      setActivePhotoIdx(0);
      setDetailLoading(false);

      // Langsung picu Live Sync Stok & Update Gambar Terbaru di latar belakang (persis Price Checker!)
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
          const statusMap: Record<string, { isReady: boolean; imageUrl: string | null }> =
            syncData.variantStatusBySku || {};

          setActiveProduct((prev) => {
            if (!prev || prev.article !== prod.article) return prev;
            const updatedVariants = prev.variants.map((v) => {
              const liveV = statusMap[v.sku];
              if (!liveV) return v;
              return {
                ...v,
                isReady: liveV.isReady,
                imageUrl: liveV.imageUrl || v.imageUrl,
              };
            });
            const anyNowReady = updatedVariants.some((v) => v.isReady);
            return {
              ...prev,
              isReady: anyNowReady,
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

          // Sinkronkan juga badge READY / OUT OF STOCK + foto terbaru pada kartu grid utama!
          const freshMainImg =
            Array.isArray(syncData.gallery) && syncData.gallery[0] ? syncData.gallery[0] : null;
          setItems((prevItems) =>
            prevItems.map((it) =>
              it.article === prod.article
                ? {
                    ...it,
                    isReady: Boolean(syncData.anyReady),
                    imageUrl: freshMainImg || it.imageUrl,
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
                  }
                : it
            )
          );
          setLiveSyncDone(true);
        }
      } catch {
        // Tetap aman memakai data terbaru dari DB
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

  // Varian aktif di dalam detail modal
  const sizesForSelectedColor = useMemo(() => {
    if (!activeProduct) return [];
    return activeProduct.variants.filter((v) => v.color === selectedColor);
  }, [activeProduct, selectedColor]);

  const selectedVariant = useMemo(() => {
    if (!activeProduct) return null;
    return (
      activeProduct.variants.find((v) => v.color === selectedColor && v.size === selectedSize) ||
      sizesForSelectedColor.find((v) => v.isReady) ||
      sizesForSelectedColor[0] ||
      activeProduct.variants[0] ||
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
    setSelectedColor(col);
    setActivePhotoIdx(0);
    if (!activeProduct) return;
    const varsInCol = activeProduct.variants.filter((v) => v.color === col);
    const sameSizeReady = varsInCol.find((v) => v.size === selectedSize && v.isReady);
    const anyReadyInCol = varsInCol.find((v) => v.isReady);
    const chosen = sameSizeReady || anyReadyInCol || varsInCol[0];
    if (chosen) setSelectedSize(chosen.size);
  };

  // Tambah ke keranjang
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
        next[idx] = { ...next[idx], qty: next[idx].qty + detailQty, price: selectedVariant.effectivePrice };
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
        },
      ];
    });

    showToast(`Ditambahkan ke keranjang: ${activeProduct.title} (${selectedVariant.color} • ${selectedVariant.size})`, "success");
    if (openCartAfter) {
      setActiveProduct(null);
      setCartOpen(true);
    }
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

  // Checkout Keranjang -> Redirect langsung ke WhatsApp 085771123000
  const handleCheckoutWhatsApp = () => {
    if (cart.length === 0) {
      window.open(
        buildWaUrl("Halo Kak, saya ingin tanya produk SUKO di Katalog Online."),
        "_blank",
        "noopener,noreferrer"
      );
      return;
    }

    const lines: string[] = [
      "Halo Kak, saya ingin pesan produk berikut dari *SUKO Online Shop*:",
      "",
    ];
    cart.forEach((c, idx) => {
      lines.push(
        `${idx + 1}. *${c.title}*`,
        `   • Kode: ${c.article} (SKU: ${c.sku})`,
        `   • Varian: ${c.color} • Size ${c.size}`,
        `   • Qty: ${c.qty} pcs × ${formatRupiah(c.price)} = *${formatRupiah(c.price * c.qty)}*`,
        ""
      );
    });
    lines.push(
      "────────────────────",
      `🛒 Total Pesanan: *${totalCartItems} pcs*`,
      `💰 Estimasi Total: *${formatRupiah(totalCartPrice)}*`
    );
    if (customerName.trim()) {
      lines.push(`👤 Nama: ${customerName.trim()}`);
    }
    if (customerNote.trim()) {
      lines.push(`📝 Catatan: ${customerNote.trim()}`);
    }
    lines.push("", "Mohon konfirmasi ketersediaan & cara pembayarannya ya Kak. Terima kasih!");

    window.open(buildWaUrl(lines.join("\n")), "_blank", "noopener,noreferrer");
  };

  const handleChatProductWa = () => {
    if (!activeProduct) return;
    const varTxt = selectedVariant
      ? `Varian: ${selectedVariant.color} • Size ${selectedVariant.size} (SKU: ${selectedVariant.sku})`
      : `Kode Artikel: ${activeProduct.article}`;
    const msg = `Halo Kak, saya tertarik dengan produk *${activeProduct.title}* (${activeProduct.article}).\n${varTxt}\nHarga: ${formatRupiah(
      selectedVariant?.effectivePrice || activeProduct.effectivePrice
    )}\nApakah bisa langsung diproses?`;
    window.open(buildWaUrl(msg), "_blank", "noopener,noreferrer");
  };

  return (
    <div className="min-h-screen bg-[#F5F5F5] text-slate-900 pb-24">
      {/* Toast Feedback */}
      {toast && (
        <div
          className={`fixed top-16 right-4 z-[80] max-w-sm px-4 py-3 rounded-xl shadow-2xl text-xs font-bold text-white flex items-center gap-2 animate-in fade-in slide-in-from-top-2 ${
            toast.type === "success"
              ? "bg-emerald-600"
              : toast.type === "error"
              ? "bg-rose-600"
              : "bg-slate-900"
          }`}
        >
          {toast.type === "success" ? (
            <CheckCircle2 className="w-4 h-4 shrink-0" />
          ) : (
            <ShoppingBag className="w-4 h-4 shrink-0" />
          )}
          <span>{toast.msg}</span>
        </div>
      )}

      {/* =====================================================================
          HEADER STICKY ALA SHOPEE
         ===================================================================== */}
      <header className="sticky top-0 z-40 bg-gradient-to-r from-[#EE4D2D] via-[#F25932] to-[#FF6633] text-white shadow-md">
        {/* Top Utility Strip (Desktop) */}
        <div className="hidden sm:block border-b border-white/15 bg-black/5">
          <div className="max-w-7xl mx-auto px-4 py-1 flex items-center justify-between text-[11px] font-semibold text-white/90">
            <div className="flex items-center gap-3">
              <span className="flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5" />
                SUKO Official Online Catalog • 100% Original
              </span>
              <span className="opacity-50">|</span>
              <span>Status Ready &amp; Foto Diperbarui Real-Time</span>
            </div>
            <a
              href={buildWaUrl("Halo Kak, saya mau tanya katalog SUKO Online.")}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 hover:underline font-bold"
            >
              <MessageCircle className="w-3.5 h-3.5" />
              Admin WhatsApp: {WA_PHONE_DISPLAY}
            </a>
          </div>
        </div>

        {/* Main Search & Cart Bar */}
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2.5 sm:py-3 flex items-center gap-2.5 sm:gap-4">
          <button
            type="button"
            onClick={() => {
              setSearchInput("");
              setSearchQuery("");
              applyStripFilter(0);
            }}
            className="flex items-center gap-2 shrink-0 cursor-pointer"
          >
            <div className="bg-white rounded-xl px-2.5 py-1 shadow-xs flex items-center gap-1.5">
              <img src="/suko-logo.png" alt="SUKO" className="h-6 sm:h-7 object-contain" />
              <span className="hidden md:inline text-[11px] font-black text-[#EE4D2D] tracking-tight">
                SHOP
              </span>
            </div>
          </button>

          {/* Search Input ala Shopee */}
          <div className="flex-1 relative">
            <div className="flex items-center bg-white rounded-xl p-1 shadow-xs">
              <input
                type="text"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Cari kaos, kemeja, celana, jaket, anak..."
                className="flex-1 px-3 py-1.5 text-xs sm:text-sm text-slate-800 placeholder:text-slate-400 focus:outline-none bg-transparent min-w-0"
              />
              {searchInput && (
                <button
                  type="button"
                  onClick={() => setSearchInput("")}
                  className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setSearchQuery(searchInput.trim());
                  setPage(1);
                }}
                className="px-3.5 sm:px-5 py-1.5 rounded-lg bg-[#EE4D2D] hover:bg-[#D73E20] text-white flex items-center justify-center transition-colors cursor-pointer"
                aria-label="Cari produk"
              >
                <Search className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Cart Button */}
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="relative p-2.5 rounded-xl bg-white/15 hover:bg-white/25 transition-colors cursor-pointer shrink-0"
            aria-label="Buka Keranjang Belanja"
          >
            <ShoppingCart className="w-5 h-5 sm:w-6 sm:h-6 text-white" />
            {totalCartItems > 0 && (
              <span className="absolute -top-1 -right-1 min-w-[20px] h-5 px-1 rounded-full bg-white text-[#EE4D2D] border-2 border-[#EE4D2D] text-[10px] font-black flex items-center justify-center tabular-nums">
                {totalCartItems}
              </span>
            )}
          </button>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-2.5 sm:px-4 pt-3 sm:pt-4 flex flex-col gap-3.5 sm:gap-4">
        {/* =====================================================================
            HERO BANNER PROMO ALA SHOPEE
           ===================================================================== */}
        {!searchQuery && page === 1 && (
          <section className="grid grid-cols-1 lg:grid-cols-3 gap-2.5 sm:gap-3">
            <div className="lg:col-span-2 rounded-2xl bg-gradient-to-br from-[#EE4D2D] via-[#F25A34] to-[#FF8A3D] text-white p-5 sm:p-6 shadow-xs relative overflow-hidden flex flex-col justify-between min-h-[156px]">
              <div className="absolute -right-10 -bottom-10 w-44 h-44 rounded-full bg-white/10 pointer-events-none" />
              <div className="absolute right-12 top-3 w-20 h-20 rounded-full bg-amber-300/15 pointer-events-none" />
              <div className="relative z-10">
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-white/20 backdrop-blur-xs text-[10px] font-black uppercase tracking-wider">
                  <Sparkles className="w-3 h-3 text-amber-200" />
                  Katalog Online Resmi • Cek Ready Real-Time
                </span>
                <h1 className="text-xl sm:text-2xl font-black tracking-tight mt-2.5 leading-tight">
                  Belanja Koleksi SUKO Jadi Lebih Cepat &amp; Praktis!
                </h1>
                <p className="text-xs sm:text-sm text-white/90 mt-1 max-w-xl">
                  Klik produk untuk cek status <strong className="text-emerald-200">READY</strong> &amp; foto terbaru secara otomatis, masukkan ke keranjang, lalu checkout langsung via WhatsApp!
                </p>
              </div>
              <div className="relative z-10 flex flex-wrap items-center gap-2 mt-4">
                <button
                  type="button"
                  onClick={() => applyStripFilter(1)}
                  className="px-4 py-2 rounded-xl bg-white text-[#EE4D2D] font-black text-xs shadow-xs hover:bg-amber-50 flex items-center gap-1.5 cursor-pointer"
                >
                  <Flame className="w-3.5 h-3.5" />
                  Lihat Promo Flash Sale
                </button>
                <a
                  href={buildWaUrl("Halo Kak, saya mau dibantu pilihkan produk SUKO yang ready hari ini.")}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-black text-xs shadow-xs flex items-center gap-1.5"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  Chat WA {WA_PHONE_DISPLAY}
                </a>
              </div>
            </div>

            <div className="hidden lg:flex flex-col gap-3">
              <button
                type="button"
                onClick={() => {
                  setOnlyReady(true);
                  setPage(1);
                }}
                className="flex-1 rounded-2xl bg-gradient-to-r from-emerald-600 to-teal-600 text-white p-4 text-left flex flex-col justify-between hover:brightness-105 transition-all cursor-pointer shadow-xs"
              >
                <span className="text-[10px] font-black uppercase tracking-wider bg-white/20 px-2 py-0.5 rounded-full w-fit">
                  ● READY STOCK
                </span>
                <div>
                  <p className="font-black text-base">Filter Barang READY Saja</p>
                  <p className="text-[11px] text-emerald-100 mt-0.5">
                    Langsung tampilkan koleksi yang siap kirim hari ini
                  </p>
                </div>
              </button>
              <button
                type="button"
                onClick={() => setCartOpen(true)}
                className="flex-1 rounded-2xl bg-gradient-to-r from-slate-900 to-slate-800 text-white p-4 text-left flex flex-col justify-between hover:brightness-110 transition-all cursor-pointer shadow-xs"
              >
                <span className="text-[10px] font-black uppercase tracking-wider bg-amber-400/20 text-amber-300 px-2 py-0.5 rounded-full w-fit">
                  🛒 KERANJANG BELANJA
                </span>
                <div>
                  <p className="font-black text-base">
                    {totalCartItems > 0
                      ? `${totalCartItems} Item • ${formatRupiah(totalCartPrice)}`
                      : "Keranjang Siap Dipakai"}
                  </p>
                  <p className="text-[11px] text-slate-300 mt-0.5">
                    Checkout praktis langsung ke WhatsApp Admin
                  </p>
                </div>
              </button>
            </div>
          </section>
        )}

        {/* =====================================================================
            STRIP KATEGORI IKONIK ALA SHOPEE
           ===================================================================== */}
        <section className="bg-white rounded-2xl p-3 sm:p-4 shadow-2xs border border-slate-200/70">
          <div className="flex items-center justify-between mb-2.5">
            <h2 className="text-xs font-black uppercase tracking-wider text-slate-500">
              Kategori Pilihan
            </h2>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setBrandFilter("SUKO");
                  setPage(1);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
                  brandFilter === "SUKO"
                    ? "bg-[#EE4D2D] text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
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
                className={`px-2.5 py-1 rounded-lg text-[11px] font-black cursor-pointer transition-colors ${
                  brandFilter === "ALL"
                    ? "bg-slate-900 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                }`}
              >
                Semua Koleksi
              </button>
            </div>
          </div>

          <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
            {CATEGORY_STRIP.map((c, idx) => {
              const active = activeStripIdx === idx;
              return (
                <button
                  key={c.label}
                  type="button"
                  onClick={() => applyStripFilter(idx)}
                  className={`flex flex-col items-center justify-center min-w-[74px] sm:min-w-[86px] py-2 px-2 rounded-xl border transition-all shrink-0 cursor-pointer ${
                    active
                      ? "bg-[#FFF5F2] border-[#EE4D2D] text-[#EE4D2D] shadow-2xs"
                      : "bg-slate-50/70 border-slate-200/70 text-slate-700 hover:bg-white hover:border-slate-300"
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
            FLASH SALE / PROMO SPESIAL SHELF ALA SHOPEE
           ===================================================================== */}
        {flashSale.length > 0 && !searchQuery && page === 1 && !onlyPromo && (
          <section className="bg-white rounded-2xl p-3.5 sm:p-4 shadow-2xs border border-slate-200/70">
            <div className="flex items-center justify-between mb-3">
              <div className="flex items-center gap-2">
                <span className="text-base sm:text-lg font-black italic tracking-tight text-[#EE4D2D] flex items-center gap-1">
                  <Flame className="w-5 h-5 fill-[#EE4D2D]" />
                  FLASH SALE
                </span>
                <span className="px-2 py-0.5 rounded-md bg-rose-50 border border-rose-200 text-rose-600 text-[10px] font-black">
                  PROMO HARI INI
                </span>
              </div>
              <button
                type="button"
                onClick={() => applyStripFilter(1)}
                className="text-xs font-extrabold text-[#EE4D2D] hover:underline flex items-center gap-0.5 cursor-pointer"
              >
                Lihat Semua <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex gap-2.5 overflow-x-auto pb-1.5">
              {flashSale.map((item) => (
                <button
                  key={`fs-${item.key}`}
                  type="button"
                  onClick={() => openProductDetail(item)}
                  className="w-[144px] sm:w-[168px] shrink-0 text-left rounded-xl border border-slate-200/80 bg-white hover:border-[#EE4D2D] hover:shadow-md transition-all overflow-hidden flex flex-col cursor-pointer group"
                >
                  <div className="relative aspect-[4/5] w-full bg-slate-100 overflow-hidden">
                    <ShopImage src={item.imageUrl} alt={item.title} sku={item.sku} article={item.article} />
                    <span className="absolute top-1.5 right-1.5 px-1.5 py-0.5 rounded-md bg-[#FFEE00] text-[#EE4D2D] font-black text-[10px] shadow-xs">
                      -{item.discountPct}%
                    </span>
                    <span
                      className={`absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded-md font-black text-[9px] uppercase tracking-wider shadow-xs ${
                        item.isReady ? "bg-emerald-500 text-white" : "bg-rose-600 text-white"
                      }`}
                    >
                      {item.isReady ? "READY" : "OUT OF STOCK"}
                    </span>
                  </div>
                  <div className="p-2 flex flex-col gap-1">
                    <p className="text-[11px] font-bold text-slate-800 line-clamp-1 group-hover:text-[#EE4D2D]">
                      {item.title}
                    </p>
                    <p className="text-sm font-black text-[#EE4D2D] tabular-nums">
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
            SORT & FILTER BAR ALA SHOPEE
           ===================================================================== */}
        <section className="bg-[#EDEDED]/90 rounded-xl px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="hidden sm:inline-flex items-center gap-1 text-slate-500 font-bold mr-1">
              <ArrowUpDown className="w-3.5 h-3.5" />
              Urutkan:
            </span>
            {(
              [
                { k: "RECOMMENDED", label: "Rekomendasi" },
                { k: "DISCOUNT", label: "Diskon Terbesar" },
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
                className={`px-3 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                  sort === opt.k
                    ? "bg-[#EE4D2D] text-white shadow-2xs"
                    : "bg-white text-slate-700 hover:bg-slate-50"
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => {
                setOnlyReady((v) => !v);
                setPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg font-extrabold border flex items-center gap-1.5 cursor-pointer transition-colors ${
                onlyReady
                  ? "bg-emerald-600 text-white border-emerald-600"
                  : "bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50"
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              Hanya Ready
            </button>
            {meta && (
              <span className="hidden md:inline text-[11px] font-bold text-slate-500">
                {Number(meta.total || 0).toLocaleString("id-ID")} produk
              </span>
            )}
          </div>
        </section>

        {/* =====================================================================
            GRID PRODUK UTAMA ALA SHOPEE (2 KOLOM HP / 4-5 KOLOM DESKTOP)
           ===================================================================== */}
        {loading ? (
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-3">
            {Array.from({ length: 10 }).map((_, idx) => (
              <div key={idx} className="bg-white rounded-xl border border-slate-200/70 overflow-hidden animate-pulse">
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
          <div className="bg-white rounded-2xl border border-slate-200 p-12 text-center flex flex-col items-center gap-2.5">
            <Package className="w-10 h-10 text-slate-300" />
            <p className="text-sm font-black text-slate-700">Produk tidak ditemukan</p>
            <p className="text-xs text-slate-500">
              Coba kata kunci lain atau ubah filter kategori di atas.
            </p>
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setSearchQuery("");
                setOnlyReady(false);
                applyStripFilter(0);
              }}
              className="mt-1 px-4 py-2 rounded-xl bg-[#EE4D2D] text-white text-xs font-black cursor-pointer"
            >
              Reset Semua Filter
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-2.5 sm:gap-3">
              {items.map((item) => (
                <div
                  key={item.key}
                  onClick={() => openProductDetail(item)}
                  className="bg-white rounded-xl border border-slate-200/80 hover:border-[#EE4D2D] hover:-translate-y-0.5 hover:shadow-md transition-all overflow-hidden flex flex-col cursor-pointer group"
                >
                  {/* Foto Produk + Status Ready (Hijau) / Out of Stock (Merah) */}
                  <div className="relative aspect-[4/5] w-full bg-slate-100 overflow-hidden">
                    <ShopImage src={item.imageUrl} alt={item.title} sku={item.sku} article={item.article} />

                    {/* Status Ketersediaan (TANPA ANGKA STOK) */}
                    <span
                      className={`absolute top-2 left-2 px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider shadow-xs flex items-center gap-1 ${
                        item.isReady
                          ? "bg-emerald-500 text-white"
                          : "bg-rose-600 text-white"
                      }`}
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-white" />
                      {item.isReady ? "READY" : "OUT OF STOCK"}
                    </span>

                    {/* Diskon Badge ala Shopee */}
                    {item.discountPct > 0 && (
                      <span className="absolute top-2 right-2 px-1.5 py-0.5 rounded-md bg-[#FFEE00] text-[#EE4D2D] font-black text-[10px] shadow-xs">
                        -{item.discountPct}%
                      </span>
                    )}

                    {/* Dim overlay tipis jika Out of Stock */}
                    {!item.isReady && (
                      <div className="absolute inset-0 bg-slate-900/20 pointer-events-none" />
                    )}
                  </div>

                  {/* Info Produk */}
                  <div className="p-2.5 flex-1 flex flex-col justify-between gap-2">
                    <div>
                      <div className="flex items-center gap-1 mb-1">
                        <span className="px-1.5 py-0.2 rounded bg-slate-900 text-white text-[9px] font-black">
                          {item.subBrand || "SUKO"}
                        </span>
                        {item.promoLabel && (
                          <span className="px-1.5 py-0.2 rounded border border-[#EE4D2D] text-[#EE4D2D] text-[9px] font-black truncate max-w-[110px]">
                            {item.promoLabel}
                          </span>
                        )}
                      </div>
                      <h3 className="text-xs font-bold text-slate-800 line-clamp-2 leading-snug group-hover:text-[#EE4D2D]">
                        {item.title}
                      </h3>
                    </div>

                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-baseline gap-1.5 flex-wrap">
                        <span className="text-sm sm:text-[15px] font-black text-[#EE4D2D] tabular-nums">
                          {formatRupiah(item.effectivePrice)}
                        </span>
                        {item.hargaPromo && item.hargaPromo < item.hargaNormal && (
                          <span className="text-[10px] text-slate-400 line-through tabular-nums">
                            {formatRupiah(item.hargaNormal)}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-1 text-[10px]">
                        <span
                          className={`font-black flex items-center gap-1 ${
                            item.isReady ? "text-emerald-600" : "text-rose-600"
                          }`}
                        >
                          {item.isReady ? (
                            <>
                              <CheckCircle2 className="w-3 h-3" /> Ready Stock
                            </>
                          ) : (
                            <>
                              <XCircle className="w-3 h-3" /> Out of Stock
                            </>
                          )}
                        </span>
                        <span className="text-slate-400 font-semibold">
                          {item.colors.length > 0 ? `${item.colors.length} warna` : "Cek Varian"}
                        </span>
                      </div>

                      {/* Tombol Tambah Produk / Pilih Varian */}
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openProductDetail(item);
                        }}
                        className={`w-full py-1.5 rounded-lg text-[11px] font-black flex items-center justify-center gap-1 transition-colors cursor-pointer ${
                          item.isReady
                            ? "bg-[#FFF5F2] hover:bg-[#EE4D2D] text-[#EE4D2D] hover:text-white border border-[#EE4D2D]/30"
                            : "bg-rose-50 text-rose-600 border border-rose-200 hover:bg-rose-100"
                        }`}
                      >
                        <ShoppingCart className="w-3.5 h-3.5" />
                        {item.isReady ? "+ Keranjang" : "Cek Ulang Live"}
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {/* Pagination ala Shopee */}
            {meta && meta.totalPages > 1 && (
              <div className="flex items-center justify-center gap-2 pt-3 pb-4">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => {
                    setPage((p) => Math.max(1, p - 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer flex items-center gap-1"
                >
                  <ChevronLeft className="w-4 h-4" /> Sebelumnya
                </button>
                <span className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-black text-slate-700 tabular-nums">
                  Hal {page} / {meta.totalPages}
                </span>
                <button
                  type="button"
                  disabled={page >= meta.totalPages}
                  onClick={() => {
                    setPage((p) => Math.min(meta.totalPages, p + 1));
                    window.scrollTo({ top: 0, behavior: "smooth" });
                  }}
                  className="px-3.5 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-700 disabled:opacity-40 cursor-pointer flex items-center gap-1"
                >
                  Selanjutnya <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </>
        )}
      </main>

      {/* =====================================================================
          STICKY BOTTOM BAR REDIRECT WHATSAPP (085771123000) & KERANJANG
         ===================================================================== */}
      <div className="fixed bottom-0 inset-x-0 z-40 bg-white border-t border-slate-200 shadow-[0_-4px_20px_rgba(15,23,42,0.08)]">
        <div className="max-w-7xl mx-auto px-3 sm:px-4 py-2.5 flex items-center gap-2.5">
          <a
            href={buildWaUrl("Halo Kak, saya ingin bertanya mengenai produk di Katalog Online SUKO.")}
            target="_blank"
            rel="noopener noreferrer"
            className="flex-1 sm:flex-none sm:px-5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xs transition-colors"
          >
            <MessageCircle className="w-4 h-4 shrink-0" />
            <span>Chat WA ({WA_PHONE_DISPLAY})</span>
          </a>

          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="flex-1 py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#EE4D2D] to-[#FF6633] hover:brightness-105 text-white font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-xs transition-all cursor-pointer"
          >
            <ShoppingCart className="w-4 h-4 shrink-0" />
            <span>
              Keranjang{totalCartItems > 0 ? ` (${totalCartItems}) • ${formatRupiah(totalCartPrice)}` : " Belanja"}
            </span>
          </button>
        </div>
      </div>

      {/* =====================================================================
          PRODUCT DETAIL MODAL ALA SHOPEE + AUTO LIVE-SYNC STOK & GAMBAR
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
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between gap-2 bg-white shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <span className="px-2 py-0.5 rounded-md bg-slate-900 text-white text-[10px] font-black">
                  {activeProduct.article}
                </span>
                {liveSyncing ? (
                  <span className="text-[11px] font-bold text-indigo-600 flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Memperbarui status &amp; foto terbaru...
                  </span>
                ) : liveSyncDone ? (
                  <span className="text-[11px] font-extrabold text-emerald-600 flex items-center gap-1">
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    Status &amp; Foto Terverifikasi Live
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
                className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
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
                    className={`absolute top-3 left-3 px-3 py-1 rounded-lg text-xs font-black uppercase tracking-wider shadow-md flex items-center gap-1.5 ${
                      (selectedVariant ? selectedVariant.isReady : activeProduct.isReady)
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
                        className="absolute left-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center cursor-pointer"
                      >
                        <ChevronLeft className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setActivePhotoIdx((i) => (i + 1) % activePhotos.length)}
                        className="absolute right-2 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-black/45 hover:bg-black/65 text-white flex items-center justify-center cursor-pointer"
                      >
                        <ChevronRight className="w-4 h-4" />
                      </button>
                      <span className="absolute bottom-2.5 right-2.5 px-2 py-0.5 rounded-full bg-black/60 text-white text-[10px] font-bold">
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
                        className={`w-14 h-16 rounded-lg overflow-hidden border-2 shrink-0 cursor-pointer ${
                          activePhotoIdx === idx ? "border-[#EE4D2D]" : "border-slate-200 opacity-70"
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

                  {/* Box Harga ala Shopee */}
                  <div className="mt-3 p-3.5 rounded-2xl bg-[#FAFAFA] border border-slate-200/80 flex flex-wrap items-baseline gap-2.5">
                    <span className="text-2xl sm:text-3xl font-black text-[#EE4D2D] tabular-nums">
                      {formatRupiah(selectedVariant?.effectivePrice || activeProduct.effectivePrice)}
                    </span>
                    {(selectedVariant?.hargaPromo || activeProduct.hargaPromo) &&
                      (selectedVariant?.hargaNormal || activeProduct.hargaNormal) >
                        (selectedVariant?.effectivePrice || activeProduct.effectivePrice) && (
                        <>
                          <span className="text-sm text-slate-400 line-through tabular-nums">
                            {formatRupiah(selectedVariant?.hargaNormal || activeProduct.hargaNormal)}
                          </span>
                          <span className="px-2 py-0.5 rounded-md bg-[#EE4D2D] text-white text-[10px] font-black">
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
                    <Loader2 className="w-4 h-4 animate-spin text-[#EE4D2D]" />
                    Memuat pilihan warna &amp; ukuran...
                  </div>
                ) : (
                  <>
                    {/* Pemilih Warna */}
                    <div>
                      <p className="text-xs font-black text-slate-700 mb-2">
                        Pilih Warna:{" "}
                        <span className="text-[#EE4D2D]">{selectedColor || "-"}</span>
                      </p>
                      <div className="flex flex-wrap gap-2">
                        {activeProduct.colors.map((col) => {
                          const colHasReady = activeProduct.variants.some(
                            (v) => v.color === col && v.isReady
                          );
                          const isSelected = selectedColor === col;
                          return (
                            <button
                              key={col}
                              type="button"
                              onClick={() => handleSelectColor(col)}
                              className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition-all flex items-center gap-1.5 cursor-pointer ${
                                isSelected
                                  ? "bg-[#FFF5F2] border-[#EE4D2D] text-[#EE4D2D] ring-2 ring-[#EE4D2D]/20"
                                  : colHasReady
                                  ? "bg-white border-slate-200 text-slate-700 hover:border-slate-400"
                                  : "bg-rose-50/50 border-rose-200 text-rose-500"
                              }`}
                            >
                              <span
                                className={`w-2 h-2 rounded-full ${
                                  colHasReady ? "bg-emerald-500" : "bg-rose-500"
                                }`}
                              />
                              <span>{col}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    {/* Pemilih Ukuran (Hijau = Ready, Merah = Out of Stock) */}
                    <div>
                      <div className="flex items-center justify-between mb-2">
                        <p className="text-xs font-black text-slate-700">
                          Pilih Ukuran:{" "}
                          <span className="text-[#EE4D2D]">{selectedSize || "-"}</span>
                        </p>
                        <div className="flex items-center gap-2.5 text-[10px] font-bold">
                          <span className="text-emerald-600 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" /> Ready
                          </span>
                          <span className="text-rose-600 flex items-center gap-1">
                            <span className="w-2 h-2 rounded-full bg-rose-500" /> Out of Stock
                          </span>
                        </div>
                      </div>
                      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
                        {sizesForSelectedColor.map((v) => {
                          const isSelected = selectedSize === v.size;
                          return (
                            <button
                              key={v.sku}
                              type="button"
                              onClick={() => setSelectedSize(v.size)}
                              className={`py-2 px-2 rounded-xl border text-center transition-all cursor-pointer flex flex-col items-center justify-center ${
                                isSelected
                                  ? v.isReady
                                    ? "bg-emerald-600 border-emerald-600 text-white shadow-xs"
                                    : "bg-rose-600 border-rose-600 text-white shadow-xs"
                                  : v.isReady
                                  ? "bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:border-emerald-500"
                                  : "bg-rose-50/70 border-rose-200 text-rose-500"
                              }`}
                            >
                              <span className={`text-xs font-black ${!v.isReady ? "line-through" : ""}`}>
                                {v.size}
                              </span>
                              <span
                                className={`text-[9px] font-extrabold mt-0.5 ${
                                  isSelected
                                    ? "text-white/90"
                                    : v.isReady
                                    ? "text-emerald-600"
                                    : "text-rose-600"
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
                      <div className="flex items-center border border-slate-200 rounded-xl overflow-hidden bg-white">
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                          className="w-9 h-9 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                        >
                          <Minus className="w-3.5 h-3.5" />
                        </button>
                        <span className="w-10 text-center text-sm font-black tabular-nums">
                          {detailQty}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDetailQty((q) => Math.min(20, q + 1))}
                          className="w-9 h-9 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Bottom Action Bar di Modal Detail (Chat WA + Keranjang + Beli Sekarang) */}
            <div className="p-3.5 sm:px-6 border-t border-slate-200 bg-white flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleChatProductWa}
                className="px-3.5 sm:px-4 py-3 rounded-xl bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 font-black text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title={`Chat Admin WA ${WA_PHONE_DISPLAY}`}
              >
                <MessageCircle className="w-4 h-4" />
                <span className="hidden sm:inline">Chat WA</span>
              </button>

              <button
                type="button"
                disabled={!selectedVariant?.isReady || detailLoading}
                onClick={() => addToCart(false)}
                className="flex-1 py-3 px-3 rounded-xl bg-[#FFF5F2] hover:bg-[#FFE8E0] border border-[#EE4D2D] text-[#EE4D2D] font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer transition-colors"
              >
                <ShoppingCart className="w-4 h-4" />
                + Keranjang
              </button>

              <button
                type="button"
                disabled={!selectedVariant?.isReady || detailLoading}
                onClick={() => addToCart(true)}
                className="flex-1 py-3 px-3 rounded-xl bg-[#EE4D2D] hover:bg-[#D73E20] text-white font-black text-xs sm:text-sm flex items-center justify-center gap-1.5 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer shadow-xs transition-colors"
              >
                <Tag className="w-4 h-4" />
                Beli Sekarang
              </button>
            </div>
          </div>
        </div>
      )}

      {/* =====================================================================
          CART DRAWER (KERANJANG BELANJA + CHECKOUT KE WHATSAPP 085771123000)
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
            <div className="px-4 py-3.5 border-b border-slate-200 flex items-center justify-between bg-[#EE4D2D] text-white">
              <div className="flex items-center gap-2">
                <ShoppingCart className="w-5 h-5" />
                <h2 className="font-black text-sm sm:text-base">
                  Keranjang Belanja ({totalCartItems})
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

            <div className="flex-1 overflow-y-auto p-4 flex flex-col gap-3">
              {cart.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center py-14 gap-2.5">
                  <div className="w-16 h-16 rounded-full bg-slate-100 text-slate-300 flex items-center justify-center">
                    <ShoppingCart className="w-8 h-8" />
                  </div>
                  <p className="font-black text-slate-700 text-sm">Keranjang masih kosong</p>
                  <p className="text-xs text-slate-500 max-w-xs">
                    Klik produk yang kamu suka, pilih warna &amp; ukuran yang <strong className="text-emerald-600">READY</strong>, lalu tekan <strong>+ Keranjang</strong>!
                  </p>
                </div>
              ) : (
                <>
                  {cart.map((c) => (
                    <div
                      key={c.sku}
                      className="flex gap-3 p-3 rounded-2xl border border-slate-200 bg-slate-50/50"
                    >
                      <div className="w-16 h-20 rounded-xl overflow-hidden bg-slate-100 border border-slate-200 shrink-0">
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
                        </div>

                        <div className="flex items-center justify-between mt-2">
                          <span className="text-sm font-black text-[#EE4D2D] tabular-nums">
                            {formatRupiah(c.price * c.qty)}
                          </span>
                          <div className="flex items-center border border-slate-200 rounded-lg bg-white overflow-hidden">
                            <button
                              type="button"
                              onClick={() => updateCartQty(c.sku, -1)}
                              className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="w-7 text-center text-xs font-black tabular-nums">
                              {c.qty}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateCartQty(c.sku, 1)}
                              className="w-7 h-7 flex items-center justify-center text-slate-600 hover:bg-slate-100 cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ))}

                  {/* Form Opsional Pemesan */}
                  <div className="mt-2 pt-3 border-t border-slate-200 flex flex-col gap-2.5">
                    <div>
                      <label className="block text-[11px] font-black text-slate-600 mb-1">
                        Nama Pemesan (Opsional)
                      </label>
                      <input
                        type="text"
                        value={customerName}
                        onChange={(e) => setCustomerName(e.target.value)}
                        placeholder="Masukkan nama kamu..."
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] font-black text-slate-600 mb-1">
                        Catatan Pengiriman / Ambil di Toko (Opsional)
                      </label>
                      <input
                        type="text"
                        value={customerNote}
                        onChange={(e) => setCustomerNote(e.target.value)}
                        placeholder="Misal: Ambil di toko hari ini / kirim gosend..."
                        className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#EE4D2D]"
                      />
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Footer Checkout WhatsApp */}
            <div className="p-4 border-t border-slate-200 bg-white flex flex-col gap-2.5">
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-500">
                  Total ({totalCartItems} pcs)
                </span>
                <span className="text-lg font-black text-[#EE4D2D] tabular-nums">
                  {formatRupiah(totalCartPrice)}
                </span>
              </div>

              <button
                type="button"
                onClick={handleCheckoutWhatsApp}
                className="w-full py-3.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-black text-sm flex items-center justify-center gap-2 shadow-md transition-colors cursor-pointer"
              >
                <MessageCircle className="w-5 h-5" />
                {cart.length > 0
                  ? `Checkout via WhatsApp (${WA_PHONE_DISPLAY})`
                  : `Chat Admin WhatsApp (${WA_PHONE_DISPLAY})`}
              </button>

              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => setCart([])}
                  className="text-[11px] font-bold text-slate-400 hover:text-rose-600 py-1 cursor-pointer"
                >
                  Kosongkan Keranjang
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
