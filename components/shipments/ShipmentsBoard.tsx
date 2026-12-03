"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppBar from "@/components/AppBar";
import KpiTiles from "@/components/KpiTiles";
import LivePill from "@/components/LivePill";
import { createClient } from "@/lib/supabase/client";
import { useCoalesced, useWmsLive } from "@/lib/live";
import { relDate } from "@/lib/format";
import { displayUser } from "@/lib/users";
import { evaluateShipments, familiesOf, isoWeek, parseShipments, unorderedStock, weekRank, type CustomerEval, type ExecLine, type FreeStock, type LineState, type ShipRow, type StockPos } from "@/lib/shipments";

type Upload = { file_name: string | null; rows: number | null; source: string | null; uploaded_by: string | null; uploaded_at: string; file_mtime?: string | null };
type Scope = "current" | "all" | number;
const LS = "shipments.v1";
const STATE_TXT: Record<LineState, string> = { done: "Εκτελέστηκε", ok: "Διαθέσιμο", partial: "Μερικώς", none: "Χωρίς απόθεμα" };
const fq = (n: number | null | undefined) => (n == null ? "" : n.toLocaleString("el-GR", { maximumFractionDigits: 3 }));
const fexp = (s: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : "");
const SHIP_COLS = "sheet, row_no, customer, ship_date, week, order_date, doc, po, item, bulk, product, sku, qty_ordered, qty_initial, qty_confirmed, requirements, comments";

const num = (v: unknown) => (v == null || v === "" ? null : Number(v));
function normLine(r: Record<string, unknown>): ShipRow {
  return {
    sheet: String(r.sheet ?? ""),
    row_no: Number(r.row_no) || 0,
    customer: String(r.customer ?? ""),
    ship_date: (r.ship_date as string) ?? null,
    week: num(r.week),
    order_date: (r.order_date as string) ?? null,
    doc: String(r.doc ?? ""),
    po: String(r.po ?? ""),
    item: String(r.item ?? ""),
    bulk: String(r.bulk ?? ""),
    product: String(r.product ?? ""),
    sku: String(r.sku ?? ""),
    qty_ordered: num(r.qty_ordered),
    qty_initial: num(r.qty_initial),
    qty_confirmed: num(r.qty_confirmed),
    requirements: String(r.requirements ?? ""),
    comments: String(r.comments ?? ""),
  };
}

async function loadStockFor(codes: string[]): Promise<StockPos[]> {
  const sb = createClient();
  const out: StockPos[] = [];
  for (let i = 0; i < codes.length; i += 150) {
    const { data, error } = await sb
      .from("wms_stock_v")
      .select("item, position, area, lot, expiry, qty")
      .in("item", codes.slice(i, i + 150))
      .gt("qty", 0)
      .range(0, 9999);
    if (error) throw new Error(error.message);
    for (const r of (data as Record<string, unknown>[]) ?? [])
      out.push({ item: String(r.item), position: String(r.position ?? ""), area: (r.area as string) ?? null, lot: (r.lot as string) ?? null, expiry: (r.expiry as string) ?? null, qty: Number(r.qty) || 0 });
  }
  return out;
}

/** απόθεμα (όλες οι θέσεις) για οικογένειες κωδικών (π.χ. «16») ή για όλους (null) */
async function loadStockFamilies(fams: string[] | null): Promise<(StockPos & { description: string | null })[]> {
  const sb = createClient();
  const out: (StockPos & { description: string | null })[] = [];
  const groups = fams == null ? [null] : fams.length ? [fams] : [];
  for (const g of groups) {
    for (let from = 0; ; from += 5000) {
      let qb = sb.from("wms_stock_v").select("item, position, area, lot, expiry, qty, description").gt("qty", 0);
      if (g) qb = qb.or(g.map((f) => `item.like.${f}-*`).join(","));
      const { data, error } = await qb.order("item").order("position").range(from, from + 4999);
      if (error) throw new Error(error.message);
      const rs = (data as Record<string, unknown>[]) ?? [];
      for (const r of rs)
        out.push({
          item: String(r.item),
          position: String(r.position ?? ""),
          area: (r.area as string) ?? null,
          lot: (r.lot as string) ?? null,
          expiry: (r.expiry as string) ?? null,
          qty: Number(r.qty) || 0,
          description: (r.description as string) ?? null,
        });
      if (rs.length < 5000) break;
    }
  }
  return out;
}

/** λίστες WMS (CL εκτελεσμένες / LS προς εκτέλεση) των ίδιων ΠΑΡ */
async function loadExec(docs: string[]): Promise<ExecLine[]> {
  const sb = createClient();
  const out: ExecLine[] = [];
  for (let i = 0; i < docs.length; i += 100) {
    const { data, error } = await sb
      .from("wms_orders_v")
      .select("doc_type, doc_no, item, qty, list_no, order_date, collected, collected_by")
      .in("doc_type", ["SALEXPORTCL", "SALEXPORTLS"])
      .in("doc_no", docs.slice(i, i + 100))
      .range(0, 9999);
    if (error) throw new Error(error.message);
    for (const r of (data as Record<string, unknown>[]) ?? [])
      out.push({
        type: r.doc_type === "SALEXPORTCL" ? "CL" : "LS",
        doc: String(r.doc_no ?? ""),
        item: String(r.item ?? ""),
        qty: Number(r.qty) || 0,
        list_no: String(r.list_no ?? ""),
        date: (r.order_date as string) ?? null,
        collected: !!r.collected,
        collected_by: (r.collected_by as string) || null,
      });
  }
  return out;
}
const docsOf = (rows: ShipRow[]) => [...new Set(rows.map((r) => r.doc.replace(/\s+/g, "")).filter((d) => /ΠΑΡ/.test(d)))];

const codesOf = (rows: ShipRow[]) => [...new Set(rows.flatMap((r) => [r.item, r.bulk].filter(Boolean)))];

/** γραμμές (ήδη ταξινομημένες ανά ΠΑΡ) -> ομάδες ανά παραγγελία */
function byOrder<T extends { doc: string }>(lines: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const l of lines) m.set(l.doc, [...(m.get(l.doc) ?? []), l]);
  return [...m.entries()];
}

export default function ShipmentsBoard({ userEmail, role }: { userEmail: string | null; role: "admin" | "staff" }) {
  const [rows, setRows] = useState<ShipRow[] | null>(null);
  const [stock, setStock] = useState<StockPos[]>([]);
  const [exec, setExec] = useState<ExecLine[]>([]);
  const [upload, setUpload] = useState<Upload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [scope, setScope] = useState<Scope>("current");
  const [noWeek, setNoWeek] = useState(true);
  const [cust, setCust] = useState("");
  const [state, setState] = useState<"all" | LineState>("all");
  const [q, setQ] = useState("");
  // ανοιχτό/κλειστό που άλλαξε ο χρήστης (c:<πελάτης>, o:<πελάτης>|<ΠΑΡ>)· αλλιώς ισχύει η προεπιλογή:
  // κλειστό όταν όλες οι γραμμές έχουν εκτελεστεί
  const [flip, setFlip] = useState<Map<string, boolean>>(new Map());
  const [sortBy, setSortBy] = useState<"order" | "week">("order");
  // απόθεμα χωρίς παραγγελία στο Excel
  const [freeOpen, setFreeOpen] = useState(true);
  const [freeAll, setFreeAll] = useState(false);
  const [freeRaw, setFreeRaw] = useState<(StockPos & { description: string | null })[] | null>(null);
  const [freeErr, setFreeErr] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const current = isoWeek(new Date()).week;

  useEffect(() => {
    try {
      const s = JSON.parse(window.localStorage.getItem(LS) ?? "{}");
      if (s.scope != null) setScope(s.scope);
      if (typeof s.noWeek === "boolean") setNoWeek(s.noWeek);
    } catch {
      /* τίποτα */
    }
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem(LS, JSON.stringify({ scope, noWeek }));
    } catch {
      /* τίποτα */
    }
  }, [scope, noWeek]);

  const loadAll = useCallback(async () => {
    setError(null);
    const sb = createClient();
    const [l, u, raw] = await Promise.all([
      sb.from("shipment_lines").select(SHIP_COLS).order("sheet").order("row_no").range(0, 9999),
      sb.from("shipment_uploads").select("file_name, rows, source, uploaded_by, uploaded_at").order("uploaded_at", { ascending: false }).limit(1),
      sb.from("shipment_raw").select("file_name, file_mtime, sheets, uploaded_by, uploaded_at").limit(1),
    ]);
    if (l.error) {
      setLoading(false);
      return setError(`Οι αποστολές δεν φορτώθηκαν: ${l.error.message}`);
    }
    // πηγή: ό,τι είναι πιο πρόσφατο — το Excel από το OneDrive (συγχρονισμός, live) ή το χειροκίνητο ανέβασμα
    const up = ((u.data as Upload[] | null) ?? [])[0] ?? null;
    const rw = ((raw.data as (Upload & { sheets: { name: string; rows: (string | number | null)[][] }[] })[] | null) ?? [])[0] ?? null;
    let r: ShipRow[];
    if (rw && (!up || rw.uploaded_at >= up.uploaded_at)) {
      r = parseShipments(rw.sheets ?? []);
      setUpload({ file_name: rw.file_name, rows: r.length, source: "onedrive", uploaded_by: null, uploaded_at: rw.uploaded_at, file_mtime: rw.file_mtime });
    } else {
      r = ((l.data as Record<string, unknown>[]) ?? []).map(normLine);
      setUpload(up);
    }
    const [st, ex] = await Promise.allSettled([loadStockFor(codesOf(r)), loadExec(docsOf(r))]);
    if (st.status === "fulfilled") setStock(st.value);
    else setError(`Το απόθεμα δεν φορτώθηκε: ${(st.reason as Error).message}`);
    if (ex.status === "fulfilled") setExec(ex.value);
    else setError(`Οι λίστες του WMS δεν φορτώθηκαν: ${(ex.reason as Error).message}`);
    setRows(r);
    setLoading(false);
  }, []);
  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // live: αλλαγή αποθέματος κωδικών που μας αφορούν, πλήρης συγχρονισμός ή νέο Excel
  const pending = useRef<Set<string>>(new Set());
  const full = useRef(false);
  const orders = useRef(false);
  const flush = useCoalesced(async () => {
    const items = [...pending.current];
    const all = full.current;
    const ord = orders.current;
    pending.current = new Set();
    full.current = false;
    orders.current = false;
    try {
      if (ord && !all && rows) setExec(await loadExec(docsOf(rows)));
      if (all) {
        await loadAll();
        if (freeOpen) await loadFreeRef.current();
      }
      else if (items.length) {
        const fresh = await loadStockFor(items);
        const set = new Set(items);
        setStock((cur) => [...cur.filter((s) => !set.has(s.item)), ...fresh]);
      }
      setFlash((x) => x + 1);
    } catch {
      /* επόμενο σήμα */
    }
  });
  const freeRefresh = useCoalesced(async () => {
    await loadFreeRef.current();
  });
  const loadFreeRef = useRef<() => Promise<void>>(async () => {});
  const codeSet = useMemo(() => new Set(codesOf(rows ?? [])), [rows]);
  const live = useWmsLive((sig) => {
    if (sig.key === "shipments" || sig.key === "stock_full") {
      full.current = true;
      flush();
    } else if (sig.key === "orders" || sig.key === "orders_sync") {
      orders.current = true;
      flush();
    } else if (sig.key === "stock") {
      if (freeOpen && sig.items.some((i) => !codeSet.has(i) && (freeAll || fams.includes(i.slice(0, 2))))) freeRefresh();
      const mine = sig.items.filter((i) => codeSet.has(i));
      if (!mine.length) return;
      mine.forEach((i) => pending.current.add(i));
      flush();
    }
  });

  const t = q.trim().toLowerCase();
  const fams = useMemo(() => familiesOf(rows ?? []), [rows]);
  const famKey = fams.join(",");
  const loadFree = useCallback(async () => {
    if (!rows) return;
    try {
      setFreeErr(null);
      setFreeRaw(await loadStockFamilies(freeAll ? null : famKey ? famKey.split(",") : []));
    } catch (er) {
      setFreeErr(`Το απόθεμα χωρίς παραγγελία δεν φορτώθηκε: ${(er as Error).message}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [famKey, freeAll, !!rows]);
  useEffect(() => {
    loadFreeRef.current = loadFree;
    if (freeOpen) loadFree();
  }, [freeOpen, loadFree]);
  const free = useMemo<FreeStock[]>(() => (rows && freeRaw ? unorderedStock(rows, freeRaw) : []), [rows, freeRaw]);
  const freeShown = useMemo(
    () => free.filter((f) => !t || [f.item, f.description, ...f.positions.map((p) => `${p.position} ${p.area ?? ""} ${p.lot ?? ""}`)].some((x) => x.toLowerCase().includes(t))),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [free, q]
  );
  const [freeLimit, setFreeLimit] = useState(200);

  const evals = useMemo<CustomerEval[]>(() => (rows ? evaluateShipments(rows, stock, { currentWeek: current, scope, includeNoWeek: noWeek, exec }) : []), [rows, stock, exec, current, scope, noWeek]);
  const weeks = useMemo(
    () => [...new Set((rows ?? []).map((r) => r.week).filter((w): w is number => w != null))].sort((a, b) => (weekRank(a, current) ?? 0) - (weekRank(b, current) ?? 0)),
    [rows, current]
  );

  const shown = useMemo(
    () =>
      evals
        .filter((c) => !cust || c.sheet === cust)
        .map((c) => ({
          ...c,
          lines: c.lines.filter(
            (l) => (state === "all" || l.state === state) && (!t || [l.item, l.bulk, l.product, l.doc, l.po, c.customer, c.sheet].some((x) => x.toLowerCase().includes(t)))
          ),
        }))
        .filter((c) => c.lines.length)
        .map((c) =>
          sortBy === "order"
            ? {
                ...c,
                // ανά παραγγελία (ΠΑΡ, μετά PO)· μέσα στην παραγγελία με τη σειρά του Excel
                lines: [...c.lines].sort(
                  (a, b) =>
                    (a.doc || "~").localeCompare(b.doc || "~", "el", { numeric: true }) ||
                    (a.po || "").localeCompare(b.po || "", "el", { numeric: true }) ||
                    a.row_no - b.row_no
                ),
              }
            : c
        ),
    [evals, cust, state, t, sortBy]
  );
  const tot = evals
    .filter((c) => !cust || c.sheet === cust)
    .reduce((a, c) => ({ lines: a.lines + c.lines.length, done: a.done + c.done, ok: a.ok + c.ok, partial: a.partial + c.partial, none: a.none + c.none }), { lines: 0, done: 0, ok: 0, partial: 0, none: 0 });

  const scopeTxt = scope === "current" ? `Εβδομάδα ${current} και μετά` : scope === "all" ? "Όλες οι εβδομάδες" : `Εβδομάδα ${scope}`;

  async function onFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setBusy("upload");
    setError(null);
    setNotice(null);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true });
      const sheets = wb.SheetNames.map((n) => ({ name: n, rows: XLSX.utils.sheet_to_json<(string | number | Date | null)[]>(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
      const parsed = parseShipments(sheets);
      if (!parsed.length) throw new Error("Δεν βρέθηκαν γραμμές με «ITEM CODE» — είναι το σωστό αρχείο;");
      const { error: err } = await createClient().rpc("shipments_replace", { p_rows: parsed, p_file: f.name, p_source: "upload" });
      if (err) throw new Error(err.message);
      setNotice(`Φορτώθηκαν ${parsed.length} γραμμές από ${new Set(parsed.map((r) => r.sheet)).size} φύλλα (${f.name}).`);
      await loadAll();
    } catch (er) {
      setError(`Το Excel δεν φορτώθηκε: ${(er as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  const meta = () => ({ generatedAt: new Date(), userEmail, filters: [], syncedAt: null, scope: scopeTxt, source: upload?.file_name ?? undefined });
  async function excel() {
    setBusy("excel");
    try {
      const [XLSX, ex] = await Promise.all([import("xlsx"), import("@/lib/exports")]);
      const { wb, fileName } = ex.shipmentsWorkbook(XLSX, shown, meta());
      XLSX.writeFile(wb, fileName);
    } finally {
      setBusy(null);
    }
  }
  async function pdf() {
    setBusy("pdf");
    try {
      const [{ jsPDF }, { autoTable }, ex, { loadPdfFonts }] = await Promise.all([import("jspdf"), import("jspdf-autotable"), import("@/lib/exports"), import("@/lib/pdfFonts")]);
      const { doc, fileName } = ex.shipmentsPdf(jsPDF, autoTable, await loadPdfFonts(), shown, meta());
      doc.save(fileName);
    } finally {
      setBusy(null);
    }
  }

  const allDone = (ls: { state: LineState }[]) => state !== "done" && ls.length > 0 && ls.every((l) => l.state === "done");
  const isOpen = (key: string, lines: { state: LineState }[]) => flip.get(key) ?? !allDone(lines);
  const toggle = (key: string, lines: { state: LineState }[]) =>
    setFlip((cur) => new Map(cur).set(key, !isOpen(key, lines)));
  const setAll = (open: boolean) =>
    setFlip(() => {
      const n = new Map<string, boolean>();
      for (const c of shown) {
        n.set(`c:${c.sheet}`, open);
        if (open) for (const [doc] of byOrder(c.lines)) n.set(`o:${c.sheet}|${doc}`, true);
      }
      return n;
    });

  return (
    <>
      <AppBar email={userEmail} role={role} />
      <div className="wrap stock">
        <div className="header">
          <div className="titleblock">
            <h1>Αποστολές FSSE</h1>
            <p>
              <LivePill connected={live.connected} lastAt={live.lastAt} flash={flash} /> Οι ανοιχτές γραμμές του κοινόχρηστου Excel ανά πελάτη, με το διαθέσιμο απόθεμα του WMS
              τώρα. Ποσότητα: Confirmed → Initial → Ordered. Το ίδιο απόθεμα μοιράζεται με σειρά εβδομάδας αποστολής.
            </p>
            {upload && (
              <p className="dim sh-src">
                Πηγή: <b>{upload.file_name ?? "Excel"}</b> · {upload.rows ?? 0} γραμμές ·{" "}
                {upload.source === "onedrive" ? (
                  <>
                    <span className="sh-auto">αυτόματα από OneDrive</span> · τελευταία αλλαγή {relDate(upload.file_mtime ?? upload.uploaded_at)}
                  </>
                ) : (
                  <>
                    {upload.source === "upload" ? "ανέβασμα" : upload.source} {relDate(upload.uploaded_at)}
                    {upload.uploaded_by ? ` · ${displayUser(upload.uploaded_by)}` : ""}
                  </>
                )}
              </p>
            )}
          </div>
          <div className="st-actions">
            <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xls" hidden onChange={onFile} />
            <button type="button" className="btn primary" onClick={() => fileRef.current?.click()} disabled={busy === "upload"}>
              {busy === "upload" ? "Φόρτωση…" : "Ανέβασμα Excel"}
            </button>
            <button type="button" className="btn ghost" onClick={pdf} disabled={!!busy || !shown.length}>
              {busy === "pdf" ? "PDF…" : "PDF"}
            </button>
            <button type="button" className="btn ghost" onClick={excel} disabled={!!busy || !shown.length}>
              {busy === "excel" ? "Excel…" : "Excel"}
            </button>
          </div>
        </div>

        <div className="st-filters an-filters">
          <label className="field">
            Εβδομάδα
            <select
              value={String(scope)}
              onChange={(e) => {
                const v = e.target.value;
                setScope(v === "current" || v === "all" ? v : Number(v));
              }}
            >
              <option value="current">Τρέχουσα ({current}) και μετά</option>
              <option value="all">Όλες</option>
              {weeks.map((w) => (
                <option key={w} value={w}>
                  W{w}
                  {w === current ? " (τρέχουσα)" : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Πελάτης
            <select value={cust} onChange={(e) => setCust(e.target.value)}>
              <option value="">Όλοι</option>
              {evals.map((c) => (
                <option key={c.sheet} value={c.sheet}>
                  {c.sheet}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Αναζήτηση
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="κωδικός, περιγραφή, ΠΑΡ, PO" />
          </label>
          <label className="field">
            Ταξινόμηση
            <select value={sortBy} onChange={(e) => setSortBy(e.target.value as "order" | "week")}>
              <option value="order">Ανά παραγγελία (ΠΑΡ)</option>
              <option value="week">Εβδομάδα / σειρά Excel</option>
            </select>
          </label>
          <label className="st-check">
            <input type="checkbox" checked={noWeek} onChange={(e) => setNoWeek(e.target.checked)} /> Και γραμμές χωρίς εβδομάδα
          </label>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              setScope("current");
              setNoWeek(true);
              setCust("");
              setState("all");
              setQ("");
            }}
          >
            Καθαρισμός
          </button>
        </div>

        {error && <p className="rp-notice error">{error}</p>}
        {notice && <p className="rp-notice ok">{notice}</p>}
        {loading && <p className="rp-hint">Φόρτωση…</p>}
        {!loading && rows && !rows.length && <p className="rp-hint">Δεν υπάρχουν γραμμές. Πάτησε «Ανέβασμα Excel» και διάλεξε το «FSSE SHIPMENTS».</p>}

        {rows && rows.length > 0 && (
          <>
            <KpiTiles
              active={state}
              onPick={(k) => setState((cur) => (cur === k ? "all" : (k as LineState)))}
              items={[
                { key: "all", label: `Γραμμές · ${shown.length} πελάτες`, value: tot.lines, tone: "neutral" },
                { key: "done", label: "Εκτελέστηκαν", value: tot.done, tone: "blue", hint: "Υπάρχει εκτελεσμένη λίστα (SALEXPORTCL) του ίδιου ΠΑΡ για όλη την ποσότητα" },
                { key: "ok", label: "Διαθέσιμες", value: tot.ok, tone: "green", hint: "Το απόθεμα του κωδικού καλύπτει την ποσότητα" },
                { key: "partial", label: "Μερικώς", value: tot.partial, tone: "yellow", hint: "Υπάρχει απόθεμα αλλά λιγότερο από την ποσότητα" },
                { key: "none", label: "Χωρίς απόθεμα", value: tot.none, tone: "red", hint: "Ο κωδικός δεν έχει απόθεμα (δες το bulk)" },
              ]}
            />
            <div className="an-bar">
              <span className="dim">
                {scopeTxt}
                {noWeek ? " · μαζί οι γραμμές χωρίς εβδομάδα" : ""}
              </span>
              <span className="an-right">
                <button type="button" className="btn ghost sm" onClick={() => setAll(true)}>
                  Άνοιγμα όλων
                </button>
                <button type="button" className="btn ghost sm" onClick={() => setAll(false)}>
                  Κλείσιμο όλων
                </button>
              </span>
            </div>
            {!shown.length && <p className="rp-hint">Καμία γραμμή με αυτά τα φίλτρα.</p>}
            {shown.map((c) => (
              <section key={c.sheet} className={`sh-cust ${c.color}`}>
                <button type="button" className="sh-head" onClick={() => toggle(`c:${c.sheet}`, c.lines)} aria-expanded={isOpen(`c:${c.sheet}`, c.lines)}>
                  <span className="sh-name">
                    <b>{c.sheet}</b> <span className="dim">{c.customer !== c.sheet ? c.customer : ""}</span>
                  </span>
                  <span className="sh-weeks">{c.weeks.map((w) => `W${w}`).join(" ")}</span>
                  <span className="sh-counts">
                    <span className="sh-badge done" title="Εκτελέστηκαν">{c.done}</span>
                    <span className="sh-badge ok">{c.ok}</span>
                    <span className="sh-badge partial">{c.partial}</span>
                    <span className="sh-badge none">{c.none}</span>
                  </span>
                  <span className="sh-caret">{isOpen(`c:${c.sheet}`, c.lines) ? "▾" : "▸"}</span>
                </button>
                {isOpen(`c:${c.sheet}`, c.lines) && (
                  <div className="st-tablewrap">
                    <table className="st-table st-cards sh-table">
                      <thead>
                        <tr>
                          <th>Εβδ.</th>
                          <th>ΠΑΡ / PO</th>
                          <th>Κωδικός</th>
                          <th>Περιγραφή</th>
                          <th className="num">Ποσότητα</th>
                          <th className="num">Απόθεμα</th>
                          <th>Κατάσταση</th>
                          <th>Εκτέλεση WMS</th>
                          <th>Θέσεις</th>
                          <th>Bulk</th>
                          <th>Σημειώσεις</th>
                        </tr>
                      </thead>
                      {(sortBy === "order" ? byOrder(c.lines) : [["", c.lines] as [string, typeof c.lines]]).map(([doc, dl]) => (
                      <tbody key={doc || "all"} className={sortBy === "order" ? "oo-doc" : undefined}>
                        {sortBy === "order" && (
                          <tr
                            className="oo-dochead sh-dochead"
                            onClick={() => toggle(`o:${c.sheet}|${doc}`, dl)}
                            title={allDone(dl) ? "Όλες εκτελέστηκαν — κλικ για άνοιγμα/κλείσιμο" : "Κλικ για άνοιγμα/κλείσιμο"}
                          >
                            <td colSpan={11}>
                              <span className="sh-caret">{isOpen(`o:${c.sheet}|${doc}`, dl) ? "▾" : "▸"}</span> <b className="mono">{doc || "Χωρίς ΠΑΡ"}</b>
                              {allDone(dl) && <span className="sh-state done"> Εκτελέστηκε</span>}
                              {[...new Set(dl.map((l) => l.po).filter(Boolean))].length > 0 && <span> · PO {[...new Set(dl.map((l) => l.po).filter(Boolean))].join(", ")}</span>}
                              {[...new Set(dl.map((l) => l.week).filter((w) => w != null))].length > 0 && (
                                <span className="dim"> · {[...new Set(dl.map((l) => l.week).filter((w) => w != null))].map((w) => `W${w}`).join(" ")}</span>
                              )}
                              <span className="oo-doccnt">
                                {dl.length} {dl.length === 1 ? "γραμμή" : "γραμμές"}
                                {(["done", "ok", "partial", "none"] as LineState[]).map((k) => {
                                  const n = dl.filter((l) => l.state === k).length;
                                  return n ? (
                                    <span key={k} className={`sh-badge ${k}`} title={STATE_TXT[k]}>
                                      {n}
                                    </span>
                                  ) : null;
                                })}
                              </span>
                            </td>
                          </tr>
                        )}
                        {(sortBy !== "order" || isOpen(`o:${c.sheet}|${doc}`, dl)) && dl.map((l) => (
                          <tr key={`${l.sheet}-${l.row_no}`} className={`sh-row ${l.state}`}>
                            <td data-label="Εβδ.">{l.week ? `W${l.week}` : <span className="dim">—</span>}</td>
                            <td data-label="ΠΑΡ / PO">
                              {l.doc}
                              {l.po && <div className="dim">{l.po}</div>}
                            </td>
                            <td data-label="Κωδικός">
                              <b>{l.item}</b>
                            </td>
                            <td data-label="Περιγραφή">
                              {l.product}
                              {l.sku && <span className="dim"> · {l.sku}</span>}
                            </td>
                            <td className="num" data-label="Ποσότητα" title={`Ordered ${fq(l.qty_ordered)} · Initial ${fq(l.qty_initial)} · Confirmed ${fq(l.qty_confirmed)}`}>
                              <b>{fq(l.need)}</b>
                            </td>
                            <td className="num" data-label="Απόθεμα">
                              {fq(l.itemStock)}
                              {l.state === "partial" && l.remaining - l.allocated > 0 ? <div className="dim">λείπουν {fq(l.remaining - l.allocated)}</div> : null}
                              {l.state === "none" && l.itemStock > 0 ? <div className="dim">δεσμευμένο σε προηγούμενες</div> : null}
                            </td>
                            <td data-label="Κατάσταση">
                              <span className={`sh-state ${l.state}`}>{STATE_TXT[l.state]}</span>
                            </td>
                            <td data-label="Εκτέλεση WMS" className="sh-exec">
                              {l.execLists.map((e, i) => (
                                <div key={i}>
                                  <b>{e.list_no}</b> · {fq(e.qty)} · {fexp(e.date)}{" "}
                                  {e.collected ? <span className="sh-col on" title={e.collected_by ? `Συλλογή: ${displayUser(e.collected_by)}` : "Συλλέχθηκε"}>✓ Collected</span> : <span className="sh-col">Not collected</span>}
                                </div>
                              ))}
                              {l.state !== "done" && l.executed > 0 && <div className="dim">μένουν {fq(l.remaining)}</div>}
                              {l.state !== "done" && l.pendingLists.map((e, i) => (
                                <div key={`p${i}`} className="dim">
                                  ανοιχτό {e.list_no}: {fq(e.qty)}
                                </div>
                              ))}
                              {!l.execLists.length && !l.pendingLists.length && <span className="dim">—</span>}
                            </td>
                            <td data-label="Θέσεις" className="sh-pos">
                              {l.state !== "done" && l.positions.length ? (
                                l.positions.map((p, i) => (
                                  <div key={i}>
                                    <span className="rack">{p.position}</span> {fq(p.qty)}
                                    {(p.lot || p.expiry) && (
                                      <span className="dim">
                                        {" "}
                                        · {p.lot}
                                        {p.expiry ? ` · ${fexp(p.expiry)}` : ""}
                                      </span>
                                    )}
                                    {p.area && <div className="dim sh-area">{p.area}</div>}
                                  </div>
                                ))
                              ) : (
                                <span className="dim">—</span>
                              )}
                            </td>
                            <td data-label="Bulk">
                              {l.bulk ? (
                                <>
                                  {l.bulk}
                                  <div className={l.bulkStock ? "" : "dim"}>{fq(l.bulkStock ?? 0)}</div>
                                </>
                              ) : (
                                <span className="dim">—</span>
                              )}
                            </td>
                            <td data-label="Σημειώσεις" className="sh-notes">
                              {l.requirements && <div className="sh-req">{l.requirements}</div>}
                              {l.comments && <div>{l.comments}</div>}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      ))}
                    </table>
                  </div>
                )}
              </section>
            ))}

            <section className="sh-cust sh-free">
              <button type="button" className="sh-head" onClick={() => setFreeOpen((o) => !o)} aria-expanded={freeOpen}>
                <span className="sh-name">
                  <b>Απόθεμα χωρίς παραγγελία στο Excel</b>{" "}
                  <span className="dim">κωδικοί με απόθεμα στο WMS που δεν υπάρχουν σε καμία γραμμή του Excel (ούτε ως bulk)</span>
                </span>
                {freeRaw && (
                  <span className="sh-counts">
                    <span className="sh-badge free" title="Κωδικοί">
                      {t ? `${freeShown.length} / ${free.length}` : free.length}
                    </span>
                  </span>
                )}
                <span className="sh-caret">{freeOpen ? "▾" : "▸"}</span>
              </button>
              {freeOpen && (
                <div className="sh-freebody">
                  <div className="an-bar">
                    <span className="dim">
                      Όλες οι διαθέσιμες θέσεις (εκτός δειγμάτων, επιστροφών πελατών, τεχνικού τμήματος)
                      {freeAll ? " · όλοι οι κωδικοί" : fams.length ? ` · οικογένειες του Excel: ${fams.join(", ")}` : ""}
                      {t ? " · με το φίλτρο αναζήτησης" : ""}
                    </span>
                    <label className="st-check an-right">
                      <input
                        type="checkbox"
                        checked={freeAll}
                        onChange={(e) => {
                          setFreeAll(e.target.checked);
                          setFreeRaw(null);
                          setFreeLimit(200);
                        }}
                      />{" "}
                      Όλοι οι κωδικοί (όχι μόνο οι οικογένειες του Excel)
                    </label>
                  </div>
                  {freeErr && <p className="rp-notice error">{freeErr}</p>}
                  {!freeRaw && !freeErr && <p className="rp-hint">Φόρτωση αποθέματος…</p>}
                  {freeRaw && !freeShown.length && <p className="rp-hint">Κανένας κωδικός με απόθεμα εκτός Excel.</p>}
                  {freeRaw && freeShown.length > 0 && (
                    <div className="st-tablewrap">
                      <table className="st-table st-cards sh-table">
                        <thead>
                          <tr>
                            <th>Θέση</th>
                            <th>Περ. θέσης</th>
                            <th>Κωδικός</th>
                            <th>Περιγραφή</th>
                            <th>Παρτίδα</th>
                            <th>Λήξη</th>
                            <th className="num">Ποσότητα</th>
                            <th className="num">Σύνολο κωδικού</th>
                          </tr>
                        </thead>
                        <tbody>
                          {freeShown.slice(0, freeLimit).flatMap((f) =>
                            f.positions.map((p, i) => (
                              <tr key={`${f.item}-${i}`} className={i ? "sh-freecont" : undefined}>
                                <td data-label="Θέση">
                                  <span className="rack">{p.position}</span>
                                </td>
                                <td data-label="Περ. θέσης">{p.area || <span className="dim">—</span>}</td>
                                <td data-label="Κωδικός">{i ? <span className="dim">{f.item}</span> : <b>{f.item}</b>}</td>
                                <td data-label="Περιγραφή">{i ? <span className="dim">{f.description}</span> : f.description}</td>
                                <td data-label="Παρτίδα" className="mono">
                                  {p.lot || <span className="dim">—</span>}
                                </td>
                                <td data-label="Λήξη">{p.expiry ? fexp(p.expiry) : <span className="dim">—</span>}</td>
                                <td className="num" data-label="Ποσότητα">
                                  <b>{fq(p.qty)}</b>
                                </td>
                                <td className="num" data-label="Σύνολο κωδικού">
                                  {i ? "" : fq(f.total)}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  )}
                  {freeShown.length > freeLimit && (
                    <p className="rp-hint">
                      Εμφανίζονται {freeLimit} από {freeShown.length} κωδικούς.{" "}
                      <button type="button" className="btn ghost sm" onClick={() => setFreeLimit((n) => n + 500)}>
                        Περισσότεροι
                      </button>
                    </p>
                  )}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </>
  );
}
