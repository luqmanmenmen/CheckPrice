"""
stock_movement_engine.py
=============================================================================
MESIN REKAP PERGERAKAN STOK ALL-SKU & TOP 10 (50 WORKER PARALEL)
Arsitektur: PYTHON (BACKEND) YANG MIKIR, VERCEL HANYA DISPLAY.

Fungsi Utama:
1. Analisis menyeluruh isi database Turso (total Artikel & SKU keseluruhan +
   khusus SUKO terpetakan ke 5 Divisi Target):
   - MEN_CASUAL    : Men Casual
   - LADIES_CASUAL : Ladies Casual
   - SUKO_GO       : SUKO GO (Sports / Active / Quick Dry / ClimaFlex)
   - KIDS_GIRL     : Kids Girl
   - KIDS_BOY      : Kids Boy
2. Multi-Session 50-Worker Pool:
   - Membuka pool sesi login paralel (multi-tab session) memakai akun role aktif
     sehingga 50 worker berjalan serentak tanpa rebutan 1 koneksi.
   - Mode `hybrid` (default, ~15-40 dtk untuk 10.899 SKU):
     Tahap 1 -> 50 worker mem-ping seluruh artikel via checkItemStock (matriks
                penuh semua warna x ukuran dalam 1 request).
     Tahap 2 -> 50 worker mem-ping 1-per-1 via checkItemDetail untuk seluruh
                SKU orphan / SKU yang tidak masuk matriks agar cakupan 100%.
   - Mode `per-sku` (`--mode=per-sku`):
     Membagi seluruh SKU DB ke 50 worker dan mem-ping SATU PER SATU langsung
     ke item-checker secara paralel (~2-3 menit untuk 10.899 SKU).
3. Pelacakan Pergerakan Stok Nyata (Delta-Only):
   - Membandingkan stok live vs snapshot sebelumnya + baseline awal hari (WIB).
   - Menghitung stok keluar (stockOut), stok masuk/restock (stockIn), dan
     akumulasi Harian (today), 7 Hari (7d), serta 30 Hari (30d).
   - Menyimpan delta stok berubah ke tabel `Product` (delta-only writes).
4. Rekap Top 10 per Divisi (5 Divisi Target + Gabungan ALL 5 Divisi):
   - Top 10 Pergerakan Keluar, Top 10 Stok Masuk, Top 10 Stok Kritis,
     & Top 10 Sisa Stok Terbanyak -> diunggah ke Turso Storage
     `analytics/stock-movement-summary.json` (1 row read di Vercel!).

Penggunaan CLI:
  python python-engine/stock_movement_engine.py --workers=50 --mode=hybrid
  python python-engine/stock_movement_engine.py --workers=50 --mode=per-sku
  python python-engine/stock_movement_engine.py --rebuild-only
=============================================================================
"""

import argparse
import json
import math
import os
import re
import sys
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Tuple

import requests
from requests.adapters import HTTPAdapter
from urllib3.util.retry import Retry
from dotenv import load_dotenv

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(line_buffering=True)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
load_dotenv()
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env.local"))

from turso_db import (  # noqa: E402
    connect_turso,
    is_turso_configured,
    storage_download_json,
    storage_list,
    storage_upload,
)

# ---------------------------------------------------------------------------
# KONSTANTA 5 DIVISI TARGET & KLASIFIKASI DETERMINISTIK
# ---------------------------------------------------------------------------
TARGET_DIVISIONS: List[Tuple[str, str]] = [
    ("MEN_CASUAL", "Men Casual"),
    ("LADIES_CASUAL", "Ladies Casual"),
    ("SUKO_GO", "SUKO GO"),
    ("KIDS_GIRL", "Kids Girl"),
    ("KIDS_BOY", "Kids Boy"),
]
DIVISION_LABELS: Dict[str, str] = dict(TARGET_DIVISIONS)
DIVISION_LABELS["OTHER_SUKO"] = "SUKO Lainnya"

INVALID_ARTICLES = {"", "0", "00", "000", "-", "--", "PRODUK BARU", "N/A", "NONE", "NULL"}

MEN_ART_RE = re.compile(r"^[A-Z]\d?M\d|^[A-Z]{2}M\d|^M\d|^SM", re.I)
LADIES_ART_RE = re.compile(r"^[A-Z]\d?[LW]\d|^[A-Z]{2}[LW]\d|^[LW]\d|^SL", re.I)
BOY_ART_RE = re.compile(r"^CBS|^B\d?B\d|^K[A-Z]?B\d", re.I)
GIRL_ART_RE = re.compile(r"^CGS|^G\d?G\d|^K[A-Z]?G\d", re.I)
SUKO_GO_RE = re.compile(
    r"\b(SUKO\s*GO|SPORT|SPORTS|ACTIVE|CLIMAFLEX|CLIMA\s*TECH|QUICK\s*DRY|QUICKDRY|"
    r"DRI[\-\s]?FIT|GYM|YOGA|RUNNING|TRAINING|JOGGING|TENNIS|ATHLETIC|WINDBREAKER|4[\-\s]?WAY)\b",
    re.I,
)
LADIES_DESC_RE = re.compile(
    r"\b(WANITA|LADIES|WOMEN|WOMAN|DRESS|GAUN|BLOUSE|BLUS|ROK|SKIRT|KULOT|CULOTTE|"
    r"CARDIGAN|TUNIC|TUNIK|KAMISOL|CAMISOLE|LEGGING|CROP\s*TOP|BRA|CIPUT|HIJAB|ABAYA|GAMIS)\b",
    re.I,
)
MEN_DESC_RE = re.compile(r"\b(PRIA|MEN|MAN|KOKO|BOXER|CHINOS?|CARGO|KARGO)\b", re.I)

NON_APPAREL_DEPTS = {
    "SUKO HOME LIVING",
    "SUKO TOYS",
    "SUKO ACCS",
    "SUKO BAG",
    "PROMO MERCHANDISE",
}

SUMMARY_STORAGE_PATH = "analytics/stock-movement-summary.json"
BASELINE_STORAGE_PATH = "analytics/stock-movement-baseline.json"
HISTORY_STORAGE_PREFIX = "analytics/stock-movement-history"
LIVE_STATUS_STORAGE_PATH = "logs/stock-movement-live.json"

# Batas wajar penurunan 1 SKU dalam 1 tarikan agar transfer gudang besar tidak dianggap penjualan normal
MAX_NORMAL_SINGLE_SKU_OUT = 60


def _wib_now() -> datetime:
    return datetime.now(timezone(timedelta(hours=7)))


def _today_wib_str() -> str:
    return _wib_now().strftime("%Y-%m-%d")


def _clean_text(val: Any) -> str:
    return str(val or "").strip()


def _sanitize_price(val: Any) -> float:
    try:
        n = float(val or 0)
    except Exception:
        return 0.0
    if n >= 1_000_000_000:
        n = round(n / 1_000_000)
    return max(0.0, n)


def classify_suko_division(row: Dict[str, Any]) -> str:
    """Klasifikasi 100% deterministik ke 5 divisi utama user + OTHER_SUKO."""
    dept = _clean_text(row.get("dept")).upper()
    brand = _clean_text(row.get("brand")).upper()
    art = _clean_text(row.get("article")).upper()
    desc = _clean_text(row.get("description")).upper()

    # 1. Kids Boy
    if "BOYS" in dept or "BOYS" in brand or "ANAK LAKI" in desc or BOY_ART_RE.match(art):
        return "KIDS_BOY"

    # 2. Kids Girl
    if "GIRLS" in dept or "GIRLS" in brand or "ANAK PEREMPUAN" in desc or GIRL_ART_RE.match(art):
        return "KIDS_GIRL"

    # 3. SUKO GO (Sports / Active / SUKO GO)
    if "SPORT" in dept or "GO" in dept.split() or SUKO_GO_RE.search(desc):
        return "SUKO_GO"

    # 4. Non-Apparel (Home Living, Toys, Accs, Bag)
    if dept in NON_APPAREL_DEPTS:
        return "OTHER_SUKO"

    # 5. Ladies Casual
    if "LADIES" in dept or "LADIES" in brand or LADIES_DESC_RE.search(desc) or LADIES_ART_RE.match(art):
        return "LADIES_CASUAL"

    # 6. Men Casual
    if "MEN" in dept or "MEN" in brand or MEN_DESC_RE.search(desc) or MEN_ART_RE.match(art):
        return "MEN_CASUAL"

    return "OTHER_SUKO"


# ---------------------------------------------------------------------------
# MULTI-SESSION POOL (50 WORKER PARALEL — SEPERTI 50 TAB LOGIN BERSAMAAN)
# ---------------------------------------------------------------------------
class MultiSessionStockClient:
    """
    Mengelola pool sesi login independen (multi-tab) agar hingga 50 worker
    dapat mem-ping SKU secara paralel penuh tanpa antre 1 session tunggal.
    """

    def __init__(self, session_slots: int = 8):
        self.base_url = "https://storehub.mdsretailing.id"
        self.login_url = f"{self.base_url}/login?next=%2F"
        self.checker_url = f"{self.base_url}/item-checker"
        self.username = os.getenv("MDS_USERNAME") or "M223515"
        self.password = os.getenv("MDS_PASSWORD") or "Luqmen123!"
        self.tz = "Asia/Jakarta"

        self.action_login = "606d4438288d700dfae28726934400d536a01fcbcd"
        self.action_detail = "6020ad25b1f03a307e4ab804046d166b2393d2aa6d"
        self.action_stock = "60ae2238dc04a883d68325c4974e1529514d8ad477"

        self.session_slots = max(1, min(12, session_slots))
        self._sessions: List[requests.Session] = []
        self._cookies: List[str] = []
        self._slot_locks: List[threading.Lock] = []
        self._action_lock = threading.Lock()
        self._actions_resolved = False

        for _ in range(self.session_slots):
            s = requests.Session()
            retry = Retry(total=1, backoff_factor=0.25, status_forcelist=[502, 503], allowed_methods=["GET", "POST"])
            adapter = HTTPAdapter(pool_connections=16, pool_maxsize=16, max_retries=retry)
            s.mount("https://", adapter)
            s.mount("http://", adapter)
            self._sessions.append(s)
            self._cookies.append("")
            self._slot_locks.append(threading.Lock())

    def _headers_action(self, action_id: str, cookie: str, referer: Optional[str] = None) -> Dict[str, str]:
        return {
            "Accept": "text/x-component",
            "Content-Type": "text/plain;charset=UTF-8",
            "Cookie": cookie,
            "Next-Action": action_id,
            "Referer": referer or self.checker_url,
            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            "Next-Router-State-Tree": "%5B%22%22%2C%7B%22children%22%3A%5B%22(app)%22%2C%7B%22children%22%3A%5B%22item-checker%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%2Cnull%2Cnull%2C0%5D%7D%2Cnull%2Cnull%2C0%5D%7D%2Cnull%2Cnull%2C4%5D%7D%2Cnull%2C%22refetch%22%2C24%5D",
        }

    def resolve_actions(self, cookie: str = "") -> None:
        with self._action_lock:
            if self._actions_resolved:
                return
            sess = self._sessions[0]
            try:
                r = sess.get(self.login_url, timeout=12)
                if r.status_code == 200:
                    chunks = set(re.findall(r"/_next/static/chunks/[^\"'\\]+\.js", r.text))
                    for ch in list(chunks)[:20]:
                        try:
                            js = sess.get(f"{self.base_url}{ch}", timeout=8).text
                            m = re.search(r'createServerReference\)\("([0-9a-f]{40,44})"[^)]*?"login"', js)
                            if m:
                                self.action_login = m.group(1)
                                break
                        except Exception:
                            continue
            except Exception:
                pass

            if cookie:
                try:
                    r2 = sess.get(self.checker_url, headers={"Cookie": cookie}, timeout=12)
                    if r2.status_code == 200:
                        chunks2 = set(re.findall(r"/_next/static/chunks/[^\"'\\]+\.js", r2.text))
                        for ch in list(chunks2)[:24]:
                            try:
                                js = sess.get(f"{self.base_url}{ch}", timeout=8).text
                                md = re.search(r'createServerReference\)\("([0-9a-f]{40,44})"[^)]*?"checkItemDetail"', js)
                                ms = re.search(r'createServerReference\)\("([0-9a-f]{40,44})"[^)]*?"checkItemStock"', js)
                                if md:
                                    self.action_detail = md.group(1)
                                if ms:
                                    self.action_stock = ms.group(1)
                                if md and ms:
                                    break
                            except Exception:
                                continue
                        self._actions_resolved = True
                except Exception:
                    pass

    def login_slot(self, slot_idx: int) -> str:
        idx = slot_idx % self.session_slots
        with self._slot_locks[idx]:
            sess = self._sessions[idx]
            payload = json.dumps([self.username, self.password, self.tz])
            for attempt in range(2):
                try:
                    res = sess.post(
                        self.login_url,
                        headers={
                            "Accept": "text/x-component",
                            "Content-Type": "text/plain;charset=UTF-8",
                            "Next-Action": self.action_login,
                            "Referer": self.login_url,
                            "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36",
                        },
                        data=payload,
                        allow_redirects=False,
                        timeout=14,
                    )
                    if res.status_code == 404 and attempt == 0:
                        self._actions_resolved = False
                        self.resolve_actions()
                        continue
                    set_cookie = res.headers.get("set-cookie") or ""
                    m = re.search(r"mso_session=[^;]+", set_cookie)
                    if not m:
                        for ck in sess.cookies:
                            if ck.name == "mso_session":
                                m = re.match(r".+", f"mso_session={ck.value}")
                                break
                    if m:
                        cookie_val = m.group(0)
                        self._cookies[idx] = cookie_val
                        return cookie_val
                except Exception:
                    time.sleep(0.4)
            return self._cookies[idx]

    def init_pool(self, fallback_cookie: str = "") -> int:
        """Membuka pool sesi login paralel sekaligus (seperti buka banyak tab)."""
        self.resolve_actions()
        ready = 0
        with ThreadPoolExecutor(max_workers=self.session_slots) as ex:
            futs = {ex.submit(self.login_slot, i): i for i in range(self.session_slots)}
            for fut in as_completed(futs):
                c = fut.result()
                if c and "mso_session=" in c:
                    ready += 1

        if ready == 0 and fallback_cookie and "mso_session=" in fallback_cookie:
            for i in range(self.session_slots):
                self._cookies[i] = fallback_cookie
            ready = self.session_slots

        if ready > 0:
            first_c = next((c for c in self._cookies if c), "")
            if first_c:
                self._actions_resolved = False
                self.resolve_actions(cookie=first_c)
        return ready

    def probe_online(self, probe_sku: str) -> Tuple[bool, str]:
        """Uji koneksi server stok dengan 1 SKU valid."""
        st, _ = self.query_stock_matrix(probe_sku, slot_idx=0)
        if st == "ok":
            return True, "ONLINE"
        if st == "offline":
            return False, "OFFLINE"
        st2, _ = self.query_single_sku(probe_sku, slot_idx=0)
        if st2 == "ok":
            return True, "ONLINE"
        if st2 == "offline":
            return False, "OFFLINE"
        if st == "unauthorized" or st2 == "unauthorized":
            return False, "UNAUTHORIZED"
        return True, "ONLINE_EMPTY_PROBE"

    def query_stock_matrix(self, identifier: str, slot_idx: int = 0) -> Tuple[str, List[Dict[str, Any]]]:
        """Tarik matriks penuh 1 artikel (semua warna x ukuran) via slot sesi worker."""
        idx = slot_idx % self.session_slots
        sess = self._sessions[idx]
        cookie = self._cookies[idx] or next((c for c in self._cookies if c), "")
        if not cookie:
            return ("unauthorized", [])

        payload = json.dumps(["sku", str(identifier).strip()])
        for attempt in range(2):
            try:
                res = sess.post(
                    self.checker_url,
                    headers=self._headers_action(self.action_stock, cookie),
                    data=payload,
                    allow_redirects=False,
                    timeout=9,
                )
            except Exception:
                return ("empty", [])

            if res.status_code == 404 and attempt == 0:
                self._actions_resolved = False
                self.resolve_actions(cookie=cookie)
                continue

            redir = (res.headers.get("location") or res.headers.get("x-action-redirect") or "").lower()
            if res.status_code == 401 or "login" in redir:
                if attempt == 0:
                    cookie = self.login_slot(idx)
                    if cookie:
                        continue
                return ("unauthorized", [])

            if res.status_code != 200:
                return ("empty", [])

            text = res.text
            if "NEXT_REDIRECT" in text and "/login" in text:
                if attempt == 0:
                    cookie = self.login_slot(idx)
                    if cookie:
                        continue
                return ("unauthorized", [])
            if "no route to host" in text or "504 Gateway" in text or "tcp connection" in text:
                return ("offline", [])

            for line in text.split("\n"):
                ci = line.find(":")
                if 0 < ci <= 3:
                    try:
                        parsed = json.loads(line[ci + 1 :])
                        if not isinstance(parsed, dict):
                            continue
                        if parsed.get("error"):
                            es = str(parsed["error"])
                            if "no route to host" in es or "tcp connection" in es:
                                return ("offline", [])
                            return ("empty", [])
                        data = parsed.get("result", {}).get("data")
                        if isinstance(data, list) and data:
                            return ("ok", [r for r in data if isinstance(r, dict)])
                    except Exception:
                        continue
            return ("empty", [])
        return ("empty", [])

    def query_single_sku(self, sku: str, slot_idx: int = 0) -> Tuple[str, Optional[int]]:
        """Ping 1 SKU spesifik langsung ke endpoint item-checker dan ambil StockOnHand."""
        idx = slot_idx % self.session_slots
        sess = self._sessions[idx]
        cookie = self._cookies[idx] or next((c for c in self._cookies if c), "")
        if not cookie:
            return ("unauthorized", None)

        clean_sku = str(sku).strip()
        payload = json.dumps(["sku", clean_sku])
        for attempt in range(2):
            try:
                res = sess.post(
                    self.checker_url,
                    headers=self._headers_action(self.action_detail, cookie),
                    data=payload,
                    allow_redirects=False,
                    timeout=9,
                )
            except Exception:
                return ("empty", None)

            if res.status_code == 404 and attempt == 0:
                self._actions_resolved = False
                self.resolve_actions(cookie=cookie)
                continue

            redir = (res.headers.get("location") or res.headers.get("x-action-redirect") or "").lower()
            if res.status_code == 401 or "login" in redir:
                if attempt == 0:
                    cookie = self.login_slot(idx)
                    if cookie:
                        continue
                return ("unauthorized", None)

            if res.status_code != 200:
                return ("empty", None)

            text = res.text
            if "NEXT_REDIRECT" in text and "/login" in text:
                if attempt == 0:
                    cookie = self.login_slot(idx)
                    if cookie:
                        continue
                return ("unauthorized", None)
            if "no route to host" in text or "504 Gateway" in text or "tcp connection" in text:
                return ("offline", None)

            for line in text.split("\n"):
                ci = line.find(":")
                if 0 < ci <= 3:
                    try:
                        parsed = json.loads(line[ci + 1 :])
                        if not isinstance(parsed, dict):
                            continue
                        if parsed.get("error"):
                            es = str(parsed["error"])
                            if "no route to host" in es or "tcp connection" in es:
                                return ("offline", None)
                            return ("empty", None)
                        data = parsed.get("result", {}).get("data")
                        items = data if isinstance(data, list) else ([data] if isinstance(data, dict) else [])
                        if not items:
                            continue
                        chosen = next(
                            (it for it in items if isinstance(it, dict) and str(it.get("SKU") or "").strip() == clean_sku),
                            items[0] if isinstance(items[0], dict) else None,
                        )
                        if chosen and chosen.get("StockOnHand") is not None:
                            return ("ok", int(float(chosen.get("StockOnHand") or 0)))
                    except Exception:
                        continue
            return ("empty", None)
        return ("empty", None)


def _norm_tok(val: Any) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(val or "").strip().upper())


def _match_matrix_qty(matrix_rows: List[Dict[str, Any]], color: Any, size: Any) -> Optional[int]:
    if not matrix_rows:
        return None
    col_raw = str(color or "").strip().upper()
    col_norm = _norm_tok(col_raw)
    sz_raw = str(size or "").strip().upper()
    sz_norm = _norm_tok(sz_raw)

    matched_row: Optional[Dict[str, Any]] = None
    if len(matrix_rows) == 1:
        matched_row = matrix_rows[0]
    else:
        for r in matrix_rows:
            r_col = str(r.get("COLOR & SIZE") or r.get("COLOR") or r.get("Color") or "").strip().upper()
            r_norm = _norm_tok(r_col)
            if (col_raw and r_col == col_raw) or (col_norm and r_norm == col_norm):
                matched_row = r
                break
        if matched_row is None and col_norm:
            for r in matrix_rows:
                r_col = str(r.get("COLOR & SIZE") or r.get("COLOR") or r.get("Color") or "").strip().upper()
                r_norm = _norm_tok(r_col)
                if r_norm and (r_norm in col_norm or col_norm in r_norm):
                    matched_row = r
                    break

    if matched_row is None:
        return None

    size_entries = [
        (str(k).strip().upper(), _norm_tok(k), v)
        for k, v in matched_row.items()
        if str(k).strip().upper() not in ("COLOR & SIZE", "COLOR", "TOTAL", "GRAND TOTAL")
    ]
    if not size_entries:
        return None

    for k_raw, k_norm, v in size_entries:
        if (sz_raw and k_raw == sz_raw) or (sz_norm and k_norm == sz_norm):
            try:
                return int(float(v or 0))
            except Exception:
                return 0

    if len(size_entries) == 1:
        try:
            return int(float(size_entries[0][2] or 0))
        except Exception:
            return 0
    return None


# ---------------------------------------------------------------------------
# TURSO DB LOADER & LIVE PROGRESS TELEMETRY
# ---------------------------------------------------------------------------
def _publish_live_status(payload: Dict[str, Any]) -> None:
    try:
        raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        storage_upload(LIVE_STATUS_STORAGE_PATH, raw, content_type="application/json")
    except Exception:
        pass


def load_suko_inventory_from_turso() -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Muat seluruh SKU SUKO + statistik ringkas seluruh DB dari Turso Cloud."""
    conn = connect_turso(timeout=60)
    cur = conn.cursor()
    try:
        # Ringkasan total semua toko dari manifest / CatalogArticle (ringan!)
        manifest = storage_download_json("offline-db/manifest.json") or {}
        total_db_skus = int(manifest.get("totalSkus") or 0)
        total_db_articles = int(manifest.get("totalModels") or 0)

        cur.execute(
            '''
            SELECT sku, barcode, article, description, brand, dept, color, size,
                   stok, "hargaNormal", "hargaPromo", diskon, "discountType",
                   acara, "toDate", "imageUrl", "updatedAt"
            FROM "Product"
            WHERE UPPER(COALESCE(brand, '')) LIKE '%SUKO%'
               OR UPPER(COALESCE(dept, '')) LIKE '%SUKO%'
            ORDER BY id ASC
            '''
        )
        rows_raw = cur.fetchall()
    finally:
        cur.close()
        conn.close()

    products: List[Dict[str, Any]] = []
    article_set = set()
    div_skus: Dict[str, int] = defaultdict(int)
    div_arts: Dict[str, set] = defaultdict(set)

    for r in rows_raw:
        sku = _clean_text(r[0])
        if not sku:
            continue
        desc = _clean_text(r[3])
        if "SKU DUMMY" in desc.upper():
            continue
        art_raw = _clean_text(r[2]).upper()
        art = art_raw if art_raw not in INVALID_ARTICLES else ""
        item = {
            "sku": sku,
            "barcode": _clean_text(r[1]),
            "article": art,
            "description": desc,
            "brand": _clean_text(r[4]) or "SUKO",
            "dept": _clean_text(r[5]) or "SUKO CASUAL",
            "color": _clean_text(r[6]),
            "size": _clean_text(r[7]),
            "stok": int(r[8] or 0),
            "hargaNormal": _sanitize_price(r[9]),
            "hargaPromo": _sanitize_price(r[10]) if r[10] is not None else None,
            "diskon": _clean_text(r[11]) or None,
            "discountType": _clean_text(r[12]) or None,
            "acara": _clean_text(r[13]) or None,
            "toDate": _clean_text(r[14]) or None,
            "imageUrl": _clean_text(r[15]) or None,
            "updatedAt": _clean_text(r[16]) or None,
        }
        div = classify_suko_division(item)
        item["division"] = div
        item["divisionLabel"] = DIVISION_LABELS.get(div, "SUKO Lainnya")
        products.append(item)

        key_art = art or sku
        article_set.add(key_art)
        div_skus[div] += 1
        div_arts[div].add(key_art)

    db_analysis = {
        "totalDbSkus": total_db_skus or len(products),
        "totalDbArticles": total_db_articles or len(article_set),
        "totalSukoSkus": len(products),
        "totalSukoArticles": len(article_set),
        "fiveDivisionsSkus": sum(div_skus[k] for k, _ in TARGET_DIVISIONS),
        "fiveDivisionsArticles": sum(len(div_arts[k]) for k, _ in TARGET_DIVISIONS),
        "byDivision": {
            k: {
                "division": k,
                "label": lbl,
                "skus": div_skus[k],
                "articles": len(div_arts[k]),
            }
            for k, lbl in TARGET_DIVISIONS
        },
        "otherSuko": {
            "skus": div_skus["OTHER_SUKO"],
            "articles": len(div_arts["OTHER_SUKO"]),
        },
    }
    return products, db_analysis


def flush_stock_deltas_to_turso(stock_updates: List[Tuple[int, str, str]]) -> int:
    """Update stok berubah secara delta-only ke Turso DB."""
    if not stock_updates:
        return 0
    saved = 0
    conn = connect_turso(timeout=60)
    try:
        for i in range(0, len(stock_updates), 400):
            chunk = stock_updates[i : i + 400]
            stmts = [
                ('UPDATE "Product" SET stok = ?, "updatedAt" = ? WHERE sku = ?', (q, upd, sku))
                for q, upd, sku in chunk
            ]
            conn.execute_batch(stmts, transactional=True)
            saved += len(chunk)
    finally:
        conn.close()
    return saved


# ---------------------------------------------------------------------------
# BASELINE & HISTORY MANAGER (AKUMULASI HARIAN / 7 HARI / 30 HARI)
# ---------------------------------------------------------------------------
def load_baseline_and_history(today_wib: str, products: List[Dict[str, Any]]) -> Tuple[Dict[str, Any], Dict[str, Any], List[Dict[str, Any]]]:
    """
    Memuat:
    1. baseline (`analytics/stock-movement-baseline.json`): menyimpan stok terakhir
       per SKU (`lastStockBySku`) & stok awal hari ini (`openingStockBySku`).
    2. today_history (`analytics/stock-movement-history/{today}.json`): akumulasi
       keluar/masuk hari ini per SKU.
    3. recent_histories: arsip hingga 30 hari terakhir untuk agregasi 7 hari & 30 hari.
    """
    baseline = storage_download_json(BASELINE_STORAGE_PATH) or {}
    if not isinstance(baseline, dict):
        baseline = {}

    last_stock_map: Dict[str, int] = {
        str(k): int(v) for k, v in (baseline.get("lastStockBySku") or {}).items()
    }
    opening_date = str(baseline.get("openingDate") or "")
    opening_stock_map: Dict[str, int] = {
        str(k): int(v) for k, v in (baseline.get("openingStockBySku") or {}).items()
    }

    # Seed stok awal dari DB jika belum pernah ada baseline atau sudah ganti hari
    if not last_stock_map:
        for p in products:
            last_stock_map[p["sku"]] = int(p["stok"])

    if opening_date != today_wib or not opening_stock_map:
        opening_date = today_wib
        opening_stock_map = {p["sku"]: int(last_stock_map.get(p["sku"], p["stok"])) for p in products}
    else:
        for p in products:
            if p["sku"] not in opening_stock_map:
                opening_stock_map[p["sku"]] = int(last_stock_map.get(p["sku"], p["stok"]))

    baseline["openingDate"] = opening_date
    baseline["openingStockBySku"] = opening_stock_map
    baseline["lastStockBySku"] = last_stock_map

    today_path = f"{HISTORY_STORAGE_PREFIX}/{today_wib}.json"
    today_hist = storage_download_json(today_path) or {}
    if not isinstance(today_hist, dict):
        today_hist = {}
    today_hist.setdefault("date", today_wib)
    today_hist.setdefault("runsCount", 0)
    today_hist.setdefault("skuMovements", {})

    # Ambil daftar arsip harian 30 hari terakhir
    recent_histories: List[Dict[str, Any]] = []
    try:
        items = storage_list(HISTORY_STORAGE_PREFIX)
        cutoff_30 = (_wib_now() - timedelta(days=30)).strftime("%Y-%m-%d")
        valid_names = []
        for it in items:
            nm = str(it.get("name") or "").strip()
            if re.match(r"^\d{4}-\d{2}-\d{2}\.json$", nm):
                d_str = nm[:10]
                if d_str >= cutoff_30 and d_str != today_wib:
                    valid_names.append(d_str)
        valid_names.sort(reverse=True)
        for d_str in valid_names[:29]:
            h_obj = storage_download_json(f"{HISTORY_STORAGE_PREFIX}/{d_str}.json")
            if isinstance(h_obj, dict) and h_obj.get("date"):
                recent_histories.append(h_obj)
    except Exception:
        pass

    return baseline, today_hist, recent_histories


def build_summary_payload(
    products: List[Dict[str, Any]],
    db_analysis: Dict[str, Any],
    baseline: Dict[str, Any],
    today_hist: Dict[str, Any],
    recent_histories: List[Dict[str, Any]],
    worker_telemetry: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Menyusun JSON final `analytics/stock-movement-summary.json` yang siap
    langsung ditampilkan oleh UI Vercel (0 kalkulasi berat di Vercel!).
    """
    today_wib = _today_wib_str()
    cutoff_7d = (_wib_now() - timedelta(days=6)).strftime("%Y-%m-%d")
    opening_map = baseline.get("openingStockBySku") or {}
    today_sku_movs = today_hist.get("skuMovements") or {}

    # Gabungkan akumulasi 7 hari & 30 hari per SKU
    week_out_by_sku: Dict[str, int] = defaultdict(int)
    week_in_by_sku: Dict[str, int] = defaultdict(int)
    month_out_by_sku: Dict[str, int] = defaultdict(int)
    month_in_by_sku: Dict[str, int] = defaultdict(int)

    all_hists = [today_hist] + recent_histories
    daily_trend_map: Dict[str, Dict[str, Any]] = {}

    sku_to_div = {p["sku"]: p["division"] for p in products}
    target_div_set = {k for k, _ in TARGET_DIVISIONS}

    for h in all_hists:
        d_str = str(h.get("date") or "")
        if not d_str:
            continue
        sk_map = h.get("skuMovements") or {}
        d_out = 0
        d_in = 0
        d_moved = 0
        for s_k, mv in sk_map.items():
            so = int((mv or {}).get("out") or 0)
            si = int((mv or {}).get("in") or 0)
            month_out_by_sku[s_k] += so
            month_in_by_sku[s_k] += si
            if d_str >= cutoff_7d:
                week_out_by_sku[s_k] += so
                week_in_by_sku[s_k] += si
            if sku_to_div.get(s_k) in target_div_set:
                d_out += so
                d_in += si
                if so > 0 or si > 0:
                    d_moved += 1
        daily_trend_map[d_str] = {
            "date": d_str,
            "stockOut": d_out,
            "stockIn": d_in,
            "netChange": d_in - d_out,
            "movedSkus": d_moved,
            "runsCount": int(h.get("runsCount") or 0),
        }

    daily_trend = [daily_trend_map[k] for k in sorted(daily_trend_map.keys())]

    # Kelompokkan per Artikel (dengan divisi) agar Top 10 & tabel bersih, akurat, dan punya galeri/warna/size
    articles_agg: Dict[str, Dict[str, Any]] = {}
    sku_movements_detail: List[Dict[str, Any]] = []

    for p in products:
        sku = p["sku"]
        div = p["division"]
        art = p["article"] or sku
        cur_stok = int(p["stok"])
        open_stok = int(opening_map.get(sku, cur_stok))
        t_mv = today_sku_movs.get(sku) or {}
        day_out = int(t_mv.get("out") or 0)
        day_in = int(t_mv.get("in") or 0)
        wk_out = int(week_out_by_sku.get(sku, 0))
        wk_in = int(week_in_by_sku.get(sku, 0))
        mo_out = int(month_out_by_sku.get(sku, 0))
        mo_in = int(month_in_by_sku.get(sku, 0))

        # Simpan detail level SKU yang bergerak atau stok kritis untuk 5 divisi target
        if div in target_div_set and (day_out > 0 or day_in > 0 or wk_out > 0 or (1 <= cur_stok <= 5)):
            sku_movements_detail.append({
                "sku": sku,
                "article": art,
                "description": p["description"].split(":")[0].strip() or p["description"],
                "division": div,
                "divisionLabel": p["divisionLabel"],
                "dept": p["dept"],
                "color": p["color"] or "-",
                "size": p["size"] or "-",
                "openingStock": open_stok,
                "currentStock": cur_stok,
                "dayOut": day_out,
                "dayIn": day_in,
                "weekOut": wk_out,
                "weekIn": wk_in,
                "monthOut": mo_out,
                "monthIn": mo_in,
                "netToday": cur_stok - open_stok,
                "hargaNormal": p["hargaNormal"],
                "hargaPromo": p["hargaPromo"],
                "diskon": p["diskon"],
                "imageUrl": p["imageUrl"],
            })

        a_key = f"{div}::{art}"
        agg = articles_agg.get(a_key)
        if not agg:
            clean_name = p["description"].split(":")[0].strip() or p["description"]
            agg = {
                "article": art,
                "repSku": sku,
                "description": clean_name,
                "division": div,
                "divisionLabel": p["divisionLabel"],
                "dept": p["dept"],
                "imageUrl": p["imageUrl"],
                "hargaNormal": p["hargaNormal"],
                "hargaPromo": p["hargaPromo"],
                "diskon": p["diskon"],
                "variantCount": 0,
                "colors": set(),
                "sizes": set(),
                "openingStock": 0,
                "currentStock": 0,
                "dayOut": 0,
                "dayIn": 0,
                "weekOut": 0,
                "weekIn": 0,
                "monthOut": 0,
                "monthIn": 0,
                "movedVariantCount": 0,
            }
            articles_agg[a_key] = agg

        agg["variantCount"] += 1
        if p["color"]:
            agg["colors"].add(p["color"])
        if p["size"]:
            agg["sizes"].add(p["size"])
        if not agg["imageUrl"] and p["imageUrl"]:
            agg["imageUrl"] = p["imageUrl"]
        if p["hargaPromo"] and (not agg["hargaPromo"] or p["hargaPromo"] < agg["hargaPromo"]):
            agg["hargaPromo"] = p["hargaPromo"]
            agg["diskon"] = p["diskon"]
        if p["hargaNormal"] > 0 and agg["hargaNormal"] <= 0:
            agg["hargaNormal"] = p["hargaNormal"]

        agg["openingStock"] += max(0, open_stok)
        agg["currentStock"] += max(0, cur_stok)
        agg["dayOut"] += day_out
        agg["dayIn"] += day_in
        agg["weekOut"] += wk_out
        agg["weekIn"] += wk_in
        agg["monthOut"] += mo_out
        agg["monthIn"] += mo_in
        if day_out > 0 or day_in > 0:
            agg["movedVariantCount"] += 1

    # Finalisasi list artikel
    final_articles: List[Dict[str, Any]] = []
    for agg in articles_agg.values():
        final_articles.append({
            "article": agg["article"],
            "sku": agg["repSku"],
            "description": agg["description"],
            "division": agg["division"],
            "divisionLabel": agg["divisionLabel"],
            "dept": agg["dept"],
            "imageUrl": agg["imageUrl"],
            "hargaNormal": agg["hargaNormal"],
            "hargaPromo": agg["hargaPromo"],
            "diskon": agg["diskon"],
            "variantCount": agg["variantCount"],
            "colors": sorted(agg["colors"])[:12],
            "sizes": sorted(agg["sizes"])[:12],
            "openingStock": agg["openingStock"],
            "currentStock": agg["currentStock"],
            "dayOut": agg["dayOut"],
            "dayIn": agg["dayIn"],
            "weekOut": agg["weekOut"],
            "weekIn": agg["weekIn"],
            "monthOut": agg["monthOut"],
            "monthIn": agg["monthIn"],
            "netToday": agg["currentStock"] - agg["openingStock"],
            "movedVariantCount": agg["movedVariantCount"],
        })

    # Ringkasan 5 Divisi Target + Top 10 per Divisi & per Periode (today / 7d / 30d)
    def _make_top10_for_list(art_list: List[Dict[str, Any]], period_out_key: str, period_in_key: str) -> Dict[str, List[Dict[str, Any]]]:
        def _rank_slice(sorted_items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            return [{"rank": idx + 1, **it} for idx, it in enumerate(sorted_items[:10])]

        moving_out = [a for a in art_list if a[period_out_key] > 0]
        moving_out.sort(key=lambda a: (-a[period_out_key], -a["dayOut"], -a["currentStock"], a["article"]))

        moving_in = [a for a in art_list if a[period_in_key] > 0]
        moving_in.sort(key=lambda a: (-a[period_in_key], -a["dayIn"], -a["currentStock"], a["article"]))

        critical = [a for a in art_list if 1 <= a["currentStock"] <= 10]
        critical.sort(key=lambda a: (-a[period_out_key], a["currentStock"], -a["variantCount"], a["article"]))

        highest = [a for a in art_list if a["currentStock"] > 0]
        highest.sort(key=lambda a: (-a["currentStock"], a[period_out_key], a["article"]))

        return {
            "top10Out": _rank_slice(moving_out),
            "top10In": _rank_slice(moving_in),
            "top10Critical": _rank_slice(critical),
            "top10HighestStock": _rank_slice(highest),
        }

    five_div_articles = [a for a in final_articles if a["division"] in target_div_set]
    division_summaries: List[Dict[str, Any]] = []
    top10_by_division: Dict[str, Dict[str, Any]] = {}

    for div_key, div_label in [("ALL", "Semua 5 Divisi")] + list(TARGET_DIVISIONS):
        subset = five_div_articles if div_key == "ALL" else [a for a in five_div_articles if a["division"] == div_key]
        div_prods = [p for p in products if (p["division"] in target_div_set if div_key == "ALL" else p["division"] == div_key)]

        top10_by_division[div_key] = {
            "today": _make_top10_for_list(subset, "dayOut", "dayIn"),
            "7d": _make_top10_for_list(subset, "weekOut", "weekIn"),
            "30d": _make_top10_for_list(subset, "monthOut", "monthIn"),
        }

        if div_key != "ALL":
            division_summaries.append({
                "division": div_key,
                "label": div_label,
                "totalArticles": len(subset),
                "totalSkus": len(div_prods),
                "openingStock": sum(a["openingStock"] for a in subset),
                "currentStock": sum(a["currentStock"] for a in subset),
                "dayOut": sum(a["dayOut"] for a in subset),
                "dayIn": sum(a["dayIn"] for a in subset),
                "weekOut": sum(a["weekOut"] for a in subset),
                "weekIn": sum(a["weekIn"] for a in subset),
                "monthOut": sum(a["monthOut"] for a in subset),
                "monthIn": sum(a["monthIn"] for a in subset),
                "movedArticlesToday": sum(1 for a in subset if a["dayOut"] > 0 or a["dayIn"] > 0),
                "criticalArticles": sum(1 for a in subset if 1 <= a["currentStock"] <= 10),
                "outOfStockArticles": sum(1 for a in subset if a["currentStock"] <= 0),
            })

    # Urutkan tabel artikel (pergerakan terbesar di atas, lalu stok terbanyak)
    five_div_articles.sort(
        key=lambda a: (-(a["dayOut"] + a["dayIn"]), -a["weekOut"], -a["currentStock"], a["article"])
    )
    sku_movements_detail.sort(
        key=lambda s: (-(s["dayOut"] + s["dayIn"]), -s["weekOut"], s["currentStock"], s["sku"])
    )

    kpis = {
        "dateWib": today_wib,
        "totalDbSkus": db_analysis["totalDbSkus"],
        "totalDbArticles": db_analysis["totalDbArticles"],
        "totalSukoSkus": db_analysis["totalSukoSkus"],
        "totalSukoArticles": db_analysis["totalSukoArticles"],
        "fiveDivisionsSkus": db_analysis["fiveDivisionsSkus"],
        "fiveDivisionsArticles": db_analysis["fiveDivisionsArticles"],
        "totalOpeningStock": sum(d["openingStock"] for d in division_summaries),
        "totalCurrentStock": sum(d["currentStock"] for d in division_summaries),
        "dayOut": sum(d["dayOut"] for d in division_summaries),
        "dayIn": sum(d["dayIn"] for d in division_summaries),
        "weekOut": sum(d["weekOut"] for d in division_summaries),
        "weekIn": sum(d["weekIn"] for d in division_summaries),
        "monthOut": sum(d["monthOut"] for d in division_summaries),
        "monthIn": sum(d["monthIn"] for d in division_summaries),
        "movedArticlesToday": sum(d["movedArticlesToday"] for d in division_summaries),
        "criticalArticles": sum(d["criticalArticles"] for d in division_summaries),
        "runsToday": int(today_hist.get("runsCount") or 0),
    }

    return {
        "success": True,
        "source": "PYTHON_STOCK_MOVEMENT_50W",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dateWib": today_wib,
        "kpis": kpis,
        "dbAnalysis": db_analysis,
        "workerTelemetry": worker_telemetry,
        "divisions": division_summaries,
        "top10ByDivision": top10_by_division,
        "dailyTrend": daily_trend,
        "articles": five_div_articles,
        "skuMovements": sku_movements_detail[:600],
    }


# ---------------------------------------------------------------------------
# EKSEKUSI UTAMA 50-WORKER STOCK MOVEMENT CRAWLER
# ---------------------------------------------------------------------------
def run_stock_movement_engine(
    workers: int = 50,
    mode: str = "hybrid",
    rebuild_only: bool = False,
    max_minutes: int = 25,
) -> Dict[str, Any]:
    t0 = time.time()
    today_wib = _today_wib_str()
    workers = max(4, min(64, int(workers)))
    mode = "per-sku" if str(mode).strip().lower() in ("per-sku", "persku", "strict") else "hybrid"

    print("=" * 80)
    print(f"🚀 [REKAP PERGERAKAN STOK ALL SKU — {workers} WORKER PARALEL | MODE: {mode.upper()}]")
    print(f"📅 Tanggal WIB: {today_wib} | Target: Men Casual, Ladies Casual, SUKO GO, Kids Girl, Kids Boy")
    print("=" * 80)

    if not is_turso_configured():
        raise RuntimeError("TURSO_DATABASE_URL / TURSO_AUTH_TOKEN belum dikonfigurasi.")

    started_iso = datetime.now(timezone.utc).isoformat()
    _publish_live_status({
        "status": "running",
        "mode": mode,
        "workers": workers,
        "percent": 5,
        "checkedSkus": 0,
        "totalSkus": 0,
        "changedSkus": 0,
        "speedPerSec": 0,
        "stageLabel": "Menganalisis seluruh artikel & SKU di database...",
        "startedAt": started_iso,
        "updatedAt": started_iso,
    })

    # 1. Analisis DB Lengkap
    products, db_analysis = load_suko_inventory_from_turso()
    print(f"📊 [ANALISIS DB]")
    print(f"   • Total Seluruh DB : {db_analysis['totalDbSkus']:,} SKU | {db_analysis['totalDbArticles']:,} Artikel")
    print(f"   • Total SUKO di DB : {db_analysis['totalSukoSkus']:,} SKU | {db_analysis['totalSukoArticles']:,} Artikel")
    for dk, dl in TARGET_DIVISIONS:
        info = db_analysis["byDivision"][dk]
        print(f"     - {dl:15s}: {info['skus']:5,} SKU | {info['articles']:4,} Artikel")
    print(f"     - SUKO Lainnya   : {db_analysis['otherSuko']['skus']:5,} SKU | {db_analysis['otherSuko']['articles']:4,} Artikel")

    baseline, today_hist, recent_histories = load_baseline_and_history(today_wib, products)
    last_stock_map: Dict[str, int] = baseline["lastStockBySku"]
    today_sku_movs: Dict[str, Dict[str, int]] = today_hist["skuMovements"]

    total_skus = len(products)
    pinged_skus = 0
    changed_skus = 0
    run_out_pcs = 0
    run_in_pcs = 0
    run_status = "REBUILT_FROM_DB"
    session_slots_ready = 0
    worker_shard_summary: List[Dict[str, Any]] = []

    if not rebuild_only and total_skus > 0:
        session_slots = min(10, max(4, workers // 5))
        client = MultiSessionStockClient(session_slots=session_slots)

        # Fallback cookie bila login awal sedang melambat
        fallback_cookie = (os.getenv("MDS_SESSION_COOKIE") or "").strip()
        if not fallback_cookie:
            try:
                from turso_db import storage_download
                raw_ck = storage_download("secrets/mds_cookie.txt")
                if raw_ck:
                    fallback_cookie = raw_ck.decode("utf-8", errors="ignore").strip()
            except Exception:
                pass

        _publish_live_status({
            "status": "running",
            "mode": mode,
            "workers": workers,
            "percent": 10,
            "checkedSkus": 0,
            "totalSkus": total_skus,
            "changedSkus": 0,
            "speedPerSec": 0,
            "stageLabel": f"Membuka {session_slots} sesi paralel & menyiapkan {workers} worker...",
            "startedAt": started_iso,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        })

        session_slots_ready = client.init_pool(fallback_cookie=fallback_cookie)
        print(f"🔐 [MULTI-SESSION POOL] {session_slots_ready}/{session_slots} sesi paralel siap dipakai {workers} worker!")

        # Probe koneksi server
        probe_prod = next((p for p in products if p["stok"] > 0), products[0])
        is_online, probe_state = client.probe_online(probe_prod["sku"]) if session_slots_ready > 0 else (False, "NO_SESSION")

        if not is_online:
            run_status = f"SERVER_OFFLINE_{probe_state}"
            print(f"⚠️ Server stok sedang offline / tidak merespons ({probe_state}). Menyusun laporan dari stok tersimpan terakhir.")
        else:
            run_status = "LIVE_PING_COMPLETE"
            now_iso = datetime.now(timezone.utc).isoformat()
            live_stock_results: Dict[str, int] = {}
            results_lock = threading.Lock()
            worker_counters = [0] * workers
            offline_events = [0]
            stop_flag = threading.Event()
            last_telemetry_ts = [time.time()]

            def _record_live_qty(sku_k: str, new_q: int, w_idx: int) -> None:
                with results_lock:
                    live_stock_results[sku_k] = int(new_q)
                    worker_counters[w_idx % workers] += 1

            def _maybe_push_progress(stage_txt: str, base_pct: int, span_pct: int, done_n: int, tot_n: int) -> None:
                now_t = time.time()
                if now_t - last_telemetry_ts[0] < 3.0:
                    return
                last_telemetry_ts[0] = now_t
                el = max(0.1, now_t - t0)
                pct = min(94, base_pct + int((done_n / max(1, tot_n)) * span_pct))
                _publish_live_status({
                    "status": "running",
                    "mode": mode,
                    "workers": workers,
                    "percent": pct,
                    "checkedSkus": len(live_stock_results),
                    "totalSkus": total_skus,
                    "changedSkus": changed_skus,
                    "speedPerSec": round(len(live_stock_results) / el, 1),
                    "stageLabel": stage_txt,
                    "startedAt": started_iso,
                    "updatedAt": datetime.now(timezone.utc).isoformat(),
                })

            if mode == "per-sku":
                # STRICT PING 1-PER-1 SEMUA SKU DIBAGI RATA KE 50 WORKER!
                print(f"⚡ [MODE STRICT PER-SKU] Membagi {total_skus:,} SKU ke {workers} worker (~{math.ceil(total_skus/workers)} SKU/worker)...")
                shards: List[List[Dict[str, Any]]] = [[] for _ in range(workers)]
                for idx_p, p in enumerate(products):
                    shards[idx_p % workers].append(p)

                def _worker_ping_shard(w_id: int, shard_items: List[Dict[str, Any]]) -> Tuple[int, int]:
                    checked_local = 0
                    ok_local = 0
                    for p_it in shard_items:
                        if stop_flag.is_set() or (time.time() - t0) / 60.0 >= max_minutes:
                            break
                        st_c, qty_val = client.query_single_sku(p_it["sku"], slot_idx=w_id)
                        checked_local += 1
                        if st_c == "offline":
                            with results_lock:
                                offline_events[0] += 1
                                if offline_events[0] >= max(30, workers):
                                    stop_flag.set()
                            continue
                        if st_c == "ok" and qty_val is not None:
                            _record_live_qty(p_it["sku"], qty_val, w_id)
                            ok_local += 1
                        if checked_local % 15 == 0:
                            _maybe_push_progress(
                                f"50 Worker menelusuri SKU satu per satu ({len(live_stock_results):,}/{total_skus:,} SKU)...",
                                15,
                                75,
                                len(live_stock_results),
                                total_skus,
                            )
                    return checked_local, ok_local

                with ThreadPoolExecutor(max_workers=workers) as ex:
                    futs = {ex.submit(_worker_ping_shard, wid, shards[wid]): wid for wid in range(workers)}
                    for fut in as_completed(futs):
                        wid = futs[fut]
                        c_loc, ok_loc = fut.result()
                        worker_shard_summary.append({
                            "workerId": wid + 1,
                            "assigned": len(shards[wid]),
                            "checked": c_loc,
                            "matched": ok_loc,
                        })
            else:
                # MODE HYBRID (SUPER CEPAT):
                # TAHAP 1: 50 Worker sapu seluruh artikel via checkItemStock (matriks semua warna x size)
                # TAHAP 2: 50 Worker ping 1-per-1 untuk setiap SKU yang belum ter-cover matriks!
                art_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
                orphan_items: List[Dict[str, Any]] = []
                for p in products:
                    if p["article"]:
                        art_groups[p["article"]].append(p)
                    else:
                        orphan_items.append(p)

                art_list = list(art_groups.items())
                art_list.sort(
                    key=lambda kv: (
                        0 if any(x["stok"] > 0 for x in kv[1]) else 1,
                        -len(kv[1]),
                        kv[0],
                    )
                )
                print(
                    f"⚡ [MODE HYBRID 50-WORKER] Tahap 1: {len(art_list):,} Artikel ({total_skus - len(orphan_items):,} SKU) "
                    f"+ Tahap 2 Fallback Per-SKU ({len(orphan_items):,} orphan awal)..."
                )

                art_shards: List[List[Tuple[str, List[Dict[str, Any]]]]] = [[] for _ in range(workers)]
                for idx_a, pair in enumerate(art_list):
                    art_shards[idx_a % workers].append(pair)

                missed_skus_pool: List[Dict[str, Any]] = list(orphan_items)
                missed_lock = threading.Lock()

                def _worker_article_shard(w_id: int, shard_arts: List[Tuple[str, List[Dict[str, Any]]]]) -> Tuple[int, int]:
                    arts_done = 0
                    skus_ok = 0
                    for _art_code, rows in shard_arts:
                        if stop_flag.is_set() or (time.time() - t0) / 60.0 >= max_minutes:
                            break
                        rep = next((x for x in rows if x["stok"] > 0), rows[0])
                        st_c, mat_rows = client.query_stock_matrix(rep["sku"], slot_idx=w_id)
                        arts_done += 1
                        if st_c == "offline":
                            with results_lock:
                                offline_events[0] += 1
                                if offline_events[0] >= max(25, workers // 2):
                                    stop_flag.set()
                            continue
                        if st_c != "ok" or not mat_rows:
                            with missed_lock:
                                missed_skus_pool.extend(rows)
                            continue
                        for sib in rows:
                            q_val = _match_matrix_qty(mat_rows, sib.get("color"), sib.get("size"))
                            if q_val is not None:
                                _record_live_qty(sib["sku"], q_val, w_id)
                                skus_ok += 1
                            else:
                                with missed_lock:
                                    missed_skus_pool.append(sib)
                        if arts_done % 5 == 0:
                            _maybe_push_progress(
                                f"50 Worker menyapu matriks artikel ({len(live_stock_results):,}/{total_skus:,} SKU)...",
                                15,
                                55,
                                len(live_stock_results),
                                total_skus,
                            )
                    return arts_done, skus_ok

                with ThreadPoolExecutor(max_workers=workers) as ex:
                    futs = {ex.submit(_worker_article_shard, wid, art_shards[wid]): wid for wid in range(workers)}
                    for fut in as_completed(futs):
                        wid = futs[fut]
                        a_done, s_ok = fut.result()
                        worker_shard_summary.append({
                            "workerId": wid + 1,
                            "assigned": sum(len(r) for _, r in art_shards[wid]),
                            "checked": a_done,
                            "matched": s_ok,
                        })

                # TAHAP 2: Ping 1-per-1 semua SKU yang belum ter-cover oleh matriks (prioritas stok > 0 duluan!)
                dedup_missed: Dict[str, Dict[str, Any]] = {}
                for m_item in missed_skus_pool:
                    if m_item["sku"] not in live_stock_results:
                        dedup_missed[m_item["sku"]] = m_item
                fallback_list = sorted(dedup_missed.values(), key=lambda x: (0 if x["stok"] > 0 else 1, -x["stok"], x["sku"]))

                if fallback_list and not stop_flag.is_set() and (time.time() - t0) / 60.0 < max_minutes:
                    print(f"🔄 [TAHAP 2 PER-SKU FALLBACK] 50 Worker mem-ping 1-per-1 sisa {len(fallback_list):,} SKU...")
                    fb_shards: List[List[Dict[str, Any]]] = [[] for _ in range(workers)]
                    for idx_f, fb_it in enumerate(fallback_list):
                        fb_shards[idx_f % workers].append(fb_it)

                    def _worker_fb_shard(w_id: int, fb_items: List[Dict[str, Any]]) -> int:
                        hit = 0
                        for f_it in fb_items:
                            if stop_flag.is_set() or (time.time() - t0) / 60.0 >= max_minutes:
                                break
                            st_c, q_val = client.query_single_sku(f_it["sku"], slot_idx=w_id)
                            if st_c == "offline":
                                with results_lock:
                                    offline_events[0] += 1
                                    if offline_events[0] >= max(30, workers):
                                        stop_flag.set()
                                continue
                            if st_c == "ok" and q_val is not None:
                                _record_live_qty(f_it["sku"], q_val, w_id)
                                hit += 1
                            if hit % 10 == 0:
                                _maybe_push_progress(
                                    f"Tahap 2: 50 Worker ping 1-per-1 sisa SKU ({len(live_stock_results):,}/{total_skus:,} SKU)...",
                                    70,
                                    20,
                                    len(live_stock_results),
                                    total_skus,
                                )
                        return hit

                    with ThreadPoolExecutor(max_workers=workers) as ex:
                        list(ex.map(lambda p_arg: _worker_fb_shard(p_arg[0], p_arg[1]), enumerate(fb_shards)))

            # Hitung delta pergerakan & perbarui stok produk
            pinged_skus = len(live_stock_results)
            if stop_flag.is_set():
                run_status = "PARTIAL_SERVER_OFFLINE"

            stock_db_updates: List[Tuple[int, str, str]] = []
            for p in products:
                sku = p["sku"]
                if sku not in live_stock_results:
                    continue
                new_q = int(live_stock_results[sku])
                prev_q = int(last_stock_map.get(sku, p["stok"]))
                db_old_q = int(p["stok"])

                if new_q != prev_q:
                    delta = new_q - prev_q
                    mv = today_sku_movs.setdefault(sku, {"out": 0, "in": 0, "lastStock": new_q})
                    if delta < 0:
                        qty_out = abs(delta)
                        if prev_q > 0 and new_q >= 0 and qty_out <= MAX_NORMAL_SINGLE_SKU_OUT:
                            mv["out"] = int(mv.get("out") or 0) + qty_out
                            run_out_pcs += qty_out
                    elif delta > 0:
                        mv["in"] = int(mv.get("in") or 0) + delta
                        run_in_pcs += delta
                    mv["lastStock"] = new_q
                    last_stock_map[sku] = new_q

                if new_q != db_old_q:
                    p["stok"] = new_q
                    stock_db_updates.append((new_q, now_iso, sku))
                    changed_skus += 1

            if stock_db_updates:
                saved_n = flush_stock_deltas_to_turso(stock_db_updates)
                print(f"💾 [TURSO DELTA WRITE] {saved_n:,} SKU berubah stok berhasil diperbarui di DB.")

            today_hist["runsCount"] = int(today_hist.get("runsCount") or 0) + 1
            today_hist["updatedAt"] = now_iso
            baseline["updatedAt"] = now_iso

            # Simpan baseline & arsip harian ke Turso Storage
            storage_upload(
                BASELINE_STORAGE_PATH,
                json.dumps(baseline, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
                content_type="application/json",
            )
            storage_upload(
                f"{HISTORY_STORAGE_PREFIX}/{today_wib}.json",
                json.dumps(today_hist, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
                content_type="application/json",
            )

    elapsed_sec = round(time.time() - t0, 2)
    worker_shard_summary.sort(key=lambda x: x["workerId"])
    worker_telemetry = {
        "workersConfigured": workers,
        "sessionSlotsActive": session_slots_ready,
        "mode": mode,
        "status": run_status,
        "totalTargetSkus": total_skus,
        "pingedSkus": pinged_skus,
        "coveragePct": round((pinged_skus / max(1, total_skus)) * 100, 1) if pinged_skus > 0 else 0.0,
        "changedSkus": changed_skus,
        "runStockOutPcs": run_out_pcs,
        "runStockInPcs": run_in_pcs,
        "elapsedSec": elapsed_sec,
        "speedSkusPerSec": round(pinged_skus / max(0.1, elapsed_sec), 1) if pinged_skus > 0 else 0.0,
        "completedAt": datetime.now(timezone.utc).isoformat(),
        "shardsSample": worker_shard_summary[:10],
    }

    summary = build_summary_payload(
        products=products,
        db_analysis=db_analysis,
        baseline=baseline,
        today_hist=today_hist,
        recent_histories=recent_histories,
        worker_telemetry=worker_telemetry,
    )

    summary_bytes = json.dumps(summary, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    storage_upload(SUMMARY_STORAGE_PATH, summary_bytes, content_type="application/json")
    print(f"📤 [STORAGE CDN] Unggah {SUMMARY_STORAGE_PATH} ({len(summary_bytes) / 1024:.1f} KB)")

    _publish_live_status({
        "status": "done",
        "mode": mode,
        "workers": workers,
        "percent": 100,
        "checkedSkus": pinged_skus if not rebuild_only else total_skus,
        "totalSkus": total_skus,
        "changedSkus": changed_skus,
        "speedPerSec": worker_telemetry["speedSkusPerSec"],
        "stageLabel": (
            f"Selesai dalam {elapsed_sec:.1f}d • {pinged_skus:,}/{total_skus:,} SKU dicek • "
            f"Keluar -{run_out_pcs:,} pcs / Masuk +{run_in_pcs:,} pcs"
            if not rebuild_only
            else f"Ringkasan 5 divisi siap ({total_skus:,} SKU dianalisis)"
        ),
        "startedAt": started_iso,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    })

    print("=" * 80)
    print(
        f"✅ SELESAI REKAP PERGERAKAN STOK ({elapsed_sec:.1f}s) | Status: {run_status} | "
        f"Ping: {pinged_skus:,}/{total_skus:,} SKU ({worker_telemetry['speedSkusPerSec']} SKU/s) | "
        f"Keluar: -{run_out_pcs:,} pcs | Masuk: +{run_in_pcs:,} pcs"
    )
    print("=" * 80)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="50-Worker Parallel Stock Movement & Top 10 Engine")
    parser.add_argument("--workers", type=int, default=50, help="Jumlah worker paralel (default 50)")
    parser.add_argument("--mode", type=str, default="hybrid", choices=["hybrid", "per-sku"], help="Mode ping: hybrid (cepat) atau per-sku (1-per-1)")
    parser.add_argument("--rebuild-only", action="store_true", help="Susun ulang summary JSON dari DB & riwayat tanpa ping server")
    parser.add_argument("--minutes", type=int, default=25, help="Batas durasi maksimal dalam menit")
    args = parser.parse_args()

    run_stock_movement_engine(
        workers=args.workers,
        mode=args.mode,
        rebuild_only=args.rebuild_only,
        max_minutes=args.minutes,
    )


if __name__ == "__main__":
    main()
