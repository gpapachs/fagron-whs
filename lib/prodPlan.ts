// Πλάνο παραγωγής (Excel «Production plan») → αντιστοίχιση με γραμμές παραγγελιών (ΠΑΡ/FLO + κωδικός).
import { cleanDoc, type OOCell, type OOFile } from "@/lib/openOrders";

export type PlanRow = {
  prodDate: string;
  doc: string;
  item: string;
  description: string;
  customer: string;
  qty: number | null;
  produced: number | null;
  completed: boolean;
  state: string;
  batch: string;
  release: string;
  comments: string;
  bulk: string;
  /** μορφή «Pending orders» (open orders Excel με πλάνο) */
  kind: "plan" | "pending";
  orderStatus: string;
  priority: string;
  bulkExpected: number | null;
  avail: string;
  qc: string;
};

const norm = (s: unknown) =>
  String(s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
const str = (v: unknown) => {
  if (v == null) return "";
  if (v instanceof Date) return v.toLocaleDateString("el-GR");
  const s = String(v).trim();
  return /^#N\/A$/i.test(s) ? "" : s;
};
const num = (v: unknown) => {
  if (v == null || v === "") return null;
  if (typeof v === "number") return isFinite(v) ? v : null;
  const t = String(v).trim();
  const n = Number(/^\d{1,3}(\.\d{3})+(,\d+)?$/.test(t) ? t.replace(/\./g, "").replace(",", ".") : t.replace(",", "."));
  return isFinite(n) ? n : null;
};

/** φύλλο Excel → { headers, rows } (γραμμή επικεφαλίδων με «Order Invoice» και «Code») */
export function planSheetToFile(aoa: unknown[][]): OOFile {
  const hi = aoa.findIndex(
    (r) =>
      (r.some((v) => norm(v) === "order invoice") && r.some((v) => norm(v) === "code")) ||
      (r.some((v) => norm(v) === "tradecode") && r.some((v) => norm(v) === "item code"))
  );
  if (hi < 0) throw new Error("Δεν βρέθηκε γραμμή επικεφαλίδων («Order Invoice» + «Code» ή «Tradecode» + «Item Code»).");
  const headers = aoa[hi].map((v) => str(v));
  const rows = aoa
    .slice(hi + 1)
    .filter((r) => r.some((v) => v != null && v !== ""))
    .map((r) => headers.map((_, i) => (r[i] instanceof Date ? (r[i] as Date).toLocaleDateString("el-GR") : ((r[i] as OOCell) ?? null))));
  return { headers, rows };
}

export function parsePlan(file: OOFile): PlanRow[] {
  const H = file.headers.map(norm);
  const col = (...ns: string[]) => {
    for (const n of ns) {
      const i = H.findIndex((h) => h === n);
      if (i >= 0) return i;
    }
    return -1;
  };
  const pending = H.includes("tradecode");
  const c = pending
    ? {
        prodDate: col("bulk estimated delivery date", "estimated delivery date"),
        doc: col("tradecode"),
        item: col("item code"),
        description: col("item description"),
        customer: col("customer"),
        qty: col("qty pending"),
        produced: -1,
        completed: -1,
        state: col("order status"),
        batch: -1,
        release: col("estimated delivery date"),
        comments: col("internal comments"),
        bulk: col("bulk code"),
        orderStatus: col("order status"),
        priority: col("priority"),
        bulkExpected: col("bulk expected qty"),
        avail: col("status"),
        qc: col("qc status"),
      }
    : {
        prodDate: col("production date"),
        doc: col("order invoice"),
        item: col("code"),
        description: col("description"),
        customer: col("customer"),
        qty: col("qty for production"),
        produced: col("produced qty"),
        completed: col("completed"),
        state: col("state"),
        batch: col("final batch"),
        release: col("expected release date"),
        comments: col("comments"),
        bulk: col("bulkcode"),
        orderStatus: -1,
        priority: col("high priority release"),
        bulkExpected: -1,
        avail: -1,
        qc: -1,
      };
  if (c.doc < 0 || c.item < 0) throw new Error("Λείπουν οι στήλες «Order Invoice» / «Code».");
  const g = (r: OOCell[], i: number) => (i >= 0 ? r[i] : null);
  return file.rows
    .map((r) => ({
      prodDate: str(g(r, c.prodDate)),
      doc: cleanDoc(str(g(r, c.doc))),
      item: str(g(r, c.item)).toUpperCase(),
      description: str(g(r, c.description)),
      customer: str(g(r, c.customer)),
      qty: num(g(r, c.qty)),
      produced: num(g(r, c.produced)),
      completed: /^(yes|ναι|true|1)$/i.test(str(g(r, c.completed))),
      state: str(g(r, c.state)),
      batch: str(g(r, c.batch)),
      release: str(g(r, c.release)),
      comments: str(g(r, c.comments)),
      bulk: str(g(r, c.bulk)),
      kind: (pending ? "pending" : "plan") as PlanRow["kind"],
      orderStatus: str(g(r, c.orderStatus)).replace(/^-$/, ""),
      priority: str(g(r, c.priority)).replace(/^(false|-)$/i, ""),
      bulkExpected: num(g(r, c.bulkExpected)),
      avail: str(g(r, c.avail)),
      qc: str(g(r, c.qc)).replace(/^-$/, ""),
    }))
    .filter((r) => r.doc && r.item);
}

/** ευρετήριο ΠΑΡ|κωδικός → γραμμές πλάνου */
export function planIndex(rows: PlanRow[]) {
  const m = new Map<string, PlanRow[]>();
  for (const r of rows) {
    const k = `${r.doc}|${r.item}`;
    m.set(k, [...(m.get(k) ?? []), r]);
  }
  return m;
}

export const planSummary = (p: PlanRow[]) =>
  p
    .map((r) =>
      r.kind === "pending"
        ? [`Pending ${r.qty ?? ""}`, r.orderStatus, r.bulk && `bulk ${r.bulk}${r.bulkExpected ? ` (αναμ. ${r.bulkExpected})` : ""}`, r.prodDate && `παράδ. ${r.prodDate}`, r.priority && `prio ${r.priority}`, r.avail, r.comments]
            .filter(Boolean)
            .join(" · ")
        : `${r.prodDate} · ${r.qty ?? ""}${r.produced != null ? ` (παρήχθησαν ${r.produced})` : ""}${r.completed ? " · completed" : ""}${r.batch ? ` · ${r.batch}` : ""}`
    )
    .join(" | ");
