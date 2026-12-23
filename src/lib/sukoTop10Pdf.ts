/**
 * src/lib/sukoTop10Pdf.ts
 * ============================================================================
 * Generator Laporan PDF Eksekutif Top 10 Normal Price SUKO (Landscape A4):
 * - Menyertakan Foto Produk asli (diambil via proxy admin anti-CORS -> JPEG canvas)
 * - Kolom lengkap: Rank, Foto, Nama Produk (+ Artikel/Warna/Size + Harga Satuan),
 *   SKU, Barcode, Qty Sekarang, Qty Terjual (Week), dan Amount Terjual (Week)
 * - Dilengkapi Subtotal per Divisi & Grand Total Keseluruhan.
 * ============================================================================
 */

export interface PdfTop10RowInput {
  rank: number;
  article: string;
  sku: string;
  barcode?: string | null;
  description: string;
  color?: string | null;
  size?: string | null;
  imageUrl?: string | null;
  hargaNormal: number;
  baseStock: number;
  currentStock: number;
  weekOut: number;
  weekIn: number;
  weekOutAmount?: number;
}

export interface PdfDivisionSectionInput {
  divisionKey: string;
  divisionLabel: string;
  accentRgb: [number, number, number];
  rows: PdfTop10RowInput[];
}

export interface ExportTop10NormalPdfOptions {
  levelLabel: string; // "Per Artikel" | "Per SKU (Warna & Size)"
  metricLabel?: string; // "Urut By Amount (Rp Tertinggi)" | "Urut By Qty (Pcs Terbanyak)"
  promoSessionLabel?: string; // e.g. "Sesi Week Kemarin (2026-12-17 s/d 2026-12-23)"
  tabTitle: string;
  baseDateLabel: string;
  liveDateLabel: string;
  scopeLabel: string;
  sections: PdfDivisionSectionInput[];
}

function fmtNum(n: number): string {
  return Number(n || 0).toLocaleString("id-ID");
}

function fmtRp(n: number): string {
  return "Rp " + Number(n || 0).toLocaleString("id-ID");
}

function cleanImageUrl(raw?: string | null): string | null {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === "[]" || s === "null") return null;
  if (s.startsWith("[")) {
    try {
      const arr = JSON.parse(s);
      if (Array.isArray(arr) && arr.length > 0 && typeof arr[0] === "string") {
        return arr[0].trim() || null;
      }
    } catch {
      return null;
    }
  }
  return /^https?:\/\//i.test(s) ? s : null;
}

/** Muat foto produk via proxy admin anti-CORS & ubah ke JPEG dataURL 4:5 (100% kompatibel jsPDF) */
async function fetchThumbAsJpegDataUrl(rawUrl: string): Promise<string | null> {
  try {
    const proxyUrl = `/api/admin/pdf-thumb?url=${encodeURIComponent(rawUrl)}`;
    const res = await fetch(proxyUrl, { credentials: "same-origin" });
    if (!res.ok) return null;
    const blob = await res.blob();
    const bitmap = await createImageBitmap(blob);
    try {
      const targetW = 96;
      const targetH = 120;
      const canvas = document.createElement("canvas");
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.fillStyle = "#FFFFFF";
      ctx.fillRect(0, 0, targetW, targetH);

      // object-cover object-top agar foto baju/model selalu rapi & proporsional
      const scale = Math.max(targetW / bitmap.width, targetH / bitmap.height);
      const drawW = bitmap.width * scale;
      const drawH = bitmap.height * scale;
      const dx = (targetW - drawW) / 2;
      const dy = 0;
      ctx.drawImage(bitmap, dx, dy, drawW, drawH);
      return canvas.toDataURL("image/jpeg", 0.78);
    } finally {
      bitmap.close();
    }
  } catch {
    return null;
  }
}

export async function exportSukoTop10NormalPricePdf(
  opts: ExportTop10NormalPdfOptions
): Promise<{ fileName: string; totalItems: number; loadedImages: number }> {
  const [{ jsPDF }, autoTableMod] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
  ]);
  const autoTable = autoTableMod.default;

  // 1. Kumpulkan semua URL unik & muat paralel (batasi konkurensi 8 agar ngebut & stabil)
  const uniqueUrls = new Set<string>();
  for (const sec of opts.sections) {
    for (const r of sec.rows) {
      const u = cleanImageUrl(r.imageUrl);
      if (u) uniqueUrls.add(u);
    }
  }

  const imageCache = new Map<string, string>();
  const urlArr = Array.from(uniqueUrls);
  const CONCURRENCY = 8;
  let cursor = 0;
  const workers = Array.from({ length: Math.min(CONCURRENCY, urlArr.length) }, async () => {
    while (cursor < urlArr.length) {
      const idx = cursor++;
      const url = urlArr[idx];
      const dataUrl = await fetchThumbAsJpegDataUrl(url);
      if (dataUrl) imageCache.set(url, dataUrl);
    }
  });
  await Promise.all(workers);

  // 2. Hitung ringkasan Grand Total seluruh seksi yang dicetak
  let grandQtyNow = 0;
  let grandQtySold = 0;
  let grandAmountSold = 0;
  let totalItems = 0;
  for (const sec of opts.sections) {
    for (const r of sec.rows) {
      totalItems += 1;
      grandQtyNow += Number(r.currentStock || 0);
      grandQtySold += Number(r.weekOut || 0);
      grandAmountSold +=
        r.weekOutAmount !== undefined
          ? Number(r.weekOutAmount || 0)
          : Number(r.weekOut || 0) * Number(r.hargaNormal || 0);
    }
  }

  // 3. Inisialisasi dokumen PDF A4 Landscape
  const doc = new jsPDF({
    orientation: "landscape",
    unit: "mm",
    format: "a4",
  });

  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const marginX = 12;

  // Banner Header SUKO Navy-Blue
  doc.setFillColor(11, 59, 140);
  doc.rect(0, 0, pageW, 29, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(14);
  doc.text(`LAPORAN TOP 10 NORMAL PRICE SUKO (${opts.levelLabel.toUpperCase()})`, marginX, 11);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(
    `SUKO 719 Pakuwon Mall Surabaya  •  Kategori: ${opts.tabTitle}${opts.metricLabel ? ` (${opts.metricLabel})` : ""}  •  Cakupan: ${opts.scopeLabel}`,
    marginX,
    17.5
  );
  doc.text(
    `Periode Mingguan: Base ${opts.baseDateLabel}  →  Live ${opts.liveDateLabel}${opts.promoSessionLabel ? `  •  Acuan Promo: ${opts.promoSessionLabel}` : ""}  •  Dicetak: ${new Date().toLocaleString("id-ID")} WIB`,
    marginX,
    23.5
  );

  // 3 Kartu Ringkasan Eksekutif
  const kpiY = 33;
  const kpiGap = 4;
  const kpiW = (pageW - marginX * 2 - kpiGap * 2) / 3;
  const kpiCards = [
    {
      label: "TOTAL QTY SEKARANG (TOP 10 NORMAL)",
      value: `${fmtNum(grandQtyNow)} pcs`,
      bg: [239, 246, 255] as [number, number, number],
      border: [191, 219, 254] as [number, number, number],
      text: [11, 59, 140] as [number, number, number],
    },
    {
      label: "TOTAL QTY TERJUAL MINGGU INI",
      value: `${fmtNum(grandQtySold)} pcs`,
      bg: [255, 241, 242] as [number, number, number],
      border: [254, 205, 211] as [number, number, number],
      text: [190, 18, 60] as [number, number, number],
    },
    {
      label: "TOTAL AMOUNT TERJUAL MINGGU INI",
      value: fmtRp(grandAmountSold),
      bg: [236, 253, 245] as [number, number, number],
      border: [167, 243, 208] as [number, number, number],
      text: [4, 120, 87] as [number, number, number],
    },
  ];

  kpiCards.forEach((c, i) => {
    const x = marginX + i * (kpiW + kpiGap);
    doc.setFillColor(...c.bg);
    doc.setDrawColor(...c.border);
    doc.roundedRect(x, kpiY, kpiW, 15, 2.5, 2.5, "FD");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    doc.setTextColor(71, 85, 105);
    doc.text(c.label, x + 3.5, kpiY + 5);
    doc.setFontSize(12);
    doc.setTextColor(...c.text);
    doc.text(c.value, x + 3.5, kpiY + 12);
  });

  let curY = kpiY + 20;

  // 4. Render Tabel Per Divisi
  for (let sIdx = 0; sIdx < opts.sections.length; sIdx++) {
    const sec = opts.sections[sIdx];
    if (sec.rows.length === 0) continue;

    // Jika sisa halaman terlalu sempit, pindah halaman baru
    if (curY > pageH - 52) {
      doc.addPage();
      curY = 14;
    }

    const secQtyNow = sec.rows.reduce((acc, r) => acc + Number(r.currentStock || 0), 0);
    const secQtySold = sec.rows.reduce((acc, r) => acc + Number(r.weekOut || 0), 0);
    const secAmountSold = sec.rows.reduce(
      (acc, r) =>
        acc +
        (r.weekOutAmount !== undefined
          ? Number(r.weekOutAmount || 0)
          : Number(r.weekOut || 0) * Number(r.hargaNormal || 0)),
      0
    );

    // Strip Header Divisi
    doc.setFillColor(...sec.accentRgb);
    doc.roundedRect(marginX, curY, pageW - marginX * 2, 8.5, 1.8, 1.8, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(9.5);
    doc.text(`TOP 10 NORMAL PRICE — ${sec.divisionLabel.toUpperCase()}`, marginX + 3.5, curY + 5.7);

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const rightSummary = `Qty Live: ${fmtNum(secQtyNow)} pcs  |  Terjual: ${fmtNum(secQtySold)} pcs  |  Amount: ${fmtRp(secAmountSold)}`;
    doc.text(rightSummary, pageW - marginX - 3.5, curY + 5.7, { align: "right" });

    curY += 10;

    // Simpan foto tiap baris untuk digambar pada hook didDrawCell
    const rowThumbs: (string | null)[] = sec.rows.map((r) => {
      const u = cleanImageUrl(r.imageUrl);
      return u ? imageCache.get(u) || null : null;
    });

    const bodyRows: any[] = sec.rows.map((r) => {
      const amountSold =
        r.weekOutAmount !== undefined
          ? Number(r.weekOutAmount || 0)
          : Number(r.weekOut || 0) * Number(r.hargaNormal || 0);
      const variantMeta =
        r.color || r.size
          ? `\nVarian: ${r.color || "-"} • Size ${r.size || "-"}`
          : "";
      const prodCell = `${r.description}\nART: ${r.article}  •  Harga Normal: ${fmtRp(r.hargaNormal)}${variantMeta}`;

      return [
        `#${r.rank}`,
        "", // Placeholder kolom Foto (digambar via didDrawCell)
        prodCell,
        r.sku || "-",
        r.barcode || "-",
        `${fmtNum(r.currentStock)} pcs`,
        `${fmtNum(r.weekOut)} pcs`,
        fmtRp(amountSold),
      ];
    });

    // Baris Subtotal Divisi
    bodyRows.push([
      "",
      "",
      `SUBTOTAL TOP 10 NORMAL PRICE (${sec.divisionLabel})`,
      "",
      "",
      `${fmtNum(secQtyNow)} pcs`,
      `${fmtNum(secQtySold)} pcs`,
      fmtRp(secAmountSold),
    ]);

    autoTable(doc, {
      startY: curY,
      margin: { left: marginX, right: marginX },
      head: [
        [
          "#",
          "Foto",
          "Nama Produk & Harga Normal",
          "SKU",
          "Barcode",
          "Qty Sekarang",
          "Qty Terjual\n(Week)",
          "Amount Terjual\n(Week)",
        ],
      ],
      body: bodyRows,
      theme: "grid",
      styles: {
        font: "helvetica",
        fontSize: 8,
        cellPadding: { top: 2.2, right: 2.5, bottom: 2.2, left: 2.5 },
        valign: "middle",
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.25,
      },
      headStyles: {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: "bold",
        fontSize: 7.8,
        halign: "center",
      },
      columnStyles: {
        0: { cellWidth: 10, halign: "center", fontStyle: "bold" },
        1: { cellWidth: 16, halign: "center" },
        2: { cellWidth: "auto", halign: "left" },
        3: { cellWidth: 25, halign: "center", font: "courier", fontStyle: "bold" },
        4: { cellWidth: 34, halign: "center", font: "courier" },
        5: { cellWidth: 25, halign: "right", fontStyle: "bold" },
        6: { cellWidth: 25, halign: "right", fontStyle: "bold", textColor: [190, 18, 60] },
        7: { cellWidth: 34, halign: "right", fontStyle: "bold", textColor: [4, 120, 87] },
      },
      didParseCell: (data) => {
        if (data.section === "body") {
          const isSubtotalRow = data.row.index === sec.rows.length;
          if (isSubtotalRow) {
            data.cell.styles.fillColor = [241, 245, 249];
            data.cell.styles.fontStyle = "bold";
            data.cell.styles.textColor = [15, 23, 42];
            data.cell.styles.minCellHeight = 8;
          } else {
            // Tinggi baris cukup lega untuk foto 4:5 (12mm x 15mm)
            data.cell.styles.minCellHeight = 17.5;
          }
        }
      },
      didDrawCell: (data) => {
        if (
          data.section === "body" &&
          data.column.index === 1 &&
          data.row.index < sec.rows.length
        ) {
          const imgData = rowThumbs[data.row.index];
          const imgW = 11.5;
          const imgH = 14.4;
          const ix = data.cell.x + (data.cell.width - imgW) / 2;
          const iy = data.cell.y + (data.cell.height - imgH) / 2;
          if (imgData) {
            try {
              doc.addImage(imgData, "JPEG", ix, iy, imgW, imgH);
              doc.setDrawColor(203, 213, 225);
              doc.rect(ix, iy, imgW, imgH, "S");
            } catch {}
          } else {
            doc.setFillColor(241, 245, 249);
            doc.setDrawColor(226, 232, 240);
            doc.rect(ix, iy, imgW, imgH, "FD");
            doc.setFontSize(6);
            doc.setTextColor(148, 163, 184);
            doc.text("NO IMG", ix + imgW / 2, iy + imgH / 2 + 1, { align: "center" });
          }
        }
      },
    });

    const finalY = (doc as any).lastAutoTable?.finalY || curY + 40;
    curY = finalY + 8;
  }

  // 5. Tambahkan Footer Nomor Halaman di Setiap Halaman
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `SUKO 719 Pakuwon Mall Surabaya • Laporan Top 10 Normal Price Mingguan`,
      marginX,
      pageH - 6
    );
    doc.text(`Halaman ${p} dari ${totalPages}`, pageW - marginX, pageH - 6, { align: "right" });
  }

  const slugDate = new Date().toISOString().slice(0, 10);
  const slugLevel = opts.levelLabel.toLowerCase().includes("sku") ? "per-sku" : "per-artikel";
  const fileName = `SUKO-Top10-Normal-Price-${slugLevel}-${slugDate}.pdf`;
  doc.save(fileName);

  return { fileName, totalItems, loadedImages: imageCache.size };
}
