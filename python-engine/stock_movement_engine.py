"""
stock_movement_engine.py
=============================================================================
MESIN REKAP PERGERAKAN STOK MINGGUAN KHUSUS SUKO & TOP 10 (50 WORKER PARALEL)
Arsitektur: PYTHON (BACKEND) YANG MIKIR, VERCEL HANYA DISPLAY.

Alur Siklus Mingguan (Weekly Base -> Live Comparison):
1. SET BASE DATA (`--set-base`):
   - 50 Worker mem-ping seluruh SKU SUKO di DB dan mengunci qty live saat itu
     sebagai **Base Data Qty** awal minggu (`analytics/stock-movement-baseline.json`).
   - Pergerakan minggu baru dimulai bersih dari 0 (0 keluar, 0 masuk) sambil
     mengarsipkan rekap minggu sebelumnya (jika ada).
2. TARIK DATA MINGGUAN (default, mis. setiap Senin pagi):
   - 50 Worker mem-ping seluruh SKU SUKO di DB (mode `hybrid` cepat atau
     `per-sku` 1-per-1).
   - Membandingkan langsung setiap SKU: `baseQty` -> `liveQty`:
     * `liveQty < baseQty` -> Stok Keluar (`weekOut = baseQty - liveQty`)
     * `liveQty > baseQty` -> Stok Masuk / Restock (`weekIn = liveQty - baseQty`)
   - Mengelola hasil menjadi **Top 10** khusus 5 Divisi SUKO:
     1. MEN_CASUAL    (Men Casual)
     2. LADIES_CASUAL (Ladies Casual)
     3. SUKO_GO       (SUKO GO)
     4. KIDS_GIRL     (Kids Girl)
     5. KIDS_BOY      (Kids Boy)
   - Memperbarui stok live berubah ke tabel `Product` (delta-only writes) dan
     mengunggah JSON matang `analytics/stock-movement-summary.json` (1 row read).

Penggunaan CLI:
  python python-engine/stock_movement_engine.py --set-base --workers=50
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
    storage_download,
    storage_download_json,
    storage_upload,
)

# ---------------------------------------------------------------------------
# KONSTANTA 5 DIVISI TARGET KHUSUS SUKO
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
WEEKLY_ARCHIVE_PATH = "analytics/stock-movement-weekly-archive.json"
LIVE_STATUS_STORAGE_PATH = "logs/stock-movement-live.json"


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
    """Klasifikasi 100% deterministik khusus SUKO ke 5 divisi utama + OTHER_SUKO."""
    dept = _clean_text(row.get("dept")).upper()
    brand = _clean_text(row.get("brand")).upper()
    art = _clean_text(row.get("article")).upper()
    desc = _clean_text(row.get("description")).upper()

    if "BOYS" in dept or "BOYS" in brand or "ANAK LAKI" in desc or BOY_ART_RE.match(art):
        return "KIDS_BOY"
    if "GIRLS" in dept or "GIRLS" in brand or "ANAK PEREMPUAN" in desc or GIRL_ART_RE.match(art):
        return "KIDS_GIRL"
    if "SPORT" in dept or "GO" in dept.split() or SUKO_GO_RE.search(desc):
        return "SUKO_GO"
    if dept in NON_APPAREL_DEPTS:
        return "OTHER_SUKO"
    if "LADIES" in dept or "LADIES" in brand or LADIES_DESC_RE.search(desc) or LADIES_ART_RE.match(art):
        return "LADIES_CASUAL"
    if "MEN" in dept or "MEN" in brand or MEN_DESC_RE.search(desc) or MEN_ART_RE.match(art):
        return "MEN_CASUAL"
    return "OTHER_SUKO"


# ---------------------------------------------------------------------------
# MULTI-SESSION POOL (50 WORKER PARALEL — SEPERTI 50 TAB LOGIN BERSAMAAN)
# ---------------------------------------------------------------------------
class MultiSessionStockClient:
    """Pool sesi login paralel (multi-tab) khusus akun role SUKO untuk 50 worker serentak."""

    def __init__(self, session_slots: int = 10):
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
# TURSO DB LOADER & LIVE PROGRESS TELEMETRY (100% KHUSUS SUKO)
# ---------------------------------------------------------------------------
def _publish_live_status(payload: Dict[str, Any]) -> None:
    try:
        raw = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        storage_upload(LIVE_STATUS_STORAGE_PATH, raw, content_type="application/json")
    except Exception:
        pass


def load_suko_inventory_from_turso() -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """Muat 100% khusus SKU SUKO dari Turso Cloud + analisis jumlah artikel & SKU per 5 divisi."""
    conn = connect_turso(timeout=60)
    cur = conn.cursor()
    try:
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
        "brandScope": "SUKO_ONLY",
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
# SUMMARY BUILDER: PERBANDINGAN BASE DATA MINGGUAN -> LIVE QTY (5 DIVISI)
# ---------------------------------------------------------------------------
def build_weekly_summary_payload(
    products: List[Dict[str, Any]],
    db_analysis: Dict[str, Any],
    baseline: Dict[str, Any],
    weekly_archive: List[Dict[str, Any]],
    worker_telemetry: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Menghitung pergerakan stok murni mingguan:
      baseStock (Base Data Qty) -> currentStock (Tarikan Live Terbaru)
    Khusus 100% SUKO & fokus 5 Divisi Target + Top 10 masing-masing divisi.
    """
    today_wib = _today_wib_str()
    base_stock_map: Dict[str, int] = baseline.get("baseStockBySku") or {}
    base_captured_at = baseline.get("baseCapturedAt") or datetime.now(timezone.utc).isoformat()
    base_date_wib = baseline.get("baseDateWib") or today_wib
    last_compared_at = baseline.get("lastComparedAt")
    compare_runs_count = int(baseline.get("compareRunsCount") or 0)
    is_base_stage = compare_runs_count == 0

    target_div_set = {k for k, _ in TARGET_DIVISIONS}
    articles_agg: Dict[str, Dict[str, Any]] = {}
    sku_movements_detail: List[Dict[str, Any]] = []

    for p in products:
        sku = p["sku"]
        div = p["division"]
        art = p["article"] or sku
        cur_stok = int(p["stok"])
        base_stok = int(base_stock_map.get(sku, cur_stok))

        # Pergerakan murni sejak Base Data dikunci
        if is_base_stage:
            week_out = 0
            week_in = 0
        else:
            diff = cur_stok - base_stok
            week_out = abs(diff) if diff < 0 and base_stok > 0 and cur_stok >= 0 else 0
            week_in = diff if diff > 0 else 0

        if div in target_div_set and (week_out > 0 or week_in > 0 or (1 <= cur_stok <= 5)):
            sku_movements_detail.append({
                "sku": sku,
                "article": art,
                "description": p["description"].split(":")[0].strip() or p["description"],
                "division": div,
                "divisionLabel": p["divisionLabel"],
                "dept": p["dept"],
                "color": p["color"] or "-",
                "size": p["size"] or "-",
                "baseStock": base_stok,
                "currentStock": cur_stok,
                "weekOut": week_out,
                "weekIn": week_in,
                "netChange": cur_stok - base_stok,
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
                "baseStock": 0,
                "currentStock": 0,
                "weekOut": 0,
                "weekIn": 0,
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

        agg["baseStock"] += max(0, base_stok)
        agg["currentStock"] += max(0, cur_stok)
        agg["weekOut"] += week_out
        agg["weekIn"] += week_in
        if week_out > 0 or week_in > 0:
            agg["movedVariantCount"] += 1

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
            "baseStock": agg["baseStock"],
            "currentStock": agg["currentStock"],
            "weekOut": agg["weekOut"],
            "weekIn": agg["weekIn"],
            "netChange": agg["currentStock"] - agg["baseStock"],
            "movedVariantCount": agg["movedVariantCount"],
        })

    def _make_top10(art_list: List[Dict[str, Any]]) -> Dict[str, List[Dict[str, Any]]]:
        def _rank(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            return [{"rank": idx + 1, **it} for idx, it in enumerate(items[:10])]

        moving_out = [a for a in art_list if a["weekOut"] > 0]
        moving_out.sort(key=lambda a: (-a["weekOut"], -a["currentStock"], a["article"]))

        moving_in = [a for a in art_list if a["weekIn"] > 0]
        moving_in.sort(key=lambda a: (-a["weekIn"], -a["currentStock"], a["article"]))

        critical = [a for a in art_list if 1 <= a["currentStock"] <= 10]
        critical.sort(key=lambda a: (-a["weekOut"], a["currentStock"], -a["variantCount"], a["article"]))

        highest = [a for a in art_list if a["currentStock"] > 0]
        highest.sort(key=lambda a: (-a["currentStock"], -a["weekOut"], a["article"]))

        return {
            "top10Out": _rank(moving_out),
            "top10In": _rank(moving_in),
            "top10Critical": _rank(critical),
            "top10HighestStock": _rank(highest),
        }

    five_div_articles = [a for a in final_articles if a["division"] in target_div_set]
    division_summaries: List[Dict[str, Any]] = []
    top10_by_division: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}

    for div_key, div_label in [("ALL", "Semua 5 Divisi SUKO")] + list(TARGET_DIVISIONS):
        subset = five_div_articles if div_key == "ALL" else [a for a in five_div_articles if a["division"] == div_key]
        div_prods = [p for p in products if (p["division"] in target_div_set if div_key == "ALL" else p["division"] == div_key)]
        top10_by_division[div_key] = _make_top10(subset)

        if div_key != "ALL":
            division_summaries.append({
                "division": div_key,
                "label": div_label,
                "totalArticles": len(subset),
                "totalSkus": len(div_prods),
                "baseStock": sum(a["baseStock"] for a in subset),
                "currentStock": sum(a["currentStock"] for a in subset),
                "weekOut": sum(a["weekOut"] for a in subset),
                "weekIn": sum(a["weekIn"] for a in subset),
                "movedArticles": sum(1 for a in subset if a["weekOut"] > 0 or a["weekIn"] > 0),
                "criticalArticles": sum(1 for a in subset if 1 <= a["currentStock"] <= 10),
                "outOfStockArticles": sum(1 for a in subset if a["currentStock"] <= 0),
            })

    five_div_articles.sort(
        key=lambda a: (-(a["weekOut"] + a["weekIn"]), -a["currentStock"], a["article"])
    )
    sku_movements_detail.sort(
        key=lambda s: (-(s["weekOut"] + s["weekIn"]), s["currentStock"], s["sku"])
    )

    kpis = {
        "brandScope": "SUKO",
        "dateWib": today_wib,
        "baseDateWib": base_date_wib,
        "baseCapturedAt": base_captured_at,
        "lastComparedAt": last_compared_at,
        "compareRunsCount": compare_runs_count,
        "isBaseStage": is_base_stage,
        "totalSukoSkus": db_analysis["totalSukoSkus"],
        "totalSukoArticles": db_analysis["totalSukoArticles"],
        "fiveDivisionsSkus": db_analysis["fiveDivisionsSkus"],
        "fiveDivisionsArticles": db_analysis["fiveDivisionsArticles"],
        "totalBaseStock": sum(d["baseStock"] for d in division_summaries),
        "totalCurrentStock": sum(d["currentStock"] for d in division_summaries),
        "weekOut": sum(d["weekOut"] for d in division_summaries),
        "weekIn": sum(d["weekIn"] for d in division_summaries),
        "movedArticles": sum(d["movedArticles"] for d in division_summaries),
        "criticalArticles": sum(d["criticalArticles"] for d in division_summaries),
    }

    return {
        "success": True,
        "source": "PYTHON_SUKO_WEEKLY_50W",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dateWib": today_wib,
        "kpis": kpis,
        "dbAnalysis": db_analysis,
        "workerTelemetry": worker_telemetry,
        "divisions": division_summaries,
        "top10ByDivision": top10_by_division,
        "weeklyArchive": weekly_archive[:12],
        "articles": five_div_articles,
        "skuMovements": sku_movements_detail[:600],
    }


# ---------------------------------------------------------------------------
# EKSEKUSI UTAMA 50-WORKER WEEKLY STOCK MOVEMENT (KHUSUS SUKO)
# ---------------------------------------------------------------------------
def run_stock_movement_engine(
    workers: int = 50,
    mode: str = "hybrid",
    set_base: bool = False,
    rebuild_only: bool = False,
    max_minutes: int = 25,
) -> Dict[str, Any]:
    t0 = time.time()
    today_wib = _today_wib_str()
    workers = max(4, min(64, int(workers)))
    mode = "per-sku" if str(mode).strip().lower() in ("per-sku", "persku", "strict") else "hybrid"

    action_label = "SET BASE DATA QTY MINGGUAN (TITIK NOL)" if set_base else "TARIK DATA MINGGUAN & HITUNG PERGERAKAN"
    print("=" * 80)
    print(f"🚀 [SUKO WEEKLY STOCK ENGINE — {workers} WORKER | {action_label} | MODE: {mode.upper()}]")
    print(f"📅 Tanggal WIB: {today_wib} | Khusus SUKO: Men Casual, Ladies Casual, SUKO GO, Kids Girl, Kids Boy")
    print("=" * 80)

    if not is_turso_configured():
        raise RuntimeError("TURSO_DATABASE_URL / TURSO_AUTH_TOKEN belum dikonfigurasi.")

    started_iso = datetime.now(timezone.utc).isoformat()
    _publish_live_status({
        "status": "running",
        "mode": mode,
        "setBase": set_base,
        "workers": workers,
        "percent": 5,
        "checkedSkus": 0,
        "totalSkus": 0,
        "changedSkus": 0,
        "speedPerSec": 0,
        "stageLabel": "Menganalisis seluruh artikel & SKU SUKO di database...",
        "startedAt": started_iso,
        "updatedAt": started_iso,
    })

    products, db_analysis = load_suko_inventory_from_turso()
    print(f"📊 [ANALISIS DB KHUSUS SUKO]")
    print(f"   • Total SUKO di DB : {db_analysis['totalSukoSkus']:,} SKU | {db_analysis['totalSukoArticles']:,} Artikel")
    print(f"   • Fokus 5 Divisi   : {db_analysis['fiveDivisionsSkus']:,} SKU | {db_analysis['fiveDivisionsArticles']:,} Artikel")
    for dk, dl in TARGET_DIVISIONS:
        info = db_analysis["byDivision"][dk]
        print(f"     - {dl:15s}: {info['skus']:5,} SKU | {info['articles']:4,} Artikel")
    print(f"     - SUKO Lainnya   : {db_analysis['otherSuko']['skus']:5,} SKU | {db_analysis['otherSuko']['articles']:4,} Artikel")

    # Muat baseline mingguan & arsip mingguan sebelumnya
    existing_baseline = storage_download_json(BASELINE_STORAGE_PATH) or {}
    if not isinstance(existing_baseline, dict):
        existing_baseline = {}
    weekly_archive = storage_download_json(WEEKLY_ARCHIVE_PATH) or []
    if not isinstance(weekly_archive, list):
        weekly_archive = []

    total_skus = len(products)
    pinged_skus = 0
    changed_skus = 0
    run_status = "REBUILT_FROM_DB"
    session_slots_ready = 0
    worker_shard_summary: List[Dict[str, Any]] = []
    live_stock_results: Dict[str, int] = {}

    if not rebuild_only and total_skus > 0:
        session_slots = min(10, max(4, workers // 5))
        client = MultiSessionStockClient(session_slots=session_slots)

        fallback_cookie = (os.getenv("MDS_SESSION_COOKIE") or "").strip()
        if not fallback_cookie:
            try:
                raw_ck = storage_download("secrets/mds_cookie.txt")
                if raw_ck:
                    fallback_cookie = raw_ck.decode("utf-8", errors="ignore").strip()
            except Exception:
                pass

        _publish_live_status({
            "status": "running",
            "mode": mode,
            "setBase": set_base,
            "workers": workers,
            "percent": 10,
            "checkedSkus": 0,
            "totalSkus": total_skus,
            "changedSkus": 0,
            "speedPerSec": 0,
            "stageLabel": f"Membuka {session_slots} sesi paralel & menyalakan {workers} worker khusus SUKO...",
            "startedAt": started_iso,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        })

        session_slots_ready = client.init_pool(fallback_cookie=fallback_cookie)
        print(f"🔐 [MULTI-SESSION POOL SUKO] {session_slots_ready}/{session_slots} sesi paralel siap dipakai {workers} worker!")

        probe_prod = next((p for p in products if p["stok"] > 0), products[0])
        is_online, probe_state = client.probe_online(probe_prod["sku"]) if session_slots_ready > 0 else (False, "NO_SESSION")

        if not is_online:
            run_status = f"SERVER_OFFLINE_{probe_state}"
            print(f"⚠️ Server stok SUKO sedang offline / tidak merespons ({probe_state}).")
        else:
            run_status = "BASE_DATA_LOCKED" if set_base else "WEEKLY_COMPARE_COMPLETE"
            now_iso = datetime.now(timezone.utc).isoformat()
            results_lock = threading.Lock()
            offline_events = [0]
            stop_flag = threading.Event()
            last_telemetry_ts = [time.time()]

            def _record_live_qty(sku_k: str, new_q: int) -> None:
                with results_lock:
                    live_stock_results[sku_k] = int(new_q)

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
                    "setBase": set_base,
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
                print(f"⚡ [MODE STRICT PER-SKU SUKO] Membagi {total_skus:,} SKU ke {workers} worker (~{math.ceil(total_skus/workers)} SKU/worker)...")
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
                            _record_live_qty(p_it["sku"], qty_val)
                            ok_local += 1
                        if checked_local % 15 == 0:
                            _maybe_push_progress(
                                f"50 Worker menelusuri SKU SUKO satu per satu ({len(live_stock_results):,}/{total_skus:,} SKU)...",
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
                art_groups: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
                orphan_items: List[Dict[str, Any]] = []
                for p in products:
                    if p["article"]:
                        art_groups[p["article"]].append(p)
                    else:
                        orphan_items.append(p)

                art_list = list(art_groups.items())
                art_list.sort(key=lambda kv: (0 if any(x["stok"] > 0 for x in kv[1]) else 1, -len(kv[1]), kv[0]))
                print(
                    f"⚡ [MODE HYBRID 50-WORKER SUKO] Tahap 1: {len(art_list):,} Artikel ({total_skus - len(orphan_items):,} SKU) "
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
                                _record_live_qty(sib["sku"], q_val)
                                skus_ok += 1
                            else:
                                with missed_lock:
                                    missed_skus_pool.append(sib)
                        if arts_done % 5 == 0:
                            _maybe_push_progress(
                                f"50 Worker menyapu matriks artikel SUKO ({len(live_stock_results):,}/{total_skus:,} SKU)...",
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

                dedup_missed: Dict[str, Dict[str, Any]] = {}
                for m_item in missed_skus_pool:
                    if m_item["sku"] not in live_stock_results:
                        dedup_missed[m_item["sku"]] = m_item
                fallback_list = sorted(dedup_missed.values(), key=lambda x: (0 if x["stok"] > 0 else 1, -x["stok"], x["sku"]))

                if fallback_list and not stop_flag.is_set() and (time.time() - t0) / 60.0 < max_minutes:
                    print(f"🔄 [TAHAP 2 PER-SKU FALLBACK SUKO] 50 Worker mem-ping 1-per-1 sisa {len(fallback_list):,} SKU...")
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
                                _record_live_qty(f_it["sku"], q_val)
                                hit += 1
                            if hit % 10 == 0:
                                _maybe_push_progress(
                                    f"Tahap 2: 50 Worker ping 1-per-1 sisa SKU SUKO ({len(live_stock_results):,}/{total_skus:,} SKU)...",
                                    70,
                                    20,
                                    len(live_stock_results),
                                    total_skus,
                                )
                        return hit

                    with ThreadPoolExecutor(max_workers=workers) as ex:
                        list(ex.map(lambda p_arg: _worker_fb_shard(p_arg[0], p_arg[1]), enumerate(fb_shards)))

            pinged_skus = len(live_stock_results)
            if stop_flag.is_set():
                run_status = "PARTIAL_SERVER_OFFLINE"

            # Perbarui stok berubah ke Turso DB `Product` (delta-only)
            stock_db_updates: List[Tuple[int, str, str]] = []
            for p in products:
                sku = p["sku"]
                if sku in live_stock_results:
                    new_q = int(live_stock_results[sku])
                    if new_q != int(p["stok"]):
                        p["stok"] = new_q
                        stock_db_updates.append((new_q, now_iso, sku))
                        changed_skus += 1

            if stock_db_updates:
                saved_n = flush_stock_deltas_to_turso(stock_db_updates)
                print(f"💾 [TURSO DELTA WRITE] {saved_n:,} SKU SUKO berubah stok diperbarui di DB.")

            # Kelola siklus Base Data Mingguan
            has_existing_base = bool(existing_baseline.get("baseStockBySku"))
            if set_base or not has_existing_base:
                # Jika sebelumnya sudah ada perbandingan mingguan, arsipkan dulu sebelum reset base baru!
                if has_existing_base and int(existing_baseline.get("compareRunsCount") or 0) > 0:
                    prev_summary = storage_download_json(SUMMARY_STORAGE_PATH)
                    if isinstance(prev_summary, dict) and prev_summary.get("kpis"):
                        pk = prev_summary["kpis"]
                        weekly_archive.insert(0, {
                            "baseDateWib": pk.get("baseDateWib"),
                            "comparedDateWib": pk.get("dateWib"),
                            "baseCapturedAt": pk.get("baseCapturedAt"),
                            "lastComparedAt": pk.get("lastComparedAt"),
                            "totalBaseStock": pk.get("totalBaseStock", 0),
                            "totalCurrentStock": pk.get("totalCurrentStock", 0),
                            "weekOut": pk.get("weekOut", 0),
                            "weekIn": pk.get("weekIn", 0),
                            "divisions": prev_summary.get("divisions", []),
                        })
                        weekly_archive = weekly_archive[:12]
                        storage_upload(
                            WEEKLY_ARCHIVE_PATH,
                            json.dumps(weekly_archive, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
                            content_type="application/json",
                        )

                new_base_map = {p["sku"]: int(p["stok"]) for p in products}
                existing_baseline = {
                    "brandScope": "SUKO",
                    "baseDateWib": today_wib,
                    "baseCapturedAt": now_iso,
                    "lastComparedAt": None,
                    "compareRunsCount": 0,
                    "baseTotalSkus": len(new_base_map),
                    "baseTotalQty": sum(max(0, v) for v in new_base_map.values()),
                    "baseStockBySku": new_base_map,
                }
                print(
                    f"📌 [BASE DATA QTY DIKUNCI] Tanggal {today_wib} | "
                    f"{len(new_base_map):,} SKU SUKO | Total Base Qty: {existing_baseline['baseTotalQty']:,} pcs"
                )
            else:
                # Mode Perbandingan Mingguan: jaga baseStockBySku tetap terkunci, naikkan compareRunsCount
                base_map = existing_baseline.get("baseStockBySku") or {}
                for p in products:
                    if p["sku"] not in base_map:
                        base_map[p["sku"]] = int(p["stok"])
                existing_baseline["baseStockBySku"] = base_map
                existing_baseline["lastComparedAt"] = now_iso
                existing_baseline["compareRunsCount"] = int(existing_baseline.get("compareRunsCount") or 0) + 1

            storage_upload(
                BASELINE_STORAGE_PATH,
                json.dumps(existing_baseline, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
                content_type="application/json",
            )
    elif not existing_baseline.get("baseStockBySku"):
        # Jika rebuild_only tapi belum ada baseline sama sekali, seed dari DB
        now_iso = datetime.now(timezone.utc).isoformat()
        new_base_map = {p["sku"]: int(p["stok"]) for p in products}
        existing_baseline = {
            "brandScope": "SUKO",
            "baseDateWib": today_wib,
            "baseCapturedAt": now_iso,
            "lastComparedAt": None,
            "compareRunsCount": 0,
            "baseTotalSkus": len(new_base_map),
            "baseTotalQty": sum(max(0, v) for v in new_base_map.values()),
            "baseStockBySku": new_base_map,
        }

    elapsed_sec = round(time.time() - t0, 2)
    worker_shard_summary.sort(key=lambda x: x["workerId"])
    worker_telemetry = {
        "workersConfigured": workers,
        "sessionSlotsActive": session_slots_ready,
        "mode": mode,
        "setBase": set_base,
        "status": run_status,
        "totalTargetSkus": total_skus,
        "pingedSkus": pinged_skus,
        "coveragePct": round((pinged_skus / max(1, total_skus)) * 100, 1) if pinged_skus > 0 else 0.0,
        "changedSkus": changed_skus,
        "elapsedSec": elapsed_sec,
        "speedSkusPerSec": round(pinged_skus / max(0.1, elapsed_sec), 1) if pinged_skus > 0 else 0.0,
        "completedAt": datetime.now(timezone.utc).isoformat(),
        "shardsSample": worker_shard_summary[:10],
    }

    summary = build_weekly_summary_payload(
        products=products,
        db_analysis=db_analysis,
        baseline=existing_baseline,
        weekly_archive=weekly_archive,
        worker_telemetry=worker_telemetry,
    )

    summary_bytes = json.dumps(summary, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    storage_upload(SUMMARY_STORAGE_PATH, summary_bytes, content_type="application/json")
    print(f"📤 [STORAGE CDN] Unggah {SUMMARY_STORAGE_PATH} ({len(summary_bytes) / 1024:.1f} KB)")

    kpis = summary["kpis"]
    _publish_live_status({
        "status": "done",
        "mode": mode,
        "setBase": set_base,
        "workers": workers,
        "percent": 100,
        "checkedSkus": pinged_skus if not rebuild_only else total_skus,
        "totalSkus": total_skus,
        "changedSkus": changed_skus,
        "speedPerSec": worker_telemetry["speedSkusPerSec"],
        "stageLabel": (
            f"Base Data Qty SUKO dikunci ({kpis['totalBaseStock']:,} pcs di 5 divisi • {elapsed_sec:.1f}d). Siap dibandingkan Senin pagi!"
            if set_base
            else f"Selesai dalam {elapsed_sec:.1f}d • Keluar -{kpis['weekOut']:,} pcs / Masuk +{kpis['weekIn']:,} pcs sejak Base {kpis['baseDateWib']}"
        ),
        "startedAt": started_iso,
        "updatedAt": datetime.now(timezone.utc).isoformat(),
    })

    print("=" * 80)
    print(
        f"✅ SELESAI SUKO WEEKLY ENGINE ({elapsed_sec:.1f}s) | Status: {run_status} | "
        f"Ping: {pinged_skus:,}/{total_skus:,} SKU ({worker_telemetry['speedSkusPerSec']} SKU/s) | "
        f"Base Qty 5 Divisi: {kpis['totalBaseStock']:,} pcs | Keluar: -{kpis['weekOut']:,} pcs | Masuk: +{kpis['weekIn']:,} pcs"
    )
    print("=" * 80)
    return summary


def main() -> None:
    parser = argparse.ArgumentParser(description="50-Worker SUKO Weekly Stock Movement & Top 10 Engine")
    parser.add_argument("--workers", type=int, default=50, help="Jumlah worker paralel (default 50)")
    parser.add_argument("--mode", type=str, default="hybrid", choices=["hybrid", "per-sku"], help="Mode ping: hybrid atau per-sku")
    parser.add_argument("--set-base", action="store_true", help="Kunci hasil tarikan live sebagai Base Data Qty baru (mulai minggu baru dari 0)")
    parser.add_argument("--rebuild-only", action="store_true", help="Susun ulang summary JSON dari DB & baseline tanpa ping server")
    parser.add_argument("--minutes", type=int, default=25, help="Batas durasi maksimal dalam menit")
    args = parser.parse_args()

    run_stock_movement_engine(
        workers=args.workers,
        mode=args.mode,
        set_base=args.set_base,
        rebuild_only=args.rebuild_only,
        max_minutes=args.minutes,
    )


if __name__ == "__main__":
    main()
