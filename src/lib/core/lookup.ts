// Find anything (Ctrl+K): what matches the text typed, best first. A name that starts with it,
// then one with a word that does, then one that holds it anywhere; shorter names first in each.
// The pages that match are a list of their own, shown after the items (ui/Lookup.svelte). With no
// match at all, the closest name (closestHit) is offered instead.
import type { Model } from "./model";
import type { SpareRow } from "./spares";
import { splitRelicName } from "./model";
import { arcaneRowByPath, inventoryRows, modRows, type InventoryItem } from "./views";

/** The text typed as it's matched: a run of spaces counts as one, as in the list filters. */
const asked = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();

/** How well a name matches: 0 starts with it, 1 a word of it does, 2 holds it anywhere, 3 doesn't. */
function rank(name: string, q: string): number {
  const l = name.toLowerCase();
  if (l.startsWith(q)) return 0;
  if (l.split(/\s+/).some((w) => w.startsWith(q))) return 1;
  return l.includes(q) ? 2 : 3;
}

export function lookupHits<T extends { name: string }>(all: readonly T[], text: string, max = 12): T[] {
  const q = asked(text);
  if (!q) return [];
  return all
    .map((h) => ({ h, r: rank(h.name, q) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || a.h.name.length - b.h.name.length || a.h.name.localeCompare(b.h.name))
    .slice(0, max)
    .map((x) => x.h);
}

/** Whether `q` is in `line` from the start of a word. */
function atWord(line: string, q: string): boolean {
  const l = line.toLowerCase();
  for (let i = l.indexOf(q); i >= 0; i = l.indexOf(q, i + 1)) if (i === 0 || !/[\p{L}\p{N}]/u.test(l[i - 1])) return true;
  return false;
}

/**
 * The pages the text typed matches, best first: by name, ranked as the items are, then by the words
 * of their line (`hint`: what the page is for), in the order given. One letter goes by names only:
 * nearly every line has a word that starts with it.
 */
export function pageHits<T extends { name: string; hint: string }>(pages: readonly T[], text: string): T[] {
  const q = asked(text);
  const named = lookupHits(pages, text, pages.length);
  if (q.length < 2) return named;
  return [...named, ...pages.filter((p) => !named.includes(p) && atWord(p.hint, q))];
}

/** Something held that search finds on a page: its name there, and what the page is asked for. */
export interface HeldHit {
  key: string;
  name: string;
  /** "Resource you hold". */
  kind: string;
  image: string | null;
  tab: "inventory" | "mods" | "arcanes";
  /** `item`: Inventory's one row; without it, every row of that name. */
  want: { q: string; item?: string };
}

/**
 * What the player holds that no other list of the search has. A mod or arcane is one match, whatever
 * its ranks, and opens its own page when that page lists it under this name; Mods leaves out rivens and a Requiem mod
 * held only as used-up copies, so those open Inventory at their row, as does all the rest:
 * resources, blueprints, imprints, built parts, built modular gear, gear with no mastery, a relic
 * the drop tables don't list. Prime parts and the relics in `relics` (their bases) have a page of
 * their own, and gear in `gear` (paths) its details.
 *
 * `spares`: the spare rows as Inventory reads them, for the names it shows (warframe.market's, where
 * the game's own is an internal one).
 */
export function heldHits(m: Model, spares: readonly SpareRow[], gear: ReadonlySet<string>, relics: ReadonlySet<string>): HeldHit[] {
  const byKey = new Map(spares.map((s) => [s.key, s]));
  const mods = new Map(modRows(m).map((r) => [r.unique, r.name]));
  const arcanes = arcaneRowByPath(m);
  const own = (r: InventoryItem, name: string) => (r.kind === "mod" ? mods.get(r.unique) : arcanes.get(r.unique)?.name) === name;
  const out: HeldHit[] = [];
  const upgrades = new Map<string, HeldHit>();
  for (const r of inventoryRows(m)) {
    if (r.kind === "part" && m.partByName.has(r.name)) continue;
    if (r.kind === "gear" && gear.has(r.unique)) continue;
    if (r.kind === "relic" && relics.has(splitRelicName(r.name)?.base ?? "")) continue;
    const spare = byKey.get(r.key);
    const name = r.builtAs ?? (spare?.heldAs ? spare.name : r.name);
    const kind = r.builtAs ? "Built gear" : (spare?.type ?? r.type);
    const image = m.imageOf(r.name) ?? m.imageOf(name);
    if (r.kind === "mod" || r.kind === "arcane") {
      // A row for each rank there: one match for them all.
      const tab = own(r, name) ? (r.kind === "mod" ? "mods" : "arcanes") : "inventory";
      const key = `${tab}|${r.kind}|${name}`;
      const have = upgrades.get(key);
      if (have) {
        delete have.want.item;
        continue;
      }
      const hit: HeldHit = { key, name, kind: `${kind} you hold`, image, tab, want: tab === "inventory" ? { q: name, item: r.key } : { q: name } };
      upgrades.set(key, hit);
      out.push(hit);
      continue;
    }
    out.push({ key: `held|${r.key}`, name, kind: `${kind} you hold`, image, tab: "inventory", want: { q: name, item: r.key } });
  }
  return out;
}

/**
 * How many letters apart two words are (one left out, added or changed, or two neighbours swapped,
 * is one), or `most` + 1 once it is sure to be over `most`.
 */
function apart(a: string, b: string, most: number): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    let least = i;
    for (let j = 1; j <= b.length; j++) {
      let d = Math.min(last[j] + 1, row[j - 1] + 1, last[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d = Math.min(d, before[j - 2] + 1);
      row.push(d);
      if (d < least) least = d;
    }
    if (least > most) return most + 1;
    before = last;
    last = row;
  }
  return Math.min(last[b.length], most + 1);
}

/** How many letters of a word may be wrong: none under three, then one in three, three at most. */
const slack = (w: string) => (w.length < 3 ? 0 : Math.min(3, Math.floor(w.length / 3)));

/**
 * The one name closest to the text typed, for a search that found nothing: every word typed is close
 * to a word of it (or to a word's beginning), in any order, or the whole is with the spaces left
 * out. Of names as close, the one nearest in length. Null when none is close.
 */
export function closestHit<T extends { name: string }>(all: readonly T[], text: string): T | null {
  const q = asked(text);
  // Names share most of their words ("Prime", "Blueprint"), so each is measured once for a word typed.
  const words = q.split(" ").map((w) => ({ w, most: slack(w), seen: new Map<string, number>() }));
  const joined = q.replaceAll(" ", "");
  if (joined.length < 3) return null;
  const nearest = ({ w, most, seen }: (typeof words)[number], p: string): number => {
    let d = seen.get(p);
    if (d === undefined) {
      d = apart(w, p, most);
      // A word not typed to its end: against as much of the name's.
      if (d && w.length > 3 && p.length > w.length) d = Math.min(d, apart(w, p.slice(0, w.length), most));
      seen.set(p, d);
    }
    return d;
  };
  let best: T | null = null;
  let bestAt = Infinity;
  let bestLength = Infinity;
  for (const h of all) {
    const name = h.name.toLowerCase();
    const parts = name.split(/\s+/);
    let at = 0;
    for (const w of words) {
      let near = w.most + 1;
      for (const p of parts) {
        near = Math.min(near, nearest(w, p));
        if (!near) break;
      }
      at = near > w.most ? Infinity : at + near;
      // Too far off already, whatever the words after it.
      if (at === Infinity || at > bestAt) break;
    }
    if (at) at = Math.min(at, close(joined, name.replaceAll(" ", "")));
    const length = Math.abs(name.length - q.length);
    if (at < bestAt || (at === bestAt && at < Infinity && length < bestLength)) {
      best = h;
      bestAt = at;
      bestLength = length;
    }
  }
  return best;
}
const close = (a: string, b: string) => {
  const d = apart(a, b, slack(a));
  return d > slack(a) ? Infinity : d;
};

/**
 * Whether Ctrl+K may open over what is open: only an item's own panel (Sheet.svelte marks it
 * `data-item`) with nothing in it to fill in. A form in it (a riven's auction), a form over it or
 * any other panel keeps the keyboard, so nothing half filled in is lost.
 */
export const searchOver = (modals: Iterable<Pick<Element, "hasAttribute" | "querySelector">>): boolean =>
  [...modals].every((m) => m.hasAttribute("data-item") && !m.querySelector("input, textarea, select"));
