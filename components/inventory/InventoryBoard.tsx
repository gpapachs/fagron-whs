"use client";

import { useEffect, useMemo, useState } from "react";
import AuthGate, { PageLoading, type SessionInfo } from "@/components/auth/AuthGate";
import AppBar from "@/components/AppBar";
import { loadStock } from "@/lib/stockData";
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
      if (!t) return true;
      if (key(p.code).includes(t)) return true;
      return p.lines.some((l) => key(l.item).includes(t) || key(l.description).includes(t) || key(l.lot || "").includes(t) || key(l.serial || "").includes(t));
    });
  }, [all, text, area, onlyExpired]);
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

  return (
    <>
      <AppBar email={session.email} role={session.role} />
      <div className="wrap stock">
        <div className="header">
          <div className="titleblock">
            <h1>Απογραφή</h1>
            <p>
              Όλες οι θέσεις με απόθεμα στο WMS. Πάτα μια θέση για να δεις τι έχει, διάλεξε θέσεις και τύπωσε φύλλο καταμέτρησης.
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
          <label className="inv-chk">
            <input type="checkbox" checked={onlyExpired} onChange={(e) => setOnlyExpired(e.target.checked)} /> Μόνο με ληγμένα
          </label>
          <button className="btn" onClick={load}>
            Ανανέωση
          </button>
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
          <button className="btn primary" disabled={busy || !sel.size} onClick={() => pdf(selected)}>
            {busy ? "PDF…" : `PDF επιλεγμένων (${sel.size})`}
          </button>
        </div>
        {err ? <p className="err">{err}</p> : null}

        {byArea.map(([a, ps]) => {
          const allOn = ps.every((p) => sel.has(p.code));
          return (
            <section key={a} className="inv-area">
              <h3>
                <label className="inv-chk">
                  <input type="checkbox" checked={allOn} onChange={(e) => setMany(ps.map((p) => p.code), e.target.checked)} />
                  {a}
                </label>
                <span className="inv-sub">{ps.length} θέσεις</span>
              </h3>
              <div className="inv-grid">
                {ps.map((p) => (
                  <div key={p.code} className={`inv-tile${sel.has(p.code) ? " on" : ""}${p.expired ? " exp" : ""}`} onClick={() => setOpen(p)}>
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
              </div>
              <div className="inv-mbtn">
                <button className="btn" onClick={() => toggle(open.code)}>
                  {sel.has(open.code) ? "Αφαίρεση από επιλογή" : "Προσθήκη στην επιλογή"}
                </button>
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
