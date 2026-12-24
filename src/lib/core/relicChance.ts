// The parts a relic held can give, for its card on Relics: the ones a search found and the ones
// needed, with the chance that one crack of the copies held gives them. And, for a search none of
// the relics held can meet, the relics that drop the part.
import { REFINEMENTS, type Model, type Refinement, type RelicSource } from "./model";
import { partRelics, type RelicRow } from "./views";

export interface PartChance {
  name: string;
  /** Needed by the rule every page goes by (views.ts, partNeeded). */
  needed: boolean;
  /** Percent, from the refinement held that gives it most; null when the relic list has no odds for what is held. */
  chance: number | null;
  refinement: Refinement | null;
}

export interface PartGroup {
  /** Best chance first. */
  parts: PartChance[];
  /** The chance (percent) that one crack gives any of them, from the one refinement held that is best for it. */
  any: number | null;
  refinement: Refinement | null;
}

export interface RelicParts {
  /** What the search found in the relic, needed or not; null when it found nothing in it. */
  found: PartGroup | null;
  /** The other parts needed. */
  need: PartGroup | null;
}

/** The chance (percent) that at least one of `squad` cracks gives it, each at `p` percent. */
const ofSquad = (p: number, squad: number) => (squad <= 1 ? p : (1 - (1 - Math.min(1, p / 100)) ** squad) * 100);

/**
 * The best chance the copies held have of giving one of `names`. A common part drops most from an
 * intact relic and a rare one from a radiant, so the best copy depends on the part. A refinement
 * whose odds the list doesn't have isn't guessed at.
 */
function bestHeld(m: Model, row: Pick<RelicRow, "base" | "owned">, names: string[], squad: number): { chance: number | null; refinement: Refinement | null } {
  let best: { chance: number | null; refinement: Refinement | null } = { chance: null, refinement: null };
  for (const ref of REFINEMENTS) {
    if ((row.owned[ref] ?? 0) <= 0) continue;
    const rewards = m.relicGroups.get(row.base)?.byRefinement[ref]?.rewards;
    // A reward listed twice counts with both its odds.
    const odds = names.map((n) => {
      const at = rewards?.filter((r) => r.name === n) ?? [];
      return at.length && at.every((r) => r.chance != null) ? at.reduce((a, r) => a + r.chance!, 0) : null;
    });
    if (odds.some((x) => x == null)) continue;
    // One crack gives one reward, so the chances of different rewards add up.
    // A relic's six listed odds come to 99.99 or 100.01 by rounding: that is a certainty. Rewards
    // that come to clearly less (some reward isn't listed) are not.
    const sum = odds.reduce((a: number, b) => a + b!, 0);
    const chance = ofSquad(sum >= 99.9 ? 100 : sum, squad);
    if (best.chance == null || chance > best.chance) best = { chance, refinement: ref };
  }
  return best;
}

/** What a relic's card names. `found`: the rewards a search found in it; `squad`: 1, or 4 for a radshare of the same relic. */
export function relicParts(m: Model, row: Pick<RelicRow, "base" | "owned" | "rewards">, found: string[], squad: number): RelicParts {
  const once = row.rewards.filter((r, i, all) => all.findIndex((x) => x.name === r.name) === i);
  const group = (rewards: RelicRow["rewards"]): PartGroup | null => {
    if (!rewards.length) return null;
    const parts = rewards.map((r) => ({ name: r.name, needed: r.needed, ...bestHeld(m, row, [r.name], squad) })).sort((a, b) => (b.chance ?? -1) - (a.chance ?? -1));
    const all = bestHeld(m, row, rewards.map((r) => r.name), squad);
    return { parts, any: all.chance, refinement: all.refinement };
  };
  return { found: group(once.filter((r) => found.includes(r.name))), need: group(once.filter((r) => r.needed && !found.includes(r.name))) };
}

export interface UnheldPart {
  name: string;
  relics: RelicSource[];
}

/**
 * What a search asks for when some relic drops it and none held does: the parts, by name, each with
 * the relics that give it in the order every page lists them (partRelics). `what` names them in a
 * sentence: the part, "a Mesa Prime part" for several of one prime, or null for a mix. Null when a
 * relic held drops one of them, or none at all does. `find` is the page's search on a list of names.
 */
export function unheldParts(m: Model, find: (names: string[]) => string[]): { what: string | null; parts: UnheldPart[] } | null {
  const names = find([...m.sourcesByReward.keys()]);
  if (!names.length) return null;
  const parts = names.map((name) => ({ name, relics: partRelics(m, name).filter((r, i, all) => all.findIndex((x) => x.base === r.base) === i) })).sort((a, b) => a.name.localeCompare(b.name, "en"));
  if (parts.some((p) => p.relics.some((r) => r.owned > 0))) return null;
  const primes = new Set(parts.map((p) => m.partByName.get(p.name)?.[0]?.parentName ?? null));
  const [prime] = primes;
  return { what: parts.length === 1 ? parts[0].name : primes.size === 1 && prime ? `a ${prime} part` : null, parts };
}

/**
 * What the page says when unheldParts found something. "None of your relics" only when every relic
 * held is known: not before the inventory was read (`nothingRead`), nor of the relics held that the
 * relic list doesn't have yet (`unknown`, how many copies).
 */
export function unheldWords(what: string | null, query: string, nothingRead: boolean, unknown: number): string {
  const it = what ?? `anything called “${query.trim()}”`;
  if (nothingRead) return `Your relics haven't been read yet, so whether one of them drops ${it} isn't known.`;
  if (!unknown) return `None of your relics drop ${it}.`;
  const one = unknown === 1;
  return `None of your relics in the relic list drop ${it}. ${unknown} more of yours ${one ? "isn't" : "aren't"} in the list yet, so what ${one ? "it drops" : "they drop"} isn't known.`;
}
