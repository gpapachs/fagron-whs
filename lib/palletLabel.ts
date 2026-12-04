// Ετικέτα παλέτας / θέσης 99 × 150 mm (κάθετη) με barcode Code 128.
//  - «θέση»: μεγάλος κωδικός θέσης + μεγάλο barcode
//  - «απόθεμα»: θέση + barcode στο πάνω μέρος, από κάτω ΕΝΑΣ κωδικός είδους της θέσης (με barcode),
//    περιγραφή, παρτίδες / λήξεις / ποσότητες και σύνολο — μία ετικέτα ανά κωδικό
// Η διάταξη βγαίνει μία φορά ως λίστα εντολών και ζωγραφίζεται σε PDF (jsPDF) ή σε bitmap για
// απευθείας εκτύπωση σε Zebra (ZPL ^GFA μέσω bitmapToZpl του labels.ts — ελληνικά χωρίς γραμματοσειρές).
import { code128Modules, code128Ok, modulesWidth } from "./code128.ts";
import { PT_MM, type LabelFonts, type MonoBitmap, type Measure } from "./labels.ts";

export const PALLET_W = 99;
export const PALLET_H = 150;

export type PalletLot = { lot: string; expiry: string | null; qty: number };
export type PalletLabel = {
  position: string;
  area: string; // περιγραφή θέσης στο WMS (π.χ. 3PL-SAMARAS TRANS)
  stock?: {
    item: string;
    description: string;
    lots: PalletLot[];
    total: number;
    index: number; // 1..of: ποιος κωδικός της θέσης
    of: number;
  } | null;
  /** έως 4 κωδικοί σε μία ετικέτα (λωρίδες κάτω από τη θέση) */
  multi?: { items: PalletItem[]; first: number; of: number } | null;
  empty?: boolean; // ζητήθηκε απόθεμα αλλά η θέση είναι άδεια
  printedAt: Date;
};

export type PalletItem = { item: string; description: string; lots: PalletLot[]; total: number };

export type PalletOp =
  | { t: "text"; x: number; y: number; text: string; size: number; bold: boolean; align?: "left" | "center" | "right" }
  | { t: "bars"; x: number; y: number; w: number; h: number; modules: number[] }
  | { t: "rect"; x: number; y: number; w: number; h: number; fill: boolean; lw?: number }
  | { t: "line"; x1: number; y1: number; x2: number; y2: number; lw: number };

const M = 5; // περιθώριο
const QUIET = 10; // modules λευκό αριστερά/δεξιά του barcode

const pad = (n: number) => String(n).padStart(2, "0");
const fdate = (d: Date) => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
const fexp = (s: string | null) => {
  if (!s) return "—";
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : s;
};
export const fqty = (n: number) => n.toLocaleString("el-GR", { maximumFractionDigits: 3 });

function fit(measure: Measure, text: string, maxW: number, size: number, min: number, bold: boolean) {
  let s = size;
  while (s > min && measure(text, s, bold) > maxW) s -= 0.5;
  return s;
}

function wrap(measure: Measure, text: string, maxW: number, size: number, bold: boolean): string[] {
  const out: string[] = [];
  let cur = "";
  for (const w of text.split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${w}` : w;
    if (cur && measure(next, size, bold) > maxW) {
      out.push(cur);
      cur = w;
    } else cur = next;
  }
  if (cur) out.push(cur);
  return out;
}

/** barcode κεντραρισμένο σε πλάτος maxW (με τα περιθώρια ησυχίας μέσα), module έως maxModule mm */
function barcode(ops: PalletOp[], text: string, y: number, h: number, maxW: number, maxModule: number) {
  if (!code128Ok(text)) return false;
  const mods = code128Modules(text);
  const total = modulesWidth(mods) + 2 * QUIET;
  const mod = Math.min(maxModule, maxW / total);
  const w = modulesWidth(mods) * mod;
  ops.push({ t: "bars", x: (PALLET_W - w) / 2, y, w, h, modules: mods });
  return true;
}

export function layoutPallet(l: PalletLabel, measure: Measure): PalletOp[] {
  const ops: PalletOp[] = [];
  const W = PALLET_W;
  const inner = W - 2 * M;
  const text = (x: number, y: number, t: string, size: number, bold: boolean, align: "left" | "center" | "right" = "left") =>
    ops.push({ t: "text", x, y, text: t, size, bold, align });
  const footer = l.stock || l.multi ? `Απόθεμα WMS ${fdate(l.printedAt)} · Fagron Hellas` : `Fagron Hellas · ${fdate(l.printedAt)}`;

  ops.push({ t: "rect", x: 2, y: 2, w: W - 4, h: PALLET_H - 4, fill: false, lw: 0.6 });

  if (!l.stock && !l.multi) {
    // ---------------- ετικέτα θέσης
    text(M + 1, M + 6, "ΘΕΣΗ", 14, true);
    if (l.area) text(W - M - 1, M + 6, l.area, fit(measure, l.area, inner - 30, 11, 7, false), false, "right");
    ops.push({ t: "line", x1: M, y1: M + 9, x2: W - M, y2: M + 9, lw: 0.4 });
    const ps = fit(measure, l.position, inner - 2, 64, 20, true);
    const py = 22 + ps * PT_MM;
    text(W / 2, py, l.position, ps, true, "center");
    const by = py + 10;
    barcode(ops, l.position, by, 55, inner, 0.9);
    text(W / 2, by + 55 + 7, l.position, 14, false, "center");
    if (l.empty) {
      const y0 = by + 55 + 14;
      ops.push({ t: "rect", x: M + 8, y: y0, w: inner - 16, h: 12, fill: false, lw: 0.6 });
      const et = "ΚΕΝΗ ΘΕΣΗ — χωρίς απόθεμα";
      text(W / 2, y0 + 8.3, et, fit(measure, et, inner - 22, 14, 8, true), true, "center");
    }
    text(W / 2, PALLET_H - M - 1, footer, 8, false, "center");
    return ops;
  }

  if (l.multi) return layoutMulti(l, measure, ops, footer);

  // ---------------- ετικέτα αποθέματος (ένας κωδικός)
  const s = l.stock!;
  text(M + 1, M + 5.5, "ΘΕΣΗ", 10, true);
  if (l.area) text(W - M - 1, M + 5.5, l.area, fit(measure, l.area, inner - 25, 9, 6, false), false, "right");
  const ps = fit(measure, l.position, inner - 2, 32, 16, true);
  let y = M + 8 + ps * PT_MM;
  text(W / 2, y, l.position, ps, true, "center");
  y += 3;
  barcode(ops, l.position, y, 18, inner, 0.75);
  y += 18 + 3;
  ops.push({ t: "rect", x: M, y, w: inner, h: 0.9, fill: true });
  y += 3;

  text(M + 1, y + 4, "ΚΩΔΙΚΟΣ", 10, true);
  if (s.of > 1) text(W - M - 1, y + 4, `${s.index} / ${s.of} κωδικοί στη θέση`, 9, false, "right");
  const cs = fit(measure, s.item, inner - 2, 34, 18, true);
  y += 5 + cs * PT_MM;
  text(W / 2, y, s.item, cs, true, "center");
  y += 2.5;
  if (barcode(ops, s.item, y, 12, inner - 10, 0.6)) y += 12;
  y += 5.5;
  const dl = wrap(measure, s.description || "—", inner - 2, 12, true).slice(0, 2);
  for (const d of dl) {
    text(M + 1, y, d, fit(measure, d, inner - 2, 12, 8, true), true);
    y += 5.2;
  }
  y += 1;

  // πίνακας παρτίδων
  const bottom = PALLET_H - M - 20; // χώρος για σύνολο + υποσέλιδο
  const cx = [M + 1, M + 50, W - M - 1];
  ops.push({ t: "line", x1: M, y1: y, x2: W - M, y2: y, lw: 0.4 });
  y += 4.6;
  text(cx[0], y, "Παρτίδα", 9, true);
  text(cx[1], y, "Λήξη", 9, true);
  text(cx[2], y, "Ποσότητα", 9, true, "right");
  y += 1.6;
  ops.push({ t: "line", x1: M, y1: y, x2: W - M, y2: y, lw: 0.25 });
  const rowH = 5.8;
  const fitRows = Math.max(1, Math.floor((bottom - y) / rowH));
  const lots = [...s.lots].sort((a, b) => (a.expiry ?? "9").localeCompare(b.expiry ?? "9") || a.lot.localeCompare(b.lot));
  const shown = lots.length > fitRows ? lots.slice(0, fitRows - 1) : lots;
  for (const r of shown) {
    y += rowH;
    text(cx[0], y, r.lot || "—", fit(measure, r.lot || "—", 47, 12, 7, false), false);
    text(cx[1], y, fexp(r.expiry), 12, false);
    text(cx[2], y, fqty(r.qty), 12, true, "right");
  }
  if (shown.length < lots.length) {
    const rest = lots.slice(shown.length);
    y += rowH;
    text(cx[0], y, `+${rest.length} παρτίδες ακόμα`, 11, false);
    text(cx[2], y, fqty(rest.reduce((a, r) => a + r.qty, 0)), 12, true, "right");
  }

  // σύνολο
  const ty = PALLET_H - M - 9;
  ops.push({ t: "rect", x: M, y: ty - 10, w: inner, h: 13, fill: false, lw: 0.7 });
  text(M + 3, ty - 1, "ΣΥΝΟΛΟ", 14, true);
  text(W - M - 3, ty - 0.5, fqty(s.total), fit(measure, fqty(s.total), 50, 22, 12, true), true, "right");
  text(W / 2, PALLET_H - M - 1, footer, 8, false, "center");
  return ops;
}

const MMYY = (s: string | null) => {
  const m = (s ?? "").match(/^(\d{4})-(\d{2})/);
  return m ? `${m[2]}/${m[1].slice(2)}` : "—";
};

/** θέση + barcode στο πάνω μέρος, από κάτω 4 λωρίδες (μία ανά κωδικό) */
function layoutMulti(l: PalletLabel, measure: Measure, ops: PalletOp[], footer: string): PalletOp[] {
  const W = PALLET_W;
  const inner = W - 2 * M;
  const mu = l.multi!;
  const text = (x: number, y: number, t: string, size: number, bold: boolean, align: "left" | "center" | "right" = "left") =>
    ops.push({ t: "text", x, y, text: t, size, bold, align });
  text(M + 1, M + 5.5, "ΘΕΣΗ", 10, true);
  if (l.area) text(W - M - 1, M + 5.5, l.area, fit(measure, l.area, inner - 25, 9, 6, false), false, "right");
  const ps = fit(measure, l.position, inner - 2, 28, 16, true);
  let y = M + 8 + ps * PT_MM;
  text(W / 2, y, l.position, ps, true, "center");
  y += 2.5;
  barcode(ops, l.position, y, 14, inner, 0.7);
  y += 14 + 2;
  ops.push({ t: "rect", x: M, y, w: inner, h: 0.9, fill: true });
  const last = mu.first + mu.items.length - 1;
  const cnt = mu.of > 1 ? `Κωδικοί ${mu.first}${last > mu.first ? `–${last}` : ""} από ${mu.of}` : "1 κωδικός";
  y += 4.2;
  text(M + 1, y, "ΑΠΟΘΕΜΑ ΘΕΣΗΣ", 8.5, true);
  text(W - M - 1, y, cnt, 8.5, false, "right");
  y += 1.3;
  const top = y;
  const slotH = (PALLET_H - M - 4.5 - top) / 4;
  mu.items.forEach((it, i) => {
    const y0 = top + i * slotH;
    if (i > 0) ops.push({ t: "line", x1: M, y1: y0, x2: W - M, y2: y0, lw: 0.35 });
    // κωδικός (αριστερά) + σύνολο (δεξιά)
    const q = fqty(it.total);
    const qs = fit(measure, q, 34, 16, 9, true);
    text(W - M - 1, y0 + 6.4, q, qs, true, "right");
    text(M + 1, y0 + 6.4, it.item, fit(measure, it.item, inner - measure(q, qs, true) - 6, 16, 9, true), true);
    // barcode κωδικού αριστερά, παρτίδες δεξιά
    const bw = 54;
    if (code128Ok(it.item)) {
      const mods = code128Modules(it.item);
      const mod = Math.min(0.42, (bw - 2) / modulesWidth(mods));
      ops.push({ t: "bars", x: M + 1, y: y0 + 8, w: modulesWidth(mods) * mod, h: 8.5, modules: mods });
    }
    const lx = M + bw + 3;
    const lw = W - M - 1 - lx;
    const lots = [...it.lots].sort((a, b) => (a.expiry ?? "9").localeCompare(b.expiry ?? "9") || a.lot.localeCompare(b.lot));
    const lines =
      lots.length === 1
        ? [`Π. ${lots[0].lot || "—"}`, `Λήξη ${fexp(lots[0].expiry)}`]
        : [
            ...lots.slice(0, lots.length > 3 ? 2 : 3).map((r) => `${r.lot || "—"} · ${MMYY(r.expiry)} · ${fqty(r.qty)}`),
            ...(lots.length > 3 ? [`+${lots.length - 2} παρτίδες (${fqty(lots.slice(2).reduce((a, r) => a + r.qty, 0))})`] : []),
          ];
    lines.forEach((t, k) => text(lx, y0 + 10 + k * 3.1, t, fit(measure, t, lw, 7.5, 5.5, k === 0 && lots.length === 1), k === 0 && lots.length === 1));
    // περιγραφή (μία γραμμή, μικραίνει ή κόβεται)
    const full = it.description || "—";
    const ds = fit(measure, full, inner - 2, 9.5, 7, true);
    let d = full;
    for (let n = full.length; measure(d, ds, true) > inner - 2 && n > 4; n--) d = full.slice(0, n).trimEnd() + "…";
    text(M + 1, y0 + slotH - 2.2, d, ds, true);
  });
  text(W / 2, PALLET_H - M - 1, footer, 8, false, "center");
  return ops;
}

// ------------------------------------------------------------------ PDF
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function palletPdf(jsPDF: any, fonts: LabelFonts, labels: PalletLabel[], copies = 1) {
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: [PALLET_W, PALLET_H], compress: true });
  doc.addFileToVFS("DejaVu.ttf", fonts.regular);
  doc.addFont("DejaVu.ttf", "DejaVu", "normal");
  doc.addFileToVFS("DejaVu-Bold.ttf", fonts.bold);
  doc.addFont("DejaVu-Bold.ttf", "DejaVu", "bold");
  const measure: Measure = (t, size, bold) => {
    doc.setFont("DejaVu", bold ? "bold" : "normal");
    doc.setFontSize(size);
    return doc.getTextWidth(t);
  };
  let first = true;
  for (const l of labels) {
    const ops = layoutPallet(l, measure);
    for (let c = 0; c < Math.max(1, copies); c++) {
      if (!first) doc.addPage([PALLET_W, PALLET_H], "portrait");
      first = false;
      doc.setTextColor(0, 0, 0);
      doc.setDrawColor(0, 0, 0);
      doc.setFillColor(0, 0, 0);
      for (const op of ops) {
        if (op.t === "text") {
          doc.setFont("DejaVu", op.bold ? "bold" : "normal");
          doc.setFontSize(op.size);
          doc.text(op.text, op.x, op.y, op.align && op.align !== "left" ? { align: op.align } : undefined);
        } else if (op.t === "bars") {
          const mod = op.w / modulesWidth(op.modules);
          let x = op.x;
          op.modules.forEach((m, i) => {
            if (i % 2 === 0) doc.rect(x, op.y, m * mod, op.h, "F");
            x += m * mod;
          });
        } else if (op.t === "rect") {
          doc.setLineWidth(op.lw ?? 0.3);
          doc.rect(op.x, op.y, op.w, op.h, op.fill ? "F" : "S");
        } else {
          doc.setLineWidth(op.lw);
          doc.line(op.x1, op.y1, op.x2, op.y2);
        }
      }
    }
  }
  return doc;
}

// ------------------------------------------------------------------ bitmap (Zebra)
/** Ζωγραφίζει την ετικέτα στην ανάλυση του εκτυπωτή· οι μπάρες σε ΑΚΕΡΑΙΕΣ κουκκίδες ανά module. */
export function palletBitmap(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  canvas: any,
  l: PalletLabel,
  dpi: number,
  fontFamily: string
): MonoBitmap {
  const d = dpi / 25.4;
  const cw = Math.round(PALLET_W * d);
  const ch = Math.round(PALLET_H * d);
  canvas.width = cw;
  canvas.height = ch;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, cw, ch);
  const font = (size: number, bold: boolean) => `${bold ? "bold " : ""}${size * PT_MM * d}px ${fontFamily}`;
  const measure: Measure = (t, size, bold) => {
    ctx.font = font(size, bold);
    return ctx.measureText(t).width / d;
  };
  ctx.textBaseline = "alphabetic";
  ctx.fillStyle = "#000";
  ctx.strokeStyle = "#000";
  for (const op of layoutPallet(l, measure)) {
    if (op.t === "text") {
      ctx.font = font(op.size, op.bold);
      ctx.textAlign = op.align ?? "left";
      ctx.fillText(op.text, op.x * d, op.y * d);
    } else if (op.t === "bars") {
      const total = modulesWidth(op.modules);
      const mod = Math.max(1, Math.floor((op.w * d) / total));
      let x = Math.round((cw - total * mod) / 2);
      const y0 = Math.round(op.y * d);
      const h = Math.round(op.h * d);
      op.modules.forEach((m, i) => {
        if (i % 2 === 0) ctx.fillRect(x, y0, m * mod, h);
        x += m * mod;
      });
    } else if (op.t === "rect") {
      if (op.fill) ctx.fillRect(Math.round(op.x * d), Math.round(op.y * d), Math.round(op.w * d), Math.max(1, Math.round(op.h * d)));
      else {
        ctx.lineWidth = Math.max(1, Math.round((op.lw ?? 0.3) * d));
        ctx.strokeRect(op.x * d, op.y * d, op.w * d, op.h * d);
      }
    } else {
      ctx.lineWidth = Math.max(1, Math.round(op.lw * d));
      ctx.beginPath();
      ctx.moveTo(op.x1 * d, op.y1 * d);
      ctx.lineTo(op.x2 * d, op.y2 * d);
      ctx.stroke();
    }
  }
  const img = ctx.getImageData(0, 0, cw, ch).data;
  const bits = new Uint8Array(cw * ch);
  for (let i = 0; i < cw * ch; i++) {
    const lum = 0.299 * img[i * 4] + 0.587 * img[i * 4 + 1] + 0.114 * img[i * 4 + 2];
    bits[i] = lum < 150 ? 1 : 0;
  }
  return { width: cw, height: ch, bits };
}

// ------------------------------------------------------------------ είσοδος θέσεων
/**
 * Κείμενο -> λίστα θέσεων. Μία ανά γραμμή (ή με κόμμα / κενό). Εύρος με «..», « - » ή « έως »
 * όταν οι δύο άκρες έχουν το ίδιο πρόθεμα και αριθμό στο τέλος:
 * 3PL-000001..3PL-000020 -> 20 θέσεις (κρατά τα μηδενικά).
 */
export function parsePositions(txt: string, max = 1000): { list: string[]; error: string | null } {
  const out: string[] = [];
  let error: string | null = null;
  for (const raw of txt.split(/[\n,;]+/)) {
    const s = raw.trim().toUpperCase();
    if (!s) continue;
    const r = s.match(/^(\S+?)\s*(?:\.\.|–|\s-\s|\s(?:ΕΩΣ|ΈΩΣ|TO)\s)\s*(\S+)$/);
    if (r) {
      const a = r[1].match(/^(.*?)(\d+)$/);
      const b = r[2].match(/^(.*?)(\d+)$/);
      if (!a || !b || a[1] !== b[1]) {
        error = `Το εύρος «${s}» δεν έχει ίδιο πρόθεμα και αριθμό στο τέλος`;
        continue;
      }
      const from = Number(a[2]);
      const to = Number(b[2]);
      const width = a[2].length;
      const step = from <= to ? 1 : -1;
      for (let n = from; step > 0 ? n <= to : n >= to; n += step) {
        out.push(`${a[1]}${String(n).padStart(width, "0")}`);
        if (out.length >= max) return { list: out, error: `Έως ${max} θέσεις τη φορά` };
      }
    } else for (const p of s.split(/\s+/)) out.push(p);
    if (out.length >= max) return { list: out.slice(0, max), error: `Έως ${max} θέσεις τη φορά` };
  }
  return { list: [...new Set(out)], error };
}

/** Γραμμές αποθέματος μιας θέσης -> μία ετικέτα ανά κωδικό είδους. */
export function stockLabels(
  position: string,
  area: string,
  rows: { item: string; description: string; lot: string | null; expiry: string | null; qty: number }[],
  printedAt: Date,
  perLabel: 1 | 4 = 1
): PalletLabel[] {
  const by = new Map<string, { description: string; lots: Map<string, PalletLot> }>();
  for (const r of rows) {
    if (!(r.qty > 0)) continue;
    const g = by.get(r.item) ?? { description: r.description, lots: new Map() };
    const k = `${r.lot ?? ""}|${r.expiry ?? ""}`;
    const cur = g.lots.get(k) ?? { lot: r.lot ?? "", expiry: r.expiry, qty: 0 };
    cur.qty += r.qty;
    g.lots.set(k, cur);
    if (!g.description && r.description) g.description = r.description;
    by.set(r.item, g);
  }
  const items = [...by.entries()].sort((a, b) => a[0].localeCompare(b[0], "el", { numeric: true }));
  if (!items.length) return [{ position, area, empty: true, printedAt }];
  if (perLabel === 4) {
    const all: PalletItem[] = items.map(([item, g]) => {
      const lots = [...g.lots.values()];
      return { item, description: g.description, lots, total: lots.reduce((a, r) => a + r.qty, 0) };
    });
    const out: PalletLabel[] = [];
    for (let i = 0; i < all.length; i += 4) out.push({ position, area, printedAt, multi: { items: all.slice(i, i + 4), first: i + 1, of: all.length } });
    return out;
  }
  return items.map(([item, g], i) => {
    const lots = [...g.lots.values()];
    return {
      position,
      area,
      printedAt,
      stock: { item, description: g.description, lots, total: lots.reduce((a, r) => a + r.qty, 0), index: i + 1, of: items.length },
    };
  });
}
