"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createClient } from "@/lib/supabase/client";

export type PickCustomer = { key: string; name: string; code: string; lines: number; diff: number };
export type CustGroup = { id: string; name: string; members: { code: string; name: string }[] };

/** κλειδί πελάτη: κωδικός αν υπάρχει, αλλιώς όνομα */
export const custKey = (code: string, name: string) => (code ? `c:${code}` : `n:${name}`);

/**
 * Λίστα πελατών με checkbox, αναζήτηση και ομάδες (κοινές για όλους, πίνακας oo_customer_groups).
 * Κενή επιλογή = όλοι οι πελάτες.
 */
export default function CustomerPicker({
  customers,
  selected,
  onChange,
  userEmail,
}: {
  customers: PickCustomer[];
  selected: Set<string>;
  onChange: (s: Set<string>) => void;
  userEmail: string | null;
}) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [groups, setGroups] = useState<CustGroup[]>([]);
  const [group, setGroup] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const box = useRef<HTMLDivElement>(null);

  async function loadGroups() {
    const { data } = await createClient().from("oo_customer_groups").select("id, name, members").order("name");
    setGroups((data as CustGroup[]) ?? []);
  }
  useEffect(() => {
    loadGroups();
  }, []);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const t = q.trim().toLowerCase();
  const list = useMemo(
    () =>
      customers
        .filter((c) => !t || c.name.toLowerCase().includes(t) || c.code.toLowerCase().startsWith(t))
        .sort((a, b) => Number(selected.has(b.key)) - Number(selected.has(a.key)) || a.name.localeCompare(b.name, "el")),
    [customers, t, selected]
  );

  const toggle = (k: string) => {
    const n = new Set(selected);
    if (n.has(k)) n.delete(k);
    else n.add(k);
    setGroup("");
    onChange(n);
  };
  const applyGroup = (id: string) => {
    setGroup(id);
    const g = groups.find((x) => x.id === id);
    if (!g) return;
    onChange(new Set(g.members.map((m) => custKey(m.code, m.name))));
  };
  async function saveGroup() {
    if (!selected.size) return setMsg("Τσέκαρε πρώτα πελάτες.");
    const cur = groups.find((g) => g.id === group);
    const name = window.prompt("Όνομα ομάδας πελατών:", cur?.name ?? "");
    if (!name?.trim()) return;
    const members = customers.filter((c) => selected.has(c.key)).map((c) => ({ code: c.code, name: c.name }));
    // όσοι επιλεγμένοι δεν φαίνονται τώρα (π.χ. χωρίς ανοιχτές γραμμές) μένουν στην ομάδα
    const known = new Set(members.map((m) => custKey(m.code, m.name)));
    for (const m of cur?.members ?? []) if (selected.has(custKey(m.code, m.name)) && !known.has(custKey(m.code, m.name))) members.push(m);
    const sb = createClient();
    const same = groups.find((g) => g.name.toLowerCase() === name.trim().toLowerCase());
    const res = same
      ? await sb.from("oo_customer_groups").update({ members, updated_at: new Date().toISOString() }).eq("id", same.id).select("id").single()
      : await sb.from("oo_customer_groups").insert({ name: name.trim(), members, created_by: userEmail }).select("id").single();
    if (res.error) return setMsg(res.error.message);
    await loadGroups();
    setGroup((res.data as { id: string }).id);
    setMsg(`Η ομάδα «${name.trim()}» αποθηκεύτηκε (${members.length} πελάτες).`);
  }
  async function deleteGroup() {
    const g = groups.find((x) => x.id === group);
    if (!g || !window.confirm(`Διαγραφή της ομάδας «${g.name}»; (οι πελάτες δεν επηρεάζονται)`)) return;
    const { error } = await createClient().from("oo_customer_groups").delete().eq("id", g.id);
    if (error) return setMsg(error.message);
    setGroup("");
    await loadGroups();
  }

  const label = !selected.size ? "Όλοι" : selected.size === 1 ? (customers.find((c) => selected.has(c.key))?.name ?? "1 πελάτης") : `${selected.size} πελάτες`;
  const gName = groups.find((g) => g.id === group)?.name;

  return (
    <div className="field oo-pick" ref={box}>
      Πελάτες
      <button type="button" className={`oo-pick-btn ${selected.size ? "on" : ""}`} onClick={() => setOpen(!open)}>
        <span>{gName ? `${gName} · ${label}` : label}</span>
        <span className="dim">▾</span>
      </button>
      {open && (
        <div className="oo-pick-panel">
          <div className="oo-pick-groups">
            <select value={group} onChange={(e) => applyGroup(e.target.value)}>
              <option value="">— ομάδα πελατών —</option>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.members.length})
                </option>
              ))}
            </select>
            <button type="button" className="btn ghost sm" onClick={saveGroup} title="Αποθήκευση των τσεκαρισμένων ως ομάδα (ή ενημέρωση ομάδας με ίδιο όνομα)">
              Αποθήκευση ομάδας
            </button>
            {group && (
              <button type="button" className="btn ghost sm" onClick={deleteGroup} title="Διαγραφή ομάδας">
                ✕
              </button>
            )}
          </div>
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="αναζήτηση: όνομα ή κωδικός" />
          <div className="oo-pick-acts">
            <button type="button" className="btn ghost sm" onClick={() => onChange(new Set([...selected, ...list.map((c) => c.key)]))}>
              Τσεκ σε όσους φαίνονται ({list.length})
            </button>
            <button
              type="button"
              className="btn ghost sm"
              onClick={() => {
                setGroup("");
                onChange(new Set());
              }}
            >
              Κανένας (= όλοι)
            </button>
          </div>
          {msg && <p className="dim oo-pick-msg">{msg}</p>}
          <ul className="oo-pick-list">
            {list.map((c) => (
              <li key={c.key}>
                <label>
                  <input type="checkbox" checked={selected.has(c.key)} onChange={() => toggle(c.key)} />
                  <span className="oo-pick-name">{c.name}</span>
                  <span className="dim">
                    {c.code ? `${c.code} · ` : ""}
                    {c.lines}
                    {c.diff ? <b className="oo-pick-diff"> · {c.diff} διαφ.</b> : null}
                  </span>
                </label>
              </li>
            ))}
            {!list.length && <li className="dim">Κανένας πελάτης.</li>}
          </ul>
        </div>
      )}
    </div>
  );
}
