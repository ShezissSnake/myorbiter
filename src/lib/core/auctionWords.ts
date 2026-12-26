// What Orders says about a riven auction's price next to the estimate, and Find a riven about a
// listing's, kept apart so it can be tested. The estimate is for the riven at max rank (rivenModel.ts), so every line says so, and one
// listed below max rank isn't told that its low price loses platinum.
import { MAX_RANK, type Estimate } from "./rivenModel";

type Range = Pick<Estimate, "mid" | "lo" | "hi">;

/** Below max rank, or listed without a rank, so it may be. */
const below = (rank: number | null) => rank == null || rank < MAX_RANK;
/** A listed riven below max rank, against the estimate. */
const mayBeLess = (rank: number | null) => (rank == null ? "This one is listed without its rank, so its stats were read as an unranked riven's and the estimate may be off: below max rank it may sell for less" : `This one is listed at rank ${rank} of ${MAX_RANK} and may sell for less`);

/** The estimate beside an auction, and what hovering it says. */
export function estimateWords(e: Range, rank: number | null): { label: string; title: string } {
  return {
    label: `estimate ~${e.mid}p at max rank`,
    title: `MyOrbiter's estimate of what a riven like it is listed for at max rank: the middle half of such listings ask ${e.lo}–${e.hi}p${below(rank) ? `. ${mayBeLess(rank)}` : ""}`,
  };
}

/** The tag on a buyout outside the middle half of the estimate's range; null inside it, or with no buyout. */
export function priceTag(e: Range, buyout: number | null, rank: number | null): { kind: "over" | "under"; label: string; title: string } | null {
  if (buyout == null) return null;
  if (buyout > e.hi) {
    const what = `Your buyout is over what three in four rivens like it ask at max rank (${e.hi}p)`;
    return { kind: "over", label: "over at max rank", title: below(rank) ? `${what}. ${mayBeLess(rank)}, so it may sit unsold` : `${what}: it may sit unsold` };
  }
  if (buyout < e.lo) {
    const what = `Your buyout is under what three in four rivens like it ask at max rank (${e.lo}p)`;
    return { kind: "under", label: "under at max rank", title: below(rank) ? `${what}. ${mayBeLess(rank)}, so its price may be right` : `${what}: you may be leaving platinum behind` };
  }
  return null;
}

/** Find a riven: what hovering a listing's estimate says. */
export const foundTitle = (e: Range, rank: number | null): string => `At max rank: the middle half of listings like it ask ${e.lo}–${e.hi}p${below(rank) ? `. ${mayBeLess(rank)}` : ""}`;

/** Find a riven: what hovering the "under" mark on a listing's price says. Only one listed at max rank has the mark (rivenModel's dealOf). */
export const dealTitle = (e: Range): string => `Listed under the lower end of the estimate's range at max rank (${e.lo}p): cheap for a riven like it, unless something about it the stats don't show (a seller who won't answer, a typo)`;

/** Find a riven: a listing's rank in the results. */
export const rankShown = (rank: number | null): string => (rank == null ? "R?" : `R${rank}`);
