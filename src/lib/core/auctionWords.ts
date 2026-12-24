// What Orders says about a riven auction's price next to the estimate, kept apart so it can be
// tested. The estimate is for the riven at max rank (rivenModel.ts), so every line says so, and one
// listed below max rank isn't told that its low price loses platinum.
import { MAX_RANK, type Estimate } from "./rivenModel";

type Range = Pick<Estimate, "mid" | "lo" | "hi">;

const below = (rank: number) => rank < MAX_RANK;
const mayBeLess = (rank: number) => `This one is listed at rank ${rank} of ${MAX_RANK} and may sell for less`;

/** The estimate beside an auction, and what hovering it says. */
export function estimateWords(e: Range, rank: number): { label: string; title: string } {
  return {
    label: `estimate ~${e.mid}p at max rank`,
    title: `MyOrbiter's estimate of what a riven like it is listed for at max rank: the middle half of such listings ask ${e.lo}–${e.hi}p${below(rank) ? `. ${mayBeLess(rank)}` : ""}`,
  };
}

/** The tag on a buyout outside the middle half of the estimate's range; null inside it, or with no buyout. */
export function priceTag(e: Range, buyout: number | null, rank: number): { kind: "over" | "under"; label: string; title: string } | null {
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
