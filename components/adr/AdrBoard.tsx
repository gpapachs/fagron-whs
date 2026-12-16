"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type AdrRow = {
  item: string;
  description: string;
  cas: string | null;
  msds_name: string | null;
  msds_cas: string | null;
  msds_url: string | null;
  msds_url_gr: string | null;
  match: string | null;
  match_score: number | null;
  un: string | null;
  adr_class: string | null;
  pg: string | null;
  shipping_name: string | null;
  status: Status;
  section14: string | null;
  notes: string | null;
  updated_by: string | null;
  updated_at: string;
  msds_key?: string | null;
};
type CatRow = {
  key: string;
  name: string;
  cas: string | null;
  urls: Record<string, string>;
  un: string | null;
  adr_class: string | null;
  pg: string | null;
  shipping_name: string | null;
  regulated: boolean | null;
  section14: string | null;
};
type Status = "pending" | "msds" | "not_regulated" | "not_found" | "confirmed";
const STATUS_TXT: Record<Status, string> = {
  pending: "Σε αναμονή",
  msds: "Επικίνδυνο (UN)",
  not_regulated: "Όχι επικίνδυνο",
  not_found: "Δεν βρέθηκε MSDS",
  confirmed: "Επιβεβαιωμένο",
};
const PGS = ["", "I", "II", "III"];
// βότανα: κωδικοί 24-* ή περιγραφή «… CUT / WHOLE / LEAVES / FLOWER / ROOT / HERB …» (όχι εκχυλίσματα / έλαια)
const HERB_RE = /\b(CUT|WHOLE|LEAVES|LEAF|FLOWERS?|BLOSSOMS?|ROOTS?|HERB|HERBAL TEA|BARK|SEEDS?|PETALS?|STEMS?|PEELS?|BERRIES|FRUITS?)\b/i;
const NOT_HERB_RE = /\b(EXTRACT|OIL|TINCTURE|ESSENCE|GLYCOLIC)\b/i;
export const isHerb = (r: { item: string; description: string }) =>
  r.item.startsWith("24-") || (HERB_RE.test(r.description) && !NOT_HERB_RE.test(r.description));
const LS = "adr.v1";

export default function AdrBoard({ userEmail }: { userEmail: string | null }) {
  const [rows, setRows] = useState<AdrRow[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [status, setStatus] = useState<"" | Status>("");
  const [onlyUn, setOnlyUn] = useState(false);
  const [noHerbs, setNoHerbs] = useState(true);
  const [edit, setEdit] = useState<AdrRow | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [catQ, setCatQ] = useState("");
  const [catRes, setCatRes] = useState<CatRow[] | null>(null);

  async function searchCat(term: string) {
    const t = term.trim();
    if (t.length < 2) {
      setCatRes(null);
      return;
    }
    const sb = createClient();
    // όλες οι λέξεις να υπάρχουν στο όνομα (π.χ. «zinc ox») ή ταίριασμα CAS
    let qb = sb.from("msds_catalog").select("key,name,cas,urls,un,adr_class,pg,shipping_name,regulated,section14").limit(25);
    if (/^\d+-\d+-\d$/.test(t)) qb = qb.eq("cas", t);
    else for (const w of t.split(/\s+/).filter(Boolean)) qb = qb.ilike("name", `%${w}%`);
    const { data } = await qb.order("name");
    setCatRes((data ?? []) as CatRow[]);
  }
  function pickCat(c: CatRow) {
    if (!edit) return;
    setEdit({
      ...edit,
      msds_key: c.key,
      msds_name: c.name,
      msds_cas: c.cas,
      msds_url: c.urls?.GB ?? c.urls?.USA ?? c.urls?.GR ?? null,
      msds_url_gr: c.urls?.GR ?? null,
      un: c.un,
      adr_class: c.adr_class,
      pg: c.pg,
      shipping_name: c.shipping_name,
      section14: c.section14,
      status: c.un ? "msds" : c.regulated === false ? "not_regulated" : "pending",
      match: "manual",
      match_score: null,
    });
    setCatRes(null);
    setCatQ("");
  }

  async function load() {
    const sb = createClient();
    const all: AdrRow[] = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from("adr_materials").select("*").order("item").range(from, from + 999);
      if (error) {
        setErr(error.message);
        return;
      }
      all.push(...((data ?? []) as AdrRow[]));
      if (!data || data.length < 1000) break;
    }
    setRows(all);
  }
  useEffect(() => {
    try {
      const j = JSON.parse(localStorage.getItem(LS) ?? "null");
      if (j) {
        setStatus(j.status ?? "");
        setOnlyUn(!!j.onlyUn);
        if (typeof j.noHerbs === "boolean") setNoHerbs(j.noHerbs);
      }
    } catch {
      /* τίποτα */
    }
    load();
  }, []);
  // όσο υπάρχουν πρώτες ύλες σε αναμονή (διαβάζονται τα MSDS), ανανέωση κάθε 20″
  const pendingN = rows?.filter((r) => r.status === "pending").length ?? 0;
  useEffect(() => {
    if (!pendingN) return;
    const t = setInterval(load, 20000);
    return () => clearInterval(t);
  }, [pendingN]);
  useEffect(() => {
    try {
      localStorage.setItem(LS, JSON.stringify({ status, onlyUn, noHerbs }));
    } catch {
      /* τίποτα */
    }
  }, [status, onlyUn, noHerbs]);
  // βάση: χωρίς βότανα (εκτός αν έχουν UN = επικίνδυνα)
  const base = useMemo(() => (rows ?? []).filter((r) => !noHerbs || !!r.un || !isHerb(r)), [rows, noHerbs]);
  const herbsHidden = (rows?.length ?? 0) - base.length;

  const shown = useMemo(() => {
    if (!rows) return [];
    const t = q.trim().toLowerCase();
    return base.filter(
      (r) =>
        (!status || r.status === status) &&
        (!onlyUn || !!r.un) &&
        (!t ||
          r.item.toLowerCase().includes(t) ||
          r.description.toLowerCase().includes(t) ||
          (r.cas ?? r.msds_cas ?? "").includes(t) ||
          (r.un ?? "").toLowerCase().includes(t) ||
          (r.msds_name ?? "").toLowerCase().includes(t))
    );
  }, [rows, base, q, status, onlyUn]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: base.length, un: 0 };
    for (const r of base) {
      c[r.status] = (c[r.status] ?? 0) + 1;
      if (r.un) c.un++;
    }
    return c;
  }, [base]);

  async function save() {
    if (!edit) return;
    setSaving(true);
    const sb = createClient();
    const un = edit.un?.trim().toUpperCase().replace(/^(\d{4})$/, "UN$1") || null;
    const row = {
      un,
      adr_class: edit.adr_class?.trim() || null,
      pg: edit.pg || null,
      shipping_name: edit.shipping_name?.trim() || null,
      msds_url: edit.msds_url?.trim() || null,
      msds_url_gr: edit.msds_url_gr ?? null,
      msds_key: edit.msds_key ?? null,
      msds_name: edit.msds_name ?? null,
      msds_cas: edit.msds_cas ?? null,
      section14: edit.section14 ?? null,
      match_score: edit.match_score ?? null,
      notes: edit.notes?.trim() || null,
      status: edit.status,
      // κάθε χειροκίνητη αποθήκευση «κλειδώνει» τη γραμμή: η αυτόματη φόρτωση δεν την ξαναγράφει
      match: "manual",
      updated_by: userEmail,
      updated_at: new Date().toISOString(),
    };
    const { error } = await sb.from("adr_materials").update(row).eq("item", edit.item);
    setSaving(false);
    if (error) {
      setErr(error.message);
      return;
    }
    setRows((cur) => (cur ?? []).map((r) => (r.item === edit.item ? { ...r, ...row } : r)));
    setEdit(null);
  }

  // γρήγορη αλλαγή κατάστασης από τη λίστα, χωρίς άνοιγμα της καρτέλας
  async function quickStatus(r: AdrRow, st: Status) {
    if (st === r.status) return;
    const row = { status: st, match: "manual", updated_by: userEmail, updated_at: new Date().toISOString() };
    const prev = r;
    setRows((cur) => (cur ?? []).map((x) => (x.item === r.item ? { ...x, ...row } : x)));
    const { error } = await createClient().from("adr_materials").update(row).eq("item", r.item);
    if (error) {
      setErr(error.message);
      setRows((cur) => (cur ?? []).map((x) => (x.item === r.item ? prev : x)));
    }
  }

  async function exportXlsx() {
    const XLSX = await import("xlsx");
    const data = shown.map((r) => ({
      Κωδικός: r.item,
      Περιγραφή: r.description,
      CAS: r.cas ?? r.msds_cas ?? "",
      UN: r.un ?? "",
      Κλάση: r.adr_class ?? "",
      PG: r.pg ?? "",
      "Ονομασία αποστολής": r.shipping_name ?? "",
      Κατάσταση: STATUS_TXT[r.status],
      "MSDS (fagron.com)": r.msds_name ?? "",
      "MSDS PDF": r.msds_url ?? "",
      Σημείωση: r.notes ?? "",
    }));
    const ws = XLSX.utils.json_to_sheet(data);
    ws["!cols"] = [12, 40, 12, 9, 7, 6, 40, 20, 34, 60, 30].map((w) => ({ wch: w }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "ADR");
    XLSX.writeFile(wb, `adr-protes-yles-${new Date().toISOString().slice(0, 10)}.xlsx`);
  }

  if (err) return <p className="rp-notice error">{err}</p>;
  if (!rows) return <p className="rp-hint">Φόρτωση…</p>;
  if (!rows.length)
    return <p className="rp-notice">Δεν έχουν φορτωθεί ακόμα πρώτες ύλες. Τα στοιχεία έρχονται από το Atlantis και τα MSDS της fagron.com.</p>;

  const done = (counts.msds ?? 0) + (counts.not_regulated ?? 0) + (counts.confirmed ?? 0);
  const matched = done + (counts.pending ?? 0);
  const pct = (n: number) => `${((n / Math.max(1, counts.all)) * 100).toFixed(1)}%`;
  return (
    <>
      <div className="adr-progress" title="Πρόοδος ανάγνωσης MSDS">
        <div className="adr-progress-bar">
          <span className="ok" style={{ width: pct(done) }} />
          <span className="pend" style={{ width: pct(counts.pending ?? 0) }} />
          <span className="nf" style={{ width: pct(counts.not_found ?? 0) }} />
        </div>
        <div className="adr-progress-txt">
          <b>
            Διαβάστηκαν {done} / {matched} MSDS ({Math.round((done / Math.max(1, matched)) * 100)}%)
          </b>
          <span className="dim">
            {" "}
            · {counts.all} πρώτες ύλες · {matched} με MSDS στη fagron.com · {counts.not_found ?? 0} χωρίς
            {pendingN > 0 && " · ανανεώνεται αυτόματα"}
          </span>
        </div>
      </div>
      <div className="adr-kpis">
        <button type="button" className={`adr-kpi ${!status && !onlyUn ? "on" : ""}`} onClick={() => { setStatus(""); setOnlyUn(false); }}>
          <b>{counts.all}</b>
          <span>Πρώτες ύλες</span>
        </button>
        <button type="button" className={`adr-kpi warn ${onlyUn ? "on" : ""}`} onClick={() => { setOnlyUn(!onlyUn); setStatus(""); }}>
          <b>{counts.un}</b>
          <span>Με UN (επικίνδυνα)</span>
        </button>
        {(["not_regulated", "msds", "confirmed", "not_found", "pending"] as Status[]).map((s) => (
          <button key={s} type="button" className={`adr-kpi ${status === s ? "on" : ""}`} onClick={() => { setStatus(status === s ? "" : s); setOnlyUn(false); }}>
            <b>{counts[s] ?? 0}</b>
            <span>{STATUS_TXT[s]}</span>
          </button>
        ))}
      </div>
      <div className="st-filters">
        <label className="field grow">
          Αναζήτηση
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="κωδικός, περιγραφή, CAS, UN…" />
        </label>
        <label className="field">
          Κατάσταση
          <select value={status} onChange={(e) => setStatus(e.target.value as Status | "")}>
            <option value="">Όλες</option>
            {(Object.keys(STATUS_TXT) as Status[]).map((s) => (
              <option key={s} value={s}>
                {STATUS_TXT[s]}
              </option>
            ))}
          </select>
        </label>
        <label className="st-check">
          <input type="checkbox" checked={onlyUn} onChange={(e) => setOnlyUn(e.target.checked)} /> Μόνο με UN
        </label>
        <label className="st-check" title="Κωδικοί 24-* και βότανα (CUT / WHOLE / LEAVES / FLOWERS / ROOT…). Όσα έχουν UN εμφανίζονται πάντα.">
          <input type="checkbox" checked={noHerbs} onChange={(e) => setNoHerbs(e.target.checked)} /> Χωρίς βότανα{noHerbs && herbsHidden > 0 ? ` (−${herbsHidden})` : ""}
        </label>
        <button type="button" className="btn ghost" onClick={exportXlsx}>
          Excel ({shown.length})
        </button>
      </div>

      <div className="st-tablewrap">
        <table className="st-table adr-table">
          <thead>
            <tr>
              <th>Κωδικός</th>
              <th>Περιγραφή</th>
              <th>CAS</th>
              <th>UN</th>
              <th>Κλάση</th>
              <th>PG</th>
              <th>Ονομασία αποστολής</th>
              <th>Κατάσταση</th>
              <th>MSDS</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.slice(0, 1500).map((r) => (
              <Fragment key={r.item}>
                <tr className={r.un ? "adr-dg" : undefined}>
                  <td className="mono">
                    <b>{r.item}</b>
                  </td>
                  <td>
                    {r.description}
                    {r.notes && <div className="dim">{r.notes}</div>}
                  </td>
                  <td className="mono">{r.cas ?? r.msds_cas ?? ""}</td>
                  <td className="mono">
                    <b>{r.un ?? ""}</b>
                  </td>
                  <td className="mono">{r.adr_class ?? ""}</td>
                  <td className="mono">{r.pg ?? ""}</td>
                  <td className="adr-name">{r.shipping_name ?? ""}</td>
                  <td>
                    <select
                      className={`adr-st adr-stsel ${r.status}`}
                      value={r.status}
                      onChange={(e) => quickStatus(r, e.target.value as Status)}
                      title="Αλλαγή κατάστασης"
                    >
                      {(Object.keys(STATUS_TXT) as Status[]).map((s) => (
                        <option key={s} value={s}>
                          {STATUS_TXT[s]}
                        </option>
                      ))}
                    </select>
                    {r.match && r.match !== "manual" && r.status !== "confirmed" && (
                      <div className="dim" title={r.msds_name ?? ""}>
                        {r.match === "atlantis"
                          ? "πηγή: Atlantis (παρτίδα)"
                          : r.match === "via60"
                            ? "πηγή: κωδικός 60 (παρτίδα)"
                            : r.match === "pubchem"
                              ? "πηγή: PubChem"
                              : r.match === "cas"
                                ? "αντιστοίχιση CAS"
                                : `MSDS fagron · ταίριασμα ${Math.round((r.match_score ?? 0) * 100)}%`}
                      </div>
                    )}
                  </td>
                  <td>
                    {r.msds_url && (
                      <a href={r.msds_url} target="_blank" rel="noreferrer" title={r.msds_name ?? ""}>
                        {r.msds_url.includes("pubchem") ? "PubChem" : "GB"}
                      </a>
                    )}
                    {r.msds_url_gr && (
                      <>
                        {" · "}
                        <a href={r.msds_url_gr} target="_blank" rel="noreferrer">
                          GR
                        </a>
                      </>
                    )}
                    {r.section14 && (
                      <button type="button" className="btn ghost sm" onClick={() => setOpen(open === r.item ? null : r.item)} title="Ενότητα 14 του MSDS">
                        §14
                      </button>
                    )}
                  </td>
                  <td>
                    <button type="button" className="btn ghost sm" onClick={() => { setEdit({ ...r }); setCatQ(""); setCatRes(null); }}>
                      ✎
                    </button>
                  </td>
                </tr>
                {open === r.item && (
                  <tr className="adr-s14">
                    <td colSpan={10}>
                      <pre>{r.section14}</pre>
                    </td>
                  </tr>
                )}
              </Fragment>
            ))}
          </tbody>
        </table>
        {shown.length > 1500 && <p className="rp-hint">Εμφανίζονται οι πρώτες 1.500 από {shown.length} — στενέψτε την αναζήτηση.</p>}
      </div>

      {edit && (
        <div className="adr-back" onClick={() => setEdit(null)}>
          <div className="adr-modal" onClick={(e) => e.stopPropagation()}>
            <h2>
              <span className="mono">{edit.item}</span> · {edit.description}
            </h2>
            <div className="adr-cat">
              <label className="field">
                Ταίριασμα με MSDS της fagron.com {edit.msds_name && <span className="dim">· τώρα: {edit.msds_name}</span>}
                <input
                  value={catQ}
                  onChange={(e) => {
                    setCatQ(e.target.value);
                    searchCat(e.target.value);
                  }}
                  placeholder="π.χ. zinc ox, ethanol, 64-17-5…"
                />
              </label>
              {catRes && (
                <div className="adr-catres">
                  {catRes.length === 0 && <div className="dim">Κανένα αποτέλεσμα</div>}
                  {catRes.map((c) => (
                    <button type="button" key={c.key} onClick={() => pickCat(c)}>
                      <b>{c.name}</b> <span className="dim mono">{c.cas ?? ""}</span>
                      <span className="adr-catun">{c.un ? `${c.un} · ${c.adr_class ?? ""}${c.pg ? ` · PG ${c.pg}` : ""}` : c.regulated === false ? "όχι επικίνδυνο" : "—"}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="adr-grid">
              <label className="field">
                UN
                <input value={edit.un ?? ""} onChange={(e) => setEdit({ ...edit, un: e.target.value })} placeholder="π.χ. UN1170 (κενό = όχι επικίνδυνο)" />
              </label>
              <label className="field">
                Κλάση
                <input value={edit.adr_class ?? ""} onChange={(e) => setEdit({ ...edit, adr_class: e.target.value })} placeholder="π.χ. 3, 8, 6.1" />
              </label>
              <label className="field">
                PG
                <select value={edit.pg ?? ""} onChange={(e) => setEdit({ ...edit, pg: e.target.value || null })}>
                  {PGS.map((p) => (
                    <option key={p} value={p}>
                      {p || "—"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Κατάσταση
                <select value={edit.status} onChange={(e) => setEdit({ ...edit, status: e.target.value as Status })}>
                  {(Object.keys(STATUS_TXT) as Status[]).map((s) => (
                    <option key={s} value={s}>
                      {STATUS_TXT[s]}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="field">
              Ονομασία αποστολής
              <input value={edit.shipping_name ?? ""} onChange={(e) => setEdit({ ...edit, shipping_name: e.target.value })} />
            </label>
            <label className="field">
              MSDS PDF (σύνδεσμος)
              <input value={edit.msds_url ?? ""} onChange={(e) => setEdit({ ...edit, msds_url: e.target.value })} />
            </label>
            <label className="field">
              Σημείωση
              <input value={edit.notes ?? ""} onChange={(e) => setEdit({ ...edit, notes: e.target.value })} />
            </label>
            {edit.section14 && <pre className="adr-s14pre">{edit.section14}</pre>}
            <div className="lb-actions">
              <button type="button" className="btn ghost" onClick={() => setEdit(null)}>
                Άκυρο
              </button>
              <button type="button" className="btn primary" disabled={saving} onClick={save}>
                {saving ? "…" : "Αποθήκευση"}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
