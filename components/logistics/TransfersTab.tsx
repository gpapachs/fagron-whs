"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";
import { loadStockItems } from "@/lib/stockData";
import { loadLogo, loadPdfFonts } from "@/lib/pdfFonts";
import {
  blankLine,
  dmyT,
  fmtN,
  numOf,
  qtyByUnit,
  REASONS,
  T_STATUS_TONE,
  T_STATUS_TXT,
  UNITS,
  usedLines,
  whLabel,
  type Transfer,
  type TransferLine,
  type TransferStatus,
  type Warehouse,
} from "@/lib/transfers";

const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Athens" });
const n = (v: unknown) => (v == null || v === "" ? null : Number(v));

export async function loadTransfers() {
  const sb = createClient();
  const [w, t] = await Promise.all([
    sb.from("warehouses").select("*").order("is_default", { ascending: false }).order("name"),
    sb.from("transfers").select("*").order("doc_date", { ascending: false }).order("created_at", { ascending: false }).limit(1000),
  ]);
  if (w.error) throw new Error(w.error.message);
  if (t.error) throw new Error(t.error.message);
  return {
    whs: (w.data ?? []) as Warehouse[],
    transfers: ((t.data ?? []) as Transfer[]).map((x) => ({ ...x, pallets: n(x.pallets), packages: n(x.packages), weight: n(x.weight), lines: x.lines ?? [] })),
  };
}

// ------------------------------------------------------------------ αποθήκες
type WEdit = Omit<Warehouse, "id"> & { id?: string };
const blankWh: WEdit = { code: "", name: "", address: "", zip: "", city: "", country: "GR", phone: "", contact: "", email: "", notes: "", is_default: false, active: true };

function Warehouses({ whs, userEmail, reload }: { whs: Warehouse[]; userEmail: string | null; reload: () => void }) {
  const [ed, setEd] = useState<WEdit | null>(whs.length ? null : { ...blankWh, is_default: true });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof WEdit, v: string | boolean) => ed && setEd({ ...ed, [k]: v });

  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!ed) return;
    if (!ed.name.trim()) return setError("Συμπληρώστε όνομα αποθήκης.");
    setBusy(true);
    setError(null);
    const sb = createClient();
    const row = {
      code: ed.code?.trim() || null,
      name: ed.name.trim(),
      address: ed.address?.trim() || null,
      zip: ed.zip?.trim() || null,
      city: ed.city?.trim() || null,
      country: (ed.country || "GR").trim().toUpperCase(),
      phone: ed.phone?.trim() || null,
      contact: ed.contact?.trim() || null,
      email: ed.email?.trim() || null,
      notes: ed.notes?.trim() || null,
      is_default: ed.is_default,
      active: ed.active,
    };
    // μία προεπιλεγμένη
    if (row.is_default) await sb.from("warehouses").update({ is_default: false }).eq("is_default", true).neq("id", ed.id ?? "00000000-0000-0000-0000-000000000000");
    const res = ed.id ? await sb.from("warehouses").update(row).eq("id", ed.id) : await sb.from("warehouses").insert({ ...row, created_by: userEmail });
    setBusy(false);
    if (res.error) return setError(res.error.message);
    setEd(null);
    reload();
  }

  return (
    <div className="lg-card">
      <h3>Οι αποθήκες μας</h3>
      <p className="dim">Οι εγκαταστάσεις που εμφανίζονται ως «από» / «προς» στα δελτία. Η προεπιλεγμένη μπαίνει αυτόματα ως αποθήκη αποστολής.</p>
      {ed && (
        <form className="lg-form" onSubmit={save}>
          <div className="lg-row">
            <label className="field">
              Κωδικός
              <input value={ed.code ?? ""} onChange={(e) => set("code", e.target.value)} placeholder="π.χ. ΤΡΙΚ" style={{ maxWidth: 110 }} />
            </label>
            <label className="field lg-wide">
              Όνομα *
              <input value={ed.name} onChange={(e) => set("name", e.target.value)} placeholder="π.χ. Κεντρική αποθήκη Τρικάλων" />
            </label>
            <label className="field lg-wide">
              Διεύθυνση
              <input value={ed.address ?? ""} onChange={(e) => set("address", e.target.value)} />
            </label>
          </div>
          <div className="lg-row">
            <label className="field">
              ΤΚ
              <input value={ed.zip ?? ""} onChange={(e) => set("zip", e.target.value)} style={{ maxWidth: 100 }} />
            </label>
            <label className="field">
              Πόλη
              <input value={ed.city ?? ""} onChange={(e) => set("city", e.target.value)} />
            </label>
            <label className="field">
              Χώρα
              <input value={ed.country} onChange={(e) => set("country", e.target.value)} style={{ maxWidth: 70 }} />
            </label>
            <label className="field">
              Υπεύθυνος
              <input value={ed.contact ?? ""} onChange={(e) => set("contact", e.target.value)} />
            </label>
            <label className="field">
              Τηλέφωνο
              <input value={ed.phone ?? ""} onChange={(e) => set("phone", e.target.value)} />
            </label>
            <label className="field">
              Email
              <input value={ed.email ?? ""} onChange={(e) => set("email", e.target.value)} />
            </label>
          </div>
          <div className="lg-row">
            <label className="field lg-wide">
              Σημειώσεις
              <input value={ed.notes ?? ""} onChange={(e) => set("notes", e.target.value)} placeholder="ωράριο παραλαβής, ράμπα…" />
            </label>
            <label className="st-check">
              <input type="checkbox" checked={ed.is_default} onChange={(e) => set("is_default", e.target.checked)} />
              Προεπιλεγμένη αποστολής
            </label>
            <label className="st-check">
              <input type="checkbox" checked={ed.active} onChange={(e) => set("active", e.target.checked)} />
              Ενεργή
            </label>
          </div>
          {error && <p className="st-error">{error}</p>}
          <span className="st-actions">
            <button type="submit" className="btn primary sm" disabled={busy}>
              Αποθήκευση
            </button>
            <button type="button" className="btn ghost sm" onClick={() => setEd(null)}>
              Άκυρο
            </button>
          </span>
        </form>
      )}
      {!ed && (
        <span className="st-actions">
          <button type="button" className="btn primary sm" onClick={() => setEd({ ...blankWh, is_default: !whs.length })}>
            + Νέα αποθήκη
          </button>
        </span>
      )}
      {whs.length > 0 && (
        <div className="st-tablewrap">
          <table className="st-table st-cards">
            <thead>
              <tr>
                {["Αποθήκη", "Διεύθυνση", "Υπεύθυνος", ""].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {whs.map((w) => (
                <tr key={w.id} className={w.active ? "" : "dim"}>
                  <td data-label="Αποθήκη">
                    {w.code ? <b className="mono">{w.code} </b> : null}
                    <b>{w.name}</b>
                    {w.is_default && <span className="lg-badge blue">προεπιλογή</span>}
                    {!w.active && <span className="lg-badge">ανενεργή</span>}
                  </td>
                  <td data-label="Διεύθυνση">{[w.address, [w.zip, w.city].filter(Boolean).join(" "), w.country !== "GR" ? w.country : ""].filter(Boolean).join(", ")}</td>
                  <td data-label="Υπεύθυνος">{[w.contact, w.phone, w.email].filter(Boolean).join(" · ")}</td>
                  <td>
                    <button type="button" className="btn ghost sm" onClick={() => setEd({ ...w })}>
                      ✎
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ αναζήτηση είδους + παρτίδες από το WMS
type Lot = { lot: string; expiry: string; qty: number; positions: string[] };

function ItemCell({ line, onPick }: { line: TransferLine; onPick: (p: Partial<TransferLine>, lots?: Lot[]) => void }) {
  const [q, setQ] = useState(line.item);
  const [hits, setHits] = useState<{ code: string; description: string | null }[]>([]);
  const [open, setOpen] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => setQ(line.item), [line.item]);

  function search(v: string) {
    setQ(v);
    onPick({ item: v });
    if (timer.current) clearTimeout(timer.current);
    const s = v.trim().replace(/[,()%*]/g, " ").trim();
    if (s.length < 2) return setHits([]);
    timer.current = setTimeout(async () => {
      const { data } = await createClient().from("wms_items").select("code, description").or(`code.ilike.${s}%,description.ilike.%${s}%`).order("code").limit(15);
      setHits((data ?? []) as { code: string; description: string | null }[]);
      setOpen(true);
    }, 250);
  }

  async function pick(code: string, description: string | null) {
    setOpen(false);
    setQ(code);
    const stock = await loadStockItems([code]).catch(() => []);
    const by = new Map<string, Lot>();
    for (const s of stock) {
      const k = s.lot ?? "";
      const cur = by.get(k) ?? { lot: k, expiry: s.expiry ?? "", qty: 0, positions: [] };
      cur.qty += s.qty;
      if (s.position && !cur.positions.includes(s.position)) cur.positions.push(s.position);
      by.set(k, cur);
    }
    // πρώτα η παλαιότερη λήξη (FEFO)
    const lots = [...by.values()].sort((a, b) => (a.expiry || "9999").localeCompare(b.expiry || "9999"));
    const first = lots[0];
    onPick({ item: code, description: description ?? "", lot: first?.lot ?? "", expiry: first?.expiry ?? "", position: first?.positions.join(", ") ?? "" }, lots);
  }

  return (
    <div className="tr-item">
      <input value={q} onChange={(e) => search(e.target.value)} onFocus={() => hits.length && setOpen(true)} onBlur={() => setTimeout(() => setOpen(false), 180)} placeholder="κωδικός ή όνομα" />
      {open && hits.length > 0 && (
        <ul className="tr-hits">
          {hits.map((h) => (
            <li key={h.code} onMouseDown={() => pick(h.code, h.description)}>
              <b className="mono">{h.code}</b> {h.description}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ επεξεργασία δελτίου
type Draft = Omit<Transfer, "id" | "ref" | "created_at" | "updated_at" | "created_by" | "sent_at" | "received_at" | "received_by" | "received_note"> & { id?: string; ref?: string };

function emptyDraft(whs: Warehouse[]): Draft {
  const def = whs.find((w) => w.is_default && w.active) ?? null;
  return {
    doc_date: today(),
    status: "draft",
    from_wh: def?.id ?? null,
    to_wh: whs.find((w) => w.active && w.id !== def?.id)?.id ?? null,
    reason: REASONS[0],
    erp_ref: "",
    carrier: "",
    vehicle: "",
    driver: "",
    ship_date: today(),
    pallets: null,
    packages: null,
    weight: null,
    temp: "",
    notes: "",
    lines: [blankLine(), blankLine(), blankLine()],
  };
}

async function buildPdf(t: Transfer, whs: Warehouse[], by: string, copies?: string[]) {
  const [{ jsPDF }, { autoTable }, { transferPdf }, fonts, logo] = await Promise.all([
    import("jspdf"),
    import("jspdf-autotable"),
    import("@/lib/transfers"),
    loadPdfFonts(),
    loadLogo().catch(() => null),
  ]);
  return transferPdf(jsPDF, autoTable, fonts, t, whs.find((w) => w.id === t.from_wh) ?? null, whs.find((w) => w.id === t.to_wh) ?? null, by, logo, copies);
}

function Editor({ initial, whs, userEmail, onClose, reload }: { initial: Draft; whs: Warehouse[]; userEmail: string | null; onClose: (id?: string) => void; reload: () => void }) {
  const [d, setD] = useState<Draft>(initial);
  const [lots, setLots] = useState<Record<number, Lot[]>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = whs.filter((w) => w.active || w.id === d.from_wh || w.id === d.to_wh);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD({ ...d, [k]: v });
  const setLine = (i: number, p: Partial<TransferLine>) => setD((x) => ({ ...x, lines: x.lines.map((l, j) => (j === i ? { ...l, ...p } : l)) }));
  const used = usedLines(d.lines);

  async function save(then?: "pdf") {
    setError(null);
    if (!d.from_wh || !d.to_wh) return setError("Επιλέξτε αποθήκη αποστολής και παραλαβής.");
    if (d.from_wh === d.to_wh) return setError("Η αποθήκη αποστολής και παραλαβής είναι ίδια.");
    if (!used.length) return setError("Προσθέστε τουλάχιστον ένα είδος.");
    const bad = used.find((l) => numOf(l.qty) == null || (numOf(l.qty) ?? 0) <= 0);
    if (bad) return setError(`Λείπει ή είναι λάθος η ποσότητα στη γραμμή «${bad.item || bad.description}».`);
    setBusy(true);
    const row = {
      doc_date: d.doc_date,
      from_wh: d.from_wh,
      to_wh: d.to_wh,
      reason: d.reason || REASONS[0],
      erp_ref: d.erp_ref?.trim() || null,
      carrier: d.carrier?.trim() || null,
      vehicle: d.vehicle?.trim() || null,
      driver: d.driver?.trim() || null,
      ship_date: d.ship_date || null,
      pallets: d.pallets,
      packages: d.packages,
      weight: d.weight,
      temp: d.temp?.trim() || null,
      notes: d.notes?.trim() || null,
      lines: used.map((l) => ({ ...l, item: l.item.trim(), qty: l.qty.trim() })),
    };
    const sb = createClient();
    const res = d.id ? await sb.from("transfers").update(row).eq("id", d.id).select("*").single() : await sb.from("transfers").insert({ ...row, created_by: userEmail }).select("*").single();
    setBusy(false);
    if (res.error) return setError(res.error.message);
    const t = { ...(res.data as Transfer), lines: row.lines };
    if (then === "pdf") {
      try {
        const { doc, fileName } = await buildPdf(t, whs, userEmail ?? "", ["Αντίγραφο αποστολέα", "Αντίγραφο παραλήπτη"]);
        doc.save(fileName);
      } catch (e) {
        setError(`Το PDF απέτυχε: ${(e as Error).message}`);
      }
    }
    reload();
    onClose(t.id);
  }

  const numIn = (k: "pallets" | "packages" | "weight") => (
    <input inputMode="decimal" value={d[k] ?? ""} onChange={(e) => set(k, e.target.value === "" ? null : (numOf(e.target.value) ?? d[k]))} style={{ maxWidth: 90 }} />
  );

  return (
    <div className="lg-detail">
      <h2>{d.ref ? `Δελτίο ${d.ref}` : "Νέο δελτίο ενδοδιακίνησης"}</h2>
      <div className="lg-form lg-card">
        <div className="lg-row">
          <label className="field lg-wide">
            Από αποθήκη *
            <select value={d.from_wh ?? ""} onChange={(e) => set("from_wh", e.target.value || null)}>
              <option value="">—</option>
              {active.map((w) => (
                <option key={w.id} value={w.id}>
                  {whLabel(w)}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="btn ghost sm tr-swap" title="Αντιστροφή" onClick={() => setD({ ...d, from_wh: d.to_wh, to_wh: d.from_wh })}>
            ⇄
          </button>
          <label className="field lg-wide">
            Προς αποθήκη *
            <select value={d.to_wh ?? ""} onChange={(e) => set("to_wh", e.target.value || null)}>
              <option value="">—</option>
              {active.map((w) => (
                <option key={w.id} value={w.id}>
                  {whLabel(w)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Ημερομηνία
            <input type="date" value={d.doc_date} onChange={(e) => set("doc_date", e.target.value)} />
          </label>
        </div>
        <div className="lg-row">
          <label className="field lg-wide">
            Σκοπός
            <select value={REASONS.includes(d.reason) ? d.reason : "Άλλο"} onChange={(e) => set("reason", e.target.value)}>
              {REASONS.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label className="field lg-wide">
            Αρ. επίσημου δελτίου / ΜΑΡΚ (ERP)
            <input value={d.erp_ref ?? ""} onChange={(e) => set("erp_ref", e.target.value)} placeholder="προαιρετικό" />
          </label>
          <label className="field">
            Θερμοκρασία
            <input value={d.temp ?? ""} onChange={(e) => set("temp", e.target.value)} placeholder="π.χ. 15-25°C" />
          </label>
        </div>
        <div className="lg-row">
          <label className="field lg-wide">
            Μεταφορέας
            <input value={d.carrier ?? ""} onChange={(e) => set("carrier", e.target.value)} placeholder="ίδιο μέσο / όνομα μεταφορικής" />
          </label>
          <label className="field">
            Αρ. κυκλοφορίας
            <input value={d.vehicle ?? ""} onChange={(e) => set("vehicle", e.target.value)} />
          </label>
          <label className="field">
            Οδηγός
            <input value={d.driver ?? ""} onChange={(e) => set("driver", e.target.value)} />
          </label>
          <label className="field">
            Ημ/νία αποστολής
            <input type="date" value={d.ship_date ?? ""} onChange={(e) => set("ship_date", e.target.value || null)} />
          </label>
        </div>
        <div className="lg-row">
          <label className="field">Παλέτες{numIn("pallets")}</label>
          <label className="field">Δέματα{numIn("packages")}</label>
          <label className="field">Βάρος kg{numIn("weight")}</label>
        </div>
      </div>

      <div className="lg-card">
        <h3>Είδη</h3>
        <p className="dim">Γράψε κωδικό ή όνομα: τα είδη και οι παρτίδες έρχονται από το απόθεμα του WMS (πρώτα η παλαιότερη λήξη). Μπορείς να γράψεις και ελεύθερα.</p>
        <div className="st-tablewrap">
          <table className="st-table lg-cargo tr-lines">
            <thead>
              <tr>
                {["#", "Κωδικός", "Περιγραφή", "Παρτίδα", "Λήξη", "Ποσότητα", "Μ.Μ.", "Δέματα", "Σημείωση", ""].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {d.lines.map((l, i) => {
                const ls = lots[i] ?? [];
                const cur = ls.find((x) => x.lot === l.lot);
                return (
                  <tr key={i}>
                    <td className="num dim">{i + 1}</td>
                    <td data-label="Κωδικός">
                      <ItemCell
                        line={l}
                        onPick={(p, found) => {
                          setLine(i, p);
                          if (found) setLots((x) => ({ ...x, [i]: found }));
                        }}
                      />
                    </td>
                    <td data-label="Περιγραφή">
                      <input value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} />
                    </td>
                    <td data-label="Παρτίδα">
                      {ls.length > 0 ? (
                        <select
                          value={l.lot}
                          onChange={(e) => {
                            const x = ls.find((y) => y.lot === e.target.value);
                            setLine(i, { lot: e.target.value, expiry: x?.expiry ?? "", position: x?.positions.join(", ") ?? "" });
                          }}
                        >
                          {ls.map((x) => (
                            <option key={x.lot} value={x.lot}>
                              {x.lot || "χωρίς παρτίδα"} · {fmtN(x.qty)}
                              {x.expiry ? ` · λήξη ${dmyT(x.expiry)}` : ""}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input value={l.lot} onChange={(e) => setLine(i, { lot: e.target.value })} />
                      )}
                      {cur && <div className="dim tr-pos">θέση {cur.positions.slice(0, 3).join(", ")}{cur.positions.length > 3 ? "…" : ""}</div>}
                    </td>
                    <td data-label="Λήξη">
                      <input type="date" value={l.expiry?.slice(0, 10) ?? ""} onChange={(e) => setLine(i, { expiry: e.target.value })} />
                    </td>
                    <td data-label="Ποσότητα">
                      <input className="n" inputMode="decimal" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} />
                      {cur && numOf(l.qty) != null && (numOf(l.qty) ?? 0) > cur.qty && <div className="dm-r">απόθεμα {fmtN(cur.qty)}</div>}
                    </td>
                    <td data-label="Μ.Μ.">
                      <input list="tr-units" value={l.unit} onChange={(e) => setLine(i, { unit: e.target.value })} style={{ width: 62 }} />
                    </td>
                    <td data-label="Δέματα">
                      <input className="n" inputMode="numeric" value={l.packages} onChange={(e) => setLine(i, { packages: e.target.value })} />
                    </td>
                    <td data-label="Σημείωση">
                      <input value={l.note} onChange={(e) => setLine(i, { note: e.target.value })} />
                    </td>
                    <td>
                      <button
                        type="button"
                        className="btn ghost sm"
                        title="Διαγραφή γραμμής"
                        onClick={() => {
                          setD({ ...d, lines: d.lines.filter((_, j) => j !== i) });
                          setLots((x) => Object.fromEntries(Object.entries(x).filter(([k]) => Number(k) !== i).map(([k, v]) => [Number(k) > i ? Number(k) - 1 : Number(k), v])));
                        }}
                      >
                        ✕
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            <tfoot>
              <tr>
                <td colSpan={5}>
                  <button type="button" className="btn ghost sm" onClick={() => setD({ ...d, lines: [...d.lines, blankLine()] })}>
                    + Γραμμή
                  </button>{" "}
                  <span className="dim">{used.length} είδη</span>
                </td>
                <td colSpan={5} className="num">
                  <b>{qtyByUnit(used)}</b>
                </td>
              </tr>
            </tfoot>
          </table>
          <datalist id="tr-units">
            {UNITS.map((u) => (
              <option key={u} value={u} />
            ))}
          </datalist>
        </div>
      </div>

      <div className="lg-form lg-card">
        <label className="field">
          Παρατηρήσεις (τυπώνονται στο δελτίο)
          <textarea rows={2} value={d.notes ?? ""} onChange={(e) => set("notes", e.target.value)} />
        </label>
        {error && <p className="st-error">{error}</p>}
        <span className="st-actions">
          <button type="button" className="btn primary sm" disabled={busy} onClick={() => save("pdf")}>
            {busy ? "Αποθήκευση…" : "Αποθήκευση & PDF"}
          </button>
          <button type="button" className="btn ghost sm" disabled={busy} onClick={() => save()}>
            Αποθήκευση
          </button>
          <button type="button" className="btn ghost sm" onClick={() => onClose()}>
            Άκυρο
          </button>
        </span>
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ λίστα
export default function TransfersTab({ userEmail, tick }: { userEmail: string | null; tick: number }) {
  const [data, setData] = useState<{ whs: Warehouse[]; transfers: Transfer[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [edit, setEdit] = useState<Draft | null>(null);
  const [showWh, setShowWh] = useState(false);
  const [st, setSt] = useState<"" | TransferStatus | "open">("open");
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  async function load() {
    try {
      setData(await loadTransfers());
    } catch (e) {
      setError(`Η φόρτωση απέτυχε: ${(e as Error).message}`);
    }
  }
  useEffect(() => {
    load();
  }, [tick]);

  const whs = data?.whs ?? [];
  const wh = (id: string | null) => whs.find((w) => w.id === id) ?? null;
  const ql = q.trim().toUpperCase();
  const list = useMemo(
    () =>
      (data?.transfers ?? []).filter(
        (t) =>
          (!st || (st === "open" ? t.status === "draft" || t.status === "sent" : t.status === st)) &&
          (!ql ||
            [t.ref, t.erp_ref, t.carrier, t.vehicle, t.driver, whLabel(wh(t.from_wh)), whLabel(wh(t.to_wh)), ...t.lines.flatMap((l) => [l.item, l.description, l.lot])].some((x) => x?.toUpperCase().includes(ql)))
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data, st, ql]
  );

  async function setStatus(t: Transfer, status: TransferStatus) {
    let note: string | null = null;
    if (status === "received") {
      note = window.prompt(`Παραλαβή ${t.ref}: παρατηρήσεις (ελλείψεις, φθορές) — άφησε κενό αν όλα εντάξει`, "");
      if (note === null) return;
    }
    if (status === "cancelled" && !window.confirm(`Ακύρωση του ${t.ref};`)) return;
    setBusy(t.id);
    const patch: Record<string, unknown> = { status };
    if (status === "sent") patch.sent_at = new Date().toISOString();
    if (status === "received") Object.assign(patch, { received_at: new Date().toISOString(), received_by: userEmail, received_note: note?.trim() || null });
    const { error } = await createClient().from("transfers").update(patch).eq("id", t.id);
    setBusy(null);
    if (error) return setError(error.message);
    load();
  }

  async function pdf(t: Transfer) {
    setBusy(t.id);
    try {
      const { doc, fileName } = await buildPdf(t, whs, userEmail ?? "", ["Αντίγραφο αποστολέα", "Αντίγραφο παραλήπτη"]);
      doc.save(fileName);
    } catch (e) {
      setError(`Το PDF απέτυχε: ${(e as Error).message}`);
    } finally {
      setBusy(null);
    }
  }

  const toDraft = (t: Transfer, copy = false): Draft => {
    const base: Draft = { ...t, lines: t.lines.length ? t.lines.map((l) => ({ ...blankLine(), ...l })) : [blankLine()] };
    if (!copy) return base;
    const { id: _id, ref: _ref, ...rest } = base;
    void _id;
    void _ref;
    return { ...rest, status: "draft", doc_date: today(), ship_date: today(), erp_ref: "" };
  };

  if (edit)
    return (
      <Editor
        initial={edit}
        whs={whs}
        userEmail={userEmail}
        reload={load}
        onClose={(id) => {
          setEdit(null);
          if (id) setMsg("Το δελτίο αποθηκεύτηκε.");
        }}
      />
    );

  const counts = (s: TransferStatus) => (data?.transfers ?? []).filter((t) => t.status === s).length;

  return (
    <div>
      <div className="st-filters an-filters">
        <label className="field">
          Αναζήτηση
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="ΕΔ, αποθήκη, κωδικός, παρτίδα, όχημα" />
        </label>
        <label className="field">
          Κατάσταση
          <select value={st} onChange={(e) => setSt(e.target.value as typeof st)}>
            <option value="open">Ανοιχτά ({counts("draft") + counts("sent")})</option>
            <option value="draft">Πρόχειρα ({counts("draft")})</option>
            <option value="sent">Σε διακίνηση ({counts("sent")})</option>
            <option value="received">Παραλήφθηκαν ({counts("received")})</option>
            <option value="cancelled">Ακυρωμένα ({counts("cancelled")})</option>
            <option value="">Όλα</option>
          </select>
        </label>
        <span className="st-actions">
          <button type="button" className="btn primary sm" disabled={whs.filter((w) => w.active).length < 2} title={whs.filter((w) => w.active).length < 2 ? "Ορίστε πρώτα τουλάχιστον δύο αποθήκες" : ""} onClick={() => setEdit(emptyDraft(whs))}>
            + Νέο δελτίο
          </button>
          <button type="button" className={`btn sm ${showWh ? "primary" : "ghost"}`} onClick={() => setShowWh(!showWh)}>
            Αποθήκες ({whs.length})
          </button>
        </span>
      </div>
      <p className="dim">
        Εσωτερικό συνοδευτικό για μεταφορές μεταξύ των αποθηκών μας (2 αντίγραφα: αποστολέα / παραλήπτη, με υπογραφές). Το επίσημο δελτίο αποστολής με ΜΑΡΚ εκδίδεται από το
        ERP· γράψε τον αριθμό του στο δελτίο για αντιστοίχιση.
      </p>
      {msg && <p className="dim">{msg}</p>}
      {error && <p className="st-error">{error}</p>}
      {(showWh || (data && whs.length < 2)) && <Warehouses whs={whs} userEmail={userEmail} reload={load} />}

      <div className="st-tablewrap">
        <table className="st-table st-cards lg-list">
          <thead>
            <tr>
              {["Δελτίο", "Από → Προς", "Είδη", "Μεταφορά", "Κατάσταση", ""].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {list.map((t) => (
              <tr key={t.id}>
                <td data-label="Δελτίο">
                  <b className="mono">{t.ref}</b>
                  <div className="dim">
                    {dmyT(t.doc_date)}
                    {t.erp_ref ? ` · ERP ${t.erp_ref}` : ""}
                  </div>
                </td>
                <td data-label="Από → Προς">
                  {whLabel(wh(t.from_wh))} → <b>{whLabel(wh(t.to_wh))}</b>
                  {t.reason !== REASONS[0] && <div className="dim">{t.reason}</div>}
                </td>
                <td data-label="Είδη">
                  {t.lines.length} {t.lines.length === 1 ? "είδος" : "είδη"} · {qtyByUnit(t.lines)}
                  <div className="dim">
                    {t.lines
                      .slice(0, 3)
                      .map((l) => l.item || l.description)
                      .join(", ")}
                    {t.lines.length > 3 ? "…" : ""}
                  </div>
                </td>
                <td data-label="Μεταφορά">
                  {[t.carrier, t.vehicle].filter(Boolean).join(" · ")}
                  <div className="dim">{[t.pallets ? `${fmtN(t.pallets, 0)} παλ.` : "", t.packages ? `${fmtN(t.packages, 0)} δέμ.` : "", t.weight ? `${fmtN(t.weight, 1)} kg` : ""].filter(Boolean).join(" · ")}</div>
                </td>
                <td data-label="Κατάσταση">
                  <span className={`lg-badge ${T_STATUS_TONE[t.status]}`}>{T_STATUS_TXT[t.status]}</span>
                  {t.received_at && <div className="dim">{dmyT(t.received_at)}{t.received_by ? ` · ${t.received_by.split("@")[0]}` : ""}</div>}
                  {t.received_note && <div className="dm-r">{t.received_note}</div>}
                </td>
                <td className="tr-acts">
                  <button type="button" className="btn ghost sm" disabled={busy === t.id} onClick={() => pdf(t)} title="PDF (2 αντίγραφα)">
                    PDF
                  </button>
                  {t.status === "draft" && (
                    <>
                      <button type="button" className="btn ghost sm" onClick={() => setEdit(toDraft(t))} title="Επεξεργασία">
                        ✎
                      </button>
                      <button type="button" className="btn primary sm" disabled={busy === t.id} onClick={() => setStatus(t, "sent")}>
                        Αναχώρησε
                      </button>
                    </>
                  )}
                  {t.status === "sent" && (
                    <button type="button" className="btn primary sm" disabled={busy === t.id} onClick={() => setStatus(t, "received")}>
                      Παραλαβή
                    </button>
                  )}
                  <button type="button" className="btn ghost sm" onClick={() => setEdit(toDraft(t, true))} title="Νέο δελτίο με τα ίδια είδη">
                    ⧉
                  </button>
                  {(t.status === "draft" || t.status === "sent") && (
                    <button type="button" className="btn ghost sm" disabled={busy === t.id} onClick={() => setStatus(t, "cancelled")} title="Ακύρωση">
                      ✕
                    </button>
                  )}
                </td>
              </tr>
            ))}
            {!list.length && (
              <tr>
                <td colSpan={6} className="st-empty">
                  {!data ? "Φόρτωση…" : whs.length < 2 ? "Ορίστε πρώτα τις αποθήκες σας (τουλάχιστον δύο)." : "Κανένα δελτίο εδώ. Ξεκίνα με «+ Νέο δελτίο»."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
