"use client";

import { useEffect, useMemo, useState } from "react";
import AuthGate, { PageLoading, type SessionInfo } from "@/components/auth/AuthGate";
import AppBar from "@/components/AppBar";
import { loadStock } from "@/lib/stockData";
import { createClient } from "@/lib/supabase/client";
import { loadPdfFonts } from "@/lib/pdfFonts";
import { groupPositions, type InvPosition } from "@/lib/inventory";
import type { StockRow } from "@/lib/exports";

const key = (s: string) =>
  (s || "")
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
const fmtQty = (n: number) => n.toLocaleString("el-GR", { maximumFractionDigits: 3 });
const fmtExp = (e: string | null) => (e ? `${e.slice(8, 10)}/${e.slice(5, 7)}/${e.slice(0, 4)}` : "");
const LS = "inventory.opts.v1";
type Counted = { position: string; counted_at: string; counted_by: string | null; sheet: string | null };
const fmtWhen = (iso: string) => new Date(iso).toLocaleString("el-GR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

function Board({ session }: { session: SessionInfo }) {
  const [rows, setRows] = useState<StockRow[] | null>(null);
  const [syncedAt, setSyncedAt] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [area, setArea] = useState("");
  const [onlyExpired, setOnlyExpired] = useState(false);
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<InvPosition | null>(null);
  const [blind, setBlind] = useState(false);
  const [pagePer, setPagePer] = useState(false);
  const [busy, setBusy] = useState(false);
  const [counted, setCounted] = useState<Map<string, Counted>>(new Map());
  const [cErr, setCErr] = useState<string | null>(null);
  const [status, setStatus] = useState<"" | "todo" | "done">("");

  async function loadCounted() {
    const sb = createClient();
    const out = new Map<string, Counted>();
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("inventory_counts").select("position,counted_at,counted_by,sheet").range(from, from + 999);
      if (error) {
        setCErr(error.message);
        return;
      }
      for (const r of (data || []) as Counted[]) out.set(r.position, r);
      if (!data || data.length < 1000) break;
    }
    setCErr(null);
    setCounted(out);
  }
  async function markCounted(codes: string[], sheet: string | null) {
    if (!codes.length) return;
    const who = (session.email || "").replace(/@whs\.local$/i, "") || null;
    const now = new Date().toISOString();
    const rows = codes.map((position) => ({ position, status: "counted", counted_at: now, counted_by: who, sheet }));
    const sb = createClient();
    for (let i = 0; i < rows.length; i += 500) {
      const { error } = await sb.from("inventory_counts").upsert(rows.slice(i, i + 500), { onConflict: "position" });
      if (error) {
        setCErr(error.message);
        return;
      }
    }
    setCounted((m) => {
      const n = new Map(m);
      for (const r of rows) n.set(r.position, r);
      return n;
    });
  }
  async function unmark(codes: string[]) {
    if (!codes.length) return;
    const sb = createClient();
    for (let i = 0; i < codes.length; i += 300) {
      const { error } = await sb.from("inventory_counts").delete().in("position", codes.slice(i, i + 300));
      if (error) {
        setCErr(error.message);
        return;
      }
    }
    setCounted((m) => {
      const n = new Map(m);
      for (const c of codes) n.delete(c);
      return n;
    });
  }
  async function newRound() {
    if (!counted.size) return;
    if (!confirm(`Νέα απογραφή: θα μηδενιστεί η κατάσταση «Μετρημένο» σε ${counted.size} θέσεις. Συνέχεια;`)) return;
    await unmark([...counted.keys()]);
  }

  async function load() {
    setErr(null);
    try {
      const d = await loadStock();
      setRows(d.rows);
      setSyncedAt(d.syncedAt);
    } catch (e) {
      setErr((e as Error).message);
    }
  }
  useEffect(() => {
    load();
    loadCounted();
    try {
      const o = JSON.parse(localStorage.getItem(LS) || "{}");
      setBlind(!!o.blind);
      setPagePer(!!o.pagePer);
    } catch {}
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify({ blind, pagePer }));
    } catch {}
  }, [blind, pagePer]);

  const all = useMemo(() => (rows ? groupPositions(rows) : []), [rows]);
  const areas = useMemo(() => [...new Set(all.map((p) => p.area).filter(Boolean))].sort((a, b) => a.localeCompare(b, "el", { numeric: true })), [all]);
  const shown = useMemo(() => {
    const t = key(text.trim());
    return all.filter((p) => {
      if (area && p.area !== area) return false;
      if (onlyExpired && !p.expired) return false;
      if (status === "done" && !counted.has(p.code)) return false;
      if (status === "todo" && counted.has(p.code)) return false;
      if (!t) return true;
      if (key(p.code).includes(t)) return true;
      return p.lines.some((l) => key(l.item).includes(t) || key(l.description).includes(t) || key(l.lot || "").includes(t) || key(l.serial || "").includes(t));
    });
  }, [all, text, area, onlyExpired, status, counted]);
  const byArea = useMemo(() => {
    const m = new Map<string, InvPosition[]>();
    for (const p of shown) {
      const a = p.area || "Χωρίς περιοχή";
      if (!m.has(a)) m.set(a, []);
      m.get(a)!.push(p);
    }
    return [...m.entries()];
  }, [shown]);

  const toggle = (code: string) =>
    setSel((s) => {
      const n = new Set(s);
      if (n.has(code)) n.delete(code);
      else n.add(code);
      return n;
    });
  const setMany = (codes: string[], on: boolean) =>
    setSel((s) => {
      const n = new Set(s);
      for (const c of codes) {
        if (on) n.add(c);
        else n.delete(c);
      }
      return n;
    });

  async function pdf(list: InvPosition[]) {
    if (!list.length) return;
    setBusy(true);
    try {
      const [{ jsPDF }, { autoTable }, inv, fonts] = await Promise.all([import("jspdf"), import("jspdf-autotable"), import("@/lib/inventory"), loadPdfFonts()]);
      const { doc, fileName } = inv.countSheetPdf(jsPDF, autoTable, fonts, list, { blind, pagePerPosition: pagePer, generatedAt: new Date(), userEmail: session.email, syncedAt });
      doc.save(fileName);
      await markCounted(list.map((p) => p.code), fileName);
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (err && !rows) return <PageLoading text={`Σφάλμα φόρτωσης: ${err}`} />;
  if (!rows) return <PageLoading text="Φόρτωση αποθέματος…" />;

  const selected = all.filter((p) => sel.has(p.code));
  const lines = shown.reduce((a, p) => a + p.lines.length, 0);
  const scope = all.filter((p) => !area || p.area === area);
  const doneN = scope.filter((p) => counted.has(p.code)).length;
  const pct = scope.length ? Math.round((doneN / scope.length) * 1000) / 10 : 0;

  return (
    <>
      <AppBar email={session.email} role={session.role} />
      <div className="wrap stock">
        <div className="header">
          <div className="titleblock">
            <h1>Απογραφή</h1>
            <p>
              Όλες οι θέσεις με απόθεμα στο WMS (χωρίς τους κωδικούς 54* και 56*). Πάτα μια θέση για να δεις τι έχει, διάλεξε θέσεις και τύπωσε φύλλο καταμέτρησης.
              {syncedAt ? ` Απόθεμα WMS: ${new Date(syncedAt).toLocaleString("el-GR")}.` : ""}
            </p>
          </div>
        </div>

        <div className="inv-bar">
          <input className="inv-search" placeholder="Θέση, κωδικός, περιγραφή, παρτίδα, serial…" value={text} onChange={(e) => setText(e.target.value)} />
          <select value={area} onChange={(e) => setArea(e.target.value)}>
            <option value="">Όλες οι περιοχές</option>
            {areas.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
          <select value={status} onChange={(e) => setStatus(e.target.value as "" | "todo" | "done")}>
            <option value="">Όλες (μετρημένες και μη)</option>
            <option value="todo">Μη μετρημένες</option>
            <option value="done">Μετρημένες</option>
          </select>
          <label className="inv-chk">
            <input type="checkbox" checked={onlyExpired} onChange={(e) => setOnlyExpired(e.target.checked)} /> Μόνο με ληγμένα
          </label>
          <button className="btn" onClick={() => { load(); loadCounted(); }}>
            Ανανέωση
          </button>
        </div>

        <div className="inv-prog">
          <div className="inv-prog-h">
            <b>Πρόοδος απογραφής{area ? ` · ${area}` : ""}:</b> {doneN.toLocaleString("el-GR")} / {scope.length.toLocaleString("el-GR")} θέσεις μετρημένες
            <span className="inv-pct">{pct.toLocaleString("el-GR")}%</span>
            <span className="inv-sub">· απομένουν {(scope.length - doneN).toLocaleString("el-GR")}</span>
            <button className="btn sm" onClick={newRound} disabled={!counted.size} title="Μηδενίζει την κατάσταση «Μετρημένο» σε όλες τις θέσεις">
              Νέα απογραφή
            </button>
          </div>
          <div className="inv-prog-bar">
            <i style={{ width: `${pct}%` }} />
          </div>
          {cErr ? <p className="err">Κατάσταση καταμέτρησης: {cErr}</p> : null}
        </div>

        <div className="inv-bar inv-print">
          <span className="inv-count">
            <b>{shown.length.toLocaleString("el-GR")}</b> θέσεις · {lines.toLocaleString("el-GR")} γραμμές
            {sel.size ? (
              <>
                {" "}
                · επιλεγμένες <b>{sel.size}</b>
              </>
            ) : null}
          </span>
          <button className="btn" onClick={() => setMany(shown.map((p) => p.code), true)}>
            Επιλογή όλων ({shown.length})
          </button>
          <button className="btn" onClick={() => setSel(new Set())} disabled={!sel.size}>
            Καθαρισμός
          </button>
          <label className="inv-chk" title="Το PDF δεν δείχνει την ποσότητα του WMS">
            <input type="checkbox" checked={blind} onChange={(e) => setBlind(e.target.checked)} /> Τυφλή καταμέτρηση
          </label>
          <label className="inv-chk">
            <input type="checkbox" checked={pagePer} onChange={(e) => setPagePer(e.target.checked)} /> Κάθε θέση σε νέα σελίδα
          </label>
          <button className="btn" disabled={busy || !sel.size} onClick={() => markCounted([...sel], null)} title="Χωρίς PDF">
            ✓ Μετρημένες
          </button>
          <button className="btn" disabled={busy || !selected.some((p) => counted.has(p.code))} onClick={() => unmark([...sel])}>
            Αναίρεση
          </button>
          <button className="btn primary" disabled={busy || !sel.size} onClick={() => pdf(selected)} title="Οι θέσεις του PDF σημειώνονται «Μετρημένες»">
            {busy ? "PDF…" : `PDF επιλεγμένων (${sel.size})`}
          </button>
        </div>
        {err ? <p className="err">{err}</p> : null}

        {byArea.map(([a, ps]) => {
          const allOn = ps.every((p) => sel.has(p.code));
          const aTot = all.filter((p) => (p.area || "Χωρίς περιοχή") === a);
          const aDone = aTot.filter((p) => counted.has(p.code)).length;
          return (
            <section key={a} className="inv-area">
              <h3>
                <label className="inv-chk">
                  <input type="checkbox" checked={allOn} onChange={(e) => setMany(ps.map((p) => p.code), e.target.checked)} />
                  {a}
                </label>
                <span className="inv-sub">
                  {ps.length} θέσεις · μετρημένες {aDone}/{aTot.length}
                </span>
                <span className="inv-mini">
                  <i style={{ width: `${aTot.length ? (aDone / aTot.length) * 100 : 0}%` }} />
                </span>
              </h3>
              <div className="inv-grid">
                {ps.map((p) => (
                  <div key={p.code} className={`inv-tile${sel.has(p.code) ? " on" : ""}${p.expired ? " exp" : ""}${counted.has(p.code) ? " done" : ""}`} onClick={() => setOpen(p)}>
                    <input
                      type="checkbox"
                      checked={sel.has(p.code)}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggle(p.code)}
                      aria-label={`Επιλογή ${p.code}`}
                    />
                    <div className="inv-code">{p.code}</div>
                    <div className="inv-meta">
                      {p.items} κωδ. · {p.lines.length} γρ.{p.expired ? <span className="inv-expb"> · {p.expired} ληγμ.</span> : null}
                    </div>
                    {counted.has(p.code) ? <div className="inv-st">✓ Μετρημένο · {fmtWhen(counted.get(p.code)!.counted_at)}</div> : null}
                  </div>
                ))}
              </div>
            </section>
          );
        })}
        {!shown.length ? <p className="muted">Καμία θέση με αυτά τα φίλτρα.</p> : null}
      </div>

      {open ? (
        <div className="adr-back" onClick={() => setOpen(null)}>
          <div className="adr-modal inv-modal" onClick={(e) => e.stopPropagation()}>
            <div className="inv-mhead">
              <div>
                <h2>{open.code}</h2>
                <p className="muted">
                  {open.area || "—"} · {open.items} κωδικοί · {open.lines.length} γραμμές · σύνολο {fmtQty(open.qty)}
                </p>
                <p className={counted.has(open.code) ? "inv-st big" : "muted"}>
                  {counted.has(open.code)
                    ? `✓ Μετρημένο · ${fmtWhen(counted.get(open.code)!.counted_at)}${counted.get(open.code)!.counted_by ? " · " + counted.get(open.code)!.counted_by : ""}`
                    : "Κατάσταση: μη μετρημένο"}
                </p>
              </div>
              <div className="inv-mbtn">
                <button className="btn" onClick={() => toggle(open.code)}>
                  {sel.has(open.code) ? "Αφαίρεση από επιλογή" : "Προσθήκη στην επιλογή"}
                </button>
                {counted.has(open.code) ? (
                  <button className="btn" onClick={() => unmark([open.code])}>
                    Αναίρεση «Μετρημένο»
                  </button>
                ) : (
                  <button className="btn" onClick={() => markCounted([open.code], null)}>
                    ✓ Μετρημένο
                  </button>
                )}
                <button className="btn primary" disabled={busy} onClick={() => pdf([open])}>
                  PDF θέσης
                </button>
                <button className="btn" onClick={() => setOpen(null)}>
                  Κλείσιμο
                </button>
              </div>
            </div>
            <div className="inv-tablewrap">
              <table className="inv-table">
                <thead>
                  <tr>
                    <th>Κωδικός</th>
                    <th>Περιγραφή</th>
                    <th>Παρτίδα</th>
                    <th>Serial</th>
                    <th>Λήξη</th>
                    <th className="num">Ποσότητα</th>
                  </tr>
                </thead>
                <tbody>
                  {open.lines.map((l, i) => {
                    const ex = !!(l.expiry && l.expiry < new Date().toISOString().slice(0, 10));
                    return (
                      <tr key={i}>
                        <td className="mono">{l.item}</td>
                        <td>{l.description}</td>
                        <td className="mono">{l.lot}</td>
                        <td className="mono">{l.serial}</td>
                        <td className={ex ? "inv-expd" : ""}>{fmtExp(l.expiry)}</td>
                        <td className="num">{fmtQty(l.qty)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}

export default function InventoryBoard() {
  return <AuthGate>{(session) => <Board session={session} />}</AuthGate>;
}
