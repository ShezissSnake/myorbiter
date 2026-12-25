// Why copies of a prime part or a set are kept, and when every copy is spare: the one wording for
// Prime parts, Sets, Inventory and Sell spares. The counts are partRows' and setRows' (views.ts).
import type { PartRow, SetRow } from "./views";

type Kept = Pick<PartRow, "parentName" | "keptFor" | "keep" | "forSet" | "spare" | "parentMastered" | "parentOwned" | "parentInFoundry">;

/** Copies kept to build with; the rest of `keep` waits for a set. */
export const buildCopies = (r: Pick<Kept, "keep" | "forSet">): number => r.keep - r.forSet;

/** What the copies kept to build are for: "Ash Prime", or "Vasto Prime for Akvasto Prime" when a weapon made from it wants one more. */
export const buildsWhat = (r: Pick<Kept, "parentName" | "keptFor">): string => (!r.keptFor || r.keptFor === r.parentName ? r.parentName : `${r.parentName} for ${r.keptFor}`);

/** The hover text of copies kept to build. */
export const keptTitle = (r: Pick<Kept, "parentName" | "keptFor">): string => `Held back to build ${buildsWhat(r)}, which you haven't built or mastered`;

/**
 * Where the item a part builds stands; null when it is neither mastered nor had. "In the Foundry"
 * covers one still being built and one waiting to be claimed.
 */
export const itemState = (r: Pick<Kept, "parentMastered" | "parentOwned" | "parentInFoundry">): "mastered" | "built" | "in the Foundry" | null =>
  r.parentMastered ? "mastered" : r.parentInFoundry ? "in the Foundry" : r.parentOwned ? "built" : null;

/** Why no copy is kept to build with (buildCopies is 0): the item is had, or its share of the part is in the Foundry. */
export function noneKeptWhy(r: Pick<Kept, "parentName" | "parentMastered" | "parentOwned" | "parentInFoundry">): string {
  const state = itemState(r);
  return state ? `${r.parentName} is ${state}` : `What ${r.parentName} needs of it is being crafted`;
}

/** The sentence under a prime part: what is kept and why, or that every copy is spare. */
export function copiesLine(r: Kept): string {
  const build = buildCopies(r);
  if (build > 0) return `${build} kept to build ${buildsWhat(r)}`;
  if (r.forSet > 0) return `${noneKeptWhy(r)}, ${r.forSet} saved for its set${r.spare > 0 ? ": the rest are spare" : ""}`;
  return `${noneKeptWhy(r)}: every copy is spare`;
}

/** The hover text of ✓ Mastered on a set. `keeping`: Sets' "Keep one to build" is on. */
export function masteredSetTitle(r: Pick<SetRow, "keptForBuild" | "completeSets" | "sellable" | "name" | "keptFor">, keeping: boolean): string {
  const n = keeping && r.keptForBuild ? r.completeSets - r.sellable : 0;
  // Past mastering it, only a weapon made from it still wants one (primeToBuild's `for`).
  const other = r.keptFor && r.keptFor !== r.name ? r.keptFor : null;
  if (n > 0) return `You've mastered it: ${n} set${n === 1 ? " is" : "s are"} kept${other ? ` to build it again for ${other}` : " to build with"}`;
  return other ? `You've mastered it, but ${other} still takes another` : "You've mastered it: nothing to keep a set back for";
}
