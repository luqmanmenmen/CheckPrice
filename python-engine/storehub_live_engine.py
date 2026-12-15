"""
storehub_live_engine.py
=============================================================================
PURE PYTHON REAL-TIME LIVE SCAN & STOCK ENGINE (0% External Pip Dependencies!)
Berjalan kilat (< 2,5 detik) di Vercel Python Function (`api/py_live.py` — sin1)
sekaligus dapat di-import langsung oleh GitHub Actions (`python-engine/`).

Fitur Inti:
1. 100% Stdlib Python (`urllib`, `concurrent.futures`, `json`, `re`, `base64`)
   -> Cold start < 300ms, bundle < 1 MB, tanpa `pandas` / dependency berat!
2. Routing Toko 100% Deterministik Berbasis Brand/Dept (ANTI RANCU SAAT STOK 0):
   - Brand/Dept mengandung SUKO -> akun role SUKO (`M223515`)
   - Brand/Dept mengandung ZES  -> slot akun role ZES
   - Selain itu (Multibrand)    -> akun role Mu+Ku (`M223708`)
3. Hard Deadline Cap (Max 6,5 detik) agar barcode tidak dikenal tidak pernah hang!
4. Turbo Matrix `checkItemStock` (1 tembakan = semua warna × ukuran dalam ~80ms)
   + Live Promo `checkItemPromotion` + Foto Studio Matahari (Filter Logo Abu-Abu).
5. Simpan langsung ke Turso Cloud (`Product` + `BarcodeAlias` + `CatalogArticle`)
   via HTTP Pipeline v2 + catat `analytics/hot-scan-seeds.json` untuk GitHub Burst.
=============================================================================
"""

from __future__ import annotations

import base64
import concurrent.futures
import html
import json
import os
import re
import ssl
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from typing import Any, Dict, List, Optional, Tuple

STOREHUB_BASE = "https://storehub.mdsretailing.id"
LOGIN_URL = f"{STOREHUB_BASE}/login?next=%2F"
ITEM_CHECKER_URL = f"{STOREHUB_BASE}/item-checker"

ACTION_HASHES: Dict[str, str] = {
    "login": "606d4438288d700dfae28726934400d536a01fcbcd",
    "detail": "6020ad25b1f03a307e4ab804046d166b2393d2aa6d",
    "stock": "60ae2238dc04a883d68325c4974e1529514d8ad477",
    "promo": "60309554b55fa264734bdb6b57a739c246d661642a",
}
_ACTION_HASH_STORAGE_PATH = "secrets/storehub_action_hashes.json"
_HASH_CACHE_TS = 0.0

NEXT_ROUTER_STATE_TREE = (
    "%5B%22%22%2C%7B%22children%22%3A%5B%22(app)%22%2C%7B%22children%22%3A%5B%22item-checker%22%2C"
    "%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%2Cnull%2Cnull%2C0%5D%7D%2Cnull%2Cnull%2C0%5D%7D"
    "%2Cnull%2Cnull%2C4%5D%7D%2Cnull%2C%22refetch%22%2C24%5D"
)

MOBILE_UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15"

ACCOUNT_PROFILES: Dict[str, Dict[str, str]] = {
    "suko": {
        "label": "SUKO",
        "username": os.environ.get("MDS_USERNAME") or "M223515",
        "password": os.environ.get("MDS_PASSWORD") or "Luqmen123!",
        "tz": "Asia/Jakarta",
        "storage_path": "secrets/mds_cookie.txt",
        "env_cookie": "MDS_SESSION_COOKIE",
    },
    "muku": {
        "label": "Mu+Ku",
        "username": os.environ.get("MDS_MUKU_USERNAME") or "M223708",
        "password": os.environ.get("MDS_MUKU_PASSWORD") or "Aurel_28",
        "tz": "Asia/Jakarta",
        "storage_path": "secrets/mds_cookie_muku.txt",
        "env_cookie": "MDS_MUKU_SESSION_COOKIE",
    },
}

# Cache sesi ringan di memori warm Vercel container
_COOKIE_CACHE: Dict[str, Tuple[str, float]] = {}
_COOKIE_TTL_SEC = 10 * 60
_SSL_CTX = ssl.create_default_context()

# Sidik jari logo Matahari abu-abu (281x363 px)
_JUNK_CONTENT_LENGTHS = {2238, 3163}
_UUID_PLACEHOLDER_RE = re.compile(
    r"/files/product_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:jpe?g|png|webp)(?:\?|$)",
    re.IGNORECASE,
)


class _NoRedirectHandler(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


_NO_REDIRECT_OPENER = urllib.request.build_opener(
    urllib.request.HTTPSHandler(context=_SSL_CTX),
    _NoRedirectHandler(),
)
_STD_OPENER = urllib.request.build_opener(
    urllib.request.HTTPSHandler(context=_SSL_CTX),
)


# ─────────────────────────────────────────────────────────────────────────────
#  1. UTILITAS NORMALISASI & HARGA (ANTI INFLASI 6-DESIMAL ERP!)
# ─────────────────────────────────────────────────────────────────────────────

def utc_iso_now() -> str:
    dt = datetime.now(timezone.utc)
    return dt.strftime("%Y-%m-%dT%H:%M:%S.") + f"{dt.microsecond // 1000:03d}Z"


def calculate_ean13_check_digit(digits12: str) -> str:
    if len(digits12) != 12 or not digits12.isdigit():
        return ""
    total = sum(int(d) * (1 if i % 2 == 0 else 3) for i, d in enumerate(digits12))
    return str((10 - (total % 10)) % 10)


def normalize_code_key(raw: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(raw or "").strip().upper())


def parse_retail_price(raw: Any) -> Optional[int]:
    if raw is None or isinstance(raw, bool):
        return None
    if isinstance(raw, (int, float)):
        val = int(round(float(raw)))
    else:
        s = str(raw).strip()
        if not s:
            return None
        if re.match(r"^-?\d+\.\d+$", s):
            try:
                val = int(round(float(s)))
            except Exception:
                return None
        elif re.match(r"^-?\d{1,3}(?:\.\d{3})+(?:,\d+)?$", s):
            cleaned = s.split(",")[0].replace(".", "")
            val = int(cleaned) if cleaned.lstrip("-").isdigit() else 0
        elif re.match(r"^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$", s):
            cleaned = s.split(".")[0].replace(",", "")
            val = int(cleaned) if cleaned.lstrip("-").isdigit() else 0
        else:
            s_cut = re.sub(r"[.,]\d+$", "", s)
            digits = re.sub(r"[^0-9]", "", s_cut)
            if not digits:
                return None
            val = int(digits)

    if val <= 0:
        return None
    # Guard anti-inflasi 6-desimal (.000000 -> x1.000.000)
    if val >= 1_000_000_000 and val % 1_000_000 == 0:
        val = val // 1_000_000
    return val if 500 <= val < 500_000_000 else None


def parse_stock_int(raw: Any) -> Optional[int]:
    if raw is None or isinstance(raw, bool):
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        return int(round(float(s)))
    except Exception:
        return None


_INVALID_ARTICLE_EXACT = {
    "",
    "0",
    "00",
    "000",
    "-",
    "--",
    ".",
    "/",
    "N/A",
    "NA",
    "NONE",
    "NULL",
    "UNDEFINED",
    "PRODUK BARU",
    "NO STYLE",
    "NO ARTICLE",
    "UNKNOWN",
    "DEFAULT",
    "ITEM TIDAK DIGUNAKAN",
    "ITEM TIDAK DAPAT",
    "TIDAK DIGUNAKAN",
    "TIDAK DI GUNAKAN",
}


def is_valid_article_code(raw: Any, own_sku: str = "") -> bool:
    s = str(raw or "").strip()
    if len(s) < 2:
        return False
    up = s.upper()
    if up in _INVALID_ARTICLE_EXACT or "DUMMY" in up or "TIDAK DIGUNAKAN" in up or "TIDAK DI GUNAKAN" in up:
        return False
    if re.fullmatch(r"[0\-_./\s]+", up):
        return False
    if own_sku and up == str(own_sku).strip().upper():
        return False
    return True


def sanitize_article_code(raw: Any, own_sku: str = "") -> str:
    s = str(raw or "").strip()
    return s if is_valid_article_code(s, own_sku=own_sku) else ""


def is_ignored_dummy_row(row: Dict[str, Any]) -> bool:
    desc_up = str(row.get("description") or row.get("Description") or "").strip().upper()
    art_up = str(row.get("article") or row.get("StyleCode") or "").strip().upper()
    return (
        "SKU DUMMY" in desc_up
        or "ITEM TIDAK DIGUNAKAN" in desc_up
        or "ITEM TIDAK DAPAT" in desc_up
        or "TIDAK DI GUNAKAN" in desc_up
        or "DUMMYZES" in desc_up
        or "DUMMY" in art_up
    )


def _extract_item_color(item: Optional[Dict[str, Any]], fallback: str = "") -> Optional[str]:
    if isinstance(item, dict):
        for k in ("COLOR", "Color", "ColorDesc", "ColorName", "ItemColor", "color"):
            v = str(item.get(k) or "").strip()
            if v and v.upper() not in ("NONE", "NULL", "-", "N/A"):
                return v
        desc = str(item.get("Description") or item.get("ItemDescription") or item.get("description") or "").strip()
        parts = [p.strip() for p in desc.split(":")]
        if len(parts) >= 2 and parts[1] and parts[1].upper() not in ("NONE", "NULL", "-"):
            return parts[1]
    fb = str(fallback or "").strip()
    return fb if fb and fb.upper() not in ("NONE", "NULL", "-") else None


def _extract_item_size(item: Optional[Dict[str, Any]], fallback: str = "") -> Optional[str]:
    if isinstance(item, dict):
        for k in ("SIZE", "Size", "SizeDesc", "SizeName", "ItemSize", "size"):
            v = str(item.get(k) or "").strip()
            if v and v.upper() not in ("NONE", "NULL", "-", "N/A"):
                return v
        desc = str(item.get("Description") or item.get("ItemDescription") or item.get("description") or "").strip()
        parts = [p.strip() for p in desc.split(":")]
        if len(parts) >= 3 and parts[2] and parts[2].upper() not in ("NONE", "NULL", "-"):
            return parts[2]
    fb = str(fallback or "").strip()
    return fb if fb and fb.upper() not in ("NONE", "NULL", "-") else None


def _extract_item_price(item: Optional[Dict[str, Any]]) -> Optional[int]:
    if not isinstance(item, dict):
        return None
    for k in ("RetailPrice", "RETAILPRICE", "Price", "PRICE", "UnitPrice", "NormalPrice"):
        if item.get(k) is not None:
            parsed = parse_retail_price(item.get(k))
            if parsed is not None and parsed > 0:
                return parsed
    return None


def _extract_item_stock(item: Optional[Dict[str, Any]]) -> Optional[int]:
    if not isinstance(item, dict):
        return None
    for k in ("StockOnHand", "STOCKONHAND", "stockOnHand", "SOH"):
        if k in item and item.get(k) is not None:
            parsed = parse_stock_int(item.get(k))
            if parsed is not None:
                return parsed
    return None


def normalize_sub_brand_key(brand: str = "", dept: str = "", style_code: str = "", desc: str = "") -> str:
    """Normalisasi nama sub-brand & singkatan kode departemen ERP (mis. CNX -> CONNEXION, NVD -> NEVADA)."""
    b_up = str(brand or "").strip().upper()
    d_up = str(dept or "").strip().upper()
    s_up = str(style_code or "").strip().upper()
    combined = f"{b_up} {d_up} {desc}".upper()
    tokens = set(re.findall(r"[A-Z0-9&]+", f"{b_up} {d_up}"))

    if "MUKU" in combined or "MU+KU" in combined or s_up.startswith("MK-") or "-MK" in s_up:
        return "MUKU"
    if "ZES" in tokens or "ZES" in b_up or "ZES" in d_up:
        return "ZES"
    if "SUKO" in combined:
        return "SUKO"
    if "MAXMURAH" in combined or "MAX MURAH" in combined or "MXM" in tokens:
        return "MAXMURAH"
    if "NAYOUNG" in combined or "NA-YOUNG" in combined or b_up == "ELFORMULA":
        return "NAYOUNG"
    if "BYRCH" in combined:
        return "BYRCH & CO"
    if "ST YVES" in combined or "ST. YVES" in combined or "SAINT YVES" in combined or "STY" in tokens:
        return "ST YVES"
    if "LITTLE M" in combined or "LTLM" in tokens:
        return "LITTLE M"
    if "CONNEXION" in combined or "CNX" in tokens or s_up.startswith("CK"):
        return "CONNEXION"
    if "NEVADA" in combined or "NVD" in tokens or "NEV" in tokens:
        return "NEVADA"
    if "STANLEY ADAMS" in combined or "STANLEY" in tokens:
        return "STANLEY ADAMS"
    if "COLE" in tokens:
        return "COLE"
    if "VOLO" in tokens or "VLO" in tokens:
        return "VOLO"
    if "PIPA" in tokens:
        return "PIPA"
    if "SUPER T" in combined:
        return "SUPER T"
    if "DETAILS" in tokens or "DTL" in tokens:
        return "DETAILS"
    if "PHENOMENAL" in combined:
        return "PHENOMENAL"
    if "AMERICAN JEANS" in combined or "AMJ" in tokens:
        return "AMERICAN JEANS"
    if "TRISSE" in tokens:
        return "TRISSE"
    if "FLADEO" in tokens:
        return "FLADEO"
    if "YONGKI" in combined:
        return "YONGKI KOMALADI"
    if "SAVRO" in tokens or "SAVRO" in combined:
        return "SAVRO"
    if "ANNISA" in tokens:
        return "ANNISA"
    if "DISNEY" in combined or d_up == "THATS DONALD":
        return "DISNEY"
    if d_up in ("GABS", "THE GABS") or b_up in ("GABS", "THE GABS"):
        return "GABS"
    if d_up.startswith("EXIT") or b_up.startswith("EXIT"):
        return "EXIT"
    if d_up.startswith("LICENSE") or b_up == "CHARACTER" or d_up == "CHARACTER":
        return "CHARACTER"
    return ""


def normalize_brand_and_dept(item: Dict[str, Any]) -> Tuple[str, str]:
    raw_group = str(item.get("Brand") or item.get("GroupName") or item.get("brand") or "").strip()
    raw_dept = str(
        item.get("DeptName") or item.get("Department") or item.get("dept") or raw_group or "LUQMAN ORG"
    ).strip()
    raw_sub = str(item.get("SubclassName") or item.get("ClassName") or "").strip()
    raw_style = str(item.get("StyleCode") or item.get("styleCode") or "").strip().upper()
    raw_desc = str(item.get("Description") or item.get("ItemDescription") or "").strip().upper()

    mapped = normalize_sub_brand_key(raw_group, raw_dept, raw_style, f"{raw_sub} {raw_desc}")
    if mapped:
        brand = mapped
    elif raw_sub and raw_dept.upper().startswith("AOS"):
        brand = raw_sub
    else:
        brand = raw_dept if (raw_dept and raw_dept not in ("MDS RETAIL", "LUQMAN ORG")) else (raw_group or "MUKU")

    return brand, raw_dept


def resolve_store_group(brand: str = "", dept: str = "", description: str = "") -> str:
    """Klasifikasi 100% deterministik: SUKO | ZES | MUKU."""
    b_up = f"{brand} {dept}".upper()
    if "SUKO" in b_up:
        return "SUKO"
    if "ZES" in b_up:
        return "ZES"
    if "SUKO" in (description or "").upper():
        return "SUKO"
    return "MUKU"


def resolve_owner_account(brand: str = "", dept: str = "", description: str = "") -> str:
    grp = resolve_store_group(brand, dept, description)
    return "suko" if grp == "SUKO" else "muku"


def classify_category_key(description: str = "", dept: str = "") -> str:
    txt = f"{description} {dept}".upper()
    if any(k in txt for k in ("JACKET", "JAKET", "HOODIE", "SWEATER", "CARDIGAN", "COAT", "BLAZER", "OUTER", "VEST", "KNIT")):
        return "JAKET"
    if any(k in txt for k in ("DRESS", "SKIRT", "ROK", "JUMPSUIT", "GAMIS", "KAFTAN", "TUNIK", "TUNIC")):
        return "DRESS_ROK"
    if any(k in txt for k in ("PANT", "JEANS", "DENIM", "CHINO", "TROUSER", "SHORT", "CELANA", "JOGGER", "LEGGING", "CULOTTE")):
        return "CELANA"
    if any(k in txt for k in ("SHOE", "SANDAL", "SEPATU", "SLIPPER", "SNEAKER", "LOAFER", "HEELS", "BOOTS", "FLATS")):
        return "SEPATU_SANDAL"
    if any(k in txt for k in ("BAG", "TAS", "WALLET", "DOMPET", "BELT", "CAP", "HAT", "TOPI", "POUCH", "BACKPACK", "SOCK", "KAOS KAKI")):
        return "TAS_AKSESORIS"
    if any(k in txt for k in ("SERUM", "CREAM", "LOTION", "LIP", "PERFUME", "PARFUM", "BEAUTY", "COSMETIC", "MASK", "TONER", "CLEANSER")):
        return "BEAUTY"
    if any(k in txt for k in ("BOXER", "BRIEF", "BRA", "PANTY", "UNDERWEAR", "SLEEP", "PAJAMA", "PIYAMA", "SINGLET")):
        return "TIDUR_DALAM"
    if any(k in txt for k in ("SPORT", "ACTIVE", "GYM", "RUNNING", "WORKOUT")):
        return "SPORT"
    if any(k in txt for k in ("SHIRT", "TEE", "T-SHIRT", "TOP", "BLOUSE", "POLO", "KAOS", "KEMEJA", "TANK", "CROP", "CAMI")):
        return "ATASAN"
    return "OTHER"


# ─────────────────────────────────────────────────────────────────────────────
#  2. TURSO CLOUD HTTP PIPELINE v2 CLIENT (0% External Deps, ~25ms dari sin1!)
# ─────────────────────────────────────────────────────────────────────────────

def _get_turso_creds() -> Tuple[str, str]:
    url = (os.environ.get("TURSO_DATABASE_URL") or "").strip()
    token = (os.environ.get("TURSO_AUTH_TOKEN") or "").strip()
    if url.startswith("libsql://"):
        url = "https://" + url[len("libsql://"):]
    return url.rstrip("/"), token


def _to_hrana_arg(val: Any) -> Dict[str, Any]:
    if val is None:
        return {"type": "null"}
    if isinstance(val, bool):
        return {"type": "integer", "value": "1" if val else "0"}
    if isinstance(val, int):
        return {"type": "integer", "value": str(val)}
    if isinstance(val, float):
        return {"type": "float", "value": val}
    if isinstance(val, (list, dict)):
        return {"type": "text", "value": json.dumps(val, ensure_ascii=False)}
    return {"type": "text", "value": str(val)}


def _from_hrana_cell(cell: Dict[str, Any]) -> Any:
    t = cell.get("type")
    if t == "null" or "value" not in cell:
        return None
    v = cell["value"]
    if t == "integer":
        try:
            return int(v)
        except Exception:
            return v
    if t == "float":
        try:
            return float(v)
        except Exception:
            return v
    return v


def turso_pipeline(statements: List[Tuple[str, Tuple[Any, ...]]], timeout: float = 8.0) -> List[List[Dict[str, Any]]]:
    url, token = _get_turso_creds()
    if not url or not token or not statements:
        return [[] for _ in statements]
    requests_list: List[Dict[str, Any]] = []
    for sql, params in statements:
        stmt_obj: Dict[str, Any] = {"sql": sql}
        if params:
            stmt_obj["args"] = [_to_hrana_arg(p) for p in params]
        requests_list.append({"type": "execute", "stmt": stmt_obj})
    requests_list.append({"type": "close"})

    body = json.dumps({"requests": requests_list}).encode("utf-8")
    req = urllib.request.Request(
        f"{url}/v2/pipeline",
        data=body,
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    with _STD_OPENER.open(req, timeout=timeout) as resp:
        data = json.loads(resp.read().decode("utf-8"))

    out: List[List[Dict[str, Any]]] = []
    for res_item in (data.get("results") or [])[: len(statements)]:
        if res_item.get("type") != "ok":
            out.append([])
            continue
        result = ((res_item.get("response") or {}).get("result")) or {}
        cols = [c.get("name") for c in (result.get("cols") or [])]
        rows_raw = result.get("rows") or []
        parsed_rows: List[Dict[str, Any]] = []
        for r in rows_raw:
            parsed_rows.append({cols[i]: _from_hrana_cell(r[i]) for i in range(min(len(cols), len(r)))})
        out.append(parsed_rows)
    return out


def turso_query(sql: str, params: Tuple[Any, ...] = (), timeout: float = 6.0) -> List[Dict[str, Any]]:
    res = turso_pipeline([(sql, params)], timeout=timeout)
    return res[0] if res else []


def storage_read_text(path: str, timeout: float = 3.0) -> Optional[str]:
    clean = path.strip().lstrip("/")
    rows = turso_query(
        'SELECT "dataBase64" FROM "StorageChunk" WHERE path = ? ORDER BY "chunkIndex" ASC',
        (clean,),
        timeout=timeout,
    )
    if not rows:
        return None
    parts = [base64.b64decode(str(r.get("dataBase64") or "")) for r in rows]
    return b"".join(parts).decode("utf-8", errors="ignore")


def storage_write_bytes(path: str, payload: bytes, content_type: str = "application/json", timeout: float = 5.0) -> None:
    clean = path.strip().lstrip("/")
    chunk_size = 1_500_000
    chunks = [payload[i : i + chunk_size] for i in range(0, len(payload), chunk_size)] or [b""]
    now = utc_iso_now()
    stmts: List[Tuple[str, Tuple[Any, ...]]] = [
        ('DELETE FROM "StorageChunk" WHERE path = ?', (clean,)),
    ]
    for idx, ch in enumerate(chunks):
        stmts.append(
            (
                'INSERT INTO "StorageChunk" (path, "chunkIndex", "dataBase64") VALUES (?, ?, ?)',
                (clean, idx, base64.b64encode(ch).decode("ascii")),
            )
        )
    stmts.append(
        (
            'INSERT INTO "StorageObject" (path, "contentType", "sizeBytes", "chunkCount", "updatedAt") '
            'VALUES (?, ?, ?, ?, ?) '
            'ON CONFLICT(path) DO UPDATE SET '
            '"contentType"=excluded."contentType", "sizeBytes"=excluded."sizeBytes", '
            '"chunkCount"=excluded."chunkCount", "updatedAt"=excluded."updatedAt"',
            (clean, content_type, len(payload), len(chunks), now),
        )
    )
    turso_pipeline(stmts, timeout=timeout)


def _deserialize_product_row(row: Dict[str, Any]) -> Dict[str, Any]:
    out = dict(row)
    imgs_raw = out.get("images")
    if isinstance(imgs_raw, str):
        try:
            parsed = json.loads(imgs_raw)
            out["images"] = parsed if isinstance(parsed, list) else []
        except Exception:
            out["images"] = []
    elif not isinstance(imgs_raw, list):
        out["images"] = []
    # Sanitasi harga anti-inflasi
    for pf in ("hargaNormal", "hargaPromo"):
        if out.get(pf) is not None:
            fixed = parse_retail_price(out.get(pf))
            if fixed is not None:
                out[pf] = fixed
    return out


# ─────────────────────────────────────────────────────────────────────────────
#  3. STOREHUB HTTP CLIENT (AUTO-LOGIN, DYNAMIC HASH, DETAIL, MATRIX, PROMO)
# ─────────────────────────────────────────────────────────────────────────────

def _http_post_raw(
    url: str,
    headers: Dict[str, str],
    body: bytes,
    timeout: float = 4.5,
) -> Tuple[int, Dict[str, str], List[str], str]:
    req = urllib.request.Request(url, data=body, headers=headers, method="POST")
    try:
        with _NO_REDIRECT_OPENER.open(req, timeout=timeout) as resp:
            status = resp.status
            hdrs = {k.lower(): v for k, v in resp.headers.items()}
            set_cookies = resp.headers.get_all("Set-Cookie") or []
            text = resp.read().decode("utf-8", errors="ignore")
            return status, hdrs, set_cookies, text
    except urllib.error.HTTPError as e:
        hdrs = {k.lower(): v for k, v in (e.headers.items() if e.headers else [])}
        set_cookies = e.headers.get_all("Set-Cookie") if e.headers else []
        try:
            text = e.read().decode("utf-8", errors="ignore")
        except Exception:
            text = ""
        return e.code, hdrs, set_cookies or [], text
    except Exception:
        return 0, {}, [], ""


def _http_get_text(url: str, headers: Optional[Dict[str, str]] = None, timeout: float = 3.0) -> Tuple[int, str]:
    req = urllib.request.Request(url, headers=headers or {"User-Agent": MOBILE_UA}, method="GET")
    try:
        with _STD_OPENER.open(req, timeout=timeout) as resp:
            return resp.status, resp.read().decode("utf-8", errors="ignore")
    except urllib.error.HTTPError as e:
        return e.code, ""
    except Exception:
        return 0, ""


def _merge_set_cookies(current_cookie: str, set_cookies: List[str]) -> Tuple[str, bool]:
    if not set_cookies:
        return current_cookie, False
    kv: Dict[str, str] = {}
    for part in (current_cookie or "").split(";"):
        if "=" in part:
            k, v = part.strip().split("=", 1)
            if k:
                kv[k.strip()] = v.strip()
    rotated_mso = False
    for sc in set_cookies:
        first = sc.split(";")[0].strip()
        if "=" in first:
            k, v = first.split("=", 1)
            k = k.strip()
            v = v.strip()
            if k:
                if k == "mso_session" and v and kv.get(k) != v:
                    rotated_mso = True
                kv[k] = v
    merged = "; ".join(f"{k}={v}" for k, v in kv.items())
    return merged, rotated_mso


def _load_persisted_action_hashes() -> bool:
    global _HASH_CACHE_TS
    now = time.time()
    if (now - _HASH_CACHE_TS) < 300:
        return False
    _HASH_CACHE_TS = now
    try:
        raw = storage_read_text(_ACTION_HASH_STORAGE_PATH, timeout=1.8)
        if not raw:
            return False
        parsed = json.loads(raw)
        if not isinstance(parsed, dict):
            return False
        changed = False
        for k in ("login", "detail", "stock", "promo"):
            v = str(parsed.get(k) or "").strip()
            if re.fullmatch(r"[a-f0-9]{40,44}", v) and ACTION_HASHES.get(k) != v:
                ACTION_HASHES[k] = v
                changed = True
        return changed
    except Exception:
        return False


def _save_persisted_action_hashes() -> None:
    global _HASH_CACHE_TS
    _HASH_CACHE_TS = time.time()
    try:
        clean_map = {
            k: v
            for k, v in ACTION_HASHES.items()
            if re.fullmatch(r"[a-f0-9]{40,44}", str(v or "")) and set(str(v)) != {"0"}
        }
        payload = json.dumps(clean_map).encode("utf-8")
        storage_write_bytes(_ACTION_HASH_STORAGE_PATH, payload, "application/json", timeout=2.5)
    except Exception:
        pass


def resolve_action_hashes(cookie: str = "", include_login: bool = False) -> bool:
    """
    Mendeteksi ulang Next-Action hash terbaru dari seluruh JS chunk Next.js/Turbopack.
    Scan dari belakang (`[::-1]`) karena route-specific action chunk selalu di akhir daftar!
    """
    target_url = LOGIN_URL if include_login else ITEM_CHECKER_URL
    hdrs = {"User-Agent": MOBILE_UA}
    if cookie:
        hdrs["Cookie"] = cookie
    status, html_text = _http_get_text(target_url, headers=hdrs, timeout=4.0)
    if status != 200 or not html_text:
        return False
    # Jika minta /item-checker tapi sesi basi sehingga di-redirect ke halaman /login,
    # jangan buang waktu mendownload chunk JS halaman login — langsung minta cookie segar dulu!
    if not include_login and "item-checker" not in html_text and "/login" in html_text:
        return False
    scripts = list(dict.fromkeys(re.findall(r"/_next/static/chunks/[^\"'\\\s]+\.js", html_text)))
    if not scripts:
        return False
    # Route-specific chunks (item-checker / login actions) berada di urutan akhir Turbopack
    ordered_scripts = list(reversed(scripts))[:40]

    target_pairs = (
        (("login", "login"),)
        if include_login
        else (
            ("detail", "checkItemDetail"),
            ("stock", "checkItemStock"),
            ("promo", "checkItemPromotion"),
        )
    )
    found_keys: set = set()

    def _fetch_js(path: str) -> str:
        _, txt = _http_get_text(f"{STOREHUB_BASE}{path}", timeout=3.0)
        return txt

    with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
        for js_text in pool.map(_fetch_js, ordered_scripts):
            if not js_text:
                continue
            for key, fn_name in target_pairs:
                m = re.search(rf'createServerReference\)?\("([a-f0-9]{{40,44}})"[^)]{{0,180}}"{fn_name}"', js_text)
                if m:
                    ACTION_HASHES[key] = m.group(1)
                    found_keys.add(key)
            if len(found_keys) == len(target_pairs):
                break

    if found_keys:
        _save_persisted_action_hashes()
        return True
    return False


def _encode_multipart_login(username: str, password: str, tz: str) -> Tuple[bytes, str]:
    boundary = f"----WebKitFormBoundary{int(time.time() * 1000)}"
    # KRUSIAL (React 19 decodeReplyFromBusboy): field `_1_*` WAJIB sebelum `'0'`!
    fields = [
        ("_1_next", "/"),
        ("_1_username", username),
        ("_1_password", password),
        ("_1_tz", tz),
        ("0", '[{},"$K1"]'),
    ]
    lines: List[bytes] = []
    for name, val in fields:
        lines.append(f"--{boundary}\r\n".encode("utf-8"))
        lines.append(f'Content-Disposition: form-data; name="{name}"\r\n\r\n'.encode("utf-8"))
        lines.append(f"{val}\r\n".encode("utf-8"))
    lines.append(f"--{boundary}--\r\n".encode("utf-8"))
    return b"".join(lines), f"multipart/form-data; boundary={boundary}"


def login_storehub_direct(account: str = "suko") -> str:
    prof = ACCOUNT_PROFILES.get(account, ACCOUNT_PROFILES["suko"])
    body, ct = _encode_multipart_login(prof["username"], prof["password"], prof["tz"])

    def _attempt(action_hash: str) -> Tuple[int, str]:
        hdrs = {
            "Accept": "text/x-component",
            "Content-Type": ct,
            "Next-Action": action_hash,
            "User-Agent": MOBILE_UA,
            "Referer": LOGIN_URL,
            "Origin": STOREHUB_BASE,
        }
        status, _, set_cookies, _ = _http_post_raw(LOGIN_URL, hdrs, body, timeout=5.0)
        cookie_str, _ = _merge_set_cookies("", set_cookies)
        return status, cookie_str

    status, cookie_str = _attempt(ACTION_HASHES["login"])
    if "mso_session=" not in cookie_str and status in (404, 400, 500):
        if resolve_action_hashes(include_login=True):
            _, cookie_str = _attempt(ACTION_HASHES["login"])

    if "mso_session=" in cookie_str:
        _COOKIE_CACHE[account] = (cookie_str, time.time())
        try:
            storage_write_bytes(prof["storage_path"], cookie_str.encode("utf-8"), "text/plain", timeout=3.0)
        except Exception:
            pass
        return cookie_str
    return ""


def _is_mso_cookie_usable(cookie_str: str, min_refresh_ttl_sec: int = 300) -> bool:
    """
    Inspeksi cepat (< 0.05ms) struktur JSON & JWT `mso_session` milik StoreHub:
    - `accessToken` hidup 15 menit (di-refresh otomatis oleh server via `refreshToken`).
    - `refreshToken` hidup 7 hari. Bila `refreshToken` sudah kedaluwarsa / rusak,
      tolak di awal agar langsung login bersih tanpa membuang request sia-sia!
    """
    if not cookie_str or "mso_session=" not in cookie_str:
        return False
    try:
        m = re.search(r"(?:^|;\s*)mso_session=([^;]+)", cookie_str)
        if not m:
            return False
        decoded = urllib.parse.unquote(m.group(1).strip())
        obj = json.loads(decoded)
        if not isinstance(obj, dict):
            return False
        rt = str(obj.get("refreshToken") or "").strip()
        parts = rt.split(".")
        if len(parts) == 3:
            b64 = parts[1] + "=" * (-len(parts[1]) % 4)
            payload = json.loads(base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8"))
            exp = float(payload.get("exp") or 0)
            if exp > 0 and (exp - time.time()) < min_refresh_ttl_sec:
                return False
        return bool(obj.get("accessToken") or rt)
    except Exception:
        return False


def get_storehub_cookie(account: str = "suko", force_refresh: bool = False) -> str:
    prof = ACCOUNT_PROFILES.get(account, ACCOUNT_PROFILES["suko"])
    now = time.time()
    if not force_refresh:
        cached = _COOKIE_CACHE.get(account)
        if cached and _is_mso_cookie_usable(cached[0]) and (now - cached[1]) < _COOKIE_TTL_SEC:
            return cached[0]
        # Cek Turso Storage dulu (~30ms dari sin1!) agar tidak sering login ulang
        try:
            txt = storage_read_text(prof["storage_path"], timeout=2.0)
            if txt and _is_mso_cookie_usable(txt.strip()):
                c = txt.strip()
                _COOKIE_CACHE[account] = (c, now)
                return c
        except Exception:
            pass
        env_c = (os.environ.get(prof["env_cookie"]) or "").strip()
        if _is_mso_cookie_usable(env_c):
            _COOKIE_CACHE[account] = (env_c, now)
            return env_c

    return login_storehub_direct(account)


def _save_rotated_cookie(account: str, cookie_str: str) -> None:
    if not cookie_str or "mso_session=" not in cookie_str:
        return
    _COOKIE_CACHE[account] = (cookie_str, time.time())
    prof = ACCOUNT_PROFILES.get(account)
    if prof:
        try:
            storage_write_bytes(prof["storage_path"], cookie_str.encode("utf-8"), "text/plain", timeout=2.0)
        except Exception:
            pass


def _storehub_action_post(action_key: str, payload_list: List[Any], cookie: str, account: str, timeout: float = 3.8):
    hdrs = {
        "Accept": "text/x-component",
        "Content-Type": "text/plain;charset=UTF-8",
        "Cookie": cookie,
        "Next-Action": ACTION_HASHES[action_key],
        "Referer": ITEM_CHECKER_URL,
        "User-Agent": MOBILE_UA,
        "Next-Router-State-Tree": NEXT_ROUTER_STATE_TREE,
    }
    body = json.dumps(payload_list).encode("utf-8")
    status, resp_hdrs, set_cookies, text = _http_post_raw(ITEM_CHECKER_URL, hdrs, body, timeout=timeout)
    if status in (400, 500) and "Next-Router-State-Tree" in hdrs:
        # Fallback masa depan jika struktur Router State Tree Next.js berubah di server toko
        hdrs_no_tree = {k: v for k, v in hdrs.items() if k != "Next-Router-State-Tree"}
        st2, rh2, sc2, tx2 = _http_post_raw(ITEM_CHECKER_URL, hdrs_no_tree, body, timeout=timeout)
        if st2 == 200 or sc2:
            status, resp_hdrs, set_cookies, text = st2, rh2, sc2, tx2
    merged_cookie, rotated = _merge_set_cookies(cookie, set_cookies)
    if rotated:
        _save_rotated_cookie(account, merged_cookie)

    if status == 0:
        return {"offline": True, "cookie": merged_cookie}
    if status == 404:
        return {"action_expired": True, "cookie": merged_cookie}
    redir = (resp_hdrs.get("location") or resp_hdrs.get("x-action-redirect") or "").lower()
    if status == 401 or (300 <= status < 400 and "login" in redir) or "login" in redir:
        return {"auth_failed": True, "cookie": merged_cookie}
    if status == 504 or "504 Gateway" in text or "no route to host" in text or "unable to open tcp connection" in text:
        return {"offline": True, "cookie": merged_cookie}
    if "NEXT_REDIRECT" in text and "/login" in text:
        return {"auth_failed": True, "cookie": merged_cookie}
    return {"ok": True, "text": text, "cookie": merged_cookie}


def query_detail(kind: str, code: str, cookie: str, account: str, timeout: float = 3.8) -> Dict[str, Any]:
    res = _storehub_action_post("detail", [kind, code], cookie, account, timeout=timeout)
    if not res.get("ok"):
        return res

    text = res["text"]
    all_items: List[Dict[str, Any]] = []
    bc_fields = ("VendorBarcode", "vendorBarcode", "Barcode", "barcode", "UPC", "upc", "EAN", "ean", "ItemLookupCode", "AlternateCode")

    for line in text.split("\n"):
        ci = line.find(":")
        if 0 < ci <= 3:
            try:
                parsed = json.loads(line[ci + 1 :])
            except Exception:
                continue
            if not isinstance(parsed, dict):
                continue
            if parsed.get("error"):
                err_s = str(parsed["error"]).lower()
                if "no route to host" in err_s or "tcp connection" in err_s:
                    return {"offline": True, "cookie": res["cookie"]}
                return {"items": [], "cookie": res["cookie"]}
            data = (parsed.get("result") or {}).get("data")
            if isinstance(data, dict) and data:
                for sku_key, rows in data.items():
                    row_list = rows if isinstance(rows, list) else ([rows] if isinstance(rows, dict) else [])
                    if not row_list:
                        continue
                    harvested: List[str] = []
                    chosen = row_list[-1]
                    for r in row_list:
                        if not isinstance(r, dict):
                            continue
                        for bf in bc_fields:
                            val = str(r.get(bf) or "").strip()
                            if val and val.lower() not in ("none", "null", "-") and val not in harvested:
                                harvested.append(val)
                        if kind == "upc" and str(r.get("VendorBarcode") or "").strip().upper() == code.upper():
                            chosen = r
                    if isinstance(chosen, dict) and (chosen.get("SKU") or sku_key):
                        copy_item = dict(chosen)
                        if not copy_item.get("SKU"):
                            copy_item["SKU"] = str(sku_key)
                        copy_item["_all_barcodes"] = harvested
                        all_items.append(copy_item)
                if all_items:
                    break
    return {"items": all_items, "cookie": res["cookie"]}


def query_stock_matrix(sku: str, cookie: str, account: str, timeout: float = 3.5) -> Dict[str, Any]:
    res = _storehub_action_post("stock", ["sku", sku], cookie, account, timeout=timeout)
    if not res.get("ok"):
        return res
    rows: List[Dict[str, Any]] = []
    for line in res["text"].split("\n"):
        ci = line.find(":")
        if 0 < ci <= 3:
            try:
                parsed = json.loads(line[ci + 1 :])
            except Exception:
                continue
            if not isinstance(parsed, dict):
                continue
            data = (parsed.get("result") or {}).get("data")
            if isinstance(data, list) and data:
                rows = [r for r in data if isinstance(r, dict)]
                break
    return {"rows": rows, "cookie": res["cookie"]}


def _norm_color_key(val: Any) -> str:
    return re.sub(r"[^A-Z0-9]+", "", str(val or "").strip().upper())


def match_matrix_qty(matrix_rows: List[Dict[str, Any]], color: Any, size: Any) -> Optional[int]:
    if not matrix_rows:
        return None
    col_raw = str(color or "").strip().upper()
    col_norm = normalize_code_key(col_raw)
    sz_raw = str(size or "").strip().upper()
    sz_norm = normalize_code_key(sz_raw)

    matched_row: Optional[Dict[str, Any]] = None
    if len(matrix_rows) == 1:
        matched_row = matrix_rows[0]
    else:
        for r in matrix_rows:
            r_col = str(r.get("COLOR & SIZE") or r.get("COLOR") or r.get("Color") or "").strip().upper()
            r_norm = normalize_code_key(r_col)
            if (col_raw and r_col == col_raw) or (col_norm and r_norm == col_norm):
                matched_row = r
                break
        if matched_row is None and col_norm:
            for r in matrix_rows:
                r_col = str(r.get("COLOR & SIZE") or r.get("COLOR") or r.get("Color") or "").strip().upper()
                r_norm = normalize_code_key(r_col)
                if r_norm and len(r_norm) >= 3 and (r_norm in col_norm or col_norm in r_norm):
                    matched_row = r
                    break
    if matched_row is None:
        return None

    size_entries = [
        (str(k).strip().upper(), normalize_code_key(k), v)
        for k, v in matched_row.items()
        if str(k).strip().upper() not in ("COLOR & SIZE", "COLOR", "TOTAL", "GRAND TOTAL")
    ]
    if not size_entries:
        return None
    for k_raw, k_norm, v in size_entries:
        if (sz_raw and k_raw == sz_raw) or (sz_norm and k_norm == sz_norm):
            return parse_stock_int(v)
    if len(size_entries) == 1:
        return parse_stock_int(size_entries[0][2])
    return None


def _fmt_rp_int(val: Any) -> str:
    try:
        n = int(round(float(val or 0)))
    except Exception:
        n = 0
    return f"Rp {n:,}".replace(",", ".")


def _parse_promo_idr_token(tok: Any) -> int:
    s = str(tok or "").strip()
    if not s:
        return 0
    s = re.sub(r"^(?:rp\.?|idr)\s*", "", s, flags=re.IGNORECASE).strip()
    if not s:
        return 0
    try:
        # Format desimal sen seperti "99000.00" atau "160000.00000"
        if re.match(r"^\d+\.\d{1,5}$", s) and not re.match(r"^\d{1,3}\.\d{3}$", s):
            return int(round(float(s)))
        # Format ribuan "99,000" atau "160.000" atau "1.250.000"
        if re.match(r"^\d{1,3}(?:[.,]\d{3})+$", s):
            return int(re.sub(r"[.,]", "", s))
        return int(round(float(s.replace(",", ""))))
    except Exception:
        return 0


def _sanitize_public_promo_note(raw: Any) -> str:
    """
    Membersihkan catatan promo agar:
    1. 100% BEBAS kebocoran nama vendor internal (0% MDS / StoreHub / Matahari / Shopify / akun).
    2. Menghapus teks boilerplate mesin kasir yang membingungkan ("You Have got discount !!!", "Order End", kode BR internal).
    3. Menghindari kata pemicu penghapusan promo palsu ("NORMAL" tunggal).
    """
    txt = html.unescape(html.unescape(str(raw or "").strip()))
    if not txt:
        return ""
    # Hapus kode internal BR - 123456789 -
    txt = re.sub(r"^BR\s*-\s*\d+\s*-\s*", "", txt, flags=re.IGNORECASE).strip()
    # Hapus boilerplate mesin kasir
    if re.match(r"^(?:you\s+have\s+got\s+discount\s*!*|order\s+end|scan\s+item|scan|item|-+)$", txt, flags=re.IGNORECASE):
        return ""
    if re.match(r"^SP\s*-\s*\d+\s*-\s*\d+(?:\.\d+)?$", txt, flags=re.IGNORECASE):
        return ""
    if re.match(r"^CV\s+Regular\s+Promotion\b.*$", txt, flags=re.IGNORECASE):
        return ""
    # Guard kerahasiaan mutlak (MEMORY_ANTIGRAVITY Section 2)
    txt = re.sub(
        r"\b(?:mds\s*retailing|mds\s*bisa|mds|storehub\.mdsretailing\.id|storehub|matahari|shopify|m223515|m223708)\b",
        "",
        txt,
        flags=re.IGNORECASE,
    )
    txt = re.sub(r"\s{2,}", " ", txt).strip(" -—•|,;:")
    return txt


def classify_mds_promotion_rows(promos: List[Dict[str, Any]], normal_price: int) -> Optional[Dict[str, Any]]:
    """
    SATU-SATUNYA MESIN KLASIFIKASI PROMO TUNGGAL & AKURAT 100% SESUAI REAL KASIR:
    1. Harga Spesial Satuan (`SP - 1 - 99000.00` atau `ActionID == 'Special Price'` / `'Others'`):
       -> `hargaPromo = 99000`, `diskon = 'SP Rp 99.000'`, `discountType = 'HARGA SPESIAL Rp 99.000'`.
       -> TIDAK PERNAH salah dianggap PWP hanya karena `EventDesc == 'Order End'`!
       -> TIDAK PERNAH dikurangi ganda (`normal_price - amt`) saat `ActionID == 'Special Price'`!
    2. Paket Harga Spesial Multi-Pcs (`SP - 2 - 160000.00` / `SP - N - TOTAL` dimana `N >= 2`):
       -> `hargaPromo = None` (beli 1 pcs tetap harga satuan asli!), `diskon = 'BELI 2 Rp 160.000'`,
          `discountType = 'PAKET BELI 2 JADI Rp 160.000'`, lengkap dengan S&K jelas per pcs.
    3. Promo Beli X Gratis Y (`ActionID == 'Group Free Item'` / `Disc. Item` / `B1G1` / `B2G1`):
       -> `hargaPromo = None`, `diskon = 'BELI 2 GRATIS 1'`, `discountType = 'BELI 2 GRATIS 1'`, lengkap dengan S&K jelas.
    4. Diskon Persentase Langsung (`ActionID == 'Line Discount'` / `Disc. Percentage` tanpa syarat bundle):
       -> `hargaPromo = round(normal * (100 - pct) / 100)`, `diskon = 'DISKON 30%'`, `discountType = 'DISKON 30%'`.
    5. Potongan Nominal Langsung (`ActionID == 'Line Discount'` + `Disc. Amount` murni potongan, BUKAN Special Price):
       -> `hargaPromo = normal - amt`, `diskon = 'POT Rp ...'`, `discountType = 'POTONGAN LANGSUNG'`.
    6. Program Tebus Murah / PWP Sejati (`ActionID == 'Group Discounted Item'` atau eksplisit `PWP` / `TEBUS MURAH`):
       -> Bila produk ini TIDAK punya promo harga satuan langsung: `hargaPromo = None`, `diskon = 'TEBUS MURAH Rp 99.000'`,
          `discountType = 'PROMO PWP / TEBUS MURAH'`, S&K tegas bahwa harga produk utama tetap sesuai harga tertera.
       -> Bila produk ini JUGA punya promo harga satuan langsung (contoh SAVRO Sepatu SP Rp 299.000 + Hak PWP Dompet Rp 99.000):
          utamakan `hargaPromo = 299000` sebagai harga utama produk, dan gabungkan info bonus PWP ke kolom S&K (`acara`)!
    """
    if not promos:
        return None

    try:
        norm_p = int(round(float(normal_price or 0)))
    except Exception:
        norm_p = 0

    direct_cands: List[Dict[str, Any]] = []
    conditional_cands: List[Tuple[int, Dict[str, Any], str]] = []  # (priority_rank, cand_dict, bonus_tnc)
    all_rules_clean: List[Dict[str, Any]] = []

    for pr in promos:
        if not isinstance(pr, dict):
            continue
        brid = str(pr.get("BusinessRuleID") or pr.get("BusinessRuleId") or pr.get("BRID") or "").strip()
        dtype = str(pr.get("DiscountType") or "").strip()
        dtype_low = dtype.lower()
        action_id = str(pr.get("ActionID") or pr.get("ActionId") or "").strip()
        action_low = action_id.lower()
        ev_desc = str(pr.get("EventDesc") or "").strip()

        raw_br = html.unescape(html.unescape(str(pr.get("BusinessRuleName") or "").strip()))
        raw_msg = html.unescape(html.unescape(str(pr.get("Message") or "").strip()))
        combined_raw = f"{raw_br} {raw_msg}".strip()
        combined_low = combined_raw.lower()

        try:
            pct = float(pr.get("DiscountPercentage") or 0)
        except Exception:
            pct = 0.0
        try:
            amt = float(pr.get("DiscountAmount") or 0)
        except Exception:
            amt = 0.0

        clean_br = _sanitize_public_promo_note(raw_br)
        clean_msg = _sanitize_public_promo_note(raw_msg)
        if clean_br and clean_msg and clean_br.lower() not in clean_msg.lower() and clean_msg.lower() not in clean_br.lower():
            extra_note = f"{clean_br} — {clean_msg}"
        else:
            extra_note = clean_msg or clean_br

        promo_meta = {
            "brid": brid,
            "discType": dtype,
            "discAmount": amt,
            "discPercentage": pct,
            "actionId": action_id,
            "eventDesc": ev_desc,
            "note": extra_note,
        }
        all_rules_clean.append(promo_meta)

        # ── A. Deteksi PWP / Tebus Murah / Gift With Purchase SEJATI ──
        # PENTING: EventDesc == 'Order End' BUKAN PWP! Hanya Group Discounted Item atau teks eksplisit PWP/Tebus Murah/GWP.
        is_true_pwp = (action_low == "group discounted item") or bool(
            re.search(r"\b(?:pwp|tebus\s*murah|purchase\s*with\s*purchase|gwp|free\s*gift|hadiah\s*langsung)\b", combined_low)
        )
        if is_true_pwp:
            m_pwp_rp = re.search(
                r"(?:pwp|tebus\s*murah|senilai)\s*(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{4,7})",
                combined_raw,
                flags=re.IGNORECASE,
            )
            pwp_rp = _parse_promo_idr_token(m_pwp_rp.group(1)) if m_pwp_rp else 0
            pwp_badge = f"TEBUS MURAH {_fmt_rp_int(pwp_rp)}" if pwp_rp > 0 else "PWP / TEBUS MURAH"
            if re.search(r"tanpa\s+minimum|no\s+minimum", combined_low):
                min_txt = "tanpa minimum pembelian"
            else:
                min_txt = "sesuai syarat transaksi di kasir"
            unit_str = f" ({_fmt_rp_int(norm_p)})" if norm_p > 0 else ""
            prog_detail = f" Detail program: {extra_note}." if extra_note else ""
            pwp_price_txt = f" seharga {_fmt_rp_int(pwp_rp)}" if pwp_rp > 0 else ""
            standalone_acara = (
                f"Harga satuan produk ini tetap harga asli{unit_str} (bukan harga tebus murah). "
                f"Syarat & Ketentuan PWP: Pembelian produk ini ({min_txt}) berhak Tebus Murah produk PWP terkait{pwp_price_txt} di kasir.{prog_detail}"
            )[:320]
            bonus_tnc = (
                f"Bonus Program PWP: Pembelian produk ini ({min_txt}) juga berhak Tebus Murah produk PWP{pwp_price_txt} di kasir"
                f"{f' ({extra_note})' if extra_note else ''}."
            )[:220]
            conditional_cands.append((
                30,
                {
                    "kind": "pwp",
                    "hargaPromo": None,
                    "diskon": pwp_badge,
                    "discountType": "PROMO PWP / TEBUS MURAH",
                    "acara": standalone_acara,
                    "promoDetail": promo_meta,
                },
                bonus_tnc,
            ))
            continue

        # ── B. Pola Eksplisit `SP - <QTY> - <PRICE>` (contoh: `BR - 489236322 - SP - 1 - 99000.00` atau `SP - 2 - 160000.00`) ──
        m_sp_qty = re.search(r"\bSP\s*-\s*(\d+)\s*-\s*(\d+(?:\.\d+)?)", combined_raw, flags=re.IGNORECASE)
        if m_sp_qty:
            sp_qty = int(m_sp_qty.group(1))
            sp_val = _parse_promo_idr_token(m_sp_qty.group(2))
            if sp_val <= 0 and amt > 0:
                sp_val = int(round(amt))
            if sp_qty <= 1 and sp_val > 0:
                if norm_p <= 0 or sp_val < norm_p:
                    note_sfx = f" ({extra_note})" if extra_note else ""
                    direct_cands.append({
                        "kind": "direct_sp",
                        "hargaPromo": sp_val,
                        "diskon": f"SP {_fmt_rp_int(sp_val)}",
                        "discountType": f"HARGA SPESIAL {_fmt_rp_int(sp_val)}",
                        "acara": (
                            f"Harga Spesial satuan langsung {_fmt_rp_int(sp_val)}/pcs — "
                            f"berlaku pembelian 1 pcs tanpa syarat minimal belanja{note_sfx}."
                        )[:300],
                        "promoDetail": promo_meta,
                    })
                continue
            elif sp_qty >= 2 and sp_val > 0:
                per_pc = int(round(sp_val / sp_qty))
                unit_ref = f" ({_fmt_rp_int(norm_p)}/pcs)" if norm_p > 0 else ""
                note_sfx = f" Info: {extra_note}." if extra_note else ""
                badge_b = f"BELI {sp_qty} {_fmt_rp_int(sp_val)}"
                conditional_cands.append((
                    10,
                    {
                        "kind": "bundle_sp",
                        "hargaPromo": None,
                        "diskon": badge_b,
                        "discountType": f"PAKET BELI {sp_qty} JADI {_fmt_rp_int(sp_val)}",
                        "acara": (
                            f"Syarat & Ketentuan: Wajib beli {sp_qty} pcs untuk mendapat harga paket {_fmt_rp_int(sp_val)} "
                            f"(setara {_fmt_rp_int(per_pc)}/pcs). Pembelian 1 pcs saja berlaku harga satuan asli{unit_ref}.{note_sfx}"
                        )[:320],
                        "promoDetail": promo_meta,
                    },
                    f"Tersedia juga Paket Beli {sp_qty} pcs jadi {_fmt_rp_int(sp_val)} (@ {_fmt_rp_int(per_pc)}/pcs).",
                ))
                continue

        # ── C. Promo Beli X Gratis Y (`ActionID == 'Group Free Item'` / `Disc. Item` / `B1G1` / `B2G1`) ──
        m_bogo = re.search(
            r"\b(?:b(\d+)\s*g(\d+)|buy\s*(\d+)\s*get\s*(\d+)(?!\s*%)|beli\s*(\d+)\s*gratis\s*(\d+))\b",
            combined_low,
        )
        is_free_item_rule = (action_low == "group free item") or ("disc. item" in dtype_low) or bool(m_bogo) or ("bogo" in combined_low)
        if is_free_item_rule:
            if m_bogo:
                nums = [int(g) for g in m_bogo.groups() if g is not None]
                buy_n, free_n = (nums[0], nums[1]) if len(nums) >= 2 else (1, 1)
            else:
                buy_n, free_n = (1, 1)
            total_take = buy_n + free_n
            badge_bg = f"BELI {buy_n} GRATIS {free_n}"
            unit_ref = f" ({_fmt_rp_int(norm_p)}/pcs)" if norm_p > 0 else ""
            note_sfx = f" Program: {extra_note}." if extra_note else ""
            # Deteksi aturan hybrid pilihan di kasir (mis. "B1 DISC 30% ATAU B1G1" atau "B1D20 B2G1")
            m_hybrid_choice = re.search(
                r"\b(?:b1\s*)?(?:disc|diskon|d)\s*(\d{1,2})\s*%?\s*(?:atau|or|/|\s+)\s*(?:b[1-9]\s*g[1-9]|buy\s*[1-9]\s*get\s*[1-9]|beli\s*[1-9]\s*gratis\s*[1-9])\b",
                combined_low,
            )
            if m_hybrid_choice:
                opt_pct = int(m_hybrid_choice.group(1))
                acara_bg = (
                    f"Syarat & Ketentuan: Pilihan Promo — Beli 1 pcs mendapat Diskon {opt_pct}% "
                    f"ATAU Promo {badge_bg} (ambil {total_take} pcs cukup bayar {buy_n} pcs di kasir).{note_sfx}"
                )[:320]
            else:
                acara_bg = (
                    f"Syarat & Ketentuan: Promo {badge_bg} — ambil {total_take} pcs produk bertanda promo ini, "
                    f"cukup bayar {buy_n} pcs di kasir. Pembelian 1 pcs saja berlaku harga satuan asli{unit_ref}.{note_sfx}"
                )[:320]
            conditional_cands.append((
                12,
                {
                    "kind": "bogo",
                    "hargaPromo": None,
                    "diskon": badge_bg,
                    "discountType": badge_bg,
                    "acara": acara_bg,
                    "promoDetail": promo_meta,
                },
                f"Tersedia juga Promo {badge_bg} (ambil {total_take} pcs bayar {buy_n} pcs){f' [{extra_note}]' if extra_note else ''}.",
            ))
            continue

        # ── D. Promo Paket / Multi-Buy / Minimum Transaksi Lainnya ──
        m_multibuy_price = re.search(
            r"\b(?:buy|beli)\s*([2-9])\s*(?:pcs\s*)?(?:for|jadi|harga|@|=)\s*(?:rp\.?\s*)?(\d{1,3}(?:[.,]\d{3})+|\d{5,7})\b",
            combined_raw,
            flags=re.IGNORECASE,
        )
        if m_multibuy_price:
            mb_qty = int(m_multibuy_price.group(1))
            mb_val = _parse_promo_idr_token(m_multibuy_price.group(2))
            if mb_val > 0:
                per_pc = int(round(mb_val / mb_qty))
                unit_ref = f" ({_fmt_rp_int(norm_p)}/pcs)" if norm_p > 0 else ""
                conditional_cands.append((
                    11,
                    {
                        "kind": "bundle_sp",
                        "hargaPromo": None,
                        "diskon": f"BELI {mb_qty} {_fmt_rp_int(mb_val)}",
                        "discountType": f"PAKET BELI {mb_qty} JADI {_fmt_rp_int(mb_val)}",
                        "acara": (
                            f"Syarat & Ketentuan: Wajib beli {mb_qty} pcs untuk harga paket {_fmt_rp_int(mb_val)} "
                            f"(setara {_fmt_rp_int(per_pc)}/pcs). Pembelian 1 pcs berlaku harga satuan asli{unit_ref}."
                        )[:320],
                        "promoDetail": promo_meta,
                    },
                    f"Tersedia juga Paket Beli {mb_qty} pcs jadi {_fmt_rp_int(mb_val)}.",
                ))
                continue

        m_multibuy_disc = re.search(
            r"\b(?:b([2-9])\s*d(\d{1,2})|(?:buy|beli)\s*([2-9])\s*(?:\+\s*|or\s+more\s+|ke\s*atas\s+)?(?:pcs\s*)?(?:disc|diskon|get)\s*(\d{1,2})\s*%)",
            combined_low,
        )
        is_cond_other = bool(m_multibuy_disc) or ("transaction" in action_low) or bool(
            re.search(
                r"\b(?:buy\s*[2-9]|beli\s*[2-9]|min(?:imal)?\.?\s*(?:belanja|pembelian|trx|transaksi|\d+\s*pcs)|voucher|cashback|bundling)\b",
                combined_low,
            )
        )
        if is_cond_other:
            if m_multibuy_disc:
                nums = [int(g) for g in m_multibuy_disc.groups() if g is not None]
                bx, dy = nums[0], nums[1]
                badge_c = f"BELI {bx} DISKON {dy}%"
                dtype_c = badge_c
                acara_c = (
                    f"Syarat & Ketentuan: Wajib beli minimal {bx} pcs untuk mendapat diskon {dy}% di kasir. "
                    f"Pembelian 1 pcs saja berlaku harga satuan asli.{f' Info: {extra_note}.' if extra_note else ''}"
                )
            else:
                badge_c = "PROMO BERSYARAT"
                dtype_c = "PROMO SYARAT KASIR"
                acara_c = (
                    f"Syarat & Ketentuan: {extra_note or 'Promo berlaku sesuai syarat minimum pembelian/transaksi di kasir'}. "
                    f"Pembelian satuan tanpa memenuhi syarat berlaku harga satuan asli."
                )
            conditional_cands.append((
                20,
                {
                    "kind": "conditional",
                    "hargaPromo": None,
                    "diskon": badge_c,
                    "discountType": dtype_c,
                    "acara": acara_c[:320],
                    "promoDetail": promo_meta,
                },
                f"Info Promo Bersyarat: {extra_note or badge_c}.",
            ))
            continue

        # ── E. Diskon Persentase Satuan Langsung (`Line Discount` / `Disc. Percentage`) ──
        is_pct = (("percent" in dtype_low) and pct > 0) or (pct > 0 and amt <= 0)
        if is_pct and 1 <= pct <= 95:
            pct_str = f"{int(pct)}%" if float(pct).is_integer() else f"{pct:g}%"
            note_sfx = f" ({extra_note})" if extra_note else ""
            if norm_p > 0:
                hp = int(round((norm_p * (100.0 - pct)) / 100.0))
                if 0 < hp < norm_p:
                    direct_cands.append({
                        "kind": "direct_pct",
                        "pct": pct,
                        "hargaPromo": hp,
                        "diskon": f"DISKON {pct_str}",
                        "discountType": f"DISKON {pct_str}",
                        "acara": (
                            f"Diskon langsung {pct_str} per pcs — "
                            f"berlaku pembelian 1 pcs tanpa syarat minimal belanja{note_sfx}."
                        )[:300],
                        "promoDetail": promo_meta,
                    })
            else:
                direct_cands.append({
                    "kind": "direct_pct",
                    "pct": pct,
                    "hargaPromo": None,
                    "diskon": f"DISKON {pct_str}",
                    "discountType": f"DISKON {pct_str}",
                    "acara": f"Diskon langsung {pct_str} per pcs (tanpa syarat minimal belanja){note_sfx}."[:300],
                    "promoDetail": promo_meta,
                })
            continue

        # ── F. Harga Spesial Satuan (`ActionID == 'Special Price'` / `'Others'`) atau Potongan Nominal (`Line Discount`) ──
        is_amt = (any(k in dtype_low for k in ("amount", "price", "rupiah", "special", "nett")) and amt > 0) or (amt > 0 and not is_pct)
        if is_amt and amt > 0:
            amt_int = int(round(amt))
            has_sp_word = any(k in dtype_low for k in ("special", "fixed", "nett", "price")) or bool(
                re.search(r"(?:\b|-)(?:sp|spc\s*price|special\s*price|harga\s*spesial|nett)(?:\b|-|\d)", combined_low)
            )
            is_sp_action = (action_low in ("special price", "others", "other")) or has_sp_word
            is_explicit_rebate = (action_low in ("line discount", "item discount")) and not has_sp_word and bool(
                re.search(r"\b(?:potongan|rebate|off\s*rp|diskon\s*rp)\b", combined_low) or (norm_p > 0 and amt_int < norm_p * 0.5)
            )

            if is_sp_action and not is_explicit_rebate:
                hp = amt_int
                if hp > 0 and (norm_p <= 0 or hp < norm_p):
                    note_sfx = f" ({extra_note})" if extra_note else ""
                    direct_cands.append({
                        "kind": "direct_sp",
                        "hargaPromo": hp,
                        "diskon": f"SP {_fmt_rp_int(hp)}",
                        "discountType": f"HARGA SPESIAL {_fmt_rp_int(hp)}",
                        "acara": (
                            f"Harga Spesial satuan langsung {_fmt_rp_int(hp)}/pcs — "
                            f"berlaku pembelian 1 pcs tanpa syarat minimal belanja{note_sfx}."
                        )[:300],
                        "promoDetail": promo_meta,
                    })
            elif norm_p > 0:
                # Bila Line Discount dengan amt: cek apakah potongan nominal murni
                hp_rebate = norm_p - amt_int
                if 0 < hp_rebate < norm_p:
                    note_sfx = f" ({extra_note})" if extra_note else ""
                    direct_cands.append({
                        "kind": "direct_rebate",
                        "hargaPromo": hp_rebate,
                        "diskon": f"POT {_fmt_rp_int(amt_int)}",
                        "discountType": f"POTONGAN {_fmt_rp_int(amt_int)}",
                        "acara": (
                            f"Potongan harga langsung {_fmt_rp_int(amt_int)}/pcs menjadi {_fmt_rp_int(hp_rebate)} — "
                            f"berlaku pembelian 1 pcs tanpa syarat minimal belanja{note_sfx}."
                        )[:300],
                        "promoDetail": promo_meta,
                    })

    # ── Pemilihan & Penggabungan Multi-Rule (Utamakan Harga Satuan Termurah + Lampirkan Bonus S&K!) ──
    best_direct: Optional[Dict[str, Any]] = None
    for dc in direct_cands:
        if best_direct is None:
            best_direct = dc
        else:
            hp_cur = dc.get("hargaPromo")
            hp_best = best_direct.get("hargaPromo")
            if hp_cur is not None and (hp_best is None or hp_cur < hp_best):
                best_direct = dc

    conditional_cands.sort(key=lambda t: t[0])

    if best_direct is not None:
        out = dict(best_direct)
        if conditional_cands:
            bonus_notes = []
            for _, _, b_txt in conditional_cands:
                if b_txt and b_txt not in bonus_notes:
                    bonus_notes.append(b_txt)
            if bonus_notes:
                out["acara"] = f"{out['acara']} • {' '.join(bonus_notes)}"[:360]
        out["allRules"] = all_rules_clean
        return out

    if conditional_cands:
        best_cond = dict(conditional_cands[0][1])
        if len(conditional_cands) > 1:
            extra_conds: List[str] = []
            primary_sig = (best_cond.get("kind"), best_cond.get("diskon"))
            primary_acara_low = str(best_cond.get("acara") or "").lower()
            for _, c_dict, c_bonus in conditional_cands[1:]:
                c_sig = (c_dict.get("kind"), c_dict.get("diskon"))
                if c_sig == primary_sig:
                    # Jangan ulangi "Tersedia juga BELI 1 GRATIS 1" jika promo utama sudah BELI 1 GRATIS 1;
                    # cukup tambahkan catatan program unik jika belum tercakup
                    c_note = str((c_dict.get("promoDetail") or {}).get("note") or "").strip()
                    if c_note and c_note.lower() not in primary_acara_low:
                        extra_conds.append(f"Detail tambahan: {c_note}.")
                        primary_acara_low += " " + c_note.lower()
                elif c_bonus and c_bonus not in extra_conds:
                    extra_conds.append(c_bonus)
            if extra_conds:
                best_cond["acara"] = f"{best_cond['acara']} • {' '.join(extra_conds)}"[:360]
        best_cond["allRules"] = all_rules_clean
        return best_cond

    return None


def query_promotion_checked(kind: str, code: str, cookie: str, account: str, normal_price: int, timeout: float = 3.0) -> Dict[str, Any]:
    """
    Menarik Detail Promo Live (`checkItemPromotion`) dan mengklasifikasikannya secara presisi via `classify_mds_promotion_rows`.
    Mengembalikan `{"checked": bool, "promo": dict | None, "rawCount": int, "rawPromos": list}`.
    """
    res = _storehub_action_post("promo", [kind, code], cookie, account, timeout=timeout)
    if not res.get("ok"):
        return {
            "checked": False,
            "promo": None,
            "rawCount": 0,
            "rawPromos": [],
            "offline": bool(res.get("offline")),
            "auth_failed": bool(res.get("auth_failed")),
            "action_expired": bool(res.get("action_expired")),
        }

    promos: List[Dict[str, Any]] = []
    parsed_any = False
    for line in res["text"].split("\n"):
        ci = line.find(":")
        if 0 < ci <= 3:
            try:
                parsed = json.loads(line[ci + 1 :])
            except Exception:
                continue
            if isinstance(parsed, dict) and "result" in parsed:
                parsed_any = True
            data = ((parsed.get("result") or {}).get("data")) if isinstance(parsed, dict) else None
            if isinstance(data, dict):
                parsed_any = True
                for rows in data.values():
                    if isinstance(rows, list):
                        promos.extend([r for r in rows if isinstance(r, dict)])
            elif isinstance(data, list):
                parsed_any = True
                promos.extend([r for r in data if isinstance(r, dict)])

    if not promos:
        return {"checked": parsed_any, "promo": None, "rawCount": 0, "rawPromos": []}

    best = classify_mds_promotion_rows(promos, normal_price)
    return {"checked": True, "promo": best, "rawCount": len(promos), "rawPromos": promos}


def query_promotion(kind: str, code: str, cookie: str, account: str, normal_price: int, timeout: float = 3.0) -> Optional[Dict[str, Any]]:
    return query_promotion_checked(kind, code, cookie, account, normal_price, timeout=timeout).get("promo")


# ─────────────────────────────────────────────────────────────────────────────
#  4. FOTO STUDIO MATAHARI + IMAGE QUALITY CONTROLLER (TOLAK LOGO ABU-ABU!)
# ─────────────────────────────────────────────────────────────────────────────

def _is_junk_image_url(url: str) -> bool:
    u = str(url or "").strip()
    if not u or not u.startswith("http"):
        return True
    if _UUID_PLACEHOLDER_RE.search(u):
        return True
    fn = u.split("?")[0].split("/")[-1].lower()
    if any(b in fn for b in ("banner", "logo", "icon", "badge", "chart", "size", "panduan", "placeholder", ".svg", ".gif")):
        return True
    return False


def _verify_image_not_grey_logo(url: str, timeout: float = 1.6) -> bool:
    if _is_junk_image_url(url):
        return False
    req = urllib.request.Request(url, headers={"User-Agent": MOBILE_UA}, method="HEAD")
    try:
        with _STD_OPENER.open(req, timeout=timeout) as resp:
            if resp.status != 200:
                return False
            cl = resp.headers.get("Content-Length")
            if cl and cl.isdigit() and int(cl) in _JUNK_CONTENT_LENGTHS:
                return False
            return True
    except Exception:
        return False


def _normalize_suko_cdn_url(raw_url: Any) -> str:
    s = str(raw_url or "").strip()
    if not s:
        return ""
    if s.startswith("/cdn/prod-product-images/"):
        s = f"https://suko.id{s}"
    elif s.startswith("//"):
        s = f"https:{s}"
    if "suko.id/cdn/prod-product-images/" not in s or _is_junk_image_url(s):
        return ""
    return s


def _extract_skus_from_image_url(url: str) -> List[str]:
    """Ekstrak semua nomor SKU 7-9 digit yang tertanam pada nama file URL CDN (mis. 72410932-1.jpg, 9172-45411929-IMG1.jpg)."""
    u_str = str(url or "")
    if "suko.id/cdn/prod-product-images/" in u_str or u_str.startswith("/cdn/prod-product-images/"):
        return []
    fn = u_str.split("?")[0].split("/")[-1]
    if not fn:
        return []
    return re.findall(r"(?<!\d)(\d{7,9})(?!\d)", fn)


def _filter_strict_color_images(
    urls: List[str],
    same_color_skus: Optional[set] = None,
    other_color_skus: Optional[set] = None,
) -> List[str]:
    """
    Filter super ketat anti foto campur warna:
    1. Tolak semua URL yang mengandung SKU milik warna lain (`other_color_skus`).
    2. Jika `same_color_skus` tersedia & ada URL yang secara eksplisit memuat SKU warna aktif,
       buang URL lain yang membawa SKU 7-9 digit berbeda (foto warna lain yang belum terdaftar di DB!).
    """
    same_set = {str(s).strip() for s in (same_color_skus or set()) if str(s).strip()}
    other_set = {str(s).strip() for s in (other_color_skus or set()) if str(s).strip()} - same_set

    cleaned: List[str] = []
    seen: set = set()
    for u in urls:
        us = str(u or "").strip()
        if not us or us in seen or _is_junk_image_url(us):
            continue
        skus_in_url = _extract_skus_from_image_url(us)
        # Tolak mutlak bila URL membawa SKU milik warna lain!
        if other_set and any(s in other_set for s in skus_in_url):
            continue
        seen.add(us)
        cleaned.append(us)

    if not cleaned:
        return []

    # Jika ada URL yang eksplisit bertag SKU warna aktif, kunci galeri HANYA pada warna aktif
    # (buang URL yang bertag SKU berbeda yang bukan anggota warna aktif!)
    if same_set:
        explicit_same = [
            u for u in cleaned
            if any(s in same_set for s in _extract_skus_from_image_url(u))
        ]
        if explicit_same:
            return explicit_same
        # Jika ada other_set (produk multi-warna), tapi semua URL membawa SKU asing lain yang bukan same_set, jangan pakai!
        if other_set:
            non_foreign = [
                u for u in cleaned
                if not _extract_skus_from_image_url(u)
            ]
            return non_foreign

    # Fallback proteksi tambahan: bila URL #1 bertag 1 SKU spesifik (misal 72410932),
    # buang slide berikutnya yang bertag SKU 7-9 digit BERBEDA (mencegah slide 1 hijau, slide 2 biru!)
    first_skus = set(_extract_skus_from_image_url(cleaned[0]))
    if first_skus:
        allowed_skus = first_skus | same_set
        strict_single = [
            u for u in cleaned
            if (not _extract_skus_from_image_url(u))
            or any(s in allowed_skus for s in _extract_skus_from_image_url(u))
        ]
        if strict_single:
            return strict_single
    return cleaned


def _parse_suko_id_product_galleries(
    prod_json: Dict[str, Any],
) -> Tuple[List[str], Dict[str, List[str]], Dict[str, List[str]], List[str]]:
    """
    Memetakan produk JSON resmi https://suko.id/api/products/<id> menjadi:
      (art_codes, sku_to_imgs, color_norm_to_imgs, all_variant_skus)
    dengan pengirisan multi-angle `photos[anchor_idx : next_anchor_idx]` yang 100% terisolasi per warna!
    """
    if not isinstance(prod_json, dict):
        return [], {}, {}, []
    photos: List[str] = []
    for p_raw in (prod_json.get("photos") or []):
        pu = _normalize_suko_cdn_url(p_raw)
        if pu and pu not in photos:
            photos.append(pu)
    main_u = _normalize_suko_cdn_url(prod_json.get("image"))
    if main_u and main_u not in photos:
        photos.insert(0, main_u)

    desc_html = str(prod_json.get("descriptionHtml") or "")
    art_codes: List[str] = []
    m_art = re.search(r"Kode\s*Artikel\s*:\s*([A-Z0-9][A-Z0-9\-_/]{2,24})", desc_html, re.IGNORECASE)
    if m_art:
        art_exact = m_art.group(1).strip().upper()
        if is_valid_article_code(art_exact):
            art_codes.append(art_exact)
            art_base = re.sub(r"-\d+$", "", art_exact)
            if art_base != art_exact and is_valid_article_code(art_base):
                art_codes.append(art_base)

    variants = prod_json.get("variants") or []
    color_anchor: Dict[str, str] = {}
    color_skus: Dict[str, List[str]] = {}
    all_v_skus: List[str] = []

    for v in variants:
        if not isinstance(v, dict):
            continue
        v_sku = str(v.get("sku") or "").strip()
        if v_sku and v_sku not in all_v_skus:
            all_v_skus.append(v_sku)
        c_norm = _norm_color_key(v.get("colorName") or v.get("color") or "")
        v_img = _normalize_suko_cdn_url(v.get("image"))
        if c_norm:
            if v_sku:
                color_skus.setdefault(c_norm, [])
                if v_sku not in color_skus[c_norm]:
                    color_skus[c_norm].append(v_sku)
            if v_img and c_norm not in color_anchor:
                color_anchor[c_norm] = v_img

    color_galleries: Dict[str, List[str]] = {}
    if len(color_anchor) <= 1:
        only_cn = next(iter(color_anchor.keys()), "")
        anchor_u = color_anchor.get(only_cn, "")
        gal = ([anchor_u] if anchor_u else []) + [u for u in photos if u != anchor_u]
        if gal:
            if only_cn:
                color_galleries[only_cn] = gal[:6]
            for cn_k in color_skus.keys():
                color_galleries.setdefault(cn_k, gal[:6])
    else:
        anchor_pos = {cn: photos.index(u) for cn, u in color_anchor.items() if u in photos}
        sorted_pos = sorted(set(anchor_pos.values()))
        for cn, anchor_u in color_anchor.items():
            if cn in anchor_pos:
                pos = anchor_pos[cn]
                next_pos = next((ix for ix in sorted_pos if ix > pos), len(photos))
                sliced = photos[pos:next_pos][:6]
                color_galleries[cn] = sliced if sliced else ([anchor_u] if anchor_u else [])
            elif anchor_u:
                color_galleries[cn] = [anchor_u]

    sku_to_imgs: Dict[str, List[str]] = {}
    for cn, sk_list in color_skus.items():
        gal = color_galleries.get(cn) or []
        if gal:
            for sk in sk_list:
                sku_to_imgs[sk] = list(gal)

    return art_codes, sku_to_imgs, color_galleries, all_v_skus


def lookup_suko_id_images(
    sku: str = "",
    article: str = "",
    same_color_skus: Optional[set] = None,
    other_color_skus: Optional[set] = None,
    target_color: str = "",
) -> List[str]:
    """
    Ambil galeri foto studio resmi dari web official https://suko.id/ secara ketat per warna (0% campur warna).
    """
    clean_sku = str(sku or "").strip()
    clean_art = sanitize_article_code(article, own_sku=clean_sku).upper()
    clean_art_base = re.sub(r"-\d+$", "", clean_art) if clean_art else ""
    same_set = {str(s).strip() for s in (same_color_skus or set()) if str(s).strip()}
    if clean_sku:
        same_set.add(clean_sku)
    other_set = {str(s).strip() for s in (other_color_skus or set()) if str(s).strip()} - same_set
    target_col_norm = _norm_color_key(target_color)

    probe_skus: List[str] = []
    for s in ([clean_sku] + sorted(same_set) + sorted(other_set)):
        if s and s.isdigit() and len(s) >= 7 and s not in probe_skus:
            probe_skus.append(s)
        if len(probe_skus) >= 3:
            break
    if not probe_skus:
        return []

    parent_ids: List[str] = []
    direct_matched_img = ""
    for p_sku in probe_skus:
        qs = urllib.parse.urlencode({"q": p_sku, "pageSize": "6"})
        st, txt = _http_get_text(f"https://suko.id/api/products/search?{qs}", timeout=1.6)
        if st != 200 or not txt:
            continue
        try:
            s_data = json.loads(txt)
            items = s_data.get("items") or []
        except Exception:
            continue
        for it in items:
            if not isinstance(it, dict):
                continue
            pid = str(it.get("id") or "").strip()
            mv = it.get("matchedVariant") if isinstance(it.get("matchedVariant"), dict) else {}
            mv_sku = str(mv.get("sku") or "").strip()
            mv_col = _norm_color_key(mv.get("color") or "")
            if mv_sku and (mv_sku in same_set or (target_col_norm and mv_col == target_col_norm)):
                u_mv = _normalize_suko_cdn_url(mv.get("image"))
                if u_mv and not direct_matched_img:
                    direct_matched_img = u_mv
            if pid and pid not in parent_ids:
                parent_ids.append(pid)
        if parent_ids:
            break

    for pid in parent_ids[:2]:
        st_d, txt_d = _http_get_text(f"https://suko.id/api/products/{urllib.parse.quote(pid)}", timeout=1.8)
        if st_d != 200 or not txt_d:
            continue
        try:
            p_det = json.loads(txt_d)
        except Exception:
            continue
        art_codes, sku_to_imgs, color_galleries, all_v_skus = _parse_suko_id_product_galleries(p_det)
        v_sku_set = set(all_v_skus)
        art_ok = bool(
            clean_art
            and any(
                a in (clean_art, clean_art_base) or re.sub(r"-\d+$", "", a) in (clean_art, clean_art_base)
                for a in art_codes
            )
        )
        if not (art_ok or (v_sku_set & (same_set | other_set))):
            continue

        for s_same in ([clean_sku] + sorted(same_set)):
            if s_same and s_same in sku_to_imgs:
                return sku_to_imgs[s_same][:6]

        if target_col_norm and target_col_norm in color_galleries:
            return color_galleries[target_col_norm][:6]

    if direct_matched_img:
        return [direct_matched_img]
    return []


def lookup_matahari_images(
    sku: str = "",
    article: str = "",
    barcode: str = "",
    same_color_skus: Optional[set] = None,
    other_color_skus: Optional[set] = None,
    target_color: str = "",
) -> List[str]:
    clean_sku = str(sku or "").strip()
    clean_art = sanitize_article_code(article, own_sku=clean_sku)
    clean_bc = str(barcode or "").strip()
    same_set = {str(s).strip() for s in (same_color_skus or set()) if str(s).strip()}
    if clean_sku:
        same_set.add(clean_sku)
    other_set = {str(s).strip() for s in (other_color_skus or set()) if str(s).strip()} - same_set
    target_color_norm = _norm_color_key(target_color)

    # Prioritaskan pencarian berdasarkan SKU (dan barcode) agar langsung mengenai halaman warna tepat;
    # jangan mengandalkan article saja jika bisa mencampur warna lain!
    queries = [q for q in dict.fromkeys([clean_sku, clean_bc, clean_art]) if q and len(q) >= 4][:2]
    if not queries and not same_set:
        return []

    found_handles: List[str] = []

    def _fetch_suggest(q: str) -> Tuple[List[str], List[str]]:
        qs = urllib.parse.urlencode({"q": q, "resources[type]": "product"})
        status, txt = _http_get_text(f"https://matahari.com/search/suggest.json?{qs}", timeout=1.6)
        if status != 200 or not txt:
            return [], []
        try:
            data = json.loads(txt)
            prods = (((data.get("resources") or {}).get("results") or {}).get("products")) or []
        except Exception:
            return [], []
        q_low = q.lower()
        found: List[str] = []
        handles: List[str] = []
        for p in prods:
            img = str(p.get("image") or "").strip()
            if img.startswith("//"):
                img = f"https:{img}"
            handle = str(p.get("handle") or "").strip()
            url_p = str(p.get("url") or "").lower()
            title = str(p.get("title") or "").lower()
            matched_q = (
                q_low in img.lower()
                or q_low in handle.lower()
                or q_low in url_p
                or (clean_art and clean_art.lower() in title)
            )
            if not matched_q:
                continue
            if handle and handle not in handles:
                handles.append(handle)
            if "cdn.shopify.com/s/files/1/0666/9212/0727/" in img and not _is_junk_image_url(img):
                if img not in found:
                    found.append(img)
        return found, handles

    candidates: List[str] = []
    suko_cands: List[str] = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(2, len(queries) + 1)) as pool:
        f_suko = pool.submit(
            lookup_suko_id_images,
            clean_sku,
            clean_art,
            same_set,
            other_set,
            target_color,
        )
        suggest_futs = [pool.submit(_fetch_suggest, q) for q in queries]
        for fut in suggest_futs:
            try:
                res_imgs, res_handles = fut.result(timeout=2.2)
            except Exception:
                res_imgs, res_handles = [], []
            for u in res_imgs:
                if u not in candidates:
                    candidates.append(u)
            for h in res_handles:
                if h not in found_handles:
                    found_handles.append(h)
        try:
            suko_cands = f_suko.result(timeout=2.8) or []
        except Exception:
            suko_cands = []

    # Ambil sudut foto dari Ajax Shopify `/products/<handle>.js` SECARA KETAT PER WARNA!
    # JANGAN pernah mengambil mentah semua `pjs["images"]` bila produk punya >1 warna karena akan mencampur warna lain!
    if found_handles:
        st_js, txt_js = _http_get_text(f"https://matahari.com/products/{found_handles[0]}.js", timeout=1.6)
        if st_js == 200 and txt_js:
            try:
                pjs = json.loads(txt_js)
                variants = pjs.get("variants") or []
                raw_imgs = pjs.get("images") or []

                # 1. Identifikasi SKU & featured_image milik warna target vs warna lain di halaman Shopify ini
                shopify_same_skus = set(same_set)
                shopify_other_skus = set(other_set)
                matched_featured: List[str] = []
                distinct_colors = set()

                for v in variants:
                    if not isinstance(v, dict):
                        continue
                    v_sku = str(v.get("sku") or "").strip()
                    v_opt_text = " ".join(
                        str(v.get(k) or "") for k in ("option1", "option2", "option3", "title")
                    )
                    v_col_norm = _norm_color_key(v.get("option1") or "")
                    if v_col_norm:
                        distinct_colors.add(v_col_norm)
                    is_same_v = (
                        (v_sku and v_sku in same_set)
                        or (target_color_norm and (target_color_norm == v_col_norm or target_color_norm in _norm_color_key(v_opt_text)))
                    )
                    if is_same_v:
                        if v_sku:
                            shopify_same_skus.add(v_sku)
                        f_img = v.get("featured_image")
                        f_src = f_img.get("src") if isinstance(f_img, dict) else (f_img if isinstance(f_img, str) else "")
                        f_src = str(f_src or "").strip()
                        if f_src.startswith("//"):
                            f_src = f"https:{f_src}"
                        if "cdn.shopify.com/s/files/1/0666/9212/0727/" in f_src and not _is_junk_image_url(f_src):
                            if f_src not in matched_featured:
                                matched_featured.append(f_src)
                    elif v_sku and (same_set or target_color_norm):
                        shopify_other_skus.add(v_sku)

                same_set |= shopify_same_skus
                other_set |= (shopify_other_skus - same_set)

                # Masukkan featured_image warna cocok di posisi paling depan
                for fu in matched_featured:
                    if fu not in candidates:
                        candidates.insert(0, fu)

                # Kumpulkan sudut foto tambahan HANYA jika cocok SKU warna aktif (atau produk memang cuma 1 warna tunggal!)
                is_multi_color_page = len(distinct_colors) > 1 or bool(other_set)
                for raw_u in raw_imgs[:24]:
                    u = str(raw_u or "").strip()
                    if u.startswith("//"):
                        u = f"https:{u}"
                    if "cdn.shopify.com/s/files/1/0666/9212/0727/" not in u or _is_junk_image_url(u):
                        continue
                    u_skus = _extract_skus_from_image_url(u)
                    if other_set and any(s in other_set for s in u_skus):
                        continue
                    if is_multi_color_page:
                        # Pada produk multi-warna, HANYA terima sudut foto tambahan yang bertag SKU warna aktif!
                        if not (u_skus and any(s in same_set for s in u_skus)):
                            continue
                    if u not in candidates:
                        candidates.append(u)
            except Exception:
                pass

    # Terapkan saringan anti-campur-warna final!
    strict_cands = _filter_strict_color_images(candidates, same_color_skus=same_set, other_color_skus=other_set)

    # Utamakan galeri resmi suko.id bila tersedia dengan sudut foto lebih lengkap atau sumber utama kosong!
    if suko_cands and (not strict_cands or len(suko_cands) > len(strict_cands)):
        strict_cands = suko_cands

    # Jalur Alternatif Kilat (Anti-Buntu): bila search suggest belum mengindeks produk ini,
    # coba probe langsung CDN `{sku}-1.jpg` & `{sku}_1.jpg` secara paralel (~300ms)!
    if not strict_cands and clean_sku and clean_sku.isdigit():
        cdn_base = "https://cdn.shopify.com/s/files/1/0666/9212/0727/files"
        direct_probes = [
            f"{cdn_base}/{clean_sku}-1.jpg",
            f"{cdn_base}/{clean_sku}_1.jpg",
            f"{cdn_base}/{clean_sku}-2.jpg",
            f"{cdn_base}/{clean_sku}_2.jpg",
        ]
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(direct_probes)) as pool:
            d_flags = list(pool.map(lambda u: _verify_image_not_grey_logo(u, timeout=1.1), direct_probes))
        strict_cands = [u for u, ok in zip(direct_probes, d_flags) if ok]
        if strict_cands:
            return strict_cands[:6]

    if not strict_cands:
        return []

    # Verifikasi paralel anti logo abu-abu (2.238B / 3.163B) dalam 1 round-trip (~200-400ms!)
    top_cands = strict_cands[:6]
    with concurrent.futures.ThreadPoolExecutor(max_workers=len(top_cands)) as pool:
        ok_flags = list(pool.map(lambda u: _verify_image_not_grey_logo(u, timeout=1.2), top_cands))
    return [u for u, ok in zip(top_cands, ok_flags) if ok]


# ─────────────────────────────────────────────────────────────────────────────
#  5. HOT-SCAN SEED LOGGER (TITIP KE GITHUB ACTIONS PYTHON EXPLORER)
# ─────────────────────────────────────────────────────────────────────────────

def record_hot_scan_seed(sku: str, barcode: Optional[str], article: Optional[str], brand: Optional[str], owner_account: str) -> None:
    if not sku:
        return
    try:
        raw = storage_read_text("analytics/hot-scan-seeds.json", timeout=2.0)
        parsed = json.loads(raw) if raw else {}
        seeds = parsed.get("seeds") if isinstance(parsed, dict) and isinstance(parsed.get("seeds"), list) else []
        now = utc_iso_now()
        seeds = [s for s in seeds if isinstance(s, dict) and str(s.get("sku") or "") != sku]
        seeds.insert(
            0,
            {
                "sku": sku,
                "barcode": barcode or None,
                "article": article or None,
                "brand": brand or None,
                "ownerAccount": owner_account,
                "scannedAt": now,
            },
        )
        payload = json.dumps({"updatedAt": now, "seeds": seeds[:250]}, ensure_ascii=False).encode("utf-8")
        storage_write_bytes("analytics/hot-scan-seeds.json", payload, "application/json", timeout=2.5)
    except Exception:
        pass


# ─────────────────────────────────────────────────────────────────────────────
#  6. BUILD PROBE CANDIDATES & UPSERT TURSO (Product + BarcodeAlias + Catalog)
# ─────────────────────────────────────────────────────────────────────────────

def build_probe_candidates(clean_code: str) -> List[Tuple[str, str]]:
    out: List[Tuple[str, str]] = []
    seen = set()

    def add(kind: str, code: str) -> None:
        c = code.strip()
        if not c:
            return
        k = (kind, c.upper())
        if k not in seen:
            seen.add(k)
            out.append((kind, c))

    is_digits = clean_code.isdigit()
    if is_digits:
        if len(clean_code) >= 11:
            add("upc", clean_code)
            if len(clean_code) == 13:
                cd = calculate_ean13_check_digit(clean_code[:12])
                if cd and cd != clean_code[12]:
                    add("upc", clean_code[:12] + cd)
            elif len(clean_code) == 12:
                add("upc", "0" + clean_code)
            add("sku", clean_code)
        elif len(clean_code) == 8:
            add("sku", clean_code)
            add("upc", clean_code)
        else:
            add("sku", clean_code)
            add("upc", clean_code)
    else:
        # QR / Alfanumerik unik (contoh: 2663005FS, AN011809)
        add("upc", clean_code)
        add("sku", clean_code)
        norm = normalize_code_key(clean_code)
        if norm and norm != clean_code.upper():
            add("upc", norm)
            add("sku", norm)
    return out


def _probe_account_with_deadline(
    account: str,
    candidates: List[Tuple[str, str]],
    deadline: float,
    only_one: Optional[Tuple[str, str]] = None,
) -> Dict[str, Any]:
    cookie = get_storehub_cookie(account, force_refresh=False)
    if not cookie:
        return {"account": account, "items": [], "auth_failed": True}

    probe_list = [only_one] if only_one else candidates[:2]
    remaining = deadline - time.time()
    if remaining < 0.6:
        return {"account": account, "items": [], "timeout": True, "cookie": cookie}

    t_out = min(3.8, max(1.2, remaining))

    # TURBO PARALLEL PROBE: Tembak kandidat utama (`upc` + `sku`) BERSAMAAN dalam 1 round-trip (~300-600ms)!
    def _run_one(pair: Tuple[str, str], active_cookie: str, to_sec: float) -> Tuple[str, str, Dict[str, Any]]:
        k, c = pair
        return k, c, query_detail(k, c, active_cookie, account, timeout=to_sec)

    results: List[Tuple[str, str, Dict[str, Any]]] = []
    if len(probe_list) == 1:
        results = [_run_one(probe_list[0], cookie, t_out)]
    else:
        with concurrent.futures.ThreadPoolExecutor(max_workers=len(probe_list)) as pool:
            futs = [pool.submit(_run_one, p, cookie, t_out) for p in probe_list]
            for f in futs:
                try:
                    results.append(f.result(timeout=t_out + 0.3))
                except Exception:
                    pass

    # Cek hasil langsung (menang tercepat!)
    for k, c, res in results:
        if res.get("cookie"):
            cookie = res["cookie"]
        if res.get("items"):
            return {"account": account, "items": res["items"], "kind": k, "code": c, "cookie": cookie}

    if any(r.get("offline") for _, _, r in results):
        return {"account": account, "items": [], "offline": True, "cookie": cookie}

    # Auto-heal cookie expired dan/atau hash expired secara berurutan (auth dulu agar /item-checker bisa diakses)
    need_hash = any(r.get("action_expired") for _, _, r in results)
    need_auth = any(r.get("auth_failed") for _, _, r in results)
    if (need_hash or need_auth) and (deadline - time.time()) > 1.2:
        if need_auth:
            fresh = get_storehub_cookie(account, force_refresh=True)
            if fresh:
                cookie = fresh
        if need_hash:
            if not resolve_action_hashes(cookie=cookie):
                fresh2 = get_storehub_cookie(account, force_refresh=True)
                if fresh2:
                    cookie = fresh2
                    resolve_action_hashes(cookie=cookie)
        k0, c0 = probe_list[0]
        retry_res = query_detail(k0, c0, cookie, account, timeout=min(2.4, max(0.8, deadline - time.time())))
        cookie = retry_res.get("cookie") or cookie
        if retry_res.get("action_expired") and (deadline - time.time()) > 1.2 and resolve_action_hashes(cookie=cookie):
            retry_res = query_detail(k0, c0, cookie, account, timeout=min(2.2, max(0.8, deadline - time.time())))
            cookie = retry_res.get("cookie") or cookie
        if retry_res.get("items"):
            return {"account": account, "items": retry_res["items"], "kind": k0, "code": c0, "cookie": cookie}
        if retry_res.get("offline"):
            return {"account": account, "items": [], "offline": True, "cookie": cookie}

    return {"account": account, "items": [], "cookie": cookie}


def _upsert_item_and_aliases(
    item: Dict[str, Any],
    scanned_code: str,
    owner_account: str,
    promo: Optional[Dict[str, Any]],
    images: List[str],
    now_iso: str,
    promo_checked: bool = False,
) -> Dict[str, Any]:
    sku = str(item.get("SKU") or item.get("sku") or scanned_code).strip()
    raw_bc = str(item.get("VendorBarcode") or item.get("vendorBarcode") or "").strip()
    all_bcs: List[str] = list(item.get("_all_barcodes") or [])
    if raw_bc and raw_bc not in all_bcs:
        all_bcs.insert(0, raw_bc)
    if scanned_code and scanned_code != sku and scanned_code not in all_bcs:
        all_bcs.append(scanned_code)

    primary_bc = raw_bc or (scanned_code if scanned_code != sku else None)
    raw_style_clean = sanitize_article_code(
        item.get("StyleCode") or item.get("styleCode") or item.get("article"),
        own_sku=sku,
    )
    article = raw_style_clean or sku
    desc = str(item.get("Description") or item.get("ItemDescription") or article or sku).strip()
    brand, dept = normalize_brand_and_dept(item)
    color = _extract_item_color(item)
    size = _extract_item_size(item)
    stok = _extract_item_stock(item)
    if stok is None:
        stok = 0
    harga_normal = _extract_item_price(item) or 0

    hp = promo["hargaPromo"] if promo else None
    diskon = promo["diskon"] if promo else None
    dtype = promo["discountType"] if promo else None
    acara = promo["acara"] if promo else None

    img_url = images[0] if images else None
    imgs_json = json.dumps(images[:6], ensure_ascii=False)

    # Cek apakah barcode utama sudah dipakai SKU lain (hindari UNIQUE constraint error)
    if primary_bc:
        conflict = turso_query('SELECT sku FROM "Product" WHERE barcode = ? LIMIT 1', (primary_bc,), timeout=2.5)
        if conflict and str(conflict[0].get("sku") or "") != sku:
            primary_bc = None

    # Jika promo_checked=True (sudah dicek live ke MDS Retailing), TIMPA langsung kolom promo
    # agar promo baru masuk persis MDS DAN promo lama yang sudah berakhir otomatis dibersihkan ke Harga Normal!
    promo_update_sql = (
        '"hargaPromo" = excluded."hargaPromo", '
        'diskon = excluded.diskon, '
        '"discountType" = excluded."discountType", '
        'acara = excluded.acara, '
        '"fromDate" = NULL, '
        '"toDate" = NULL, '
        if promo_checked
        else (
            '"hargaPromo" = COALESCE(excluded."hargaPromo", "Product"."hargaPromo"), '
            'diskon = COALESCE(excluded.diskon, "Product".diskon), '
            '"discountType" = COALESCE(excluded."discountType", "Product"."discountType"), '
            'acara = COALESCE(excluded.acara, "Product".acara), '
        )
    )

    stmts: List[Tuple[str, Tuple[Any, ...]]] = [
        (
            'INSERT INTO "Product" ('
            'sku, barcode, article, description, brand, dept, color, size, '
            '"hargaNormal", "hargaPromo", diskon, "discountType", acara, '
            '"imageUrl", images, stok, "updatedAt", "createdAt"'
            ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) '
            'ON CONFLICT(sku) DO UPDATE SET '
            'barcode = COALESCE(excluded.barcode, "Product".barcode), '
            'article = CASE '
            'WHEN "Product".article IS NULL OR TRIM("Product".article) IN (\'\', \'0\', \'00\', \'000\', \'-\', \'--\', \'NONE\', \'NULL\', \'N/A\', \'PRODUK BARU\') '
            'THEN excluded.article '
            'WHEN excluded.article != \'\' AND excluded.article != excluded.sku THEN excluded.article '
            'ELSE "Product".article END, '
            'description = CASE '
            'WHEN excluded.description = \'\' THEN "Product".description '
            # Nama POS maksimal 30 karakter: jika nama tersimpan sudah dilengkapi (>31 karakter), jangan ditimpa kembali versi terpotong
            'WHEN LENGTH(SUBSTR("Product".description, 1, INSTR("Product".description || \':\', \':\') - 1)) > 31 '
            'AND LENGTH(SUBSTR(excluded.description, 1, INSTR(excluded.description || \':\', \':\') - 1)) <= 31 '
            'THEN SUBSTR("Product".description, 1, INSTR("Product".description || \':\', \':\') - 1) '
            '|| SUBSTR(excluded.description, INSTR(excluded.description || \':\', \':\')) '
            'ELSE excluded.description END, '
            'brand = CASE WHEN excluded.brand IS NOT NULL AND excluded.brand != \'\' THEN excluded.brand ELSE "Product".brand END, '
            'dept = COALESCE(excluded.dept, "Product".dept), '
            'color = COALESCE(excluded.color, "Product".color), '
            'size = COALESCE(excluded.size, "Product".size), '
            '"hargaNormal" = CASE WHEN excluded."hargaNormal" > 0 THEN excluded."hargaNormal" ELSE "Product"."hargaNormal" END, '
            + promo_update_sql +
            '"imageUrl" = COALESCE(NULLIF("Product"."imageUrl", \'\'), excluded."imageUrl"), '
            'images = CASE WHEN "Product".images IS NULL OR "Product".images = \'\' OR "Product".images = \'[]\' THEN excluded.images ELSE "Product".images END, '
            'stok = excluded.stok, '
            '"updatedAt" = excluded."updatedAt"',
            (
                sku,
                primary_bc,
                article,
                desc,
                brand,
                dept,
                color,
                size,
                harga_normal,
                hp,
                diskon,
                dtype,
                acara,
                img_url,
                imgs_json,
                stok,
                now_iso,
                now_iso,
            ),
        )
    ]

    source_tag = "LIVE_SUKO" if owner_account == "suko" else "LIVE_MUKU"
    for bc in all_bcs[:8]:
        bc_clean = str(bc).strip()
        bc_norm = normalize_code_key(bc_clean)
        if not bc_clean or not bc_norm:
            continue
        stmts.append(
            (
                'INSERT INTO "BarcodeAlias" (barcode, "barcodeNorm", sku, source, "updatedAt") '
                'VALUES (?, ?, ?, ?, ?) '
                'ON CONFLICT(barcode) DO UPDATE SET '
                '"barcodeNorm"=excluded."barcodeNorm", sku=excluded.sku, source=excluded.source, "updatedAt"=excluded."updatedAt"',
                (bc_clean, bc_norm, sku, source_tag, now_iso),
            )
        )

    turso_pipeline(stmts, timeout=4.5)
    return {
        "sku": sku,
        "barcode": primary_bc,
        "article": article,
        "hasValidArticle": bool(raw_style_clean),
        "brand": brand,
        "dept": dept,
        "color": color,
        "size": size,
        "description": desc,
        "stok": stok,
        "hargaNormal": harga_normal,
    }


def _fetch_scoped_siblings(
    clean_sku: str,
    raw_article: Any,
    ref_brand: str = "",
    ref_dept: str = "",
    ref_desc: str = "",
) -> Tuple[Optional[Dict[str, Any]], List[Dict[str, Any]], bool]:
    """
    Mengambil `(main_product, scoped_siblings, has_valid_article)` secara 100% AMAN & TERISOLASI:
    1. SELALU mengambil baris eksak `WHERE sku = clean_sku` terlebih dahulu agar produk utama TIDAK PERNAH
       tertukar ke SKU asing (`siblings[0]`) meskipun ribuan SKU punya `article = '0'`.
    2. HANYA mencari `WHERE article = ?` bila `is_valid_article_code(raw_article)` bernilai True.
    3. Menyaring ketat seluruh kandidat `siblings` berdasarkan `store_group` (SUKO/ZES/MUKU),
       `category_key` (SEPATU vs ATASAN dll.), dan kecocokan sub-brand (mencegah tabrakan kode artikel kembar
       lintas brand seperti `SS03` SUKO vs MAXMURAH FOOTWEAR, `ANDREW` ZES vs VOLO, `CSL01` SUKO vs NEVADA).
    """
    exact_rows = turso_query('SELECT * FROM "Product" WHERE sku = ? LIMIT 1', (clean_sku,), timeout=2.5)
    exact_main = _deserialize_product_row(exact_rows[0]) if exact_rows else None

    eff_brand = str((exact_main or {}).get("brand") or ref_brand or "").strip()
    eff_dept = str((exact_main or {}).get("dept") or ref_dept or "").strip()
    eff_desc = str((exact_main or {}).get("description") or ref_desc or "").strip()
    clean_art = sanitize_article_code(raw_article, own_sku=clean_sku)
    if not clean_art and exact_main:
        clean_art = sanitize_article_code(exact_main.get("article"), own_sku=clean_sku)

    ref_group = resolve_store_group(eff_brand, eff_dept, eff_desc)
    ref_cat = classify_category_key(eff_desc, eff_dept)
    ref_sub_brand = normalize_sub_brand_key(eff_brand, eff_dept, clean_art, eff_desc)
    ref_desc_stem = " ".join(eff_desc.split(":")[0].strip().upper().split()[:2])

    GENERIC_LABELS = {
        "",
        "MUKU",
        "MU+KU",
        "MDS RETAIL",
        "LUQMAN ORG",
        "DEPARTEMEN LAINNYA",
        "MULTI BRANDS",
        "LOCAL BRAND",
        "LADIES CONTEMP",
        "MEN CONTEMP CASUAL",
        "MEN FORMAL",
        "YOUNG FASHION",
        "CHILDREN GIRLS",
        "CHILDREN BOYS",
        "MEN SHOES",
        "LADIES SHOES",
        "CHILDREN SHOES",
        "INTIMATE",
        "ACCESSORIES",
        "HOME",
    }
    ref_brand_tokens = {
        t.strip().upper()
        for t in (eff_brand, eff_dept)
        if t and t.strip().upper() not in GENERIC_LABELS
    }

    def _matches_family_scope(cand: Dict[str, Any]) -> bool:
        if not cand or not cand.get("sku"):
            return False
        if str(cand.get("sku")).strip() == clean_sku:
            return True
        if is_ignored_dummy_row(cand):
            return False
        c_brand = str(cand.get("brand") or "").strip()
        c_dept = str(cand.get("dept") or "").strip()
        c_desc = str(cand.get("description") or "").strip()
        if resolve_store_group(c_brand, c_dept, c_desc) != ref_group:
            return False
        c_cat = classify_category_key(c_desc, c_dept)
        if ref_cat != "OTHER" and c_cat != "OTHER" and c_cat != ref_cat:
            return False
        if ref_group == "MUKU":
            c_sub = normalize_sub_brand_key(c_brand, c_dept, clean_art, c_desc)
            if ref_sub_brand and c_sub:
                if ref_sub_brand == c_sub:
                    return True
                c_stem = " ".join(c_desc.split(":")[0].strip().upper().split()[:2])
                if ref_desc_stem and len(ref_desc_stem) >= 4 and c_stem == ref_desc_stem:
                    return True
                return False
            if ref_brand_tokens:
                c_tokens = {
                    t.strip().upper()
                    for t in (c_brand, c_dept)
                    if t and t.strip().upper() not in GENERIC_LABELS
                }
                if c_tokens and not (
                    (ref_brand_tokens & c_tokens)
                    or any(rt in ct or ct in rt for rt in ref_brand_tokens for ct in c_tokens)
                ):
                    c_stem = " ".join(c_desc.split(":")[0].strip().upper().split()[:2])
                    if not (ref_desc_stem and len(ref_desc_stem) >= 4 and c_stem == ref_desc_stem):
                        return False
        return True

    scoped: List[Dict[str, Any]] = []
    if clean_art:
        raw_sibs = turso_query(
            'SELECT * FROM "Product" WHERE article = ? ORDER BY sku ASC LIMIT 120',
            (clean_art,),
            timeout=3.0,
        )
        scoped = [_deserialize_product_row(r) for r in raw_sibs]
        scoped = [s for s in scoped if _matches_family_scope(s)]
    elif eff_desc and ":" in eff_desc and eff_dept and not is_ignored_dummy_row(exact_main or {"description": eff_desc}):
        parent_name = eff_desc.split(":", 1)[0].strip()
        if len(parent_name) >= 6:
            raw_sibs = turso_query(
                'SELECT * FROM "Product" WHERE dept = ? AND description LIKE ? ORDER BY sku ASC LIMIT 60',
                (eff_dept, f"{parent_name}:%"),
                timeout=2.8,
            )
            scoped = [_deserialize_product_row(r) for r in raw_sibs]
            scoped = [s for s in scoped if _matches_family_scope(s)]

    if exact_main:
        seen_skus = {str(s.get("sku") or "").strip() for s in scoped}
        if clean_sku not in seen_skus:
            scoped.insert(0, exact_main)
        else:
            scoped = [exact_main if str(s.get("sku") or "").strip() == clean_sku else s for s in scoped]

    if not exact_main and scoped:
        exact_main = next((s for s in scoped if str(s.get("sku") or "").strip() == clean_sku), None)

    return exact_main, (scoped if scoped else ([exact_main] if exact_main else [])), bool(clean_art)


def _make_mds_sku8(base7: int) -> str:
    """Bangun 8-digit SKU ritel valid dari 7-digit nomor urut menggunakan bobot Modulo-10 (1,2,1,2,1,2,1)."""
    if base7 <= 0 or base7 > 9_999_999:
        return ""
    s = f"{base7:07d}"
    weights = (1, 2, 1, 2, 1, 2, 1)
    chk = (10 - (sum(int(s[i]) * weights[i] for i in range(7)) % 10)) % 10
    return f"{s}{chk}"


def _inspect_matrix_completeness(
    matrix_rows: List[Dict[str, Any]],
    siblings: List[Dict[str, Any]],
    has_valid_style_code: bool,
) -> Dict[str, Any]:
    """
    Membandingkan matriks `Relasi Stok` (warna × ukuran) dari server dengan daftar `siblings` di DB
    untuk mendeteksi apakah masih ada warna atau ukuran yang belum terdaftar di DB.
    """
    if not has_valid_style_code or not matrix_rows:
        return {
            "needsFamilyExpansion": False,
            "expectedColorsCount": 0,
            "missingColorsCount": 0,
            "missingVariantsHint": 0,
        }

    matrix_colors: set = set()
    nonzero_cells: set = set()
    total_cells = 0
    for r in matrix_rows:
        col_raw = str(r.get("COLOR & SIZE") or r.get("COLOR") or r.get("Color") or "").strip()
        col_norm = _norm_color_key(col_raw)
        if col_norm:
            matrix_colors.add(col_norm)
        for k, v in r.items():
            k_up = str(k).strip().upper()
            if k_up in ("COLOR & SIZE", "COLOR", "TOTAL", "GRAND TOTAL"):
                continue
            sz_norm = normalize_code_key(k_up)
            if not sz_norm:
                continue
            total_cells += 1
            qty = parse_stock_int(v) or 0
            if qty > 0 and col_norm:
                nonzero_cells.add((col_norm, sz_norm))

    db_colors: set = set()
    db_cells: set = set()
    for s in siblings:
        c_n = _norm_color_key(s.get("color"))
        sz_n = normalize_code_key(s.get("size"))
        if c_n:
            db_colors.add(c_n)
        if c_n and sz_n:
            db_cells.add((c_n, sz_n))

    missing_colors = matrix_colors - db_colors
    missing_nonzero = nonzero_cells - db_cells
    needs_exp = bool(
        missing_colors
        or missing_nonzero
        or (len(siblings) <= 1 and total_cells > 1)
    )
    return {
        "needsFamilyExpansion": needs_exp,
        "expectedColorsCount": len(matrix_colors),
        "missingColorsCount": len(missing_colors),
        "missingVariantsHint": max(len(missing_nonzero), len(missing_colors), (total_cells - 1 if len(siblings) <= 1 and total_cells > 1 else 0)),
    }


def _sync_catalog_article_for_family(article: str, siblings: List[Dict[str, Any]], now_iso: str) -> None:
    if not siblings:
        return
    primary = siblings[0]
    if is_ignored_dummy_row(primary):
        return
    primary_sku = str(primary.get("sku") or "").strip()
    clean_art = sanitize_article_code(article or primary.get("article"), own_sku=primary_sku)
    brand_group = resolve_store_group(
        str(primary.get("brand") or ""),
        str(primary.get("dept") or ""),
        str(primary.get("description") or ""),
    )
    sub_brand = str(primary.get("brand") or primary.get("dept") or brand_group).strip().upper()[:60]
    cat_key = classify_category_key(str(primary.get("description") or ""), str(primary.get("dept") or ""))

    if clean_art:
        art_key = f"ART::{brand_group}::{cat_key}::{clean_art.upper()}"
        stored_article = clean_art
    else:
        base_desc = str(primary.get("description") or "").split(":")[0].strip().upper()
        if len(base_desc) >= 3:
            brand_u = str(primary.get("brand") or "").strip().upper()
            dept_u = str(primary.get("dept") or "").strip().upper()
            art_key = f"DESC::{brand_u}::{dept_u}::{base_desc}"
        elif primary_sku:
            art_key = f"SKU::{primary_sku}"
        else:
            return
        stored_article = primary_sku or None

    total_stok = sum(max(0, int(s.get("stok") or 0)) for s in siblings)
    colors = sorted({str(s.get("color") or "").strip() for s in siblings if s.get("color")})
    sizes = sorted({str(s.get("size") or "").strip() for s in siblings if s.get("size")})
    img_url = next((s.get("imageUrl") for s in siblings if s.get("imageUrl")), None)
    has_promo = any(bool(s.get("hargaPromo") or s.get("diskon")) for s in siblings)
    promo_row = next((s for s in siblings if s.get("hargaPromo") or s.get("diskon")), primary)
    # Sort rank selaras Page-1 Stock-First: stok > 0 di atas!
    sort_rank = (0 if total_stok > 0 else 1_000_000) + (0 if img_url else 100_000) + max(0, 50_000 - min(total_stok, 50_000))

    try:
        turso_pipeline(
            [
                (
                    'INSERT INTO "CatalogArticle" ('
                    'key, sku, barcode, article, description, brand, dept, "brandGroup", "subBrand", "categoryKey", '
                    'color, size, stok, "hargaNormal", "hargaPromo", diskon, "discountType", acara, "toDate", '
                    '"imageUrl", "articleGroupCount", "articleTotalStok", "articleColors", "articleSizes", '
                    '"articleHasPromo", "articlePromoLabel", "sortRank", "updatedAt"'
                    ') VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) '
                    'ON CONFLICT(key) DO UPDATE SET '
                    'stok=excluded.stok, "hargaNormal"=excluded."hargaNormal", "hargaPromo"=excluded."hargaPromo", '
                    'diskon=excluded.diskon, "discountType"=excluded."discountType", acara=excluded.acara, '
                    '"imageUrl"=COALESCE(excluded."imageUrl", "CatalogArticle"."imageUrl"), '
                    '"articleGroupCount"=excluded."articleGroupCount", "articleTotalStok"=excluded."articleTotalStok", '
                    '"articleColors"=excluded."articleColors", "articleSizes"=excluded."articleSizes", '
                    '"articleHasPromo"=excluded."articleHasPromo", "articlePromoLabel"=excluded."articlePromoLabel", '
                    '"sortRank"=excluded."sortRank", "updatedAt"=excluded."updatedAt"',
                    (
                        art_key,
                        primary.get("sku"),
                        primary.get("barcode"),
                        stored_article,
                        primary.get("description") or stored_article,
                        primary.get("brand"),
                        primary.get("dept"),
                        brand_group,
                        sub_brand,
                        cat_key,
                        primary.get("color"),
                        primary.get("size"),
                        int(primary.get("stok") or 0),
                        float(primary.get("hargaNormal") or 0),
                        promo_row.get("hargaPromo"),
                        promo_row.get("diskon"),
                        promo_row.get("discountType"),
                        promo_row.get("acara"),
                        promo_row.get("toDate"),
                        img_url,
                        len(siblings),
                        total_stok,
                        json.dumps(colors, ensure_ascii=False),
                        json.dumps(sizes, ensure_ascii=False),
                        1 if has_promo else 0,
                        promo_row.get("diskon") or promo_row.get("acara"),
                        sort_rank,
                        now_iso,
                    ),
                )
            ],
            timeout=3.5,
        )
    except Exception:
        pass


# ─────────────────────────────────────────────────────────────────────────────
#  7. PUBLIC ACTIONS: SCAN | FAST-STOCK | HEAL-IMAGE | REFRESH-COOKIE
# ─────────────────────────────────────────────────────────────────────────────

def _build_blurry_hangtag_fallbacks(code: str) -> List[Tuple[str, str]]:
    """
    Problem-Solver Anti-Hangtag Buram (hanya jalan jika kode persis tidak ketemu!):
    Menangani salah baca huruf/angka yang paling sering terjadi di hangtag cetak buram:
    - Di bagian angka awal: O->0, I/L->1, S->5, B->8
    - Di akhiran size (FS/XS/S/M/L/XL): 5->S, 0->O, 1->L (contoh: 2663005F5 -> 2663005FS, 266300SFS -> 2663005FS!)
    """
    up = str(code or "").strip().upper()
    if len(up) < 6 or len(up) > 18 or up.isdigit():
        return []
    alts: List[str] = []
    # 1. Akhiran F5 -> FS, X5 -> XS, 5 -> S (size suffix)
    if up.endswith("F5"):
        alts.append(up[:-2] + "FS")
    elif up.endswith("X5"):
        alts.append(up[:-2] + "XS")
    elif re.search(r"[A-Z]5$", up):
        alts.append(up[:-1] + "S")
    # 2. Karakter buram di prefix angka sebelum 2-3 huruf akhiran (misal 266300SFS -> 2663005FS, 2663O05FS -> 2663005FS)
    m_split = re.match(r"^([A-Z0-9]{5,12})([A-Z]{2,3})$", up)
    if m_split:
        prefix, suffix = m_split.group(1), m_split.group(2)
        fixed_prefix = prefix.replace("O", "0").replace("I", "1").replace("S", "5").replace("B", "8")
        if fixed_prefix != prefix:
            alts.append(fixed_prefix + suffix)
    # 3. Koreksi O->0 global jika mayoritas angka
    if sum(ch.isdigit() for ch in up) >= 4 and "O" in up:
        alts.append(up.replace("O", "0"))

    out: List[Tuple[str, str]] = []
    seen = {up}
    for a in alts:
        if a and a not in seen:
            seen.add(a)
            out.append(("upc", a))
            out.append(("sku", a))
    return out[:4]


def run_live_scan(
    code: str,
    preferred_account: Optional[str] = None,
    with_images: bool = True,
    max_seconds: float = 5.8,
) -> Dict[str, Any]:
    t0 = time.time()
    clean_code = str(code or "").strip()
    if not clean_code:
        return {"success": False, "error": "Kode barcode/SKU kosong"}

    deadline = t0 + max(3.5, min(float(max_seconds), 6.5))
    candidates = build_probe_candidates(clean_code)

    # Tentukan akun pembuka cerdas: QR/Alfanumerik -> Mu+Ku duluan; EAN 234000* -> SUKO/Mu+Ku
    if preferred_account in ("suko", "muku"):
        first_acc = preferred_account
    elif not clean_code.isdigit():
        first_acc = "muku"
    elif clean_code.startswith("234000"):
        first_acc = "suko"
    else:
        first_acc = "muku"
    second_acc = "suko" if first_acc == "muku" else "muku"

    # Langkah 1: Cari master produk (1 akun dulu -> fallback akun 2 jika belum ketemu)
    outcome = _probe_account_with_deadline(first_acc, candidates, deadline)
    if not outcome.get("items") and not outcome.get("offline") and (deadline - time.time()) > 1.2:
        alt = _probe_account_with_deadline(second_acc, candidates, deadline)
        if alt.get("items") or alt.get("offline"):
            outcome = alt

    # Langkah 1B: Self-Heal Hangtag Buram (jika kode persis 0 hasil, otomatis coba koreksi O/0, S/5, F5->FS!)
    was_healed = False
    if not outcome.get("items") and not outcome.get("offline") and (deadline - time.time()) > 0.7:
        blurry_cands = _build_blurry_hangtag_fallbacks(clean_code)
        if blurry_cands:
            healed = _probe_account_with_deadline(first_acc, blurry_cands, deadline)
            if not healed.get("items") and not healed.get("offline") and (deadline - time.time()) > 0.7:
                healed2 = _probe_account_with_deadline(second_acc, blurry_cands, deadline)
                if healed2.get("items") or healed2.get("offline"):
                    healed = healed2
            if healed.get("items"):
                outcome = healed
                was_healed = True

    if outcome.get("offline"):
        # Fallback Turso DB terisolasi ketat saat server toko tutup malam hari
        db_hit = turso_query(
            'SELECT sku, article, brand, dept, description FROM "Product" WHERE sku = ? OR barcode = ? LIMIT 1',
            (clean_code, clean_code),
            timeout=2.5,
        )
        if db_hit:
            h0 = db_hit[0]
            m_off, s_off, _ = _fetch_scoped_siblings(
                str(h0["sku"]),
                h0.get("article"),
                str(h0.get("brand") or ""),
                str(h0.get("dept") or ""),
                str(h0.get("description") or ""),
            )
            if m_off:
                if not m_off.get("color"):
                    m_off["color"] = _extract_item_color(m_off)
                return {
                    "success": True,
                    "sku": m_off.get("sku"),
                    "barcode": m_off.get("barcode"),
                    "article": sanitize_article_code(m_off.get("article"), own_sku=str(m_off.get("sku") or "")) or m_off.get("sku"),
                    "stok": int(m_off.get("stok") or 0),
                    "data": m_off,
                    "siblings": s_off,
                    "storeOffline": True,
                    "message": "Server toko fisik sedang istirahat (malam hari). Menampilkan data tersimpan.",
                    "elapsedMs": int((time.time() - t0) * 1000),
                }
        return {
            "success": False,
            "sku": clean_code,
            "storeOffline": True,
            "message": "Server toko fisik sedang istirahat (malam hari). Menampilkan stok tersimpan.",
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    items = outcome.get("items") or []
    if not items:
        return {
            "success": False,
            "sku": clean_code,
            "message": f"Produk tidak ditemukan di server toko maupun database lokal ({clean_code}).",
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    # Langkah 2: Kunci pemilik toko 100% DETERMINISTIK dari Brand & Department!
    primary_raw = items[0]
    det_brand, det_dept = normalize_brand_and_dept(primary_raw)
    owner_acc = resolve_owner_account(det_brand, det_dept, str(primary_raw.get("Description") or ""))
    active_cookie = outcome.get("cookie") or ""
    active_kind = outcome.get("kind") or "upc"
    active_code = outcome.get("code") or clean_code

    # Langkah 3: Jika akun awal != pemilik toko sebenarnya -> pindah tepat 1× ke akun pemilik!
    if owner_acc != outcome.get("account") and (deadline - time.time()) > 1.0:
        owner_probe = _probe_account_with_deadline(
            owner_acc,
            candidates,
            deadline,
            only_one=(active_kind, active_code),
        )
        if owner_probe.get("items"):
            items = owner_probe["items"]
            primary_raw = items[0]
            active_cookie = owner_probe.get("cookie") or active_cookie

    seed_sku = str(primary_raw.get("SKU") or primary_raw.get("sku") or clean_code).strip()
    seed_article = sanitize_article_code(primary_raw.get("StyleCode") or primary_raw.get("styleCode"), own_sku=seed_sku)
    has_valid_style_code = bool(seed_article)
    seed_normal = _extract_item_price(primary_raw) or 0
    seed_color = _extract_item_color(primary_raw) or ""

    # Langkah 4: Jalankan PARALEL (Matrix Stock + Live Promo + Foto Studio) dalam 1 siklus kilat (< 2,2 dtk)!
    # PENTING: JANGAN panggil `query_stock_matrix` bila `StyleCode` dummy ("0"/"-") karena MDS Retailing sendiri
    # mencampur ratusan produk berbeda yang sama-sama ber-StyleCode "0" di tabel Relasi Stok!
    matrix_rows: List[Dict[str, Any]] = []
    live_promo: Optional[Dict[str, Any]] = None
    promo_checked = False
    found_images: List[str] = []

    enrich_budget = max(1.4, min(2.4, deadline - time.time()))
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        fut_matrix = (
            pool.submit(query_stock_matrix, seed_sku, active_cookie, owner_acc, enrich_budget)
            if has_valid_style_code
            else None
        )
        fut_promo = pool.submit(query_promotion_checked, active_kind, active_code, active_cookie, owner_acc, seed_normal, enrich_budget)
        fut_img = (
            pool.submit(
                lookup_matahari_images,
                seed_sku,
                seed_article,
                clean_code,
                {seed_sku},
                None,
                seed_color,
            )
            if with_images
            else None
        )
        if fut_matrix is not None:
            try:
                m_res = fut_matrix.result(timeout=enrich_budget + 0.3)
                matrix_rows = m_res.get("rows") or []
            except Exception:
                matrix_rows = []
        try:
            p_res = fut_promo.result(timeout=enrich_budget + 0.3)
            promo_checked = bool(p_res.get("checked"))
            live_promo = p_res.get("promo")
        except Exception:
            live_promo = None
            promo_checked = False
        if fut_img is not None:
            try:
                found_images = fut_img.result(timeout=enrich_budget + 0.3)
            except Exception:
                found_images = []

    # Fallback Promo Probe: bila tadi scan pakai UPC/QR & hasil 0 promo, coba 1x cepat pakai SKU!
    if not live_promo and active_kind != "sku" and seed_sku and (deadline - time.time()) > 0.6:
        try:
            p_fb = query_promotion_checked("sku", seed_sku, active_cookie, owner_acc, seed_normal, min(1.8, deadline - time.time()))
            if p_fb.get("checked"):
                promo_checked = True
                if p_fb.get("promo"):
                    live_promo = p_fb["promo"]
        except Exception:
            pass

    # Langkah 5: Simpan ke Turso (`Product` + `BarcodeAlias`)
    # Gunakan active_code (kode terverifikasi StoreHub) agar kode typo hangtag buram tidak mencemari BarcodeAlias!
    canonical_code = active_code if was_healed else clean_code
    now_iso = utc_iso_now()
    saved_meta = _upsert_item_and_aliases(
        primary_raw, canonical_code, owner_acc, live_promo, found_images, now_iso, promo_checked=promo_checked
    )
    # Upsert item tambahan HANYA bila StyleCode valid & berasal dari artikel yang sama
    if has_valid_style_code:
        for extra in items[1:12]:
            extra_art = sanitize_article_code(extra.get("StyleCode") or extra.get("styleCode"))
            if extra_art and extra_art.upper() == seed_article.upper():
                try:
                    _upsert_item_and_aliases(
                        extra, "", owner_acc, None, [], now_iso, promo_checked=False
                    )
                except Exception:
                    pass

    # Ambil keluarga artikel TERISOLASI KETAT (anti campur `article = '0'` & anti tabrakan lintas brand!)
    main_product, siblings, has_scoped_article = _fetch_scoped_siblings(
        saved_meta["sku"],
        seed_article,
        saved_meta.get("brand") or det_brand,
        saved_meta.get("dept") or det_dept,
        saved_meta.get("description") or "",
    )

    primary_color_norm = _norm_color_key(seed_color or (main_product or {}).get("color") or "")
    updated_variants: List[Dict[str, Any]] = []
    if siblings and has_valid_style_code:
        sync_stmts: List[Tuple[str, Tuple[Any, ...]]] = []
        for sib in siblings:
            sib_sku = str(sib.get("sku") or "").strip()
            if not sib_sku or sib_sku == saved_meta["sku"]:
                continue
            new_stok = int(sib.get("stok") or 0)
            stok_changed = False
            if matrix_rows:
                mq = match_matrix_qty(matrix_rows, sib.get("color"), sib.get("size"))
                if mq is not None and mq != new_stok:
                    new_stok = mq
                    sib["stok"] = mq
                    stok_changed = True
                    updated_variants.append({"sku": sib_sku, "stok": mq})

            # ATURAN MUTLAK HARGA MDS:
            # 1. DILARANG menimpa `hargaNormal` SKU lain bila SKU lain tsb sudah punya `hargaNormal > 0` yang berbeda!
            # 2. Promo warna sama HANYA boleh disinkronkan ke size lain bila `hargaNormal` size tsb SAMA PERSIS dengan `seed_normal`!
            sib_normal = int(sib.get("hargaNormal") or 0)
            same_color = bool(primary_color_norm and _norm_color_key(sib.get("color")) == primary_color_norm)
            same_base_price = bool(seed_normal > 0 and (sib_normal == seed_normal or sib_normal <= 0))

            if same_color and same_base_price and promo_checked:
                eff_normal = sib_normal if sib_normal > 0 else seed_normal
                sib["hargaNormal"] = eff_normal
                sib["hargaPromo"] = live_promo["hargaPromo"] if live_promo else None
                sib["diskon"] = live_promo["diskon"] if live_promo else None
                sib["discountType"] = live_promo["discountType"] if live_promo else None
                sib["acara"] = live_promo["acara"] if live_promo else None
                sib["fromDate"] = None
                sib["toDate"] = None
                sib["updatedAt"] = now_iso
                sync_stmts.append((
                    'UPDATE "Product" SET stok = ?, "hargaNormal" = ?, "hargaPromo" = ?, diskon = ?, "discountType" = ?, acara = ?, "fromDate" = NULL, "toDate" = NULL, "updatedAt" = ? WHERE sku = ?',
                    (new_stok, eff_normal, sib["hargaPromo"], sib["diskon"], sib["discountType"], sib["acara"], now_iso, sib_sku),
                ))
            elif stok_changed:
                sib["updatedAt"] = now_iso
                sync_stmts.append(('UPDATE "Product" SET stok = ?, "updatedAt" = ? WHERE sku = ?', (new_stok, now_iso, sib_sku)))

        if sync_stmts:
            try:
                turso_pipeline(sync_stmts, timeout=3.5)
            except Exception:
                pass

    # Pastikan `main_product` SELALU SKU yang di-scan (TIDAK PERNAH fallback ke SKU asing!)
    main_product = next((s for s in siblings if str(s.get("sku") or "") == saved_meta["sku"]), main_product)
    all_skus = [s["sku"] for s in siblings if s.get("sku")]
    aliases: List[Dict[str, Any]] = []
    if all_skus:
        ph = ",".join("?" for _ in all_skus[:60])
        aliases = turso_query(
            f'SELECT barcode, "barcodeNorm", sku FROM "BarcodeAlias" WHERE sku IN ({ph})',
            tuple(all_skus[:60]),
            timeout=2.5,
        )

    # Sinkronkan CatalogArticle + Hot-Scan Seed (paralel & cepat)
    with concurrent.futures.ThreadPoolExecutor(max_workers=2) as pool:
        pool.submit(_sync_catalog_article_for_family, saved_meta["article"], siblings, now_iso)
        pool.submit(
            record_hot_scan_seed,
            saved_meta["sku"],
            saved_meta["barcode"] or (canonical_code if canonical_code != saved_meta["sku"] else None),
            saved_meta["article"],
            saved_meta["brand"],
            owner_acc,
        )

    matrix_meta = _inspect_matrix_completeness(matrix_rows, siblings, has_valid_style_code)

    return {
        "success": True,
        "sku": saved_meta["sku"],
        "barcode": saved_meta["barcode"],
        "article": saved_meta["article"],
        "ownerAccount": owner_acc,
        "stok": int((main_product or {}).get("stok") or saved_meta["stok"] or 0),
        "data": main_product,
        "siblings": siblings,
        "aliases": aliases,
        "updatedVariants": updated_variants,
        "imagesMatched": len(found_images),
        "healedFrom": clean_code if was_healed else None,
        "resolvedCode": active_code,
        "needsFamilyExpansion": matrix_meta["needsFamilyExpansion"],
        "expectedColorsCount": matrix_meta["expectedColorsCount"],
        "missingColorsCount": matrix_meta["missingColorsCount"],
        "missingVariantsHint": matrix_meta["missingVariantsHint"],
        "source": "PYTHON_LIVE_ENGINE",
        "elapsedMs": int((time.time() - t0) * 1000),
    }


def run_fast_stock(
    sku: str,
    family_variants: List[Dict[str, Any]],
    article: Optional[str] = None,
    brand_group: Optional[str] = None,
) -> Dict[str, Any]:
    """
    LIVE SINKRON PENUH (100% Persis MDS Retailing dalam 1 Siklus Paralel!):
    Menyinkronkan SEMUA data produk secara live dari StoreHub MDS Retailing:
    1. Detail Barang (`checkItemDetail`): Harga Normal, Barcode UPC, StyleCode/Artikel, Deskripsi, Brand, Dept, Color, Size, SOH.
    2. Detail Promo (`checkItemPromotion`): Harga Promo SP / Diskon % / Bundling / BR-NAME + otomatis bersihkan promo basi bila sudah Harga Normal!
    3. Relasi Stok (`checkItemStock`): Stok seluruh varian warna & ukuran dalam 1 artikel.
    4. Simpan penuh ke Turso (`Product` + `BarcodeAlias` + `CatalogArticle`) & kembalikan `data` + `siblings` terbaru ke UI & cache HP!
    """
    t0 = time.time()
    clean_sku = str(sku or "").strip()
    if not clean_sku:
        return {"success": False, "error": "SKU wajib diisi"}

    # Baca baris eksisting 1x (untuk KUNCI ROLE AKUN MDS, barcode, normal price hint, imageUrl, & artikel)
    existing_rows = turso_query(
        'SELECT sku, barcode, article, brand, dept, description, color, size, "hargaNormal", stok, "imageUrl" FROM "Product" WHERE sku = ? LIMIT 1',
        (clean_sku,),
        timeout=2.2,
    )
    ex0 = existing_rows[0] if existing_rows else {}
    bg_db = (
        resolve_store_group(str(ex0.get("brand") or ""), str(ex0.get("dept") or ""), str(ex0.get("description") or ""))
        if ex0 and (ex0.get("brand") or ex0.get("dept"))
        else ""
    )
    bg_req = str(brand_group or "").strip().upper()
    bg = bg_db if bg_db in ("SUKO", "MUKU", "ZES") else (bg_req if bg_req in ("SUKO", "MUKU", "ZES") else "")
    role_locked = bg in ("SUKO", "MUKU", "ZES")
    # KUNCI DETERMINISTIK ROLE AKUN MDS:
    # - SUKO -> akun `suko` (M223515 — Luqman Arif)
    # - Mu+Ku / ZES -> akun `muku` (M223708 — Aurel Sabrina Rahmadita)
    owner_acc = "suko" if bg == "SUKO" else "muku"
    alt_acc = "muku" if owner_acc == "suko" else "suko"
    normal_hint = int(round(float(ex0.get("hargaNormal") or 0))) if ex0 else 0
    existing_bc = str(ex0.get("barcode") or "").strip()
    resolved_article = sanitize_article_code(article or ex0.get("article"), own_sku=clean_sku)
    has_valid_hint_art = bool(resolved_article)
    needs_img_heal = not bool(str(ex0.get("imageUrl") or "").strip())

    cookie = get_storehub_cookie(owner_acc, force_refresh=False)
    if not cookie:
        return {"success": False, "sku": clean_sku, "storeOffline": True, "message": "Sesi toko belum tersedia."}

    def _run_parallel_trio(active_cookie: str, active_acc: str, budget: float = 4.2, fetch_img: bool = False):
        workers = 4 if fetch_img else 3
        with concurrent.futures.ThreadPoolExecutor(max_workers=workers) as pool:
            f_det = pool.submit(query_detail, "sku", clean_sku, active_cookie, active_acc, budget)
            f_mat = (
                pool.submit(query_stock_matrix, clean_sku, active_cookie, active_acc, budget)
                if has_valid_hint_art
                else None
            )
            f_pro = pool.submit(query_promotion_checked, "sku", clean_sku, active_cookie, active_acc, normal_hint, budget)
            f_img = (
                pool.submit(
                    lookup_matahari_images,
                    clean_sku,
                    resolved_article,
                    existing_bc,
                    {clean_sku},
                    None,
                    str(ex0.get("color") or ""),
                )
                if fetch_img
                else None
            )
            d_r = f_det.result(timeout=budget + 0.5)
            m_r = f_mat.result(timeout=budget + 0.5) if f_mat is not None else {"rows": []}
            p_r = f_pro.result(timeout=budget + 0.5)
            imgs_r: List[str] = []
            if f_img is not None:
                try:
                    imgs_r = f_img.result(timeout=min(2.6, budget))
                except Exception:
                    imgs_r = []
        return d_r, m_r, p_r, imgs_r

    try:
        d_res, m_res, p_res, healed_imgs = _run_parallel_trio(cookie, owner_acc, 4.2, fetch_img=needs_img_heal)
    except Exception:
        d_res, m_res, p_res, healed_imgs = {"items": []}, {"rows": []}, {"checked": False, "promo": None}, []

    cookie = d_res.get("cookie") or m_res.get("cookie") or cookie
    if d_res.get("auth_failed") or m_res.get("auth_failed") or p_res.get("auth_failed"):
        fresh = get_storehub_cookie(owner_acc, force_refresh=True)
        if fresh:
            cookie = fresh
            d_res, m_res, p_res, h_retry = _run_parallel_trio(cookie, owner_acc, 4.0, fetch_img=False)
            healed_imgs = healed_imgs or h_retry
    if d_res.get("action_expired") or m_res.get("action_expired") or p_res.get("action_expired"):
        resolved_ok = resolve_action_hashes(cookie=cookie)
        if not resolved_ok:
            fresh = get_storehub_cookie(owner_acc, force_refresh=True)
            if fresh:
                cookie = fresh
                resolved_ok = resolve_action_hashes(cookie=cookie)
        if resolved_ok:
            d_res, m_res, p_res, h_retry = _run_parallel_trio(cookie, owner_acc, 4.0, fetch_img=False)
            healed_imgs = healed_imgs or h_retry

    # STRICT ROLE LOCK:
    # HANYA boleh mencoba akun alternatif jika role produk belum diketahui (`not role_locked`).
    # Jika produk sudah jelas SUKO atau Mu+Ku, DILARANG mencampur ke akun toko lain!
    if (not role_locked) and not (d_res.get("items") or m_res.get("rows")) and not (d_res.get("offline") or m_res.get("offline")):
        alt_cookie = get_storehub_cookie(alt_acc, force_refresh=False)
        if alt_cookie:
            d2, m2, p2, _ = _run_parallel_trio(alt_cookie, alt_acc, 3.8, fetch_img=False)
            if d2.get("items") or m2.get("rows"):
                owner_acc = alt_acc
                cookie = alt_cookie
                d_res, m_res, p_res = d2, m2, p2

    # Verifikasi silang owner sejati dari hasil checkItemDetail: bila tidak cocok role, wajib pindah tepat 1x ke pemilik sah!
    if d_res.get("items"):
        det_brand, det_dept = normalize_brand_and_dept(d_res["items"][0])
        true_owner = resolve_owner_account(det_brand, det_dept, str(d_res["items"][0].get("Description") or ""))
        if true_owner != owner_acc:
            true_cookie = get_storehub_cookie(true_owner, force_refresh=False)
            if true_cookie:
                dt_r, mt_r, pt_r, _ = _run_parallel_trio(true_cookie, true_owner, 3.8, fetch_img=False)
                if dt_r.get("items") or mt_r.get("rows"):
                    owner_acc = true_owner
                    cookie = true_cookie
                    d_res, m_res, p_res = dt_r, mt_r, pt_r

    if (d_res.get("offline") or m_res.get("offline")) and not (d_res.get("items") or m_res.get("rows")):
        m_off, s_off, _ = _fetch_scoped_siblings(
            clean_sku,
            resolved_article,
            str(ex0.get("brand") or ""),
            str(ex0.get("dept") or ""),
            str(ex0.get("description") or ""),
        )
        if m_off:
            if not m_off.get("color"):
                m_off["color"] = _extract_item_color(m_off)
            acc_prof_off = ACCOUNT_PROFILES.get(owner_acc) or {}
            owner_lbl_off = f"luqman.org • {acc_prof_off.get('label', owner_acc.upper())}"
            return {
                "success": True,
                "sku": clean_sku,
                "article": resolved_article or clean_sku,
                "stok": int(m_off.get("stok") or 0),
                "ownerAccount": owner_acc,
                "ownerAccountLabel": owner_lbl_off,
                "data": m_off,
                "siblings": s_off,
                "hargaNormal": m_off.get("hargaNormal"),
                "hargaPromo": m_off.get("hargaPromo"),
                "storeOffline": True,
                "message": "Toko sedang tutup (malam hari). Menampilkan data tersimpan.",
                "elapsedMs": int((time.time() - t0) * 1000),
            }
        return {
            "success": False,
            "sku": clean_sku,
            "storeOffline": True,
            "message": "Toko sedang tutup (malam hari). Menampilkan data tersimpan.",
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    d_items = d_res.get("items") or []
    matrix_rows = m_res.get("rows") or []
    promo_checked = bool(p_res.get("checked"))
    live_promo = p_res.get("promo")

    # Tentukan harga normal & StyleCode live paling akurat dari checkItemDetail
    primary_raw = d_items[0] if d_items else None
    live_style_clean = (
        sanitize_article_code(primary_raw.get("StyleCode") or primary_raw.get("styleCode"), own_sku=clean_sku)
        if primary_raw
        else resolved_article
    )
    has_valid_style_code = bool(live_style_clean)
    # Bila ternyata DB belum punya hint artikel tapi MDS checkItemDetail baru menemukan StyleCode valid, tarik matrix 1x!
    if has_valid_style_code and not matrix_rows and cookie:
        try:
            m_late = query_stock_matrix(clean_sku, cookie, owner_acc, timeout=2.2)
            matrix_rows = m_late.get("rows") or []
        except Exception:
            matrix_rows = []
    # Sebaliknya, bila StyleCode MDS adalah dummy ("0"/"-"), BUANG matrix_rows agar tidak mencemari stok produk lain!
    if not has_valid_style_code:
        matrix_rows = []

    live_normal = (_extract_item_price(primary_raw) if primary_raw else None) or normal_hint

    # Jika harga normal live berbeda dari hint awal, hitung ulang promo langsung di memori dari rawPromos (0ms!)
    raw_promos_list = p_res.get("rawPromos") or []
    if raw_promos_list and live_normal > 0 and live_normal != normal_hint:
        live_promo = classify_mds_promotion_rows(raw_promos_list, live_normal)

    # Jika SKU belum mengembalikan promo sama sekali dan ada barcode UPC, coba fallback UPC 1x
    live_bc = str((primary_raw or {}).get("VendorBarcode") or existing_bc or "").strip()
    if not raw_promos_list and live_bc:
        try:
            p_retry = query_promotion_checked("upc", live_bc, cookie, owner_acc, live_normal, timeout=2.5)
            if p_retry.get("checked"):
                promo_checked = True
                if p_retry.get("promo"):
                    live_promo = p_retry.get("promo")
        except Exception:
            pass

    now_iso = utc_iso_now()
    saved_meta: Dict[str, Any] = {}
    if primary_raw:
        saved_meta = _upsert_item_and_aliases(
            primary_raw,
            clean_sku,
            owner_acc,
            live_promo,
            healed_imgs,
            now_iso,
            promo_checked=promo_checked,
        )
        resolved_article = live_style_clean
    elif promo_checked:
        # Tetap simpan update harga/promo walau detail kosong
        hp = live_promo["hargaPromo"] if live_promo else None
        dk = live_promo["diskon"] if live_promo else None
        dt = live_promo["discountType"] if live_promo else None
        ac = live_promo["acara"] if live_promo else None
        try:
            turso_pipeline(
                [(
                    'UPDATE "Product" SET "hargaPromo" = ?, diskon = ?, "discountType" = ?, acara = ?, "fromDate" = NULL, "toDate" = NULL, "updatedAt" = ? WHERE sku = ?',
                    (hp, dk, dt, ac, now_iso, clean_sku),
                )],
                timeout=3.0,
            )
        except Exception:
            pass

    # Ambil keluarga varian TERISOLASI KETAT (0% campur `article = '0'` & 0% tabrakan lintas brand/kategori!)
    main_product, siblings, _ = _fetch_scoped_siblings(
        clean_sku,
        resolved_article,
        saved_meta.get("brand") or str(ex0.get("brand") or ""),
        saved_meta.get("dept") or str(ex0.get("dept") or ""),
        saved_meta.get("description") or str(ex0.get("description") or ""),
    )

    active_color_norm = _norm_color_key(
        _extract_item_color(primary_raw, fallback=str(ex0.get("color") or "")) or ""
    )
    old_map = {str(v.get("sku") or ""): v.get("stok") for v in family_variants if v.get("sku")}
    updates_map: Dict[str, int] = {}
    sync_stmts: List[Tuple[str, Tuple[Any, ...]]] = []

    for sib in siblings:
        s_sku = str(sib.get("sku") or "").strip()
        if not s_sku:
            continue
        cur_stok = int(sib.get("stok") or 0)
        new_stok = cur_stok
        if has_valid_style_code and matrix_rows and s_sku != clean_sku:
            q = match_matrix_qty(matrix_rows, sib.get("color"), sib.get("size"))
            if q is not None:
                new_stok = q
                updates_map[s_sku] = q
        if s_sku == clean_sku:
            q_det = _extract_item_stock(primary_raw) if primary_raw is not None else None
            if q_det is None and has_valid_style_code and matrix_rows:
                q_det = match_matrix_qty(matrix_rows, sib.get("color"), sib.get("size"))
            if q_det is not None:
                new_stok = q_det
                updates_map[s_sku] = q_det

        stok_changed = new_stok != cur_stok
        if stok_changed:
            sib["stok"] = new_stok

        # ATURAN MUTLAK HARGA MDS (100% AKURAT PER SKU):
        # - Untuk `s_sku == clean_sku`: selalu gunakan `live_normal` + `live_promo` langsung dari MDS Retailing.
        # - Untuk `s_sku != clean_sku`: HANYA sinkronkan promo warna sama bila artikel valid (`has_valid_style_code`)
        #   DAN `hargaNormal` SKU sibling tsb SAMA PERSIS dengan `live_normal`! JANGAN PERNAH menimpa `hargaNormal` berbeda!
        if s_sku == clean_sku:
            if live_normal > 0:
                sib["hargaNormal"] = live_normal
            if promo_checked:
                sib["hargaPromo"] = live_promo["hargaPromo"] if live_promo else None
                sib["diskon"] = live_promo["diskon"] if live_promo else None
                sib["discountType"] = live_promo["discountType"] if live_promo else None
                sib["acara"] = live_promo["acara"] if live_promo else None
                sib["fromDate"] = None
                sib["toDate"] = None
            if stok_changed and not primary_raw:
                sync_stmts.append(('UPDATE "Product" SET stok = ?, "updatedAt" = ? WHERE sku = ?', (new_stok, now_iso, s_sku)))
            continue

        sib_normal = int(sib.get("hargaNormal") or 0)
        same_color = bool(has_valid_style_code and active_color_norm and _norm_color_key(sib.get("color")) == active_color_norm)
        same_base_price = bool(live_normal > 0 and (sib_normal == live_normal or sib_normal <= 0))

        if same_color and same_base_price and promo_checked:
            eff_normal = sib_normal if sib_normal > 0 else live_normal
            sib["hargaNormal"] = eff_normal
            sib["hargaPromo"] = live_promo["hargaPromo"] if live_promo else None
            sib["diskon"] = live_promo["diskon"] if live_promo else None
            sib["discountType"] = live_promo["discountType"] if live_promo else None
            sib["acara"] = live_promo["acara"] if live_promo else None
            sib["fromDate"] = None
            sib["toDate"] = None
            sib["updatedAt"] = now_iso
            sync_stmts.append((
                'UPDATE "Product" SET stok = ?, "hargaNormal" = ?, "hargaPromo" = ?, diskon = ?, "discountType" = ?, acara = ?, "fromDate" = NULL, "toDate" = NULL, "updatedAt" = ? WHERE sku = ?',
                (
                    new_stok,
                    eff_normal,
                    sib.get("hargaPromo"),
                    sib.get("diskon"),
                    sib.get("discountType"),
                    sib.get("acara"),
                    now_iso,
                    s_sku,
                ),
            ))
        elif stok_changed:
            sib["updatedAt"] = now_iso
            sync_stmts.append(('UPDATE "Product" SET stok = ?, "updatedAt" = ? WHERE sku = ?', (new_stok, now_iso, s_sku)))

    if sync_stmts:
        try:
            turso_pipeline(sync_stmts, timeout=3.5)
        except Exception:
            pass

    if siblings:
        _sync_catalog_article_for_family(resolved_article or clean_sku, siblings, now_iso)

    # JAMINAN 100%: `main_product` WAJIB baris milik `clean_sku` (TIDAK PERNAH fallback ke SKU asing!)
    main_product = next((s for s in siblings if str(s.get("sku") or "") == clean_sku), main_product)
    if not main_product and not updates_map:
        return {
            "success": False,
            "sku": clean_sku,
            "ownerAccount": owner_acc,
            "message": "Data live tidak tersedia dari server luqman.org saat ini.",
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    updated_variants = [{"sku": k, "stok": v} for k, v in updates_map.items()]
    changed_count = sum(1 for k, v in updates_map.items() if k in old_map and old_map[k] != v)
    final_stok = int((main_product or {}).get("stok") if main_product else updates_map.get(clean_sku, 0))

    acc_prof = ACCOUNT_PROFILES.get(owner_acc) or {}
    owner_acc_label = f"luqman.org • {acc_prof.get('label', owner_acc.upper())}"
    matrix_meta = _inspect_matrix_completeness(matrix_rows, siblings, has_valid_style_code)

    return {
        "success": True,
        "sku": clean_sku,
        "article": resolved_article or (main_product or {}).get("article"),
        "stok": final_stok,
        "ownerAccount": owner_acc,
        "ownerAccountLabel": owner_acc_label,
        "data": main_product,
        "siblings": siblings,
        "variants": updated_variants,
        "updatedVariants": updated_variants,
        "updatedCount": len(updated_variants) or len(siblings),
        "liveCheckedCount": len(updated_variants) or len(siblings),
        "changedCount": changed_count,
        "promoChecked": promo_checked,
        "livePromo": live_promo,
        "imagesMatched": len(healed_imgs),
        "hargaNormal": (main_product or {}).get("hargaNormal") or live_normal,
        "hargaPromo": (main_product or {}).get("hargaPromo"),
        "needsFamilyExpansion": matrix_meta["needsFamilyExpansion"],
        "expectedColorsCount": matrix_meta["expectedColorsCount"],
        "missingColorsCount": matrix_meta["missingColorsCount"],
        "missingVariantsHint": matrix_meta["missingVariantsHint"],
        "fastMode": False,
        "source": "PYTHON_LIVE_SYNC_FULL",
        "elapsedMs": int((time.time() - t0) * 1000),
    }


def run_expand_article_family(
    sku: str,
    article: Optional[str] = None,
    brand_group: Optional[str] = None,
    max_seconds: float = 14.0,
) -> Dict[str, Any]:
    """
    FASE 2 NON-BLOCKING: DISCOVERY SELURUH WARNA & UKURAN 1 ARTIKEL (100% AKURAT SERVER):
    Setelah SKU utama langsung tampil di layar (prioritas < 1 dtk), fungsi ini menyapu:
    1. Katalog Online Multi-Handle (`suggest.json` -> `/products/<handle>.js` untuk semua warna).
    2. Modulo-10 Sequential SKU Neighborhood (`base7 - 24 .. base7 + 24`, gelombang adaptif) langsung ke server
       untuk menemukan seluruh warna & ukuran (bahkan produk khusus offline seperti SAVRO `DMR-1`!).
    3. Promo live per kelompok warna/harga + foto studio strict per warna (0% campur warna!).
    4. Simpan permanen ke Turso DB (`Product` + `BarcodeAlias` + `CatalogArticle`).
    """
    t0 = time.time()
    deadline = t0 + max(5.0, min(float(max_seconds or 14.0), 22.0))
    clean_sku = str(sku or "").strip()
    if not clean_sku:
        return {"success": False, "error": "SKU wajib diisi"}

    seed_main, initial_sibs, _ = _fetch_scoped_siblings(clean_sku, article)
    clean_art = sanitize_article_code(
        article or (seed_main or {}).get("article"),
        own_sku=clean_sku,
    )
    if not clean_art:
        return {
            "success": True,
            "expanded": False,
            "newlyDiscoveredCount": 0,
            "sku": clean_sku,
            "article": clean_sku,
            "data": seed_main,
            "siblings": initial_sibs,
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    bg_db = (
        resolve_store_group(
            str((seed_main or {}).get("brand") or ""),
            str((seed_main or {}).get("dept") or ""),
            str((seed_main or {}).get("description") or ""),
        )
        if seed_main and ((seed_main.get("brand") or seed_main.get("dept")))
        else ""
    )
    bg_req = str(brand_group or "").strip().upper()
    bg = bg_db if bg_db in ("SUKO", "MUKU", "ZES") else (bg_req if bg_req in ("SUKO", "MUKU", "ZES") else "")
    owner_acc = "suko" if bg == "SUKO" else "muku"

    cookie = get_storehub_cookie(owner_acc, force_refresh=False)
    if not cookie:
        return {
            "success": True,
            "expanded": False,
            "storeOffline": True,
            "newlyDiscoveredCount": 0,
            "sku": clean_sku,
            "article": clean_art,
            "data": seed_main,
            "siblings": initial_sibs,
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    m_res = query_stock_matrix(clean_sku, cookie, owner_acc, timeout=3.5)
    if m_res.get("auth_failed"):
        fresh = get_storehub_cookie(owner_acc, force_refresh=True)
        if fresh:
            cookie = fresh
            m_res = query_stock_matrix(clean_sku, cookie, owner_acc, timeout=3.5)
    if m_res.get("action_expired"):
        if not resolve_action_hashes(cookie=cookie):
            fresh = get_storehub_cookie(owner_acc, force_refresh=True)
            if fresh:
                cookie = fresh
                resolve_action_hashes(cookie=cookie)
        m_res = query_stock_matrix(clean_sku, cookie, owner_acc, timeout=3.5)

    if m_res.get("offline"):
        return {
            "success": True,
            "expanded": False,
            "storeOffline": True,
            "newlyDiscoveredCount": 0,
            "sku": clean_sku,
            "article": clean_art,
            "data": seed_main,
            "siblings": initial_sibs,
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    matrix_rows = m_res.get("rows") or []
    comp0 = _inspect_matrix_completeness(matrix_rows, initial_sibs, True)
    existing_sku_set = {str(s.get("sku") or "").strip() for s in initial_sibs if s.get("sku")}
    skus_missing_bc = {
        str(s.get("sku") or "").strip()
        for s in initial_sibs
        if s.get("sku") and not str(s.get("barcode") or "").strip()
    }

    if not comp0["needsFamilyExpansion"] and not skus_missing_bc:
        return {
            "success": True,
            "expanded": False,
            "newlyDiscoveredCount": 0,
            "sku": clean_sku,
            "article": clean_art,
            "data": seed_main,
            "siblings": initial_sibs,
            "elapsedMs": int((time.time() - t0) * 1000),
        }

    # ── LAYER 1: Panen SKU & Foto per Warna dari Katalog Online Multi-Handle (~0.6 dtk) ──
    web_skus: List[str] = []
    web_color_imgs: Dict[str, List[str]] = {}
    art_low = clean_art.lower()
    try:
        qs = urllib.parse.urlencode({"q": clean_art, "resources[type]": "product", "resources[limit]": "10"})
        st_s, txt_s = _http_get_text(f"https://matahari.com/search/suggest.json?{qs}", timeout=1.8)
        handles: List[str] = []
        if st_s == 200 and txt_s:
            s_prods = (((json.loads(txt_s).get("resources") or {}).get("results") or {}).get("products")) or []
            for p in s_prods:
                h = str(p.get("handle") or "").strip()
                if h and h not in handles:
                    handles.append(h)

        def _fetch_handle_js(h: str):
            st_j, txt_j = _http_get_text(f"https://matahari.com/products/{h}.js", timeout=1.8)
            if st_j != 200 or not txt_j:
                return None
            try:
                return json.loads(txt_j)
            except Exception:
                return None

        if handles and (deadline - time.time()) > 2.5:
            with concurrent.futures.ThreadPoolExecutor(max_workers=min(6, len(handles))) as pool:
                for pjs in pool.map(_fetch_handle_js, handles[:8]):
                    if not isinstance(pjs, dict):
                        continue
                    body_h = str(pjs.get("body_html") or "").lower()
                    title_h = str(pjs.get("title") or "").lower()
                    variants = pjs.get("variants") or []
                    v_skus_in_page = {str(v.get("sku") or "").strip() for v in variants if isinstance(v, dict)}
                    # Pastikan halaman benar-benar milik artikel ini (ada kode artikel di judul/body ATAU memuat salah satu SKU yang sudah dikenal)
                    if (art_low not in body_h and art_low not in title_h) and not (v_skus_in_page & existing_sku_set):
                        continue
                    for v in variants:
                        if not isinstance(v, dict):
                            continue
                        v_sku = str(v.get("sku") or "").strip()
                        if v_sku and v_sku.isdigit() and v_sku not in web_skus:
                            web_skus.append(v_sku)
                        v_col_norm = _norm_color_key(v.get("option1") or "")
                        f_img = v.get("featured_image")
                        f_src = f_img.get("src") if isinstance(f_img, dict) else (f_img if isinstance(f_img, str) else "")
                        f_src = str(f_src or "").strip()
                        if f_src.startswith("//"):
                            f_src = f"https:{f_src}"
                        if v_col_norm and "cdn.shopify.com/s/files/1/0666/9212/0727/" in f_src and not _is_junk_image_url(f_src):
                            web_color_imgs.setdefault(v_col_norm, [])
                            if f_src not in web_color_imgs[v_col_norm]:
                                web_color_imgs[v_col_norm].append(f_src)

        # Panen tambahan dari web official https://suko.id/ khusus produk SUKO (SKU varian lengkap + galeri multi-angle per warna!)
        if owner_acc == "suko" and clean_sku and (deadline - time.time()) > 2.2:
            qs_sk = urllib.parse.urlencode({"q": clean_sku, "pageSize": "4"})
            st_sk, txt_sk = _http_get_text(f"https://suko.id/api/products/search?{qs_sk}", timeout=1.6)
            if st_sk == 200 and txt_sk:
                sk_items = (json.loads(txt_sk).get("items")) or []
                for sk_it in sk_items[:2]:
                    pid = str((sk_it or {}).get("id") or "").strip()
                    if not pid:
                        continue
                    st_pd, txt_pd = _http_get_text(f"https://suko.id/api/products/{urllib.parse.quote(pid)}", timeout=1.8)
                    if st_pd == 200 and txt_pd:
                        art_codes, _, sk_col_gals, sk_v_skus = _parse_suko_id_product_galleries(json.loads(txt_pd))
                        art_base_clean = re.sub(r"-\d+$", "", clean_art.upper())
                        if (set(sk_v_skus) & (existing_sku_set | {clean_sku})) or any(
                            a in (clean_art.upper(), art_base_clean) or re.sub(r"-\d+$", "", a) in (clean_art.upper(), art_base_clean)
                            for a in art_codes
                        ):
                            for vs in sk_v_skus:
                                if vs.isdigit() and vs not in web_skus:
                                    web_skus.append(vs)
                            for cn_k, g_urls in sk_col_gals.items():
                                if g_urls:
                                    web_color_imgs[cn_k] = list(g_urls)
                            break
    except Exception:
        pass

    # ── LAYER 2: Sapuan Paralel Modulo-10 SKU Neighborhood ke Server (~1.0 - 2.5 dtk) ──
    discovered_items: Dict[str, Dict[str, Any]] = {}
    probed_skus: set = {clean_sku}

    def _probe_sku_batch(sku_batch: List[str]) -> Tuple[int, set]:
        batch_clean = [s for s in sku_batch if s and s not in probed_skus]
        for s in batch_clean:
            probed_skus.add(s)
        if not batch_clean or (deadline - time.time()) < 1.2:
            return 0, set()
        hits_cnt = 0
        hit_skus_local: set = set()
        per_to = min(2.8, max(1.1, deadline - time.time()))
        with concurrent.futures.ThreadPoolExecutor(max_workers=min(10, len(batch_clean))) as pool:
            futs = {pool.submit(query_detail, "sku", s, cookie, owner_acc, per_to): s for s in batch_clean}
            for f in concurrent.futures.as_completed(futs):
                try:
                    r_d = f.result()
                except Exception:
                    continue
                for it in (r_d.get("items") or []):
                    it_sku = str(it.get("SKU") or it.get("sku") or "").strip()
                    it_art = sanitize_article_code(it.get("StyleCode") or it.get("styleCode"), own_sku=it_sku)
                    if it_sku and it_art.upper() == clean_art.upper():
                        discovered_items[it_sku] = it
                        hit_skus_local.add(it_sku)
                        hits_cnt += 1
        return hits_cnt, hit_skus_local

    # 2A. Tembak dulu SKU dari katalog online + SKU eksisting yang belum punya barcode
    priority_web = [s for s in (web_skus + sorted(skus_missing_bc)) if s != clean_sku]
    if priority_web:
        _probe_sku_batch(priority_web[:48])

    # Cek apakah seluruh warna & sel stok > 0 di matriks sudah tertutup
    def _still_missing_matrix_cells() -> bool:
        virtual_sibs = list(initial_sibs) + [
            {
                "sku": k,
                "color": _extract_item_color(v),
                "size": _extract_item_size(v),
            }
            for k, v in discovered_items.items()
            if k not in existing_sku_set
        ]
        chk = _inspect_matrix_completeness(matrix_rows, virtual_sibs, True)
        return chk["needsFamilyExpansion"]

    # 2B. Bila masih ada warna/size yang belum ketemu (mis. barang offline atau warna baru belum naik web),
    #     sapu tetangga Modulo-10 di sekitar `clean_sku` secara spiral keluar!
    if _still_missing_matrix_cells() and len(clean_sku) == 8 and clean_sku.isdigit() and (deadline - time.time()) > 1.8:
        anchor_bases = sorted(
            {
                int(s[:7])
                for s in ([clean_sku] + [x for x in existing_sku_set if len(x) == 8 and x.isdigit()])
            }
        )
        base0 = anchor_bases[0]
        base_max = anchor_bases[-1]
        wave1_offsets: List[int] = []
        for delta in range(1, 17):
            wave1_offsets.append(base0 - delta)
            wave1_offsets.append(base_max + delta)
        # Sertakan juga celah di antara anchor_bases jika ada
        for b_mid in range(base0 + 1, min(base_max, base0 + 30)):
            wave1_offsets.insert(0, b_mid)

        wave1_cands = [_make_mds_sku8(b) for b in dict.fromkeys(wave1_offsets) if b > 0]
        _, w1_hits = _probe_sku_batch(wave1_cands)

        # Gelombang 2 adaptif bila tepi luar masih mengenai artikel yang sama & masih ada sel matriks belum terisi
        if _still_missing_matrix_cells() and w1_hits and (deadline - time.time()) > 2.0:
            low_edge_hit = any(_make_mds_sku8(base0 - d) in w1_hits for d in (14, 15, 16))
            high_edge_hit = any(_make_mds_sku8(base_max + d) in w1_hits for d in (14, 15, 16))
            wave2_bases: List[int] = []
            if low_edge_hit:
                wave2_bases.extend(base0 - d for d in range(17, 35))
            if high_edge_hit:
                wave2_bases.extend(base_max + d for d in range(17, 35))
            if wave2_bases:
                _probe_sku_batch([_make_mds_sku8(b) for b in wave2_bases if b > 0])

    newly_found_skus = [k for k in discovered_items.keys() if k not in existing_sku_set]

    # ── LAYER 3: Cek Promo per Kelompok (Warna, Harga) & Foto Strict per Warna ──
    promo_by_color_price: Dict[Tuple[str, int], Tuple[bool, Optional[Dict[str, Any]]]] = {}
    if discovered_items and (deadline - time.time()) > 1.3:
        rep_groups: Dict[Tuple[str, int], str] = {}
        for it_sku, it_raw in discovered_items.items():
            c_norm = _norm_color_key(_extract_item_color(it_raw) or "")
            p_val = _extract_item_price(it_raw) or 0
            gk = (c_norm, p_val)
            if gk not in rep_groups:
                rep_groups[gk] = it_sku

        def _check_group_promo(gk_sku: Tuple[Tuple[str, int], str]):
            gk, r_sku = gk_sku
            pr_res = query_promotion_checked("sku", r_sku, cookie, owner_acc, gk[1], timeout=2.0)
            return gk, bool(pr_res.get("checked")), pr_res.get("promo")

        with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, max(1, len(rep_groups)))) as pool:
            for gk, p_chk, p_obj in pool.map(_check_group_promo, list(rep_groups.items())[:6]):
                promo_by_color_price[gk] = (p_chk, p_obj)

    # Kumpulkan peta warna -> kumpulan SKU untuk saringan ketat foto per warna
    skus_by_color: Dict[str, set] = {}
    raw_color_label: Dict[str, str] = {}
    for s in initial_sibs:
        cn = _norm_color_key(s.get("color"))
        if cn and s.get("sku"):
            skus_by_color.setdefault(cn, set()).add(str(s["sku"]))
            raw_color_label.setdefault(cn, str(s.get("color") or ""))
    for it_sku, it_raw in discovered_items.items():
        c_raw = _extract_item_color(it_raw) or ""
        cn = _norm_color_key(c_raw)
        if cn:
            skus_by_color.setdefault(cn, set()).add(it_sku)
            raw_color_label.setdefault(cn, c_raw)

    all_family_sku_union = set().union(*skus_by_color.values()) if skus_by_color else set()
    verified_imgs_by_color: Dict[str, List[str]] = {}
    colors_needing_img = [
        cn
        for cn in skus_by_color.keys()
        if not any(
            _norm_color_key(s.get("color")) == cn and str(s.get("imageUrl") or "").strip()
            for s in initial_sibs
        )
    ]
    if colors_needing_img and (deadline - time.time()) > 1.2:
        def _resolve_color_imgs(cn: str) -> Tuple[str, List[str]]:
            same_c = skus_by_color.get(cn) or set()
            other_c = all_family_sku_union - same_c
            rep_s = sorted(same_c)[0] if same_c else ""
            imgs = lookup_matahari_images(
                sku=rep_s,
                article=clean_art,
                barcode="",
                same_color_skus=same_c,
                other_color_skus=other_c,
                target_color=raw_color_label.get(cn, ""),
            )
            if not imgs and web_color_imgs.get(cn):
                strict_w = _filter_strict_color_images(web_color_imgs[cn], same_color_skus=same_c, other_color_skus=other_c)
                imgs = [u for u in strict_w[:4] if _verify_image_not_grey_logo(u, timeout=1.1)]
            return cn, imgs

        with concurrent.futures.ThreadPoolExecutor(max_workers=min(4, len(colors_needing_img))) as pool:
            for cn, c_imgs in pool.map(_resolve_color_imgs, colors_needing_img[:6]):
                if c_imgs:
                    verified_imgs_by_color[cn] = c_imgs

    # ── LAYER 4: Simpan seluruh varian baru & pembaruan ke Turso DB ──
    now_iso = utc_iso_now()
    for it_sku, it_raw in discovered_items.items():
        c_norm = _norm_color_key(_extract_item_color(it_raw) or "")
        p_val = _extract_item_price(it_raw) or 0
        p_chk, p_obj = promo_by_color_price.get((c_norm, p_val), (False, None))
        c_imgs = verified_imgs_by_color.get(c_norm, [])
        try:
            _upsert_item_and_aliases(
                it_raw,
                "",
                owner_acc,
                p_obj,
                c_imgs,
                now_iso,
                promo_checked=p_chk,
            )
        except Exception:
            pass

    # Segarkan seluruh keluarga artikel dari Turso + terapkan matriks stok terbaru
    final_main, final_sibs, _ = _fetch_scoped_siblings(clean_sku, clean_art)
    if matrix_rows and final_sibs:
        st_updates: List[Tuple[str, Tuple[Any, ...]]] = []
        for sib in final_sibs:
            s_sku = str(sib.get("sku") or "").strip()
            if not s_sku:
                continue
            mq = match_matrix_qty(matrix_rows, sib.get("color"), sib.get("size"))
            if mq is not None and mq != int(sib.get("stok") or 0):
                sib["stok"] = mq
                st_updates.append(('UPDATE "Product" SET stok = ?, "updatedAt" = ? WHERE sku = ?', (mq, now_iso, s_sku)))
        if st_updates:
            try:
                turso_pipeline(st_updates, timeout=3.5)
            except Exception:
                pass

    if final_sibs:
        _sync_catalog_article_for_family(clean_art, final_sibs, now_iso)

    all_skus_final = [str(s["sku"]) for s in final_sibs if s.get("sku")]
    aliases_final: List[Dict[str, Any]] = []
    if all_skus_final:
        ph = ",".join("?" for _ in all_skus_final[:80])
        aliases_final = turso_query(
            f'SELECT barcode, "barcodeNorm", sku FROM "BarcodeAlias" WHERE sku IN ({ph})',
            tuple(all_skus_final[:80]),
            timeout=2.5,
        )

    final_main = next((s for s in final_sibs if str(s.get("sku") or "") == clean_sku), final_main)
    return {
        "success": True,
        "expanded": bool(newly_found_skus),
        "newlyDiscoveredCount": len(newly_found_skus),
        "totalVariants": len(final_sibs),
        "sku": clean_sku,
        "article": clean_art,
        "ownerAccount": owner_acc,
        "data": final_main,
        "siblings": final_sibs,
        "aliases": aliases_final,
        "source": "PYTHON_FAMILY_EXPANDER",
        "elapsedMs": int((time.time() - t0) * 1000),
    }


def run_heal_image(
    sku: str = "",
    article: str = "",
    barcode: str = "",
    target_color: str = "",
    force: bool = False,
) -> Dict[str, Any]:
    t0 = time.time()
    clean_sku = str(sku or "").strip()
    clean_art = sanitize_article_code(article, own_sku=clean_sku)
    clean_bc = str(barcode or "").strip()

    # Baca keluarga artikel TERISOLASI KETAT dari Turso (ANTI `article = '0'` & ANTI FOTO CAMPUR WARNA!)
    pre_main, pre_sib_rows, _ = _fetch_scoped_siblings(clean_sku, clean_art)
    if not clean_art and pre_main:
        clean_art = sanitize_article_code(pre_main.get("article"), own_sku=clean_sku)
    if not clean_bc and pre_main:
        clean_bc = str(pre_main.get("barcode") or "").strip()

    # Bila SKU belum punya kode artikel/barcode di DB (atau user klik manual `force=True` pada SKU baru),
    # tarik metadata resmi (`StyleCode`, `VendorBarcode`, `COLOR`) langsung dari server toko!
    if clean_sku and (not clean_art or (force and not pre_main)):
        bg_hint = (
            resolve_store_group(
                str((pre_main or {}).get("brand") or ""),
                str((pre_main or {}).get("dept") or ""),
                str((pre_main or {}).get("description") or ""),
            )
            if pre_main
            else ""
        )
        acc_try = "suko" if bg_hint == "SUKO" else "muku"
        c_try = get_storehub_cookie(acc_try, force_refresh=False)
        if c_try:
            d_try = query_detail("sku", clean_sku, c_try, acc_try, timeout=2.5)
            if d_try.get("auth_failed"):
                c_try = get_storehub_cookie(acc_try, force_refresh=True)
                if c_try:
                    d_try = query_detail("sku", clean_sku, c_try, acc_try, timeout=2.5)
            if d_try.get("action_expired") and resolve_action_hashes(cookie=c_try):
                d_try = query_detail("sku", clean_sku, c_try, acc_try, timeout=2.5)
            if not d_try.get("items") and not bg_hint:
                alt_try = "suko" if acc_try == "muku" else "muku"
                c_alt = get_storehub_cookie(alt_try, force_refresh=False)
                if c_alt:
                    d_alt = query_detail("sku", clean_sku, c_alt, alt_try, timeout=2.5)
                    if d_alt.get("items"):
                        d_try = d_alt
                        acc_try = alt_try
            if d_try.get("items"):
                item0 = d_try["items"][0]
                clean_art = sanitize_article_code(item0.get("StyleCode"), own_sku=clean_sku) or clean_art
                clean_bc = str(item0.get("VendorBarcode") or clean_bc or "").strip()
                _upsert_item_and_aliases(item0, clean_sku, acc_try, None, [], utc_iso_now(), promo_checked=False)
                pre_main, pre_sib_rows, _ = _fetch_scoped_siblings(clean_sku, clean_art)

    active_row = pre_main or (pre_sib_rows[0] if pre_sib_rows else {})
    active_color_raw = str(target_color or "").strip() or (_extract_item_color(active_row) or "")
    active_color_norm = _norm_color_key(active_color_raw)

    same_color_skus: set = set()
    other_color_skus: set = set()
    for r in pre_sib_rows:
        r_sku = str(r.get("sku") or "").strip()
        if not r_sku:
            continue
        r_col_norm = _norm_color_key(r.get("color"))
        if active_color_norm and r_col_norm:
            if r_col_norm == active_color_norm:
                same_color_skus.add(r_sku)
            else:
                other_color_skus.add(r_sku)
        elif r_sku == clean_sku:
            same_color_skus.add(r_sku)
    if clean_sku:
        same_color_skus.add(clean_sku)

    imgs = lookup_matahari_images(
        sku=clean_sku,
        article=clean_art,
        barcode=clean_bc,
        same_color_skus=same_color_skus,
        other_color_skus=other_color_skus,
        target_color=active_color_raw,
    )
    now_iso = utc_iso_now()
    updated_count = 0

    if imgs:
        primary_img = imgs[0]
        imgs_json = json.dumps(imgs[:6], ensure_ascii=False)
        stmts: List[Tuple[str, Tuple[Any, ...]]] = []
        # HANYA update SKU pada WARNA YANG SAMA — DILARANG KERAS menimpa seluruh `WHERE article = ?` (mencegah warna lain tertimpa!)
        target_skus = sorted(same_color_skus) if same_color_skus else ([clean_sku] if clean_sku else [])
        for t_sku in target_skus:
            stmts.append(
                ('UPDATE "Product" SET "imageUrl" = ?, images = ?, "updatedAt" = ? WHERE sku = ?', (primary_img, imgs_json, now_iso, t_sku))
            )
        if clean_art and (not other_color_skus or force):
            stmts.append(
                (
                    'UPDATE "CatalogArticle" SET "imageUrl" = ?, "updatedAt" = ? WHERE key = ? OR UPPER(COALESCE(article, \'\')) = ? OR sku = ?',
                    (primary_img, now_iso, clean_art.upper(), clean_art.upper(), clean_sku),
                )
            )
        elif clean_art:
            # Untuk artikel multi-warna: selalu isi CatalogArticle jika foto utamanya masih kosong/NULL di DB Cloud!
            stmts.append(
                (
                    'UPDATE "CatalogArticle" SET "imageUrl" = COALESCE(NULLIF("imageUrl", \'\'), ?), "updatedAt" = ? WHERE key = ? OR UPPER(COALESCE(article, \'\')) = ? OR sku = ?',
                    (primary_img, now_iso, clean_art.upper(), clean_art.upper(), clean_sku),
                )
            )
        elif clean_sku:
            stmts.append(
                (
                    'UPDATE "CatalogArticle" SET "imageUrl" = COALESCE(NULLIF("imageUrl", \'\'), ?), "updatedAt" = ? WHERE sku = ?',
                    (primary_img, now_iso, clean_sku),
                )
            )
        if stmts:
            try:
                turso_pipeline(stmts, timeout=3.5)
                updated_count = len(target_skus)
            except Exception:
                pass

    main_prod, siblings, _ = _fetch_scoped_siblings(clean_sku, clean_art)

    existing_clean = _filter_strict_color_images(
        ((main_prod.get("images") or ([main_prod["imageUrl"]] if main_prod and main_prod.get("imageUrl") else [])) if main_prod else []),
        same_color_skus=same_color_skus,
        other_color_skus=other_color_skus,
    )
    final_imgs = imgs[:6] if imgs else existing_clean
    final_primary = final_imgs[0] if final_imgs else None
    healed_ok = bool(final_imgs)

    return {
        "success": True,
        "healed": healed_ok,
        "activeColorMatched": healed_ok,
        "updatedCount": updated_count,
        "imageUrl": final_primary,
        "images": final_imgs,
        "data": main_prod,
        "siblings": siblings,
        "message": (
            f"Berhasil menyinkronkan {len(final_imgs)} foto khusus warna {active_color_raw or clean_sku} (0% campur warna lain)."
            if healed_ok
            else f"Foto khusus warna {active_color_raw or 'ini'} belum tersedia di katalog online — menampilkan placeholder ikon abu-abu."
        ),
        "source": "PYTHON_IMAGE_HEALER_STRICT_COLOR",
        "elapsedMs": int((time.time() - t0) * 1000),
    }


def run_refresh_cookie(account: str = "suko") -> Dict[str, Any]:
    acc = "muku" if str(account or "").lower() in ("muku", "mu+ku", "m223708") else "suko"
    cookie = get_storehub_cookie(acc, force_refresh=True)
    ok = bool(cookie and "mso_session=" in cookie)
    return {
        "success": ok,
        "account": acc,
        "cookie": cookie if ok else "",
        "source": "PYTHON_AUTH_ENGINE",
    }


def handle_live_request(payload: Dict[str, Any]) -> Dict[str, Any]:
    action = str(payload.get("action") or "scan").strip().lower()
    if action in ("scan", "fast-stock", "expand-family", "refresh-cookie"):
        _load_persisted_action_hashes()
    if action == "health":
        url, token = _get_turso_creds()
        return {
            "success": True,
            "engine": "PYTHON_LIVE_ENGINE",
            "runtime": "python-stdlib",
            "tursoConfigured": bool(url and token),
            "accounts": list(ACCOUNT_PROFILES.keys()),
            "timestamp": utc_iso_now(),
        }
    if action == "scan":
        return run_live_scan(
            code=str(payload.get("sku") or payload.get("code") or ""),
            preferred_account=payload.get("preferredAccount"),
            with_images=payload.get("withImages", True) is not False,
            max_seconds=float(payload.get("maxSeconds") or 6.5),
        )
    if action == "fast-stock":
        return run_fast_stock(
            sku=str(payload.get("sku") or ""),
            family_variants=payload.get("familyVariants") or [],
            article=payload.get("article"),
            brand_group=payload.get("brandGroup"),
        )
    if action == "expand-family":
        return run_expand_article_family(
            sku=str(payload.get("sku") or ""),
            article=payload.get("article"),
            brand_group=payload.get("brandGroup"),
            max_seconds=float(payload.get("maxSeconds") or 14.0),
        )
    if action == "heal-image":
        return run_heal_image(
            sku=str(payload.get("sku") or ""),
            article=str(payload.get("article") or ""),
            barcode=str(payload.get("barcode") or ""),
            target_color=str(payload.get("targetColor") or ""),
            force=bool(payload.get("force")),
        )
    if action == "refresh-cookie":
        return run_refresh_cookie(account=str(payload.get("account") or "suko"))
    return {"success": False, "error": f"Unknown action: {action}"}
