# -*- coding: utf-8 -*-
"""
suko_auto_share.py — v2 DAILY 50-PRODUCT SHARE PLANNER & LIVE PRICE/STOCK/IMAGE VERIFIER
========================================================================================
Arsitektur Anti-Salah-Harga, Anti-Stok-Kosong, Anti-Foto-Beda-Warna, & Anti-Salah-Kategori:
1. RENCANA SHARE 1 HARI TERUKUR (Default 50 Produk / Hari):
   - Menyusun daftar 50 produk SUKO terbaik untuk 1 hari penuh secara proporsional lintas
     11 kategori garmen ritel yang presisi:
       1) SUKO Men • T-Shirt & Polo Kasual (8)
       2) SUKO Men • Kemeja Casual, Flannel & Resort (5)
       3) SUKO Ladies • T-Shirt, Knit & Blouse (8)
       4) SUKO Ladies • Dress, Rok & Skort (4)
       5) SUKO Casual • Celana Chino, Jeans & Pants (6)
       6) SUKO Casual • Cardigan, Hoodie & Jaket Outer (4)
       7) SUKO Workwear • Koleksi Kerja Smart-Casual (4)
       8) SUKO GO • Sports & Activewear (4)
       9) SUKO Kids • Boys & Girls (3)
      10) SUKO Sleepwear • Piyama & Baju Tidur (2)
      11) SUKO Innerwear, Footwear & Lifestyle (2 — label & kata-kata spesifik per jenis barang!)
   - ATURAN KERAS ANTI-SALAH-KAMAR: T-Shirt / Kaos / Polo / Kemeja / Celana biasa HARAM masuk
     kategori Essential/Innerwear! Deteksi kode artikel SUKO (`T1M...` = Pria, `T1L...`/`T4W...` = Wanita)
     menjamin kaos pria tidak pernah nyasar ke koleksi wanita.
2. VERIFIKASI HARGA & STOK LIVE KE SERVER KASIR + PEMBERSIH PROMO KADALUARSA:
   - Saat Plan 50 Produk disusun maupun saat klik "Sinkron Ulang Plan", sistem menembak server
     kasir (`checkItemDetail` + `checkItemStock` + `checkItemPromotion` akun SUKO) secara paralel.
   - Tepat sebelum tiap produk dikirim ke grup WA (`Pre-Send Live Gate`), harga & stok dicek ulang
     secara live (~0.8 dtk) agar 0% harga basi dan 0% barang habis terkirim!
3. SINKRONISASI GAMBAR KETAT SESUAI WARNA YANG READY:
   - Foto utama WAJIB milik warna yang benar-benar READY (`stok > 0`), diutamakan dari galeri HD
     resmi `https://suko.id/` (0% foto SKU warna lain, 0% logo abu-abu, 0% URL 404).
4. PEMBERSIH JUDUL POS 30-KARAKTER & COPYWRITING SPESIFIK PER JENIS GARMEN:
   - Mengambil judul lengkap resmi dari `suko.id` bila tersedia, atau mengekspansi kata terpotong POS
     (`Extra Broadc` -> `Extra Broadcloth`, `Soft Tou` -> `Soft Touch`, `(pinggang` -> bersih, dll.).
========================================================================================
"""

from __future__ import annotations

import concurrent.futures
import json
import random
import re
import time
import urllib.parse
from datetime import datetime, timedelta, timezone
from typing import Any, Callable, Dict, List, Optional, Tuple

from storehub_live_engine import (
    _extract_item_price,
    _extract_item_stock,
    _extract_skus_from_image_url,
    _http_get_text,
    _is_junk_image_url,
    _norm_color_key,
    _parse_suko_id_product_galleries,
    _verify_image_not_grey_logo,
    classify_mds_promotion_rows,
    get_storehub_cookie,
    is_valid_article_code,
    match_matrix_qty,
    parse_retail_price,
    query_detail,
    query_promotion_checked,
    query_stock_matrix,
    resolve_action_hashes,
    turso_pipeline,
    utc_iso_now,
)
from suko_product_knowledge import detect_fabric_tech_badge

AUTO_SHARE_STATE_PATH = "config/wa-auto-share-state.json"
DAILY_PLAN_STORAGE_PATH = "config/wa-daily-share-plan.json"
DEFAULT_DAILY_TARGET = 15

# 11 Kategori Proporsional untuk Plan 1 Hari (Total Bobot = 50 Produk)
AUTO_SHARE_CATEGORIES: List[Dict[str, Any]] = [
    {"id": "MEN_TSHIRT_POLO", "label": "SUKO Men • T-Shirt & Polo Kasual", "short": "SUKO Men Casual", "quota50": 8},
    {"id": "LADIES_ATASAN", "label": "SUKO Ladies • T-Shirt, Knit & Blouse", "short": "SUKO Ladies", "quota50": 8},
    {"id": "CELANA_BAWAHAN", "label": "SUKO Casual • Celana Chino, Jeans & Pants", "short": "SUKO Pants & Denim", "quota50": 6},
    {"id": "MEN_SHIRT", "label": "SUKO Men • Kemeja Casual, Flannel & Linen", "short": "SUKO Men Shirt", "quota50": 5},
    {"id": "LADIES_DRESS_ROK", "label": "SUKO Ladies • Dress, Rok & Skort", "short": "SUKO Dress & Skirt", "quota50": 4},
    {"id": "JAKET_OUTER", "label": "SUKO Casual • Cardigan, Hoodie & Outer", "short": "SUKO Outerwear", "quota50": 4},
    {"id": "WORKWEAR", "label": "SUKO Workwear • Koleksi Kerja Smart-Casual", "short": "SUKO Workwear", "quota50": 4},
    {"id": "SUKO_GO", "label": "SUKO GO • Sports & Activewear", "short": "SUKO GO Sports", "quota50": 4},
    {"id": "KIDS", "label": "SUKO Kids • Koleksi Anak Boys & Girls", "short": "SUKO Kids", "quota50": 3},
    {"id": "SLEEPWEAR", "label": "SUKO Sleepwear • Piyama & Baju Santai Rumah", "short": "SUKO Sleepwear", "quota50": 2},
    {"id": "LIFESTYLE_INNER", "label": "SUKO Lifestyle • Footwear, Tas, Home & Innerwear", "short": "SUKO Lifestyle", "quota50": 2},
]

SHARE_MODES = ["PROMO", "NEW_ARRIVAL", "NORMAL"]

# Pola Gender Kode Artikel SUKO:
# Contoh Pria   : T1M2546J2, S2M5B4H2, P1M835A1, B1M..., J1M...
# Contoh Wanita : T1L2936J3, T4W115G1, D1L..., K1L..., A1L...
SUKO_ART_MEN_RE = re.compile(r"^[A-Z]\dM[A-Z0-9]", re.I)
SUKO_ART_LADIES_RE = re.compile(r"^[A-Z]\d[LW][A-Z0-9]", re.I)

LADIES_DESC_RE = re.compile(
    r"\b(LADIES|FEMALE|WOMAN|WOMEN|WANITA|BLOUSE|BLUS|PEPLUM|CROP|KAMISOL|CAMISOLE|CIPUT|HIJAB|"
    r"DRESS|GAUN|ROK|SKIRT|SKORT|TUNIK|KULOT|CULOTTE|MIDI|FLARE|SATIN|ASYMMETRICAL|SQUARE\s+NECK|RUFFLE|BALLERINA|MULE)\b",
    re.I,
)
MEN_DESC_RE = re.compile(
    r"\b(MEN|MALE|PRIA|COWOK|KOKO|MANDARIN|HENLEY|WORK\s+SHIRT|CAMP\s+COLLAR|POCKET\s+TEE|BOXER)\b",
    re.I,
)

# Hanya garmen dalaman / kaos kaki sejati yang boleh menyandang label Innerwear / Essential!
TRUE_INNER_RE = re.compile(
    r"\b(INNER|INNERWEAR|DALAMAN|KAMISOL|CAMISOLE|CIPUT|PAKAIAN\s+DALAM|CELANA\s+DALAM|BOXER|BRIEF|UNDERWEAR|SINGLET)\b",
    re.I,
)
TRUE_SOCKS_RE = re.compile(r"\b(KAOS\s*KAKI|KAUS\s*KAKI|SOCK|SOCKS|ANKLE\s+SO)\b", re.I)
SHIRT_WOVEN_RE = re.compile(r"\b(KEMEJA|OXFORD|FLANNEL|FLANEL|BROADCLOTH|BROADC|SEERSUCKER|CHAMBRAY|SHIRT\s+MEN|LS\s+SHIRT|SS\s+SHIRT|RESORT\s+SHIRT)\b", re.I)
POLO_RE = re.compile(r"\b(POLO|PIQUE|TIPPING)\b", re.I)
OUTER_RE = re.compile(r"\b(JAKET|JACKET|CARDIGAN|KARDIGAN|HOODIE|SWEATER|SWEATSHIRT|PARKA|BOMBER|VARSITY|ROMPI|VEST|WINDBREAKER|FLEECE|SOUFFLE|POCKETABLE)\b", re.I)
BOTTOM_RE = re.compile(r"\b(CELANA|PANT|PANTS|JEANS|DENIM\s+LONG|CHINO|CHINOS|JOGGER|CARGO|BERMUDA|ANKLE|KULOT|CULOTTE|CORDUROY|TWILL\s+LONG|LEGGING)\b", re.I)
DRESS_SKIRT_RE = re.compile(r"\b(DRESS|GAUN|ROK|SKIRT|SKORT|TUNIK|JUMPSUIT)\b", re.I)
FOOTWEAR_RE = re.compile(r"\b(SEPATU|SANDAL|SNEAKER|SNEAKERS|SLIP[\-\s]?ON|SLIPPER|FLIP[\-\s]?FLOP|BALLERINA|MULE|LOAFER|SHOES)\b", re.I)
BAG_ACCS_RE = re.compile(r"\b(TAS\b|TOTE\s*BAG|SLING\s*BAG|BACKPACK|BAG\b|TOPI|CAP\b|HAT\b|BELT|SABUK|IKAT\s+PINGGANG|POUCH|DOMPET|KEYCHAIN|SCRUNCHIE)\b", re.I)
HOME_LIVING_RE = re.compile(r"\b(TUMBLER|THERMAL|VACUUM|TOWEL|HANDUK|CUSHION|BANTAL|PLACEMAT|PLUSH|BONEKA|MUG|HOME\s+LIVING)\b", re.I)

# Ekspansi kata-kata terpotong 30 karakter dari sistem POS / Power Query
POS_TRUNCATION_FIXES: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"\bEXTRA\s+BROADC\b", re.I), "Extra Broadcloth"),
    (re.compile(r"\bBROADC\b", re.I), "Broadcloth"),
    (re.compile(r"\bSOFT\s+TOU\b", re.I), "Soft Touch"),
    (re.compile(r"\bFULL\s+BUTT\b", re.I), "Full Button"),
    (re.compile(r"\bSLEEVELESS\s+TURTL\b", re.I), "Sleeveless Turtleneck"),
    (re.compile(r"\bTURTL\b", re.I), "Turtleneck"),
    (re.compile(r"\bSLEEVELES\b", re.I), "Sleeveless"),
    (re.compile(r"\bBERTEKSTURE?\b", re.I), "Bertekstur"),
    (re.compile(r"\bREGULE\b", re.I), "Reguler"),
    (re.compile(r"\bELASTI\b", re.I), "Elastis"),
    (re.compile(r"\bULTRA\s+STR\b", re.I), "Ultra Stretch"),
    (re.compile(r"\bHIGH\s+REC\b", re.I), "High Recovery"),
    (re.compile(r"\bKERAH\s+BU\b", re.I), "Kerah Bulat"),
    (re.compile(r"\bLENGAN\s+PE\b", re.I), "Lengan Pendek"),
    (re.compile(r"\bLENGAN\s+PA\b", re.I), "Lengan Panjang"),
    (re.compile(r"\bTANPA\s+L\b", re.I), "Tanpa Lengan"),
    (re.compile(r"\bANKLE\s+SO\b", re.I), "Ankle Socks"),
    (re.compile(r"\bANTI\s+B\b", re.I), "Anti-Bakteri"),
    (re.compile(r"\bBAS(?:IC|I)\b", re.I), "Basic"),
    (re.compile(r"\bWOVEN\s+TOP\b", re.I), ""),
    (re.compile(r"\bSHI$", re.I), ""),
]

COLOR_EMOJI_MAP: List[Tuple[str, str]] = [
    ("BLACK", "🖤"), ("HITAM", "🖤"), ("CHARCOAL", "🖤"),
    ("WHITE", "🤍"), ("PUTIH", "🤍"), ("OFF WHITE", "🤍"), ("CREAM", "🤍"), ("VANILLA", "🤍"), ("IVORY", "🤍"),
    ("NAVY", "💙"), ("BLUE", "💙"), ("BIRU", "💙"), ("DENIM", "💙"), ("SKY", "🩵"), ("LIGHT BLUE", "🩵"),
    ("PINK", "🩷"), ("ROSE", "🩷"), ("DUSTY PINK", "🩷"), ("CORAL", "🩷"), ("LILAC", "💜"), ("LAVENDER", "💜"), ("PURPLE", "💜"),
    ("GREEN", "💚"), ("HIJAU", "💚"), ("OLIVE", "🫒"), ("SAGE", "🌿"), ("MINT", "💚"),
    ("BROWN", "🤎"), ("COKLAT", "🤎"), ("KHAKI", "🤎"), ("BEIGE", "🤎"), ("SAND", "🤎"), ("TAUPE", "🤎"), ("MOCCA", "🤎"),
    ("RED", "❤️"), ("MERAH", "❤️"), ("MAROON", "❤️"), ("BURGUNDY", "🍷"),
    ("YELLOW", "💛"), ("KUNING", "💛"), ("MUSTARD", "💛"), ("ORANGE", "🧡"),
    ("GREY", "🩶"), ("GRAY", "🩶"), ("ABU", "🩶"),
]

COLOR_ID_LABEL: Dict[str, str] = {
    "BLACK": "Hitam",
    "WHITE": "Putih",
    "OFF WHITE": "Off White",
    "NAVY": "Navy",
    "NAVY BLUE": "Navy",
    "DARK NAVY": "Dark Navy",
    "BLUE": "Biru",
    "LIGHT BLUE": "Biru Muda",
    "DARK BLUE": "Biru Tua",
    "GREY": "Abu-abu",
    "LIGHT GREY": "Abu Muda",
    "DARK GREY": "Abu Tua",
    "MISTY GREY": "Misty Grey",
    "CHARCOAL": "Charcoal",
    "BEIGE": "Beige",
    "KHAKI": "Khaki",
    "CREAM": "Cream",
    "BROWN": "Coklat",
    "WOOD BROWN": "Wood Brown",
    "DARK BROWN": "Coklat Tua",
    "LIGHT BROWN": "Coklat Muda",
    "GREEN": "Hijau",
    "PASTEL GREEN": "Pastel Green",
    "DARK GREEN": "Hijau Tua",
    "LIGHT GREEN": "Hijau Muda",
    "OLIVE": "Olive",
    "PINK": "Pink",
    "PASTEL PINK": "Pastel Pink",
    "DUSTY PINK": "Dusty Pink",
    "RED": "Merah",
    "MAROON": "Maroon",
    "YELLOW": "Kuning",
    "MUSTARD": "Mustard",
    "ORANGE": "Oranye",
    "PURPLE": "Ungu",
    "LILAC": "Lilac",
}


def _wib_now() -> datetime:
    return datetime.now(timezone(timedelta(hours=7)))


def _format_rp_compact(amount: Any) -> str:
    try:
        n = int(round(float(amount or 0)))
    except Exception:
        n = 0
    if n <= 0:
        return "-"
    return "Rp" + f"{n:,}".replace(",", ".")


def _parse_json_list(raw: Any) -> List[str]:
    if isinstance(raw, list):
        return [str(x).strip() for x in raw if str(x).strip()]
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            if isinstance(parsed, list):
                return [str(x).strip() for x in parsed if str(x).strip()]
        except Exception:
            pass
        return [x.strip() for x in raw.split(",") if x.strip()]
    return []


def _is_date_expired(to_date_val: Any, today_wib_str: str) -> bool:
    s = str(to_date_val or "").strip()
    if not s or s.lower() in ("none", "null", "-"):
        return False
    m = re.match(r"^(\d{4}-\d{2}-\d{2})", s)
    if m:
        return m.group(1) < today_wib_str
    return False


def _detect_suko_gender(article: str, dept: str, desc: str) -> str:
    art_u = str(article or "").strip().upper()
    dept_u = str(dept or "").strip().upper()
    desc_u = str(desc or "").strip().upper()

    if "BOYS" in dept_u or re.search(r"\bBOYS\b|\bANAK\s+LAKI", desc_u):
        return "BOYS"
    if "GIRLS" in dept_u or re.search(r"\bGIRLS\b|\bANAK\s+PEREMPUAN", desc_u):
        return "GIRLS"
    if "SPORTS MEN" in dept_u:
        return "MEN"
    if "SPORTS LADIES" in dept_u or "SUKO LADIES" in dept_u:
        return "LADIES"
    if SUKO_ART_MEN_RE.match(art_u):
        return "MEN"
    if SUKO_ART_LADIES_RE.match(art_u):
        return "LADIES"
    if LADIES_DESC_RE.search(desc_u) and not MEN_DESC_RE.search(desc_u):
        return "LADIES"
    if MEN_DESC_RE.search(desc_u) and not LADIES_DESC_RE.search(desc_u):
        return "MEN"
    return "UNISEX"


def classify_suko_garment(row: Dict[str, Any]) -> Dict[str, str]:
    """
    Klasifikasi presisi tinggi 100% sesuai jenis garmen fisik produk:
    - T-Shirt / Kaos / Polo / Kemeja luar DILARANG KERAS masuk Essential!
    - Mengembalikan:
      {
        "categoryId": salah satu dari 11 ID AUTO_SHARE_CATEGORIES,
        "subType": tipe spesifik garmen untuk copywriting,
        "displayLabel": label kategori yang akurat & pantas tampil,
        "gender": MEN | LADIES | BOYS | GIRLS | UNISEX
      }
    """
    art = str(row.get("article") or "").strip().upper()
    dept = str(row.get("dept") or "").strip().upper()
    ck = str(row.get("categoryKey") or "").strip().upper()
    desc = str(row.get("description") or "").strip().upper()
    gender = _detect_suko_gender(art, dept, desc)

    # 1. Anak-anak (Boys & Girls)
    if gender in ("BOYS", "GIRLS") or "BOYS" in dept or "GIRLS" in dept:
        g_lbl = "Boys" if gender == "BOYS" else "Girls"
        return {
            "categoryId": "KIDS",
            "subType": "KIDS",
            "displayLabel": f"SUKO Kids • Koleksi {g_lbl}",
            "gender": gender,
        }

    # 2. Sleepwear / Piyama (khusus baju tidur, bukan inner/kaos biasa)
    if "SLEEPWEAR" in dept or re.search(r"\b(PAJAMA|PAJAMAS|PIYAMA|SLEEPWEAR|BAJU\s+TIDUR|CELANA\s+TIDUR)\b", desc):
        return {
            "categoryId": "SLEEPWEAR",
            "subType": "SLEEPWEAR",
            "displayLabel": "SUKO Sleepwear • Piyama & Baju Santai",
            "gender": gender,
        }

    # 3. SUKO GO / Sports Activewear
    if "SPORTS" in dept or ck == "SPORT" or re.search(r"\b(SPORTS|SUKO\s+GO|ACTIVE\s+PANTS|SPORT\s+BRA|LEGGING\s+SPORT)\b", desc):
        g_tag = "Men" if gender == "MEN" else ("Ladies" if gender == "LADIES" else "Activewear")
        sp_sub = (
            "SPORT_BOTTOM" if BOTTOM_RE.search(desc)
            else "SPORT_OUTER" if OUTER_RE.search(desc)
            else "SPORT_SHIRT" if SHIRT_WOVEN_RE.search(desc)
            else "SPORT_TOP"
        )
        return {
            "categoryId": "SUKO_GO",
            "subType": sp_sub,
            "displayLabel": f"SUKO GO • Sports {g_tag}",
            "gender": gender,
        }

    # 4. Home Living, Tas/Aksesori, Footwear, Kaos Kaki, & Innerwear Sejati
    if HOME_LIVING_RE.search(desc) or "HOME LIVING" in dept or "TOYS" in dept:
        return {
            "categoryId": "LIFESTYLE_INNER",
            "subType": "HOME_LIVING",
            "displayLabel": "SUKO Home Living & Lifestyle",
            "gender": "UNISEX",
        }
    if FOOTWEAR_RE.search(desc) or (ck == "SEPATU_SANDAL" and not TRUE_SOCKS_RE.search(desc)):
        return {
            "categoryId": "LIFESTYLE_INNER",
            "subType": "FOOTWEAR",
            "displayLabel": "SUKO Footwear • Sepatu & Sandal Santai",
            "gender": gender,
        }
    if BAG_ACCS_RE.search(desc) or "SUKO BAG" in dept or "SUKO ACCS" in dept:
        return {
            "categoryId": "LIFESTYLE_INNER",
            "subType": "BAG_ACCS",
            "displayLabel": "SUKO Bags & Accessories",
            "gender": gender,
        }
    if TRUE_SOCKS_RE.search(desc):
        return {
            "categoryId": "LIFESTYLE_INNER",
            "subType": "SOCKS",
            "displayLabel": "SUKO Socks • Koleksi Kaos Kaki Harian",
            "gender": gender,
        }
    if TRUE_INNER_RE.search(desc):
        is_boxer = bool(re.search(r"\b(BOXER|PAKAIAN\s+DALAM|CELANA\s+DALAM|BRIEF)\b", desc))
        return {
            "categoryId": "LIFESTYLE_INNER",
            "subType": "BOXER_UNDERWEAR" if is_boxer else "INNER_TOP",
            "displayLabel": "SUKO Innerwear • Pakaian Lapis Dalam",
            "gender": gender,
        }

    # 5. Workwear (Koleksi Kerja Smart-Casual)
    if "WORKWEAR" in dept or re.search(r"\b(CHINOS\s+KERJA|ANKLE\s+SMART|COMFORT\s+2\s+KANCING|BLAZER)\b", desc):
        return {
            "categoryId": "WORKWEAR",
            "subType": "WORKWEAR_BOTTOM" if BOTTOM_RE.search(desc) else "WORKWEAR_TOP",
            "displayLabel": "SUKO Workwear • Koleksi Kerja Smart-Casual",
            "gender": gender,
        }

    # 6. Dress, Rok & Skort Wanita
    if ck == "DRESS_ROK" or DRESS_SKIRT_RE.search(desc):
        return {
            "categoryId": "LADIES_DRESS_ROK",
            "subType": "DRESS_ROK",
            "displayLabel": "SUKO Ladies • Dress, Rok & Skort",
            "gender": "LADIES",
        }

    # 7. Outerwear / Cardigan / Hoodie / Jaket
    if ck == "JAKET" or OUTER_RE.search(desc):
        return {
            "categoryId": "JAKET_OUTER",
            "subType": "CARDIGAN_KNIT" if re.search(r"\b(CARDIGAN|KARDIGAN|SOUFFLE|SWEATER|KNIT)\b", desc) else "JAKET_OUTER",
            "displayLabel": "SUKO Casual • Cardigan, Hoodie & Outer",
            "gender": gender,
        }

    # 8. Bawahan / Celana (Chino, Jeans, Twill, Kulot, Cargo, Short)
    if ck == "CELANA" or BOTTOM_RE.search(desc):
        return {
            "categoryId": "CELANA_BAWAHAN",
            "subType": "CELANA",
            "displayLabel": "SUKO Casual • Celana & Denim",
            "gender": gender,
        }

    # 9. Atasan Pria vs Wanita (Kemeja, Blouse, Polo, T-Shirt — 0% nyasar ke Essential!)
    if gender == "LADIES":
        is_blouse_shirt = bool(re.search(r"\b(BLOUSE|BLUS|KEMEJA|SHIRT\b|SATIN|PEPLUM|RAYON)\b", desc) and "T-SHIRT" not in desc)
        return {
            "categoryId": "LADIES_ATASAN",
            "subType": "BLOUSE" if is_blouse_shirt else ("POLO" if POLO_RE.search(desc) else "TSHIRT"),
            "displayLabel": "SUKO Ladies • Blouse & Kemeja" if is_blouse_shirt else "SUKO Ladies • T-Shirt & Knit",
            "gender": "LADIES",
        }

    if SHIRT_WOVEN_RE.search(desc) and "T-SHIRT" not in desc:
        return {
            "categoryId": "MEN_SHIRT",
            "subType": "KEMEJA",
            "displayLabel": "SUKO Men • Kemeja Casual & Flannel",
            "gender": "MEN" if gender != "LADIES" else "LADIES",
        }

    return {
        "categoryId": "MEN_TSHIRT_POLO",
        "subType": "POLO" if POLO_RE.search(desc) else "TSHIRT",
        "displayLabel": "SUKO Men • Kaos Polo" if POLO_RE.search(desc) else "SUKO Men • T-Shirt Kasual",
        "gender": "MEN" if gender != "LADIES" else "LADIES",
    }


def _clean_and_expand_suko_title(description: str, article: str, official_name: str = "") -> str:
    """
    Membersihkan judul produk agar bebas potongan gantung 30-karakter POS
    (seperti `Extra Broadc`, `Soft Tou`, `(pinggang`, atau ekor kode artikel terpotong `Csl01`).
    Jika tersedia nama resmi dari `suko.id`, utamakan nama resmi tersebut!
    """
    off = str(official_name or "").strip()
    if len(off) >= 6:
        return re.sub(r"\s+", " ", off).strip()[:68]

    base = str(description or "").split(":")[0].strip()
    art = str(article or "").strip()
    if art:
        base = re.sub(rf"\b{re.escape(art)}\b", "", base, flags=re.I).strip(" -_:/")
        # Bersihkan juga potongan kode artikel di ujung kalimat akibat limit 30 karakter POS (mis. CSL01 dari CSL012)
        for prefix_len in range(len(art) - 1, 3, -1):
            sub_art = art[:prefix_len]
            if re.search(rf"\b{re.escape(sub_art)}$", base, flags=re.I):
                base = re.sub(rf"\b{re.escape(sub_art)}$", "", base, flags=re.I).strip(" -_:/")
                break

    # Hapus kurung buka yang menggantung tak tertutup di akhir kalimat (contoh: `Boxer (pinggang`)
    if "(" in base and ")" not in base:
        open_idx = base.rfind("(")
        inside = base[open_idx + 1 :].strip()
        if len(inside) <= 12:
            base = f"{base[:open_idx].strip()} {inside}".strip()
        else:
            base = base[:open_idx].strip()

    for pat, repl in POS_TRUNCATION_FIXES:
        base = pat.sub(repl, base)

    # Rapikan singkatan SS / LS di awal/tengah agar ramah dibaca member
    base = re.sub(r"\bSS\s+T-SHIRT\b", "T-Shirt Lengan Pendek", base, flags=re.I)
    base = re.sub(r"\bLS\s+T-SHIRT\b", "T-Shirt Lengan Panjang", base, flags=re.I)
    base = re.sub(r"\bKEMEJA\s+SS\b", "Kemeja Lengan Pendek", base, flags=re.I)
    base = re.sub(r"\bKEMEJA\s+LS\b", "Kemeja Lengan Panjang", base, flags=re.I)
    base = re.sub(r"\s+", " ", base).strip(" -_:/,.")

    if not base:
        return "Koleksi Pilihan SUKO"

    keep_upper = {"SUKO", "UV", "GSM", "GO", "2XL", "3XL", "4-WAY"}
    words: List[str] = []
    for w in base.split(" "):
        up = w.upper()
        if up == "T-SHIRT" or up == "TSHIRT":
            words.append("T-Shirt")
        elif up in keep_upper:
            words.append(up)
        elif up in ("SS", "LS"):
            words.append("Lengan Pendek" if up == "SS" else "Lengan Panjang")
        else:
            words.append(w.capitalize())
    return " ".join(words)[:68]


def _format_colors_with_emojis(colors: List[str]) -> str:
    cleaned: List[str] = []
    emojis: List[str] = []
    seen = set()
    for c in colors:
        up = str(c or "").strip().upper()
        if not up or up in ("NO COLOR", "ASSORTED", "MULTI", "-") or up in seen:
            continue
        seen.add(up)
        label = COLOR_ID_LABEL.get(up) or " ".join(w.capitalize() for w in up.split())
        cleaned.append(label)
        for kw, em in COLOR_EMOJI_MAP:
            if kw in up and em not in emojis:
                emojis.append(em)
                break
        if len(cleaned) >= 5:
            break
    if not cleaned:
        return ""
    if len(cleaned) == 1:
        text = cleaned[0]
    elif len(cleaned) == 2:
        text = f"{cleaned[0]} & {cleaned[1]}"
    else:
        text = ", ".join(cleaned[:-1]) + f" & {cleaned[-1]}"
    em_suffix = f" {''.join(emojis[:3])}" if emojis else ""
    return f"{text}{em_suffix}"


def _format_sizes_clean(sizes: List[str]) -> str:
    order = {
        "XXS": 1, "XS": 2, "S": 3, "M": 4, "L": 5, "XL": 6, "XXL": 7, "2XL": 7, "3XL": 8,
        "4-5": 9, "5-6": 10, "6-7": 11, "7-8": 12, "8-9": 13, "9-10": 14, "11-12": 15, "13-14": 16,
        "ALL SIZE": 25, "FREE SIZE": 26, "F": 27, "OS": 28,
    }

    def _sk(x: str) -> Tuple[int, float, str]:
        if x in order:
            return (0, float(order[x]), x)
        m = re.match(r"^(\d+)", x)
        if m:
            return (1, float(m.group(1)), x)
        return (2, 99.0, x)

    uniq = sorted(
        {str(s).strip().upper() for s in sizes if str(s).strip() and str(s).strip().upper() not in ("-", "NONE", "NO SIZE")},
        key=_sk,
    )
    return ", ".join(uniq[:7])


# Variasi narasi spesifik per jenis garmen (0% salah sebut T-Shirt jadi Essential!)
SUBTYPE_COPY_VARIATIONS: Dict[str, List[str]] = {
    "TSHIRT": [
        "Kaos harian bergaya clean minimalis khas SUKO yang terasa adem, ringan, dan jatuh rapi di badan. Gampang banget dipadukan dengan chino, jeans, atau outer favoritmu.",
        "Potongan kaos modern yang nyaman dipakai seharian di cuaca tropis tanpa terasa gerah. Pilihan pas buat tampilan kasual yang rapi dan effortless dari pagi sampai malam.",
        "T-Shirt andalan buat daily look yang simpel tapi tetap kelihatan rapi dan proporsional. Bahannya nyaman di kulit dan enak dipakai sendiri maupun dijadikan layering.",
    ],
    "POLO": [
        "Kaos polo berkerah rapi yang ngasih kesan smart-casual instan tanpa terasa kaku. Adem dipakai beraktivitas seharian, cocok buat ngantor santai sampai jalan akhir pekan.",
        "Perpaduan tampilan rapi dan kenyamanan kaos berpori yang sejuk di iklim tropis. Tinggal padukan dengan chino atau celana panjang favorit untuk gaya bersih yang berkelas.",
    ],
    "KEMEJA": [
        "Kemeja berpotongan clean yang adem di kulit dan tetap rapi dipakai seharian. Fleksibel dipakai kancing penuh untuk gaya smart-casual atau dijadikan outer santai di atas kaos.",
        "Tenunan kemeja yang ringan dan nyaman untuk cuaca Indonesia, bikin tampilan langsung terlihat segar dan rapi. Pas dipakai ke kampus, kantor santai, hingga acara keluarga.",
    ],
    "BLOUSE": [
        "Atasan wanita dengan siluet jatuh lembut yang memberi kesan anggun sekaligus rapi seharian. Nyaman di kulit dan gampang di-mix & match dengan rok maupun celana favoritmu.",
        "Koleksi blouse minimalis modern yang ringan, adem, dan manis dipakai dari aktivitas kerja hingga hangout santai.",
    ],
    "CELANA": [
        "Potongan celana yang proporsional dan leluasa mengikuti gerak saat duduk maupun melangkah seharian. Warna netralnya mudah masuk ke berbagai pilihan atasan di lemarimu.",
        "Bawahan harian dengan siluet rapi dan bahan nyaman yang siap menemani rutinitas padat dari pagi hingga sore.",
    ],
    "DRESS_ROK": [
        "Siluet anggun dengan potongan yang jatuh cantik dan tetap leluasa untuk bergerak aktif seharian. Pilihan effortless buat tampil rapi ke acara santai maupun semi-formal.",
        "Koleksi dress & rok minimalis SUKO yang ringan, adem, dan memberi tampilan feminin yang bersih tanpa ribet.",
    ],
    "CARDIGAN_KNIT": [
        "Outer rajut lembut yang terasa ringan, hangat pas untuk ruangan ber-AC, dan nyaman di kulit tanpa rasa gatal. Mudah dilapiskan di atas kaos maupun kemeja kerja.",
        "Sentuhan layering minimalis yang bikin tampilan langsung terlihat hangat, rapi, dan stylish di cuaca sejuk maupun kantor ber-AC.",
    ],
    "JAKET_OUTER": [
        "Outerwear praktis berpotongan clean untuk menemani perjalanan pagi, ruangan dingin, maupun aktivitas luar ruang. Ringan dipakai dan mudah dipadukan dengan gaya harianmu.",
        "Jaket kasual modern SUKO yang fungsional sekaligus rapi untuk melengkapi gaya aktif sehari-hari.",
    ],
    "WORKWEAR_TOP": [
        "Dirancang khusus di lini SUKO Workwear untuk tampilan kerja yang rapi, profesional, namun tetap sejuk di iklim tropis. Nyaman dipakai meeting seharian hingga lanjut sepulang kantor.",
        "Atasan smart-casual kantoran dengan potongan bersih dan bahan breathable agar tetap segar sepanjang jam kerja.",
    ],
    "WORKWEAR_BOTTOM": [
        "Celana kerja lini SUKO Workwear dengan siluet rapi yang tetap lentur dan nyaman dipakai duduk maupun mobilitas tinggi seharian.",
    ],
    "SPORT_TOP": [
        "Atasan olahraga lini SUKO GO yang ringan, cepat melepas lembap, dan sejuk mengikuti gerak aktifmu. Nyaman dipakai gym, lari pagi, padel, hingga gaya sporty harian.",
    ],
    "SPORT_SHIRT": [
        "Kemeja aktif lini SUKO GO berbobot ringan dan cepat kering yang tetap rapi dipakai beraktivitas dinamis seharian di cuaca tropis.",
    ],
    "SPORT_BOTTOM": [
        "Bawahan activewear SUKO GO yang elastis dan ringan untuk mendukung kebebasan gerak saat olahraga, jogging, gym, maupun aktivitas dinamis.",
    ],
    "SPORT_OUTER": [
        "Jaket activewear SUKO GO berbobot ringan yang nyaman menahan angin saat lari pagi, motoran, maupun pemanasan olahraga.",
    ],
    "KIDS": [
        "Koleksi SUKO Kids berbahan lembut ramah kulit dengan potongan leluasa agar si kecil bebas bergerak aktif seharian dengan tampilan tetap rapi.",
    ],
    "SLEEPWEAR": [
        "Koleksi piyama & baju santai SUKO Sleepwear dengan bahan adem lembut di kulit untuk menemani waktu istirahat yang lebih rileks dan berkualitas di rumah.",
    ],
    "INNER_TOP": [
        "Kaos & atasan lapis dalam (innerwear) yang lembut, adem menyerap keringat, dan pas menempel rapi di balik kemeja, outer, maupun busana harianmu.",
    ],
    "BOXER_UNDERWEAR": [
        "Koleksi pakaian dalam harian SUKO dengan karet pinggang nyaman dan bahan breathable yang menjaga kesegaran sepanjang hari.",
    ],
    "SOCKS": [
        "Kaos kaki harian dengan rajutan empuk dan sirkulasi udara nyaman agar pijakan di dalam sepatu tetap segar seharian.",
    ],
    "FOOTWEAR": [
        "Alas kaki santai berdesain minimalis bersih dengan pijakan ringan dan empuk untuk menemani langkah harianmu dengan nyaman.",
    ],
    "BAG_ACCS": [
        "Pelengkap gaya harian berdesain clean minimalis yang praktis dan fungsional membawa kebutuhan esensialmu ke mana saja.",
    ],
    "HOME_LIVING": [
        "Perlengkapan gaya hidup minimalis SUKO yang fungsional, awet, dan estetik untuk menemani aktivitas di rumah maupun dibawa bepergian.",
    ],
}


def build_verified_share_caption(
    title: str,
    sub_type: str,
    share_mode: str,
    description: str,
    dept: str,
    ready_colors: List[str],
    ready_sizes: List[str],
    harga_normal: int,
    harga_promo: Optional[int],
    promo_label: str = "",
    variant_seed: int = 0,
) -> str:
    """
    Menyusun caption siap kirim 100% akurat sesuai jenis garmen, bahan terverifikasi,
    warna/ukuran yang BENAR-BENAR READY, dan harga yang sudah terverifikasi!
    """
    is_direct_promo = bool(harga_promo and harga_promo > 0 and (harga_normal <= 0 or harga_promo < harga_normal))
    is_special_promo = bool((not is_direct_promo) and promo_label)
    has_any_promo = is_direct_promo or is_special_promo

    if has_any_promo and share_mode != "NEW_ARRIVAL":
        header = f"*Limited Offers — {title} ✨*"
    elif share_mode == "NEW_ARRIVAL":
        header = f"*New Arrival — {title} ✨*"
    else:
        header = f"*SUKO Pick — {title} ✨*"

    tech_badge = detect_fabric_tech_badge(description, dept)
    # Jangan pakai badge "SUKO Sports" / "SUKO Workwear" generik bila sub_type sudah menjelaskannya
    tech_clean = ""
    if tech_badge:
        raw_t = re.sub(r"\*", "", tech_badge).strip()
        if not raw_t.startswith(("SUKO Sports", "SUKO Workwear")):
            tech_clean = raw_t

    pool = SUBTYPE_COPY_VARIATIONS.get(sub_type) or SUBTYPE_COPY_VARIATIONS["TSHIRT"]
    base_story = pool[variant_seed % len(pool)]

    if tech_clean:
        # Pisahkan nama teknologi & manfaatnya agar kalimat mengalir alami
        if "—" in tech_clean:
            t_name, t_ben = [x.strip() for x in tech_clean.split("—", 1)]
            first_sentence = base_story.split(".")[0].strip() + "."
            body = f"{first_sentence} Dibekali material *{t_name}* yang {t_ben}."
        else:
            body = f"{base_story} Mengusung karakter bahan {tech_clean}."
    else:
        body = base_story

    color_line = _format_colors_with_emojis(ready_colors)
    size_line = _format_sizes_clean(ready_sizes)

    lines = [header, "", body]
    meta_lines: List[str] = []
    if color_line:
        meta_lines.append(f"Pilihan warna: {color_line}")
    if size_line:
        meta_lines.append(f"Ukuran tersedia: {size_line}")
    if meta_lines:
        lines.append("")
        lines.extend(meta_lines)

    lines.append("")
    if is_direct_promo and harga_promo:
        if harga_normal > harga_promo:
            lines.append(f"~{_format_rp_compact(harga_normal)}~")
        lines.append(f"*Harga spesial: {_format_rp_compact(harga_promo)}* 🌸")
    elif is_special_promo:
        lines.append(f"*Promo spesial: {promo_label}* 🌸")
        if harga_normal > 0:
            lines.append(f"*Harga: {_format_rp_compact(harga_normal)}*")
    else:
        lines.append(f"*Harga: {_format_rp_compact(harga_normal)}* ✨")

    return "\n".join(lines).strip()


def _default_state() -> Dict[str, Any]:
    return {
        "nextCategoryIdx": 0,
        "nextModeIdx": 0,
        "lastSharedAtMs": 0,
        "manualTriggerAt": 0,
        "manualTriggerCount": 5,
        "todayDateWib": _wib_now().strftime("%Y-%m-%d"),
        "todayCount": 0,
        "recentArticles": [],
        "history": [],
    }


def load_auto_share_state(storage_read_text: Callable[..., Optional[str]]) -> Dict[str, Any]:
    st = _default_state()
    try:
        txt = storage_read_text(AUTO_SHARE_STATE_PATH, timeout=3.5)
        if txt:
            parsed = json.loads(txt)
            if isinstance(parsed, dict):
                st.update(parsed)
    except Exception:
        pass
    today = _wib_now().strftime("%Y-%m-%d")
    if st.get("todayDateWib") != today:
        st["todayDateWib"] = today
        st["todayCount"] = 0
    if not isinstance(st.get("recentArticles"), list):
        st["recentArticles"] = []
    if not isinstance(st.get("history"), list):
        st["history"] = []
    st["nextCategoryIdx"] = int(st.get("nextCategoryIdx") or 0) % len(AUTO_SHARE_CATEGORIES)
    st["nextModeIdx"] = int(st.get("nextModeIdx") or 0) % len(SHARE_MODES)
    return st


def save_auto_share_state(
    st: Dict[str, Any],
    storage_write_bytes: Callable[..., Any],
) -> Dict[str, Any]:
    st["recentArticles"] = list(st.get("recentArticles") or [])[:180]
    st["history"] = list(st.get("history") or [])[:25]
    raw = json.dumps(st, ensure_ascii=False, indent=2).encode("utf-8")
    storage_write_bytes(AUTO_SHARE_STATE_PATH, raw, content_type="application/json", timeout=4.5)
    return st


def _load_all_plans_store(storage_read_text: Callable[..., Optional[str]]) -> Dict[str, Dict[str, Any]]:
    try:
        txt = storage_read_text(DAILY_PLAN_STORAGE_PATH, timeout=4.0)
        if txt:
            parsed = json.loads(txt)
            if isinstance(parsed, dict):
                if isinstance(parsed.get("plansByDate"), dict):
                    return {
                        str(k): v
                        for k, v in parsed["plansByDate"].items()
                        if isinstance(v, dict) and isinstance(v.get("items"), list)
                    }
                if isinstance(parsed.get("items"), list) and parsed.get("planDateWib"):
                    return {str(parsed["planDateWib"]): parsed}
    except Exception:
        pass
    return {}


def load_daily_share_plan(
    storage_read_text: Callable[..., Optional[str]],
    for_date: Optional[str] = None,
) -> Optional[Dict[str, Any]]:
    store = _load_all_plans_store(storage_read_text)
    target_dt = str(for_date or _wib_now().strftime("%Y-%m-%d")).strip()
    return store.get(target_dt)


def save_daily_share_plan(
    plan: Dict[str, Any],
    storage_write_bytes: Callable[..., Any],
    storage_read_text: Optional[Callable[..., Optional[str]]] = None,
) -> Dict[str, Any]:
    store: Dict[str, Dict[str, Any]] = _load_all_plans_store(storage_read_text) if storage_read_text else {}
    p_date = str(plan.get("planDateWib") or _wib_now().strftime("%Y-%m-%d")).strip()
    store[p_date] = plan
    # Simpan hanya H hari ini & H+1 besok agar ukuran JSON selalu ringan di Turso Storage!
    today_s = _wib_now().strftime("%Y-%m-%d")
    kept_dates = sorted([d for d in store.keys() if d >= today_s])[-2:]
    if p_date not in kept_dates:
        kept_dates.append(p_date)
    trimmed = {d: store[d] for d in kept_dates if d in store}
    raw = json.dumps({"plansByDate": trimmed, "updatedAt": utc_iso_now()}, ensure_ascii=False).encode("utf-8")
    storage_write_bytes(DAILY_PLAN_STORAGE_PATH, raw, content_type="application/json", timeout=5.0)
    return plan


def resolve_active_share_groups(cfg: Dict[str, Any]) -> List[Dict[str, str]]:
    """
    Satu kebenaran terpadu: seluruh grup di `allowedGroups` yang berstatus `enabled == True`
    (dan `shareEnabled != False`) otomatis menjadi tujuan aktif Auto-Share!
    Jika grup di-klik `Jeda` (`enabled: False`), otomatis langsung berhenti di-share!
    """
    out: List[Dict[str, str]] = []
    seen = set()
    for g in (cfg.get("allowedGroups") or []):
        if not isinstance(g, dict):
            continue
        gid = str(g.get("id") or "").strip()
        if not gid or not gid.endswith("@g.us") or gid in seen:
            continue
        if not bool(g.get("enabled", True)):
            continue
        if g.get("shareEnabled") is False:
            continue
        seen.add(gid)
        out.append({"id": gid, "name": str(g.get("name") or gid).strip()})
    return out


def _fetch_suko_official_info_by_sku(sku: str, target_color_norm: str) -> Tuple[str, List[str]]:
    """
    Tarik nama produk resmi Bahasa Indonesia + galeri foto khusus warna aktif dari `https://suko.id/`
    agar judul tidak terpotong 30 karakter POS & foto 100% sinkron dengan warna yang ready!
    """
    clean_sku = str(sku or "").strip()
    if not clean_sku or not clean_sku.isdigit():
        return "", []
    try:
        qs = urllib.parse.urlencode({"q": clean_sku, "pageSize": "4"})
        st, txt = _http_get_text(f"https://suko.id/api/products/search?{qs}", timeout=1.6)
        if st != 200 or not txt:
            return "", []
        items = (json.loads(txt).get("items")) or []
        for it in items[:2]:
            pid = str((it or {}).get("id") or "").strip()
            off_name = str((it or {}).get("name") or "").strip()
            if not pid:
                continue
            st_d, txt_d = _http_get_text(f"https://suko.id/api/products/{urllib.parse.quote(pid)}", timeout=1.8)
            if st_d != 200 or not txt_d:
                continue
            p_det = json.loads(txt_d)
            off_name = str(p_det.get("name") or off_name or "").strip()
            _, sku_to_imgs, color_gals, all_v_skus = _parse_suko_id_product_galleries(p_det)
            if clean_sku not in set(all_v_skus) and target_color_norm not in color_gals:
                continue
            if clean_sku in sku_to_imgs:
                return off_name, sku_to_imgs[clean_sku][:4]
            if target_color_norm and target_color_norm in color_gals:
                return off_name, color_gals[target_color_norm][:4]
            return off_name, []
    except Exception:
        pass
    return "", []


def _format_promo_label_clean(promo_obj: Optional[Dict[str, Any]], row_fallback: Dict[str, Any]) -> str:
    if isinstance(promo_obj, dict):
        dt = str(promo_obj.get("discountType") or "").strip()
        dk = str(promo_obj.get("diskon") or "").strip()
        if dt.upper().startswith("PWP") and dk:
            return dk
        if dk:
            return dk
        if dt:
            return dt
    for k in ("articlePromoLabel", "diskon", "discountType"):
        v = str(row_fallback.get(k) or "").strip()
        if v and v.upper() not in ("NONE", "NULL", "-"):
            return v
    return ""


def _verify_and_enrich_single_article(
    cand_row: Dict[str, Any],
    v_rows: List[Dict[str, Any]],
    cookie: str,
    store_online: bool,
    today_wib_str: str,
    slot_seed: int,
    share_mode_hint: str,
    new_arrival_articles: set,
    db_stmts_out: List[Tuple[str, Tuple[Any, ...]]],
    deadline: float,
) -> Optional[Dict[str, Any]]:
    """
    Menganalisis 1 artikel kandidat secara menyeluruh:
    1. Jika `store_online`: cek live `checkItemDetail` + `checkItemStock` + `checkItemPromotion` ke server SUKO!
    2. Jika `not store_online`: bersihkan semua promo yang `toDate < today_wib_str`.
    3. Saring ketat HANYA warna & ukuran yang `stok > 0`! Bila total stok ready <= 0 -> DROP!
    4. Pilih warna utama (stok & ukuran paling lengkap), lalu kunci foto HD milik warna tersebut
       (prioritas `https://suko.id/` + saringan anti SKU warna asing + verifikasi HTTP 200).
    5. Bangun judul utuh & caption spesifik jenis garmen!
    """
    art = str(cand_row.get("article") or "").strip()
    if not is_valid_article_code(art):
        return None
    desc = str(cand_row.get("description") or "").strip()
    dept = str(cand_row.get("dept") or "").strip()
    cls = classify_suko_garment(cand_row)

    # Pilih varian representatif dengan stok tertinggi sebagai jangkar cek server
    sorted_vs = sorted(v_rows, key=lambda x: int(x.get("stok") or 0), reverse=True)
    rep_v = sorted_vs[0] if sorted_vs else cand_row
    rep_sku = str(rep_v.get("sku") or cand_row.get("sku") or "").strip()
    if not rep_sku:
        return None

    harga_normal = parse_retail_price(rep_v.get("hargaNormal") or cand_row.get("hargaNormal")) or 0
    raw_hp = rep_v.get("hargaPromo") if rep_v.get("hargaPromo") is not None else cand_row.get("hargaPromo")
    to_dt = rep_v.get("toDate") or cand_row.get("toDate")
    if _is_date_expired(to_dt, today_wib_str):
        harga_promo: Optional[int] = None
        promo_label = ""
    else:
        harga_promo = parse_retail_price(raw_hp)
        promo_label = _format_promo_label_clean(None, cand_row)

    live_verified = False
    promo_checked_live = False
    promo_dtype: Optional[str] = str(cand_row.get("discountType") or "").strip() or None
    promo_acara: Optional[str] = str(cand_row.get("acara") or "").strip() or None
    matrix_rows: List[Dict[str, Any]] = []
    det_stok_rep: Optional[int] = None
    now_iso = utc_iso_now()

    if store_online and cookie and (deadline - time.time()) > 1.8:
        to_sec = min(3.2, max(1.2, deadline - time.time()))
        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
                f_det = pool.submit(query_detail, "sku", rep_sku, cookie, "suko", to_sec)
                f_mat = pool.submit(query_stock_matrix, rep_sku, cookie, "suko", to_sec)
                f_pro = pool.submit(query_promotion_checked, "sku", rep_sku, cookie, "suko", harga_normal, to_sec)
                d_res = f_det.result(timeout=to_sec + 0.4)
                m_res = f_mat.result(timeout=to_sec + 0.4)
                p_res = f_pro.result(timeout=to_sec + 0.4)

            if not (d_res.get("offline") or m_res.get("offline")):
                d_items = d_res.get("items") or []
                matrix_rows = m_res.get("rows") or []
                if d_items:
                    live_n = _extract_item_price(d_items[0])
                    if live_n and live_n > 0:
                        harga_normal = live_n
                    det_stok_rep = _extract_item_stock(d_items[0])
                    live_verified = True
                if matrix_rows:
                    live_verified = True
                # Jika promo berhasil dicek live, sinkronkan KEEMPAT kolom promo secara atomik!
                if p_res.get("checked"):
                    promo_checked_live = True
                    raw_pr_rows = p_res.get("rawPromos") or []
                    live_p = classify_mds_promotion_rows(raw_pr_rows, harga_normal) if raw_pr_rows else p_res.get("promo")
                    if live_p:
                        hp_live = parse_retail_price(live_p.get("hargaPromo"))
                        harga_promo = hp_live if (hp_live and hp_live < harga_normal) else None
                        promo_label = _format_promo_label_clean(live_p, {})
                        promo_dtype = str(live_p.get("discountType") or "").strip() or None
                        promo_acara = str(live_p.get("acara") or "").strip() or None
                    else:
                        # PENTING: Bila di server kasir promo sudah TIDAK AKTIF, bersihkan SEMUA kolom promo basi!
                        harga_promo = None
                        promo_label = ""
                        promo_dtype = None
                        promo_acara = None
                    live_verified = True
        except Exception:
            pass

    # Hitung matriks stok per warna & ukuran yang BENAR-BENAR READY (`stok > 0`)
    color_ready_sizes: Dict[str, List[str]] = {}
    color_ready_stok: Dict[str, int] = {}
    color_skus_map: Dict[str, set] = {}
    all_art_skus: set = set()
    variant_imgs_by_color: Dict[str, List[str]] = {}
    total_ready_stok = 0

    for v in (v_rows or [cand_row]):
        v_sku = str(v.get("sku") or "").strip()
        if v_sku:
            all_art_skus.add(v_sku)
        v_col = str(v.get("color") or "").strip().upper()
        v_sz = str(v.get("size") or "").strip().upper()
        cur_q = int(v.get("stok") or 0)
        if live_verified:
            if matrix_rows:
                mq = match_matrix_qty(matrix_rows, v_col, v_sz)
                if mq is not None:
                    cur_q = mq
            if v_sku == rep_sku and det_stok_rep is not None and not matrix_rows:
                cur_q = det_stok_rep
            if v_sku:
                if promo_checked_live:
                    db_stmts_out.append(
                        (
                            'UPDATE "Product" SET stok = ?, "hargaNormal" = ?, "hargaPromo" = ?, diskon = ?, "discountType" = ?, acara = ?, "fromDate" = NULL, "toDate" = NULL, "updatedAt" = ? WHERE sku = ?',
                            (cur_q, harga_normal, harga_promo, promo_label or None, promo_dtype, promo_acara, now_iso, v_sku),
                        )
                    )
                else:
                    db_stmts_out.append(
                        (
                            'UPDATE "Product" SET stok = ?, "hargaNormal" = ?, "updatedAt" = ? WHERE sku = ?',
                            (cur_q, harga_normal, now_iso, v_sku),
                        )
                    )

        col_key = v_col if (v_col and v_col not in ("-", "NONE", "NULL")) else "DEFAULT"
        if v_sku:
            color_skus_map.setdefault(col_key, set()).add(v_sku)

        # Kumpulkan kandidat URL dari baris varian warna ini
        for raw_u in ([v.get("imageUrl")] + _parse_json_list(v.get("images"))):
            u_s = str(raw_u or "").strip()
            if u_s and not _is_junk_image_url(u_s):
                variant_imgs_by_color.setdefault(col_key, [])
                if u_s not in variant_imgs_by_color[col_key]:
                    variant_imgs_by_color[col_key].append(u_s)

        if cur_q > 0:
            total_ready_stok += cur_q
            color_ready_stok[col_key] = color_ready_stok.get(col_key, 0) + cur_q
            color_ready_sizes.setdefault(col_key, [])
            if v_sz and v_sz not in ("-", "NONE", "NULL") and v_sz not in color_ready_sizes[col_key]:
                color_ready_sizes[col_key].append(v_sz)

    # TOLAK KERAS produk yang stok live-nya kosong!
    if total_ready_stok <= 0 or harga_normal <= 0:
        if live_verified and art:
            db_stmts_out.append(
                ('UPDATE "CatalogArticle" SET "articleTotalStok" = 0, "updatedAt" = ? WHERE article = ?', (now_iso, art))
            )
        return None

    # Urutkan warna yang READY berdasarkan kelengkapan ukuran & jumlah stok
    ready_color_keys = sorted(
        color_ready_stok.keys(),
        key=lambda c: (len(color_ready_sizes.get(c, [])), color_ready_stok.get(c, 0)),
        reverse=True,
    )
    lead_color = ready_color_keys[0]
    lead_color_norm = _norm_color_key("" if lead_color == "DEFAULT" else lead_color)
    lead_skus = color_skus_map.get(lead_color) or {rep_sku}
    other_skus = all_art_skus - lead_skus
    lead_rep_sku = sorted(lead_skus)[0]

    # Cek nama resmi + foto multi-angle warna utama dari web official `https://suko.id/`
    official_name, suko_web_imgs = _fetch_suko_official_info_by_sku(lead_rep_sku, lead_color_norm)

    # Saring foto DB milik warna utama (anti foto SKU milik warna lain!)
    strict_db_imgs: List[str] = []
    for u in (variant_imgs_by_color.get(lead_color) or []):
        u_skus = _extract_skus_from_image_url(u)
        if other_skus and any(s in other_skus for s in u_skus):
            continue
        if len(color_skus_map) > 1 and u_skus and not any(s in lead_skus for s in u_skus):
            continue
        strict_db_imgs.append(u)

    candidate_imgs: List[str] = []
    for u in (suko_web_imgs + strict_db_imgs):
        if u and u not in candidate_imgs:
            candidate_imgs.append(u)

    # Jika warna #1 kebetulan belum punya foto valid, cek warna READY urutan ke-2 agar foto & warna utama 100% sinkron!
    if not candidate_imgs and len(ready_color_keys) > 1:
        for alt_col in ready_color_keys[1:3]:
            alt_skus = color_skus_map.get(alt_col) or set()
            alt_other = all_art_skus - alt_skus
            alt_rep = sorted(alt_skus)[0] if alt_skus else ""
            alt_name, alt_web = _fetch_suko_official_info_by_sku(alt_rep, _norm_color_key(alt_col))
            alt_db = [
                u for u in (variant_imgs_by_color.get(alt_col) or [])
                if not (alt_other and any(s in alt_other for s in _extract_skus_from_image_url(u)))
            ]
            merged_alt = alt_web + [u for u in alt_db if u not in alt_web]
            if merged_alt:
                lead_color = alt_col
                lead_rep_sku = alt_rep or lead_rep_sku
                if alt_name and not official_name:
                    official_name = alt_name
                candidate_imgs = merged_alt
                # Pindahkan warna yang berfoto ke urutan paling depan di daftar warna ready!
                ready_color_keys = [alt_col] + [c for c in ready_color_keys if c != alt_col]
                break

    if not candidate_imgs:
        return None

    # Verifikasi foto utama benar-benar HTTP 200 & bukan logo abu-abu
    verified_imgs: List[str] = []
    for u in candidate_imgs[:3]:
        if _verify_image_not_grey_logo(u, timeout=1.3):
            verified_imgs.append(u)
            if len(verified_imgs) >= 2:
                break
    if not verified_imgs:
        return None

    # Susun daftar warna & ukuran READY (warna pada foto selalu disebut pertama!)
    ready_colors_display = [c for c in ready_color_keys if c != "DEFAULT"]
    all_ready_sizes: List[str] = []
    for c_k in ready_color_keys:
        for sz in color_ready_sizes.get(c_k, []):
            if sz not in all_ready_sizes:
                all_ready_sizes.append(sz)

    if harga_promo and harga_promo >= harga_normal:
        harga_promo = None

    has_active_promo = bool((harga_promo and harga_promo > 0) or promo_label)
    art_upper = art.upper()
    if has_active_promo:
        effective_mode = "PROMO"
    elif art_upper in new_arrival_articles or share_mode_hint == "NEW_ARRIVAL":
        effective_mode = "NEW_ARRIVAL"
    else:
        effective_mode = "NORMAL"

    clean_title = _clean_and_expand_suko_title(desc, art, official_name=official_name)
    caption = build_verified_share_caption(
        title=clean_title,
        sub_type=cls["subType"],
        share_mode=effective_mode,
        description=desc,
        dept=dept,
        ready_colors=ready_colors_display,
        ready_sizes=all_ready_sizes,
        harga_normal=harga_normal,
        harga_promo=harga_promo,
        promo_label=promo_label,
        variant_seed=slot_seed,
    )

    price_text = (
        f"{_format_rp_compact(harga_promo)} (Normal {_format_rp_compact(harga_normal)})"
        if (harga_promo and harga_promo > 0 and harga_promo < harga_normal)
        else (
            f"{promo_label} • {_format_rp_compact(harga_normal)}"
            if promo_label
            else _format_rp_compact(harga_normal)
        )
    )

    if live_verified:
        db_stmts_out.append(
            (
                'UPDATE "CatalogArticle" SET "hargaNormal" = ?, "hargaPromo" = ?, "articleTotalStok" = ?, '
                '"articleHasPromo" = ?, "articlePromoLabel" = ?, "imageUrl" = ?, "updatedAt" = ? WHERE article = ?',
                (
                    harga_normal,
                    harga_promo,
                    total_ready_stok,
                    1 if has_active_promo else 0,
                    promo_label or None,
                    verified_imgs[0],
                    now_iso,
                    art,
                ),
            )
        )

    return {
        "article": art_upper,
        "sku": lead_rep_sku,
        "title": clean_title,
        "description": desc,
        "dept": dept,
        "categoryId": cls["categoryId"],
        "categoryLabel": cls["displayLabel"],
        "subType": cls["subType"],
        "gender": cls["gender"],
        "shareType": effective_mode,
        "leadColor": "" if lead_color == "DEFAULT" else lead_color,
        "readyColors": ready_colors_display,
        "readySizes": _format_sizes_clean(all_ready_sizes).split(", ") if all_ready_sizes else [],
        "totalReadyStok": total_ready_stok,
        "hargaNormal": harga_normal,
        "hargaPromo": harga_promo,
        "promoLabel": promo_label,
        "priceText": price_text,
        "imageUrl": verified_imgs[0],
        "fallbackImages": verified_imgs[1:],
        "caption": caption,
        "captionEdited": False,
        "liveVerified": live_verified,
        "liveVerifiedAtWib": _wib_now().strftime("%H:%M WIB") if live_verified else "",
        "status": "PENDING",
        "sentAtWib": "",
    }


def _score_plan_candidate(row: Dict[str, Any], new_arrival_articles: set, best_seller_articles: set) -> float:
    stok = int(row.get("articleTotalStok") or 0)
    colors = _parse_json_list(row.get("articleColors"))
    sizes = _parse_json_list(row.get("articleSizes"))
    has_promo = bool(int(row.get("articleHasPromo") or 0))
    normal = float(row.get("hargaNormal") or 0)
    promo = float(row.get("hargaPromo") or 0)
    art = str(row.get("article") or "").strip().upper()
    desc = str(row.get("description") or "")
    dept = str(row.get("dept") or "")

    score = 0.0
    if stok >= 24:
        score += 30.0
    elif stok >= 12:
        score += 22.0
    elif stok >= 6:
        score += 14.0
    elif stok >= 3:
        score += 6.0

    if len(colors) >= 3:
        score += 18.0
    elif len(colors) == 2:
        score += 11.0
    if len(sizes) >= 4:
        score += 18.0
    elif len(sizes) >= 2:
        score += 9.0

    if detect_fabric_tech_badge(desc, dept):
        score += 16.0
    if art in best_seller_articles:
        score += 22.0
    if art in new_arrival_articles:
        score += 18.0
    if has_promo and normal > 0 and promo > 0 and promo < normal:
        disc_pct = ((normal - promo) / normal) * 100.0
        score += min(24.0, disc_pct * 0.5)

    score += random.uniform(0.0, 7.5)
    return score


def _compute_slot_schedule_times(count: int, start_hour: int = 9, end_hour: int = 21) -> List[str]:
    if count <= 0:
        return []
    start_m = max(6, min(22, int(start_hour or 9))) * 60 + 30
    end_m = max(start_m + 60, min(23, int(end_hour or 21)) * 60)
    span = max(60, end_m - start_m)
    step = span / max(1, count)
    out: List[str] = []
    for i in range(count):
        m_val = int(round(start_m + i * step))
        hh = (m_val // 60) % 24
        mm = m_val % 60
        out.append(f"{hh:02d}:{mm:02d}")
    return out


def generate_daily_share_plan(
    cfg: Dict[str, Any],
    turso_query: Callable[..., List[Dict[str, Any]]],
    storage_read_text: Callable[..., Optional[str]],
    storage_write_bytes: Callable[..., Any],
    target_count: Optional[int] = None,
    for_date_wib: Optional[str] = None,
    max_seconds: float = 22.0,
) -> Dict[str, Any]:
    """
    Menyusun Rencana Share Harian (untuk hari ini `today` ATAU disiapkan otomatis H-1 untuk `besok`),
    langsung menyinkronkan harga + stok + gambar warna ready ke DB `Product` & `CatalogArticle`,
    dan menganalisis copywriting tiap produk berdasarkan kondisi real!
    """
    t0 = time.time()
    deadline = t0 + max(8.0, min(float(max_seconds or 22.0), 25.0))
    now_wib = _wib_now()
    today_str = now_wib.strftime("%Y-%m-%d")
    plan_date_str = str(for_date_wib or today_str).strip()
    desired_total = max(3, min(80, int(target_count or cfg.get("autoShareDailyTarget") or DEFAULT_DAILY_TARGET)))

    st = load_auto_share_state(storage_read_text)
    recent_set = {str(x).strip().upper() for x in (st.get("recentArticles") or [])[:120]}
    # Jika menyusun plan untuk besok (H-1), hindari juga artikel yang sudah masuk di plan hari ini agar tidak kembar!
    if plan_date_str != today_str:
        today_plan = load_daily_share_plan(storage_read_text, for_date=today_str)
        if today_plan and isinstance(today_plan.get("items"), list):
            for tp_it in today_plan["items"]:
                if tp_it.get("article"):
                    recent_set.add(str(tp_it["article"]).strip().upper())

    # 1. Tarik seluruh kandidat SUKO aktif dari CatalogArticle
    rows = turso_query(
        'SELECT sku, article, description, brand, dept, "categoryKey", "hargaNormal", "hargaPromo", '
        'diskon, "discountType", acara, "toDate", "imageUrl", "articleTotalStok", "articleColors", '
        '"articleSizes", "articleHasPromo", "articlePromoLabel" '
        'FROM "CatalogArticle" '
        'WHERE "brandGroup" = \'SUKO\' AND "articleTotalStok" >= 2 '
        'AND "imageUrl" IS NOT NULL AND TRIM("imageUrl") != \'\' '
        'ORDER BY "articleTotalStok" DESC LIMIT 900',
        (),
        timeout=4.5,
    )
    if not rows:
        return {"success": False, "error": "Katalog SUKO kosong atau belum tersedia."}

    # 2. Ambil penanda New Arrival & Best Seller riil
    new_arrival_articles: set = set()
    best_seller_articles: set = set()
    try:
        na_rows = turso_query(
            'SELECT DISTINCT article FROM "Product" '
            'WHERE (UPPER(COALESCE(brand, \'\')) LIKE \'%SUKO%\' OR UPPER(COALESCE(dept, \'\')) LIKE \'%SUKO%\') '
            'AND stok > 0 AND article IS NOT NULL AND article != \'\' '
            'ORDER BY id DESC LIMIT 260',
            (),
            timeout=2.5,
        )
        new_arrival_articles = {str(r.get("article") or "").strip().upper() for r in na_rows if r.get("article")}
        bs_rows = turso_query(
            'SELECT article, SUM(COALESCE(sales_mtd, 0)) AS s_mtd FROM "Product" '
            'WHERE (UPPER(COALESCE(brand, \'\')) LIKE \'%SUKO%\' OR UPPER(COALESCE(dept, \'\')) LIKE \'%SUKO%\') '
            'AND stok > 0 AND article IS NOT NULL AND article != \'\' '
            'GROUP BY article ORDER BY s_mtd DESC LIMIT 80',
            (),
            timeout=2.5,
        )
        best_seller_articles = {str(r.get("article") or "").strip().upper() for r in bs_rows if r.get("article")}
    except Exception:
        pass

    # 3. Kelompokkan ke 11 kategori presisi & ambil kandidat terbaik (+ cadangan 30% bila ada yang habis live)
    buckets: Dict[str, List[Dict[str, Any]]] = {c["id"]: [] for c in AUTO_SHARE_CATEGORIES}
    for r in rows:
        art_u = str(r.get("article") or "").strip().upper()
        if not is_valid_article_code(art_u):
            continue
        cls = classify_suko_garment(r)
        r_copy = dict(r)
        r_copy["_cls"] = cls
        r_copy["_score"] = _score_plan_candidate(r, new_arrival_articles, best_seller_articles)
        # Penalti ringan bila baru dikirim kemarin agar 50 produk hari ini segar, namun tetap tersedia sebagai cadangan
        if art_u in recent_set:
            r_copy["_score"] -= 35.0
        buckets.setdefault(cls["categoryId"], []).append(r_copy)

    for cid in buckets:
        buckets[cid].sort(key=lambda x: float(x.get("_score") or 0.0), reverse=True)

    # Susun tiap kategori secara seimbang antara PROMO, NEW_ARRIVAL, dan NORMAL (SUKO Pick)
    # agar 50 produk dalam 1 hari punya variasi segar (bukan 50 barang clearance sekaligus!)
    balanced_buckets: Dict[str, List[Dict[str, Any]]] = {}
    for cid, b_items in buckets.items():
        promo_p = [x for x in b_items if int(x.get("articleHasPromo") or 0) == 1]
        new_p = [
            x for x in b_items
            if str(x.get("article") or "").strip().upper() in new_arrival_articles
            and int(x.get("articleHasPromo") or 0) == 0
        ]
        norm_p = [
            x for x in b_items
            if int(x.get("articleHasPromo") or 0) == 0
            and str(x.get("article") or "").strip().upper() not in new_arrival_articles
        ]
        mixed_c: List[Dict[str, Any]] = []
        seen_c: set = set()
        max_len_p = max(len(promo_p), len(new_p), len(norm_p), 1)
        for ix in range(max_len_p):
            for sub_pool in (promo_p, new_p, norm_p):
                if ix < len(sub_pool):
                    ak_x = str(sub_pool[ix].get("article") or "").strip().upper()
                    if ak_x not in seen_c:
                        seen_c.add(ak_x)
                        mixed_c.append(sub_pool[ix])
        balanced_buckets[cid] = mixed_c
    buckets = balanced_buckets

    # Hitung kuota per kategori proporsional terhadap `desired_total` (+ buffer 25% untuk filter stok/foto)
    scale = desired_total / 50.0
    cat_quotas: Dict[str, int] = {}
    for c in AUTO_SHARE_CATEGORIES:
        q = max(1, int(round(c["quota50"] * scale)))
        cat_quotas[c["id"]] = q

    # Interleave kandidat lintas kategori agar urutan kirim sepanjang hari bervariasi (tidak 8 kaos berturut-turut!)
    shortlist: List[Dict[str, Any]] = []
    shortlist_arts: set = set()
    max_rounds = max(cat_quotas.values()) + 3
    buffer_limit = min(92, desired_total + 16)

    for rnd in range(max_rounds):
        for c in AUTO_SHARE_CATEGORIES:
            cid = c["id"]
            b_list = buckets.get(cid) or []
            # Izinkan +1 ekstra sebagai cadangan per kategori
            allowed_for_cat = cat_quotas[cid] + (1 if rnd >= cat_quotas[cid] else 0)
            if rnd < len(b_list) and rnd < allowed_for_cat + 1:
                cand = b_list[rnd]
                ak = str(cand.get("article") or "").strip().upper()
                if ak not in shortlist_arts:
                    shortlist_arts.add(ak)
                    shortlist.append(cand)
                    if len(shortlist) >= buffer_limit:
                        break
        if len(shortlist) >= buffer_limit:
            break

    # Jika masih kurang dari buffer_limit, isi dari sisa skor tertinggi kategori utama
    if len(shortlist) < buffer_limit:
        all_rest = sorted(
            [r for b in buckets.values() for r in b if str(r.get("article") or "").strip().upper() not in shortlist_arts],
            key=lambda x: float(x.get("_score") or 0.0),
            reverse=True,
        )
        for cand in all_rest:
            ak = str(cand.get("article") or "").strip().upper()
            shortlist_arts.add(ak)
            shortlist.append(cand)
            if len(shortlist) >= buffer_limit:
                break

    # 4. Tarik seluruh baris varian `Product` untuk shortlist dalam 1 query tunggal!
    art_list = [str(c.get("article") or "").strip() for c in shortlist if c.get("article")]
    variants_by_art: Dict[str, List[Dict[str, Any]]] = {}
    for idx in range(0, len(art_list), 80):
        chunk_a = art_list[idx : idx + 80]
        ph = ",".join("?" for _ in chunk_a)
        v_rows = turso_query(
            f'SELECT sku, article, description, brand, dept, color, size, stok, '
            f'"hargaNormal", "hargaPromo", diskon, "discountType", "toDate", "imageUrl", images '
            f'FROM "Product" WHERE article IN ({ph})',
            tuple(chunk_a),
            timeout=4.0,
        )
        for vr in v_rows:
            ak = str(vr.get("article") or "").strip().upper()
            variants_by_art.setdefault(ak, []).append(vr)

    # 5. Cek cepat apakah server kasir sedang online (1 canary probe <= 2 detik!)
    cookie = get_storehub_cookie("suko", force_refresh=False)
    store_online = False
    if cookie and shortlist:
        test_sku = str(shortlist[0].get("sku") or "").strip()
        if test_sku:
            probe = query_detail("sku", test_sku, cookie, "suko", timeout=2.2)
            if probe.get("auth_failed"):
                fresh = get_storehub_cookie("suko", force_refresh=True)
                if fresh:
                    cookie = fresh
                    probe = query_detail("sku", test_sku, cookie, "suko", timeout=2.2)
            if probe.get("action_expired"):
                if not resolve_action_hashes(cookie=cookie):
                    fresh2 = get_storehub_cookie("suko", force_refresh=True)
                    if fresh2:
                        cookie = fresh2
                        resolve_action_hashes(cookie=cookie)
                probe = query_detail("sku", test_sku, cookie, "suko", timeout=2.2)
            if probe.get("items") and not probe.get("offline"):
                store_online = True
                cookie = probe.get("cookie") or cookie

    # 6. Analisis & verifikasi paralel seluruh kandidat (stok live, harga live, foto warna ready, copywriting garmen)
    db_stmts: List[Tuple[str, Tuple[Any, ...]]] = []

    def _worker(idx_cand: Tuple[int, Dict[str, Any]]) -> Tuple[int, Optional[Dict[str, Any]]]:
        i_pos, c_row = idx_cand
        ak = str(c_row.get("article") or "").strip().upper()
        mode_hint = SHARE_MODES[i_pos % len(SHARE_MODES)]
        local_stmts: List[Tuple[str, Tuple[Any, ...]]] = []
        item = _verify_and_enrich_single_article(
            cand_row=c_row,
            v_rows=variants_by_art.get(ak) or [],
            cookie=cookie,
            store_online=store_online,
            today_wib_str=today_str,
            slot_seed=i_pos,
            share_mode_hint=mode_hint,
            new_arrival_articles=new_arrival_articles,
            db_stmts_out=local_stmts,
            deadline=deadline,
        )
        if item is not None:
            item["_db_stmts"] = local_stmts
        return i_pos, item

    verified_pairs: List[Tuple[int, Dict[str, Any]]] = []
    workers = 12 if store_online else 16
    with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
        futs = [pool.submit(_worker, (idx, c)) for idx, c in enumerate(shortlist)]
        for f in concurrent.futures.as_completed(futs):
            try:
                pos_i, res_it = f.result()
                if res_it is not None:
                    verified_pairs.append((pos_i, res_it))
            except Exception:
                pass

    verified_pairs.sort(key=lambda x: x[0])
    final_items: List[Dict[str, Any]] = []
    for _, it in verified_pairs:
        stmts_it = it.pop("_db_stmts", [])
        db_stmts.extend(stmts_it)
        if len(final_items) < desired_total:
            final_items.append(it)

    if db_stmts:
        try:
            for i in range(0, len(db_stmts), 120):
                turso_pipeline(db_stmts[i : i + 120], timeout=4.0)
        except Exception:
            pass

    sched_times = _compute_slot_schedule_times(
        len(final_items),
        int(cfg.get("autoShareStartHourWib", 9)),
        int(cfg.get("autoShareEndHourWib", 21)),
    )
    cat_breakdown: Dict[str, int] = {}
    live_count = 0
    promo_count = 0
    for idx, it in enumerate(final_items):
        it["slotNo"] = idx + 1
        it["plannedTimeWib"] = sched_times[idx] if idx < len(sched_times) else ""
        cat_breakdown[it["categoryLabel"]] = cat_breakdown.get(it["categoryLabel"], 0) + 1
        if it.get("liveVerified"):
            live_count += 1
        if it.get("shareType") == "PROMO":
            promo_count += 1

    plan_obj = {
        "planDateWib": plan_date_str,
        "generatedAtWib": now_wib.strftime("%d/%m/%Y %H:%M WIB"),
        "targetCount": desired_total,
        "totalPlanned": len(final_items),
        "sentCount": 0,
        "pendingCount": len(final_items),
        "skippedCount": 0,
        "liveVerifiedCount": live_count,
        "promoCount": promo_count,
        "storeOnlineAtBuild": store_online,
        "liveSyncNote": (
            f"Otomatis disinkronkan penuh ke DB & server kasir ({live_count}/{len(final_items)} produk ready)."
            if store_online
            else "Rencana telah disiapkan & foto warna ready disinkronkan; sistem otomatis menyinkronkan harga + stok + deskripsi ke DB tepat sebelum tiap produk di-share!"
        ),
        "categoryBreakdown": cat_breakdown,
        "elapsedMs": int((time.time() - t0) * 1000),
        "items": final_items,
    }
    save_daily_share_plan(plan_obj, storage_write_bytes, storage_read_text=storage_read_text)
    return {"success": True, "plan": plan_obj}


def sync_existing_daily_plan_live(
    cfg: Dict[str, Any],
    turso_query: Callable[..., List[Dict[str, Any]]],
    storage_read_text: Callable[..., Optional[str]],
    storage_write_bytes: Callable[..., Any],
    for_date_wib: Optional[str] = None,
    max_seconds: float = 22.0,
) -> Dict[str, Any]:
    """
    Sinkronkan ulang harga & stok live ke server kasir untuk seluruh slot `PENDING` pada Plan tanggal target!
    """
    t0 = time.time()
    deadline = t0 + max(6.0, min(float(max_seconds or 22.0), 25.0))
    today_str = _wib_now().strftime("%Y-%m-%d")
    target_dt = str(for_date_wib or today_str).strip()
    plan = load_daily_share_plan(storage_read_text, for_date=target_dt)
    if not plan or plan.get("planDateWib") != target_dt or not plan.get("items"):
        return generate_daily_share_plan(
            cfg, turso_query, storage_read_text, storage_write_bytes, for_date_wib=target_dt, max_seconds=max_seconds
        )

    cookie = get_storehub_cookie("suko", force_refresh=False)
    if not cookie:
        return {"success": False, "error": "Sesi server kasir belum tersedia saat ini.", "plan": plan}

    items: List[Dict[str, Any]] = list(plan.get("items") or [])
    pending_indices = [i for i, it in enumerate(items) if it.get("status") == "PENDING"]
    if not pending_indices:
        return {"success": True, "message": "Seluruh produk pada plan hari ini sudah selesai diproses.", "plan": plan}

    # Canary check apakah server toko sedang online
    first_sku = str(items[pending_indices[0]].get("sku") or "").strip()
    probe = query_detail("sku", first_sku, cookie, "suko", timeout=2.2) if first_sku else {"offline": True}
    if probe.get("auth_failed"):
        fresh = get_storehub_cookie("suko", force_refresh=True)
        if fresh:
            cookie = fresh
            probe = query_detail("sku", first_sku, cookie, "suko", timeout=2.2)
    if probe.get("action_expired"):
        if not resolve_action_hashes(cookie=cookie):
            fresh2 = get_storehub_cookie("suko", force_refresh=True)
            if fresh2:
                cookie = fresh2
                resolve_action_hashes(cookie=cookie)
        probe = query_detail("sku", first_sku, cookie, "suko", timeout=2.2)

    if probe.get("offline") or not probe.get("items"):
        return {
            "success": False,
            "storeOffline": True,
            "error": "Server toko sedang tutup (malam hari). Sistem akan otomatis memverifikasi harga & stok live begitu toko buka / sebelum produk dikirim.",
            "plan": plan,
        }

    pend_arts = [str(items[i].get("article") or "").strip() for i in pending_indices if items[i].get("article")]
    variants_by_art: Dict[str, List[Dict[str, Any]]] = {}
    for idx in range(0, len(pend_arts), 80):
        chunk_a = pend_arts[idx : idx + 80]
        ph = ",".join("?" for _ in chunk_a)
        v_rows = turso_query(
            f'SELECT sku, article, description, brand, dept, color, size, stok, '
            f'"hargaNormal", "hargaPromo", diskon, "discountType", "toDate", "imageUrl", images '
            f'FROM "Product" WHERE article IN ({ph})',
            tuple(chunk_a),
            timeout=4.0,
        )
        for vr in v_rows:
            ak = str(vr.get("article") or "").strip().upper()
            variants_by_art.setdefault(ak, []).append(vr)

    db_stmts: List[Tuple[str, Tuple[Any, ...]]] = []
    updated_cnt = 0
    dropped_cnt = 0

    def _sync_slot(slot_idx: int) -> Tuple[int, Optional[Dict[str, Any]], List[Tuple[str, Tuple[Any, ...]]]]:
        old_it = items[slot_idx]
        ak = str(old_it.get("article") or "").strip().upper()
        loc_stmts: List[Tuple[str, Tuple[Any, ...]]] = []
        refreshed = _verify_and_enrich_single_article(
            cand_row=old_it,
            v_rows=variants_by_art.get(ak) or [],
            cookie=cookie,
            store_online=True,
            today_wib_str=today_str,
            slot_seed=slot_idx,
            share_mode_hint=str(old_it.get("shareType") or "NORMAL"),
            new_arrival_articles={ak} if old_it.get("shareType") == "NEW_ARRIVAL" else set(),
            db_stmts_out=loc_stmts,
            deadline=deadline,
        )
        return slot_idx, refreshed, loc_stmts

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        for slot_idx, refreshed, loc_stmts in pool.map(_sync_slot, pending_indices):
            db_stmts.extend(loc_stmts)
            old_it = items[slot_idx]
            if refreshed is None:
                old_it["status"] = "SKIPPED_OUT_OF_STOCK"
                old_it["totalReadyStok"] = 0
                dropped_cnt += 1
            else:
                keep_caption = old_it.get("caption") if old_it.get("captionEdited") else refreshed["caption"]
                refreshed["slotNo"] = old_it.get("slotNo") or (slot_idx + 1)
                refreshed["plannedTimeWib"] = old_it.get("plannedTimeWib") or ""
                refreshed["caption"] = keep_caption
                refreshed["captionEdited"] = bool(old_it.get("captionEdited"))
                items[slot_idx] = refreshed
                updated_cnt += 1

    if db_stmts:
        try:
            for i in range(0, len(db_stmts), 120):
                turso_pipeline(db_stmts[i : i + 120], timeout=4.0)
        except Exception:
            pass

    _recompute_plan_counters(plan)
    plan["storeOnlineAtBuild"] = True
    plan["liveSyncNote"] = (
        f"Sinkron live kasir & DB sukses pukul {_wib_now().strftime('%H:%M WIB')}: "
        f"{updated_cnt} produk ready terverifikasi, {dropped_cnt} produk stok habis otomatis di-skip."
    )
    save_daily_share_plan(plan, storage_write_bytes, storage_read_text=storage_read_text)
    return {"success": True, "updatedCount": updated_cnt, "droppedCount": dropped_cnt, "plan": plan}


def _recompute_plan_counters(plan: Dict[str, Any]) -> None:
    its = plan.get("items") or []
    plan["totalPlanned"] = len(its)
    plan["sentCount"] = sum(1 for x in its if x.get("status") == "SENT")
    plan["pendingCount"] = sum(1 for x in its if x.get("status") == "PENDING")
    plan["skippedCount"] = sum(1 for x in its if str(x.get("status") or "").startswith("SKIPPED"))
    plan["liveVerifiedCount"] = sum(1 for x in its if x.get("liveVerified"))
    plan["promoCount"] = sum(1 for x in its if x.get("shareType") == "PROMO" and not str(x.get("status") or "").startswith("SKIPPED"))


def update_daily_plan_item(
    payload: Dict[str, Any],
    storage_read_text: Callable[..., Optional[str]],
    storage_write_bytes: Callable[..., Any],
) -> Dict[str, Any]:
    target_dt = str(payload.get("planDateWib") or _wib_now().strftime("%Y-%m-%d")).strip()
    plan = load_daily_share_plan(storage_read_text, for_date=target_dt)
    if not plan or not plan.get("items"):
        return {"success": False, "error": "Plan harian pada tanggal tersebut belum dibuat."}
    slot_no = int(payload.get("slotNo") or 0)
    article = str(payload.get("article") or "").strip().upper()
    new_status = str(payload.get("status") or "").strip().upper()
    new_caption = payload.get("caption")

    matched = False
    for it in plan["items"]:
        if (slot_no and int(it.get("slotNo") or 0) == slot_no) or (article and str(it.get("article") or "").upper() == article):
            if isinstance(new_caption, str) and new_caption.strip():
                it["caption"] = new_caption.strip()
                it["captionEdited"] = True
            if new_status in ("PENDING", "SKIPPED_MANUAL"):
                it["status"] = new_status
            matched = True
            break

    if not matched:
        return {"success": False, "error": "Slot produk tidak ditemukan di Plan Harian."}
    _recompute_plan_counters(plan)
    save_daily_share_plan(plan, storage_write_bytes, storage_read_text=storage_read_text)
    return {"success": True, "plan": plan}


def _pre_send_live_gate(
    slot_item: Dict[str, Any],
    turso_query: Callable[..., List[Dict[str, Any]]],
    slot_seed: int,
) -> Tuple[str, Optional[Dict[str, Any]]]:
    """
    GERBANG WAJIB SEBELUM DIKIRIM KE GRUP WA (~0.8 - 1.5 detik):
    ATURAN MUTLAK ANTI-SALAH-HARGA & ANTI-STOK-KOSONG:
    1. Wajib berhasil mengecek harga & stok LIVE ke server kasir (`liveVerified == True`)!
    2. Jika sesi cookie kedaluwarsa (`auth_failed`), otomatis refresh login dulu.
    3. Jika server kasir sedang mati / tutup malam (`SERVER_OFFLINE`), JANGAN PERNAH kirim
       harga/stok yang belum terverifikasi live — tahan slot tetap `PENDING` sampai server online!
    4. Jika stok live di kasir habis (`OUT_OF_STOCK`), tandai `SKIPPED_OUT_OF_STOCK` & lompat ke slot berikutnya!
    """
    art = str(slot_item.get("article") or "").strip()
    v_rows = turso_query(
        'SELECT sku, article, description, brand, dept, color, size, stok, '
        '"hargaNormal", "hargaPromo", diskon, "discountType", "toDate", "imageUrl", images '
        'FROM "Product" WHERE article = ?',
        (art,),
        timeout=3.0,
    )
    cookie = get_storehub_cookie("suko", force_refresh=False)
    if not cookie:
        cookie = get_storehub_cookie("suko", force_refresh=True)
    if not cookie or not slot_item.get("sku"):
        return "SERVER_OFFLINE", None

    sku_str = str(slot_item["sku"])
    pr = query_detail("sku", sku_str, cookie, "suko", timeout=2.2)
    if pr.get("auth_failed"):
        fresh = get_storehub_cookie("suko", force_refresh=True)
        if fresh:
            cookie = fresh
            pr = query_detail("sku", sku_str, cookie, "suko", timeout=2.2)
    if pr.get("action_expired"):
        if not resolve_action_hashes(cookie=cookie):
            fresh2 = get_storehub_cookie("suko", force_refresh=True)
            if fresh2:
                cookie = fresh2
                resolve_action_hashes(cookie=cookie)
        pr = query_detail("sku", sku_str, cookie, "suko", timeout=2.2)

    if pr.get("offline") or not pr.get("items"):
        return "SERVER_OFFLINE", None

    cookie = pr.get("cookie") or cookie
    db_stmts: List[Tuple[str, Tuple[Any, ...]]] = []
    refreshed = _verify_and_enrich_single_article(
        cand_row=slot_item,
        v_rows=v_rows or [slot_item],
        cookie=cookie,
        store_online=True,
        today_wib_str=_wib_now().strftime("%Y-%m-%d"),
        slot_seed=slot_seed,
        share_mode_hint=str(slot_item.get("shareType") or "NORMAL"),
        new_arrival_articles={art.upper()} if slot_item.get("shareType") == "NEW_ARRIVAL" else set(),
        db_stmts_out=db_stmts,
        deadline=time.time() + 4.8,
    )
    if db_stmts:
        try:
            turso_pipeline(db_stmts[:60], timeout=2.5)
        except Exception:
            pass
    if refreshed is None:
        return "OUT_OF_STOCK", None
    if not refreshed.get("liveVerified"):
        return "SERVER_OFFLINE", None
    if slot_item.get("captionEdited") and slot_item.get("caption"):
        if refreshed["priceText"] == slot_item.get("priceText"):
            refreshed["caption"] = slot_item["caption"]
            refreshed["captionEdited"] = True
    refreshed["slotNo"] = slot_item.get("slotNo")
    refreshed["plannedTimeWib"] = slot_item.get("plannedTimeWib", "")
    return "OK", refreshed


def _polish_real_synced_caption_with_ai(
    verified_slot: Dict[str, Any],
    gemini_caller: Optional[Callable[..., Tuple[Optional[str], str]]],
    cfg: Dict[str, Any],
) -> str:
    """
    Setelah produk di-sinkron live (harga, stok warna/size, & foto warna ready sudah masuk DB),
    AI Copywriter merangkai 2 kalimat deskripsi produk yang akurat memahami kondisi REAL saat itu!
    Blok judul, warna ready, ukuran ready, dan harga TETAP dikunci Python agar 0% salah angka.
    """
    base_caption = str(verified_slot.get("caption") or "").strip()
    if not gemini_caller or verified_slot.get("captionEdited"):
        return base_caption

    lines = base_caption.splitlines()
    if len(lines) < 4:
        return base_caption
    header_line = lines[0]
    # Ambil blok bawah mulai dari `Pilihan warna:` / `Ukuran tersedia:` / `Harga`
    tail_idx = next(
        (i for i, ln in enumerate(lines[1:], start=1) if ln.startswith(("Pilihan warna:", "Ukuran tersedia:", "~Rp", "*Harga", "*Promo"))),
        -1,
    )
    if tail_idx <= 0:
        return base_caption
    tail_block = "\n".join(lines[tail_idx:]).strip()

    tech_badge = detect_fabric_tech_badge(verified_slot.get("description") or "", verified_slot.get("dept") or "")
    sys_prompt = (
        "Kamu adalah Copywriter resmi brand fashion minimalis modern SUKO Official Store PTC Surabaya. "
        "Tulis TEPAT 2 kalimat pendek (maks 210 karakter total) yang menjelaskan daya tarik produk di bawah secara hangat, natural, elegan, dan sesuai jenis pakaian aslinya.\n"
        "ATURAN MUTLAK:\n"
        "1. HANYA tulis 2 kalimat isi deskripsi. JANGAN tulis judul, warna, ukuran, sapaan, atau harga.\n"
        "2. Sesuaikan 100% dengan jenis barang (jika Kaos/T-Shirt bahas kaos harian, DILARANG KERAS menyebut kata Essential/dalaman kecuali memang Innerwear!).\n"
        "3. DILARANG menyebut angka qty stok, SKU, kode artikel, atau nama sumber internal."
    )
    usr_prompt = (
        f"Kategori Akurat: {verified_slot.get('categoryLabel')}\n"
        f"Nama Produk: {verified_slot.get('title')}\n"
        f"Bahan/Fitur Terverifikasi: {tech_badge or 'Potongan clean minimalis nyaman harian'}\n"
        f"Warna Ready Saat Ini: {', '.join(verified_slot.get('readyColors') or [])}\n"
        "Tulis 2 kalimat deskripsi:"
    )
    try:
        raw_txt, _ = gemini_caller(
            system_prompt=sys_prompt,
            user_prompt=usr_prompt,
            cfg=cfg,
            max_tokens=130,
            temperature=0.55,
        )
        cleaned = re.sub(r"\s+", " ", str(raw_txt or "").strip().strip('"').strip("'")).strip()
        if (
            40 <= len(cleaned) <= 260
            and not re.search(r"\b(stok|sku|tersisa|pcs|rupiah|rp\s*\d|mengganggu|mds|storehub|matahari|shopify)\b", cleaned, re.I)
            and not ("essential" in cleaned.lower() and verified_slot.get("subType") not in ("INNER_TOP", "BOXER_UNDERWEAR", "SOCKS"))
        ):
            return f"{header_line}\n\n{cleaned}\n\n{tail_block}".strip()
    except Exception:
        pass
    return base_caption


def pick_and_build_auto_share(
    cfg: Dict[str, Any],
    turso_query: Callable[..., List[Dict[str, Any]]],
    storage_read_text: Callable[..., Optional[str]],
    storage_write_bytes: Callable[..., Any],
    gemini_caller: Optional[Callable[..., Tuple[Optional[str], str]]] = None,
    force_now: bool = False,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """
    Alur Otomatis Penuh:
    1. Ambil seluruh grup yang sedang `AKTIF` di daftar Whitelist Grup (`resolve_active_share_groups`).
       Jika sebuah grup di-klik `Jeda`, grup tersebut otomatis tidak dikirimi!
    2. Baca Rencana Produk Hari Ini (atau buat otomatis jika belum ada).
    3. BEFORE SHARE AUTO-SYNC: Sinkronkan produk terpilih ke server kasir & update DB `Product` + `CatalogArticle`
       terlebih dahulu (harga, stok, gambar warna ready), lalu rangkai deskripsi sesuai kondisi REAL saat itu!
    """
    now_wib = _wib_now()
    today_str = now_wib.strftime("%Y-%m-%d")
    now_ms = int(time.time() * 1000)
    st = load_auto_share_state(storage_read_text)

    enabled = bool(cfg.get("autoShareEnabled", True))
    active_groups = resolve_active_share_groups(cfg)
    interval_mins = max(5, min(180, int(cfg.get("autoShareIntervalMinutes") or 20)))

    manual_pending = int(st.get("manualTriggerAt") or 0) > int(st.get("lastSharedAtMs") or 0)
    is_manual = bool(force_now or manual_pending)

    if not active_groups:
        return {
            "success": True,
            "shouldSend": False,
            "reason": "NO_ACTIVE_WHITELIST_GROUP (Aktifkan minimal 1 grup di tab Koneksi & Grup WA)",
            "state": st,
        }

    target_gid = active_groups[0]["id"]
    target_gname = ", ".join(g["name"] for g in active_groups[:3])

    if not is_manual and not dry_run:
        if not enabled:
            return {"success": True, "shouldSend": False, "reason": "AUTO_SHARE_DISABLED", "state": st}
        elapsed_ms = now_ms - int(st.get("lastSharedAtMs") or 0)
        if elapsed_ms < (interval_mins * 60 * 1000 - 10_000):
            rem_sec = int(((interval_mins * 60 * 1000) - elapsed_ms) / 1000)
            return {
                "success": True,
                "shouldSend": False,
                "reason": f"COOLDOWN ({rem_sec}s lagi)",
                "state": st,
            }

    # Pastikan Rencana Share Hari Ini tersedia (jika sudah disiapkan H-1 kemarin malam, langsung terpakai!)
    plan = load_daily_share_plan(storage_read_text, for_date=today_str)
    if not plan or plan.get("planDateWib") != today_str or not plan.get("items"):
        gen_res = generate_daily_share_plan(
            cfg=cfg,
            turso_query=turso_query,
            storage_read_text=storage_read_text,
            storage_write_bytes=storage_write_bytes,
            for_date_wib=today_str,
            max_seconds=20.0,
        )
        plan = gen_res.get("plan")
        if not plan or not plan.get("items"):
            return {"success": False, "shouldSend": False, "reason": "PLAN_GENERATION_EMPTY", "state": st}

    batch_count = max(1, min(5, int(st.get("manualTriggerCount") or 1))) if (is_manual and not dry_run) else 1

    built_items: List[Dict[str, Any]] = []
    plan_dirty = False
    server_offline_blocked = False

    for idx, slot in enumerate(plan.get("items") or []):
        if slot.get("status") != "PENDING":
            continue
        if len(built_items) >= batch_count:
            break

        # BEFORE SHARE AUTO-SYNC: Sinkronkan penuh harga, stok, & gambar ke DB dulu sebelum menyusun deskripsi & kirim!
        if dry_run:
            gate_status, verified_slot = "OK", slot
        else:
            gate_status, verified_slot = _pre_send_live_gate(slot, turso_query, idx)

        if gate_status == "SERVER_OFFLINE":
            server_offline_blocked = True
            break

        if gate_status == "OUT_OF_STOCK" or verified_slot is None:
            slot["status"] = "SKIPPED_OUT_OF_STOCK"
            slot["totalReadyStok"] = 0
            plan_dirty = True
            continue

        # Poles deskripsi dengan pemahaman kondisi real produk yang baru saja tersinkron ke DB!
        if not dry_run and gemini_caller:
            verified_slot["caption"] = _polish_real_synced_caption_with_ai(verified_slot, gemini_caller, cfg)

        if not dry_run:
            verified_slot["status"] = "SENT"
            verified_slot["sentAtWib"] = now_wib.strftime("%H:%M WIB")
            plan["items"][idx] = verified_slot
            plan_dirty = True

        hist_entry = {
            "id": f"sh_{now_ms}_{verified_slot['article'][:8]}",
            "slotNo": verified_slot.get("slotNo") or (idx + 1),
            "wibTime": now_wib.strftime("%d/%m %H:%M WIB"),
            "article": verified_slot["article"],
            "sku": verified_slot["sku"],
            "title": verified_slot["title"],
            "categoryId": verified_slot["categoryId"],
            "categoryLabel": verified_slot["categoryLabel"],
            "shareType": verified_slot["shareType"],
            "priceText": verified_slot["priceText"],
            "imageUrl": verified_slot["imageUrl"],
            "liveVerified": bool(verified_slot.get("liveVerified")),
            "targetGroupName": target_gname,
            "copyEngine": "suko-pre-share-autosync-v3",
            "isManual": is_manual,
        }
        built_items.append(
            {
                "caption": verified_slot["caption"],
                "imageUrl": verified_slot["imageUrl"],
                "fallbackImages": verified_slot.get("fallbackImages") or [],
                "meta": hist_entry,
            }
        )

    if plan_dirty and not dry_run:
        _recompute_plan_counters(plan)
        save_daily_share_plan(plan, storage_write_bytes, storage_read_text=storage_read_text)

    if not built_items:
        if server_offline_blocked:
            return {
                "success": True,
                "shouldSend": False,
                "reason": "WAITING_STORE_SERVER_ONLINE (Menunggu server kasir online agar sinkron harga & stok akurat)",
                "state": st,
                "plan": plan,
            }
        return {"success": True, "shouldSend": False, "reason": "DAILY_PLAN_COMPLETED", "state": st, "plan": plan}

    if not dry_run:
        new_articles = [item["meta"]["article"] for item in built_items]
        existing_recent = [a for a in (st.get("recentArticles") or []) if str(a).upper() not in set(new_articles)]
        st["recentArticles"] = new_articles + existing_recent
        st["lastSharedAtMs"] = now_ms
        st["manualTriggerAt"] = 0
        st["todayDateWib"] = today_str
        st["todayCount"] = int(st.get("todayCount") or 0) + len(built_items)
        new_hist = [item["meta"] for item in reversed(built_items)]
        st["history"] = new_hist + list(st.get("history") or [])
        save_auto_share_state(st, storage_write_bytes)

    first = built_items[0]
    return {
        "success": True,
        "shouldSend": True,
        "targetGroups": active_groups,
        "targetGroupId": target_gid,
        "targetGroupName": target_gname,
        "count": len(built_items),
        "items": built_items,
        "caption": first["caption"],
        "imageUrl": first["imageUrl"],
        "fallbackImages": first["fallbackImages"],
        "meta": first["meta"],
        "state": st,
    }


def get_auto_share_ui_summary(
    cfg: Dict[str, Any],
    storage_read_text: Callable[..., Optional[str]],
) -> Dict[str, Any]:
    st = load_auto_share_state(storage_read_text)
    now_wib = _wib_now()
    today_str = now_wib.strftime("%Y-%m-%d")
    tomorrow_str = (now_wib + timedelta(days=1)).strftime("%Y-%m-%d")
    store = _load_all_plans_store(storage_read_text)
    today_plan = store.get(today_str)
    tomorrow_plan = store.get(tomorrow_str)
    active_groups = resolve_active_share_groups(cfg)

    next_pending = None
    if today_plan:
        for it in (today_plan.get("items") or []):
            if it.get("status") == "PENDING":
                next_pending = it
                break

    next_cat = (
        {"id": next_pending["categoryId"], "label": next_pending["categoryLabel"], "short": next_pending["categoryLabel"]}
        if next_pending
        else AUTO_SHARE_CATEGORIES[int(st.get("nextCategoryIdx") or 0) % len(AUTO_SHARE_CATEGORIES)]
    )
    next_mode = str(next_pending.get("shareType")) if next_pending else SHARE_MODES[int(st.get("nextModeIdx") or 0) % len(SHARE_MODES)]

    return {
        "enabled": bool(cfg.get("autoShareEnabled", True)),
        "dailyTargetCount": int(cfg.get("autoShareDailyTarget") or DEFAULT_DAILY_TARGET),
        "activeShareGroups": active_groups,
        "targetGroupId": active_groups[0]["id"] if active_groups else "",
        "targetGroupName": ", ".join(g["name"] for g in active_groups) if active_groups else "Belum ada grup aktif",
        "intervalMinutes": int(cfg.get("autoShareIntervalMinutes") or 20),
        "startHourWib": int(cfg.get("autoShareStartHourWib", 9)),
        "endHourWib": int(cfg.get("autoShareEndHourWib", 21)),
        "todayDateWib": today_str,
        "tomorrowDateWib": tomorrow_str,
        "todayCount": int(st.get("todayCount") or 0),
        "lastSharedAtMs": int(st.get("lastSharedAtMs") or 0),
        "recentCount": len(st.get("recentArticles") or []),
        "nextCategory": next_cat,
        "nextMode": next_mode,
        "nextSlot": {
            "slotNo": next_pending.get("slotNo"),
            "title": next_pending.get("title"),
            "article": next_pending.get("article"),
            "priceText": next_pending.get("priceText"),
        } if next_pending else None,
        "dailyPlan": today_plan,
        "tomorrowPlan": tomorrow_plan,
        "categories": AUTO_SHARE_CATEGORIES,
        "history": (st.get("history") or [])[:12],
    }
