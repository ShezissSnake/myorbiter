// What a build still needs, as its card says it: the report's lines (builds/missing.ts) in groups,
// one total for the mods and arcanes to get, and a short text for each line. The count over it is
// the landing's own (buildStatus of buildCount, which sorts the lines by needOf here), so the page
// and Your builds count alike.
import { DAILY_PRICE } from "./dailyPrice";
import type { MissingLine, MissingReport } from "./builds";

export interface BuildNeeds {
  /** Short or missing: what the count says, in its order (to get, to build or claim, to rank up). */
  get: MissingLine[];
  /** MyOrbiter couldn't check these: neither missing nor in hand. */
  unchecked: MissingLine[];
  have: MissingLine[];
  /** Mods and arcanes to get, and about how much platinum ("5 mods, about 231 platinum"), or that no price is known; "" when there are none. */
  total: string;
  /** What the platinum leaves out, by name; "" when it leaves out nothing, or there is no figure. */
  left: string;
}

/** A line that is got by buying or farming a mod, or copies of an arcane (a mod held at a lower rank only needs ranking; one held only above the rank wanted takes another copy). */
export const toGet = (l: MissingLine): boolean => (l.kind === "mod" && (l.have === "missing" || !!l.another)) || (l.kind === "arcane" && (l.have === "missing" || l.have === "short"));

/** What a line still takes: to get (none, or too few), to build or claim (it is in the Foundry, or its blueprint or part is held), or only to rank up. */
export type Need = "get" | "build" | "rank";
const NEEDS: Need[] = ["get", "build", "rank"];

/** A line's need, for the count and the order of the rows; null for one in hand, or one that couldn't be checked. */
export function needOf(l: Pick<MissingLine, "kind" | "have"> & Partial<MissingLine>): Need | null {
  if (l.have === "missing") return "get";
  if (l.have !== "short") return null;
  if (l.kind === "mod") return l.another ? "get" : "rank";
  if (l.kind === "arcane" || l.kind === "shard") return "get";
  // Forma, counted: what is held, building or a blueprint may be fewer than what is still to put in.
  if (l.kind === "forma" || l.kind === "umbraForma") {
    const still = (l.need ?? 0) - (typeof l.onCopy === "number" ? l.onCopy : 0);
    return (l.held ?? 0) + (l.building ?? 0) + (l.blueprints ?? 0) >= still ? "build" : "get";
  }
  return "build";
}

/** Whether Find seller makes sense for a line: something to get that players can trade. */
export const buyable = (l: MissingLine): boolean => toGet(l) && !l.untradable;

/** A line's name as the player knows it: a Flawed mod has the full one's name in the catalog. */
export const lineName = (l: MissingLine): string => (l.flawed && !/^Flawed /.test(l.name) ? `Flawed ${l.name}` : l.name);

/** The rank Find seller asks the order book for: the market item's highest when the row's price is for one at max rank, else unranked; null for a thing without ranks. */
export const sellerRank = (maxRank: number | null | undefined, maxed: boolean | undefined): number | null => (maxRank == null ? null : maxed ? maxRank : 0);

const some = (n: number, word: string) => (n ? `${n} ${word}${n === 1 ? "" : "s"}` : "");

export function buildNeeds(r: Pick<MissingReport, "lines">): BuildNeeds {
  const get = NEEDS.flatMap((n) => r.lines.filter((l) => needOf(l) === n));
  const wanted = get.filter(toGet);
  const priced = wanted.filter((l) => l.cost != null);
  // The rows' own figures added up, each rounded as its row shows it.
  const platinum = priced.reduce((n, l) => n + l.cost!, 0);
  const things = [some(wanted.filter((l) => l.kind === "mod").length, "mod"), some(wanted.filter((l) => l.kind === "arcane").length, "arcane")].filter(Boolean).join(" and ");
  // A mod to rank costs Endo and credits, said beside the total; the rest has no platinum in it.
  const without = get.filter((l) => l.cost == null && !(l.kind === "mod" && l.have === "short" && !l.another));
  return {
    get,
    unchecked: r.lines.filter((l) => l.have === "unknown"),
    have: r.lines.filter((l) => l.have === "ok"),
    total: !wanted.length ? "" : `${things}, ${priced.length ? `about ${platinum.toLocaleString("en")} platinum` : wanted.every((l) => l.untradable) ? "not tradable" : "no price known"}`,
    left: priced.length && without.length ? `Not in the total: ${without.map((l) => (toGet(l) ? `${lineName(l)} (${l.untradable ? "not tradable" : "no price known"})` : lineName(l))).join(", ")}.` : "",
  };
}

/** A line's own words, once: where a mod or arcane is got, the ranks or copies still to go, else what MyOrbiter knows of it. */
export function needText(l: MissingLine): string {
  const where = l.where ?? "No source known to MyOrbiter";
  if (l.kind === "mod" && l.have === "missing") return where;
  if (l.another) return `Held only at rank ${l.heldRank}, above the rank ${l.wantRank} wanted: another copy is needed. ${where}`;
  if (l.kind === "mod" && l.have === "short") return `Held at rank ${l.heldRank}, wanted at ${l.wantRank}`;
  if (l.kind === "arcane" && toGet(l)) return `${(l.need ?? 0) - (l.held ?? 0)} of ${l.need} copies to go${l.costMaxed ? "; the price is for one at max rank" : ""}. ${where}`;
  return [l.text, l.have === "ok" ? "" : l.how].filter(Boolean).join(" ");
}

/** What a price on a row is: a mod's, or an arcane's copies still to go. */
export function costTip(l: MissingLine): string {
  if (l.cost == null) return l.untradable ? "Players can't trade it" : "No price known";
  const n = l.kind === "arcane" ? (l.need ?? 0) - (l.held ?? 0) : 1;
  if (l.costMaxed) return "One at max rank: its daily price on warframe.market (what it sold for, or what sellers ask when few sold), less than the copies still to go cost one by one";
  return n > 1 ? `${n} copies, unranked. ${DAILY_PRICE}` : `Unranked. ${DAILY_PRICE}`;
}
