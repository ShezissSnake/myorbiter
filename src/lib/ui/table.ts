import type { Snippet } from "svelte";

// Building a number formatter is slow (toLocaleString makes a new one each call): keep one per precision.
const formats = new Map<number, Intl.NumberFormat>();
export function numberFormat(digits: number): Intl.NumberFormat {
  let f = formats.get(digits);
  if (!f) formats.set(digits, (f = new Intl.NumberFormat("en", { maximumFractionDigits: digits })));
  return f;
}

export interface Column<T> {
  key: string;
  label: string;
  value: (r: T) => string | number | null;
  /** Sort by this instead of `value` (e.g. a tier rank). */
  sortValue?: (r: T) => string | number | null;
  cell?: Snippet<[T]>;
  align?: "left" | "right" | "center";
  /** A width: in a `fixed` table every column has one, in percent of the table (`"12%"`; see `fixedScale`). */
  width?: string;
  title?: string;
  sortable?: boolean;
  defaultDesc?: boolean;
  muted?: boolean;
  /** Less important: hidden when the window is narrow. */
  minor?: boolean;
  /** Hidden too when there's very little room (half a small screen), so the rest fit. */
  spare?: boolean;
}

/**
 * What a `fixed` table's percent widths are multiplied by while its minor columns show: the
 * non-minor columns' widths add up to the whole table, so the minor ones' are taken out of them.
 */
export function fixedScale(columns: { width?: string; minor?: boolean }[]): number {
  const pct = (c: { width?: string }) => parseFloat(c.width ?? "") || 0;
  const minor = columns.filter((c) => c.minor).reduce((n, c) => n + pct(c), 0);
  const rest = columns.filter((c) => !c.minor).reduce((n, c) => n + pct(c), 0);
  return rest > 0 ? Math.max(0.3, (rest - minor) / rest) : 1;
}

/**
 * Sold a day, to a tenth: something that sells under a tenth a day reads "<0.1", never 0; none
 * lately (null) stays blank. Text then, so a column showing it sorts by the number itself.
 */
export const soldPerDay = (t: number | null | undefined): number | string | null =>
  t == null ? null : t > 0 && t < 0.05 ? "<0.1" : Math.round(t * 10) / 10;

export const plat = (n: number | null | undefined) => (n == null ? null : `${Math.round(n * 10) / 10}p`);
export const num = (n: number | null | undefined, digits = 0) =>
  n == null ? null : numberFormat(digits).format(n);

export function matches(query: string, ...fields: (string | null | undefined)[]) {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const hay = fields.filter(Boolean).join(" ").toLowerCase();
  return q.split(/\s+/).every((w) => hay.includes(w));
}

const squash = (s: string) => s.trim().toLowerCase().replace(/\s+/g, " ");

/** The lower-cased names in a list, for `namesHolding` to tell a whole item name from a few words. */
export const nameSet = (names: Iterable<string | null | undefined>): Set<string> => {
  const out = new Set<string>();
  for (const n of names) if (n) out.add(squash(n));
  return out;
};

/**
 * The names a search finds in a list of names (a relic's name and its rewards, a set's missing
 * parts): the ones holding every typed word, all in that one name. Words never add up across
 * names, so "banshee prime chassis blueprint" doesn't find a relic with a Banshee part and an Ash
 * chassis. When the text is a whole name in `known`, only that exact name counts, not the longer
 * ones containing its words ("Banshee Prime Blueprint", not "Banshee Prime Chassis Blueprint").
 * Nothing typed finds nothing here: the caller shows everything then.
 */
export function namesHolding(query: string, names: (string | null | undefined)[], known?: ReadonlySet<string>): string[] {
  const q = squash(query);
  if (!q) return [];
  const words = q.split(" ");
  const exact = known?.has(q) ?? false;
  return names.filter((n): n is string => {
    if (!n) return false;
    const low = squash(n);
    return exact ? low === q : words.every((w) => low.includes(w));
  });
}

/** A row matches when nothing is typed, or one of its names holds the typed text (`namesHolding`). */
export const matchesNames = (query: string, names: (string | null | undefined)[], known?: ReadonlySet<string>) =>
  !query.trim() || namesHolding(query, names, known).length > 0;

/** The colour a relic's era is drawn in ("Axi A1", "Lith C13 Radiant", a fissure's "Omnia"...), for its artwork's frame and its wash (app.css, .era-wash). */
export function eraTint(relic: string): string | null {
  const era = relic.split(" ")[0]?.toLowerCase();
  return era && ["lith", "meso", "neo", "axi", "requiem", "omnia"].includes(era) ? `var(--era-${era})` : null;
}

/**
 * Text in the order `localeCompare` gives it, except that a run of digits counts as a number, as
 * the game counts relics: Axi A1, A2, A10. Made once: a collator per comparison is slow on a long list.
 */
const textOrder = new Intl.Collator(undefined, { numeric: true });

/** Rows in a column's order; blanks always last. Shared by tables and card grids. */
export function sortRows<T>(rows: T[], columns: Column<T>[], sort: { key: string; desc: boolean }): T[] {
  const col = columns.find((c) => c.key === sort.key) ?? columns[0];
  const get = col.sortValue ?? col.value;
  const dir = sort.desc ? -1 : 1;
  return [...rows].sort((a, b) => {
    const va = get(a);
    const vb = get(b);
    if (va == null && vb == null) return 0;
    if (va == null) return 1;
    if (vb == null) return -1;
    if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
    return textOrder.compare(String(va), String(vb)) * dir;
  });
}
