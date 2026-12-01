"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import AppBar from "@/components/AppBar";
import KpiTiles from "@/components/KpiTiles";
import CustomerPicker, { custKey } from "@/components/openorders/CustomerPicker";
import { parsePlan, planIndex, planSheetToFile, planSummary, type PlanRow } from "@/lib/prodPlan";
import LivePill from "@/components/LivePill";
import { createClient } from "@/lib/supabase/client";
import { useCoalesced, useWmsLive } from "@/lib/live";
import { relDate } from "@/lib/format";
import { displayUser } from "@/lib/users";
import {
  erpCat,
  erpToFile,
  evaluateOpenOrders,
  OO_CAT_TXT,
  type ErpLine,
  type OOCat,
  groupByCustomer,
  OO_STATE_HINT,
  OO_STATE_TXT,
  parseOpenOrders,
  sheetToFile,
  wmsDocs,
  type OOCell,
  type OOFile,
  type OOState,
  type WmsLine,
} from "@/lib/openOrders";

type Upload = { file_name: string | null; row_count: number; uploaded_by: string | null; uploaded_at: string };
type Source = "erp" | "excel";

async function loadErp(): Promise<{ lines: ErpLine[]; at: string | null }> {
  const sb = createClient();
  const out: ErpLine[] = [];
  let at: string | null = null;
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("erp_open_orders")
      .select("line_id, doc, series, doc_date, requested, po, kind, partner_code, partner_name, country, item, description, qty, delivered, pending, line_no, synced_at")
      .order("line_id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data as (ErpLine & { synced_at: string })[]) ?? []) {
      out.push({ ...r, qty: r.qty == null ? null : Number(r.qty), delivered: r.delivered == null ? null : Number(r.delivered), pending: r.pending == null ? null : Number(r.pending) });
      if (!at || r.synced_at > at) at = r.synced_at;
    }
    if (!data || data.length < 1000) break;
  }
  return { lines: out, at };
}
const LSKEY = "openorders.v1";
/** γραμμές ανά παραγγελία (ΠΑΡ), με τη σειρά που εμφανίζονται */
function byDoc<T extends { doc: string }>(lines: T[]): [string, T[]][] {
  const m = new Map<string, T[]>();
  for (const l of lines) m.set(l.doc, [...(m.get(l.doc) ?? []), l]);
  return [...m.entries()];
}
type SortKey = "date" | "doc" | "item" | "description" | "pending" | "state" | "exec" | "open" | "stock" | "request";
const DIFF: OOState[] = ["done", "partial", "wmsonly", "missing"];
const STATE_RANK: Record<OOState, number> = { done: 0, partial: 1, wmsonly: 2, missing: 3, unsynced: 4, open: 5, flo: 6 };
/** dd/mm/yyyy → yyyymmdd για σύγκριση */
const dkey = (s: string) => {
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  return m ? `${m[3]}${m[2].padStart(2, "0")}${m[1].padStart(2, "0")}` : s;
};
const fq = (n: number | null | undefined) => (n == null ? "" : n.toLocaleString("el-GR", { maximumFractionDigits: 3 }));
const fdt = (s: string | null) => (s ? `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(2, 4)}` : "");

async function loadWms(docs: string[]): Promise<WmsLine[]> {
  const sb = createClient();
  const out: WmsLine[] = [];
  for (let i = 0; i < docs.length; i += 100) {
    const { data, error } = await sb
      .from("wms_orders")
      .select("doc_type, doc_no, item, qty, init_qty, is_completed, wms_status, is_synced, list_no, order_date, collected, collected_by")
      .in("doc_type", ["SALEXPORTCL", "SALEXPORTLS"])
      .in("doc_no", docs.slice(i, i + 100))
      .range(0, 19999);
    if (error) throw new Error(error.message);
    for (const r of (data as Record<string, unknown>[]) ?? [])
      out.push({
        type: r.doc_type === "SALEXPORTCL" ? "CL" : "LS",
        doc: String(r.doc_no ?? "").replace(/\s+/g, "").toUpperCase(),
        item: String(r.item ?? ""),
        qty: Number(r.qty) || 0,
        init: Number(r.init_qty) || 0,
        completed: !!r.is_completed,
        status: String(r.wms_status ?? ""),
        synced: r.is_synced == null ? null : !!r.is_synced,
        list_no: String(r.list_no ?? ""),
        date: (r.order_date as string) ?? null,
        collected: !!r.collected,
        collected_by: (r.collected_by as string) || null,
      });
  }
  return out;
}

/** ανοιχτές γραμμές λιστών SALEXPORTLS του WMS (για όσα είναι ανοιχτά στο WMS αλλά όχι στο ERP) */
async function loadWmsOpenLs(): Promise<{ doc: string; item: string; qty: number; init: number; customer: string; abroad: boolean; date: string | null; comments: string }[]> {
  const sb = createClient();
  const out: { doc: string; item: string; qty: number; init: number; customer: string; abroad: boolean; date: string | null; comments: string }[] = [];
  const since = new Date(Date.now() - 730 * 86400000).toISOString();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await sb
      .from("wms_orders")
      .select("id, doc_no, item, qty, init_qty, customer, is_abroad, order_date, comments")
      .eq("doc_type", "SALEXPORTLS")
      .eq("is_completed", false)
      .gt("qty", 0)
      .gte("order_date", since)
      .order("id")
      .range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const r of (data as Record<string, unknown>[]) ?? [])
      out.push({
        doc: String(r.doc_no ?? "").replace(/\s+/g, "").toUpperCase(),
        item: String(r.item ?? "").toUpperCase(),
        qty: Number(r.qty) || 0,
        init: Number(r.init_qty) || 0,
        customer: String(r.customer ?? ""),
        abroad: !!r.is_abroad,
        date: (r.order_date as string) ?? null,
        comments: String(r.comments ?? ""),
      });
    if (!data || data.length < 1000) break;
  }
  return out;
}

async function loadStock(items: string[]): Promise<Map<string, number>> {
  const sb = createClient();
  const m = new Map<string, number>();
  for (let i = 0; i < items.length; i += 150) {
    const { data, error } = await sb.from("wms_stock_v").select("item, qty").in("item", items.slice(i, i + 150)).gt("qty", 0).range(0, 19999);
    if (error) throw new Error(error.message);
    for (const r of (data as { item: string; qty: number }[]) ?? []) m.set(r.item, (m.get(r.item) ?? 0) + (Number(r.qty) || 0));
  }
  return m;
}

export default function OpenOrdersBoard({ userEmail, role }: { userEmail: string | null; role: "admin" | "staff" }) {
  const [excelFile, setExcelFile] = useState<OOFile | null>(null);
  const [erp, setErp] = useState<{ lines: ErpLine[]; at: string | null } | null>(null);
  const [source, setSource] = useState<Source>("erp");
  const [cat, setCat] = useState<"" | OOCat>("");
  const [series, setSeries] = useState("");
  const [upload, setUpload] = useState<Upload | null>(null);
  const [wms, setWms] = useState<WmsLine[]>([]);
  const [stock, setStock] = useState<Map<string, number>>(new Map());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [flash, setFlash] = useState(0);
  const [state, setState] = useState<"all" | OOState>("all");
  const [q, setQ] = useState("");
  const [flo, setFlo] = useState(false);
  const [diffOnly, setDiffOnly] = useState(false);
  const [missing, setMissing] = useState(true);
  const [selSet, setSelSet] = useState<Set<string>>(new Set());
  const [unsyncedOk, setUnsyncedOk] = useState(true);
  const [plan, setPlan] = useState<{ file: OOFile; meta: Upload } | null>(null);
  const [planF, setPlanF] = useState<"" | "yes" | "no">("");
  const planRef = useRef<HTMLInputElement>(null);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 } | null>(null);
  const [custSort, setCustSort] = useState<"diff" | "name" | "lines">("diff");
  const [closed, setClosed] = useState<Set<string>>(new Set());
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const s = JSON.parse(window.localStorage.getItem(LSKEY) ?? "{}");
      if (typeof s.flo === "boolean") setFlo(s.flo);
      if (s.source === "erp" || s.source === "excel") setSource(s.source);
      if (s.cat) setCat(s.cat);
      if (typeof s.diffOnly === "boolean") setDiffOnly(s.diffOnly);
      if (typeof s.missing === "boolean") setMissing(s.missing);
      if (typeof s.unsyncedOk === "boolean") setUnsyncedOk(s.unsyncedOk);
      if (s.planF === "yes" || s.planF === "no") setPlanF(s.planF);
      if (Array.isArray(s.sel)) setSelSet(new Set(s.sel));
      if (s.sort) setSort(s.sort);
      if (s.custSort) setCustSort(s.custSort);
    } catch {
      /* τίποτα */
    }
  }, []);
  useEffect(() => {
    try {
      window.localStorage.setItem(LSKEY, JSON.stringify({ flo, diffOnly, missing, sort, custSort, source, cat, unsyncedOk, planF, sel: [...selSet] }));
    } catch {
      /* τίποτα */
    }
  }, [flo, diffOnly, missing, sort, custSort, source, cat, unsyncedOk, planF, selSet]);

  const erpFile = useMemo(() => (erp && erp.lines.length ? erpToFile(erp.lines) : null), [erp]);
  const file = source === "erp" ? erpFile : excelFile;
  const rows = useMemo(() => {
    if (!file) return null;
    try {
      return parseOpenOrders(file);
    } catch {
      return [];
    }
  }, [file]);

  const loadAll = useCallback(async () => {
    setError(null);
    const [up, er, pl] = await Promise.allSettled([
      createClient().from("open_orders_upload").select("file_name, headers, rows, row_count, uploaded_by, uploaded_at").eq("id", 1).maybeSingle(),
      loadErp(),
      createClient().from("production_plan_upload").select("file_name, headers, rows, row_count, uploaded_by, uploaded_at").eq("id", 1).maybeSingle(),
    ]);
    if (pl.status === "fulfilled" && pl.value.data) {
      const d = pl.value.data;
      setPlan({ file: { headers: (d.headers as string[]) ?? [], rows: (d.rows as OOCell[][]) ?? [] }, meta: { file_name: d.file_name, row_count: d.row_count, uploaded_by: d.uploaded_by, uploaded_at: d.uploaded_at } });
    } else setPlan(null);
    let ex: OOFile | null = null;
    if (up.status === "fulfilled" && up.value.data) {
      const data = up.value.data;
      ex = { headers: (data.headers as string[]) ?? [], rows: (data.rows as OOCell[][]) ?? [] };
      setUpload({ file_name: data.file_name, row_count: data.row_count, uploaded_by: data.uploaded_by, uploaded_at: data.uploaded_at });
    } else setUpload(null);
    const erpData = er.status === "fulfilled" ? er.value : { lines: [], at: null };
    // ανοιχτά στο WMS αλλά χωρίς υπόλοιπο στο ERP → γραμμές «κλειστή στο ERP»
    if (erpData.lines.length) {
      try {
        const open = new Set(erpData.lines.map((l) => `${l.doc}|${(l.item ?? "").toUpperCase()}`));
        const byName = new Map<string, ErpLine>();
        for (const l of erpData.lines) if (l.partner_name && !byName.has(l.partner_name)) byName.set(l.partner_name, l);
        const seen = new Set<string>();
        let n = -1;
        for (const w of await loadWmsOpenLs()) {
          const k = `${w.doc}|${w.item}`;
          if (!/^00(ΠΑΡ|WOR)/.test(w.doc) || open.has(k) || seen.has(k)) continue;
          seen.add(k);
          const same = byName.get(w.customer);
          erpData.lines.push({
            line_id: n--,
            doc: w.doc,
            series: w.doc.slice(0, 5),
            doc_date: w.date ? w.date.slice(0, 10) : null,
            requested: null,
            po: w.comments || null,
            kind: "C",
            partner_code: same?.partner_code ?? "",
            partner_name: w.customer,
            country: same?.country ?? null,
            item: w.item,
            description: null,
            qty: w.init || null,
            delivered: null,
            pending: 0,
            line_no: null,
            closed: true,
            cat: same ? erpCat(same.kind, same.partner_code) : w.abroad ? "EXPORT" : "GR",
          });
        }
      } catch (e) {
        setError(`Ανοιχτές λίστες WMS: ${(e as Error).message}`);
      }
    }
    if (er.status === "rejected") setError(`Οι παραγγελίες του ERP δεν φορτώθηκαν: ${(er.reason as Error).message}`);
    // όλα τα ΠΑΡ / κωδικοί και των δύο πηγών, για να αλλάζει η πηγή χωρίς νέο φόρτωμα
    const parsed: ReturnType<typeof parseOpenOrders> = [];
    for (const f of [ex, erpData.lines.length ? erpToFile(erpData.lines) : null]) {
      if (!f) continue;
      try {
        parsed.push(...parseOpenOrders(f));
      } catch (e) {
        setError((e as Error).message);
      }
    }
    const [w, s] = await Promise.allSettled([loadWms(wmsDocs(parsed)), loadStock([...new Set(parsed.map((r) => r.item))])]);
    if (w.status === "fulfilled") setWms(w.value);
    else setError(`Οι λίστες του WMS δεν φορτώθηκαν: ${(w.reason as Error).message}`);
    if (s.status === "fulfilled") setStock(s.value);
    setExcelFile(ex);
    setErp(erpData);
    setLoading(false);
  }, []);
  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // live: νέες λίστες / συγχρονισμός παραγγελιών του WMS
  const flush = useCoalesced(async () => {
    if (!rows) return;
    try {
      setWms(await loadWms(wmsDocs(rows)));
      setFlash((x) => x + 1);
    } catch {
      /* επόμενο σήμα */
    }
  }, 1500);
  const erpFlush = useCoalesced(async () => {
    try {
      await loadAll();
      setFlash((x) => x + 1);
    } catch {
      /* επόμενο σήμα */
    }
  }, 2000);
  const live = useWmsLive((sig) => {
    if (sig.key === "orders" || sig.key === "orders_sync") flush();
    else if (sig.key === "erp_orders") erpFlush();
  });

  const evals = useMemo(() => (rows ? evaluateOpenOrders(rows, wms, stock, { unsyncedNotDiff: unsyncedOk }) : []), [rows, wms, stock, unsyncedOk]);
  const planRows = useMemo<PlanRow[]>(() => {
    if (!plan) return [];
    try {
      return parsePlan(plan.file);
    } catch {
      return [];
    }
  }, [plan]);
  const planIdx = useMemo(() => planIndex(planRows), [planRows]);
  const planOf = (e: { doc: string; item: string }) => planIdx.get(`${e.doc}|${e.item.toUpperCase()}`) ?? [];
  const seriesList = useMemo(() => [...new Set(evals.map((e) => e.series).filter(Boolean))].sort(), [evals]);
  const base = useMemo(() => evals.filter((e) => (!cat || e.cat === cat) && (!series || e.series === series) && (flo || e.state !== "flo") && (!planF || (planF === "yes") === planOf(e).length > 0) && (missing || e.state !== "missing") && (!diffOnly || DIFF.includes(e.state))), [evals, flo, missing, diffOnly, cat, series, planF, planIdx]);
  const custs = useMemo(() => groupByCustomer(base), [base]);
  const t = q.trim().toLowerCase();
  const custMatch = (e: { customer: string; partnerCode: string }) => !selSet.size || selSet.has(custKey(e.partnerCode, e.customer));
  const shown = useMemo(() => {
    const g = groupByCustomer(
      base.filter(
        (e) =>
          custMatch(e) &&
          (state === "all" || e.state === state) &&
          (!t || [e.doc, e.item, e.description, e.customer, e.invoice, ...e.clLists.map((l) => l.list_no)].some((x) => x.toLowerCase().includes(t)))
      )
    );
    if (custSort === "name") g.sort((a, b) => a.customer.localeCompare(b.customer, "el"));
    else if (custSort === "lines") g.sort((a, b) => b.lines.length - a.lines.length || a.customer.localeCompare(b.customer, "el"));
    if (!sort) return g;
    const val = (e: (typeof g)[number]["lines"][number]): string | number => {
      switch (sort.key) {
        case "date":
          return dkey(e.date);
        case "doc":
          return e.doc;
        case "item":
          return e.item;
        case "description":
          return e.description;
        case "pending":
          return e.pending ?? 0;
        case "state":
          return STATE_RANK[e.state] * 1e9 - e.doneQty;
        case "exec":
          return e.clLists[0]?.date ?? "";
        case "open":
          return e.openWms ?? -1;
        case "stock":
          return e.stock;
        case "request":
          return dkey(e.request);
      }
    };
    return g.map((c) => ({
      ...c,
      lines: [...c.lines].sort((a, b) => {
        const x = val(a);
        const y = val(b);
        const r = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y), "el", { numeric: true });
        return r * sort.dir || a.idx - b.idx;
      }),
    }));
  }, [base, selSet, state, t, sort, custSort]);
  const th = (key: SortKey, label: string, cls = "") => (
    <th
      className={`oo-sort ${cls} ${sort?.key === key ? "on" : ""}`}
      onClick={() => setSort((cur) => (cur?.key !== key ? { key, dir: key === "pending" || key === "stock" || key === "open" ? -1 : 1 } : cur.dir === 1 ? { key, dir: -1 } : cur.dir === -1 && (key === "pending" || key === "stock" || key === "open") ? { key, dir: 1 } : null))}
      title="Ταξινόμηση (ξανά κλικ: αντίστροφα / καμία)"
    >
      {label}
      <span className="oo-arrow">{sort?.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}</span>
    </th>
  );
  const inScope = base.filter((e) => custMatch(e));
  const cnt = (s: OOState) => (s === "flo" ? evals : inScope).filter((e) => e.state === s).length;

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
      let parsedFile: OOFile | null = null;
      for (const n of wb.SheetNames) {
        try {
          parsedFile = sheetToFile(XLSX.utils.sheet_to_json<OOCell[]>(wb.Sheets[n], { header: 1, raw: true, defval: null }));
          break;
        } catch {
          /* επόμενο φύλλο */
        }
      }
      if (!parsedFile) throw new Error("Δεν βρέθηκε φύλλο με στήλες «Tradecode» και «Item Code».");
      const parsed = parseOpenOrders(parsedFile);
      if (!parsed.length) throw new Error("Δεν βρέθηκαν γραμμές παραγγελιών.");
      const { error: err } = await createClient()
        .from("open_orders_upload")
        .upsert({ id: 1, file_name: f.name, headers: parsedFile.headers, rows: parsedFile.rows, row_count: parsed.length, uploaded_by: userEmail, uploaded_at: new Date().toISOString() });
      if (err) throw new Error(err.message);
      setNotice(`Φορτώθηκαν ${parsed.length} γραμμές από ${new Set(parsed.map((r) => r.doc)).size} παραγγελίες (${f.name}).`);
      setState("all");
      setSource("excel");
      await loadAll();
    } catch (er) {
      setError(`Το Excel δεν φορτώθηκε: ${(er as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  async function onPlanFile(e: React.ChangeEvent<HTMLInputElement>) {
    const f = e.target.files?.[0];
    e.target.value = "";
    if (!f) return;
    setBusy("plan");
    setError(null);
    setNotice(null);
    try {
      const XLSX = await import("xlsx");
      const wb = XLSX.read(await f.arrayBuffer(), { cellDates: true });
      let pf: OOFile | null = null;
      for (const n of wb.SheetNames) {
        try {
          pf = planSheetToFile(XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, raw: true, defval: null }));
          break;
        } catch {
          /* επόμενο φύλλο */
        }
      }
      if (!pf) throw new Error("Δεν βρέθηκε φύλλο με στήλες «Tradecode» + «Item Code» ή «Order Invoice» + «Code».");
      const parsed = parsePlan(pf);
      if (!parsed.length) throw new Error("Δεν βρέθηκαν γραμμές παραγωγής με παραγγελία.");
      const { error: err } = await createClient()
        .from("production_plan_upload")
        .upsert({ id: 1, file_name: f.name, headers: pf.headers, rows: pf.rows, row_count: parsed.length, uploaded_by: userEmail, uploaded_at: new Date().toISOString() });
      if (err) throw new Error(err.message);
      setNotice(`Πλάνο παραγωγής: ${parsed.length} γραμμές από ${new Set(parsed.map((r) => r.doc)).size} παραγγελίες (${f.name}).`);
      await loadAll();
    } catch (er) {
      setError(`Το πλάνο παραγωγής δεν φορτώθηκε: ${(er as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  async function excel() {
    if (!file) return;
    setBusy("excel");
    try {
      const [XLSX, { openOrdersWorkbook }] = await Promise.all([import("xlsx"), import("@/lib/openOrders")]);
      const { wb, fileName } = openOrdersWorkbook(XLSX, file, evals, source === "erp" ? "open-orders-ERP" : (upload?.file_name ?? "open-orders"), [
        { header: "Πλάνο παραγωγής", value: (e) => planSummary(planOf(e)) },
      ]);
      XLSX.writeFile(wb, fileName);
    } finally {
      setBusy(null);
    }
  }

  const toggle = (s: string) =>
    setClosed((cur) => {
      const n = new Set(cur);
      if (n.has(s)) n.delete(s);
      else n.add(s);
      return n;
    });

  return (
    <>
      <AppBar email={userEmail} role={role} />
      <div className="wrap stock">
        <div className="header">
          <div className="titleblock">
            <h1>Open orders ↔ WMS</h1>
            <p>
              <LivePill connected={live.connected} lastAt={live.lastAt} flash={flash} /> Οι γραμμές του Excel «Pending orders» συγκρίνονται με τις λίστες του WMS (ίδιος ΠΑΡ +
              κωδικός): ό,τι δεν έχει πια ανοιχτή ποσότητα στο WMS έχει εκτελεστεί και μπορεί να βγει από τα open orders.
            </p>
            <p className="dim sh-src">
              Πηγή:{" "}
              <span className="oo-src">
                <button type="button" className={source === "erp" ? "on" : ""} onClick={() => setSource("erp")}>
                  ERP (Atlantis) · live
                </button>
                <button type="button" className={source === "excel" ? "on" : ""} onClick={() => setSource("excel")} disabled={!excelFile}>
                  Excel
                </button>
              </span>{" "}
              {source === "erp" ? (
                erp?.lines.length ? (
                  <>
                    {erp.lines.length} ανοιχτές γραμμές · ενημέρωση {relDate(erp.at)}
                  </>
                ) : (
                  <>δεν έχουν έρθει ακόμα παραγγελίες από το ERP (συγχρονισμός από τον υπολογιστή της αποθήκης)</>
                )
              ) : upload ? (
                <>
                  <b>{upload.file_name ?? "Excel"}</b> · {upload.row_count} γραμμές · ανέβασμα {relDate(upload.uploaded_at)}
                  {upload.uploaded_by ? ` · ${displayUser(upload.uploaded_by)}` : ""}
                </>
              ) : null}
            </p>
            {plan && (
              <p className="dim sh-src">
                Πλάνο παραγωγής: <b>{plan.meta.file_name ?? "Excel"}</b> · {plan.meta.row_count} γραμμές · ανέβασμα {relDate(plan.meta.uploaded_at)}
                {plan.meta.uploaded_by ? ` · ${displayUser(plan.meta.uploaded_by)}` : ""}
              </p>
            )}
          </div>
          <div className="st-actions">
            <input ref={fileRef} type="file" accept=".xlsx,.xlsm,.xls" hidden onChange={onFile} />
            <button type="button" className="btn primary" onClick={() => fileRef.current?.click()} disabled={busy === "upload"}>
              {busy === "upload" ? "Φόρτωση…" : "Ανέβασμα Excel"}
            </button>
            <input ref={planRef} type="file" accept=".xlsx,.xlsm,.xls" hidden onChange={onPlanFile} />
            <button type="button" className="btn ghost" onClick={() => planRef.current?.click()} disabled={busy === "plan"} title="Excel «Pending orders» (Tradecode, Item Code, Order Status, Bulk …) ή «Production plan» (Order Invoice, Code …)">
              {busy === "plan" ? "Πλάνο…" : "Πλάνο παραγωγής"}
            </button>
            <button type="button" className="btn ghost" onClick={excel} disabled={!!busy || !evals.length} title="Οι στήλες του αρχείου + αποτέλεσμα WMS (φύλλα: Εκτελέστηκαν, Όλες, Σύνοψη)">
              {busy === "excel" ? "Excel…" : "Excel"}
            </button>
          </div>
        </div>

        <div className="st-filters an-filters">
          <CustomerPicker
            customers={custs.map((c) => ({
              key: custKey(c.lines[0]?.partnerCode ?? "", c.customer),
              name: c.customer,
              code: c.lines[0]?.partnerCode ?? "",
              lines: c.lines.length,
              diff: c.done + c.partial + c.wmsonly + c.missing,
            }))}
            selected={selSet}
            onChange={setSelSet}
            userEmail={userEmail}
          />
          {source === "erp" && (
            <>
              <label className="field">
                Κατηγορία
                <select value={cat} onChange={(e) => setCat(e.target.value as "" | OOCat)}>
                  <option value="">Όλες</option>
                  {(Object.keys(OO_CAT_TXT) as OOCat[]).map((k) => (
                    <option key={k} value={k}>
                      {OO_CAT_TXT[k]} ({evals.filter((e) => e.cat === k).length})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Σειρά
                <select value={series} onChange={(e) => setSeries(e.target.value)}>
                  <option value="">Όλες</option>
                  {seriesList.map((x) => (
                    <option key={x} value={x}>
                      {x}
                    </option>
                  ))}
                </select>
              </label>
            </>
          )}
          <label className="field">
            Αναζήτηση
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ΠΑΡ, κωδικός, περιγραφή, PO, λίστα" />
          </label>
          <label className="field">
            Σειρά πελατών
            <select value={custSort} onChange={(e) => setCustSort(e.target.value as typeof custSort)}>
              <option value="diff">Πρώτα όσοι έχουν διαφορές</option>
              <option value="lines">Περισσότερες γραμμές</option>
              <option value="name">Αλφαβητικά</option>
            </select>
          </label>
          {plan && (
            <label className="field">
              Παραγωγή
              <select value={planF} onChange={(e) => setPlanF(e.target.value as typeof planF)}>
                <option value="">Όλες</option>
                <option value="yes">Με πλάνο παραγωγής</option>
                <option value="no">Χωρίς πλάνο παραγωγής</option>
              </select>
            </label>
          )}
          <label className="st-check" title="Αν η εκτέλεση έγινε με λίστα SALEXPORTCL που δεν έχει συγχρονιστεί ακόμα στο ERP, η γραμμή δεν μετράει ως διαφορά (κατάσταση «όχι συγχρονισμένη»)">
            <input type="checkbox" checked={unsyncedOk} onChange={(e) => setUnsyncedOk(e.target.checked)} /> Μη συγχρονισμένες CL δεν είναι διαφορά
          </label>
          <label className="st-check" title="Μόνο γραμμές όπου το WMS διαφέρει από το Excel: Εκτελέστηκαν, Μερικώς, Όχι στο WMS">
            <input type="checkbox" checked={diffOnly} onChange={(e) => setDiffOnly(e.target.checked)} /> Μόνο με διαφορά
          </label>
          <label className="st-check" title={OO_STATE_HINT.missing}>
            <input type="checkbox" checked={missing} onChange={(e) => setMissing(e.target.checked)} /> Και όσα δεν βρέθηκαν στο WMS ({evals.filter((e) => e.state === "missing").length})
          </label>
          <label className="st-check" title={OO_STATE_HINT.flo}>
            <input type="checkbox" checked={flo} onChange={(e) => setFlo(e.target.checked)} /> Και τα εκτός WMS · FLO / εισαγωγές ({cnt("flo")})
          </label>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              setSelSet(new Set());
              setState("all");
              setQ("");
              setCat("");
              setSeries("");
              setDiffOnly(false);
              setMissing(true);
              setSort(null);
              setCustSort("diff");
            }}
          >
            Καθαρισμός
          </button>
        </div>

        {error && <p className="rp-notice error">{error}</p>}
        {notice && <p className="rp-notice ok">{notice}</p>}
        {loading && <p className="rp-hint">Φόρτωση…</p>}
        {!loading && !file && (
          <p className="rp-hint">
            {source === "erp" ? "Δεν υπάρχουν ακόμα παραγγελίες από το ERP. Ή πάτησε «Ανέβασμα Excel» για το «Pending orders»." : "Δεν υπάρχει λίστα. Πάτησε «Ανέβασμα Excel» και διάλεξε το «Pending orders»."}
          </p>
        )}

        {rows && rows.length > 0 && (
          <>
            <KpiTiles
              active={state}
              onPick={(k) => setState((cur) => (cur === k ? "all" : (k as OOState)))}
              items={[
                { key: "all", label: `Γραμμές · ${shown.length} πελάτες`, value: inScope.length, tone: "neutral" },
                { key: "done", label: "Εκτελέστηκαν", value: cnt("done"), tone: "blue", hint: OO_STATE_HINT.done },
                { key: "partial", label: "Μερικώς", value: cnt("partial"), tone: "yellow", hint: OO_STATE_HINT.partial },
                { key: "wmsonly", label: "Κλειστές ERP · ανοιχτές WMS", value: cnt("wmsonly"), tone: "orange", hint: OO_STATE_HINT.wmsonly },
                { key: "unsynced", label: "Όχι συγχρονισμένες", value: cnt("unsynced"), tone: "neutral", hint: OO_STATE_HINT.unsynced },
                { key: "open", label: "Ανοιχτές στο WMS", value: cnt("open"), tone: "green", hint: OO_STATE_HINT.open },
                { key: "missing", label: "Όχι στο WMS", value: cnt("missing"), tone: "red", hint: OO_STATE_HINT.missing },
              ]}
            />
            <div className="an-bar">
              <span className="dim">
                {diffOnly ? "Μόνο γραμμές με διαφορά Excel ↔ WMS · " : ""}
                {missing ? "" : "Χωρίς όσα δεν βρέθηκαν στο WMS · "}
                {flo ? "Μαζί τα εκτός WMS" : "Χωρίς τα εκτός WMS (FLO / εισαγωγές)"}
                {sort ? " · ταξινόμηση με κλικ στις επικεφαλίδες" : " · κλικ σε επικεφαλίδα για ταξινόμηση"}
              </span>
              <span className="an-right">
                <button type="button" className="btn ghost sm" onClick={() => setClosed(new Set())}>
                  Άνοιγμα όλων
                </button>
                <button type="button" className="btn ghost sm" onClick={() => setClosed(new Set(shown.map((c) => c.customer)))}>
                  Κλείσιμο όλων
                </button>
              </span>
            </div>
            {!shown.length && <p className="rp-hint">Καμία γραμμή με αυτά τα φίλτρα.</p>}
            {shown.map((c) => (
              <section key={c.customer} className={`sh-cust ${c.color}`}>
                <button type="button" className="sh-head" onClick={() => toggle(c.customer)} aria-expanded={!closed.has(c.customer)}>
                  <span className="sh-name">
                    <b>{c.customer}</b>{" "}
                    <span className="dim">
                      {c.lines[0]?.partnerCode ? `${c.lines[0].partnerCode} · ` : ""}
                      {c.lines[0]?.cat ? `${OO_CAT_TXT[c.lines[0].cat as OOCat]}${c.lines[0].country ? ` (${c.lines[0].country})` : ""} · ` : ""}
                      {new Set(c.lines.map((l) => l.doc)).size} παραγγελίες
                    </span>
                  </span>
                  <span className="sh-weeks" />
                  <span className="sh-counts">
                    <span className="sh-badge done" title="Εκτελέστηκαν">{c.done}</span>
                    <span className="sh-badge partial" title="Μερικώς">{c.partial}</span>
                    {c.wmsonly ? <span className="sh-badge wmsonly" title="Κλειστές ERP · ανοιχτές WMS">{c.wmsonly}</span> : null}
                    {c.unsynced ? <span className="sh-badge unsynced" title="Όχι συγχρονισμένες">{c.unsynced}</span> : null}
                    <span className="sh-badge ok" title="Ανοιχτές στο WMS">{c.open}</span>
                    <span className="sh-badge none" title="Όχι στο WMS">{c.missing + c.flo}</span>
                  </span>
                  <span className="sh-caret">{closed.has(c.customer) ? "▸" : "▾"}</span>
                </button>
                {!closed.has(c.customer) && (
                  <div className="st-tablewrap">
                    <table className="st-table st-cards sh-table">
                      <thead>
                        <tr>
                          {th("date", "Ημ/νία")}
                          {th("doc", "ΠΑΡ / PO")}
                          {th("item", "Κωδικός")}
                          {th("description", "Περιγραφή")}
                          {th("pending", "Pending", "num")}
                          {th("state", "Κατάσταση")}
                          {th("exec", "Εκτέλεση WMS")}
                          {th("open", "Ανοιχτό WMS", "num")}
                          {th("stock", "Απόθεμα", "num")}
                          {plan && <th>Παραγωγή</th>}
                          {th("request", "Request / σχόλια")}
                        </tr>
                      </thead>
                      {byDoc(c.lines).map(([doc, dl]) => (
                      <tbody key={doc} className="oo-doc">
                        <tr className="oo-dochead">
                          <td colSpan={plan ? 11 : 10}>
                            <b className="mono">{doc}</b>
                            {dl[0].series && <span className="dim"> · {dl[0].series}</span>}
                            {dl[0].date && <span> · {dl[0].date}</span>}
                            {dl[0].invoice && <span> · PO {dl[0].invoice}</span>}
                            {dl[0].request && <span> · Req. {dl[0].request}</span>}
                            <span className="oo-doccnt">
                              {dl.length} {dl.length === 1 ? "γραμμή" : "γραμμές"}
                              {(["done", "partial", "wmsonly", "unsynced", "open", "missing", "flo"] as OOState[]).map((k) => {
                                const n = dl.filter((l) => l.state === k).length;
                                return n ? (
                                  <span key={k} className={`sh-badge ${k === "open" ? "ok" : k === "missing" || k === "flo" ? "none" : k}`} title={OO_STATE_TXT[k]}>
                                    {n}
                                  </span>
                                ) : null;
                              })}
                            </span>
                          </td>
                        </tr>
                        {dl.map((l) => (
                          <tr key={l.idx} className={`sh-row ${l.state === "open" ? "ok" : l.state === "missing" || l.state === "flo" ? "none" : l.state}`}>
                            <td data-label="Ημ/νία">{l.date}</td>
                            <td data-label="ΠΑΡ / PO">
                              {l.doc}
                              {l.invoice && <div className="dim">{l.invoice}</div>}
                            </td>
                            <td data-label="Κωδικός">
                              <b>{l.item}</b>
                            </td>
                            <td data-label="Περιγραφή">{l.description}</td>
                            <td className="num" data-label="Pending" title={`Ordered ${fq(l.ordered)}`}>
                              <b>{fq(l.pending)}</b>
                              {l.ordered != null && l.ordered !== l.pending && <div className="dim">από {fq(l.ordered)}</div>}
                            </td>
                            <td data-label="Κατάσταση">
                              <span className={`sh-state ${l.state === "open" ? "ok" : l.state === "missing" || l.state === "flo" ? "none" : l.state}`} title={OO_STATE_HINT[l.state]}>
                                {OO_STATE_TXT[l.state]}
                              </span>
                              {l.state === "partial" && <div className="dim">εκτελέστηκαν {fq(l.doneQty)}</div>}
                              {l.note && <div className="dim">{l.note}</div>}
                            </td>
                            <td data-label="Εκτέλεση WMS" className="sh-exec">
                              {l.clLists.slice(0, 4).map((e, i) => (
                                <div key={i}>
                                  <b>{e.list_no}</b> · {fq(e.qty)} · {fdt(e.date)}{e.status ? <span className="dim"> · {e.status}</span> : null}
                                  {e.synced === false ? <span className="oo-unsync" title="Η λίστα δεν έχει συγχρονιστεί στο ERP"> · όχι συγχρ.</span> : e.synced ? <span className="dim" title="Συγχρονισμένη στο ERP"> · συγχρ. ✓</span> : null}{" "}
                                  {e.collected ? (
                                    <span className="sh-col on" title={e.collected_by ? `Συλλογή: ${displayUser(e.collected_by)}` : "Συλλέχθηκε"}>
                                      ✓ Collected
                                    </span>
                                  ) : (
                                    <span className="sh-col">Not collected</span>
                                  )}
                                </div>
                              ))}
                              {l.clLists.length > 4 && <div className="dim">+{l.clLists.length - 4} ακόμα</div>}
                              {l.clPending.map((e, i) => (
                                <div key={`p${i}`} className="dim" title="Λίστα CL που δεν είναι completed — δεν μετράει">
                                  ⏳ {e.list_no} · {fq(e.qty)} · {fdt(e.date)} · {e.status || "χωρίς κατάσταση"} (δεν μετράει)
                                </div>
                              ))}
                              {!l.clLists.length && !l.clPending.length && <span className="dim">—</span>}
                            </td>
                            <td className="num" data-label="Ανοιχτό WMS">
                              {l.openWms == null ? <span className="dim">—</span> : fq(l.openWms)}
                            </td>
                            <td className="num" data-label="Απόθεμα">
                              {l.state === "flo" ? <span className="dim">—</span> : fq(l.stock)}
                            </td>
                            {plan && (
                              <td data-label="Παραγωγή" className="oo-plan">
                                {planOf(l).map((p, i) =>
                                  p.kind === "pending" ? (
                                    <div key={i} title={[p.avail, p.qc && `QC ${p.qc}`, p.comments, p.release && `Παράδοση ${p.release}`].filter(Boolean).join(" · ")}>
                                      Pending <b>{fq(p.qty)}</b>
                                      {p.orderStatus && <span className="oo-plan-st"> · {p.orderStatus}</span>}
                                      {p.priority && <span> · prio {p.priority}</span>}
                                      {(p.bulk || p.prodDate) && (
                                        <div className="dim">
                                          {p.bulk ? `bulk ${p.bulk}${p.bulkExpected ? ` (αναμ. ${fq(p.bulkExpected)})` : ""}` : ""}
                                          {p.prodDate ? `${p.bulk ? " · " : ""}${p.prodDate}` : ""}
                                        </div>
                                      )}
                                    </div>
                                  ) : (
                                    <div key={i} className={p.completed ? "done" : ""} title={[p.state && `State ${p.state}`, p.comments, p.release && `Release ${p.release}`].filter(Boolean).join(" · ")}>
                                      {p.prodDate} · <b>{fq(p.qty)}</b>
                                      {p.produced != null && p.produced !== p.qty ? <span className="dim"> (παρήχθ. {fq(p.produced)})</span> : null}
                                      {p.completed ? " ✓" : ""}
                                      {p.batch && <div className="dim">{p.batch}</div>}
                                    </div>
                                  )
                                )}
                                {!planOf(l).length && <span className="dim">—</span>}
                              </td>
                            )}
                            <td data-label="Request / σχόλια" className="sh-notes">
                              {l.request && <div>Req. {l.request}</div>}
                              {l.orderStatus && <div className="sh-req">{l.orderStatus}</div>}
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
          </>
        )}
      </div>
    </>
  );
}
