"use client";

import { useEffect, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { loadPdfFonts } from "@/lib/pdfFonts";
import { loadCanvasFonts, pickPrinter, zebraDpi, zebraPrinters, zebraSend, type ZebraDevice } from "@/lib/zebra";
import { PALLET_H, PALLET_W, parsePositions, stockLabels, type PalletLabel } from "@/lib/palletLabel";

const LS = "labels.pallet.v1";
type Kind = "position" | "stock";
type Cfg = { printer: string; dpi: "auto" | 203 | 300 | 600; detected: Record<string, number> };
type Row = { position: string; area: string; known: boolean; labels: PalletLabel[] };

/** Ετικέτες παλέτας / θέσης 99×150 με barcode — μόνο θέση, ή θέση + απόθεμα (μία ανά κωδικό). */
export default function PalletLabels() {
  const [text, setText] = useState("");
  const [kind, setKind] = useState<Kind>("position");
  const [copies, setCopies] = useState("1");
  const [per, setPer] = useState<1 | 4>(4);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [cfg, setCfg] = useState<Cfg>({ printer: "", dpi: "auto", detected: {} });
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [zebra, setZebra] = useState<ZebraDevice[] | null>(null);
  const [zebraErr, setZebraErr] = useState<string | null>(null);
  const prevUrl = useRef<string | null>(null);

  useEffect(() => {
    try {
      const j = JSON.parse(localStorage.getItem(LS) ?? "null");
      if (j) {
        setCfg((c) => ({ ...c, ...j.cfg }));
        if (j.kind) setKind(j.kind);
        if (j.per === 1 || j.per === 4) setPer(j.per);
        if (typeof j.text === "string") setText(j.text);
      }
    } catch {
      /* τίποτα */
    }
    refreshPrinters();
    // ?pos=3PL-000001&stock=1 (π.χ. από άλλη οθόνη)
    const p = new URLSearchParams(window.location.search);
    if (p.get("pos")) {
      setText(p.get("pos") as string);
      if (p.get("stock")) setKind("stock");
    }
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify({ cfg, kind, per, text: text.slice(0, 5000) }));
    } catch {
      /* τίποτα */
    }
  }, [cfg, kind, per, text]);

  async function refreshPrinters() {
    try {
      const l = await zebraPrinters();
      setZebra(l);
      setZebraErr(l.length ? null : "Το Zebra Browser Print τρέχει αλλά δεν βλέπει εκτυπωτή.");
      return l;
    } catch {
      setZebra(null);
      setZebraErr("Δεν βρέθηκε το Zebra Browser Print σε αυτόν τον υπολογιστή — η εκτύπωση γίνεται από PDF.");
      return null;
    }
  }

  const parsed = parsePositions(text);
  const range = from.trim() && to.trim() ? parsePositions(`${from.trim()}..${to.trim()}`) : null;
  function addRange(replace: boolean) {
    if (!range || range.error || !range.list.length) return;
    const line = `${from.trim().toUpperCase()}..${to.trim().toUpperCase()}`;
    setText((t) => (replace || !t.trim() ? line : `${t.trimEnd()}\n${line}`));
    setRows(null);
  }
  const nCopies = Math.max(1, Math.min(50, Math.floor(Number(copies) || 1)));

  /** θέσεις -> ετικέτες (με περιγραφή θέσης και, αν ζητηθεί, απόθεμα από το WMS) */
  async function prepare(): Promise<Row[]> {
    const list = parsed.list;
    if (!list.length) throw new Error("Γράψε τουλάχιστον μία θέση");
    const sb = createClient();
    const area = new Map<string, string>();
    const stock = new Map<string, { item: string; description: string; lot: string | null; expiry: string | null; qty: number; area: string }[]>();
    for (let i = 0; i < list.length; i += 200) {
      const part = list.slice(i, i + 200);
      const { data, error } = await sb.from("wms_positions").select("code, descr").in("code", part);
      if (error) throw new Error(error.message);
      for (const r of (data ?? []) as { code: string; descr: string | null }[]) area.set(r.code.toUpperCase(), r.descr ?? "");
      if (kind === "stock") {
        const { data: st, error: e2 } = await sb
          .from("wms_stock_v")
          .select("position, area, item, description, lot, expiry, qty")
          .in("position", part)
          .gt("qty", 0)
          .range(0, 19999);
        if (e2) throw new Error(e2.message);
        for (const r of (st ?? []) as { position: string; area: string | null; item: string; description: string; lot: string | null; expiry: string | null; qty: number | string }[]) {
          const k = r.position.toUpperCase();
          stock.set(k, [...(stock.get(k) ?? []), { ...r, qty: Number(r.qty), area: r.area ?? "" }]);
        }
      }
    }
    const now = new Date();
    return list.map((p) => {
      const a = area.get(p) ?? stock.get(p)?.[0]?.area ?? "";
      const labels = kind === "stock" ? stockLabels(p, a, stock.get(p) ?? [], now, per) : [{ position: p, area: a, printedAt: now }];
      return { position: p, area: a, known: area.has(p) || stock.has(p), labels };
    });
  }

  async function pdfOf(labels: PalletLabel[], n: number) {
    const [{ jsPDF }, fonts, P] = await Promise.all([import("jspdf"), loadPdfFonts(), import("@/lib/palletLabel")]);
    return P.palletPdf(jsPDF, fonts, labels, n);
  }

  async function check() {
    setBusy("check");
    setErr(null);
    setMsg(null);
    try {
      const r = await prepare();
      setRows(r);
      const all = r.flatMap((x) => x.labels);
      const doc = await pdfOf(all.slice(0, 30), 1);
      const url = URL.createObjectURL(doc.output("blob"));
      if (prevUrl.current) URL.revokeObjectURL(prevUrl.current);
      prevUrl.current = url;
      setPreview(url);
      return r;
    } catch (e) {
      setErr((e as Error).message);
      return null;
    } finally {
      setBusy(null);
    }
  }

  async function print() {
    setBusy("print");
    setErr(null);
    setMsg(null);
    try {
      const r = await prepare();
      setRows(r);
      const labels = r.flatMap((x) => x.labels);
      const list = zebra ?? (await refreshPrinters());
      const dev = list ? pickPrinter(list, cfg.printer) : null;
      if (dev) {
        let dpi = cfg.dpi === "auto" ? cfg.detected[dev.name] : cfg.dpi;
        if (!dpi) {
          dpi = (await zebraDpi(dev)) ?? 203;
          const got = dpi;
          setCfg((c) => ({ ...c, detected: { ...c.detected, [dev.name]: got } }));
        }
        const [family, P, L] = await Promise.all([loadCanvasFonts(), import("@/lib/palletLabel"), import("@/lib/labels")]);
        const canvas = document.createElement("canvas");
        // σε πακέτα, για να μη στέλνεται τεράστιο αίτημα
        for (let i = 0; i < labels.length; i += 20) {
          const zpl = labels
            .slice(i, i + 20)
            .map((l) => L.bitmapToZpl(P.palletBitmap(canvas, l, dpi as number, family), nCopies))
            .join("\n");
          await zebraSend(dev, zpl);
        }
        const n = labels.length * nCopies;
        setMsg(`✓ Στάλθηκ${n > 1 ? `αν ${n} ετικέτες` : "ε 1 ετικέτα"} στον ${dev.name} (${dpi} dpi).`);
      } else {
        const doc = await pdfOf(labels, nCopies);
        doc.autoPrint();
        window.open(URL.createObjectURL(doc.output("blob")), "_blank");
        setMsg(`Άνοιξε PDF με ${labels.length * nCopies} ετικέτες (${PALLET_W}×${PALLET_H} mm) — εκτύπωση σε πραγματικό μέγεθος / 100%.`);
      }
    } catch (e) {
      setErr(`Η εκτύπωση απέτυχε: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  async function pdf() {
    setBusy("pdf");
    setErr(null);
    try {
      const r = await prepare();
      setRows(r);
      const doc = await pdfOf(
        r.flatMap((x) => x.labels),
        nCopies
      );
      window.open(URL.createObjectURL(doc.output("blob")), "_blank");
    } catch (e) {
      setErr((e as Error).message);
    } finally {
      setBusy(null);
    }
  }

  const total = rows ? rows.reduce((a, r) => a + r.labels.length, 0) : null;
  const unknown = rows?.filter((r) => !r.known) ?? [];

  return (
    <div className="lb-layout">
      <section className="lb-form">
        <div className="lb-kind" role="tablist">
          <button type="button" className={kind === "position" ? "on" : ""} onClick={() => setKind("position")}>
            Μόνο θέση
          </button>
          <button type="button" className={kind === "stock" ? "on" : ""} onClick={() => setKind("stock")}>
            Θέση + απόθεμα
          </button>
        </div>
        {kind === "stock" && (
          <div className="lb-kind" role="tablist" aria-label="Κωδικοί ανά ετικέτα">
            <button type="button" className={per === 4 ? "on" : ""} onClick={() => { setPer(4); setRows(null); }}>
              Έως 4 κωδικοί ανά ετικέτα
            </button>
            <button type="button" className={per === 1 ? "on" : ""} onClick={() => { setPer(1); setRows(null); }}>
              1 ετικέτα ανά κωδικό
            </button>
          </div>
        )}
        <div className="pl-range">
          <label className="field">
            Από θέση
            <input className="mono" value={from} onChange={(e) => setFrom(e.target.value)} placeholder="3PL-000001" />
          </label>
          <label className="field">
            Έως θέση
            <input
              className="mono"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") addRange(true);
              }}
              placeholder="3PL-000050"
            />
          </label>
          <button type="button" className="btn primary sm" disabled={!range || !!range.error || !range.list.length} onClick={() => addRange(true)}>
            Χρήση εύρους
          </button>
          <button type="button" className="btn ghost sm" disabled={!range || !!range.error || !range.list.length} onClick={() => addRange(false)} title="Προσθήκη στις θέσεις που υπάρχουν ήδη">
            + Προσθήκη
          </button>
        </div>
        {range && (
          <p className={range.error ? "st-error" : "rp-hint"}>
            {range.error ?? `${range.list.length} θέσεις: ${range.list[0]} … ${range.list[range.list.length - 1]}`}
          </p>
        )}
        <label className="field">
          Θέσεις
          <textarea
            className="pl-input"
            rows={6}
            value={text}
            onChange={(e) => {
              setText(e.target.value);
              setRows(null);
            }}
            placeholder={"μία ανά γραμμή, π.χ.\n3PL-000001\n14.03.02.04\nή εύρος: 3PL-000001..3PL-000020\n(ή 3PL-000001 έως 3PL-000020)"}
          />
        </label>
        <p className="rp-hint">
          {parsed.list.length ? (
            <>
              {parsed.list.length} θέσ{parsed.list.length === 1 ? "η" : "εις"}
              {parsed.list.length > 1 && (
                <span className="dim">
                  {" "}
                  ({parsed.list[0]} … {parsed.list[parsed.list.length - 1]})
                </span>
              )}
            </>
          ) : (
            "Εύρος: «από..έως» με ίδιο πρόθεμα, π.χ. 3PL-000001..3PL-000050."
          )}
          {parsed.error && <span className="st-error"> · {parsed.error}</span>}
        </p>
        <div className="lb-row">
          <label className="field">
            Αντίτυπα ανά ετικέτα
            <input inputMode="numeric" value={copies} onChange={(e) => setCopies(e.target.value.replace(/\D/g, ""))} />
          </label>
        </div>

        {rows && (
          <div className="st-tablewrap">
            <table className="st-table pl-table">
              <thead>
                <tr>
                  <th>Θέση</th>
                  <th>Περιγραφή θέσης</th>
                  {kind === "stock" && <th>Κωδικοί</th>}
                  <th className="num">Ετικέτες</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, 300).map((r) => (
                  <tr key={r.position}>
                    <td className="mono">
                      <b>{r.position}</b>
                      {!r.known && <div className="lb-src bad">δεν βρέθηκε στο WMS</div>}
                    </td>
                    <td>{r.area || <span className="dim">—</span>}</td>
                    {kind === "stock" && (
                      <td>
                        {r.labels[0]?.empty ? (
                          <span className="dim">κενή θέση</span>
                        ) : (
                          r.labels
                            .flatMap((l) => (l.multi ? l.multi.items : l.stock ? [l.stock] : []))
                            .map((it) => (
                              <div key={it.item}>
                                <b className="mono">{it.item}</b> <span className="dim">{it.description}</span> · {it.total.toLocaleString("el-GR")}
                                {it.lots.length > 1 && <span className="dim"> ({it.lots.length} παρτίδες)</span>}
                              </div>
                            ))
                        )}
                      </td>
                    )}
                    <td className="num">{r.labels.length * nCopies}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {unknown.length > 0 && (
          <p className="rp-notice error">
            {unknown.length} θέσ{unknown.length === 1 ? "η δεν υπάρχει" : "εις δεν υπάρχουν"} στο WMS ({unknown.slice(0, 5).map((r) => r.position).join(", ")}
            {unknown.length > 5 ? "…" : ""}) — τυπώνονται κανονικά, έλεγξε ότι γράφτηκαν σωστά.
          </p>
        )}
        {err && <p className="rp-notice error">{err}</p>}
        {msg && <p className="rp-notice ok">{msg}</p>}
        <div className="lb-actions">
          <button type="button" className="btn ghost" disabled={!!busy || !parsed.list.length} onClick={check}>
            {busy === "check" ? "…" : "Έλεγχος & προεπισκόπηση"}
          </button>
          <button type="button" className="btn primary" disabled={!!busy || !parsed.list.length} onClick={print}>
            {busy === "print" ? "…" : `🖨 Εκτύπωση${total != null ? ` (${total * nCopies} ετικέτ${total * nCopies === 1 ? "α" : "ες"})` : ""}`}
          </button>
          <button type="button" className="btn ghost" disabled={!!busy || !parsed.list.length} onClick={pdf}>
            PDF
          </button>
        </div>
      </section>

      <aside className="lb-preview">
        <h2>Προεπισκόπηση</h2>
        {preview ? (
          <iframe title="Προεπισκόπηση ετικέτας παλέτας" src={`${preview}#toolbar=0&navpanes=0&view=Fit`} className="lb-frame pl-frame" />
        ) : (
          <div className="lb-empty pl-frame">Γράψε θέσεις και πάτα «Έλεγχος & προεπισκόπηση».</div>
        )}
        {total != null && total > 30 && <p className="rp-hint">Η προεπισκόπηση δείχνει τις πρώτες 30 από {total}.</p>}
        <details className="lb-setup">
          <summary>Εκτυπωτής ({PALLET_W}×{PALLET_H} mm)</summary>
          {zebra?.length ? (
            <>
              <label className="field">
                Εκτυπωτής Zebra για παλέτες
                <select value={pickPrinter(zebra, cfg.printer)?.name ?? ""} onChange={(e) => setCfg((c) => ({ ...c, printer: e.target.value }))}>
                  {zebra.map((d) => (
                    <option key={d.uid} value={d.name}>
                      {d.name} ({d.connection})
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Ανάλυση κεφαλής
                <select value={String(cfg.dpi)} onChange={(e) => setCfg((c) => ({ ...c, dpi: e.target.value === "auto" ? "auto" : (Number(e.target.value) as 203 | 300 | 600) }))}>
                  <option value="auto">Αυτόματα{cfg.detected[pickPrinter(zebra, cfg.printer)?.name ?? ""] ? ` (${cfg.detected[pickPrinter(zebra, cfg.printer)?.name ?? ""]} dpi)` : ""}</option>
                  <option value="203">203 dpi</option>
                  <option value="300">300 dpi</option>
                  <option value="600">600 dpi</option>
                </select>
              </label>
              <p className="rp-hint">Ο εκτυπωτής κρατιέται χωριστά από αυτόν των ετικετών 70×35. Χαρτί στον εκτυπωτή: πλάτος 99 mm × ύψος 150 mm (κάθετα).</p>
            </>
          ) : (
            <p className="rp-hint">{zebraErr ?? "Έλεγχος…"} Χωρίς Browser Print, η «Εκτύπωση» ανοίγει PDF 99×150 για εκτύπωση σε πραγματικό μέγεθος.</p>
          )}
          <button type="button" className="btn ghost" onClick={refreshPrinters}>
            Έλεγχος ξανά
          </button>
        </details>
      </aside>
    </div>
  );
}
