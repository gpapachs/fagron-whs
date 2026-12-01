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

// ------------------------------------------------------------------ PDF (στη φόρμα του δελτίου αποστολής της εταιρείας)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const F = "DejaVu";
const INK: [number, number, number] = [17, 17, 17];
const DIM: [number, number, number] = [90, 90, 90];
const GRID: [number, number, number] = [90, 90, 90];
const HEAD_BG: [number, number, number] = [242, 242, 242];

export const COMPANY = {
  name: "ΦΑΓΚΡΟΝ ΕΛΛΑΣ Α.Β.Ε.Ε.",
  lines: ["12ο χλμ Ε.Ο. Τρικάλων-Λάρισας", "Τρίκαλα 42100", "ΑΦΜ:998213211, Δ.Ο.Υ. ΤΡΙΚΑΛΩΝ", "Τηλ:24310 83633-635", "Fax:24310 83615", "ΑΜΠ: 11082", "Αρ. ΓΕΜΗ: 010280053000"],
  footer: [
    ["Fagron Hellas", "12 km N.R. Trikala - Larissa", "P.C. 42100, P.O. Box 32", "Trikala, Greece", "", "VAT No EL998213211"],
    ["T +30 24310 83633-5", "F +30 24310 83615", "", "", "", "www.fagron.gr"],
  ],
};

const hhmm = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleTimeString("el-GR", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Europe/Athens" }) : "");

export function transferPdf(jsPDF: Any, autoTable: (d: Any, o: Any) => void, fonts: { regular: string; bold: string }, t: Transfer, from: Warehouse | null, to: Warehouse | null, by: string, logo?: string | null, copies: string[] = [""]) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("DejaVu.ttf", fonts.regular);
  doc.addFont("DejaVu.ttf", F, "normal");
  doc.addFileToVFS("DejaVu-Bold.ttf", fonts.bold);
  doc.addFont("DejaVu-Bold.ttf", F, "bold");
  const W = doc.internal.pageSize.getWidth();
  const L = 12;
  const R = W - 12;
  const lines = usedLines(t.lines);
  const firstPages: number[] = [];

  // ---- βοηθητικά σχεδίασης
  const font = (size: number, bold = false, color: [number, number, number] = INK) => {
    doc.setFont(F, bold ? "bold" : "normal");
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const rect = (x: number, y: number, w: number, h: number, fill = false) => {
    doc.setDrawColor(...GRID);
    doc.setLineWidth(0.25);
    if (fill) {
      doc.setFillColor(...HEAD_BG);
      doc.rect(x, y, w, h, "FD");
    } else doc.rect(x, y, w, h, "S");
  };
  /** κελί με κεντραρισμένο (ή αριστερό) κείμενο, πολλές γραμμές αν χρειάζεται */
  const cell = (x: number, y: number, w: number, h: number, text: string, o: { bold?: boolean; size?: number; head?: boolean; align?: "center" | "left" | "right" } = {}) => {
    rect(x, y, w, h, o.head);
    const size = o.size ?? (o.head ? 7 : 8);
    font(size, o.bold ?? o.head);
    const parts = doc.splitTextToSize(text || "", w - 2.4) as string[];
    const lh = size * 0.42;
    const y0 = y + h / 2 - ((parts.length - 1) * lh) / 2 + size * 0.14;
    const align = o.align ?? "center";
    const tx = align === "center" ? x + w / 2 : align === "right" ? x + w - 1.4 : x + 1.4;
    parts.forEach((p, i) => doc.text(p, tx, y0 + i * lh, { align }));
  };

  // στήλες ειδών
  const COLS = [
    { h: "ΚΩΔΙΚΟΣ", w: 22 },
    { h: "ΠΕΡΙΓΡΑΦΗ ΕΙΔΟΥΣ", w: 78 },
    { h: "Μ.Μ.", w: 18 },
    { h: "ΠΟΣΟΤΗΤΑ", w: 22 },
    { h: "ΔΕΜΑΤΑ", w: 16 },
    { h: "ΘΕΣΗ / ΣΗΜΕΙΩΣΗ", w: 30 },
  ];
  const colX = COLS.reduce<number[]>((a, c, i) => [...a, (a[i - 1] ?? L) + (i ? COLS[i - 1].w : 0)], []);
  const TABLE_TOP = 118;
  const TABLE_BOTTOM = 221; // εδώ ξεκινούν τα σύνολα στην τελευταία σελίδα

  const header = (copy: string) => {
    // λογότυπο
    if (logo) doc.addImage(logo, "JPEG", L + 2, 13, 58, 12.8);
    // στοιχεία εταιρείας
    const cx = 146;
    font(7.6, true);
    doc.text(COMPANY.name, cx, 14);
    font(7.4);
    COMPANY.lines.forEach((s, i) => doc.text(s, cx, 17.6 + i * 3.3));
    // τίτλος εσωτερικού εγγράφου στη θέση του QR
    font(7, true, DIM);
    doc.text(copy ? copy.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase() : "", 104, 21, { align: "center" });

    // 1η γραμμή: είδος / αριθμός / ημερομηνίες
    const y = 44;
    const row1 = [
      { h: "ΕΙΔΟΣ ΠΑΡΑΣΤΑΤΙΚΟΥ", v: "ΔΕΛΤΙΟ ΕΝΔΟΔΙΑΚΙΝΗΣΗΣ", w: 62 },
      { h: "ΑΡΙΘΜΟΣ", v: t.ref, w: 36 },
      { h: "ΗΜΕΡΟΜΗΝΙΑ", v: dmyT(t.doc_date), w: 24 },
      { h: "ΩΡΑ ΕΝΑΡΞΗΣ", v: hhmm(t.sent_at), w: 21 },
      { h: "ΗΜΕΡ. ΑΠΟΣΤΟΛΗΣ", v: dmyT(t.ship_date), w: 20 },
      { h: "ΩΡΑ ΠΑΡΑΔΟΣΗΣ", v: hhmm(t.received_at), w: R - L - 163 },
    ];
    let x = L;
    for (const c of row1) {
      cell(x, y, c.w, 7, c.h, { head: true, size: 6.6 });
      cell(x, y + 7, c.w, 7.5, c.v, { size: 8.5, bold: c.h === "ΑΡΙΘΜΟΣ" });
      x += c.w;
    }

    // 2ο μπλοκ: αποθήκη παραλαβής | τρόπος αποστολής, μέσο, παρατηρήσεις
    const y2 = y + 16.5;
    const lw = 98;
    const rw = R - L - lw;
    const h2 = 40;
    cell(L, y2, lw, 7, "ΣΤΟΙΧΕΙΑ ΑΠΟΘΗΚΗΣ ΠΑΡΑΛΑΒΗΣ", { head: true });
    rect(L, y2 + 7, lw, h2 - 7);
    const fld = (label: string, value: string, yy: number, x0 = L + 2, lab = 24, maxW = lw - 30) => {
      font(7.4, true);
      doc.text(label, x0, yy);
      doc.text(":", x0 + lab - 2, yy);
      font(7.8);
      const p = doc.splitTextToSize(value || "", maxW) as string[];
      doc.text(p.slice(0, 2), x0 + lab, yy);
    };
    let fy = y2 + 12;
    fld("ΚΩΔΙΚΟΣ", to?.code ?? "", fy);
    fy += 4.6;
    fld("ΕΠΩΝΥΜΙΑ", to?.name ?? "", fy);
    fy += 4.6;
    fld("ΔΙΕΥΘΥΝΣΗ", to?.address ?? "", fy);
    fy += 4.6;
    fld("ΠΟΛΗ", to?.city ?? "", fy, L + 2, 24, 40);
    fld("Τ.Κ.", to?.zip ?? "", fy, L + 62, 12, 20);
    fy += 4.6;
    fld("ΤΗΛΕΦΩΝΟ", to?.phone ?? "", fy);
    fy += 4.6;
    fld("ΥΠΕΥΘΥΝΟΣ", to?.contact ?? "", fy);
    if (to?.country && to.country !== "GR") fld("ΧΩΡΑ", to.country, fy, L + 62, 12, 20);

    const rx = L + lw;
    const third = rw / 3;
    cell(rx, y2, third, 7, "ΣΚΟΠΟΣ ΔΙΑΚΙΝΗΣΗΣ", { head: true, size: 6.4 });
    cell(rx + third, y2, third, 7, "ΤΡΟΠΟΣ ΑΠΟΣΤΟΛΗΣ", { head: true, size: 6.4 });
    cell(rx + 2 * third, y2, third, 7, "ΑΡΙΘΜΟΣ ΑΥΤ/ΤΟΥ/ΜΕΤΑΦ. ΜΕΣΟ", { head: true, size: 6 });
    cell(rx, y2 + 7, third, 11, t.reason, { size: 7 });
    cell(rx + third, y2 + 7, third, 11, t.carrier || "", { size: 7 });
    cell(rx + 2 * third, y2 + 7, third, 11, [t.vehicle, t.driver].filter(Boolean).join("\n"), { size: 7 });
    cell(rx, y2 + 18, rw, 6, "ΠΑΡΑΤΗΡΗΣΕΙΣ", { head: true });
    rect(rx, y2 + 24, rw, h2 - 24);
    font(7.2);
    const notes = [t.erp_ref ? `Επίσημο δελτίο / ΜΑΡΚ: ${t.erp_ref}` : "", t.temp ? `Θερμοκρασία: ${t.temp}` : "", t.notes ?? ""].filter(Boolean).join("\n");
    const np = doc.splitTextToSize(notes, rw - 3) as string[];
    doc.text(np.slice(0, 5), rx + 1.5, y2 + 27.5);

    // 3η γραμμή: τόπος φόρτωσης / προορισμού
    const y3 = y2 + h2 + 2;
    const place = (w: Warehouse | null) => (w ? [w.code || w.name, [w.address, w.city].filter(Boolean).join(", ")].filter(Boolean).join(" · ") : "");
    cell(L, y3, 30, 7, "ΤΟΠΟΣ ΦΟΡΤΩΣΗΣ", { head: true });
    cell(L + 30, y3, 61, 7, place(from), { size: 6.8 });
    cell(L + 91, y3, 30, 7, "ΤΟΠΟΣ ΠΡΟΟΡΙΣΜΟΥ", { head: true });
    cell(L + 121, y3, R - L - 121, 7, place(to), { size: 6.8 });

    // κεφαλίδα πίνακα ειδών
    COLS.forEach((c, i) => cell(colX[i], TABLE_TOP - 7.5, c.w, 7.5, c.h, { head: true }));
  };

  const tableFrame = (bottom: number) => {
    doc.setDrawColor(...GRID);
    doc.setLineWidth(0.25);
    doc.rect(L, TABLE_TOP, R - L, bottom - TABLE_TOP, "S");
    colX.slice(1).forEach((x) => doc.line(x, TABLE_TOP, x, bottom));
  };

  const footerBlock = () => {
    // σύνολα
    const y = TABLE_BOTTOM;
    const tot = [
      { h: "ΓΡΑΜΜΕΣ", v: String(lines.length), w: 24 },
      { h: "ΣΥΝΟΛΙΚΗ ΠΟΣΟΤΗΤΑ", v: qtyByUnit(lines), w: 58 },
      { h: "ΠΑΛΕΤΕΣ", v: t.pallets ? fmtN(t.pallets, 0) : "", w: 24 },
      { h: "ΔΕΜΑΤΑ", v: fmtN(t.packages ?? lines.reduce((s, l) => s + (numOf(l.packages) ?? 0), 0), 0) || "", w: 24 },
      { h: "ΒΑΡΟΣ (kg)", v: t.weight ? fmtN(t.weight, 2) : "", w: 26 },
      { h: "ΘΕΡΜΟΚΡΑΣΙΑ", v: t.temp ?? "", w: R - L - 156 },
    ];
    let x = L;
    for (const c of tot) {
      cell(x, y, c.w, 6.5, c.h, { head: true });
      cell(x, y + 6.5, c.w, 7.5, c.v, { size: 8, bold: c.h === "ΣΥΝΟΛΙΚΗ ΠΟΣΟΤΗΤΑ" });
      x += c.w;
    }
    // υπογραφές
    const y2 = y + 17;
    const h = 30;
    // αποστολή
    cell(L, y2, 52, 6.5, "ΑΠΟΘΗΚΗ ΑΠΟΣΤΟΛΗΣ", { head: true });
    rect(L, y2 + 6.5, 52, h - 6.5);
    font(7.4, true);
    doc.text(from ? [from.code, from.name].filter(Boolean).join(" · ") : "", L + 1.5, y2 + 10.5, { maxWidth: 49 });
    font(7);
    doc.text([from?.address ?? "", [from?.zip, from?.city].filter(Boolean).join(" "), [from?.contact, from?.phone].filter(Boolean).join(" · ")].filter(Boolean), L + 1.5, y2 + 14.5, { maxWidth: 49 });
    // έκδοση | παραλαβή
    const mx = L + 56;
    const mw = 86;
    rect(mx, y2, mw, h);
    font(8, true);
    doc.text("ΕΚΔΟΣΗ", mx + mw / 4, y2 + 5.5, { align: "center" });
    doc.text("ΠΑΡΑΛΑΒΗ", mx + (3 * mw) / 4, y2 + 5.5, { align: "center" });
    doc.setLineWidth(0.6);
    doc.line(mx + mw / 2, y2 + 2.5, mx + mw / 2, y2 + 6.8);
    doc.setLineWidth(0.25);
    font(6.4, false, DIM);
    doc.text("Υπογραφή / ημ/νία & ώρα", mx + mw / 4, y2 + h - 2.5, { align: "center" });
    doc.text("Υπογραφή / ημ/νία & ώρα", mx + (3 * mw) / 4, y2 + h - 2.5, { align: "center" });
    // μεταφορέας
    const tx = mx + mw + 4;
    cell(tx, y2, R - tx, 6.5, "ΜΕΤΑΦΟΡΕΑΣ / ΟΔΗΓΟΣ", { head: true });
    rect(tx, y2 + 6.5, R - tx, h - 6.5);
    font(6.4, false, DIM);
    doc.text("Υπογραφή", tx + (R - tx) / 2, y2 + h - 2.5, { align: "center" });
    if (t.received_note) {
      font(6.8, true, INK);
      doc.text(doc.splitTextToSize(`Παρατηρήσεις παραλαβής: ${t.received_note}`, R - L).slice(0, 1), L, y2 + h + 3.6);
    }
  };

  const pageFooter = () => {
    const H = doc.internal.pageSize.getHeight();
    const y = H - 20;
    doc.setDrawColor(200, 200, 200);
    doc.setLineWidth(0.2);
    doc.line(L + 10, y - 3, R - 10, y - 3);
    font(6.6, true);
    doc.text(COMPANY.footer[0][0], L + 10, y);
    font(6.6);
    COMPANY.footer[0].slice(1).forEach((s, i) => s && doc.text(s, L + 10, y + 3 + i * 2.9));
    COMPANY.footer[1].forEach((s, i) => s && doc.text(s, L + 62, y + i * 2.9));
    font(6.2, false, DIM);
    doc.text(["Εσωτερικό συνοδευτικό έγγραφο διακίνησης μεταξύ αποθηκών.", "Δεν αποτελεί φορολογικό στοιχείο — το δελτίο αποστολής με ΜΑΡΚ", `εκδίδεται από το ERP. · ${by}`], R - 10, y, { align: "right" });
  };

  copies.forEach((copy, ci) => {
    if (ci > 0) doc.addPage();
    firstPages.push(doc.getNumberOfPages());
    let pageStart = doc.getNumberOfPages();
    autoTable(doc, {
      startY: TABLE_TOP + 1,
      theme: "plain",
      margin: { left: L, right: W - R, top: TABLE_TOP + 1, bottom: doc.internal.pageSize.getHeight() - TABLE_BOTTOM + 1 },
      styles: { font: F, fontSize: 7.8, textColor: INK, cellPadding: { top: 1.2, bottom: 1.2, left: 1.4, right: 1.4 }, valign: "top", overflow: "linebreak" },
      showHead: "never",
      rowPageBreak: "avoid",
      body: lines.map((l) => [
        l.item,
        [l.description, l.lot ? `LOT:${l.lot}` : "", l.expiry ? `EXP.DATE:${dmyT(l.expiry)}` : ""].filter(Boolean).join("\n"),
        l.unit,
        fmtN(numOf(l.qty)) || l.qty,
        l.packages,
        [l.position, l.note].filter(Boolean).join(" · "),
      ]),
      columnStyles: Object.fromEntries(COLS.map((c, i) => [i, { cellWidth: c.w, halign: i === 3 || i === 4 ? "center" : i === 2 ? "center" : "left" }])),
      willDrawPage: () => {
        if (doc.getNumberOfPages() !== pageStart) {
          // νέα σελίδα στη μέση του πίνακα: κλείνουμε το πλαίσιο της προηγούμενης
          const cur = doc.getNumberOfPages();
          doc.setPage(cur - 1);
          tableFrame(TABLE_BOTTOM + 14);
          font(7.4, true, DIM);
          doc.text("— συνεχίζεται στην επόμενη σελίδα —", W / 2, TABLE_BOTTOM + 20, { align: "center" });
          doc.setPage(cur);
          pageStart = cur;
        }
        header(copy);
      },
    });
    tableFrame(TABLE_BOTTOM);
    footerBlock();
  });

  // αρίθμηση σελίδων ανά αντίγραφο + υποσέλιδο
  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    const ci = firstPages.filter((p) => p <= i).length - 1;
    const start = firstPages[ci];
    const end = (firstPages[ci + 1] ?? pages + 1) - 1;
    font(7.4, true);
    doc.text(`Σελίδα:${i - start + 1}/${end - start + 1}`, R, 42, { align: "right" });
    pageFooter();
  }
  return { doc, fileName: `deltio-endodiakinisis-${t.ref}.pdf` };
}
