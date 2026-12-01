// Δελτία ενδοδιακίνησης μεταξύ των αποθηκών μας (εσωτερικό συνοδευτικό — όχι φορολογικό στοιχείο).

export type Warehouse = {
  id: string;
  code: string | null;
  name: string;
  address: string | null;
  zip: string | null;
  city: string | null;
  country: string;
  phone: string | null;
  contact: string | null;
  email: string | null;
  notes: string | null;
  is_default: boolean;
  active: boolean;
};

export type TransferLine = { item: string; description: string; lot: string; expiry: string; qty: string; unit: string; position: string; packages: string; note: string };

export type TransferStatus = "draft" | "sent" | "received" | "cancelled";

export type Transfer = {
  id: string;
  ref: string;
  doc_date: string;
  status: TransferStatus;
  from_wh: string | null;
  to_wh: string | null;
  reason: string;
  erp_ref: string | null;
  carrier: string | null;
  vehicle: string | null;
  driver: string | null;
  ship_date: string | null;
  pallets: number | null;
  packages: number | null;
  weight: number | null;
  temp: string | null;
  notes: string | null;
  lines: TransferLine[];
  created_at: string;
  created_by: string | null;
  updated_at: string;
  sent_at: string | null;
  received_at: string | null;
  received_by: string | null;
  received_note: string | null;
};

export const T_STATUS_TXT: Record<TransferStatus, string> = { draft: "Πρόχειρο", sent: "Σε διακίνηση", received: "Παραλήφθηκε", cancelled: "Ακυρώθηκε" };
export const T_STATUS_TONE: Record<TransferStatus, string> = { draft: "neutral", sent: "orange", received: "green", cancelled: "red" };

export const REASONS = ["Διακίνηση μεταξύ εγκαταστάσεων", "Επιστροφή από αποθήκη", "Μεταφορά για ανασυσκευασία / επεξεργασία", "Μεταφορά για φύλαξη", "Άλλο"];
export const UNITS = ["τεμ.", "kg", "g", "L", "ml", "κιβ.", "παλ."];

export const blankLine = (): TransferLine => ({ item: "", description: "", lot: "", expiry: "", qty: "", unit: "τεμ.", position: "", packages: "", note: "" });

/** αριθμός από ελληνική / αγγλική γραφή (1.234,5 ή 1234.5) */
export const numOf = (s: string | number | null | undefined) => {
  if (typeof s === "number") return isFinite(s) ? s : null;
  const t = String(s ?? "").trim().replace(/\s/g, "");
  if (!t) return null;
  const x = /^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(",", ".");
  const n = Number(x);
  return isFinite(n) ? n : null;
};
export const fmtN = (n: number | null | undefined, d = 3) => (n == null ? "" : n.toLocaleString("el-GR", { maximumFractionDigits: d }));
export const dmyT = (s: string | null | undefined) => (s ? s.slice(0, 10).split("-").reverse().join("/") : "");

export const whLines = (w: Warehouse | null | undefined) =>
  w ? [w.name, w.address ?? "", [w.zip, w.city].filter(Boolean).join(" ") + (w.country && w.country !== "GR" ? `, ${w.country}` : ""), [w.contact, w.phone].filter(Boolean).join(" · ")].filter((x) => x.trim()) : [];
export const whLabel = (w: Warehouse | null | undefined) => (w ? [w.code, w.name].filter(Boolean).join(" · ") + (w.city ? ` (${w.city})` : "") : "—");

/** σύνολα ποσότητας ανά μονάδα μέτρησης */
export function qtyByUnit(lines: TransferLine[]) {
  const m = new Map<string, number>();
  for (const l of lines) {
    const q = numOf(l.qty);
    if (q == null) continue;
    const u = l.unit.trim() || "—";
    m.set(u, (m.get(u) ?? 0) + q);
  }
  return [...m.entries()].map(([u, q]) => `${fmtN(q)} ${u}`).join(" · ");
}

export const usedLines = (lines: TransferLine[]) => lines.filter((l) => l.item.trim() || l.description.trim() || l.qty.trim());

// ------------------------------------------------------------------ PDF
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const F = "DejaVu";
const INK: [number, number, number] = [17, 24, 39];
const DIM: [number, number, number] = [100, 116, 139];
const RED: [number, number, number] = [206, 48, 44];
const RED_BG: [number, number, number] = [251, 234, 233];
const LINE: [number, number, number] = [203, 213, 225];
const caps = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

export function transferPdf(jsPDF: Any, autoTable: (d: Any, o: Any) => void, fonts: { regular: string; bold: string }, t: Transfer, from: Warehouse | null, to: Warehouse | null, by: string, logo?: string | null, copies: string[] = [""]) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("DejaVu.ttf", fonts.regular);
  doc.addFont("DejaVu.ttf", F, "normal");
  doc.addFileToVFS("DejaVu-Bold.ttf", fonts.bold);
  doc.addFont("DejaVu-Bold.ttf", F, "bold");
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const L = 14;
  const R = W - 14;
  const lines = usedLines(t.lines);
  const firstPages: number[] = [];

  copies.forEach((copy, ci) => {
    if (ci > 0) doc.addPage();
    firstPages.push(doc.getNumberOfPages());
    // κεφαλίδα
    let tx = L;
    if (logo) {
      doc.addImage(logo, "JPEG", L, 11, 47, 10.4);
      tx = L + 52;
    } else {
      doc.setFillColor(...RED);
      doc.rect(L, 12, 3, 14, "F");
      tx = L + 6;
    }
    doc.setFont(F, "bold");
    doc.setFontSize(15.5);
    doc.setTextColor(...RED);
    doc.text("ΔΕΛΤΙΟ ΕΝΔΟΔΙΑΚΙΝΗΣΗΣ", tx, 18);
    doc.setFont(F, "normal");
    doc.setFontSize(9);
    doc.setTextColor(...DIM);
    doc.text("Διακίνηση μεταξύ αποθηκών", tx, 24);
    doc.setFont(F, "bold");
    doc.setFontSize(13);
    doc.setTextColor(...RED);
    doc.text(t.ref, R, 18, { align: "right" });
    doc.setFont(F, "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...DIM);
    doc.text(`Ημερομηνία: ${dmyT(t.doc_date)}${copy ? ` · ${copy}` : ""}`, R, 24, { align: "right" });
    doc.setDrawColor(...RED);
    doc.setLineWidth(0.6);
    doc.line(L, 27.5, R, 27.5);

    const box = (x: number, y: number, w: number, h: number, title: string, rows: string[], boldFirst = true) => {
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.3);
      doc.roundedRect(x, y, w, h, 1.5, 1.5, "S");
      doc.setFillColor(...RED);
      doc.rect(x, y + 1.5, 1.2, 5, "F");
      doc.setFont(F, "bold");
      doc.setFontSize(7.5);
      doc.setTextColor(...RED);
      doc.text(caps(title), x + 3, y + 5);
      doc.setFontSize(9.5);
      doc.setTextColor(...INK);
      let yy = y + 10;
      rows.filter(Boolean).forEach((s, i) => {
        doc.setFont(F, i === 0 && boldFirst ? "bold" : "normal");
        const wrapped = doc.splitTextToSize(s, w - 6);
        doc.text(wrapped, x + 3, yy);
        yy += 4.4 * wrapped.length;
      });
      doc.setFont(F, "normal");
    };
    const half = (R - L - 4) / 2;
    let y = 32;
    box(L, y, half, 29, "Αποθήκη αποστολής", whLines(from));
    box(L + half + 4, y, half, 29, "Αποθήκη παραλαβής", whLines(to));
    y += 33;
    box(L, y, half, 27, "Μεταφορά", [
      t.carrier ? `Μεταφορέας: ${t.carrier}` : "Μεταφορέας: —",
      [t.vehicle ? `Όχημα: ${t.vehicle}` : "", t.driver ? `Οδηγός: ${t.driver}` : ""].filter(Boolean).join(" · "),
      t.ship_date ? `Ημ/νία αποστολής: ${dmyT(t.ship_date)}` : "",
      t.temp ? `Θερμοκρασία: ${t.temp}` : "",
    ], false);
    box(L + half + 4, y, half, 27, "Στοιχεία", [
      `Σκοπός: ${t.reason}`,
      t.erp_ref ? `Επίσημο δελτίο / ΜΑΡΚ: ${t.erp_ref}` : "",
      [t.pallets ? `Παλέτες: ${fmtN(t.pallets, 0)}` : "", t.packages ? `Δέματα: ${fmtN(t.packages, 0)}` : "", t.weight ? `Βάρος: ${fmtN(t.weight, 2)} kg` : ""].filter(Boolean).join(" · "),
    ], false);
    y += 31;

    autoTable(doc, {
      startY: y,
      margin: { left: L, right: 14, bottom: 20, top: 16 },
      styles: { font: F, fontSize: 8.5, textColor: INK, cellPadding: 1.8, lineColor: LINE, lineWidth: 0.15, valign: "top", overflow: "linebreak" },
      headStyles: { font: F, fontStyle: "bold", fillColor: RED, textColor: [255, 255, 255], fontSize: 7.5 },
      footStyles: { font: F, fontStyle: "bold", fillColor: RED_BG, textColor: RED },
      head: [["#", "Κωδικός", "Περιγραφή", "Παρτίδα", "Λήξη", "Ποσότητα", "Μ.Μ.", "Δέματα", "Σημ."]],
      body: lines.map((l, i) => [String(i + 1), l.item, l.description, l.lot, dmyT(l.expiry), fmtN(numOf(l.qty)) || l.qty, l.unit, l.packages, [l.position ? `θέση ${l.position}` : "", l.note].filter(Boolean).join(" · ")]),
      foot: [["", "", `Σύνολο: ${lines.length} γραμμές`, "", "", { content: qtyByUnit(lines), colSpan: 2, styles: { halign: "right" } }, { content: fmtN(lines.reduce((s, l) => s + (numOf(l.packages) ?? 0), 0), 0), styles: { halign: "right" } }, ""]],
      columnStyles: {
        0: { cellWidth: 7 },
        1: { cellWidth: 20, font: F },
        3: { cellWidth: 21 },
        4: { cellWidth: 19 },
        5: { halign: "right", cellWidth: 19 },
        6: { cellWidth: 11 },
        7: { halign: "right", cellWidth: 13 },
        8: { cellWidth: 25 },
      },
    });
    y = doc.lastAutoTable.finalY + 6;

    if (t.notes?.trim()) {
      if (y > H - 70) {
        doc.addPage();
        y = 20;
      }
      doc.setFont(F, "bold");
      doc.setFontSize(9);
      doc.setTextColor(...RED);
      doc.text("Παρατηρήσεις", L, y);
      y += 4.5;
      doc.setFont(F, "normal");
      doc.setTextColor(...INK);
      for (const s of t.notes.split(/\n+/)) {
        const w = doc.splitTextToSize(s, R - L);
        doc.text(w, L, y);
        y += 4.4 * w.length;
      }
      y += 3;
    }

    // υπογραφές
    if (y > H - 50) {
      doc.addPage();
      y = 20;
    }
    y = Math.max(y + 4, H - 54);
    const third = (R - L - 8) / 3;
    ["Παρέδωσε (αποθήκη αποστολής)", "Μεταφορέας / οδηγός", "Παρέλαβε (αποθήκη παραλαβής)"].forEach((s, i) => {
      const x = L + i * (third + 4);
      doc.setDrawColor(...LINE);
      doc.roundedRect(x, y, third, 34, 1.5, 1.5, "S");
      doc.setFont(F, "bold");
      doc.setFontSize(7.2);
      doc.setTextColor(...RED);
      doc.text(caps(s), x + 3, y + 5);
      doc.setTextColor(...DIM);
      doc.setFont(F, "normal");
      doc.text("Ονοματεπώνυμο", x + 3, y + 14);
      doc.text("Ημ/νία & ώρα", x + 3, y + 22);
      doc.text("Υπογραφή", x + 3, y + 30);
    });
  });

  // υποσέλιδο (σελίδες ανά αντίγραφο)
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const ci = firstPages.filter((p) => p <= i).length - 1;
    const start = firstPages[ci];
    const end = (firstPages[ci + 1] ?? pages + 1) - 1;
    doc.setFontSize(7.2);
    doc.setTextColor(...DIM);
    doc.setFont(F, "normal");
    doc.text(`Fagron Hellas · ${t.ref} · ${by} · Εσωτερικό συνοδευτικό έγγραφο — δεν αποτελεί φορολογικό στοιχείο`, L, H - 8);
    doc.text(`${i - start + 1} / ${end - start + 1}`, R, H - 8, { align: "right" });
  }
  return { doc, fileName: `deltio-endodiakinisis-${t.ref}.pdf` };
}
