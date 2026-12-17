"""
sync_suko_live_prices.py
===============================================================================
MESIN SINKRON HARGA NORMAL & PROMO LIVE SUKO (50 WORKER PARALEL — JAM 10:05 WIB)
Arsitektur: PYTHON YANG MIKIR, VERCEL HANYA DISPLAY.

Tujuan:
- Berjalan otomatis setiap pagi jam 10:05 WIB (tepat 5 menit setelah toko buka
  jam 10:00 WIB dan sistem kasir memuat perubahan harga/promo mingguan baru).
- Mengelompokkan seluruh produk SUKO aktif (`stok > 0`) per `(article, color)`
  sehingga hanya perlu mem-ping 1 SKU perwakilan per warna (~1.200–1.600 warna)
  dengan 50 worker paralel (< 45 detik total!).
- Memakai parser promo resmi `storehub_live_engine.py` (`query_detail`,
  `query_promotion_checked`, `classify_mds_promotion_rows`) agar harga normal &
  promo di `Product` dan `CatalogArticle` 100% SAMA PERSIS seperti mesin kasir!
===============================================================================
"""

import argparse
import os
import sys
import threading
import time
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime, timezone, timedelta
from typing import Any, Dict, List, Optional, Tuple

from dotenv import load_dotenv

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(line_buffering=True)

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
load_dotenv()
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env"))
load_dotenv(os.path.join(os.path.dirname(__file__), "..", ".env.local"))

from turso_db import connect_turso, is_turso_configured  # noqa: E402
from storehub_live_engine import (  # noqa: E402
    classify_mds_promotion_rows,
    get_storehub_cookie,
    parse_retail_price,
    query_detail,
    query_promotion_checked,
    resolve_action_hashes,
    utc_iso_now,
)


def _norm_price(val: Any) -> int:
    try:
        n = int(round(float(val or 0)))
        if n >= 1_000_000_000:
            n = int(round(n / 1_000_000))
        return max(0, n)
    except Exception:
        return 0


def run_suko_live_price_sync(workers: int = 40, include_oos: bool = False, max_minutes: int = 8) -> Dict[str, Any]:
    t0 = time.time()
    workers = max(4, min(50, int(workers)))
    print("=" * 80)
    print(f"💰 [SUKO LIVE PRICE & PROMO SYNC — {workers} WORKER | JAM BUKA TOKO]")
    print("=" * 80)

    if not is_turso_configured():
        raise RuntimeError("TURSO_DATABASE_URL / TURSO_AUTH_TOKEN belum dikonfigurasi.")

    # 1. Ambil seluruh SKU SUKO aktif (`stok > 0`, atau semua jika include_oos=True)
    #    Hindari ORDER BY di SQL agar tidak full-sort 328rb baris di Turso (sortir di RAM Python < 5ms!)
    #    + retry 3x otomatis jika Turso cold-start.
    rows = []
    stok_clause = "" if include_oos else "AND COALESCE(stok, 0) > 0"
    last_db_err = None
    for attempt in range(1, 4):
        conn = connect_turso(timeout=90)
        cur = conn.cursor()
        try:
            cur.execute(
                f'''
                SELECT sku, barcode, article, color, stok,
                       "hargaNormal", "hargaPromo", diskon, "discountType", acara, "toDate",
                       description, brand, "hargaNormalSource"
                FROM "Product"
                WHERE (UPPER(COALESCE(brand, '')) LIKE '%SUKO%' OR UPPER(COALESCE(dept, '')) LIKE '%SUKO%')
                  {stok_clause}
                '''
            )
            rows = cur.fetchall()
            last_db_err = None
            break
        except Exception as e:
            last_db_err = e
            print(f"⚠️ [TURSO RETRY {attempt}/3] Gagal baca daftar SUKO: {e}")
            time.sleep(3 * attempt)
        finally:
            cur.close()
            conn.close()
    if last_db_err is not None:
        raise last_db_err

    # Sortir di memori Python (super cepat, 0 beban DB)
    rows.sort(key=lambda r: (str(r[2] or ""), str(r[3] or ""), -int(r[4] or 0)))

    if not rows:
        print("⚠️ Tidak ada produk SUKO aktif yang perlu disinkronkan.")
        return {"success": True, "groups": 0, "updatedSkus": 0}

    # Kelompokkan per (article, color) agar 1 warna cukup di-ping 1x untuk seluruh size-nya!
    groups: Dict[Tuple[str, str], List[Dict[str, Any]]] = defaultdict(list)
    for r in rows:
        sku = str(r[0] or "").strip()
        if not sku:
            continue
        art = str(r[2] or "").strip().upper()
        if art in ("", "0", "00", "000", "-", "ITEM TIDAK DIGUNAKAN", "SUKO123"):
            art = ""
        col = str(r[3] or "DEFAULT").strip().upper()
        g_key = (art or sku, col)
        groups[g_key].append({
            "sku": sku,
            "barcode": str(r[1] or "").strip(),
            "article": art,
            "color": col,
            "stok": int(r[4] or 0),
            "hargaNormal": _norm_price(r[5]),
            "hargaPromo": _norm_price(r[6]) if r[6] is not None else None,
            "diskon": str(r[7] or "").strip() or None,
            "discountType": str(r[8] or "").strip() or None,
            "acara": str(r[9] or "").strip() or None,
            "toDate": str(r[10] or "").strip() or None,
            "description": str(r[11] or "").strip() or "",
            "brand": str(r[12] or "SUKO").strip() or "SUKO",
            "hargaSource": str(r[13] or "").strip() or "",
        })

    group_list = list(groups.items())
    print(f"📦 Total {len(rows):,} SKU SUKO aktif dikelompokkan menjadi {len(group_list):,} grup (Artikel × Warna).")

    today_wib_str = (datetime.now(timezone.utc) + timedelta(hours=7)).strftime("%Y-%m-%d")

    # 1B. Muat seluruh lapisan promo aktif dari tabel `ExcelPromo` agar deteksi selisih selalu akurat
    excel_promo_map: Dict[str, Dict[str, Any]] = {}
    try:
        conn_ep = connect_turso(timeout=45)
        cur_ep = conn_ep.cursor()
        try:
            cur_ep.execute(
                '''SELECT sku, hargaNormal, hargaPromo, diskon, acara, fromDate, toDate
                   FROM ExcelPromo
                   WHERE (toDate IS NULL OR toDate = '' OR substr(toDate, 1, 10) >= ?)
                     AND (fromDate IS NULL OR fromDate = '' OR substr(fromDate, 1, 10) <= ?)''',
                (today_wib_str, today_wib_str),
            )
            for er in cur_ep.fetchall():
                esku = str(er[0] or "").strip()
                if esku:
                    excel_promo_map[esku] = {
                        "hargaNormal": _norm_price(er[1]),
                        "hargaPromo": _norm_price(er[2]) if er[2] else None,
                        "diskon": str(er[3] or "").strip() or None,
                        "acara": str(er[4] or "").strip() or None,
                        "fromDate": str(er[5] or "").strip() or None,
                        "toDate": str(er[6] or "").strip() or None,
                    }
            print(f"📑 Lapisan ExcelPromo aktif terbaca: {len(excel_promo_map):,} SKU.")
        finally:
            cur_ep.close()
            conn_ep.close()
    except Exception as ep_load_err:
        print(f"ℹ️ Tabel ExcelPromo belum tersedia / kosong ({ep_load_err}).")

    # 2. Ambil cookie sesi SUKO segar
    cookie = get_storehub_cookie("suko", force_refresh=True) or get_storehub_cookie("suko", force_refresh=False)
    if not cookie or "mso_session=" not in cookie:
        print("⚠️ Gagal membuka sesi server toko — sinkron harga pagi dilewati aman (DB tidak diubah).")
        return {"success": False, "reason": "NO_SESSION"}

    resolve_action_hashes(cookie=cookie)

    # Probe 1 SKU pertama untuk cek apakah server toko sudah buka/online
    first_rep = group_list[0][1][0]
    probe = query_detail("sku", first_rep["sku"], cookie, "suko", timeout=6.0)
    if probe.get("offline"):
        print("⚠️ Server toko sedang offline / belum buka. Data harga DB tetap aman tidak diubah.")
        return {"success": False, "reason": "STORE_OFFLINE"}

    cookie_lock = threading.Lock()
    cookie_box = [cookie]
    offline_hits = [0]
    stop_ev = threading.Event()

    sku_updates: List[Tuple[Any, ...]] = []
    mismatch_records: List[Tuple[Any, ...]] = []
    resolved_skus: List[str] = []
    changed_articles: set = set()
    checked_groups = 0
    promo_found_groups = 0
    promo_cleared_groups = 0
    res_lock = threading.Lock()

    def _sync_one_group(g_key: Tuple[str, str], members: List[Dict[str, Any]]) -> None:
        nonlocal checked_groups, promo_found_groups, promo_cleared_groups
        if stop_ev.is_set() or (time.time() - t0) / 60.0 >= max_minutes:
            return
        rep = members[0]
        cur_ck = cookie_box[0]

        det = query_detail("sku", rep["sku"], cur_ck, "suko", timeout=5.0)
        if det.get("auth_failed"):
            with cookie_lock:
                fresh = get_storehub_cookie("suko", force_refresh=True)
                if fresh:
                    cookie_box[0] = fresh
                    cur_ck = fresh
            det = query_detail("sku", rep["sku"], cur_ck, "suko", timeout=5.0)

        if det.get("offline"):
            with res_lock:
                offline_hits[0] += 1
                if offline_hits[0] >= 80:
                    stop_ev.set()
            return

        items = det.get("items") or []
        if not items:
            return
        item0 = items[0]
        live_normal = parse_retail_price(
            item0.get("RetailPrice") or item0.get("RETAILPRICE") or item0.get("Price")
        ) or rep["hargaNormal"]
        if not live_normal or live_normal <= 0:
            return

        pr_res = query_promotion_checked("sku", rep["sku"], cur_ck, "suko", live_normal, timeout=5.0)
        if not pr_res.get("checked") and rep.get("barcode"):
            pr_res = query_promotion_checked("upc", rep["barcode"], cur_ck, "suko", live_normal, timeout=5.0)
        if not pr_res.get("checked"):
            return

        raw_promos = pr_res.get("rawPromos") or []
        live_promo = classify_mds_promotion_rows(raw_promos, live_normal) if raw_promos else pr_res.get("promo")

        new_promo_price: Optional[int] = None
        new_diskon: Optional[str] = None
        new_disc_type: Optional[str] = None
        new_acara: Optional[str] = None
        if isinstance(live_promo, dict):
            pp = _norm_price(live_promo.get("hargaPromo"))
            if 0 < pp < live_normal:
                new_promo_price = pp
                new_diskon = str(live_promo.get("diskon") or "").strip() or f"SP Rp {pp:,}".replace(",", ".")
                new_disc_type = str(live_promo.get("discountType") or "SPECIAL_PRICE").strip()
                new_acara = str(live_promo.get("acara") or "").strip() or None

        now_iso = utc_iso_now()
        local_updates: List[Tuple[Any, ...]] = []
        local_mismatches: List[Tuple[Any, ...]] = []
        local_resolved: List[str] = []
        had_promo_before = any((m["hargaPromo"] or 0) > 0 for m in members)

        # Deteksi selisih harga antara File Promo Excel (`ExcelPromo`) vs Server Kasir Live pada perwakilan warna ini
        ep_row = excel_promo_map.get(rep["sku"])
        if not ep_row:
            for m in members:
                if m["sku"] in excel_promo_map:
                    ep_row = excel_promo_map[m["sku"]]
                    break
        if ep_row:
            ep_norm = ep_row["hargaNormal"] or rep["hargaNormal"]
            rep_excel_promo = ep_row["hargaPromo"] if ((ep_row["hargaPromo"] or 0) > 0 and (ep_norm <= 0 or ep_row["hargaPromo"] < ep_norm)) else None
            rep_excel_diskon = ep_row["diskon"]
            rep_excel_acara = ep_row["acara"]
            rep_excel_to_date = ep_row["toDate"]
            rep_from_excel = True
        else:
            rep_to_date = str(rep.get("toDate") or "").strip()[:10]
            rep_expired = bool(len(rep_to_date) == 10 and rep_to_date < today_wib_str)
            rep_excel_promo = rep["hargaPromo"] if (not rep_expired and (rep["hargaPromo"] or 0) > 0 and (rep["hargaNormal"] <= 0 or rep["hargaPromo"] < rep["hargaNormal"])) else None
            rep_excel_diskon = None if rep_expired else (rep.get("diskon") or None)
            rep_excel_acara = rep.get("acara") or None
            rep_excel_to_date = rep.get("toDate") or None
            rep_src = str(rep.get("hargaSource") or "").upper()
            rep_from_excel = (not rep_src) or any(k in rep_src for k in ("EXCEL", "PROMO", "WA", "PQ", "MANUAL"))

        mm_type: Optional[str] = None
        mm_msg: Optional[str] = None
        if (rep_excel_promo or rep_excel_diskon) and not new_promo_price:
            mm_type = "EXCEL_PROMO_SERVER_NORMAL"
            ex_lbl = f"Rp {rep_excel_promo:,}".replace(",", ".") if rep_excel_promo else str(rep_excel_diskon)
            sv_lbl = f"Rp {live_normal:,}".replace(",", ".")
            mm_msg = f"File Promo Excel: {ex_lbl}, tetapi di Server Kasir Live masih Normal ({sv_lbl}). Cek kecocokan harga kasir!"
        elif not (rep_excel_promo or rep_excel_diskon) and new_promo_price and rep_from_excel and rep["hargaNormal"] > 0:
            mm_type = "EXCEL_NORMAL_SERVER_PROMO"
            ex_lbl = f"Rp {rep['hargaNormal']:,}".replace(",", ".")
            sv_lbl = f"Rp {new_promo_price:,}".replace(",", ".")
            mm_msg = f"File Promo Excel masih Normal ({ex_lbl}), tetapi di Server Kasir Live aktif promo {sv_lbl} ({new_diskon or 'PROMO'})."
        elif rep_excel_promo and new_promo_price and abs(int(rep_excel_promo) - int(new_promo_price)) >= 1000:
            mm_type = "PROMO_PRICE_DIFFERENT"
            ex_lbl = f"Rp {rep_excel_promo:,}".replace(",", ".")
            sv_lbl = f"Rp {new_promo_price:,}".replace(",", ".")
            mm_msg = f"Nominal promo berbeda! File Promo Excel: {ex_lbl} vs Server Kasir Live: {sv_lbl}."

        if mm_type and mm_msg:
            local_mismatches.append((
                rep["sku"],
                rep.get("article") or None,
                rep.get("barcode") or None,
                rep.get("description") or None,
                rep.get("color") or None,
                rep.get("brand") or "SUKO",
                mm_type,
                int(rep["hargaNormal"] or 0),
                int(rep_excel_promo) if rep_excel_promo else None,
                rep_excel_diskon,
                rep_excel_acara,
                rep_excel_to_date,
                int(live_normal),
                int(new_promo_price) if new_promo_price else None,
                new_diskon,
                mm_msg,
                "BATCH_SYNC",
                now_iso,
            ))
        else:
            local_resolved.append(rep["sku"])

        for m in members:
            old_norm = m["hargaNormal"]
            old_promo = m["hargaPromo"] if (m["hargaPromo"] or 0) > 0 else None
            old_diskon = m["diskon"]
            if old_norm != live_normal or old_promo != new_promo_price or old_diskon != new_diskon:
                local_updates.append((
                    float(live_normal),
                    "LIVE_SYNC",
                    float(new_promo_price) if new_promo_price is not None else None,
                    new_diskon,
                    new_disc_type,
                    new_acara,
                    None,
                    now_iso,
                    m["sku"],
                ))
                m["hargaNormal"] = live_normal
                m["hargaPromo"] = new_promo_price
                m["diskon"] = new_diskon

        with res_lock:
            checked_groups += 1
            if new_promo_price:
                promo_found_groups += 1
            elif had_promo_before:
                promo_cleared_groups += 1
            if local_mismatches:
                mismatch_records.extend(local_mismatches)
            if local_resolved:
                resolved_skus.extend(local_resolved)
            if local_updates:
                sku_updates.extend(local_updates)
                if rep["article"]:
                    changed_articles.add(rep["article"])

    with ThreadPoolExecutor(max_workers=workers) as ex:
        futs = [ex.submit(_sync_one_group, gk, mems) for gk, mems in group_list]
        for fut in as_completed(futs):
            try:
                fut.result()
            except Exception:
                pass

    # 3. Tulis delta perubahan harga ke `Product` dan sinkronkan `CatalogArticle` di Turso Cloud!
    saved_skus = 0
    saved_arts = 0
    if sku_updates and not stop_ev.is_set():
        conn_w = connect_turso(timeout=60)
        try:
            for i in range(0, len(sku_updates), 350):
                chunk = sku_updates[i : i + 350]
                stmts = [
                    (
                        'UPDATE "Product" SET "hargaNormal" = ?, "hargaNormalSource" = ?, '
                        '"hargaPromo" = ?, diskon = ?, "discountType" = ?, acara = ?, '
                        '"toDate" = ?, "updatedAt" = ? WHERE sku = ?',
                        params,
                    )
                    for params in chunk
                ]
                conn_w.execute_batch(stmts, transactional=True)
                saved_skus += len(chunk)

            # Sinkronkan CatalogArticle dari harga terbaik varian READY artikel yang berubah
            if changed_articles:
                by_art: Dict[str, List[Dict[str, Any]]] = defaultdict(list)
                for (_ak, _ck), mems in group_list:
                    for m in mems:
                        if m["article"] in changed_articles and m["stok"] > 0:
                            by_art[m["article"]].append(m)

                now_iso = utc_iso_now()
                art_stmts = []
                for art_code, art_mems in by_art.items():
                    if not art_mems:
                        continue
                    best = min(
                        art_mems,
                        key=lambda x: (x["hargaPromo"] if (x["hargaPromo"] and x["hargaPromo"] < x["hargaNormal"]) else x["hargaNormal"]) or 99999999,
                    )
                    b_norm = best["hargaNormal"]
                    b_promo = best["hargaPromo"] if (best["hargaPromo"] and best["hargaPromo"] < b_norm) else None
                    b_lbl = best["diskon"] if b_promo else None
                    art_stmts.append((
                        'UPDATE "CatalogArticle" SET "hargaNormal" = ?, "hargaPromo" = ?, diskon = ?, '
                        '"articlePromoLabel" = ?, "articleHasPromo" = ?, "toDate" = NULL, "updatedAt" = ? '
                        'WHERE UPPER(COALESCE(article, \'\')) = ? OR key = ?',
                        (
                            float(b_norm),
                            float(b_promo) if b_promo is not None else None,
                            b_lbl,
                            b_lbl,
                            1 if b_promo else 0,
                            now_iso,
                            art_code.upper(),
                            art_code.upper(),
                        ),
                    ))
                for i in range(0, len(art_stmts), 250):
                    conn_w.execute_batch(art_stmts[i : i + 250], transactional=True)
                    saved_arts += len(art_stmts[i : i + 250])
        finally:
            conn_w.close()

    # 4. Simpan log notifikasi Selisih Harga (File Promo Excel ≠ Server Kasir) ke `PriceMismatchAlert`
    saved_mismatches = 0
    if mismatch_records or resolved_skus:
        conn_m = connect_turso(timeout=60)
        try:
            conn_m.execute_batch([(
                '''CREATE TABLE IF NOT EXISTS PriceMismatchAlert (
                    sku TEXT PRIMARY KEY,
                    article TEXT,
                    barcode TEXT,
                    description TEXT,
                    color TEXT,
                    brand TEXT,
                    mismatchType TEXT NOT NULL,
                    excelNormal INTEGER NOT NULL DEFAULT 0,
                    excelPromo INTEGER,
                    excelDiskon TEXT,
                    excelAcara TEXT,
                    excelToDate TEXT,
                    serverNormal INTEGER NOT NULL DEFAULT 0,
                    serverPromo INTEGER,
                    serverDiskon TEXT,
                    message TEXT,
                    source TEXT NOT NULL DEFAULT 'BATCH_SYNC',
                    detectedAt TEXT NOT NULL,
                    resolved INTEGER NOT NULL DEFAULT 0
                )''',
                (),
            )], transactional=False)
            for i in range(0, len(mismatch_records), 150):
                chunk = mismatch_records[i : i + 150]
                stmts = [
                    (
                        '''INSERT INTO PriceMismatchAlert (
                            sku, article, barcode, description, color, brand, mismatchType,
                            excelNormal, excelPromo, excelDiskon, excelAcara, excelToDate,
                            serverNormal, serverPromo, serverDiskon, message, source, detectedAt, resolved
                        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                        ON CONFLICT(sku) DO UPDATE SET
                            article=COALESCE(excluded.article, PriceMismatchAlert.article),
                            barcode=COALESCE(excluded.barcode, PriceMismatchAlert.barcode),
                            description=COALESCE(excluded.description, PriceMismatchAlert.description),
                            color=COALESCE(excluded.color, PriceMismatchAlert.color),
                            brand=COALESCE(excluded.brand, PriceMismatchAlert.brand),
                            mismatchType=excluded.mismatchType,
                            excelNormal=excluded.excelNormal,
                            excelPromo=excluded.excelPromo,
                            excelDiskon=excluded.excelDiskon,
                            excelAcara=excluded.excelAcara,
                            excelToDate=excluded.excelToDate,
                            serverNormal=excluded.serverNormal,
                            serverPromo=excluded.serverPromo,
                            serverDiskon=excluded.serverDiskon,
                            message=excluded.message,
                            source=excluded.source,
                            detectedAt=excluded.detectedAt,
                            resolved=0''',
                        rec,
                    )
                    for rec in chunk
                ]
                conn_m.execute_batch(stmts, transactional=True)
                saved_mismatches += len(chunk)
            if resolved_skus:
                for i in range(0, len(resolved_skus), 200):
                    rchunk = resolved_skus[i : i + 200]
                    rstmts = [('UPDATE PriceMismatchAlert SET resolved = 1 WHERE sku = ? AND resolved = 0', (s,)) for s in rchunk]
                    conn_m.execute_batch(rstmts, transactional=True)
        except Exception as em:
            print(f"⚠️ Gagal menyimpan PriceMismatchAlert: {em}")
        finally:
            conn_m.close()

    elapsed = round(time.time() - t0, 1)
    print("=" * 80)
    print(
        f"✅ SELESAI SINKRON HARGA & PROMO LIVE SUKO ({elapsed}s) | "
        f"Grup Dicek: {checked_groups:,}/{len(group_list):,} | Promo Aktif: {promo_found_groups:,} | "
        f"Selisih Excel≠Server: {saved_mismatches:,} | "
        f"DB Update: {saved_skus:,} SKU & {saved_arts:,} CatalogArticle"
    )
    print("=" * 80)
    return {
        "success": True,
        "checkedGroups": checked_groups,
        "totalGroups": len(group_list),
        "promoActiveGroups": promo_found_groups,
        "promoClearedGroups": promo_cleared_groups,
        "updatedSkus": saved_skus,
        "updatedArticles": saved_arts,
        "elapsedSec": elapsed,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="50-Worker SUKO Live Price & Promo Morning Sync")
    parser.add_argument("--workers", type=int, default=40)
    parser.add_argument("--include-oos", action="store_true")
    parser.add_argument("--minutes", type=int, default=8)
    args = parser.parse_args()
    run_suko_live_price_sync(workers=args.workers, include_oos=args.include_oos, max_minutes=args.minutes)


if __name__ == "__main__":
    main()
