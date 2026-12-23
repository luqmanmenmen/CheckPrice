"""
stock_movement_engine.py
=============================================================================
MESIN REKAP PERGERAKAN STOK MINGGUAN KHUSUS SUKO & TOP 10 (50 WORKER PARALEL)
Arsitektur: PYTHON (BACKEND) YANG MIKIR, VERCEL HANYA DISPLAY — HARDENED & SELF-HEALING.

Keunggulan & Proteksi Fundamental (v2 Hardened):
1. Multi-Session React 19 Login Pool + Auto-Heal Auth:
   - Login memakai protokol asli React 19 Multipart Server Action (`_1_*` sebelum `0`)
     dengan fallback JSON Array, sinkronisasi `secrets/storehub_action_hashes.json`,
     dan penyimpanan otomatis cookie segar `mso_session=` ke Turso Storage.
2. Klasifikasi Kanonik Per-Artikel & Pembersih Data Sampah (0% Artikel Terbelah):
   - Membuang 100% baris dummy (`SKU DUMMY`, `ITEM TIDAK DIGUNAKAN`, `DUMMY*`, dept non-SUKO).
   - Memisahkan Non-Apparel (Tumbler, Handuk, Tas, Topi, Kaos Kaki, Home Living, Toys)
     lebih dulu agar tidak pernah mencemari SUKO GO / Casual.
   - Mengonsolidasikan seluruh SKU dalam 1 artikel ke 1 divisi kanonik yang sama
     (0% artikel terbelah dua).
3. 3-Tahap Penelusuran + Auto-Heal Retry (Matrix -> Single SKU -> UPC Barcode Fallback):
   - Tahap 1: 50 Worker mem-ping matriks penuh seluruh artikel (`checkItemStock`).
   - Tahap 2: 50 Worker mem-ping 1-per-1 SKU orphan / sisa (`checkItemDetail` via SKU).
   - Tahap 3 (Self-Heal): Retry SKU yang gagal/kosong via jalur alternatif Barcode UPC
     (`["upc", barcode]`) & leading-zero SKU agar cakupan maksimal.
4. Triple-Redundancy Baseline & Minimum Coverage Gate (>= 75%):
   - Retry 3x saat membaca baseline + Shadow Backup (`stock-movement-baseline.backup.json`)
     + fallback rekonstruksi dari `summary.json` (anti-reset baseline saat jaringan kedip).
   - Menolak menimpa Base Data / Summary valid bila server toko offline atau coverage < 75%.
5. Akuntansi Stok 100% Balance + Deteksi New Arrival Tengah Minggu + Flag Pullback:
   - Rumus `Base Efektif + Masuk - Keluar == Live Efektif` selalu 100% seimbang
     (menangani stok minus POS secara presisi).
   - SKU New Arrival yang baru masuk setelah tanggal Base otomatis punya `baseStock = 0`
     sehingga terhitung penuh sebagai `Masuk (+weekIn)`.
   - Delta stok berubah langsung disinkronkan ke `Product` DAN `CatalogArticle`!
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
from collections import Counter, defaultdict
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

INVALID_ARTICLES = {
    "", "0", "00", "000", "-", "--", "PRODUK BARU", "N/A", "NONE", "NULL",
    "ITEM TIDAK DIGUNAKAN", "SUKO123",
}
DUMMY_ARTICLE_RE = re.compile(r"^DUMMY\d*$", re.I)
NON_SUKO_FOREIGN_DEPTS = {
    "NEVADA", "COLE", "CONNEXION", "LITTLE M", "ST YVES", "ST. YVES",
    "ZES", "ZES MEN", "ZES WOMEN", "ZES LADIES", "PHENOMENAL", "DETAILS",
    "T ZONE", "AERO", "SUPER T", "PIPI", "MAXMURAH",
}

NON_APPAREL_DEPTS = {
    "SUKO HOME LIVING",
    "SUKO TOYS",
    "SUKO ACCS",
    "SUKO BAG",
    "PROMO MERCHANDISE",
    "SUKO UNDERWEAR",
}
NON_APPAREL_ART_RE = re.compile(
    r"^A\d[A-Z0-9]|^SKTMBLR|^SKST\b|^S\dS\d{2,}|^SKS-?\d|^SKSW\d|^SSD-?\d|^SS0\d|^U\dU\d",
    re.I,
)
NON_APPAREL_DESC_RE = re.compile(
    r"\b(TUMBLER|TOWEL|HANDUK|PAYUNG|UMBRELLA|TOTE\s*BAG|SLING\s*BAG|SHOULDER\s*BAG|TAS\s+SERUT|TAS\s+BAHU|TAS\s+SELEMPANG|"
    r"BACKPACK|POUCH|WALLET|DOMPET|IKAT\s*PINGGANG|BELT|KACAMATA|SUNGLASSES|TOPI|TWILL\s*CAP|BUCKET\s*HAT|KAOS\s*KAKI|SOCKS?|"
    r"BANTAL|CUSHION|PLUSH|BONEKA|KEY\s*CHAIN|KEYCHAIN|GANTUNGAN|SANDAL|SANDALS|SLIPPER|SNEAKERS|SLIP\s*ON|BALLERINA|"
    r"FLIP\s*FLOPS|MULE\s+SANDALS|PIRING|PLATE\s+ONYX|PAKAIAN\s+DALAM|UNDERWEAR|BRIEF)\b",
    re.I,
)

# Pola kode artikel resmi SUKO per segmen (karakter ke-3 adalah gender: M=Men, L=Ladies, G=Girls, B=Boys, P/W di Sports=SUKO GO)
BOY_ART_RE = re.compile(r"^CBS\d|^[A-Z]\dB\d{2,}|^[A-Z]{2,4}SB\d", re.I)
GIRL_ART_RE = re.compile(r"^CGS\d|^[A-Z]\dG\d{2,}|^[A-Z]{2,4}SG\d", re.I)
MEN_ART_RE = re.compile(
    r"^[A-Z]\dMEN|^[A-Z]\dM[0-9A-Z]{2,}|^[A-Z]{2,4}SM\d|^CSM\d|^W\dWB\d|^SM\d",
    re.I,
)
LADIES_ART_RE = re.compile(
    r"^[A-Z]\d(?:LAD|LEN)|^[A-Z]\dL[0-9A-Z]{2,}|^[A-Z]{2,4}SL\d|^CSL\d|^SL\d|"
    r"^S[12]WT\d|^T[1-4]KT\d|^O[123]CR\d|^R\d[A-Z0-9]{2,}",
    re.I,
)

SUKO_GO_RE = re.compile(
    r"\b(SUKO\s*GO|SUKO\s*SPORTS?|SPECTRUM\s*SPORTS?|SPORTS?\s+SLIT|SPORTS?\s+SS|CLIMAFLEX|CLIMA\s*TECH|"
    r"DRI[\-\s]?FIT|ACTIVEWEAR|GYM|YOGA|RUNNING|TRAINING|ATHLETIC|WINDBREAKER)\b",
    re.I,
)
LADIES_DESC_RE = re.compile(
    r"\b(WANITA|LADIES|WOMEN|WOMAN|DRESS|GAUN|BLOUSE|BLUS|BLUES|ROK|SKIRT|SKORT|KULOT|CULOTTE|"
    r"TUNIC|TUNIK|KAMISOL|CAMISOLE|LEGGING|CROP\s*TOP|CROP\s+T-SHIRT|CROP\s+GRAPHIC|PEPLUM|EYELET|"
    r"BRA|CIPUT|HIJAB|ABAYA|GAMIS|AURORA|FRILL)\b",
    re.I,
)
MEN_DESC_RE = re.compile(r"\b(PRIA|MEN|MAN|KOKO|BOXER)\b", re.I)

SUMMARY_STORAGE_PATH = "analytics/stock-movement-summary.json"
BASELINE_STORAGE_PATH = "analytics/stock-movement-baseline.json"
BASELINE_BACKUP_PATH = "analytics/stock-movement-baseline.backup.json"
WEEKLY_ARCHIVE_PATH = "analytics/stock-movement-weekly-archive.json"
LIVE_STATUS_STORAGE_PATH = "logs/stock-movement-live.json"
SHARED_HASHES_PATH = "secrets/storehub_action_hashes.json"

# Ambang minimal cakupan ping agar diizinkan memperbarui Base Data / Summary
MIN_VALID_COVERAGE_PCT = 75.0


def _wib_now() -> datetime:
    return datetime.now(timezone(timedelta(hours=7)))


def _today_wib_str() -> str:
    return _wib_now().strftime("%Y-%m-%d")


def _clean_text(val: Any) -> str:
    return str(val or "").strip()


def _extract_primary_image_url(val: Any) -> Optional[str]:
    """Ekstrak 1 URL thumbnail utama yang bersih (menangani string JSON array multi-angle maupun URL tunggal)."""
    raw = _clean_text(val)
    if not raw or raw in ("[]", "null", "None", "-"):
        return None
    if raw.startswith("["):
        try:
            arr = json.loads(raw)
            if isinstance(arr, list):
                for u in arr:
                    cu = _clean_text(u)
                    if cu.startswith("http://") or cu.startswith("https://") or cu.startswith("/"):
                        return cu
        except Exception:
            m = re.search(r'https?://[^"\'\s,\]]+', raw)
            if m:
                return m.group(0)
        return None
    if raw.startswith("http://") or raw.startswith("https://") or raw.startswith("/"):
        return raw
    return None


_SENSITIVE_SOURCE_RE = re.compile(
    r"(storehub\.mdsretailing\.id|mdsretailing\.id|mds\s*bisa|mds\s*retailing|\bmds\b|storehub|matahari\.com|matahari|suko\.id|shopify|M223515|M223708)",
    re.I,
)


def _mask_sensitive_source(text: Any) -> str:
    raw = str(text or "").strip()
    if not raw:
        return ""
    return _SENSITIVE_SOURCE_RE.sub("luqman.org", raw)


def _sanitize_price(val: Any) -> float:
    try:
        n = float(val or 0)
    except Exception:
        return 0.0
    if n >= 1_000_000_000:
        n = round(n / 1_000_000)
    return max(0.0, n)


def is_ignored_suko_row(row: Dict[str, Any]) -> bool:
    """Saring 100% baris dummy POS, item tidak digunakan, dan produk non-SUKO yang salah label."""
    dept = _clean_text(row.get("dept")).upper()
    art = _clean_text(row.get("article")).upper()
    desc = _clean_text(row.get("description")).upper()

    if dept in NON_SUKO_FOREIGN_DEPTS:
        return True
    if "SKU DUMMY" in desc or "ITEM TIDAK DIGUNAKAN" in desc or desc.startswith("DUMMY "):
        return True
    if art in ("ITEM TIDAK DIGUNAKAN", "SUKO123") or DUMMY_ARTICLE_RE.match(art):
        return True
    return False


def classify_single_suko_row(row: Dict[str, Any]) -> str:
    """Klasifikasi level baris SKU khusus SUKO yang SANGAT VALID (sebelum konsolidasi kanonik per artikel)."""
    dept = _clean_text(row.get("dept")).upper()
    brand = _clean_text(row.get("brand")).upper()
    art = _clean_text(row.get("article")).upper()
    desc = _clean_text(row.get("description")).upper()
    size = _clean_text(row.get("size")).upper()

    # 1. Non-Apparel, Footwear (Sepatu/Sandal), Aksesoris, & Innerwear murni WAJIB disaring paling pertama!
    if dept in NON_APPAREL_DEPTS or NON_APPAREL_ART_RE.match(art) or NON_APPAREL_DESC_RE.search(desc):
        return "OTHER_SUKO"
    if dept in ("SUKO SLEEPWEAR",):
        return "OTHER_SUKO"

    # 2. Kids Boy & Kids Girl (dept eksplisit, kata kunci anak, atau kode artikel anak)
    is_kids_size = size in {
        "100", "110", "120", "130", "140", "150", "160",
        "4-5", "5-6", "6-7", "7-8", "8-9", "9-10", "10-11", "11-12", "12-13",
    }
    if "BOYS" in dept or "BOYS" in brand or "ANAK LAKI" in desc or BOY_ART_RE.match(art):
        return "KIDS_BOY"
    if "GIRLS" in dept or "GIRLS" in brand or "ANAK PEREMPUAN" in desc or GIRL_ART_RE.match(art):
        return "KIDS_GIRL"

    # 3. SUKO GO (Departemen resmi SUKO SPORTS MEN / LADIES atau lini aktif/Clima/Sports)
    if "SPORT" in dept or "GO" in dept.split() or SUKO_GO_RE.search(desc):
        return "SUKO_GO"

    # 4. Ladies Casual vs Men Casual:
    #    Prioritaskan: (a) Departemen eksplisit -> (b) Gender eksplisit di nama resmi katalog (WANITA vs PRIA)
    #    -> (c) Pola huruf ke-3 kode artikel resmi SUKO (*L* vs *M*)
    if "LADIES" in dept or "WOMEN" in dept or "LADIES" in brand:
        return "LADIES_CASUAL"
    if "MEN" in dept or "MEN" in brand:
        return "MEN_CASUAL"

    has_ladies_word = bool(LADIES_DESC_RE.search(desc))
    has_men_word = bool(MEN_DESC_RE.search(desc))
    if has_ladies_word and not has_men_word:
        return "LADIES_CASUAL"
    if has_men_word and not has_ladies_word:
        return "MEN_CASUAL"

    if LADIES_ART_RE.match(art):
        return "LADIES_CASUAL"
    if MEN_ART_RE.match(art):
        return "MEN_CASUAL"

    # Fallback ukuran anak bila masih belum tertangkap
    if is_kids_size:
        return "KIDS_GIRL" if ("FRILL" in desc or "RIBBON" in desc or "PUFF" in desc) else "KIDS_BOY"

    # Jika masih di SUKO CASUAL / WORKWEAR / APPAREL tanpa penanda gender wanita
    if dept in ("SUKO CASUAL", "SUKO WORKWEAR", "SUKO APPAREL"):
        return "MEN_CASUAL"

    return "OTHER_SUKO"


# ---------------------------------------------------------------------------
# MULTI-SESSION POOL (50 WORKER PARALEL + REACT 19 LOGIN + SELF-HEAL)
# ---------------------------------------------------------------------------
class MultiSessionStockClient:
    """Pool sesi login paralel (multi-tab) khusus akun role SUKO dengan React 19 Multipart Auth."""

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

        self._load_shared_hashes()

    def _load_shared_hashes(self) -> None:
        try:
            parsed = storage_download_json(SHARED_HASHES_PATH)
            if isinstance(parsed, dict):
                if re.fullmatch(r"[a-f0-9]{40,44}", str(parsed.get("login") or "")):
                    self.action_login = str(parsed["login"])
                if re.fullmatch(r"[a-f0-9]{40,44}", str(parsed.get("detail") or "")):
                    self.action_detail = str(parsed["detail"])
                if re.fullmatch(r"[a-f0-9]{40,44}", str(parsed.get("stock") or "")):
                    self.action_stock = str(parsed["stock"])
        except Exception:
            pass

    def _save_shared_hashes(self) -> None:
        try:
            existing = storage_download_json(SHARED_HASHES_PATH)
            payload = dict(existing) if isinstance(existing, dict) else {}
            payload.update({
                "login": self.action_login,
                "detail": self.action_detail,
                "stock": self.action_stock,
            })
            storage_upload(SHARED_HASHES_PATH, json.dumps(payload).encode("utf-8"), content_type="application/json")
        except Exception:
            pass

    def _persist_valid_cookie(self, cookie_str: str) -> None:
        if not cookie_str or "mso_session=" not in cookie_str:
            return
        try:
            storage_upload("secrets/mds_cookie.txt", cookie_str.encode("utf-8"), content_type="text/plain")
        except Exception:
            pass
        try:
            local_p = os.path.join(os.path.dirname(__file__), "..", ".mds_cookie")
            with open(local_p, "w", encoding="utf-8") as f:
                f.write(cookie_str)
        except Exception:
            pass

    def _headers_action(self, action_id: str, cookie: str, referer: Optional[str] = None) -> Dict[str, str]:
        return {
            "Accept": "text/x-component",
            "Content-Type": "text/plain;charset=UTF-8",
            "Cookie": cookie,
            "Next-Action": action_id,
            "Referer": referer or self.checker_url,
            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15",
            "Next-Router-State-Tree": "%5B%22%22%2C%7B%22children%22%3A%5B%22(app)%22%2C%7B%22children%22%3A%5B%22item-checker%22%2C%7B%22children%22%3A%5B%22__PAGE__%22%2C%7B%7D%2Cnull%2Cnull%2C0%5D%7D%2Cnull%2Cnull%2C0%5D%7D%2Cnull%2Cnull%2C4%5D%7D%2Cnull%2C%22refetch%22%2C24%5D",
        }

    def resolve_actions(self, cookie: str = "") -> None:
        with self._action_lock:
            if self._actions_resolved:
                return
            sess = self._sessions[0]
            changed = False
            try:
                r = sess.get(self.login_url, timeout=10)
                if r.status_code == 200:
                    scripts = list(dict.fromkeys(re.findall(r"/_next/static/chunks/[^\"'\\\s]+\.js", r.text)))
                    for ch in reversed(scripts):
                        try:
                            js = sess.get(f"{self.base_url}{ch}", timeout=8).text
                            m = re.search(r'createServerReference\)?\("([a-f0-9]{40,44})"[^)]{0,180}"login"', js)
                            if m:
                                self.action_login = m.group(1)
                                changed = True
                                break
                        except Exception:
                            continue
            except Exception:
                pass

            if cookie:
                try:
                    r2 = sess.get(self.checker_url, headers={"Cookie": cookie}, timeout=10)
                    if r2.status_code == 200:
                        scripts2 = list(dict.fromkeys(re.findall(r"/_next/static/chunks/[^\"'\\\s]+\.js", r2.text)))
                        got_d = False
                        got_s = False
                        for ch in reversed(scripts2):
                            try:
                                js = sess.get(f"{self.base_url}{ch}", timeout=8).text
                                md = re.search(r'createServerReference\)?\("([a-f0-9]{40,44})"[^)]{0,180}"checkItemDetail"', js)
                                ms = re.search(r'createServerReference\)?\("([a-f0-9]{40,44})"[^)]{0,180}"checkItemStock"', js)
                                if md:
                                    self.action_detail = md.group(1)
                                    got_d = True
                                    changed = True
                                if ms:
                                    self.action_stock = ms.group(1)
                                    got_s = True
                                    changed = True
                                if got_d and got_s:
                                    break
                            except Exception:
                                continue
                        if got_d or got_s:
                            self._actions_resolved = True
                except Exception:
                    pass

            if changed:
                self._save_shared_hashes()

    @staticmethod
    def _extract_cookie_string(res: requests.Response, sess: requests.Session) -> str:
        cookies_dict = {}
        try:
            cookies_dict.update(sess.cookies.get_dict())
        except Exception:
            pass
        try:
            cookies_dict.update(res.cookies.get_dict())
        except Exception:
            pass
        if cookies_dict and "mso_session" in cookies_dict:
            return "; ".join(f"{k}={v}" for k, v in cookies_dict.items())
        raw_sc = res.headers.get("set-cookie") or ""
        if "mso_session=" in raw_sc:
            parts = [
                p.split(";")[0].strip()
                for p in re.split(r",(?=\s*[A-Za-z0-9_-]+=)", raw_sc)
                if "=" in p.split(";")[0]
            ]
            joined = "; ".join(parts)
            if "mso_session=" in joined:
                return joined
            m = re.search(r"mso_session=[^;\s,]+", raw_sc)
            if m:
                return m.group(0)
        return ""

    def login_slot(self, slot_idx: int, save_to_storage: bool = False) -> str:
        """
        Auto-login per slot dengan Dual-Protocol Self-Heal:
        1. Jalur Utama: React 19 Multipart FormData (`_1_*` sebelum `0`).
        2. Jalur Cadangan: JSON Array payload (jika signature action berubah).
        """
        idx = slot_idx % self.session_slots
        with self._slot_locks[idx]:
            sess = self._sessions[idx]
            sess.cookies.clear()
            for attempt in range(2):
                # Jalur 1: React 19 Multipart FormData (teruji 100% di server kasir)
                try:
                    files = [
                        ("_1_next", (None, "/")),
                        ("_1_username", (None, self.username)),
                        ("_1_password", (None, self.password)),
                        ("_1_tz", (None, self.tz)),
                        ("0", (None, '[{},"$K1"]')),
                    ]
                    res = sess.post(
                        self.login_url,
                        headers={
                            "Accept": "text/x-component",
                            "Next-Action": self.action_login,
                            "Referer": self.login_url,
                            "Origin": self.base_url,
                            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15",
                        },
                        files=files,
                        allow_redirects=False,
                        timeout=14,
                    )
                    if res.status_code == 404 and attempt == 0:
                        self._actions_resolved = False
                        self.resolve_actions()
                        continue
                    cookie_str = self._extract_cookie_string(res, sess)
                    if cookie_str and "mso_session=" in cookie_str:
                        self._cookies[idx] = cookie_str
                        if save_to_storage:
                            self._persist_valid_cookie(cookie_str)
                        return cookie_str
                except Exception:
                    pass

                # Jalur 2 (Fallback): JSON Array payload
                try:
                    res2 = sess.post(
                        self.login_url,
                        headers={
                            "Accept": "text/x-component",
                            "Content-Type": "text/plain;charset=UTF-8",
                            "Next-Action": self.action_login,
                            "Referer": self.login_url,
                            "Origin": self.base_url,
                            "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15",
                        },
                        data=json.dumps([self.username, self.password, self.tz]),
                        allow_redirects=False,
                        timeout=12,
                    )
                    cookie_str2 = self._extract_cookie_string(res2, sess)
                    if cookie_str2 and "mso_session=" in cookie_str2:
                        self._cookies[idx] = cookie_str2
                        if save_to_storage:
                            self._persist_valid_cookie(cookie_str2)
                        return cookie_str2
                except Exception:
                    pass

                if attempt == 0:
                    self._actions_resolved = False
                    self.resolve_actions()
                    time.sleep(0.35)

            return self._cookies[idx]

    def init_pool(self, fallback_cookie: str = "") -> Tuple[int, str]:
        """Membuka pool sesi paralel sejati (fast-path hash tersimpan + self-heal scrape JS bila berubah)."""
        ready = 0
        auth_source = "FRESH_MULTI_LOGIN"
        with ThreadPoolExecutor(max_workers=self.session_slots) as ex:
            futs = {ex.submit(self.login_slot, i, i == 0): i for i in range(self.session_slots)}
            for fut in as_completed(futs):
                c = fut.result()
                if c and "mso_session=" in c:
                    ready += 1

        valid_cookies = [c for c in self._cookies if c and "mso_session=" in c]
        if valid_cookies and ready < self.session_slots:
            # Isi slot yang gagal transient dengan rotasi dari sesi segar yang berhasil
            for i in range(self.session_slots):
                if not self._cookies[i]:
                    self._cookies[i] = valid_cookies[i % len(valid_cookies)]
            ready = self.session_slots
        elif ready == 0 and fallback_cookie and "mso_session=" in fallback_cookie:
            for i in range(self.session_slots):
                self._cookies[i] = fallback_cookie
            ready = self.session_slots
            auth_source = "FALLBACK_SAVED_COOKIE"

        return ready, auth_source

    def probe_online(self, probe_skus: List[str]) -> Tuple[bool, str]:
        """Uji dengan hingga 3 SKU berbeda + Self-Heal Action Hash & Re-Login bila respons kosong/401."""
        last_state = "EMPTY"
        for p_sku in probe_skus[:3]:
            st, _ = self.query_stock_matrix(p_sku, slot_idx=0)
            if st == "ok":
                return True, "ONLINE"
            if st == "offline":
                return False, "OFFLINE"
            st2, _ = self.query_single_item("sku", p_sku, slot_idx=0)
            if st2 == "ok":
                return True, "ONLINE"
            if st2 == "offline":
                return False, "OFFLINE"
            if st == "unauthorized" or st2 == "unauthorized":
                last_state = "UNAUTHORIZED"

        # Self-Heal: Refresh hash Next-Action dari bundel JS terbaru & login ulang jika perlu
        first_c = next((c for c in self._cookies if c), "")
        if last_state == "UNAUTHORIZED" or not first_c:
            first_c = self.login_slot(0, save_to_storage=True)
        if first_c:
            self._actions_resolved = False
            self.resolve_actions(cookie=first_c)
            for i in range(self.session_slots):
                if not self._cookies[i] or last_state == "UNAUTHORIZED":
                    self._cookies[i] = first_c
            for p_sku in probe_skus[:2]:
                st3, _ = self.query_stock_matrix(p_sku, slot_idx=0)
                if st3 == "ok":
                    return True, "ONLINE_HEALED"
                if st3 == "offline":
                    return False, "OFFLINE"
                st4, _ = self.query_single_item("sku", p_sku, slot_idx=0)
                if st4 == "ok":
                    return True, "ONLINE_HEALED"
                if st4 == "offline":
                    return False, "OFFLINE"

        if last_state == "UNAUTHORIZED":
            return False, "UNAUTHORIZED"
        return True, "ONLINE_PROBE_READY"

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
                if attempt == 0:
                    time.sleep(0.2)
                    continue
                return ("transient_err", [])

            if res.status_code == 404 and attempt == 0:
                self._actions_resolved = False
                self.resolve_actions(cookie=cookie)
                continue

            redir = (res.headers.get("location") or res.headers.get("x-action-redirect") or "").lower()
            if res.status_code == 401 or "login" in redir:
                if attempt == 0:
                    cookie = self.login_slot(idx, save_to_storage=(idx == 0))
                    if cookie:
                        continue
                return ("unauthorized", [])

            if res.status_code != 200:
                return ("empty", [])

            text = res.text
            if "NEXT_REDIRECT" in text and "/login" in text:
                if attempt == 0:
                    cookie = self.login_slot(idx, save_to_storage=(idx == 0))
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
                            es = str(parsed["error"]).lower()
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

    def query_single_item(self, category: str, identifier: str, slot_idx: int = 0, expect_sku: str = "") -> Tuple[str, Optional[int]]:
        """Ping 1 item via 'sku' atau 'upc' (fallback barcode) dan ekstrak StockOnHand secara presisi."""
        idx = slot_idx % self.session_slots
        sess = self._sessions[idx]
        cookie = self._cookies[idx] or next((c for c in self._cookies if c), "")
        if not cookie:
            return ("unauthorized", None)

        clean_id = str(identifier).strip()
        target_sku = str(expect_sku or clean_id).strip()
        payload = json.dumps([category, clean_id])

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
                if attempt == 0:
                    time.sleep(0.2)
                    continue
                return ("transient_err", None)

            if res.status_code == 404 and attempt == 0:
                self._actions_resolved = False
                self.resolve_actions(cookie=cookie)
                continue

            redir = (res.headers.get("location") or res.headers.get("x-action-redirect") or "").lower()
            if res.status_code == 401 or "login" in redir:
                if attempt == 0:
                    cookie = self.login_slot(idx, save_to_storage=(idx == 0))
                    if cookie:
                        continue
                return ("unauthorized", None)

            if res.status_code != 200:
                return ("empty", None)

            text = res.text
            if "NEXT_REDIRECT" in text and "/login" in text:
                if attempt == 0:
                    cookie = self.login_slot(idx, save_to_storage=(idx == 0))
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
                            es = str(parsed["error"]).lower()
                            if "no route to host" in es or "tcp connection" in es:
                                return ("offline", None)
                            return ("empty", None)
                        data = parsed.get("result", {}).get("data")
                        items = data if isinstance(data, list) else ([data] if isinstance(data, dict) else [])
                        if not items:
                            continue
                        chosen = next(
                            (it for it in items if isinstance(it, dict) and str(it.get("SKU") or "").strip() == target_sku),
                            items[0] if isinstance(items[0], dict) else None,
                        )
                        if chosen and chosen.get("StockOnHand") is not None:
                            return ("ok", int(float(chosen.get("StockOnHand") or 0)))
                    except Exception:
                        continue
            return ("empty", None)
        return ("empty", None)

    def query_sku_with_self_heal(
        self,
        sku: str,
        barcode: str = "",
        alias_barcodes: Optional[List[str]] = None,
        slot_idx: int = 0,
    ) -> Tuple[str, Optional[int], bool]:
        """
        Jalur Utama + Jalan Alternatif (Self-Heal Per-SKU Tanpa Double-Request):
        1. Coba `["sku", sku]`
        2. Jika gagal/kosong & SKU 7-digit numerik, coba 8-digit leading-zero `["sku", "0" + sku]`
        3. Jika masih kosong & ada `barcode` / `BarcodeAlias` valid (>= 8 karakter), coba `["upc", bc]`!
        Mengembalikan `(status, qty, used_alt_heal)`.
        """
        st, q = self.query_single_item("sku", sku, slot_idx=slot_idx, expect_sku=sku)
        if st in ("ok", "offline"):
            return st, q, False
        if sku.isdigit() and len(sku) == 7:
            padded = f"0{sku}"
            st2, q2 = self.query_single_item("sku", padded, slot_idx=slot_idx, expect_sku=padded)
            if st2 in ("ok", "offline"):
                return st2, q2, (st2 == "ok")

        candidate_bcs: List[str] = []
        clean_bc = _clean_text(barcode)
        if len(clean_bc) >= 8 and clean_bc != sku:
            candidate_bcs.append(clean_bc)
        if alias_barcodes:
            for ab in alias_barcodes:
                cab = _clean_text(ab)
                if len(cab) >= 8 and cab != sku and cab not in candidate_bcs:
                    candidate_bcs.append(cab)

        for bc_try in candidate_bcs[:2]:
            st3, q3 = self.query_single_item("upc", bc_try, slot_idx=slot_idx, expect_sku=sku)
            if st3 in ("ok", "offline"):
                return st3, q3, (st3 == "ok")
        return st, q, False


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
# TURSO DB LOADER, CANONICAL DIVISION CONSOLIDATOR & SELF-HEAL BASELINE
# ---------------------------------------------------------------------------
def _publish_live_status(payload: Dict[str, Any]) -> None:
    try:
        safe_payload = dict(payload)
        if "stageLabel" in safe_payload:
            safe_payload["stageLabel"] = _mask_sensitive_source(safe_payload["stageLabel"])
        raw = json.dumps(safe_payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
        storage_upload(LIVE_STATUS_STORAGE_PATH, raw, content_type="application/json")
    except Exception:
        pass


def _compute_mds_sku8_local(sku7: str) -> str:
    if len(sku7) == 7 and sku7.isdigit():
        weights = [1, 2, 1, 2, 1, 2, 1]
        s = sum(int(sku7[idx]) * weights[idx] for idx in range(7))
        return f"{sku7}{(10 - (s % 10)) % 10}"
    return sku7


def _iso_to_wib_date(iso_str: Optional[str]) -> Optional[str]:
    raw = str(iso_str or "").strip()
    if not raw:
        return None
    try:
        if raw.endswith("Z"):
            raw = raw[:-1] + "+00:00"
        dt = datetime.fromisoformat(raw)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return (dt + timedelta(hours=7)).strftime("%Y-%m-%d")
    except Exception:
        if len(raw) >= 10 and re.match(r"^\d{4}-\d{2}-\d{2}$", raw[:10]):
            return raw[:10]
        return None


def _list_promo_session_folders_from_storage() -> List[Dict[str, Any]]:
    """
    Memindai seluruh folder `PROMO/<folder>` di Turso Storage dan mengekstrak
    rentang tanggal resmi dari nama berkas Excel di dalamnya.
    """
    from run_promo_sync import extract_folder_date_info

    conn = connect_turso(timeout=45)
    cur = conn.cursor()
    try:
        cur.execute(
            "SELECT path, updatedAt FROM \"StorageObject\" WHERE path LIKE 'PROMO/%' ORDER BY updatedAt DESC"
        )
        rows = cur.fetchall()
    finally:
        cur.close()
        conn.close()

    folders_map: Dict[str, Dict[str, Any]] = {}
    for p_raw, upd in rows:
        p = str(p_raw or "").strip()
        parts = p.split("/")
        if len(parts) < 3:
            continue
        fld = parts[1]
        fname = "/".join(parts[2:])
        if not fname.lower().endswith((".xlsx", ".xls", ".csv", ".xlsm", ".xlsb")):
            continue
        info = folders_map.get(fld)
        if not info:
            info = {
                "folder": fld,
                "isUpcoming": any(k in fld.upper() for k in ("UPCOMING", "DRAFT", "NEXT", "POP")),
                "files": [],
                "starts": [],
                "ends": [],
                "latestUpdated": str(upd or ""),
            }
            folders_map[fld] = info
        info["files"].append({"name": fname, "path": p})
        _, fs, fe = extract_folder_date_info(fname)
        if fs:
            info["starts"].append(fs)
        if fe:
            info["ends"].append(fe)

    result: List[Dict[str, Any]] = []
    for fld, info in folders_map.items():
        if not info["starts"] or not info["ends"]:
            _, fs, fe = extract_folder_date_info(fld)
            if fs and fe:
                info["starts"].append(fs)
                info["ends"].append(fe)
        if not info["starts"] or not info["ends"]:
            continue
        s_iso = min(info["starts"])
        e_iso = max(info["ends"])
        # Abaikan folder campuran dengan span tidak wajar (> 45 hari) kecuali promo 3 minggu (21 hari)
        try:
            span_days = (datetime.strptime(e_iso, "%Y-%m-%d") - datetime.strptime(s_iso, "%Y-%m-%d")).days
            if span_days > 45:
                continue
        except Exception:
            pass
        result.append({
            "folder": fld,
            "startDate": s_iso,
            "endDate": e_iso,
            "fileCount": len(info["files"]),
            "files": info["files"],
            "isUpcoming": info["isUpcoming"],
            "latestUpdated": info["latestUpdated"],
        })

    result.sort(
        key=lambda x: (
            0 if not x["isUpcoming"] else 1,
            -x["fileCount"],
            x["latestUpdated"],
        ),
        reverse=False,
    )
    return result


def _load_or_build_folder_promo_snapshot(
    folder_info: Dict[str, Any],
    sku_set: set,
    barcode_to_sku: Dict[str, str],
) -> Tuple[Dict[str, Dict[str, Any]], Dict[str, int]]:
    """
    Memuat snapshot Excel promo & harga normal dari folder `PROMO/<folder>` di Turso Storage.
    Hasil di-cache ke `analytics/excel-promo-snapshot-<folder>.json` supaya rebuild berikutnya <0.2s.
    """
    folder_name = folder_info["folder"]
    safe_fld = re.sub(r"[^A-Za-z0-9._-]+", "_", folder_name)
    snap_path = f"analytics/excel-promo-snapshot-{safe_fld}.json"

    cached = storage_download_json(snap_path)
    if (
        isinstance(cached, dict)
        and cached.get("folder") == folder_name
        and int(cached.get("fileCount") or 0) == int(folder_info.get("fileCount") or 0)
        and isinstance(cached.get("promoBySku"), dict)
    ):
        promo_map = cached["promoBySku"]
        normal_map = {str(k): int(v) for k, v in (cached.get("normalBySku") or {}).items() if int(v or 0) > 0}
        print(f"📑 [SNAPSHOT PROMO CACHE] {folder_name} ({cached.get('startDate')} s/d {cached.get('endDate')}): {len(promo_map):,} SKU promo, {len(normal_map):,} SKU normal.")
        return promo_map, normal_map

    from run_promo_sync import _load_parsed_rows_from_source, _normalize_iso_date

    promo_by_sku: Dict[str, Dict[str, Any]] = {}
    normal_by_sku: Dict[str, int] = {}
    f_start_def = folder_info.get("startDate")
    f_end_def = folder_info.get("endDate")

    print(f"📥 [PARSING ARSIP PROMO EXCEL] Membaca {len(folder_info['files'])} file dari PROMO/{folder_name} ({f_start_def} s/d {f_end_def})...")
    for fobj in folder_info["files"]:
        fname = fobj["name"]
        fpath = fobj["path"]
        try:
            parsed_rows = _load_parsed_rows_from_source(f"turso://{fpath}", fname)
        except Exception as err:
            print(f"  ⚠️ Lewati {fname}: {err}")
            continue

        for item in (parsed_rows or []):
            raw_sku = _clean_text(item.get("sku"))
            raw_bc = _clean_text(item.get("barcode"))
            cand_skus = []
            if raw_sku:
                if raw_sku in sku_set:
                    cand_skus.append(raw_sku)
                if len(raw_sku) == 7 and raw_sku.isdigit():
                    sku8 = _compute_mds_sku8_local(raw_sku)
                    if sku8 in sku_set:
                        cand_skus.append(sku8)
                if raw_sku in barcode_to_sku:
                    cand_skus.append(barcode_to_sku[raw_sku])
                if not cand_skus:
                    cand_skus.append(raw_sku)
            elif raw_bc and raw_bc in barcode_to_sku:
                cand_skus.append(barcode_to_sku[raw_bc])
            else:
                continue

            norm_p = _sanitize_price(item.get("harga_normal"))
            is_row_promo = bool(item.get("is_promo"))
            raw_promo_p = _sanitize_price(item.get("harga_promo")) if is_row_promo else 0
            eff_promo_p = raw_promo_p if (raw_promo_p > 0 and (norm_p <= 0 or raw_promo_p < norm_p)) else None

            def _is_norm_lbl(v: Any) -> bool:
                s = _clean_text(v).upper()
                return s in ("", "NORMAL", "NORMAL PRICE", "HARGA NORMAL", "REGULAR", "REGULAR PRICE", "-", "0", "0%")

            raw_dsk = None if (not is_row_promo or _is_norm_lbl(item.get("diskon"))) else _clean_text(item.get("diskon"))
            raw_typ = None if (not is_row_promo or _is_norm_lbl(item.get("tipe_diskon"))) else _clean_text(item.get("tipe_diskon"))
            raw_acr = None if (not is_row_promo or _is_norm_lbl(item.get("acara"))) else _clean_text(item.get("acara"))
            if is_row_promo and eff_promo_p and not raw_dsk:
                hp_fmt = f"Rp {eff_promo_p:,}".replace(",", ".")
                raw_dsk = f"SP {hp_fmt}"

            has_real_promo = bool(eff_promo_p or raw_dsk or raw_typ)
            f_dt = _normalize_iso_date(item.get("tgl_mulai")) or f_start_def
            t_dt = _normalize_iso_date(item.get("tgl_akhir")) or f_end_def

            for s_key in dict.fromkeys(cand_skus):
                if norm_p > 0:
                    normal_by_sku[s_key] = norm_p
                if has_real_promo:
                    promo_by_sku[s_key] = {
                        "article": _clean_text(item.get("article")).upper(),
                        "hargaNormal": norm_p,
                        "hargaPromo": eff_promo_p,
                        "diskon": raw_dsk,
                        "discountType": raw_typ,
                        "acara": raw_acr,
                        "fromDate": f_dt,
                        "toDate": t_dt,
                        "promoFileName": fname,
                    }
                else:
                    # Jika di sheet NORMAL PRICE file yg sama tanpa promo, hapus status promo jika ada
                    promo_by_sku.pop(s_key, None)

    snap_payload = {
        "folder": folder_name,
        "startDate": f_start_def,
        "endDate": f_end_def,
        "fileCount": len(folder_info["files"]),
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "promoBySku": promo_by_sku,
        "normalBySku": normal_by_sku,
    }
    try:
        storage_upload(
            snap_path,
            json.dumps(snap_payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
            content_type="application/json",
        )
    except Exception as save_err:
        print(f"⚠️ Gagal menyimpan cache snapshot promo {snap_path}: {save_err}")
    print(f"✅ [SNAPSHOT PROMO SIAP] {folder_name}: {len(promo_by_sku):,} SKU promo, {len(normal_by_sku):,} SKU normal.")
    return promo_by_sku, normal_by_sku


def load_suko_inventory_from_turso(
    promo_session: str = "auto",
    promo_ref_date_wib: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], Dict[str, Any]]:
    """
    Muat 100% khusus SKU SUKO valid dari Turso Cloud + BarcodeAlias + Lapisan `ExcelPromo` Sesuai Sesi Mingguan
    + Konsolidasi Divisi Kanonik Per-Artikel sehingga 1 artikel TIDAK PERNAH terbelah ke 2 divisi berbeda!

    Pemilihan Sesi Promo Excel (`promo_session`):
    - "prev"    : Pakai folder Excel promo minggu sebelumnya (< hari ini WIB) agar pas dengan penjualan minggu kemarin.
    - "current" : Pakai tabel `ExcelPromo` aktif hari ini WIB.
    - "auto"    : Jika `promo_ref_date_wib < hari ini WIB` (tarikan data minggu kemarin), otomatis ikuti sesi promo
                  minggu kemarin yang mencakup `promo_ref_date_wib`; jika sudah masuk tarikan minggu baru, ikuti `current`!
    """
    conn = connect_turso(timeout=60)
    cur = conn.cursor()
    alias_by_sku: Dict[str, List[str]] = defaultdict(list)
    excel_promo_by_sku: Dict[str, Dict[str, Any]] = {}
    excel_normal_by_sku: Dict[str, int] = {}
    today_wib = _today_wib_str()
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
        try:
            cur.execute(
                '''
                SELECT ba.sku, ba.barcode
                FROM "BarcodeAlias" ba
                INNER JOIN "Product" p ON p.sku = ba.sku
                WHERE UPPER(COALESCE(p.brand, '')) LIKE '%SUKO%'
                   OR UPPER(COALESCE(p.dept, '')) LIKE '%SUKO%'
                '''
            )
            for a_sku, a_bc in cur.fetchall():
                cs = _clean_text(a_sku)
                cb = _clean_text(a_bc)
                if cs and cb:
                    alias_by_sku[cs].append(cb)
        except Exception:
            pass
    finally:
        cur.close()
        conn.close()

    sku_set = set()
    barcode_to_sku: Dict[str, str] = {}
    for r in rows_raw:
        s = _clean_text(r[0])
        b = _clean_text(r[1])
        if s:
            sku_set.add(s)
        if s and b:
            barcode_to_sku[b] = s
        for ab in alias_by_sku.get(s, []):
            if ab and ab not in barcode_to_sku:
                barcode_to_sku[ab] = s

    # Tentukan daftar sesi promo dari folder PROMO/* di Storage untuk audit & pemilihan sesi historis
    try:
        promo_folders = _list_promo_session_folders_from_storage()
    except Exception as pf_err:
        print(f"⚠️ Gagal memindai folder PROMO di Storage: {pf_err}")
        promo_folders = []

    session_mode_req = str(promo_session or "auto").strip().lower()
    ref_date = str(promo_ref_date_wib or "").strip()[:10] or today_wib

    selected_folder_info: Optional[Dict[str, Any]] = None
    resolved_session_mode = "CURRENT_WEEK"
    resolved_session_source_folder: Optional[str] = None

    def _pick_folder_for_date(target_dt: str, prefer_past_only: bool = False) -> Optional[Dict[str, Any]]:
        matches = [
            f for f in promo_folders
            if f["startDate"] <= target_dt <= f["endDate"]
            and (not prefer_past_only or f["endDate"] < today_wib)
        ]
        if matches:
            matches.sort(key=lambda x: (1 if x["isUpcoming"] else 0, -x["fileCount"], x["endDate"]))
            return matches[0]
        if prefer_past_only:
            past_only = [f for f in promo_folders if f["endDate"] < today_wib]
            if past_only:
                past_only.sort(key=lambda x: (x["endDate"], x["fileCount"]), reverse=True)
                return past_only[0]
        return None

    if session_mode_req == "prev":
        selected_folder_info = _pick_folder_for_date(ref_date, prefer_past_only=True)
        if not selected_folder_info:
            prev_day = (datetime.strptime(today_wib, "%Y-%m-%d") - timedelta(days=7)).strftime("%Y-%m-%d")
            selected_folder_info = _pick_folder_for_date(prev_day, prefer_past_only=True)
    elif session_mode_req == "auto" and ref_date < today_wib:
        selected_folder_info = _pick_folder_for_date(ref_date, prefer_past_only=False)

    if selected_folder_info:
        resolved_session_mode = "PREVIOUS_WEEK" if selected_folder_info["endDate"] < today_wib else "HISTORICAL_WEEK"
        resolved_session_source_folder = f"PROMO/{selected_folder_info['folder']}"
        excel_promo_by_sku, excel_normal_by_sku = _load_or_build_folder_promo_snapshot(
            selected_folder_info,
            sku_set=sku_set,
            barcode_to_sku=barcode_to_sku,
        )
    else:
        # Mode CURRENT_WEEK: baca lapisan ExcelPromo aktif hari ini dari Turso SQLite
        conn_ep = connect_turso(timeout=45)
        cur_ep = conn_ep.cursor()
        try:
            cur_ep.execute(
                '''
                SELECT sku, article, hargaNormal, hargaPromo, diskon, discountType,
                       acara, fromDate, toDate, promoFileName
                FROM ExcelPromo
                WHERE (toDate IS NULL OR toDate = '' OR substr(toDate, 1, 10) >= ?)
                  AND (fromDate IS NULL OR fromDate = '' OR substr(fromDate, 1, 10) <= ?)
                ''',
                (today_wib, today_wib),
            )
            for er in cur_ep.fetchall():
                esku = _clean_text(er[0])
                if not esku:
                    continue
                e_norm = _sanitize_price(er[2])
                e_promo_raw = _sanitize_price(er[3]) if er[3] is not None else 0
                e_promo = e_promo_raw if (e_promo_raw > 0 and (e_norm <= 0 or e_promo_raw < e_norm)) else None
                e_diskon = _clean_text(er[4]) or None
                e_dtype = _clean_text(er[5]) or None
                if e_norm > 0:
                    excel_normal_by_sku[esku] = e_norm
                if not e_promo and not e_diskon and not e_dtype:
                    continue
                excel_promo_by_sku[esku] = {
                    "article": _clean_text(er[1]).upper(),
                    "hargaNormal": e_norm,
                    "hargaPromo": e_promo,
                    "diskon": e_diskon,
                    "discountType": e_dtype,
                    "acara": _clean_text(er[6]) or None,
                    "fromDate": _clean_text(er[7])[:10] or None,
                    "toDate": _clean_text(er[8])[:10] or None,
                    "promoFileName": _clean_text(er[9]) or None,
                }
        except Exception as ep_err:
            print(f"ℹ️ Tabel ExcelPromo tidak tersedia/kosong ({ep_err}), fallback ke kolom Product.")
        finally:
            cur_ep.close()
            conn_ep.close()

    use_excel_truth = len(excel_promo_by_sku) > 0
    if selected_folder_info:
        excel_period_label = f"{selected_folder_info['startDate']} s/d {selected_folder_info['endDate']}"
    else:
        excel_from_dates = [v["fromDate"] for v in excel_promo_by_sku.values() if v.get("fromDate")]
        excel_to_dates = [v["toDate"] for v in excel_promo_by_sku.values() if v.get("toDate")]
        excel_period_label = (
            f"{min(excel_from_dates)} s/d {max(excel_to_dates)}"
            if (excel_from_dates and excel_to_dates)
            else None
        )

    raw_items: List[Dict[str, Any]] = []
    ignored_junk_count = 0
    article_votes: Dict[str, Counter] = defaultdict(Counter)

    for r in rows_raw:
        sku = _clean_text(r[0])
        if not sku:
            continue
        art_raw = _clean_text(r[2]).upper()
        art = art_raw if art_raw not in INVALID_ARTICLES else ""
        base_normal = excel_normal_by_sku.get(sku) or _sanitize_price(r[9])
        ep = excel_promo_by_sku.get(sku)
        if use_excel_truth:
            if ep:
                eff_normal = ep["hargaNormal"] or base_normal
                eff_promo = ep["hargaPromo"]
                eff_diskon = ep["diskon"]
                eff_dtype = ep["discountType"]
                eff_acara = ep["acara"]
                eff_to_date = ep["toDate"]
                eff_is_promo = True
                eff_promo_src = "EXCEL_PROMO"
            else:
                eff_normal = base_normal
                eff_promo = None
                eff_diskon = None
                eff_dtype = None
                eff_acara = None
                eff_to_date = None
                eff_is_promo = False
                eff_promo_src = "EXCEL_NORMAL"
        else:
            eff_normal = base_normal
            raw_hp = _sanitize_price(r[10]) if r[10] is not None else 0
            eff_promo = raw_hp if (raw_hp > 0 and (eff_normal <= 0 or raw_hp < eff_normal)) else None
            eff_diskon = _clean_text(r[11]) or None
            eff_dtype = _clean_text(r[12]) or None
            eff_acara = _clean_text(r[13]) or None
            eff_to_date = _clean_text(r[14]) or None
            d_low = str(eff_diskon or "").strip().lower()
            eff_is_promo = bool(
                eff_promo or (d_low and d_low not in ("-", "0", "0%", "normal", "none", "null", "n/a"))
            )
            eff_promo_src = "SERVER_PRODUCT"

        item = {
            "sku": sku,
            "barcode": _clean_text(r[1]),
            "aliasBarcodes": alias_by_sku.get(sku, []),
            "article": art,
            "description": _clean_text(r[3]),
            "brand": _clean_text(r[4]) or "SUKO",
            "dept": _clean_text(r[5]) or "SUKO CASUAL",
            "color": _clean_text(r[6]),
            "size": _clean_text(r[7]),
            "stok": int(r[8] or 0),
            "hargaNormal": eff_normal,
            "hargaPromo": eff_promo,
            "diskon": eff_diskon,
            "discountType": eff_dtype,
            "acara": eff_acara,
            "toDate": eff_to_date,
            "isPromo": eff_is_promo,
            "promoSource": eff_promo_src,
            "imageUrl": _extract_primary_image_url(r[15]),
            "updatedAt": _clean_text(r[16]) or None,
        }
        if is_ignored_suko_row(item):
            ignored_junk_count += 1
            continue

        initial_div = classify_single_suko_row(item)
        item["_initialDiv"] = initial_div
        raw_items.append(item)
        if art:
            # Beri bobot lebih tinggi pada 5 divisi utama dibanding fallback OTHER_SUKO
            weight = 3 if initial_div != "OTHER_SUKO" else 1
            article_votes[art][initial_div] += weight

    # Tentukan divisi kanonik tunggal untuk setiap artikel
    canonical_art_div: Dict[str, str] = {}
    for art_code, votes in article_votes.items():
        canonical_art_div[art_code] = votes.most_common(1)[0][0]

    products: List[Dict[str, Any]] = []
    article_set = set()
    div_skus: Dict[str, int] = defaultdict(int)
    div_arts: Dict[str, set] = defaultdict(set)

    for item in raw_items:
        art = item["article"]
        final_div = canonical_art_div.get(art, item["_initialDiv"]) if art else item["_initialDiv"]
        item.pop("_initialDiv", None)
        item["division"] = final_div
        item["divisionLabel"] = DIVISION_LABELS.get(final_div, "SUKO Lainnya")
        products.append(item)

        key_art = art or item["sku"]
        article_set.add(key_art)
        div_skus[final_div] += 1
        div_arts[final_div].add(key_art)

    excel_matched_suko_skus = sum(1 for p in products if p.get("promoSource") == "EXCEL_PROMO")
    available_sessions = []
    seen_periods = set()
    for pf in promo_folders:
        if pf["fileCount"] < 3:
            continue
        pkey = f"{pf['startDate']}__{pf['endDate']}"
        if pkey in seen_periods:
            continue
        seen_periods.add(pkey)
        available_sessions.append({
            "folder": pf["folder"],
            "startDate": pf["startDate"],
            "endDate": pf["endDate"],
            "fileCount": pf["fileCount"],
            "isCurrent": pf["startDate"] <= today_wib <= pf["endDate"],
            "isSelected": bool(
                (resolved_session_source_folder == f"PROMO/{pf['folder']}")
                or (not resolved_session_source_folder and pf["startDate"] <= today_wib <= pf["endDate"])
            ),
        })

    db_analysis = {
        "brandScope": "SUKO_ONLY",
        "promoClassificationSource": "EXCEL_PROMO" if use_excel_truth else "SERVER_PRODUCT",
        "promoSessionMode": resolved_session_mode,
        "promoSessionRequested": session_mode_req,
        "promoReferenceDateWib": ref_date,
        "promoSourceFolder": resolved_session_source_folder,
        "availablePromoSessions": available_sessions[:6],
        "excelPromoActiveSkus": len(excel_promo_by_sku),
        "excelPromoMatchedSukoSkus": excel_matched_suko_skus,
        "excelPromoPeriod": excel_period_label,
        "ignoredDummySkus": ignored_junk_count,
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


def load_baseline_with_self_heal() -> Tuple[Dict[str, Any], str]:
    """
    Triple-Redundancy Baseline Loader (Anti-Hilang & Anti-Reset Saat Jaringan Kedip):
    1. Coba baca `analytics/stock-movement-baseline.json` (3x retry backoff).
    2. Jika kosong/korup, Self-Heal dari `analytics/stock-movement-baseline.backup.json`.
    3. Jika masih kosong, Self-Heal rekonstruksi dari `analytics/stock-movement-summary.json`.
    """
    for attempt in range(3):
        try:
            data = storage_download_json(BASELINE_STORAGE_PATH)
            if isinstance(data, dict) and isinstance(data.get("baseStockBySku"), dict) and len(data["baseStockBySku"]) > 0:
                return data, "PRIMARY"
            if data == {} or data is None:
                break
        except Exception:
            time.sleep(0.6 * (attempt + 1))

    # Lapis 2: Self-Heal dari Shadow Backup
    try:
        backup = storage_download_json(BASELINE_BACKUP_PATH)
        if isinstance(backup, dict) and isinstance(backup.get("baseStockBySku"), dict) and len(backup["baseStockBySku"]) > 0:
            print("🛠️ [SELF-HEAL BASELINE] Memulihkan Base Data dari shadow backup!")
            storage_upload(
                BASELINE_STORAGE_PATH,
                json.dumps(backup, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
                content_type="application/json",
            )
            return backup, "HEALED_FROM_BACKUP"
    except Exception:
        pass

    # Lapis 3: Self-Heal rekonstruksi dari summary terakhir jika ada
    try:
        prev_sum = storage_download_json(SUMMARY_STORAGE_PATH)
        if isinstance(prev_sum, dict) and isinstance(prev_sum.get("skuMovements"), list) and prev_sum.get("kpis"):
            sk_map = {}
            for row in prev_sum["skuMovements"]:
                if isinstance(row, dict) and row.get("sku") and row.get("baseStock") is not None:
                    sk_map[str(row["sku"])] = int(row["baseStock"])
            if len(sk_map) >= 100:
                pk = prev_sum["kpis"]
                recovered = {
                    "brandScope": "SUKO",
                    "baseDateWib": pk.get("baseDateWib") or _today_wib_str(),
                    "baseCapturedAt": pk.get("baseCapturedAt") or datetime.now(timezone.utc).isoformat(),
                    "lastComparedAt": pk.get("lastComparedAt"),
                    "compareRunsCount": int(pk.get("compareRunsCount") or 0),
                    "baseTotalSkus": len(sk_map),
                    "baseTotalQty": sum(max(0, v) for v in sk_map.values()),
                    "baseStockBySku": sk_map,
                }
                print(f"🛠️ [SELF-HEAL BASELINE] Merekonstruksi {len(sk_map):,} SKU Base Data dari summary terakhir!")
                return recovered, "HEALED_FROM_SUMMARY"
    except Exception:
        pass

    return {}, "NONE"


def save_baseline_with_backup(baseline: Dict[str, Any], update_shadow_backup: bool = False) -> None:
    raw = json.dumps(baseline, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    storage_upload(BASELINE_STORAGE_PATH, raw, content_type="application/json")
    if update_shadow_backup:
        storage_upload(BASELINE_BACKUP_PATH, raw, content_type="application/json")


def flush_stock_and_catalog_deltas_to_turso(
    stock_updates: List[Tuple[int, str, str]],
    changed_articles_totals: Dict[str, Tuple[int, str]],
) -> Tuple[int, int]:
    """
    Delta-Only Write ke Turso DB:
    1. Perbarui `Product.stok` untuk SKU yang berubah.
    2. Sinkronkan juga `CatalogArticle.articleTotalStok` untuk artikel SUKO yang berubah
       agar tampilan stok di Katalog Price Checker depan ikut 100% akurat seketika!
    """
    if not stock_updates:
        return 0, 0
    saved_skus = 0
    saved_arts = 0
    conn = connect_turso(timeout=60)
    try:
        for i in range(0, len(stock_updates), 400):
            chunk = stock_updates[i : i + 400]
            stmts = [
                ('UPDATE "Product" SET stok = ?, "updatedAt" = ? WHERE sku = ?', (q, upd, sku))
                for q, upd, sku in chunk
            ]
            conn.execute_batch(stmts, transactional=True)
            saved_skus += len(chunk)

        if changed_articles_totals:
            art_items = list(changed_articles_totals.items())
            for i in range(0, len(art_items), 300):
                chunk_a = art_items[i : i + 300]
                stmts_a = [
                    (
                        'UPDATE "CatalogArticle" SET "articleTotalStok" = ?, "updatedAt" = ? WHERE article = ? AND "brandGroup" = \'SUKO\'',
                        (tot_q, upd_ts, art_code),
                    )
                    for art_code, (tot_q, upd_ts) in chunk_a
                ]
                conn.execute_batch(stmts_a, transactional=True)
                saved_arts += len(chunk_a)
    finally:
        conn.close()
    return saved_skus, saved_arts


# ---------------------------------------------------------------------------
# SUMMARY BUILDER: AKUNTANSI STOK 100% BALANCE + NEW ARRIVAL + BULK PULLBACK
# ---------------------------------------------------------------------------
def build_weekly_summary_payload(
    products: List[Dict[str, Any]],
    db_analysis: Dict[str, Any],
    baseline: Dict[str, Any],
    weekly_archive: List[Dict[str, Any]],
    worker_telemetry: Dict[str, Any],
) -> Dict[str, Any]:
    """
    Menghitung pergerakan stok murni mingguan khusus SUKO:
    - Rumus `baseStock + weekIn - weekOut == currentStock` DIJAMIN 100% BALANCE!
    - SKU New Arrival tengah minggu (tidak ada di baseStockBySku) otomatis `baseStock = 0`
      sehingga stok barunya terhitung penuh sebagai `weekIn`!
    - Menyertakan seluruh SKU 5 divisi secara kompak agar filter Habis/Kritis/Pencarian 100% lengkap!
    """
    today_wib = _today_wib_str()
    base_stock_map: Dict[str, int] = baseline.get("baseStockBySku") or {}
    has_locked_base = len(base_stock_map) > 0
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
        raw_cur = int(p["stok"])
        is_new_midweek_sku = has_locked_base and (sku not in base_stock_map) and not is_base_stage
        raw_base = 0 if is_new_midweek_sku else int(base_stock_map.get(sku, raw_cur))

        # Akuntansi stok efektif non-negatif agar 100% balance & stok minus POS tetap terhitung terjual
        eff_base = max(0, raw_base)
        eff_cur = max(0, raw_cur)

        if is_base_stage:
            week_out = 0
            week_in = 0
        else:
            eff_diff = eff_cur - eff_base
            week_out = -eff_diff if eff_diff < 0 else 0
            week_in = eff_diff if eff_diff > 0 else 0

        clean_name = p["description"].split(":")[0].strip() or p["description"]
        sku_is_promo = bool(p.get("isPromo"))
        sku_norm_p = int(round(float(p.get("hargaNormal") or 0)))
        sku_promo_p = int(round(float(p.get("hargaPromo") or 0))) if sku_is_promo else 0
        sku_eff_price = sku_promo_p if (sku_is_promo and 0 < sku_promo_p < sku_norm_p or (sku_is_promo and sku_promo_p > 0 and sku_norm_p <= 0)) else sku_norm_p
        sku_base_amt = eff_base * sku_eff_price
        sku_cur_amt = eff_cur * sku_eff_price
        sku_out_amt = week_out * sku_eff_price
        sku_in_amt = week_in * sku_eff_price

        if div in target_div_set:
            sku_entry: Dict[str, Any] = {
                "sku": sku,
                "barcode": p.get("barcode") or "",
                "article": art,
                "division": div,
                "color": p["color"] or "-",
                "size": p["size"] or "-",
                "baseStock": eff_base,
                "currentStock": eff_cur,
                "weekOut": week_out,
                "weekIn": week_in,
                "hargaNormal": p["hargaNormal"],
                "effectivePrice": sku_eff_price,
                "baseStockAmount": sku_base_amt,
                "currentStockAmount": sku_cur_amt,
                "weekOutAmount": sku_out_amt,
                "weekInAmount": sku_in_amt,
                "isPromo": sku_is_promo,
            }
            if sku_is_promo:
                if p.get("hargaPromo"):
                    sku_entry["hargaPromo"] = p["hargaPromo"]
                if p.get("diskon"):
                    sku_entry["diskon"] = p["diskon"]
            if raw_cur < 0:
                sku_entry["rawCurrentStock"] = raw_cur
            if is_new_midweek_sku:
                sku_entry["isNewArrival"] = True
            sku_movements_detail.append(sku_entry)

        a_key = f"{div}::{art}"
        agg = articles_agg.get(a_key)
        if not agg:
            agg = {
                "article": art,
                "repSku": sku,
                "repBarcode": p.get("barcode") or "",
                "description": clean_name,
                "division": div,
                "divisionLabel": p["divisionLabel"],
                "dept": p["dept"],
                "imageUrl": p["imageUrl"],
                "hargaNormal": p["hargaNormal"],
                "hargaPromo": p["hargaPromo"] if p.get("isPromo") else None,
                "diskon": p["diskon"] if p.get("isPromo") else None,
                "promoVariantCount": 0,
                "normalVariantCount": 0,
                "variantCount": 0,
                "zeroVariantCount": 0,
                "minusVariantCount": 0,
                "newArrivalVariantCount": 0,
                "colors": set(),
                "sizes": set(),
                "baseStock": 0,
                "currentStock": 0,
                "weekOut": 0,
                "weekIn": 0,
                "baseStockAmount": 0,
                "currentStockAmount": 0,
                "weekOutAmount": 0,
                "weekInAmount": 0,
                "movedVariantCount": 0,
            }
            articles_agg[a_key] = agg

        agg["variantCount"] += 1
        if eff_cur == 0:
            agg["zeroVariantCount"] += 1
        if raw_cur < 0:
            agg["minusVariantCount"] += 1
        if is_new_midweek_sku:
            agg["newArrivalVariantCount"] += 1
        if p["color"]:
            agg["colors"].add(p["color"])
        if p["size"]:
            agg["sizes"].add(p["size"])
        if not agg["imageUrl"] and p["imageUrl"]:
            agg["imageUrl"] = p["imageUrl"]
        if not agg.get("repBarcode") and p.get("barcode"):
            agg["repBarcode"] = p["barcode"]
        if p.get("isPromo"):
            agg["promoVariantCount"] += 1
            if p["hargaPromo"] and (not agg["hargaPromo"] or p["hargaPromo"] < agg["hargaPromo"]):
                agg["hargaPromo"] = p["hargaPromo"]
                agg["diskon"] = p["diskon"]
            elif not agg["diskon"] and p.get("diskon"):
                agg["diskon"] = p["diskon"]
        else:
            agg["normalVariantCount"] += 1
        if p["hargaNormal"] > 0 and agg["hargaNormal"] <= 0:
            agg["hargaNormal"] = p["hargaNormal"]

        agg["baseStock"] += eff_base
        agg["currentStock"] += eff_cur
        agg["weekOut"] += week_out
        agg["weekIn"] += week_in
        agg["baseStockAmount"] += sku_base_amt
        agg["currentStockAmount"] += sku_cur_amt
        agg["weekOutAmount"] += sku_out_amt
        agg["weekInAmount"] += sku_in_amt
        if week_out > 0 or week_in > 0:
            agg["movedVariantCount"] += 1

    final_articles: List[Dict[str, Any]] = []
    for agg in articles_agg.values():
        # Net perubahan artikel + deteksi indikasi pullback/retur gudang besar
        art_net = agg["currentStock"] - agg["baseStock"]
        zero_ratio = agg["zeroVariantCount"] / max(1, agg["variantCount"])
        is_bulk_pullback = bool(
            not is_base_stage
            and agg["baseStock"] >= 45
            and agg["weekOut"] >= 45
            and agg["currentStock"] <= 2
            and zero_ratio >= 0.85
        )
        final_articles.append({
            "article": agg["article"],
            "sku": agg["repSku"],
            "barcode": agg.get("repBarcode") or "",
            "description": agg["description"],
            "division": agg["division"],
            "divisionLabel": agg["divisionLabel"],
            "dept": agg["dept"],
            "imageUrl": agg["imageUrl"],
            "hargaNormal": agg["hargaNormal"],
            "hargaPromo": agg["hargaPromo"],
            "diskon": agg["diskon"],
            "promoVariantCount": agg["promoVariantCount"],
            "normalVariantCount": agg["normalVariantCount"],
            "variantCount": agg["variantCount"],
            "minusVariantCount": agg["minusVariantCount"],
            "isNewArrival": agg["newArrivalVariantCount"] > 0,
            "isBulkPullback": is_bulk_pullback,
            "colors": sorted(agg["colors"])[:12],
            "sizes": sorted(agg["sizes"])[:12],
            "baseStock": agg["baseStock"],
            "currentStock": agg["currentStock"],
            "weekOut": agg["weekOut"],
            "weekIn": agg["weekIn"],
            "baseStockAmount": agg["baseStockAmount"],
            "currentStockAmount": agg["currentStockAmount"],
            "weekOutAmount": agg["weekOutAmount"],
            "weekInAmount": agg["weekInAmount"],
            "effectivePrice": (
                int(agg["hargaPromo"])
                if (agg["hargaPromo"] and (agg["hargaNormal"] <= 0 or agg["hargaPromo"] < agg["hargaNormal"]))
                else int(agg["hargaNormal"] or 0)
            ),
            "netChange": art_net,
            "movedVariantCount": agg["movedVariantCount"],
        })

    def _make_top10(art_list: List[Dict[str, Any]], metric: str = "qty") -> Dict[str, List[Dict[str, Any]]]:
        def _rank(items: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
            return [{"rank": idx + 1, **it} for idx, it in enumerate(items[:10])]

        use_amount = (metric == "amount")

        # Utamakan penjualan organik di Top 10 Keluar (item yang terindikasi bulk pullback gudang ditaruh setelah organik)
        moving_out = [a for a in art_list if a["weekOut"] > 0]
        moving_out.sort(
            key=lambda a: (
                (
                    1 if a.get("isBulkPullback") else 0,
                    -int(a.get("weekOutAmount") or 0),
                    -a["weekOut"],
                    -int(a.get("currentStockAmount") or 0),
                    a["article"],
                )
                if use_amount
                else (
                    1 if a.get("isBulkPullback") else 0,
                    -a["weekOut"],
                    -a["movedVariantCount"],
                    -a["currentStock"],
                    a["article"],
                )
            )
        )

        moving_in = [a for a in art_list if a["weekIn"] > 0]
        moving_in.sort(
            key=lambda a: (
                (-int(a.get("weekInAmount") or 0), -a["weekIn"], -int(a.get("currentStockAmount") or 0), a["article"])
                if use_amount
                else (-a["weekIn"], -a["currentStock"], a["article"])
            )
        )

        critical = [a for a in art_list if 1 <= a["currentStock"] <= 10]
        critical.sort(
            key=lambda a: (
                (-int(a.get("weekOutAmount") or 0), -int(a.get("currentStockAmount") or 0), a["currentStock"], -a["weekOut"], a["article"])
                if use_amount
                else (-a["weekOut"], a["currentStock"], -a["variantCount"], a["article"])
            )
        )

        highest = [a for a in art_list if a["currentStock"] > 0]
        highest.sort(
            key=lambda a: (
                (-int(a.get("currentStockAmount") or 0), -int(a.get("weekOutAmount") or 0), -a["currentStock"], a["article"])
                if use_amount
                else (-a["currentStock"], -a["weekOut"], a["article"])
            )
        )

        return {
            "top10Out": _rank(moving_out),
            "top10In": _rank(moving_in),
            "top10Critical": _rank(critical),
            "top10HighestStock": _rank(highest),
        }

    def _is_promo_article(art: Dict[str, Any]) -> bool:
        if int(art.get("promoVariantCount") or 0) > 0:
            return True
        hp = int(art.get("hargaPromo") or 0)
        hn = int(art.get("hargaNormal") or 0)
        if hp > 0 and (hn <= 0 or hp < hn):
            return True
        dsk = str(art.get("diskon") or "").strip().lower()
        if dsk and dsk not in ("-", "0", "0%", "normal", "none", "null", "n/a"):
            return True
        return False

    for a in final_articles:
        a["isPromo"] = _is_promo_article(a)

    five_div_articles = [a for a in final_articles if a["division"] in target_div_set]
    division_summaries: List[Dict[str, Any]] = []
    top10_by_division: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    top10_normal_by_division: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    top10_promo_by_division: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    top10_by_division_amount: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    top10_normal_by_division_amount: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}
    top10_promo_by_division_amount: Dict[str, Dict[str, List[Dict[str, Any]]]] = {}

    for div_key, div_label in [("ALL", "Semua 5 Divisi SUKO")] + list(TARGET_DIVISIONS):
        subset = five_div_articles if div_key == "ALL" else [a for a in five_div_articles if a["division"] == div_key]
        normal_subset = [a for a in subset if not a.get("isPromo")]
        promo_subset = [a for a in subset if a.get("isPromo")]
        div_prods = [p for p in products if (p["division"] in target_div_set if div_key == "ALL" else p["division"] == div_key)]
        top10_by_division[div_key] = _make_top10(subset, "qty")
        top10_normal_by_division[div_key] = _make_top10(normal_subset, "qty")
        top10_promo_by_division[div_key] = _make_top10(promo_subset, "qty")
        top10_by_division_amount[div_key] = _make_top10(subset, "amount")
        top10_normal_by_division_amount[div_key] = _make_top10(normal_subset, "amount")
        top10_promo_by_division_amount[div_key] = _make_top10(promo_subset, "amount")

        if div_key != "ALL":
            b_sum = sum(a["baseStock"] for a in subset)
            c_sum = sum(a["currentStock"] for a in subset)
            o_sum = sum(a["weekOut"] for a in subset)
            i_sum = sum(a["weekIn"] for a in subset)
            b_amt = sum(int(a.get("baseStockAmount") or 0) for a in subset)
            c_amt = sum(int(a.get("currentStockAmount") or 0) for a in subset)
            o_amt = sum(int(a.get("weekOutAmount") or 0) for a in subset)
            i_amt = sum(int(a.get("weekInAmount") or 0) for a in subset)
            division_summaries.append({
                "division": div_key,
                "label": div_label,
                "totalArticles": len(subset),
                "normalArticles": len(normal_subset),
                "promoArticles": len(promo_subset),
                "totalSkus": len(div_prods),
                "baseStock": b_sum,
                "currentStock": c_sum,
                "normalCurrentStock": sum(a["currentStock"] for a in normal_subset),
                "promoCurrentStock": sum(a["currentStock"] for a in promo_subset),
                "weekOut": o_sum,
                "weekIn": i_sum,
                "baseStockAmount": b_amt,
                "currentStockAmount": c_amt,
                "weekOutAmount": o_amt,
                "weekInAmount": i_amt,
                "netChange": c_sum - b_sum,
                "isBalanced": (b_sum + i_sum - o_sum) == c_sum,
                "movedArticles": sum(1 for a in subset if a["weekOut"] > 0 or a["weekIn"] > 0),
                "criticalArticles": sum(1 for a in subset if 1 <= a["currentStock"] <= 10),
                "outOfStockArticles": sum(1 for a in subset if a["currentStock"] <= 0),
            })

    five_div_articles.sort(
        key=lambda a: (-(a["weekOutAmount"] + a["weekInAmount"]), -(a["weekOut"] + a["weekIn"]), -a["currentStock"], a["article"])
    )
    sku_movements_detail.sort(
        key=lambda s: (-(s["weekOutAmount"] + s["weekInAmount"]), -(s["weekOut"] + s["weekIn"]), -s["currentStock"], s["sku"])
    )

    tot_base = sum(d["baseStock"] for d in division_summaries)
    tot_cur = sum(d["currentStock"] for d in division_summaries)
    tot_out = sum(d["weekOut"] for d in division_summaries)
    tot_in = sum(d["weekIn"] for d in division_summaries)
    tot_base_amt = sum(d["baseStockAmount"] for d in division_summaries)
    tot_cur_amt = sum(d["currentStockAmount"] for d in division_summaries)
    tot_out_amt = sum(d["weekOutAmount"] for d in division_summaries)
    tot_in_amt = sum(d["weekInAmount"] for d in division_summaries)

    kpis = {
        "brandScope": "SUKO",
        "promoClassificationSource": db_analysis.get("promoClassificationSource", "SERVER_PRODUCT"),
        "promoSessionMode": db_analysis.get("promoSessionMode", "CURRENT_WEEK"),
        "promoSessionRequested": db_analysis.get("promoSessionRequested", "auto"),
        "promoReferenceDateWib": db_analysis.get("promoReferenceDateWib", today_wib),
        "promoSourceFolder": db_analysis.get("promoSourceFolder"),
        "availablePromoSessions": db_analysis.get("availablePromoSessions", []),
        "excelPromoActiveSkus": db_analysis.get("excelPromoActiveSkus", 0),
        "excelPromoPeriod": db_analysis.get("excelPromoPeriod"),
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
        "totalBaseStock": tot_base,
        "totalCurrentStock": tot_cur,
        "weekOut": tot_out,
        "weekIn": tot_in,
        "totalBaseStockAmount": tot_base_amt,
        "totalCurrentStockAmount": tot_cur_amt,
        "weekOutAmount": tot_out_amt,
        "weekInAmount": tot_in_amt,
        "netChange": tot_cur - tot_base,
        "isAccountingBalanced": (tot_base + tot_in - tot_out) == tot_cur,
        "movedArticles": sum(d["movedArticles"] for d in division_summaries),
        "criticalArticles": sum(d["criticalArticles"] for d in division_summaries),
        "outOfStockArticles": sum(d["outOfStockArticles"] for d in division_summaries),
    }

    return {
        "success": True,
        "source": "PYTHON_SUKO_WEEKLY_50W_V2",
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "dateWib": today_wib,
        "kpis": kpis,
        "dbAnalysis": db_analysis,
        "workerTelemetry": worker_telemetry,
        "divisions": division_summaries,
        "top10ByDivision": top10_by_division,
        "top10NormalByDivision": top10_normal_by_division,
        "top10PromoByDivision": top10_promo_by_division,
        "top10ByDivisionAmount": top10_by_division_amount,
        "top10NormalByDivisionAmount": top10_normal_by_division_amount,
        "top10PromoByDivisionAmount": top10_promo_by_division_amount,
        "weeklyArchive": weekly_archive[:12],
        "articles": five_div_articles,
        "skuMovements": sku_movements_detail,
    }


# ---------------------------------------------------------------------------
# EKSEKUSI UTAMA 50-WORKER WEEKLY STOCK MOVEMENT (HARDENED + SELF-HEAL)
# ---------------------------------------------------------------------------
def run_stock_movement_engine(
    workers: int = 50,
    mode: str = "hybrid",
    set_base: bool = False,
    rebuild_only: bool = False,
    max_minutes: int = 25,
    promo_session: str = "auto",
) -> Dict[str, Any]:
    t0 = time.time()
    today_wib = _today_wib_str()
    workers = max(4, min(64, int(workers)))
    mode = "per-sku" if str(mode).strip().lower() in ("per-sku", "persku", "strict") else "hybrid"
    promo_session = str(promo_session or "auto").strip().lower()
    if promo_session not in ("auto", "prev", "current"):
        promo_session = "auto"
    started_iso = datetime.now(timezone.utc).isoformat()

    action_label = "SET BASE DATA QTY MINGGUAN (TITIK NOL)" if set_base else "TARIK DATA MINGGUAN & HITUNG PERGERAKAN"
    print("=" * 80)
    print(f"🚀 [SUKO WEEKLY STOCK ENGINE v2 — {workers} WORKER | {action_label} | MODE: {mode.upper()} | PROMO: {promo_session.upper()}]")
    print(f"📅 Tanggal WIB: {today_wib} | Khusus SUKO: Men Casual, Ladies Casual, SUKO GO, Kids Girl, Kids Boy")
    print("=" * 80)

    try:
        if not is_turso_configured():
            raise RuntimeError("TURSO_DATABASE_URL / TURSO_AUTH_TOKEN belum dikonfigurasi.")

        existing_baseline, baseline_source = load_baseline_with_self_heal()
        print(f"🛡️ [BASELINE GUARD] Status sumber Base Data: {baseline_source}")

        last_cmp_wib = _iso_to_wib_date(existing_baseline.get("lastComparedAt"))
        base_dt_wib = _iso_to_wib_date(existing_baseline.get("baseDateWib"))
        # Jika mengunci Base Baru hari ini -> pakai promo hari ini; selain itu ikuti tanggal penjualan terakhir
        promo_ref_date_wib = today_wib if set_base else (last_cmp_wib or base_dt_wib or today_wib)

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
            "stageLabel": "Menganalisis seluruh artikel, SKU SUKO, & sesi promo Excel di database...",
            "startedAt": started_iso,
            "updatedAt": started_iso,
        })

        products, db_analysis = load_suko_inventory_from_turso(
            promo_session=promo_session,
            promo_ref_date_wib=promo_ref_date_wib,
        )
        print(f"🏷️ [SESI ACUAN PROMO] Mode={db_analysis.get('promoSessionMode')} | Periode={db_analysis.get('excelPromoPeriod')} | Sumber={db_analysis.get('promoSourceFolder') or 'ExcelPromo Aktif'}")
        print(f"📊 [ANALISIS DB KHUSUS SUKO — 0% ARTIKEL TERBELAH]")
        print(
            f"   • Total SUKO Valid : {db_analysis['totalSukoSkus']:,} SKU | {db_analysis['totalSukoArticles']:,} Artikel "
            f"(Disaring {db_analysis['ignoredDummySkus']} baris dummy)"
        )
        print(f"   • Fokus 5 Divisi   : {db_analysis['fiveDivisionsSkus']:,} SKU | {db_analysis['fiveDivisionsArticles']:,} Artikel")
        for dk, dl in TARGET_DIVISIONS:
            info = db_analysis["byDivision"][dk]
            print(f"     - {dl:15s}: {info['skus']:5,} SKU | {info['articles']:4,} Artikel")
        print(f"     - SUKO Lainnya   : {db_analysis['otherSuko']['skus']:5,} SKU | {db_analysis['otherSuko']['articles']:4,} Artikel")

        weekly_archive = storage_download_json(WEEKLY_ARCHIVE_PATH) or []
        if not isinstance(weekly_archive, list):
            weekly_archive = []

        total_skus = len(products)
        pinged_skus = 0
        changed_skus = 0
        healed_via_barcode = 0
        run_status = "REBUILT_FROM_DB"
        auth_source = "DB_ONLY"
        session_slots_ready = 0
        worker_shard_summary: List[Dict[str, Any]] = []
        live_stock_results: Dict[str, int] = {}
        confirmed_empty_skus: set = set()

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
                "stageLabel": f"Membuka {session_slots} sesi login paralel & menyalakan {workers} worker khusus SUKO...",
                "startedAt": started_iso,
                "updatedAt": datetime.now(timezone.utc).isoformat(),
            })

            session_slots_ready, auth_source = client.init_pool(fallback_cookie=fallback_cookie)
            print(f"🔐 [MULTI-SESSION POOL SUKO] {session_slots_ready}/{session_slots} sesi paralel siap ({auth_source}) untuk {workers} worker!")

            probe_candidates = [p["sku"] for p in products if p["stok"] > 0][:3] or [products[0]["sku"]]
            is_online, probe_state = client.probe_online(probe_candidates) if session_slots_ready > 0 else (False, "NO_SESSION")

            if not is_online:
                run_status = f"SERVER_OFFLINE_{probe_state}"
                print(f"⚠️ Server stok SUKO sedang offline / di luar jam operasional ({probe_state}). Base Data & Summary aman tidak ditimpa!")
                _publish_live_status({
                    "status": "error",
                    "errorCode": run_status,
                    "mode": mode,
                    "setBase": set_base,
                    "workers": workers,
                    "percent": 100,
                    "checkedSkus": 0,
                    "totalSkus": total_skus,
                    "changedSkus": 0,
                    "speedPerSec": 0,
                    "stageLabel": "Server stok toko sedang tutup/offline. Base Data minggu ini tetap aman & tidak tertimpa!",
                    "startedAt": started_iso,
                    "updatedAt": datetime.now(timezone.utc).isoformat(),
                })
                existing_sum = storage_download_json(SUMMARY_STORAGE_PATH)
                if isinstance(existing_sum, dict) and existing_sum.get("kpis"):
                    return existing_sum
            else:
                now_iso = datetime.now(timezone.utc).isoformat()
                results_lock = threading.Lock()
                offline_events = [0]
                healed_bc_counter = [0]
                stop_flag = threading.Event()
                last_telemetry_ts = [time.time()]

                def _record_live_qty(sku_k: str, new_q: int) -> None:
                    with results_lock:
                        live_stock_results[sku_k] = int(new_q)
                        confirmed_empty_skus.discard(sku_k)

                def _record_confirmed_empty(sku_k: str) -> None:
                    with results_lock:
                        if sku_k not in live_stock_results:
                            confirmed_empty_skus.add(sku_k)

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
                            st_c, qty_val, used_alt = client.query_sku_with_self_heal(
                                p_it["sku"],
                                p_it.get("barcode") or "",
                                p_it.get("aliasBarcodes") or None,
                                slot_idx=w_id,
                            )
                            checked_local += 1
                            if st_c == "offline":
                                with results_lock:
                                    offline_events[0] += 1
                                    if offline_events[0] >= max(35, workers):
                                        stop_flag.set()
                                continue
                            if st_c == "ok" and qty_val is not None:
                                _record_live_qty(p_it["sku"], qty_val)
                                if used_alt:
                                    with results_lock:
                                        healed_bc_counter[0] += 1
                                ok_local += 1
                            elif st_c == "empty":
                                _record_confirmed_empty(p_it["sku"])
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
                        f"+ Tahap 2/3 Self-Heal Per-SKU & UPC ({len(orphan_items):,} orphan awal)..."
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
                            # Self-Heal Artikel: jika SKU perwakilan #1 gagal matriks, coba SKU ke-2 dalam artikel itu!
                            reps = sorted(rows, key=lambda x: (0 if x["stok"] > 0 else 1, -x["stok"]))
                            st_c, mat_rows = ("empty", [])
                            for cand_rep in reps[:2]:
                                st_c, mat_rows = client.query_stock_matrix(cand_rep["sku"], slot_idx=w_id)
                                if st_c in ("ok", "offline"):
                                    break
                            arts_done += 1
                            if st_c == "offline":
                                with results_lock:
                                    offline_events[0] += 1
                                    if offline_events[0] >= max(30, workers // 2):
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
                        print(f"🔄 [TAHAP 2 & 3 SELF-HEAL SUKO] 50 Worker mem-ping 1-per-1 + fallback UPC sisa {len(fallback_list):,} SKU...")
                        fb_shards: List[List[Dict[str, Any]]] = [[] for _ in range(workers)]
                        for idx_f, fb_it in enumerate(fallback_list):
                            fb_shards[idx_f % workers].append(fb_it)

                        def _worker_fb_shard(w_id: int, fb_items: List[Dict[str, Any]]) -> int:
                            hit = 0
                            for f_it in fb_items:
                                if stop_flag.is_set() or (time.time() - t0) / 60.0 >= max_minutes:
                                    break
                                st_fb, q_fb, used_alt = client.query_sku_with_self_heal(
                                    f_it["sku"],
                                    f_it.get("barcode") or "",
                                    f_it.get("aliasBarcodes") or None,
                                    slot_idx=w_id,
                                )
                                if st_fb == "offline":
                                    with results_lock:
                                        offline_events[0] += 1
                                        if offline_events[0] >= max(35, workers):
                                            stop_flag.set()
                                    continue
                                if st_fb == "ok" and q_fb is not None:
                                    _record_live_qty(f_it["sku"], q_fb)
                                    if used_alt:
                                        with results_lock:
                                            healed_bc_counter[0] += 1
                                    hit += 1
                                elif st_fb == "empty":
                                    _record_confirmed_empty(f_it["sku"])
                                if hit % 10 == 0:
                                    _maybe_push_progress(
                                        f"Tahap 2/3 Self-Heal SKU & UPC ({len(live_stock_results):,}/{total_skus:,} SKU)...",
                                        70,
                                        22,
                                        len(live_stock_results),
                                        total_skus,
                                    )
                            return hit

                        with ThreadPoolExecutor(max_workers=workers) as ex:
                            list(ex.map(lambda p_arg: _worker_fb_shard(p_arg[0], p_arg[1]), enumerate(fb_shards)))

                pinged_skus = len(live_stock_results)
                delisted_empty_count = len(confirmed_empty_skus)
                inspected_skus = pinged_skus + delisted_empty_count
                healed_via_barcode = healed_bc_counter[0]
                coverage_pct = round((inspected_skus / max(1, total_skus)) * 100.0, 1)
                active_match_pct = round((pinged_skus / max(1, total_skus)) * 100.0, 1)

                # Perbarui stok berubah ke Turso DB `Product` + `CatalogArticle` (delta-only)
                # Termasuk men-zero-kan stok hantu pada SKU lama yang terkonfirmasi 100% sudah dihapus dari master server (`confirmed_empty_skus`)
                stock_db_updates: List[Tuple[int, str, str]] = []
                changed_art_codes: set = set()
                cleaned_ghost_skus = 0
                allow_ghost_zero = (not stop_flag.is_set()) and active_match_pct >= 85.0
                for p in products:
                    sku = p["sku"]
                    if sku in live_stock_results:
                        new_q = int(live_stock_results[sku])
                        p["_verifiedLive"] = True
                        if new_q != int(p["stok"]):
                            p["stok"] = new_q
                            stock_db_updates.append((new_q, now_iso, sku))
                            if p["article"]:
                                changed_art_codes.add(p["article"])
                            changed_skus += 1
                    elif allow_ghost_zero and sku in confirmed_empty_skus:
                        p["_verifiedLive"] = False
                        if int(p["stok"]) != 0:
                            p["stok"] = 0
                            stock_db_updates.append((0, now_iso, sku))
                            if p["article"]:
                                changed_art_codes.add(p["article"])
                            cleaned_ghost_skus += 1
                            changed_skus += 1
                if cleaned_ghost_skus > 0:
                    print(f"🧹 [GHOST STOCK CLEANER] Menertibkan {cleaned_ghost_skus} SKU lama/delisted yang tidak ada lagi di server menjadi stok 0.")

                if stock_db_updates:
                    art_totals_map: Dict[str, Tuple[int, str]] = {}
                    if changed_art_codes:
                        sums_by_art: Dict[str, int] = defaultdict(int)
                        for p in products:
                            if p["article"] in changed_art_codes:
                                sums_by_art[p["article"]] += max(0, int(p["stok"]))
                        art_totals_map = {ac: (tot_v, now_iso) for ac, tot_v in sums_by_art.items()}

                    saved_skus, saved_arts = flush_stock_and_catalog_deltas_to_turso(stock_db_updates, art_totals_map)
                    print(f"💾 [TURSO DELTA WRITE] {saved_skus:,} SKU & {saved_arts:,} CatalogArticle SUKO disinkronkan.")

                # MINIMUM COVERAGE GATE: Lindungi Base Data & Perbandingan dari putus koneksi tengah jalan!
                if stop_flag.is_set() or coverage_pct < MIN_VALID_COVERAGE_PCT:
                    run_status = f"LOW_COVERAGE_PROTECTED_{coverage_pct}PCT"
                    print(
                        f"🛡️ [DATA INTEGRITY GUARD] Coverage ping hanya {coverage_pct}% (< {MIN_VALID_COVERAGE_PCT}%). "
                        f"Base Data dikunci aman & tidak ditimpa!"
                    )
                    _publish_live_status({
                        "status": "error",
                        "errorCode": run_status,
                        "mode": mode,
                        "setBase": set_base,
                        "workers": workers,
                        "percent": 100,
                        "checkedSkus": pinged_skus,
                        "totalSkus": total_skus,
                        "changedSkus": changed_skus,
                        "speedPerSec": round(pinged_skus / max(0.1, time.time() - t0), 1),
                        "stageLabel": f"Koneksi toko terputus di {coverage_pct}% ({pinged_skus:,}/{total_skus:,} SKU). Base Data dilindungi & tidak tertimpa — silakan tekan Self-Heal / Tarik Ulang.",
                        "startedAt": started_iso,
                        "updatedAt": datetime.now(timezone.utc).isoformat(),
                    })
                    existing_sum = storage_download_json(SUMMARY_STORAGE_PATH)
                    if isinstance(existing_sum, dict) and existing_sum.get("kpis"):
                        return existing_sum
                else:
                    run_status = "BASE_DATA_LOCKED" if set_base else "WEEKLY_COMPARE_COMPLETE"
                    has_existing_base = bool(existing_baseline.get("baseStockBySku"))
                    if set_base or not has_existing_base:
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
                        save_baseline_with_backup(existing_baseline, update_shadow_backup=True)
                        print(
                            f"📌 [BASE DATA QTY DIKUNCI + BACKUP] Tanggal {today_wib} | "
                            f"{len(new_base_map):,} SKU SUKO | Total Base Qty: {existing_baseline['baseTotalQty']:,} pcs"
                        )
                    else:
                        # JANGAN masukkan SKU baru tengah minggu ke baseStockBySku agar tetap terhitung base=0 (New Arrival Masuk!)
                        existing_baseline["lastComparedAt"] = now_iso
                        existing_baseline["compareRunsCount"] = int(existing_baseline.get("compareRunsCount") or 0) + 1
                        save_baseline_with_backup(existing_baseline, update_shadow_backup=False)

        elif not existing_baseline.get("baseStockBySku"):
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
            save_baseline_with_backup(existing_baseline, update_shadow_backup=True)

        elapsed_sec = round(time.time() - t0, 2)
        worker_shard_summary.sort(key=lambda x: x["workerId"])
        worker_telemetry = {
            "workersConfigured": workers,
            "sessionSlotsActive": session_slots_ready,
            "authSource": auth_source,
            "baselineSource": baseline_source,
            "mode": mode,
            "setBase": set_base,
            "status": run_status,
            "totalTargetSkus": total_skus,
            "pingedSkus": pinged_skus,
            "healedViaBarcode": healed_via_barcode,
            "coveragePct": round(((pinged_skus + len(confirmed_empty_skus)) / max(1, total_skus)) * 100, 1) if (pinged_skus + len(confirmed_empty_skus)) > 0 else 100.0 if rebuild_only else 0.0,
            "activeVerifiedSkus": pinged_skus,
            "delistedArchivedSkus": len(confirmed_empty_skus),
            "changedSkus": changed_skus,
            "elapsedSec": elapsed_sec,
            "speedSkusPerSec": round(pinged_skus / max(0.1, elapsed_sec), 1) if pinged_skus > 0 else 0.0,
            "completedAt": datetime.now(timezone.utc).isoformat(),
            "shardsSample": worker_shard_summary[:10],
        }

        if rebuild_only:
            try:
                prev_sum_for_tel = storage_download_json(SUMMARY_STORAGE_PATH)
                if isinstance(prev_sum_for_tel, dict) and isinstance(prev_sum_for_tel.get("workerTelemetry"), dict):
                    pt = prev_sum_for_tel["workerTelemetry"]
                    if int(pt.get("pingedSkus") or 0) > 0:
                        worker_telemetry = {**pt, "rebuiltAt": datetime.now(timezone.utc).isoformat()}
            except Exception:
                pass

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
            f"✅ SELESAI SUKO WEEKLY ENGINE v2 ({elapsed_sec:.1f}s) | Status: {run_status} | "
            f"Auth: {auth_source} | Balanced: {kpis['isAccountingBalanced']} | "
            f"Ping: {pinged_skus:,}/{total_skus:,} SKU ({worker_telemetry['speedSkusPerSec']} SKU/s, +{healed_via_barcode} healed UPC) | "
            f"Base 5 Divisi: {kpis['totalBaseStock']:,} pcs | Keluar: -{kpis['weekOut']:,} pcs | Masuk: +{kpis['weekIn']:,} pcs"
        )
        print("=" * 80)
        return summary

    except Exception as exc:
        # ANTI-ZOMBIE LOCK: Pastikan bila ada exception apa pun, liveStatus ditandai 'error' & disensor privasi sumbernya!
        err_msg = _mask_sensitive_source(str(exc))[:220]
        _publish_live_status({
            "status": "error",
            "errorCode": "ENGINE_EXCEPTION",
            "mode": mode,
            "setBase": set_base,
            "workers": workers,
            "percent": 100,
            "checkedSkus": 0,
            "totalSkus": 0,
            "changedSkus": 0,
            "speedPerSec": 0,
            "stageLabel": f"Terjadi kendala teknis: {err_msg}. Klik tombol Self-Heal untuk memulihkan otomatis.",
            "startedAt": started_iso,
            "updatedAt": datetime.now(timezone.utc).isoformat(),
        })
        raise


def main() -> None:
    parser = argparse.ArgumentParser(description="50-Worker SUKO Weekly Stock Movement & Top 10 Engine v2")
    parser.add_argument("--workers", type=int, default=50, help="Jumlah worker paralel (default 50)")
    parser.add_argument("--mode", type=str, default="hybrid", choices=["hybrid", "per-sku"], help="Mode ping: hybrid atau per-sku")
    parser.add_argument("--set-base", action="store_true", help="Kunci hasil tarikan live sebagai Base Data Qty baru (mulai minggu baru dari 0)")
    parser.add_argument("--rebuild-only", action="store_true", help="Susun ulang summary JSON dari DB & baseline tanpa ping server")
    parser.add_argument("--promo-session", type=str, default="auto", choices=["auto", "prev", "current"], help="Acuan sesi File Promo Excel: auto (sesuai tanggal penjualan), prev (minggu kemarin), atau current (minggu ini)")
    parser.add_argument("--minutes", type=int, default=25, help="Batas durasi maksimal dalam menit")
    args = parser.parse_args()

    run_stock_movement_engine(
        workers=args.workers,
        mode=args.mode,
        set_base=args.set_base,
        rebuild_only=args.rebuild_only,
        max_minutes=args.minutes,
        promo_session=args.promo_session,
    )


if __name__ == "__main__":
    main()
