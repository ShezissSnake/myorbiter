// What to ask for a riven, from its price check: one line first ("Ask about 260–380p"), the figures
// it can be compared with, and whether they are far apart. The card and its Sell form on Rivens both
// read it, so the price Sell opens at and the line on the card come from the same place. Asking
// prices throughout, but for last week's trades, which don't say which stats sold.
import { MAX_RANK, type Estimate } from "./rivenModel";
import { priceCheck, type RivenAuction, type RivenTrade } from "./rivens";

/** A price check; `ownOut`: an auction of the player's was left out of it, so the rest are others'. */
type Check = ReturnType<typeof priceCheck> & { ownOut?: boolean };

/** Two asks are far apart when one is this many times the other… */
export const FAR = 2;
/** …and at least this much platinum lies between them: on cheap rivens, 6p against 14p says nothing. */
export const FAR_PLAT = 20;

/** `a` is far over `b` (FAR, FAR_PLAT). */
export const farOver = (a: number, b: number): boolean => a >= b * FAR && a - b >= FAR_PLAT;

const num = (v: number) => Math.round(v).toLocaleString("en");

/** "the same two best stats": what the similar rivens share with it (`n` stats were searched for). */
export const sharedStats = (n: number): string => (n >= 2 ? "the same two best stats" : n === 1 ? "the same best stat" : "any stats");

/**
 * The price check of a search's listings without the player's own auctions (`own`: their ids): what
 * the player asks says nothing of what others do. Listings kept from an earlier run have no id, and
 * no ids are known signed out or after a failed read: then one of the player's may still be among
 * them, and the words don't call them others' (`ownOut`).
 */
export function checkOthers(listed: RivenAuction[], own: ReadonlySet<string>): Check {
  const rest = listed.filter((a) => !own.has(a.id));
  return { ...priceCheck(rest), ownOut: rest.length < listed.length };
}

/** "from 35p, around 85p": the cheapest, and the middle of the five cheapest; one figure when they are the same. */
export const askedFor = (c: Check): string => (c.lowest === c.typical ? `${num(c.typical ?? 0)}p` : `from ${num(c.lowest ?? 0)}p, around ${num(c.typical ?? 0)}p`);

/** Who asks it: "the cheapest with the same two best stats ask from 35p, around 85p"; "others" only where the player's own was left out. */
const whoAsks = (c: Check, shared: string) => (c.count === 1 ? `the only ${c.ownOut ? "other " : ""}one with ${shared} asks ${askedFor(c)}` : `the cheapest ${c.ownOut ? "others " : ""}with ${shared} ask ${askedFor(c)}`);
/** What the similar price is, for a riven's price on the showcase; "other" only where the player's own auction was left out. */
export const similarAsks = (c: Pick<Check, "ownOut">): string => `what ${c.ownOut ? "other " : ""}similar ones are listed for (asking)`;
/** The same for several rivens' prices added up: "other" only when one of the player's own was left out of every one. */
export function similarAsksAll(checks: Pick<Check, "ownOut">[]): string {
  const out = checks.filter((c) => c.ownOut).length;
  if (!out) return "What similar ones are listed for (asking, not sold)";
  return out === checks.length ? "What other similar ones are listed for (asking, not sold)" : "What similar ones are listed for (asking, not sold), your own left out where MyOrbiter can tell";
}
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** The estimate is for max rank: said of the player's riven while it is below it. */
const yoursMayBeLess = (rank: number): string => (rank < MAX_RANK ? `. Yours is rank ${rank} of ${MAX_RANK} and may sell for less` : "");

export interface RivenAsk {
  /** "Ask about 260–380p"; null when there is no price to go by. */
  line: string | null;
  /** Where the line comes from, said under it (or why there is none). */
  basis: string;
  /** The price Sell opens at; null leaves its box empty. */
  open: number | null;
  /** Said when the estimate and what similar rivens ask are far apart. */
  apart: string | null;
}

/**
 * What to ask for a riven that was price checked. The estimate comes first: it reads all its stats
 * and rolls. Without one, what the similar ones ask. `stats`: how many stats those share with it;
 * `rank`: the rank it has.
 */
export function rivenAsk(e: Pick<Estimate, "mid" | "lo" | "hi"> | null, similar: Check, stats: number, rank: number = MAX_RANK): RivenAsk {
  const shared = sharedStats(stats);
  const around = similar.typical;
  if (e) {
    // "Even the cheapest" only when the lowest price is itself far over the estimate: the middle one
    // can be while one is listed under it.
    const even = similar.count > 1 && similar.lowest != null && farOver(similar.lowest, e.mid) ? "even " : "";
    return {
      line: `Ask about ${e.lo === e.hi ? num(e.lo) : `${num(e.lo)}–${num(e.hi)}`}p`,
      basis: `Estimate at max rank: the middle half of rivens like it${yoursMayBeLess(rank)}`,
      open: e.mid,
      apart: around != null && (farOver(e.mid, around) || farOver(around, e.mid)) ? `Far apart: the estimate is ${num(e.mid)}p, but ${even}${whoAsks(similar, shared)}. Compare before you set a price.` : null,
    };
  }
  if (around != null) {
    return {
      line: `Ask about ${num(around)}p`,
      basis: `${capital(whoAsks(similar, shared))}. There is no estimate for this riven yet`,
      open: around,
      apart: null,
    };
  }
  return { line: null, basis: `No price to go by: ${similar.ownOut ? `nobody else lists one with ${shared}` : `none with ${shared} is listed`}, and there is no estimate for this riven yet`, open: null, apart: null };
}

/** The Sell form's figures: the estimate, and what similar ones ask. Null with neither. */
export function sellHint(e: Pick<Estimate, "mid" | "lo" | "hi"> | null, similar: Check | null, rank: number): string | null {
  const less = e ? yoursMayBeLess(rank) : "";
  const parts = [
    e ? `Estimate ${num(e.mid)}p at max rank (the middle half of listings like it ask ${num(e.lo)}–${num(e.hi)}p)` : null,
    similar?.lowest != null ? `${similar.ownOut ? "other similar" : "similar"} ones are listed ${similar.lowest === similar.typical ? "for " : ""}${askedFor(similar)}` : null,
  ].filter((x) => x != null);
  return parts.length ? `${capital(parts.join("; "))}${less ? `${less} than the estimate` : ""}. To sell sooner, ask toward the lower end.` : null;
}

/**
 * Said in the Sell form about the price in it: that the estimate and similar rivens are far apart,
 * or that similar rivens are listed far under what was typed. Null when there is nothing to say.
 */
export function sellNote(price: number | null, ask: RivenAsk, similar: Check, stats: number): string | null {
  if (ask.apart) return ask.apart;
  if (price == null || similar.typical == null || !farOver(price, similar.typical)) return null;
  return `${capital(whoAsks(similar, sharedStats(stats)))}, far under this price. Compare before you set a price.`;
}

/** One named figure under the line. */
export interface AskFigure {
  label: string;
  value: number | null;
  /** The cheapest, where the figure is what a few ask. */
  from?: number | null;
  /** In place of a figure there isn't one for. */
  none?: string;
  /** What the figure is, for its tooltip. */
  how?: string;
}

/** Which price `typical` is, said for how many are listed (priceCheck: the middle of the five cheapest). */
const MIDDLE = ["", "what the only one asks", "the dearer of the two listed", "the middle of the three listed", "the third cheapest of the four listed"];
/** The same where the player's own auction was left out: the rest aren't all that is listed. */
const MIDDLE_OTHERS = ["", "what the only other one asks", "the dearer of the two others", "the middle of the three others", "the third cheapest of the four others"];
const middleOf = (c: Check) => (c.ownOut ? (MIDDLE_OTHERS[c.count] ?? "the middle of the five cheapest others") : (MIDDLE[c.count] ?? "the middle of the five cheapest"));
const noneOf = (c: Check) => (c.ownOut ? "no others" : "none");
const ASKED = "Asking prices on warframe.market: what they sell for isn't published.";

/** The figures from the price check: similar ones, then any riven for the weapon. */
export function listedFigures(weapon: string, similar: Check, any: Check | null, stats: number): AskFigure[] {
  const out: AskFigure[] = [];
  // Nothing shared (no stat warframe.market knows): the two searches are the same one.
  if (stats) {
    const label = `Listed with ${sharedStats(stats)}`;
    out.push(similar.count ? { label, value: similar.typical, from: similar.lowest === similar.typical ? null : similar.lowest, how: `${ASKED} This is ${middleOf(similar)}` } : { label, value: null, none: noneOf(similar), how: ASKED });
  }
  if (any) out.push(any.count ? { label: `Any ${any.ownOut ? "other " : ""}${weapon} riven, cheapest listed`, value: any.lowest, how: `${ASKED} This is the cheapest${any.ownOut ? " other than yours" : ""}, whatever its stats` } : { label: `Any ${weapon} riven listed`, value: null, none: noneOf(any), how: ASKED });
  return out;
}

/**
 * Last week's middle price in game, named as the weapon's: the file doesn't say which stats sold, so
 * it is never this roll's. Cycled and unrolled ones are apart in it and in the name.
 */
export function tradedFigure(weapon: string, t: { same: RivenTrade | null; other: RivenTrade | null }, week: string | null): AskFigure | null {
  const x = t.same ?? t.other;
  if (!x) return null;
  const label = `${x.rerolled ? "Cycled" : "Unrolled"} ${weapon} rivens traded ${week ?? "last week"}, any stats`;
  return x.median == null ? { label, value: null, none: "?" } : { label, value: x.median };
}
