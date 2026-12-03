// Διαδρομή συλλογής (picker) από τους κωδικούς θέσης του WMS: «χώρος.διάδρομος.ραφιέρα.επίπεδο[.θέση]»
// π.χ. 14.03.02.04 ή 14.08.09.05.02. Σειρά επίσκεψης:
//  1. κεντρική αποθήκη πριν την εξωτερική (80, 90, 99, 100+)
//  2. χώρος, μετά διάδρομος (αύξουσα)
//  3. μέσα στον διάδρομο «φιδωτά» (S): στον 1ο, 3ο, 5ο… διάδρομο που επισκέπτεται ο picker οι ραφιέρες
//     πάνε αύξουσα, στον 2ο, 4ο… φθίνουσα — βγαίνει από την άκρη που μπήκε στον επόμενο, χωρίς να γυρίζει πίσω
//  4. στην ίδια ραφιέρα: επίπεδο (χαμηλά πρώτα), μετά θέση
// Θέσεις που δεν είναι αριθμητικές (π.χ. G22) μπαίνουν στο τέλος της κεντρικής, με αλφαβητική σειρά.
// Χωρίς React — χρησιμοποιείται από τις οθόνες και τα PDF.
import { siteOf } from "./site.ts";

type Parsed = { site: number; room: number; aisle: number; rack: number; level: number; slot: number; raw: string; numeric: boolean };

function parse(pos: string): Parsed {
  const raw = pos.trim();
  const seg = raw.split(".");
  const nums = seg.map((s) => (/^\d+$/.test(s) ? Number(s) : NaN));
  const numeric = nums.length >= 2 && nums.every((n) => !isNaN(n));
  const site = siteOf(raw) === "external" ? 1 : 0;
  if (!numeric) return { site, room: Infinity, aisle: 0, rack: 0, level: 0, slot: 0, raw, numeric };
  const [room, aisle = 0, rack = 0, level = 0, slot = 0] = nums;
  return { site, room, aisle, rack, level, slot, raw, numeric };
}

const aisleKey = (p: Parsed) => (p.numeric ? `${p.site}|${p.room}|${p.aisle}` : `${p.site}|~`);

/**
 * Συγκριτής θέσεων για μια συγκεκριμένη συλλογή: η κατεύθυνση κάθε διαδρόμου εξαρτάται από το
 * ποιοι διάδρομοι υπάρχουν στη λίστα, γι' αυτό φτιάχνεται από όλες τις θέσεις της.
 * Κενή θέση = στο τέλος.
 */
export function routeComparator(positions: (string | null | undefined)[]) {
  const cache = new Map<string, Parsed>();
  const get = (p: string) => {
    let v = cache.get(p);
    if (!v) cache.set(p, (v = parse(p)));
    return v;
  };
  // διάδρομοι με τη σειρά επίσκεψης -> 0,1,2… (ζυγός = αύξουσα, μονός = φθίνουσα)
  const aisles = [...new Map(positions.filter((p): p is string => !!p && !!p.trim()).map((p) => [aisleKey(get(p)), get(p)])).values()].sort(
    (a, b) => a.site - b.site || a.room - b.room || a.aisle - b.aisle
  );
  const turn = new Map(aisles.map((a, i) => [aisleKey(a), i]));
  return (x: string | null | undefined, y: string | null | undefined): number => {
    const ex = !x || !x.trim();
    const ey = !y || !y.trim();
    if (ex || ey) return Number(ex) - Number(ey);
    const a = get(x as string);
    const b = get(y as string);
    const ta = turn.get(aisleKey(a)) ?? 0;
    const tb = turn.get(aisleKey(b)) ?? 0;
    if (a.site !== b.site) return a.site - b.site;
    if (ta !== tb) return ta - tb;
    if (!a.numeric || !b.numeric) return a.raw.localeCompare(b.raw, "el", { numeric: true });
    const dir = ta % 2 === 0 ? 1 : -1;
    return dir * (a.rack - b.rack) || a.level - b.level || a.slot - b.slot || a.raw.localeCompare(b.raw);
  };
}

/** Ταξινόμηση γραμμών με τη διαδρομή του picker (σταθερή: ίσες θέσεις κρατούν τη σειρά τους). */
export function routeSort<T>(items: T[], pos: (t: T) => string | null | undefined): T[] {
  const cmp = routeComparator(items.map(pos));
  return items
    .map((t, i) => ({ t, i }))
    .sort((a, b) => cmp(pos(a.t), pos(b.t)) || a.i - b.i)
    .map((x) => x.t);
}

/**
 * Γραμμές με πολλές θέσεις (π.χ. μια γραμμή λίστας που μαζεύεται από δύο θέσεις): η γραμμή
 * μπαίνει εκεί που βρίσκεται η πρώτη της στάση στη διαδρομή. Γραμμές χωρίς θέση στο τέλος.
 */
export function routeSortMulti<T>(items: T[], positions: (t: T) => (string | null | undefined)[]): T[] {
  const all = items.flatMap(positions);
  const cmp = routeComparator(all);
  const first = items.map((t) => {
    const ps = positions(t).filter((p): p is string => !!p && !!p.trim());
    return ps.length ? ps.sort(cmp)[0] : null;
  });
  return items
    .map((t, i) => ({ t, i, p: first[i] }))
    .sort((a, b) => cmp(a.p, b.p) || a.i - b.i)
    .map((x) => x.t);
}
