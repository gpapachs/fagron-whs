// Pending / Open orders (Excel από το ERP) ↔ λίστες του WMS.
// Ταίριασμα: Tradecode (ΠΑΡ) = wms_orders.doc_no και Item Code = wms_orders.item.
//  - SALEXPORTLS: η γραμμή της παραγγελίας στο WMS· qty = ό,τι μένει ανοιχτό τώρα, init_qty = αρχική.
//  - SALEXPORTCL: εκτελεσμένες λίστες (qty = ποσότητα που εκτελέστηκε).

export type OOCell = string | number | null;
export type OOFile = { headers: string[]; rows: OOCell[][] };

export type OORow = {
  idx: number;
  date: string; // dd/mm/yyyy όπως στο Excel
  doc: string;
  customer: string;
  invoice: string;
  item: string;
  description: string;
  ordered: number | null;
  pending: number | null;
  /** ERP: ποσότητα σε ΠΩΛ συνδεδεμένα στη γραμμή */
  delivered: number | null;
  totalKg: number | null;
  avail: string; // στήλη status του Excel (Available / Unavailable)
  request: string;
  orderStatus: string;
  priority: string;
  salesman: string;
  comments: string;
  /** από ERP: σειρά (00ΠΑΡ / 00WOR / 00FLO), κατηγορία, κωδικός πελάτη / προμηθευτή, χώρα */
  series: string;
  cat: OOCat | "";
  partnerCode: string;
  country: string;
  /** ERP: η γραμμή δεν είναι ανοιχτή στο ERP (ήρθε μόνο από ανοιχτή λίστα του WMS) */
  erpClosed: boolean;
  raw: OOCell[];
};

export type OOCat = "GR" | "EXPORT" | "IMPORT";
export const OO_CAT_TXT: Record<OOCat, string> = { GR: "Ελλάδα", EXPORT: "Εξαγωγές", IMPORT: "Εισαγωγές" };

export type WmsLine = { type: "CL" | "LS"; doc: string; item: string; qty: number; init: number; completed: boolean; status: string; synced: boolean | null; list_no: string; date: string | null; collected: boolean; collected_by: string | null };

export type OOState = "done" | "partial" | "wmsonly" | "unsynced" | "open" | "missing" | "flo";
export const OO_STATE_TXT: Record<OOState, string> = {
  done: "Εκτελέστηκε",
  partial: "Μερικώς",
  unsynced: "Εκτελέστηκε · όχι συγχρονισμένη",
  wmsonly: "Κλειστή στο ERP · ανοιχτή στο WMS",
  open: "Ανοιχτή στο WMS",
  missing: "Όχι στο WMS",
  flo: "Εκτός WMS",
};
export const OO_STATE_HINT: Record<OOState, string> = {
  done: "Το WMS δεν έχει πια ανοιχτή ποσότητα για τον ΠΑΡ/κωδικό (εκτελεσμένη λίστα CL) — να βγει από τα open orders",
  partial: "Εκτελέστηκε μέρος: το ανοιχτό υπόλοιπο στο WMS είναι μικρότερο από το Pending του Excel",
  wmsonly: "Το ERP δεν έχει υπόλοιπο για τον ΠΑΡ/κωδικό, αλλά στο WMS η λίστα (SALEXPORTLS) έχει ακόμα ανοιχτή ποσότητα",
  unsynced: "Εκτελέστηκε στο WMS με λίστα SALEXPORTCL που δεν έχει συγχρονιστεί ακόμα στο ERP — αναμενόμενη διαφορά, δεν μετράει",
  open: "Το WMS έχει ακόμα ανοιχτή όλη την ποσότητα — συμφωνεί με το Excel",
  missing: "Ο ΠΑΡ ή ο κωδικός δεν βρέθηκε στις λίστες του WMS",
  flo: "Παραγγελίες FLO (εσωτερικές) και παραγγελίες σε προμηθευτές (εισαγωγές) δεν περνούν από τις λίστες πωλήσεων του WMS",
};

export type OOEval = OORow & {
  state: OOState;
  executed: number; // από λίστες CL
  openWms: number | null; // ανοιχτό υπόλοιπο LS τώρα (null αν δεν υπάρχει LS)
  doneQty: number; // πόσο από το Pending του Excel έχει εκτελεστεί
  clLists: WmsLine[];
  /** λίστες CL που δεν είναι completed (όταν δεν μετράνε) */
  clPending: WmsLine[];
  stock: number;
  note: string;
};

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const numv = (v: unknown) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v).trim();
  if (!t || /^#/.test(t)) return null;
  const n = Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(",", "."));
  return isFinite(n) ? n : null;
};
const str = (v: unknown) => {
  if (v == null) return "";
  const s = String(v).trim();
  return /^#N\/A$/i.test(s) ? "" : s;
};
export const cleanDoc = (s: string): string => s.replace(/\s+/g, "").toUpperCase();

/** εντοπισμός γραμμής επικεφαλίδων (Tradecode + Item Code) και ανάγνωση γραμμών */
export function parseOpenOrders(file: OOFile): OORow[] {
  const H = file.headers.map(norm);
  const col = (...names: string[]) => {
    for (const n of names) {
      const i = H.findIndex((h) => h === n);
      if (i >= 0) return i;
    }
    for (const n of names) {
      const i = H.findIndex((h) => h.includes(n));
      if (i >= 0) return i;
    }
    return -1;
  };
  const c = {
    date: col("date"),
    doc: col("tradecode", "trade code", "παραστατικο"),
    customer: col("customer", "πελατης"),
    invoice: col("relative invoice", "po"),
    item: col("item code", "κωδικος"),
    description: col("item description", "περιγραφη"),
    ordered: col("qty ordered"),
    pending: col("qty pending", "pending"),
    delivered: col("qty delivered"),
    totalKg: col("total (kg or l)", "total"),
    avail: col("status"),
    request: col("request date"),
    orderStatus: col("order status"),
    priority: col("priority"),
    salesman: col("salesman"),
    comments: col("internal comments"),
    series: col("series"),
    cat: col("category"),
    partnerCode: col("partner code"),
    country: col("country"),
    erpClosed: col("erp closed"),
  };
  if (c.doc < 0 || c.item < 0) throw new Error("Δεν βρέθηκαν οι στήλες «Tradecode» και «Item Code».");
  const g = (r: OOCell[], i: number) => (i >= 0 ? r[i] : null);
  return file.rows
    .map((r, idx) => ({
      idx,
      date: str(g(r, c.date)),
      doc: cleanDoc(str(g(r, c.doc))),
      customer: str(g(r, c.customer)),
      invoice: str(g(r, c.invoice)),
      item: str(g(r, c.item)),
      description: str(g(r, c.description)),
      ordered: numv(g(r, c.ordered)),
      pending: numv(g(r, c.pending)),
      delivered: numv(g(r, c.delivered)),
      totalKg: numv(g(r, c.totalKg)),
      avail: str(g(r, c.avail)),
      request: str(g(r, c.request)),
      orderStatus: str(g(r, c.orderStatus)).replace(/^-$/, ""),
      priority: str(g(r, c.priority)),
      salesman: str(g(r, c.salesman)),
      comments: str(g(r, c.comments)),
      series: str(g(r, c.series)),
      cat: (["GR", "EXPORT", "IMPORT"].includes(str(g(r, c.cat))) ? str(g(r, c.cat)) : "") as OOCat | "",
      partnerCode: str(g(r, c.partnerCode)),
      country: str(g(r, c.country)),
      erpClosed: str(g(r, c.erpClosed)) === "1",
      raw: r,
    }))
    .filter((r) => r.doc && r.item);
}

/** Excel → { headers, rows } (μόνο ό,τι υπάρχει κάτω από τη γραμμή επικεφαλίδων) */
export function sheetToFile(aoa: OOCell[][]): OOFile {
  const hi = aoa.findIndex((r) => r.some((v) => norm(v) === "tradecode") && r.some((v) => norm(v).includes("item code")));
  if (hi < 0) throw new Error("Δεν βρέθηκε γραμμή επικεφαλίδων με «Tradecode» και «Item Code» — είναι το σωστό αρχείο;");
  const headers = aoa[hi].map((v) => str(v));
  const rows = aoa.slice(hi + 1).filter((r) => r.some((v) => v != null && v !== ""));
  return {
    headers,
    rows: rows.map((r) =>
      headers.map((_, i) => {
        const v = r[i] as unknown;
        return v instanceof Date ? v.toLocaleDateString("el-GR") : ((v as OOCell) ?? null);
      })
    ),
  };
}

export const isFlo = (doc: string) => /FLO/.test(doc);
const noWms = (r: OORow) => isFlo(r.doc) || r.cat === "IMPORT";
export const wmsDocs = (rows: OORow[]) => [...new Set(rows.filter((r) => !noWms(r)).map((r) => r.doc))];

// ------------------------------------------------------------------ ERP (Atlantis) → ίδια μορφή με το Excel
export type ErpLine = {
  line_id: number;
  doc: string;
  series: string | null;
  doc_date: string | null;
  requested: string | null;
  po: string | null;
  kind: string | null;
  partner_code: string | null;
  partner_name: string | null;
  country: string | null;
  item: string | null;
  description: string | null;
  qty: number | null;
  delivered: number | null;
  pending: number | null;
  line_no: number | null;
  /** γραμμές από ανοιχτές λίστες WMS που δεν είναι ανοιχτές στο ERP */
  closed?: boolean;
  cat?: OOCat;
};
/** Πελάτες με κωδικό 00* = Ελλάδα, οι υπόλοιποι εξαγωγές· παραγγελίες σε προμηθευτές = εισαγωγές */
export const erpCat = (kind: string | null, code: string | null): OOCat => (kind === "S" ? "IMPORT" : /^00/.test((code ?? "").trim()) ? "GR" : "EXPORT");
export const ERP_HEADERS = ["Date", "Tradecode", "Series", "Category", "Partner code", "Customer", "Country", "Relative Invoice", "Item Code", "Item Description", "Qty Ordered", "Qty Delivered", "Qty Pending", "Request Date", "ERP closed"];
export function erpToFile(lines: ErpLine[]): OOFile {
  const sorted = [...lines].sort((a, b) => (b.doc_date ?? "").localeCompare(a.doc_date ?? "") || a.doc.localeCompare(b.doc) || (a.line_no ?? 0) - (b.line_no ?? 0));
  return {
    headers: ERP_HEADERS,
    rows: sorted.map((l) => [
      l.doc_date ? l.doc_date.split("-").reverse().join("/") : "",
      l.doc,
      l.series ?? "",
      l.cat ?? erpCat(l.kind, l.partner_code),
      l.partner_code ?? "",
      l.partner_name ?? "",
      l.country ?? "",
      l.po ?? "",
      l.item ?? "",
      l.description ?? "",
      l.qty,
      l.delivered,
      l.pending,
      l.requested ?? "",
      l.closed ? "1" : "",
    ]),
  };
}

/** opts.onlyCompletedCL: οι λίστες SALEXPORTCL που δεν είναι completed δεν μετράνε ως εκτέλεση (η ποσότητά τους μένει ανοιχτή) */
export function evaluateOpenOrders(rows: OORow[], wms: WmsLine[], stockByItem: Map<string, number>, opts: { onlyCompletedCL?: boolean; unsyncedNotDiff?: boolean } = {}): OOEval[] {
  const by = new Map<string, WmsLine[]>();
  const docs = new Set<string>();
  for (const w of wms) {
    const k = `${w.doc}|${w.item}`;
    by.set(k, [...(by.get(k) ?? []), w]);
    docs.add(w.doc);
  }
  // το ίδιο ΠΑΡ/κωδικός μπορεί να εμφανίζεται σε >1 γραμμές του Excel: μοιράζουμε τις εκτελέσεις με τη σειρά
  const used = new Map<string, number>();

  return rows.map((r) => {
    const stock = stockByItem.get(r.item) ?? 0;
    const pend = r.pending ?? r.ordered ?? 0;
    const base = { ...r, executed: 0, openWms: null as number | null, doneQty: 0, clLists: [] as WmsLine[], clPending: [] as WmsLine[], stock, note: "" };
    if (noWms(r)) return { ...base, state: "flo" as const };
    const k = `${r.doc}|${r.item}`;
    const lines = by.get(k) ?? [];
    if (r.erpClosed) {
      const ls = lines.filter((l) => l.type === "LS" && !l.completed);
      const openW = ls.reduce((s, l) => s + l.qty, 0);
      return { ...base, state: "wmsonly" as const, openWms: openW, note: `Υπόλοιπο ERP 0 · WMS ${openW.toLocaleString("el-GR")} (${ls.map((l) => l.list_no).join(", ")})` };
    }
    if (!lines.length) return { ...base, state: "missing" as const, note: docs.has(r.doc) ? "Ο ΠΑΡ υπάρχει στο WMS, αλλά χωρίς αυτόν τον κωδικό" : "Ο ΠΑΡ δεν υπάρχει στις λίστες του WMS" };
    const allCl = lines.filter((l) => l.type === "CL").sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""));
    // CL «completed» = κατάσταση WMS completed (όχι checked / άλλη)
    const isDone = (l: WmsLine) => l.status.toLowerCase() === "completed";
    const cl = opts.onlyCompletedCL ? allCl.filter(isDone) : allCl;
    const clPending = opts.onlyCompletedCL ? allCl.filter((l) => !isDone(l)) : [];
    const pendingQty = clPending.reduce((s, l) => s + l.qty, 0);
    const ls = lines.filter((l) => l.type === "LS");
    const executed = cl.reduce((s, l) => s + l.qty, 0);
    const ordered = Math.max(r.ordered ?? 0, ...ls.map((l) => l.init), ...cl.map((l) => l.init));
    let openWms: number | null = null;
    if (ls.length) openWms = ls.every((l) => l.completed) ? 0 : ls.filter((l) => !l.completed).reduce((s, l) => s + l.qty, 0);
    else if (ordered > 0) openWms = Math.max(0, ordered - executed);
    // μη ολοκληρωμένες CL: η ποσότητά τους θεωρείται ακόμα ανοιχτή
    if (openWms != null && pendingQty > 0) openWms = ordered > 0 ? Math.min(ordered, openWms + pendingQty) : openWms + pendingQty;
    // ό,τι έχει ήδη καλυφθεί από προηγούμενη γραμμή του ίδιου ΠΑΡ/κωδικού
    const prev = used.get(k) ?? 0;
    const openLeft = openWms == null ? null : Math.max(0, openWms - prev);
    let state: OOState;
    let doneQty = 0;
    if (openLeft == null) state = executed > 0 ? "done" : "open";
    else if (openLeft <= 1e-9) {
      state = "done";
      doneQty = pend;
    } else if (openLeft + 1e-9 < pend) {
      state = "partial";
      doneQty = pend - openLeft;
    } else state = "open";
    used.set(k, prev + Math.min(pend, openLeft ?? pend));
    // εκτέλεση με λίστα CL που δεν έχει συγχρονιστεί στο ERP: όχι διαφορά (το ERP δεν έχει ενημερωθεί ακόμα)
    const unsyncedCl = allCl.filter((l) => l.synced === false);
    if (opts.unsyncedNotDiff !== false && (state === "done" || state === "partial") && unsyncedCl.length) state = "unsynced";
    const notes: string[] = [];
    if (unsyncedCl.length) notes.push(`${unsyncedCl.length === 1 ? "Λίστα" : "Λίστες"} ${unsyncedCl.map((l) => l.list_no).join(", ")} όχι συγχρονισμένη στο ERP`);
    if (state === "done" && !cl.length) notes.push("Η γραμμή έκλεισε στο WMS χωρίς εκτελεσμένη λίστα");
    if (r.cat && r.ordered != null && r.delivered != null && r.pending != null && r.ordered - r.delivered + 1e-9 < r.pending)
      notes.push(`ERP: υπάρχει ΠΩΛ για ${r.delivered.toLocaleString("el-GR")} αλλά η εκκρεμότητα του ΠΑΡ δεν μειώθηκε`);
    const note = notes.join(" · ");
    return { ...base, state, executed, openWms, doneQty, clLists: cl, clPending, note: clPending.length ? [note, `${clPending.length} λίστα(ες) CL σε εξέλιξη δεν μετράνε`].filter(Boolean).join(" · ") : note };
  });
}

export type OOCustomer = { customer: string; lines: OOEval[]; done: number; partial: number; wmsonly: number; unsynced: number; open: number; missing: number; flo: number; color: string };
export function groupByCustomer(ev: OOEval[]): OOCustomer[] {
  const m = new Map<string, OOEval[]>();
  for (const e of ev) m.set(e.customer || "—", [...(m.get(e.customer || "—") ?? []), e]);
  return [...m.entries()]
    .map(([customer, lines]) => {
      const n = (s: OOState) => lines.filter((l) => l.state === s).length;
      const done = n("done");
      const partial = n("partial");
      return {
        customer,
        lines,
        done,
        partial,
        unsynced: n("unsynced"),
        wmsonly: n("wmsonly"),
        open: n("open"),
        missing: n("missing"),
        flo: n("flo"),
        color: done ? "blue" : partial || n("wmsonly") ? "yellow" : n("missing") ? "red" : "green",
      };
    })
    .sort((a, b) => b.done + b.partial + b.wmsonly - (a.done + a.partial + a.wmsonly) || b.lines.length - a.lines.length || a.customer.localeCompare(b.customer));
}

// ------------------------------------------------------------------ Excel εξαγωγή: οι στήλες του αρχείου + αποτέλεσμα WMS
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Any = any;
const q = (n: number) => n.toLocaleString("el-GR", { maximumFractionDigits: 3 });
const d8 = (s: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}` : "");

export function openOrdersWorkbook(XLSX: Any, file: OOFile, ev: OOEval[], fileName: string, more: { header: string; value: (e: OOEval) => string | number }[] = []) {
  const extra = ["WMS κατάσταση", "Εκτελέστηκε από το Pending", "Ανοιχτό στο WMS", "Λίστες CL (εκτελεσμένες)", "Απόθεμα WMS", "Σημείωση WMS", ...more.map((m) => m.header)];
  const out = (list: OOEval[]) => [
    [...file.headers, ...extra],
    ...list.map((e) => [
      ...file.headers.map((_, i) => e.raw[i] ?? ""),
      OO_STATE_TXT[e.state],
      e.state === "done" || e.state === "partial" || e.state === "unsynced" ? e.doneQty : "",
      e.openWms ?? "",
      e.clLists.map((l) => `${l.list_no} · ${q(l.qty)} · ${d8(l.date)}${l.collected ? " · collected" : ""}`).join(" | "),
      e.state === "flo" ? "" : e.stock,
      e.note,
      ...more.map((m) => m.value(e)),
    ]),
  ];
  const widths = [...file.headers.map((h) => ({ wch: Math.min(28, Math.max(9, h.length + 2)) })), { wch: 16 }, { wch: 12 }, { wch: 12 }, { wch: 44 }, { wch: 11 }, { wch: 40 }, ...more.map(() => ({ wch: 50 }))];
  const wb = XLSX.utils.book_new();
  const add = (name: string, list: OOEval[]) => {
    const ws = XLSX.utils.aoa_to_sheet(out(list));
    ws["!cols"] = widths;
    ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: list.length, c: file.headers.length + extra.length - 1 } }) };
    ws["!freeze"] = { xSplit: 0, ySplit: 1 };
    XLSX.utils.book_append_sheet(wb, ws, name);
  };
  add("Εκτελέστηκαν", ev.filter((e) => e.state === "done" || e.state === "partial"));
  if (ev.some((e) => e.state === "wmsonly")) add("Κλειστές ERP-ανοιχτές WMS", ev.filter((e) => e.state === "wmsonly"));
  add("Όλες", ev);
  const custs = groupByCustomer(ev);
  const sum = XLSX.utils.aoa_to_sheet([
    ["Πελάτης", "Γραμμές", "Εκτελέστηκαν", "Μερικώς", "Όχι συγχρονισμένες", "Ανοιχτές στο WMS", "Όχι στο WMS", "Εκτός WMS"],
    ...custs.map((c) => [c.customer, c.lines.length, c.done, c.partial, c.unsynced, c.open, c.missing, c.flo]),
  ]);
  sum["!cols"] = [{ wch: 40 }, { wch: 9 }, { wch: 12 }, { wch: 9 }, { wch: 15 }, { wch: 12 }, { wch: 7 }];
  XLSX.utils.book_append_sheet(wb, sum, "Σύνοψη");
  const base = fileName.replace(/\.(xlsx|xlsm|xls)$/i, "");
  return { wb, fileName: `${base || "open-orders"}_WMS_${new Date().toLocaleDateString("sv-SE")}.xlsx` };
}
