// The mods saved builds use, and which of the copies held each takes: what "What you're missing"
// (missing.ts) counts as in hand and what the keep rule holds back from sale (views.ts, modSpares)
// go by one rule, so a build's card and Sell spares never disagree about a copy.
import { perModel, sameData } from "../memo";
import { baseId, type Model } from "../model";
import type { CatalogItem } from "../types";
import { slotLayout } from "./gear";
import type { Build, BuildMod } from "./types";

/** What of a saved build says which mods it uses, and what to call it: all the model needs of one. */
export type SavedBuild = Pick<Build, "item" | "kind" | "title" | "aura" | "aura2" | "exilus" | "stance" | "mods">;

/**
 * The saved builds as the model takes them (plain copies), `kept` itself while they say the same: a
 * star, a tag or a note on a build changes no model.
 */
export function savedBuilds(kept: readonly SavedBuild[], builds: readonly Build[]): readonly SavedBuild[] {
  const mod = (x: BuildMod | null | undefined): BuildMod | null => (x ? { path: x.path, rank: x.rank ?? null } : null);
  const next = builds
    .map((b): SavedBuild => ({ item: b.item, kind: b.kind, title: b.title, aura: mod(b.aura), aura2: mod(b.aura2), exilus: mod(b.exilus), stance: mod(b.stance), mods: b.mods.map(mod) }))
    .filter((b) => b.aura || b.aura2 || b.exilus || b.stance || b.mods.some(Boolean));
  return sameData(kept, next) ? kept : next;
}

/**
 * The mods in a build's slots. Mods past the item's mod slots, or a second aura on an item with one
 * aura slot, aren't in the build (its reasons say so).
 */
export function modsInBuild(b: Omit<SavedBuild, "title">, item: CatalogItem | undefined): BuildMod[] {
  const layout = slotLayout(b.kind, item);
  return [b.aura, !item || layout.aura2 ? b.aura2 : null, b.stance, ...b.mods.slice(0, layout.mods), b.exilus].filter((x): x is BuildMod => !!x);
}

/**
 * The rank of the copy a build uses where it wants a mod at `rank` (null: max rank): the highest held
 * at or below it. A mod can be ranked up, never down, so with every copy above it there is none
 * (null). At max rank, the best copy.
 */
export function rankFor(held: readonly number[], rank: number | null | undefined, maxRank: number | null | undefined): number | null {
  const can = rank == null || (maxRank != null && rank >= maxRank) ? held : held.filter((r) => r <= rank);
  return can.length ? Math.max(...can) : null;
}

/** A saved build, to name it: its item, and its title when it has one. */
export interface BuildName {
  item: string;
  title?: string;
}
/** Copies of a mod at one rank that saved builds use, and which builds. */
export interface BuildUse {
  rank: number;
  count: number;
  builds: BuildName[];
}

/** The ranks saved builds want of each mod, by its path; a null rank is max rank. */
const wantsByMod = perModel((m: Model): Map<string, Map<number | null, BuildName[]>> => {
  const out = new Map<string, Map<number | null, BuildName[]>>();
  for (const b of m.savedBuilds ?? []) {
    const name: BuildName = { item: m.nameOf(b.item), ...(b.title ? { title: b.title } : {}) };
    for (const x of modsInBuild(b, m.catalogByUnique.get(b.item))) {
      const path = baseId(x.path);
      let ranks = out.get(path);
      if (!ranks) out.set(path, (ranks = new Map()));
      const names = ranks.get(x.rank ?? null) ?? [];
      if (!names.some((n) => n.item === name.item && n.title === name.title)) names.push(name);
      ranks.set(x.rank ?? null, names);
    }
  }
  return out;
}, () => "");

/**
 * The copies of a mod your saved builds use, by rank. One copy serves every build that wants the mod
 * at the same rank, as in the game; each other rank takes a copy of its own, the lowest rank first,
 * so none takes the copy another needs as it is. A copy installed in the game counts like any other.
 */
export function buildUses(m: Model, unique: string, ranks: readonly { rank: number; count: number }[], maxRank: number | null): BuildUse[] {
  const wants = wantsByMod(m).get(unique);
  if (!wants) return [];
  // Max rank asked for by number or left out is one rank.
  const byRank = new Map<number, BuildName[]>();
  for (const [rank, names] of wants) {
    const r = rank == null || (maxRank != null && rank >= maxRank) ? Infinity : rank;
    byRank.set(r, [...(byRank.get(r) ?? []), ...names]);
  }
  const left = new Map(ranks.map((r) => [r.rank, r.count]));
  const out = new Map<number, BuildUse>();
  for (const [want, names] of [...byRank].sort((a, b) => a[0] - b[0])) {
    const held = [...left].flatMap(([r, n]) => (n > 0 ? [r] : []));
    const rank = rankFor(held, want === Infinity ? null : want, maxRank);
    if (rank == null) continue;
    left.set(rank, left.get(rank)! - 1);
    const use = out.get(rank) ?? { rank, count: 0, builds: [] };
    use.count++;
    use.builds.push(...names);
    out.set(rank, use);
  }
  return [...out.values()].sort((a, b) => b.rank - a.rank);
}

/**
 * "your saved build "Steel Path" for Rhino Prime", "your saved builds for Braton and Rhino Prime":
 * the first two and how many more. `titles` off names them by their item alone, for a line that goes
 * to the log: a title is the player's own text.
 */
export function buildsNamed(builds: readonly BuildName[], titles = true): string {
  const names = [...new Set(builds.map((b) => (titles && b.title ? `"${b.title}" for ${b.item}` : `for ${b.item}`)))];
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names;
  const list = shown.length < 2 ? shown.join("") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
  return `your saved build${names.length > 1 ? "s" : ""} ${list}`;
}
