"""
run_promo_sync.py
============================================================
Mesin CLI Python untuk Memproses File Promo Ritel (Excel/CSV)
Langsung ke Database Supabase.
Bekerja di GitHub Actions Runner & Local Environment.

Fitur:
1. Memindai seluruh file promo di folder terbaru Supabase Storage (folder PROMO/)
   atau menerima parameter --file=<path_atau_url>.
2. Parsing promo via parser.py (pandas, regex, openpyxl).
3. Update hargaPromo, diskon, discountType, acara, tanggal promo.
4. PROTEKSI TOTAL: Tidak akan menimpa stok fisik atau barcode MDS BISA.
5. Catat log ke tabel SyncHistory.
============================================================
"""

import json
import os
import sys
import re
import uuid
from typing import Any
from urllib.parse import quote, unquote, urlsplit, urlunsplit
import httpx
from datetime import datetime, timedelta, timezone
from dotenv import load_dotenv

if hasattr(sys.stdout, 'reconfigure'):
    sys.stdout.reconfigure(line_buffering=True)

# Load environment variables
load_dotenv()
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))

# Import fungsi parser promo dari parser.py & Turso Cloud DB/Storage (0% Supabase)
sys.path.append(os.path.dirname(__file__))
from parser import parse_promo_file
from build_offline_snapshot import _storage_upload, _supabase_credentials
from turso_db import (
    connect_turso,
    get_turso_table_client,
    storage_download,
    storage_list,
    storage_upload,
)

db = get_turso_table_client(timeout=60)
_EXCEL_PROMO_TABLE_READY = False


def ensure_excel_promo_table():
    """Pastikan tabel ExcelPromo tersedia di Turso Cloud (lapisan promo File Excel anti-timpa Server Kasir)."""
    global _EXCEL_PROMO_TABLE_READY
    if _EXCEL_PROMO_TABLE_READY:
        return
    conn = connect_turso(timeout=45)
    try:
        conn.execute_batch([
            (
                '''CREATE TABLE IF NOT EXISTS ExcelPromo (
                    sku TEXT PRIMARY KEY,
                    article TEXT,
                    hargaNormal INTEGER NOT NULL DEFAULT 0,
                    hargaPromo INTEGER,
                    diskon TEXT,
                    discountType TEXT,
                    acara TEXT,
                    fromDate TEXT,
                    toDate TEXT,
                    promoFileName TEXT,
                    updatedAt TEXT NOT NULL
                )''',
                (),
            ),
            (
                'CREATE INDEX IF NOT EXISTS idx_excel_promo_article ON ExcelPromo(article)',
                (),
            ),
            (
                'CREATE INDEX IF NOT EXISTS idx_excel_promo_todate ON ExcelPromo(toDate)',
                (),
            ),
        ], transactional=False)
        _EXCEL_PROMO_TABLE_READY = True
    finally:
        conn.close()


def _upsert_excel_promo_batch(active_rows: list, normal_skus: list):
    """Simpan promo aktif File Excel ke tabel ExcelPromo & hapus SKU yang kini normal di Excel."""
    if not active_rows and not normal_skus:
        return
    ensure_excel_promo_table()
    conn = connect_turso(timeout=60)
    try:
        stmts = []
        for r in active_rows:
            stmts.append((
                '''INSERT INTO ExcelPromo (
                    sku, article, hargaNormal, hargaPromo, diskon, discountType,
                    acara, fromDate, toDate, promoFileName, updatedAt
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(sku) DO UPDATE SET
                    article = COALESCE(excluded.article, ExcelPromo.article),
                    hargaNormal = CASE WHEN excluded.hargaNormal > 0 THEN excluded.hargaNormal ELSE ExcelPromo.hargaNormal END,
                    hargaPromo = excluded.hargaPromo,
                    diskon = excluded.diskon,
                    discountType = excluded.discountType,
                    acara = excluded.acara,
                    fromDate = excluded.fromDate,
                    toDate = excluded.toDate,
                    promoFileName = excluded.promoFileName,
                    updatedAt = excluded.updatedAt''',
                (
                    r["sku"],
                    r.get("article"),
                    int(round(float(r.get("hargaNormal") or 0))),
                    int(round(float(r["hargaPromo"]))) if r.get("hargaPromo") else None,
                    r.get("diskon"),
                    r.get("discountType"),
                    r.get("acara"),
                    r.get("fromDate"),
                    r.get("toDate"),
                    r.get("promoFileName"),
                    r.get("updatedAt"),
                ),
            ))
        for s_norm in normal_skus:
            stmts.append(('DELETE FROM ExcelPromo WHERE sku = ?', (s_norm,)))
        for idx in range(0, len(stmts), 250):
            conn.execute_batch(stmts[idx : idx + 250], transactional=True)
    finally:
        conn.close()


MONTH_MAP = {
    'JANUARI': 1, 'JANUARY': 1, 'JAN': 1,
    'FEBRUARI': 2, 'FEBRUARY': 2, 'FEB': 2,
    'MARET': 3, 'MARCH': 3, 'MAR': 3,
    'APRIL': 4, 'APR': 4,
    'MEI': 5, 'MAY': 5,
    'JUNI': 6, 'JUNE': 6, 'JUN': 6,
    'JULI': 7, 'JULY': 7, 'JUL': 7,
    'AGUSTUS': 8, 'AUGUST': 8, 'AGU': 8, 'AUG': 8,
    'SEPTEMBER': 9, 'SEP': 9,
    'OKTOBER': 10, 'OCTOBER': 10, 'OKT': 10, 'OCT': 10,
    'NOVEMBER': 11, 'NOV': 11,
    'DESEMBER': 12, 'DECEMBER': 12, 'DES': 12, 'DEC': 12,
}


def _safe_encode_url(url: str) -> str:
    """Meng-encode aman spasi & karakter khusus di path URL Storage tanpa mendouble-encode."""
    if not url or not url.startswith(("http://", "https://")):
        return url
    parts = urlsplit(url)
    clean_path = quote(unquote(parts.path), safe="/:@!$&'()*+,;=-._~")
    return urlunsplit((parts.scheme, parts.netloc, clean_path, parts.query, parts.fragment))


def _sanitize_temp_filename(name: str, fallback: str = "promo.xlsx") -> str:
    base = os.path.basename(unquote(name or fallback))
    cleaned = re.sub(r"[^A-Za-z0-9._-]+", "_", base).strip("_")
    return cleaned or fallback


def _normalize_iso_date(val) -> str | None:
    if not val:
        return None
    s = str(val).strip()
    m = re.match(r"^(\d{4})-(\d{2})-(\d{2})", s)
    if m:
        return f"{m.group(1)}-{m.group(2)}-{m.group(3)}"
    m2 = re.match(r"^(\d{1,2})[/-](\d{1,2})[/-](\d{4})", s)
    if m2:
        p1, p2, yr = int(m2.group(1)), int(m2.group(2)), int(m2.group(3))
        if p2 > 12:
            month, day = p1, p2
        else:
            day, month = p1, p2
        if 1 <= month <= 12 and 1 <= day <= 31:
            return f"{yr:04d}-{month:02d}-{day:02d}"
    return None


def extract_folder_date_info(folder_name: str):
    """
    Mengekstrak (score, start_iso, end_iso) dari Subject email, nama folder, atau nama file promo.
    Mendukung format spasi ('PROMO 19 25 NOV 2026'), kompak tanpa spasi ('05-11NOV2026', '26NOV-02DES2026'),
    lintas bulan/tahun, serta format ISO ('UPCOMING_2026-11-26').
    """
    raw = unquote(folder_name or "").upper().strip()
    if not raw:
        return 0, None, None

    # Hapus ekstensi file jika input berasal dari nama berkas Excel/CSV
    raw = re.sub(r"\.(XLSX|XLS|CSV)$", "", raw).strip()

    # Format eksplisit ISO (mis. UPCOMING_2026-11-26 atau MANUAL_2026-11-19)
    iso_matches = re.findall(r"(202\d)-(\d{2})-(\d{2})", raw)
    if iso_matches:
        y1, m1, d1 = int(iso_matches[0][0]), int(iso_matches[0][1]), int(iso_matches[0][2])
        y2, m2, d2 = int(iso_matches[-1][0]), int(iso_matches[-1][1]), int(iso_matches[-1][2])
        score = (y2 * 1000000) + (m2 * 10000) + (d2 * 100) + d1
        return score, f"{y1:04d}-{m1:02d}-{d1:02d}", f"{y2:04d}-{m2:02d}-{d2:02d}"

    years = [int(y) for y in re.findall(r"202\d", raw)]
    start_year = years[0] if years else 2026
    end_year = years[-1] if years else 2026

    # Hapus nomor urut di awal nama file (mis. '18. PROMO ...'), penanda week ('WEEK45', 'W47'), & tahun 202x
    cleaned = re.sub(r"^\s*\d{1,3}[\.\)]\s*", " ", raw)
    cleaned = re.sub(r"\bW(?:EEK|K)?\s*\d+\b", " ", cleaned)
    cleaned = re.sub(r"202\d", " ", cleaned)
    cleaned = re.sub(r"[-_/,()\[\]]+", " ", cleaned)
    # Pisahkan angka & huruf agar '05-11NOV2026' -> '05 11 NOV' dan '26NOV-02DES' -> '26 NOV 02 DES'
    cleaned = re.sub(r"(\d)([A-Z])", r"\1 \2", cleaned)
    cleaned = re.sub(r"([A-Z])(\d)", r"\1 \2", cleaned)
    cleaned = re.sub(r"\b(?:S\.?D\.?|SAMPAI|HINGGA|TO)\b", " ", cleaned)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()

    found_months = []
    occupied_spans = []
    for m_str in sorted(MONTH_MAP.keys(), key=len, reverse=True):
        for match in re.finditer(rf"\b{re.escape(m_str)}\b", cleaned):
            s_idx, e_idx = match.start(), match.end()
            if any(not (e_idx <= os_idx or s_idx >= oe_idx) for os_idx, oe_idx in occupied_spans):
                continue
            occupied_spans.append((s_idx, e_idx))
            found_months.append((s_idx, e_idx, MONTH_MAP[m_str]))
    found_months.sort(key=lambda x: x[0])

    if not found_months:
        return 0, None, None

    def _valid_pair(n1_str, n2_str=None):
        vals = []
        for tok in (n1_str, n2_str):
            if tok and tok.isdigit():
                v = int(tok)
                if 1 <= v <= 31:
                    vals.append(v)
        return vals

    if len(found_months) >= 2:
        ms0, me0, start_month = found_months[0]
        msk, mek, end_month = found_months[-1]

        pre0 = re.search(r"(?:^|\s)(\d{1,2})(?:\s+(\d{1,2}))?\s*$", cleaned[:ms0])
        post0 = re.match(r"^\s*(\d{1,2})\b", cleaned[me0:msk])
        nums0 = _valid_pair(*(pre0.groups() if pre0 else ()))
        if nums0:
            start_day = nums0[0]
        elif post0 and 1 <= int(post0.group(1)) <= 31:
            start_day = int(post0.group(1))
        else:
            return 0, None, None

        pre_last = re.search(r"(?:^|\s)(\d{1,2})(?:\s+(\d{1,2}))?\s*$", cleaned[me0:msk])
        post_last = re.match(r"^\s*(\d{1,2})\b", cleaned[mek:])
        nums_last = _valid_pair(*(pre_last.groups() if pre_last else ()))
        if nums_last:
            end_day = nums_last[-1]
        elif post_last and 1 <= int(post_last.group(1)) <= 31:
            end_day = int(post_last.group(1))
        else:
            return 0, None, None

        if len(years) <= 1 and start_month == 12 and end_month == 1:
            end_year = start_year + 1
        score_day = end_day
    else:
        ms0, me0, start_month = found_months[0]
        end_month = start_month
        pre = re.search(r"(?:^|\s)(\d{1,2})(?:\s+(\d{1,2}))?\s*$", cleaned[:ms0])
        post = re.match(r"^\s*(\d{1,2})(?:\s+(\d{1,2}))?\b", cleaned[me0:])
        nums = _valid_pair(*(pre.groups() if pre else ()))
        if not nums:
            nums = _valid_pair(*(post.groups() if post else ()))
        if len(nums) >= 2:
            start_day, end_day = nums[0], nums[-1]
            if end_day < start_day:
                end_month = 1 if start_month == 12 else start_month + 1
                if start_month == 12 and end_month == 1 and len(years) <= 1:
                    end_year = start_year + 1
            score_day = end_day if end_day >= start_day else start_day
        elif len(nums) == 1:
            start_day = end_day = score_day = nums[0]
        else:
            return 0, None, None

    start_iso = f"{start_year:04d}-{start_month:02d}-{start_day:02d}"
    end_iso = f"{end_year:04d}-{end_month:02d}-{end_day:02d}"
    score = (end_year * 1000000) + (end_month * 10000) + (score_day * 100) + start_day
    return score, start_iso, end_iso


def parse_folder_date_score(folder_name: str) -> int:
    return extract_folder_date_info(folder_name)[0]


def _extract_storage_folder_from_url(url: str) -> tuple[str | None, str]:
    """Mengambil (folder_name, file_name) bila URL berasal dari Storage PROMO/<folder>/<file> atau folder batch PROMO/<folder>."""
    if not url:
        return None, ""
    decoded = unquote(str(url)).split("?", 1)[0].strip()
    marker = "/PROMO/"
    idx = decoded.upper().find(marker)
    if idx != -1:
        rel = decoded[idx + len(marker):].strip("/")
        if "/" in rel:
            folder_part, file_part = rel.split("/", 1)
            return folder_part, os.path.basename(file_part)
        if rel and not rel.lower().endswith((".xlsx", ".csv", ".xls", ".xlsm", ".xlsb")):
            return rel, ""
        return None, os.path.basename(rel)
    return None, os.path.basename(decoded)


def _list_files_in_promo_folder(folder_name: str) -> list[dict]:
    """Mengembalikan seluruh berkas promo valid di Turso Storage subfolder PROMO/<folder_name>."""
    files = []
    if not folder_name:
        return files
    try:
        sub_res = storage_list(f"PROMO/{folder_name}")
        for item in (sub_res or []):
            name = item.get("name", "")
            if name.lower().endswith((".xlsx", ".csv", ".xls", ".xlsm", ".xlsb")):
                path = f"PROMO/{folder_name}/{name}"
                files.append({"name": name, "url": f"turso://{path}"})
    except Exception as e:
        print(f"⚠️ Gagal membaca daftar berkas folder PROMO/{folder_name}: {e}")
    return files


def detect_promo_launch_window(
    parsed_rows: list,
    file_name: str = "",
    folder_name: str = "",
    today_wib: str = None,
    all_file_names: list[str] = None,
) -> dict:
    """
    Auto-Guard 3-Lapis untuk mendeteksi promo yang belum launching (H-2 / H-1):
      - Tag eksplisit folder ('UPCOMING', 'DRAFT', 'NEXT', 'POP')
      - Lapis 1 (Terakurat): Kolom `tgl_mulai` pada baris promo di dalam isi Excel
      - Lapis 2: Tanggal periode pada nama file Excel (termasuk format kompak e.g. 26NOV-02DES2026)
      - Lapis 3: Subject email / nama folder Storage
    """
    if not today_wib:
        today_wib = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")

    folder_upper = (folder_name or "").upper()
    is_upcoming_tag = any(k in folder_upper for k in ("UPCOMING", "DRAFT", "NEXT", "POP"))

    # Lapis 1: Isi Excel (`tgl_mulai` & `tgl_akhir`)
    valid_froms = []
    valid_tos = []
    for r in (parsed_rows or []):
        is_promo_row = bool(r.get("is_promo") or r.get("harga_promo") or r.get("diskon") or r.get("tipe_diskon"))
        if not is_promo_row:
            continue
        f_iso = _normalize_iso_date(r.get("tgl_mulai"))
        t_iso = _normalize_iso_date(r.get("tgl_akhir"))
        if f_iso:
            valid_froms.append(f_iso)
        if t_iso:
            valid_tos.append(t_iso)

    future_froms = [d for d in valid_froms if d > today_wib]
    active_froms = [d for d in valid_froms if d <= today_wib]

    # Lapis 2: Nama file Excel (cek semua file di folder bila tersedia)
    candidate_names = [n for n in (all_file_names or []) if n]
    if file_name and file_name not in candidate_names:
        candidate_names.insert(0, file_name)

    file_starts = []
    file_ends = []
    for cname in candidate_names:
        _, f_start, f_end = extract_folder_date_info(cname)
        if f_start:
            file_starts.append(f_start)
        if f_end:
            file_ends.append(f_end)

    # Lapis 3: Subject email / Nama folder
    _, folder_start, folder_end = extract_folder_date_info(folder_name or "")

    # Keputusan prioritas 3 lapis
    if is_upcoming_tag:
        start_dt = (min(future_froms) if future_froms else None) or (min(file_starts) if file_starts else None) or folder_start
        end_dt = (max(valid_tos) if valid_tos else None) or (max(file_ends) if file_ends else None) or folder_end
        return {
            "is_future": True,
            "reason": "TAG_FOLDER_UPCOMING",
            "start_date": start_dt,
            "end_date": end_dt,
            "future_cnt": len(future_froms),
            "active_cnt": len(active_froms),
        }

    if len(future_froms) > 0 and len(future_froms) >= len(active_froms):
        return {
            "is_future": True,
            "reason": "ISI_EXCEL_TGL_MULAI",
            "start_date": min(future_froms),
            "end_date": (max(valid_tos) if valid_tos else None) or max(future_froms),
            "future_cnt": len(future_froms),
            "active_cnt": len(active_froms),
        }

    if len(active_froms) == 0:
        future_file_starts = [d for d in file_starts if d > today_wib]
        active_file_starts = [d for d in file_starts if d <= today_wib]
        if future_file_starts and not active_file_starts:
            return {
                "is_future": True,
                "reason": "NAMA_FILE_EXCEL",
                "start_date": min(future_file_starts),
                "end_date": (max(file_ends) if file_ends else None) or max(future_file_starts),
                "future_cnt": 0,
                "active_cnt": 0,
            }

        if folder_start and folder_start > today_wib:
            return {
                "is_future": True,
                "reason": "SUBJECT_EMAIL_FOLDER",
                "start_date": folder_start,
                "end_date": folder_end or folder_start,
                "future_cnt": 0,
                "active_cnt": 0,
            }

    return {
        "is_future": False,
        "reason": "ACTIVE_TODAY",
        "start_date": (min(active_froms) if active_froms else None) or (min(file_starts) if file_starts else None) or folder_start,
        "end_date": (max(valid_tos) if valid_tos else None) or (max(file_ends) if file_ends else None) or folder_end,
        "future_cnt": len(future_froms),
        "active_cnt": len(active_froms),
    }


def list_promo_folders_from_storage():
    """Mengembalikan daftar folder PROMO diurutkan kronologis terbaru (paling tinggi di index 0)."""
    folders = []
    try:
        res = storage_list("PROMO")
        if not res:
            return []
        subfolders = [item for item in res if "." not in item.get("name", "")]
        for sf in subfolders:
            fname = sf.get("name", "")
            score, start_iso, end_iso = extract_folder_date_info(fname)
            is_upcoming_tag = any(k in fname.upper() for k in ("UPCOMING", "DRAFT", "NEXT", "POP"))
            files = _list_files_in_promo_folder(fname)
            if files:
                # Fallback Layer 2: jika Subject/nama folder belum mencantumkan tanggal, ambil dari nama file di dalamnya
                if score == 0:
                    best_fscore, best_fs, best_fe = 0, None, None
                    for fl in files:
                        fs_score, fs_start, fs_end = extract_folder_date_info(fl["name"])
                        if fs_score > best_fscore:
                            best_fscore, best_fs, best_fe = fs_score, fs_start, fs_end
                    if best_fscore > 0:
                        score, start_iso, end_iso = best_fscore, best_fs, best_fe
                folders.append({
                    "name": fname,
                    "score": score,
                    "start_date": start_iso,
                    "end_date": end_iso,
                    "is_upcoming_tag": is_upcoming_tag,
                    "files": files,
                })
        folders.sort(key=lambda x: (1 if x["is_upcoming_tag"] else 0, x["score"]), reverse=True)
    except Exception as e:
        print(f"⚠️ Gagal membaca daftar folder PROMO di Turso Storage: {e}")
    return folders


def get_latest_promo_files_from_storage():
    """Mencari file promo dari folder terbaru Turso Storage PROMO/."""
    folders = list_promo_folders_from_storage()
    if folders:
        top = folders[0]
        print(f"📁 Menggunakan folder promo terbaru: '{top['name']}' ({top.get('start_date')} s/d {top.get('end_date')})")
        return top["files"]

    try:
        res = storage_list("PROMO")
        direct_files = []
        for item in (res or []):
            name = item.get("name", "")
            if name.lower().endswith((".xlsx", ".csv", ".xls")):
                path = f"PROMO/{name}"
                direct_files.append({"name": name, "url": f"turso://{path}"})
        return direct_files
    except Exception as e:
        print(f"⚠️ Gagal mencari file promo di Turso Storage: {e}")
        return []


def log_sync_history(file_name: str, total_records: int, file_url: str = None):
    try:
        user_res = db.table("User").select("id").eq("nik", "22054178").limit(1).execute()
        user_id = user_res.data[0]["id"] if user_res.data else None
        if not user_id:
            u_fallback = db.table("User").select("id").limit(1).execute()
            user_id = u_fallback.data[0]["id"] if u_fallback.data else None

        if user_id:
            sync_id = f"sync_{uuid.uuid4().hex[:20]}"
            db.table("SyncHistory").insert({
                "id": sync_id,
                "userId": user_id,
                "type": "UPDATE_PROMO",
                "fileName": file_name,
                "fileUrl": file_url,
                "status": "SUCCESS",
                "records": total_records
            }).execute()
            print("📝 Log sinkronisasi tersimpan di SyncHistory.")
    except Exception as log_err:
        print(f"⚠️ Gagal mencatat SyncHistory: {log_err}")


def process_single_promo_file(
    file_url: str,
    file_name: str = None,
    parsed_data: list = None,
    force_apply: bool = False,
    today_wib: str = None,
) -> int:
    print(f"\n📄 Memproses file: {file_name or os.path.basename(unquote(file_url or ''))}")
    print(f"🔗 Sumber URL: {file_url}")

    if not today_wib:
        today_wib = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")

    try:
        if parsed_data is None:
            print("⚙️  Mengunduh & menjalankan parser.py (ekstraksi kolom & diskon)...")
            parsed_data = _load_parsed_rows_from_source(file_url, file_name)
        else:
            print("⚙️  Menggunakan hasil parsing tercache (tanpa unduh ulang)...")

        if not force_apply:
            filtered_rows = []
            skipped_future = 0
            for row in (parsed_data or []):
                f_iso = _normalize_iso_date(row.get("tgl_mulai"))
                if f_iso and f_iso > today_wib:
                    skipped_future += 1
                    continue
                filtered_rows.append(row)
            if skipped_future > 0:
                print(
                    f"🛡️ Guard baris campuran: {skipped_future:,} baris promo masa depan (> {today_wib}) "
                    "dilewati agar tidak menimpa harga kasir hari ini."
                )
            parsed_data = filtered_rows

        total_rows = len(parsed_data)
        print(f"✅ Siap memperbarui {total_rows} baris data promo aktif.")

        if total_rows == 0:
            return 0

        def compute_mds_sku8(sku7: str) -> str:
            if len(sku7) == 7 and sku7.isdigit():
                weights = [1, 2, 1, 2, 1, 2, 1]
                s = sum(int(sku7[idx]) * weights[idx] for idx in range(7))
                return f"{sku7}{(10 - (s % 10)) % 10}"
            return sku7

        CHUNK_SIZE = 500
        total_updated = 0
        now_iso = datetime.now(timezone.utc).isoformat()

        for i in range(0, total_rows, CHUNK_SIZE):
            chunk = parsed_data[i:i + CHUNK_SIZE]
            candidate_skus = set()
            candidate_barcodes = set()
            for x in chunk:
                s = str(x["sku"]).strip()
                if s:
                    candidate_skus.add(s)
                    if len(s) == 7 and s.isdigit():
                        candidate_skus.add(compute_mds_sku8(s))
                    if len(s) >= 12 and s.isdigit():
                        candidate_barcodes.add(s)
                bc = x.get("barcode")
                if bc:
                    candidate_barcodes.add(str(bc).strip())

            ex_map = {}
            ex_barcode_map = {}
            ex_cols = "sku, barcode, article, brand, dept, color, size, description, hargaNormal, hargaNormalSource, hargaPromo, diskon, discountType, acara, fromDate, toDate, stok, imageUrl, images, createdAt"
            try:
                if candidate_skus:
                    ex_res = (
                        db.table("Product")
                        .select(ex_cols)
                        .in_("sku", list(candidate_skus))
                        .execute()
                    )
                    for row_ex in (ex_res.data or []):
                        ex_map[str(row_ex["sku"])] = row_ex
                        if row_ex.get("barcode"):
                            ex_barcode_map[str(row_ex["barcode"])] = row_ex

                if candidate_barcodes:
                    bc_res = (
                        db.table("Product")
                        .select(ex_cols)
                        .in_("barcode", list(candidate_barcodes))
                        .execute()
                    )
                    for row_bc in (bc_res.data or []):
                        ex_map[str(row_bc["sku"])] = row_bc
                        if row_bc.get("barcode"):
                            ex_barcode_map[str(row_bc["barcode"])] = row_bc
            except Exception as ex:
                print(f"⚠️ Gagal fetch existing chunk {i}: {ex}")

            _, fn_start_iso, fn_end_iso = extract_folder_date_info(file_name or os.path.basename(unquote(file_url or "")))
            source_file_clean = file_name or os.path.basename(unquote(file_url or ""))

            payload_by_sku = {}
            excel_active_by_sku = {}
            excel_normal_skus = set()
            for item in chunk:
                sku_str = str(item["sku"]).strip()
                ex = ex_map.get(sku_str)
                if not ex and len(sku_str) == 7 and sku_str.isdigit():
                    sku8 = compute_mds_sku8(sku_str)
                    if sku8 in ex_map:
                        ex = ex_map[sku8]
                        sku_str = sku8
                if not ex and item.get("barcode") and str(item["barcode"]) in ex_barcode_map:
                    ex = ex_barcode_map[str(item["barcode"])]
                    sku_str = str(ex["sku"])
                if not ex and len(sku_str) >= 12 and sku_str in ex_barcode_map:
                    ex = ex_barcode_map[sku_str]
                    sku_str = str(ex["sku"])

                ex = ex or {}
                item_desc = (item.get("description") or "").strip()
                if item_desc.upper().startswith("PRODUK "):
                    item_desc = ""

                ex_desc = (ex.get("description") or "").strip()
                final_desc = ex_desc or item_desc or f"Produk {sku_str}"

                item_dept = item.get("dept")
                if item_dept == "DEPARTEMEN LAINNYA":
                    item_dept = None

                def _is_normal_placeholder(val: Any) -> bool:
                    if not val:
                        return False
                    up = str(val).strip().upper()
                    return up in ("NORMAL", "NORMAL PRICE", "HARGA NORMAL", "REGULAR", "REGULAR PRICE", "-", "0", "0%")

                is_row_promo = bool(item.get("is_promo"))
                raw_acara = item.get("acara") or (item.get("sumber_sheet") if is_row_promo else None)
                if _is_normal_placeholder(raw_acara):
                    raw_acara = None

                raw_tipe_diskon = item.get("tipe_diskon") if is_row_promo else None
                if _is_normal_placeholder(raw_tipe_diskon):
                    raw_tipe_diskon = None

                raw_diskon = item.get("diskon") if is_row_promo else None
                if _is_normal_placeholder(raw_diskon):
                    raw_diskon = None

                promo_price = item.get("harga_promo") if is_row_promo else None
                normal_price = float(item.get("harga_normal") or ex.get("hargaNormal") or 0)
                if promo_price is not None and normal_price > 0 and float(promo_price) >= normal_price:
                    promo_price = None

                if is_row_promo and promo_price and float(promo_price) > 0:
                    hp_int = int(round(float(promo_price)))
                    hp_fmt = f"Rp {hp_int:,}".replace(",", ".")
                    if not raw_diskon:
                        raw_diskon = f"SP {hp_fmt}"
                    if not raw_tipe_diskon:
                        raw_tipe_diskon = f"HARGA SPESIAL {hp_fmt}"
                    if not raw_acara or raw_acara == item.get("sumber_sheet"):
                        sheet_note = f" ({item.get('sumber_sheet')})" if item.get("sumber_sheet") else ""
                        raw_acara = f"Harga Spesial satuan langsung {hp_fmt}/pcs — berlaku pembelian 1 pcs tanpa syarat minimal belanja{sheet_note}."

                has_real_promo = bool(promo_price or raw_diskon or raw_tipe_diskon or raw_acara)
                eff_from_date = _normalize_iso_date(item.get("tgl_mulai")) or fn_start_iso
                eff_to_date = _normalize_iso_date(item.get("tgl_akhir")) or fn_end_iso
                final_brand = ex.get("brand") or item.get("brand")
                final_dept = ex.get("dept") or item_dept or "DEPARTEMEN LAINNYA"
                final_article = ex.get("article") or item.get("article")

                # 1. Selalu simpan lapisan promo File Excel ke tabel permanen `ExcelPromo` (100% anti-timpa Server Kasir!)
                if has_real_promo:
                    excel_active_by_sku[sku_str] = {
                        "sku": sku_str,
                        "article": final_article,
                        "hargaNormal": normal_price,
                        "hargaPromo": promo_price,
                        "diskon": raw_diskon,
                        "discountType": raw_tipe_diskon,
                        "acara": raw_acara,
                        "fromDate": eff_from_date,
                        "toDate": eff_to_date,
                        "promoFileName": source_file_clean,
                        "updatedAt": now_iso,
                    }
                    excel_normal_skus.discard(sku_str)
                else:
                    if sku_str not in excel_active_by_sku:
                        excel_normal_skus.add(sku_str)

                # 2. Untuk tabel `Product` (Tampilan Utama = Harga Server Kasir):
                #    Jika produk SUKO sudah punya harga resmi di `Product` (hasil sinkron Server Kasir),
                #    JANGAN timpa `hargaPromo` di `Product` — biarkan `Product` tetap mengikuti harga Server Kasir,
                #    sementara harga promo File Excel tampil otomatis sebagai Harga Kedua dari tabel `ExcelPromo`!
                is_suko_existing_live = (
                    bool(ex)
                    and float(ex.get("hargaNormal") or 0) > 0
                    and (
                        "SUKO" in str(final_brand or "").upper()
                        or "SUKO" in str(final_dept or "").upper()
                        or str(ex.get("hargaNormalSource") or "").upper() == "LIVE_SYNC"
                    )
                )

                if is_suko_existing_live:
                    p_item = {
                        "sku": sku_str,
                        "barcode": ex.get("barcode") or item.get("barcode"),
                        "article": final_article,
                        "description": final_desc,
                        "brand": final_brand,
                        "dept": final_dept,
                        "color": ex.get("color") or item.get("color"),
                        "size": ex.get("size") or item.get("size"),
                        "imageUrl": ex.get("imageUrl"),
                        "images": ex.get("images") or [],
                        "hargaNormal": float(ex.get("hargaNormal") or normal_price),
                        "hargaNormalSource": ex.get("hargaNormalSource") or "LIVE_SYNC",
                        "hargaPromo": ex.get("hargaPromo"),
                        "diskon": ex.get("diskon"),
                        "discountType": ex.get("discountType"),
                        "acara": ex.get("acara"),
                        "fromDate": ex.get("fromDate"),
                        "toDate": ex.get("toDate"),
                        "promoFileName": source_file_clean,
                        "stok": ex.get("stok", 0),
                        "updatedAt": now_iso,
                        "createdAt": ex.get("createdAt") or now_iso,
                    }
                else:
                    p_item = {
                        "sku": sku_str,
                        "barcode": ex.get("barcode") or item.get("barcode"),
                        "article": final_article,
                        "description": final_desc,
                        "brand": final_brand,
                        "dept": final_dept,
                        "color": ex.get("color") or item.get("color"),
                        "size": ex.get("size") or item.get("size"),
                        "imageUrl": ex.get("imageUrl"),
                        "images": ex.get("images") or [],
                        "hargaNormal": normal_price,
                        "hargaNormalSource": "PROMO",
                        "hargaPromo": promo_price if has_real_promo else None,
                        "diskon": raw_diskon if has_real_promo else None,
                        "discountType": raw_tipe_diskon if has_real_promo else None,
                        "acara": raw_acara if has_real_promo else None,
                        "fromDate": eff_from_date if has_real_promo else None,
                        "toDate": eff_to_date if has_real_promo else None,
                        "promoFileName": source_file_clean,
                        "stok": ex.get("stok", 0),
                        "updatedAt": now_iso,
                        "createdAt": ex.get("createdAt") or now_iso,
                    }
                payload_by_sku[sku_str] = p_item

            # Simpan lapisan `ExcelPromo` terlebih dahulu (selalu utuh & cepat!)
            try:
                _upsert_excel_promo_batch(list(excel_active_by_sku.values()), list(excel_normal_skus))
            except Exception as ep_err:
                print(f"  ⚠️ Gagal simpan lapisan ExcelPromo chunk {i // CHUNK_SIZE + 1}: {ep_err}")

            payload = list(payload_by_sku.values())
            try:
                up_res = db.table("Product").upsert(payload, on_conflict="sku").execute()
                total_updated += len(payload)
                print(f"  [Chunk {i // CHUNK_SIZE + 1}] Berhasil memperbarui {len(payload)} produk ({len(excel_active_by_sku)} promo Excel aktif tersimpan).")
            except Exception as up_err:
                saved_safe = 0
                for rec in payload:
                    try:
                        db.table("Product").upsert(rec, on_conflict="sku").execute()
                        saved_safe += 1
                    except Exception:
                        try:
                            rec_safe = dict(rec)
                            rec_safe.pop("barcode", None)
                            db.table("Product").upsert(rec_safe, on_conflict="sku").execute()
                            saved_safe += 1
                        except Exception:
                            pass
                total_updated += saved_safe
                print(f"  [Chunk {i // CHUNK_SIZE + 1} SAFE] Berhasil memperbarui {saved_safe}/{len(payload)} produk promo ({up_err}).")

        return total_updated
    except Exception as e:
        print(f"❌ Gagal memproses file {file_name}: {e}")
        return 0


def _compute_mds_sku8(sku7: str) -> str:
    if len(sku7) == 7 and sku7.isdigit():
        weights = [1, 2, 1, 2, 1, 2, 1]
        s = sum(int(sku7[idx]) * weights[idx] for idx in range(7))
        return f"{sku7}{(10 - (s % 10)) % 10}"
    return sku7


def _load_parsed_rows_from_source(file_url: str, file_name: str = None):
    safe_name = _sanitize_temp_filename(file_name or os.path.basename(unquote(file_url or "")))
    temp_path = f"temp_promo_{uuid.uuid4().hex[:8]}_{safe_name}"
    try:
        raw_url = str(file_url or "").strip()
        turso_rel_path = None
        if raw_url.startswith("turso://"):
            turso_rel_path = unquote(raw_url[len("turso://"):]).lstrip("/")
        elif "/api/storage/" in raw_url:
            turso_rel_path = unquote(raw_url.split("/api/storage/", 1)[1].split("?", 1)[0]).lstrip("/")

        if turso_rel_path:
            raw_bytes = storage_download(turso_rel_path)
            if not raw_bytes:
                raise RuntimeError(f"File tidak ditemukan di Turso Storage: {turso_rel_path}")
            with open(temp_path, "wb") as f:
                f.write(raw_bytes)
        elif raw_url.startswith("http://") or raw_url.startswith("https://"):
            encoded_url = _safe_encode_url(raw_url)
            with httpx.Client(timeout=60, follow_redirects=True) as client:
                res = client.get(encoded_url)
                res.raise_for_status()
                with open(temp_path, "wb") as f:
                    f.write(res.content)
        else:
            temp_path = raw_url
        return parse_promo_file(temp_path)
    finally:
        if os.path.exists(temp_path) and temp_path.startswith("temp_promo_"):
            try:
                os.remove(temp_path)
            except Exception:
                pass


def _lookup_existing_products(candidate_skus: set, candidate_barcodes: set):
    ex_map = {}
    ex_barcode_map = {}
    cols = "sku, barcode, article, brand, dept, color, size, description, hargaNormal, hargaPromo, diskon, discountType, acara, toDate, stok, imageUrl, images, createdAt"
    sku_list = list(candidate_skus)
    bc_list = list(candidate_barcodes)

    for i in range(0, len(sku_list), 400):
        batch = sku_list[i:i + 400]
        try:
            ex_res = db.table("Product").select(cols).in_("sku", batch).execute()
            for row_ex in (ex_res.data or []):
                ex_map[str(row_ex["sku"])] = row_ex
                if row_ex.get("barcode"):
                    ex_barcode_map[str(row_ex["barcode"])] = row_ex
        except Exception as exc:
            print(f"⚠️ Gagal fetch existing SKU preview batch {i}: {exc}")

    for i in range(0, len(bc_list), 400):
        batch = bc_list[i:i + 400]
        try:
            bc_res = db.table("Product").select(cols).in_("barcode", batch).execute()
            for row_bc in (bc_res.data or []):
                ex_map[str(row_bc["sku"])] = row_bc
                if row_bc.get("barcode"):
                    ex_barcode_map[str(row_bc["barcode"])] = row_bc
        except Exception as exc:
            print(f"⚠️ Gagal fetch existing barcode preview batch {i}: {exc}")

    return ex_map, ex_barcode_map


def _next_thursday_promo_window(today_wib: str) -> tuple[str, str]:
    """
    Siklus promo ritel standar: KAMIS -> RABU minggu depannya (+6 hari).
    Jika hari ini sudah Kamis atau hari lain (Jum-Rab) saat upload H-, hitung Kamis terdekat berikutnya.
    """
    base = datetime.strptime(today_wib[:10], "%Y-%m-%d").date()
    # weekday(): Mon=0, Tue=1, Wed=2, Thu=3, Fri=4, Sat=5, Sun=6
    days_ahead = (3 - base.weekday()) % 7
    if days_ahead == 0:
        days_ahead = 7
    start_d = base + timedelta(days=days_ahead)
    end_d = start_d + timedelta(days=6)
    return start_d.strftime("%Y-%m-%d"), end_d.strftime("%Y-%m-%d")


def _resolve_upcoming_period(
    source_names: list[str],
    row_froms: list[str],
    row_tos: list[str],
    folder_name: str,
    today_wib: str,
    explicit_start: str | None = None,
    explicit_end: str | None = None,
) -> tuple[str, str, str, str]:
    """
    Menentukan periode promo H- paling akurat (start_iso, end_iso, effective_launch_iso, source_label):
      1. Prioritas 1: Analisis tanggal & bulan dari NAMA FILE EXCEL (misal '26NOV-02DEC2026', '26 NOV-02 DEC 2026').
      2. Prioritas 2: Kolom tgl_mulai / tgl_akhir di dalam baris isi Excel.
      3. Prioritas 3: Nama folder (ABAIKAN timestamp upload pada folder 'UPCOMING_WA_*' / 'WA_DIRECT_*'!).
      4. Fallback: Siklus ritel standar Kamis terdekat berikutnya -> Rabu minggu depannya (+6 hari).
    """
    fn_starts: list[str] = []
    fn_ends: list[str] = []
    for fname in (source_names or []):
        _, fs, fe = extract_folder_date_info(fname)
        if fs:
            fn_starts.append(fs)
        if fe:
            fn_ends.append(fe)

    valid_row_froms = [d for d in (row_froms or []) if d]
    valid_row_tos = [d for d in (row_tos or []) if d]

    is_wa_timestamp_folder = bool(re.match(r"^(?:UPCOMING_WA|WA_DIRECT)_", (folder_name or "").upper()))
    fld_start, fld_end = (None, None)
    if not is_wa_timestamp_folder:
        if explicit_start:
            fld_start = explicit_start
        if explicit_end:
            fld_end = explicit_end
        if not fld_start or not fld_end:
            _, s_f, e_f = extract_folder_date_info(folder_name or "")
            fld_start = fld_start or s_f
            fld_end = fld_end or e_f

    period_source = "NEXT_THURSDAY_FALLBACK"
    start_iso: str | None = None
    end_iso: str | None = None

    if fn_starts:
        future_fn = [d for d in fn_starts if d > today_wib]
        start_iso = min(future_fn) if future_fn else min(fn_starts)
        end_iso = max(fn_ends) if fn_ends else None
        period_source = "FILENAME"
    elif valid_row_froms:
        future_rf = [d for d in valid_row_froms if d > today_wib]
        start_iso = min(future_rf) if future_rf else min(valid_row_froms)
        end_iso = max(valid_row_tos) if valid_row_tos else None
        period_source = "EXCEL_ROWS"
    elif fld_start:
        start_iso = fld_start
        end_iso = fld_end
        period_source = "FOLDER_NAME"
    else:
        start_iso, end_iso = _next_thursday_promo_window(today_wib)
        period_source = "NEXT_THURSDAY_FALLBACK"

    if start_iso and not end_iso:
        try:
            d0 = datetime.strptime(start_iso[:10], "%Y-%m-%d").date()
            end_iso = (d0 + timedelta(days=6)).strftime("%Y-%m-%d")
        except Exception:
            end_iso = start_iso

    # Pastikan effectiveLaunchDate untuk mode H- tidak jatuh mundur sebelum hari Kamis target jika nama file pakai tgl lampau
    effective_launch = start_iso
    if effective_launch and effective_launch <= today_wib:
        # Jika hari ini bukan Kamis dan tanggal dari file <= hari ini, geser jadwal auto-launch ke Kamis berikutnya
        today_dt = datetime.strptime(today_wib[:10], "%Y-%m-%d").date()
        if today_dt.weekday() != 3:
            next_thu, _ = _next_thursday_promo_window(today_wib)
            effective_launch = next_thu

    return start_iso, end_iso, effective_launch, period_source


def build_upcoming_promo_preview(
    files_to_process: list,
    folder_name: str,
    start_date: str = None,
    end_date: str = None,
    preloaded_rows: dict = None,
):
    """
    MODE PERSIAPAN POP (H-2 / H-1 — 100% READ-ONLY TERHADAP DB KASIR):
    Mem-parsing seluruh file promo mendatang dan membandingkannya dengan promo berjalan,
    lalu mengunggah JSON siap tampil ke `analytics/upcoming-promo.json` di Turso Storage.
    """
    print("=" * 60)
    print(f"🏷️ [PERSIAPAN POP H-2/H-1] Menyusun pratinjau promo '{folder_name}' tanpa mengubah DB berjalan...")
    print("=" * 60)

    all_parsed = []
    source_names = []
    preloaded_rows = preloaded_rows or {}
    for f in files_to_process:
        fname = f.get("name") or os.path.basename(unquote(f.get("url", "")))
        source_names.append(fname)
        try:
            if fname in preloaded_rows:
                rows = preloaded_rows[fname]
            elif f.get("url") in preloaded_rows:
                rows = preloaded_rows[f["url"]]
            else:
                rows = _load_parsed_rows_from_source(f["url"], fname)
            for r in rows:
                r["_source_file"] = fname
            all_parsed.extend(rows)
            print(f"  📄 {fname}: {len(rows):,} baris promo terbaca.")
        except Exception as e:
            print(f"  ⚠️ Gagal parsing {fname}: {e}")

    if not all_parsed:
        print("ℹ️ Tidak ada baris promo pada folder draft ini.")
        return 0

    cand_skus, cand_bcs = set(), set()
    for x in all_parsed:
        s = str(x.get("sku") or "").strip()
        if s:
            cand_skus.add(s)
            if len(s) == 7 and s.isdigit():
                cand_skus.add(_compute_mds_sku8(s))
            if len(s) >= 12 and s.isdigit():
                cand_bcs.add(s)
        if x.get("barcode"):
            cand_bcs.add(str(x["barcode"]).strip())

    ex_map, ex_barcode_map = _lookup_existing_products(cand_skus, cand_bcs)
    today_wib = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")

    # Tentukan periode promo sejati dari NAMA FILE EXCEL & baris Excel (bukan timestamp upload folder WA!)
    raw_row_froms = [_normalize_iso_date(r.get("tgl_mulai")) for r in all_parsed if r.get("tgl_mulai")]
    raw_row_tos = [_normalize_iso_date(r.get("tgl_akhir")) for r in all_parsed if r.get("tgl_akhir")]
    resolved_from, resolved_to, effective_launch, period_source = _resolve_upcoming_period(
        source_names=source_names,
        row_froms=[d for d in raw_row_froms if d],
        row_tos=[d for d in raw_row_tos if d],
        folder_name=folder_name,
        today_wib=today_wib,
        explicit_start=start_date,
        explicit_end=end_date,
    )
    print(f"📅 Periode promo terdeteksi ({period_source}): {resolved_from} s/d {resolved_to} | Auto-Aktif: {effective_launch} 00:00 WIB")

    variant_by_sku = {}
    min_from_date = resolved_from
    max_to_date = resolved_to

    for item in all_parsed:
        sku_str = str(item.get("sku") or "").strip()
        ex = ex_map.get(sku_str)
        if not ex and len(sku_str) == 7 and sku_str.isdigit():
            sku8 = _compute_mds_sku8(sku_str)
            if sku8 in ex_map:
                ex = ex_map[sku8]
                sku_str = sku8
        if not ex and item.get("barcode") and str(item["barcode"]) in ex_barcode_map:
            ex = ex_barcode_map[str(item["barcode"])]
            sku_str = str(ex["sku"])
        if not ex and len(sku_str) >= 12 and sku_str in ex_barcode_map:
            ex = ex_barcode_map[sku_str]
            sku_str = str(ex["sku"])

        ex = ex or {}
        next_promo = item.get("harga_promo") if item.get("is_promo") else None
        next_diskon = item.get("diskon") or (f"SP {next_promo}" if next_promo else None)
        if not next_promo and not next_diskon and not item.get("tipe_diskon"):
            continue

        cur_to = (ex.get("toDate") or "").strip()[:10]
        cur_active = bool(
            (ex.get("hargaPromo") or ex.get("diskon"))
            and (not cur_to or cur_to >= today_wib)
        )
        cur_promo = ex.get("hargaPromo") if cur_active else None
        cur_diskon = ex.get("diskon") if cur_active else None

        if not cur_active:
            status_change = "NEW_PROMO"
        elif (next_promo and cur_promo and abs(float(next_promo) - float(cur_promo)) > 0.5) or (
            next_diskon and cur_diskon and str(next_diskon).strip().upper() != str(cur_diskon).strip().upper()
        ):
            status_change = "PRICE_CHANGE"
        else:
            status_change = "CONTINUED"

        f_dt = item.get("tgl_mulai") or resolved_from
        t_dt = item.get("tgl_akhir") or resolved_to

        desc = (ex.get("description") or item.get("description") or f"Produk {sku_str}").strip()
        raw_ex_art = str(ex.get("article") or item.get("article") or "").strip()
        if raw_ex_art.upper() in ("", "0", "00", "000", "-", "--", "NONE", "NULL", "N/A", "PRODUK BARU") or "DUMMY" in raw_ex_art.upper():
            raw_ex_art = ""
        art = (raw_ex_art or desc.split(":")[0].strip() or sku_str).strip()
        is_row_promo = bool(item.get("is_promo"))
        raw_acara = item.get("acara") or (item.get("sumber_sheet") if is_row_promo else None)
        if raw_acara and any(k in str(raw_acara).upper() for k in ["NORMAL", "REGULAR"]):
            raw_acara = None

        raw_tipe_diskon = item.get("tipe_diskon") if is_row_promo else None
        if raw_tipe_diskon and any(k in str(raw_tipe_diskon).upper() for k in ["NORMAL", "REGULAR"]):
            raw_tipe_diskon = None

        raw_diskon = next_diskon if is_row_promo else None
        if raw_diskon and any(k in str(raw_diskon).upper() for k in ["NORMAL", "REGULAR"]):
            raw_diskon = None

        promo_price = float(next_promo) if (next_promo is not None and is_row_promo) else None
        normal_price = float(item.get("harga_normal") or ex.get("hargaNormal") or 0)
        if promo_price is not None and normal_price > 0 and promo_price >= normal_price:
            promo_price = None

        has_real_promo = bool(promo_price or raw_diskon or raw_tipe_diskon or raw_acara)

        variant_by_sku[sku_str] = {
            "sku": sku_str,
            "barcode": ex.get("barcode") or item.get("barcode"),
            "article": art,
            "description": desc,
            "brand": ex.get("brand") or item.get("brand") or "SUKO",
            "dept": ex.get("dept") or item.get("dept") or "DEPARTEMEN LAINNYA",
            "color": ex.get("color") or item.get("color") or "",
            "size": ex.get("size") or item.get("size") or "",
            "stok": int(ex.get("stok") or 0),
            "imageUrl": ex.get("imageUrl"),
            "hargaNormal": normal_price,
            "currentPromo": float(cur_promo) if cur_promo is not None else None,
            "currentDiskon": cur_diskon,
            "nextHargaPromo": promo_price if has_real_promo else None,
            "nextDiskon": raw_diskon if has_real_promo else None,
            "nextDiscountType": raw_tipe_diskon if has_real_promo else None,
            "nextAcara": raw_acara if has_real_promo else None,
            "nextFromDate": f_dt if has_real_promo else None,
            "nextToDate": t_dt if has_real_promo else None,
            "sourceFile": item.get("_source_file"),
            "statusChange": status_change if has_real_promo else "NORMAL",
        }

    # Kelompokkan per Parent Artikel agar crew mudah cek & cetak POP
    article_groups = {}
    for v in variant_by_sku.values():
        key = v["article"]
        grp = article_groups.get(key)
        if not grp:
            grp = {
                "article": key,
                "description": v["description"].split(":")[0].strip(),
                "brand": v["brand"],
                "dept": v["dept"],
                "imageUrl": v["imageUrl"],
                "totalStok": 0,
                "variantCount": 0,
                "hargaNormal": v["hargaNormal"],
                "currentPromo": v["currentPromo"],
                "currentDiskon": v["currentDiskon"],
                "nextHargaPromo": v["nextHargaPromo"],
                "nextDiskon": v["nextDiskon"],
                "nextDiscountType": v["nextDiscountType"],
                "nextAcara": v["nextAcara"],
                "nextFromDate": v["nextFromDate"],
                "nextToDate": v["nextToDate"],
                "sourceFile": v["sourceFile"],
                "statusChange": v["statusChange"],
                "variants": [],
            }
            article_groups[key] = grp
        grp["totalStok"] += v["stok"]
        grp["variantCount"] += 1
        if not grp["imageUrl"] and v["imageUrl"]:
            grp["imageUrl"] = v["imageUrl"]
        if v["statusChange"] == "NEW_PROMO" and grp["statusChange"] == "CONTINUED":
            grp["statusChange"] = "NEW_PROMO"
        elif v["statusChange"] == "PRICE_CHANGE":
            grp["statusChange"] = "PRICE_CHANGE"
        grp["variants"].append(v)

    priority_rank = {"NEW_PROMO": 0, "PRICE_CHANGE": 1, "CONTINUED": 2}
    articles = list(article_groups.values())
    articles.sort(
        key=lambda a: (
            0 if a["totalStok"] > 0 else 1,
            priority_rank.get(a["statusChange"], 9),
            -a["totalStok"],
            a["description"],
        )
    )

    summary = {
        "newPromo": sum(1 for a in articles if a["statusChange"] == "NEW_PROMO"),
        "priceChange": sum(1 for a in articles if a["statusChange"] == "PRICE_CHANGE"),
        "continued": sum(1 for a in articles if a["statusChange"] == "CONTINUED"),
        "withStock": sum(1 for a in articles if a["totalStok"] > 0),
    }

    payload = {
        "success": True,
        "mode": "UPCOMING_POP_DRAFT",
        "folderName": folder_name,
        "sourceFolder": folder_name,
        "fromDate": min_from_date,
        "toDate": max_to_date,
        "effectiveLaunchDate": effective_launch,
        "autoLaunchAtWib": f"{effective_launch} 00:00 WIB" if effective_launch else None,
        "periodSource": period_source,
        "autoActivatedAt": None,
        "generatedAt": datetime.now(timezone.utc).isoformat(),
        "sourceFiles": source_names,
        "totalSkus": len(variant_by_sku),
        "totalArticles": len(articles),
        "summary": summary,
        "articles": articles,
    }

    raw_bytes = json.dumps(payload, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
    supa_url, supa_key = _supabase_credentials()
    _storage_upload(supa_url, supa_key, "analytics/upcoming-promo.json", raw_bytes, "application/json", "120")
    print(
        f"✅ Draf POP tersimpan aman di Turso Storage `analytics/upcoming-promo.json` "
        f"({len(raw_bytes)/1024:.1f} KB, {len(articles):,} Artikel, {len(variant_by_sku):,} SKU, "
        f"Periode {min_from_date} s/d {max_to_date}, Auto-Aktif {effective_launch} 00:00 WIB). Promo berjalan 100% aman!"
    )
    return len(articles)


def auto_activate_upcoming_if_due():
    """
    AUTO-LAUNCH PROMO KAMIS (00:00 WIB):
    Membaca draf H- di `analytics/upcoming-promo.json`. Jika hari ini WIB >= effectiveLaunchDate
    dan folder tersebut belum pernah dipromosikan, langsung menerapkan seluruh file Excel-nya ke DB kasir,
    membersihkan promo periode lama yang sudah habis, dan menandai status aktif anti-dobel.
    """
    today_wib = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")
    print("=" * 60)
    print(f"⏰ [AUTO-LAUNCH KAMIS] Memeriksa draf promo H- pada {today_wib} WIB...")
    print("=" * 60)

    raw_draft = storage_download("analytics/upcoming-promo.json")
    if not raw_draft:
        print("ℹ️ Tidak ada draf `analytics/upcoming-promo.json`. Selesai.")
        return False

    try:
        draft = json.loads(raw_draft.decode("utf-8"))
    except Exception as exc:
        print(f"⚠️ Gagal membaca JSON draf upcoming: {exc}")
        return False

    folder = str(draft.get("sourceFolder") or draft.get("folderName") or "").strip()
    launch_date = str(draft.get("effectiveLaunchDate") or draft.get("fromDate") or "").strip()[:10]
    if not folder or not launch_date:
        print("ℹ️ Draf tidak memiliki folder atau tanggal launching yang valid.")
        return False

    if draft.get("autoActivatedAt"):
        print(f"✅ Draf '{folder}' sudah diaktifkan otomatis sebelumnya pada {draft.get('autoActivatedAt')}. Lewati.")
        return False

    # Cek lock di logs/upcoming-auto-promoted.json
    raw_lock = storage_download("logs/upcoming-auto-promoted.json")
    if raw_lock:
        try:
            lock_data = json.loads(raw_lock.decode("utf-8"))
            if (
                lock_data.get("folder") == folder
                and lock_data.get("completedAt")
            ):
                print(f"✅ Lock mencatat '{folder}' sudah tuntas aktif ({lock_data.get('completedAt')}). Lewati.")
                return False
        except Exception:
            pass

    if today_wib < launch_date:
        print(f"🛡️ Belum hari-H launching ({today_wib} < {launch_date}). Promo kasir hari ini tetap dipertahankan!")
        return False

    batch_files = _list_files_in_promo_folder(folder)
    if not batch_files:
        print(f"⚠️ Folder PROMO/{folder} tidak memiliki file Excel.")
        return False

    print(f"🚀 HARI-H TIBA ({today_wib} >= {launch_date})! Mengaktifkan otomatis {len(batch_files)} file dari PROMO/{folder}...")
    _cleanup_expired_promos_wib(today_wib)

    grand_total = 0
    for f in batch_files:
        grand_total += process_single_promo_file(
            f["url"],
            f["name"],
            force_apply=True,
            today_wib=today_wib,
        )

    now_iso = datetime.now(timezone.utc).isoformat()
    draft["autoActivatedAt"] = now_iso
    try:
        supa_url, supa_key = _supabase_credentials()
        _storage_upload(
            supa_url,
            supa_key,
            "analytics/upcoming-promo.json",
            json.dumps(draft, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
            "application/json",
            "60",
        )
        lock_payload = {
            "folder": folder,
            "launchDate": launch_date,
            "fromDate": draft.get("fromDate"),
            "toDate": draft.get("toDate"),
            "completedAt": now_iso,
            "updatedProducts": grand_total,
            "fileCount": len(batch_files),
        }
        storage_upload(
            "logs/upcoming-auto-promoted.json",
            json.dumps(lock_payload, ensure_ascii=False).encode("utf-8"),
            "application/json",
        )
    except Exception as save_err:
        print(f"⚠️ Gagal menulis lock auto-launch: {save_err}")

    if grand_total > 0:
        log_sync_history(f"Auto-Launch Promo Kamis ({len(batch_files)} file • {draft.get('fromDate')} s/d {draft.get('toDate')})", grand_total, f"turso://PROMO/{folder}")

    print("=" * 60)
    print(f"🎉 [AUTO-LAUNCH SUKSES] {grand_total:,} produk promo resmi aktif hari ini ({today_wib})!")
    print("=" * 60)
    return grand_total > 0


def _preload_files_for_guard(files_list: list) -> tuple[dict, list]:
    """Mem-parsing seluruh file dalam satu batch ke memori untuk verifikasi 3-lapis tanpa unduh ganda."""
    preloaded = {}
    aggregated = []
    for f in files_list:
        fname = f.get("name") or os.path.basename(unquote(f.get("url", "")))
        try:
            rows = _load_parsed_rows_from_source(f["url"], fname)
            preloaded[fname] = rows
            aggregated.extend(rows)
        except Exception as exc:
            print(f"  ⚠️ Gagal preload {fname}: {exc}")
            preloaded[fname] = []
    return preloaded, aggregated


def _cleanup_expired_promos_wib(today_wib: str):
    """Membersihkan promo lama di PostgreSQL yang toDate-nya sudah lewat dari hari ini WIB."""
    try:
        cleanup_res = (
            db.table("Product")
            .update({
                "hargaPromo": None,
                "diskon": None,
                "discountType": None,
                "acara": None,
                "fromDate": None,
                "toDate": None,
            })
            .lt("toDate", today_wib)
            .not_.is_("hargaPromo", "null")
            .execute()
        )
        cleaned_cnt = len(cleanup_res.data) if cleanup_res and getattr(cleanup_res, "data", None) else 0
        if cleaned_cnt > 0:
            print(f"🧹 Membersihkan {cleaned_cnt} produk promo kedaluwarsa (< {today_wib}).")
    except Exception as cln_err:
        print(f"⚠️ Lewati pembersihan promo kedaluwarsa: {cln_err}")
    # Bersihkan juga lapisan ExcelPromo yang toDate-nya sudah lewat dari hari ini WIB
    try:
        ensure_excel_promo_table()
        conn_c = connect_turso(timeout=45)
        try:
            conn_c.execute_batch(
                [('DELETE FROM ExcelPromo WHERE toDate IS NOT NULL AND toDate != "" AND substr(toDate, 1, 10) < ?', (today_wib,))],
                transactional=True,
            )
        finally:
            conn_c.close()
    except Exception as ep_cln_err:
        print(f"⚠️ Lewati pembersihan ExcelPromo kedaluwarsa: {ep_cln_err}")


def run_promo_sync(
    target_file_or_url: str = None,
    explicit_name: str = None,
    upcoming_only: bool = False,
    force_apply: bool = False,
):
    print("=" * 60)
    print("🚀 [PYTHON ENGINE] Memulai Sinkronisasi File Promo")
    print("=" * 60)

    today_wib = datetime.now(timezone(timedelta(hours=7))).strftime("%Y-%m-%d")

    # 1. JALUR SINGLE-FILE / FOLDER BATCH EKSPLISIT (Dipanggil Gmail GAS Webhook / WA Promo / --file=<url>)
    if target_file_or_url:
        folder_name, inferred_name = _extract_storage_folder_from_url(target_file_or_url)
        normalized_url = _safe_encode_url(target_file_or_url)

        # 1A. JALUR FOLDER BATCH EKSPLISIT (contoh: turso://PROMO/WA_DIRECT_... atau turso://PROMO/UPCOMING_WA_...)
        if folder_name and not inferred_name and not explicit_name:
            batch_files = _list_files_in_promo_folder(folder_name)
            if not batch_files:
                print(f"⚠️ Folder batch PROMO/{folder_name} kosong — tidak ada file Excel untuk diproses.")
                return
            print(f"📁 [BATCH FOLDER EKSPLISIT] PROMO/{folder_name} ({len(batch_files)} file) | upcoming={upcoming_only} | force={force_apply}")
            _, fld_start, fld_end = extract_folder_date_info(folder_name)

            if upcoming_only:
                build_upcoming_promo_preview(
                    batch_files,
                    folder_name,
                    start_date=fld_start,
                    end_date=fld_end,
                )
                return

            preloaded, agg_rows = _preload_files_for_guard(batch_files)
            if not force_apply:
                guard = detect_promo_launch_window(
                    agg_rows,
                    file_name=batch_files[0]["name"],
                    folder_name=folder_name,
                    today_wib=today_wib,
                    all_file_names=[f["name"] for f in batch_files],
                )
                if guard["is_future"]:
                    print(
                        f"🛡️ Auto-Guard 3-Lapis ({guard['reason']}): Batch '{folder_name}' mulai {guard['start_date']} "
                        f"(> {today_wib}). Dialihkan ke Draf POP (/promo-mendatang)!"
                    )
                    build_upcoming_promo_preview(
                        batch_files,
                        folder_name,
                        start_date=guard.get("start_date"),
                        end_date=guard.get("end_date"),
                        preloaded_rows=preloaded,
                    )
                    return

            grand_total = 0
            for f in batch_files:
                grand_total += process_single_promo_file(
                    f["url"],
                    f["name"],
                    parsed_data=preloaded.get(f["name"]),
                    force_apply=force_apply,
                    today_wib=today_wib,
                )
            print("=" * 60)
            print(f"🎉 [SUKSES BATCH EKSPLISIT] Total {grand_total} produk diperbarui dari {len(batch_files)} file ({folder_name})!")
            print("=" * 60)
            if grand_total > 0:
                # Jika batch ini merupakan promosi dari folder UPCOMING_*, bersihkan promo kedaluwarsa & tandai auto-promoted selesai!
                if folder_name.upper().startswith("UPCOMING_"):
                    _cleanup_expired_promos_wib(today_wib)
                    try:
                        now_iso = datetime.now(timezone.utc).isoformat()
                        raw_d = storage_download("analytics/upcoming-promo.json")
                        if raw_d:
                            d_obj = json.loads(raw_d.decode("utf-8"))
                            if d_obj.get("sourceFolder") == folder_name or d_obj.get("folderName") == folder_name:
                                d_obj["autoActivatedAt"] = now_iso
                                supa_url, supa_key = _supabase_credentials()
                                _storage_upload(
                                    supa_url,
                                    supa_key,
                                    "analytics/upcoming-promo.json",
                                    json.dumps(d_obj, separators=(",", ":"), ensure_ascii=False).encode("utf-8"),
                                    "application/json",
                                    "60",
                                )
                        storage_upload(
                            "logs/upcoming-auto-promoted.json",
                            json.dumps(
                                {
                                    "folder": folder_name,
                                    "completedAt": now_iso,
                                    "updatedProducts": grand_total,
                                    "fileCount": len(batch_files),
                                },
                                ensure_ascii=False,
                            ).encode("utf-8"),
                            "application/json",
                        )
                    except Exception:
                        pass
                log_sync_history(f"WA Promo ({len(batch_files)} file • {folder_name})", grand_total, normalized_url)
            else:
                print("ℹ️ 0 produk promo berubah — lewati pencatatan SyncHistory.")
            return

        fname = explicit_name or inferred_name or os.path.basename(unquote(target_file_or_url))

        if upcoming_only:
            files_for_preview = _list_files_in_promo_folder(folder_name) if folder_name else []
            if not any(f["name"] == fname for f in files_for_preview):
                files_for_preview.append({"name": fname, "url": normalized_url})
            _, fld_start, fld_end = extract_folder_date_info(folder_name or fname)
            build_upcoming_promo_preview(
                files_for_preview,
                folder_name or fname,
                start_date=fld_start,
                end_date=fld_end,
            )
            return

        print(f"🔎 [Auto-Guard 3-Lapis] Memeriksa kelayakan promo '{fname}' (Folder/Subject: '{folder_name or '-'}')...")
        rows = _load_parsed_rows_from_source(normalized_url, fname)
        guard = detect_promo_launch_window(
            rows,
            file_name=fname,
            folder_name=folder_name or "",
            today_wib=today_wib,
        )

        if guard["is_future"] and not force_apply:
            print(
                f"🛡️ Auto-Guard 3-Lapis ({guard['reason']}): File '{fname}' mulai {guard['start_date']} "
                f"(> {today_wib}). Dialihkan ke Draf POP (/promo-mendatang) tanpa menyentuh promo kasir!"
            )
            files_for_preview = _list_files_in_promo_folder(folder_name) if folder_name else []
            if not any(f["name"] == fname for f in files_for_preview):
                files_for_preview.append({"name": fname, "url": normalized_url})
            build_upcoming_promo_preview(
                files_for_preview,
                folder_name or fname,
                start_date=guard.get("start_date"),
                end_date=guard.get("end_date"),
                preloaded_rows={fname: rows},
            )
            return

        print(f"✅ Terverifikasi aktif ({guard['reason']}). Menerapkan '{fname}' ke Product DB...")
        total = process_single_promo_file(
            normalized_url,
            fname,
            parsed_data=rows,
            force_apply=force_apply,
            today_wib=today_wib,
        )
        if total > 0:
            log_sync_history(fname, total)
        else:
            print("ℹ️ Tidak ada baris promo yang diperbarui — lewati pencatatan SyncHistory.")
        return

    # 2. JALUR FOLDER PROMO DI SUPABASE STORAGE (PROMO/)
    print("🔍 Mencari folder promo di Supabase Storage (PROMO/)...")
    folders = list_promo_folders_from_storage()

    if not folders:
        files_fallback = get_latest_promo_files_from_storage()
        if not files_fallback:
            print("ℹ️ Tidak ada file promo yang ditemukan di Storage.")
            return
        if upcoming_only:
            build_upcoming_promo_preview(files_fallback, "PROMO Draft")
            return
        preloaded, agg_rows = _preload_files_for_guard(files_fallback)
        guard = detect_promo_launch_window(
            agg_rows,
            file_name=files_fallback[0]["name"],
            folder_name="PROMO",
            today_wib=today_wib,
            all_file_names=[f["name"] for f in files_fallback],
        )
        if guard["is_future"] and not force_apply:
            print(
                f"🛡️ Auto-Guard 3-Lapis ({guard['reason']}): Berkas promo mulai {guard['start_date']} "
                f"(> {today_wib}). Dialihkan ke Persiapan POP (/promo-mendatang)!"
            )
            build_upcoming_promo_preview(
                files_fallback,
                "PROMO Draft",
                start_date=guard.get("start_date"),
                end_date=guard.get("end_date"),
                preloaded_rows=preloaded,
            )
            return
        grand_total = sum(
            process_single_promo_file(
                f["url"],
                f["name"],
                parsed_data=preloaded.get(f["name"]),
                force_apply=force_apply,
                today_wib=today_wib,
            )
            for f in files_fallback
        )
        _cleanup_expired_promos_wib(today_wib)
        if grand_total > 0:
            log_sync_history(f"Batch Promo ({len(files_fallback)} file)", grand_total)
        return

    # MODE PERSIAPAN POP KHUSUS (--upcoming)
    if upcoming_only:
        top = folders[0]
        build_upcoming_promo_preview(top["files"], top["name"], top.get("start_date"), top.get("end_date"))
        return

    # AUTO-GUARD 3-LAPIS UNTUK FOLDER BATCH:
    # Cek Lapis 3 (Tag/Subject folder), dan jika lolos cek Lapis 1 (Isi `tgl_mulai` Excel) + Lapis 2 (Nama file)
    active_folder = None
    active_preloaded = None
    for fld in folders:
        is_future_tag_or_folder = bool(
            fld["is_upcoming_tag"] or (fld.get("start_date") and fld["start_date"] > today_wib)
        )
        if is_future_tag_or_folder and not force_apply:
            print(
                f"🛡️ Auto-Guard H-2/H-1 (Folder/Subject): '{fld['name']}' belum mulai "
                f"({fld.get('start_date')} > {today_wib}). Dialihkan ke Persiapan POP!"
            )
            build_upcoming_promo_preview(fld["files"], fld["name"], fld.get("start_date"), fld.get("end_date"))
            continue

        preloaded, agg_rows = _preload_files_for_guard(fld["files"])
        guard = detect_promo_launch_window(
            agg_rows,
            file_name=fld["files"][0]["name"],
            folder_name=fld["name"],
            today_wib=today_wib,
            all_file_names=[f["name"] for f in fld["files"]],
        )
        if guard["is_future"] and not force_apply:
            print(
                f"🛡️ Auto-Guard 3-Lapis ({guard['reason']}): Folder '{fld['name']}' ternyata promo mendatang "
                f"(mulai {guard.get('start_date')} > {today_wib}). Dialihkan ke Persiapan POP (/promo-mendatang)!"
            )
            build_upcoming_promo_preview(
                fld["files"],
                fld["name"],
                start_date=guard.get("start_date"),
                end_date=guard.get("end_date"),
                preloaded_rows=preloaded,
            )
            continue

        active_folder = fld
        active_preloaded = preloaded
        break

    if not active_folder:
        print("ℹ️ Tidak ada folder promo aktif hari ini untuk ditimpa ke Product DB.")
        return

    files_to_process = active_folder["files"]
    print(f"📦 Memproses folder aktif '{active_folder['name']}' ({len(files_to_process)} file)...")
    grand_total = 0
    for f in files_to_process:
        grand_total += process_single_promo_file(
            f["url"],
            f["name"],
            parsed_data=(active_preloaded or {}).get(f["name"]),
            force_apply=force_apply,
            today_wib=today_wib,
        )

    print("=" * 60)
    print(f"🎉 [SUKSES BATCH] Total {grand_total} produk berhasil diperbarui dari {len(files_to_process)} file!")
    print("=" * 60)

    _cleanup_expired_promos_wib(today_wib)

    if grand_total > 0:
        log_sync_history(f"Batch Promo ({len(files_to_process)} file)", grand_total)
    else:
        print("ℹ️ 0 produk promo berubah — lewati pencatatan SyncHistory.")


if __name__ == "__main__":
    file_arg = None
    name_arg = None
    upcoming_flag = False
    force_flag = False
    auto_activate_flag = False

    for arg in sys.argv[1:]:
        if arg.startswith("--file="):
            file_arg = arg.split("=", 1)[1]
        elif arg.startswith("--name="):
            name_arg = arg.split("=", 1)[1]
        elif arg == "--upcoming":
            upcoming_flag = True
        elif arg == "--force-apply":
            force_flag = True
        elif arg == "--auto-activate-if-due":
            auto_activate_flag = True

    if auto_activate_flag:
        auto_activate_upcoming_if_due()
    else:
        run_promo_sync(file_arg, name_arg, upcoming_only=upcoming_flag, force_apply=force_flag)
