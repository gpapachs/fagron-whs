// Απογραφή: θέσεις με απόθεμα (από wms_stock_v) και φύλλο καταμέτρησης PDF ανά θέση.
// Χωρίς React — η σελίδα «Απογραφή» και το PDF.
import type { StockRow } from "./exports.ts";
import { routeSort } from "./route.ts";
import { code128Modules, code128Ok, modulesWidth } from "./code128.ts";

export type InvLine = StockRow;
export type InvPosition = {
  code: string;
  area: string;
  lines: InvLine[];
  items: number; // διαφορετικοί κωδικοί
  qty: number;
  expired: number; // γραμμές με λήξη < σήμερα
};

/** παλιό sync: πολλές θέσεις σε ένα πεδίο «99.8, 99.11» */
const splitPos = (p: string) => (p || "").split(/\s*,\s*/).filter(Boolean);

/** κωδικοί που δεν μπαίνουν στην απογραφή */
export const EXCLUDE = /^5[46]/;

export function groupPositions(rows: StockRow[], today = new Date().toISOString().slice(0, 10)): InvPosition[] {
  const map = new Map<string, InvPosition>();
  for (const r of rows) {
    if (!(r.qty > 0)) continue;
    if (EXCLUDE.test(r.item)) continue; // 54*/56* (δείγματα) εκτός απογραφής
    const ps = splitPos(r.position);
    for (const p of ps.length ? ps : ["(χωρίς θέση)"]) {
      let g = map.get(p);
      if (!g) map.set(p, (g = { code: p, area: r.area || "", lines: [], items: 0, qty: 0, expired: 0 }));
      g.lines.push(r);
    }
  }
  const out = [...map.values()];
  for (const g of out) {
    g.lines.sort((a, b) => a.item.localeCompare(b.item, "el", { numeric: true }) || (a.lot || "").localeCompare(b.lot || "") || (a.serial || "").localeCompare(b.serial || ""));
    g.items = new Set(g.lines.map((l) => l.item)).size;
    g.qty = g.lines.reduce((a, l) => a + l.qty, 0);
    g.expired = g.lines.filter((l) => l.expiry && l.expiry < today).length;
    if (!g.area) g.area = g.lines.find((l) => l.area)?.area ?? "";
  }
  return routeSort(out, (g) => g.code);
}

// ---------------------------------------------------------------- PDF

const FONT = "DejaVu";
const INK: [number, number, number] = [17, 24, 39];
const DIM: [number, number, number] = [100, 116, 139];
const ACCENT: [number, number, number] = [206, 48, 44];
const LINE: [number, number, number] = [203, 213, 225];
const RED: [number, number, number] = [185, 28, 28];

const q = (n: number) => n.toLocaleString("el-GR", { maximumFractionDigits: 3 });
const exp = (iso?: string | null) => (iso ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : "");
const when = (d: Date) =>
  d.toLocaleString("el-GR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const stamp = (d: Date) => d.toISOString().slice(0, 16).replace(/[-:T]/g, "").replace(/^(\d{8})/, "$1-");

export type CountSheetOpts = {
  blind: boolean; // χωρίς ποσότητα WMS (τυφλή καταμέτρηση)
  pagePerPosition: boolean;
  generatedAt: Date;
  userEmail: string | null;
  syncedAt: string | null;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type JsPDFCtor = any;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AutoTableFn = (doc: any, options: any) => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function bars(doc: any, text: string, x: number, y: number, h: number, maxW: number) {
  if (!code128Ok(text)) return;
  const mods = code128Modules(text);
  const mod = Math.min(0.33, maxW / modulesWidth(mods));
  let cx = x;
  doc.setFillColor(0, 0, 0);
  mods.forEach((m, i) => {
    if (i % 2 === 0) doc.rect(cx, y, m * mod, h, "F");
    cx += m * mod;
  });
  return cx - x;
}

export function countSheetPdf(jsPDF: JsPDFCtor, autoTable: AutoTableFn, fonts: { regular: string; bold: string }, positions: InvPosition[], o: CountSheetOpts) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4", compress: true });
  doc.addFileToVFS("DejaVu.ttf", fonts.regular);
  doc.addFont("DejaVu.ttf", FONT, "normal");
  doc.addFileToVFS("DejaVu-Bold.ttf", fonts.bold);
  doc.addFont("DejaVu-Bold.ttf", FONT, "bold");
  doc.setFont(FONT, "normal");
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const today = o.generatedAt.toISOString().slice(0, 10);
  const lines = positions.reduce((a, p) => a + p.lines.length, 0);

  // κεφαλίδα εγγράφου (1η σελίδα)
  doc.setFillColor(...ACCENT);
  doc.rect(14, 12, 3, 12, "F");
  doc.setFont(FONT, "bold");
  doc.setFontSize(17);
  doc.setTextColor(...INK);
  doc.text("Απογραφή · φύλλο καταμέτρησης", 20, 19);
  doc.setFont(FONT, "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...DIM);
  doc.text("Fagron Hellas · Αποθήκη", 20, 24);
  doc.setFontSize(9);
  doc.text(
    `Δημιουργήθηκε: ${when(o.generatedAt)}${o.userEmail ? ` · ${o.userEmail.replace(/@whs\.local$/i, "")}` : ""}${o.syncedAt ? ` · απόθεμα WMS: ${when(new Date(o.syncedAt))}` : ""}`,
    14,
    31
  );
  doc.text(
    `${positions.length.toLocaleString("el-GR")} θέσεις · ${lines.toLocaleString("el-GR")} γραμμές${o.blind ? " · τυφλή καταμέτρηση (χωρίς ποσότητα WMS)" : ""}`,
    14,
    35.6
  );
  doc.text("Οδηγία: μέτρησε κάθε γραμμή, γράψε την ποσότητα που βρήκες και σημείωσε ✓. Ό,τι βρεις που δεν είναι στη λίστα, γράψ' το στις κενές γραμμές.", 14, 40.2, { maxWidth: W - 28 });
  doc.setDrawColor(...LINE);
  doc.line(14, 46, W - 14, 46);
  let y = 51;

  positions.forEach((p, idx) => {
    // όλη η θέση στην ίδια σελίδα όταν χωράει σε μία· αλλιώς τουλάχιστον τίτλος + 3 γραμμές
    const full = 13 + 8 + (p.lines.length + 2) * 8 + 12;
    const need = full <= H - 32 ? full : 13 + 8 + 3 * 8;
    if (idx > 0 && (o.pagePerPosition || y + need > H - 18)) {
      doc.addPage();
      y = 16;
    }
    // τίτλος θέσης + barcode
    doc.setFont(FONT, "bold");
    doc.setFontSize(14);
    doc.setTextColor(...INK);
    doc.text(p.code, 14, y + 5);
    doc.setFont(FONT, "normal");
    doc.setFontSize(8.5);
    doc.setTextColor(...DIM);
    doc.text(`${p.area ? p.area + " · " : ""}${p.items} κωδ. · ${p.lines.length} γραμμές${o.blind ? "" : ` · σύνολο ${q(p.qty)}`}`, 14, y + 10);
    bars(doc, p.code, W - 14 - 60, y, 9, 60);
    y += 13;
    const body = p.lines.map((l) => {
      const expired = !!(l.expiry && l.expiry < today);
      const r = [l.item, l.description, l.lot || "", l.serial || "", exp(l.expiry) + (expired ? " !" : "")];
      return o.blind ? [...r, "", ""] : [...r, q(l.qty), "", ""];
    });
    const blank = o.blind ? 7 : 8;
    for (let i = 0; i < 2; i++) body.push(Array(blank).fill("")); // κενές για ό,τι βρεθεί επιπλέον
    const startPage = doc.getCurrentPageInfo().pageNumber;
    autoTable(doc, {
      startY: y,
      margin: { left: 14, right: 14, bottom: 16, top: 16 },
      head: [o.blind ? ["Κωδικός", "Περιγραφή", "Παρτίδα", "Serial", "Λήξη", "Μέτρηση", "✓"] : ["Κωδικός", "Περιγραφή", "Παρτίδα", "Serial", "Λήξη", "WMS", "Μέτρηση", "✓"]],
      body,
      theme: "grid",
      styles: { font: FONT, fontSize: 7.6, textColor: INK, cellPadding: 1.4, lineColor: LINE, lineWidth: 0.15, valign: "middle", minCellHeight: 7 },
      headStyles: { font: FONT, fontStyle: "bold", fillColor: [241, 245, 249], textColor: [51, 65, 85], fontSize: 7.2 },
      columnStyles: o.blind
        ? { 0: { cellWidth: 19, fontStyle: "bold" }, 1: { cellWidth: "auto" }, 2: { cellWidth: 30 }, 3: { cellWidth: 26 }, 4: { cellWidth: 20 }, 5: { cellWidth: 22 }, 6: { cellWidth: 8 } }
        : { 0: { cellWidth: 19, fontStyle: "bold" }, 1: { cellWidth: "auto" }, 2: { cellWidth: 29 }, 3: { cellWidth: 25 }, 4: { cellWidth: 20 }, 5: { cellWidth: 14, halign: "right" }, 6: { cellWidth: 19 }, 7: { cellWidth: 8 } },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      didDrawPage: (d: any) => {
        if (d.pageNumber > 1 || doc.getCurrentPageInfo().pageNumber !== startPage) {
          doc.setFont(FONT, "bold");
          doc.setFontSize(9);
          doc.setTextColor(...DIM);
          doc.text(`${p.code} (συνέχεια)`, 14, 12);
        }
      },
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      didParseCell: (d: any) => {
        if (d.section === "body" && d.column.index === 4 && String(d.cell.raw).endsWith(" !")) {
          d.cell.styles.textColor = RED;
          d.cell.styles.fontStyle = "bold";
        }
      },
    });
    y = doc.lastAutoTable.finalY + 4;
    if (y + 8 > H - 16) {
      doc.addPage();
      y = 16;
    }
    doc.setFontSize(8);
    doc.setTextColor(...DIM);
    doc.text("Μέτρησε: ____________________   Ώρα: ________   Υπογραφή: ____________________", 14, y + 3);
    y += 11;
  });

  const pages = doc.getNumberOfPages();
  for (let i = 1; i <= pages; i++) {
    doc.setPage(i);
    doc.setFont(FONT, "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(...DIM);
    doc.text("Απογραφή · Fagron Hellas", 14, H - 8);
    doc.text(`Σελίδα ${i} / ${pages}`, W - 14, H - 8, { align: "right" });
  }
  return { doc, fileName: `apografi-${stamp(o.generatedAt)}.pdf` };
}
