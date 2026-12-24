// What to ask for a riven, from its price check: one line first ("Ask about 260–380p"), the figures
// it can be compared with, and whether they are far apart. The card and its Sell form on Rivens both
// read it, so the price Sell opens at and the line on the card come from the same place. Asking
// prices throughout, but for last week's trades, which don't say which stats sold.
import type { Estimate } from "./rivenModel";
import type { priceCheck, RivenTrade } from "./rivens";

type Check = ReturnType<typeof priceCheck>;

/** Two asks are far apart when one is this many times the other… */
export const FAR = 2;
/** …and at least this much platinum lies between them: on cheap rivens, 6p against 14p says nothing. */
export const FAR_PLAT = 20;

/** `a` is far over `b` (FAR, FAR_PLAT). */
export const farOver = (a: number, b: number): boolean => a >= b * FAR && a - b >= FAR_PLAT;

const num = (v: number) => Math.round(v).toLocaleString("en");

/** "the same two best stats": what the similar rivens share with it (`n` stats were searched for). */
export const sharedStats = (n: number): string => (n >= 2 ? "the same two best stats" : n === 1 ? "the same best stat" : "any stats");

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
 * and rolls. Without one, what the similar ones ask. `stats`: how many stats those share with it.
 */
export function rivenAsk(e: Pick<Estimate, "mid" | "lo" | "hi"> | null, similar: Check, stats: number): RivenAsk {
  const shared = sharedStats(stats);
  const around = similar.typical;
  if (e) {
    return {
      line: `Ask about ${e.lo === e.hi ? num(e.lo) : `${num(e.lo)}–${num(e.hi)}`}p`,
      basis: "Estimate at max rank: what the middle half of rivens like it are listed for",
      open: e.mid,
      apart: around != null && (farOver(e.mid, around) || farOver(around, e.mid)) ? `Far apart: the estimate is ${num(e.mid)}p, but ${others(similar, shared, around < e.mid ? "" : "even ")} ${num(around)}p. Compare before you set a price.` : null,
    };
  }
  if (around != null) {
    return {
      line: `Ask about ${num(around)}p`,
      basis: similar.count === 1 ? `What the only one with ${shared} asks. There is no estimate for this riven yet` : `What the cheapest with ${shared} ask. There is no estimate for this riven yet`,
      open: around,
      apart: null,
    };
  }
  return { line: null, basis: `No price to go by: none with ${shared} is listed, and there is no estimate for this riven yet`, open: null, apart: null };
}

const others = (c: Check, shared: string, even: string) => (c.count === 1 ? `the only one with ${shared} asks` : `${even}the cheapest with ${shared} ask around`);

/**
 * Said in the Sell form about the price in it: that the estimate and similar rivens are far apart,
 * or that similar rivens are listed far under what was typed. Null when there is nothing to say.
 */
export function sellNote(price: number | null, ask: RivenAsk, similar: Check, stats: number): string | null {
  if (ask.apart) return ask.apart;
  if (price == null || similar.typical == null || !farOver(price, similar.typical)) return null;
  const said = others(similar, sharedStats(stats), "");
  return `${said.charAt(0).toUpperCase()}${said.slice(1)} ${num(similar.typical)}p, far under this price. Compare before you set a price.`;
}

/** One named figure under the line. */
export interface AskFigure {
  label: string;
  value: number | null;
  /** The cheapest, where the figure is what a few ask. */
  from?: number | null;
  /** In place of a figure there isn't one for. */
  none?: string;
}

/** The figures from the price check: similar ones, then any riven for the weapon. */
export function listedFigures(weapon: string, similar: Check, any: Check | null, stats: number): AskFigure[] {
  const out: AskFigure[] = [];
  // Nothing shared (no stat warframe.market knows): the two searches are the same one.
  if (stats) out.push(similar.count ? { label: `Listed with ${sharedStats(stats)}`, value: similar.typical, from: similar.lowest === similar.typical ? null : similar.lowest } : { label: `Listed with ${sharedStats(stats)}`, value: null, none: "none" });
  if (any) out.push(any.count ? { label: `Any ${weapon} riven, cheapest listed`, value: any.lowest } : { label: `Any ${weapon} riven listed`, value: null, none: "none" });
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
