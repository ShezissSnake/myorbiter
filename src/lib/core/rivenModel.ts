// MyOrbiter's riven price model: what a riven like yours is listed for on warframe.market, worked
// out from its stats and how good each roll is, its weapon's riven kind, cycles, mastery and
// polarity, what the weapon's rivens traded for in game last week and what the cheapest 60
// listed for it ask now. Gradient-boosted trees on the log of the price, trained offline on
// tens of thousands of listings (scripts/riven-model/train.py) and walked here: a middle guess
// and a lower and upper quartile. Asking prices, not sales: warframe.market keeps no record of
// what rivens sold for.
//
// Every estimate is for the riven at max rank: a stat grows with the rank, so the numbers of an
// unranked riven, read as they stand, look like poor rolls. The stats and the rank are both taken
// to rank 8 before the model reads them (`estimateRiven`, `estimateListed`); the riven's own are
// left as they are everywhere else.
import { auctionItemFor, PHYSICAL_SLUGS, type Riven, type RivenAuction, type RivenMeta, type RivenTrade } from "./rivens";

export interface Trees {
  base: number;
  /** Per tree, per node: feature (-1 for a leaf), threshold (<= goes left), left, right, leaf value. */
  trees: { f: number[]; t: number[]; l: number[]; r: number[]; v: number[] }[];
}

export interface RivenModel {
  version: number;
  trained: string;
  listings: number;
  weapons: number;
  features: string[];
  stats: string[];
  negs: string[];
  /** The 95th percentile of each stat's value, by riven kind, buff count and curse: what "a top roll" is. */
  ref: Record<string, number>;
  cap: number;
  mid: Trees;
  lo: Trees;
  hi: Trees;
  /** How it did on listings from sellers it hadn't learned from: the typical miss (a ratio) and the share within ×2. */
  accuracy?: { typical: number; within2: number };
}

/** One riven as the model takes it: warframe.market's way of writing its stats (see auctionItemFor). */
export interface ModelInput {
  /** warframe.market's riven kind for the weapon: rifle, shotgun, pistol, melee, archgun, kitgun, zaw. */
  rivenType: string;
  attributes: { url_name: string; value: number; positive: boolean }[];
  rerolls: number;
  mr: number;
  rank: number;
  polarity: string;
  /** What the weapon's rivens (cycled or not, like this one) traded for in game last week, and DE's popularity figure. */
  weeklyMedian: number | null;
  weeklyPop: number;
  /** The middle asking price of the cheapest 60 rivens listed for the weapon now. */
  cheap60: number;
}

const TYPES = ["rifle", "shotgun", "pistol", "melee", "archgun", "kitgun", "zaw"];
const POLS = ["madurai", "vazarin", "naramon"];

/** The numbers the trees read, in the model's order (the same as train.py's `features`). */
export function featurize(model: RivenModel, x: ModelInput): number[] {
  const pos = x.attributes.filter((a) => a.positive);
  const neg = x.attributes.find((a) => !a.positive)?.url_name ?? null;
  const cfg = `${x.rivenType}|${pos.length}|${neg ? 1 : 0}`;
  const q = new Map<string, number>();
  for (const a of pos) {
    const ref = model.ref[`${cfg}|${a.url_name}`];
    q.set(a.url_name, ref ? Math.min(model.cap, Math.abs(a.value) / ref) : 0.7);
  }
  const cheap = Math.log(x.cheap60);
  const v: Record<string, number> = {
    wk_med: x.weeklyMedian != null && x.weeklyMedian > 0 ? Math.log(x.weeklyMedian) : cheap,
    wk_pop: Math.log1p(x.weeklyPop),
    cheap60: cheap,
    rerolls: Math.log1p(x.rerolls),
    mr: x.mr,
    maxed: x.rank >= 8 ? 1 : 0,
    npos: pos.length,
    hasneg: neg ? 1 : 0,
    qmean: q.size ? [...q.values()].reduce((a, b) => a + b, 0) / q.size : 0,
  };
  for (const t of TYPES) v[`t_${t}`] = x.rivenType === t ? 1 : 0;
  for (const p of POLS) v[`pol_${p}`] = x.polarity === p ? 1 : 0;
  for (const s of model.stats) v[`q_${s}`] = q.get(s) ?? 0;
  for (const n of model.negs) v[`n_${n}`] = neg === n ? 1 : 0;
  return model.features.map((f) => v[f] ?? 0);
}

export function walk(t: Trees, x: number[]): number {
  let s = t.base;
  for (const tree of t.trees) {
    let i = 0;
    while (tree.f[i] !== -1) i = x[tree.f[i]] <= tree.t[i] ? tree.l[i] : tree.r[i];
    s += tree.v[i];
  }
  return s;
}

export interface Estimate {
  /** The middle guess, and the quartiles: most rivens like it are listed between lo and hi. */
  mid: number;
  lo: number;
  hi: number;
  /** What each stat does to the guess: the guess with it against the guess with that stat at nothing. */
  factors: { slug: string; positive: boolean; ratio: number }[];
}

const round = (p: number) => (p < 20 ? Math.round(p) : p < 200 ? Math.round(p / 5) * 5 : p < 2000 ? Math.round(p / 10) * 10 : Math.round(p / 50) * 50);

export function estimate(model: RivenModel, input: ModelInput): Estimate {
  const x = featurize(model, input);
  const mid = walk(model.mid, x);
  // The quartile models are trained apart: keep them either side of the middle.
  const lo = Math.min(walk(model.lo, x), mid);
  const hi = Math.max(walk(model.hi, x), mid);
  // Each stat against the same riven without it: one buff fewer (or no curse), the others' rolls
  // judged against that layout, as the model saw such rivens.
  const factors: Estimate["factors"] = input.attributes.map((a) => {
    const without = featurize(model, { ...input, attributes: input.attributes.filter((b) => b !== a) });
    return { slug: a.url_name, positive: a.positive, ratio: Math.exp(mid - walk(model.mid, without)) };
  });
  return { mid: round(Math.exp(mid)), lo: round(Math.exp(lo)), hi: round(Math.exp(hi)), factors };
}

/** The middle asking price of the cheapest 60 listed (as MyOrbiter's "any riven for this weapon" search returns them). */
export function cheap60(prices: (number | null)[]): number | null {
  const ps = prices.filter((p): p is number => p != null && p > 0).sort((a, b) => a - b).slice(0, 60);
  if (ps.length < 5) return null;
  const m = ps.length >> 1;
  return ps.length % 2 ? ps[m] : (ps[m - 1] + ps[m]) / 2;
}

/** A riven's max rank. */
export const MAX_RANK = 8;
/** How many times bigger a stat is at max rank than at `rank` (a stat grows with rank + 1); 1 for a rank no riven has. */
const toMax = (rank: number) => (rank >= 0 && rank < MAX_RANK ? (MAX_RANK + 1) / (rank + 1) : 1);

/** A riven as warframe.market writes one: its weapon's slug and stats, cycles, mastery, rank and polarity. */
export interface ListedRiven {
  weapon: string;
  attributes: { url_name: string; value: number; positive: boolean }[];
  rerolls: number;
  mr: number;
  /** Null when the listing doesn't give it: its numbers are then read as an unranked riven's. */
  rank: number | null;
  polarity: string;
}

/**
 * How far over the model's top roll (`ref`, the 95th percentile) a real roll's number can read:
 * the best rolls sit up to a fifth over it.
 */
const TOP_ROLL = 1.25;

/**
 * Update 45 (9 December 2026) made Impact, Puncture and Slash on a riven half as big again
 * (twice as big on an Arch-gun's). A model trained before it knows the older numbers only, and would
 * read every roll since as one over the top: to such a model a number since then goes in as the older
 * one of the same roll.
 */
const UPDATE_45 = "2026-12-09";
const PHYSICAL_GREW = 1.5;
/** On an Arch-gun riven they doubled: three quarters of a rifle's before, the same as a rifle's since. */
const ARCHGUN_GREW = 2;
/**
 * Against the model's top roll (`ref`), older numbers reach 1.13 at most and newer ones start at
 * 1.17, on every kind. warframe.market lists an Arch-gun as a rifle, so its rolls are read against a
 * rifle's top: the older ones reach 0.83, the newer ones are where a rifle's are. (The model's figure
 * for Puncture on a shotgun riven of two buffs is far too low: any number is over it.)
 */
const SINCE_45 = 1.15;

/**
 * A listing's stats as they would read at max rank, in the numbers the model was trained on
 * (`SINCE_45`). A multiplier (x1.06 to a faction) grows from x1, the rest from nothing. A number
 * that would come out over any real roll was typed at max rank already, whatever rank the listing
 * says: it is left as typed, or a middling riven would be priced as one nobody can roll. At ranks
 * 5 to 7 the two readings overlap (a poor roll at max rank is a good one's number at rank 6), so
 * some such listings are still read a little high. For an older number of the three, read by a
 * model from before Update 45, they overlap from rank 3 on (2 on an Arch-gun), and some are read too
 * high, others too low.
 */
function listedAtMax(model: RivenModel, meta: RivenMeta, w: RivenMeta["weapons"][number], r: ListedRiven): ListedRiven["attributes"] {
  const k = toMax(r.rank ?? 0);
  const older = model.trained < UPDATE_45;
  if (k === 1 && !older) return r.attributes;
  const npos = r.attributes.filter((a) => a.positive).length;
  const cfg = `${w.rivenType}|${npos}|${npos < r.attributes.length ? 1 : 0}`;
  return r.attributes.map((a) => {
    const from = meta.attributes.find((m) => m.slug === a.url_name)?.unit === "multiply" ? 1 : 0;
    const value = from + (a.value - from) * k;
    const ref = model.ref[`${cfg}|${a.url_name}`];
    // The bound is the same on an Arch-gun: its numbers since are a rifle's, whose top roll it is read against.
    const grew = older && a.positive && PHYSICAL_SLUGS.has(a.url_name) ? PHYSICAL_GREW : 1;
    const past = a.positive && !!ref && Math.abs(value - from) > TOP_ROLL * grew * Math.abs(ref - from);
    const atMax = past ? a.value : value;
    if (grew > 1 && ref && Math.abs(atMax) > SINCE_45 * Math.abs(ref)) return { ...a, value: atMax / (w.group === "archgun" ? ARCHGUN_GREW : grew) };
    return past || k === 1 ? a : { ...a, value };
  });
}

/**
 * The model's guess for a riven at max rank, given its weapon's cheapest listed and last week's
 * trades; null when it can't say. Last week's trades not read (yet) is null too: "none for this weapon" would
 * read as a weapon nobody wants.
 */
export function estimateListed(model: RivenModel | null, meta: RivenMeta | null, trades: RivenTrade[] | null, r: ListedRiven, any: RivenAuction[] | undefined): Estimate | null {
  if (!model || !meta || !any || !trades) return null;
  const w = meta.weapons.find((x) => x.slug === r.weapon);
  const c60 = cheap60(any.map((a) => a.price));
  if (!w || c60 == null) return null;
  // As DE's file names it once read: "Vinquibus (Melee)" is "Vinquibus" there.
  const plain = (n: string) => n.replace(/ \((Melee|Primary|Secondary)\)$/i, "").toLowerCase();
  const name = plain(w.name);
  const mine = trades.filter((t) => t.weapon != null && plain(t.weapon) === name);
  const t = mine.find((x) => x.rerolled === r.rerolls > 0) ?? mine.find((x) => x.rerolled !== r.rerolls > 0);
  return estimate(model, { rivenType: w.rivenType, attributes: listedAtMax(model, meta, w, r), rerolls: r.rerolls, mr: r.mr, rank: MAX_RANK, polarity: r.polarity, weeklyMedian: t ? (t.median ?? t.avg) : null, weeklyPop: t?.pop ?? 0, cheap60: c60 });
}

/**
 * The same for one of your rivens. Its stats are taken to max rank from their exact values, before
 * they are rounded the way warframe.market writes them, so one roll gives one figure at any rank.
 */
export function estimateRiven(model: RivenModel | null, meta: RivenMeta | null, trades: RivenTrade[] | null, r: Riven, any: RivenAuction[] | undefined): Estimate | null {
  if (!meta) return null;
  const k = toMax(r.rank);
  const made = auctionItemFor(meta, { ...r, rank: MAX_RANK, stats: r.stats.map((s) => ({ ...s, value: s.value * k })) });
  if ("error" in made) return null;
  return estimateListed(model, meta, trades, { weapon: made.item.weapon_url_name, attributes: made.item.attributes, rerolls: r.rerolls, mr: r.mastery, rank: MAX_RANK, polarity: made.item.polarity }, any);
}

/**
 * A listing against the estimate for a riven like it: its price as a share of the middle guess, and
 * whether it is a bargain: at max rank, as the estimate is, and under the lower quartile. Below max
 * rank rivens are listed for less: with all else the same, the model puts one never cycled at about
 * half the price, and more than half of them would read as "under" at what they usually ask. So one
 * below max rank, or sent without a rank, is never called one.
 */
export function dealOf(price: number | null, e: Estimate | null, rank: number | null): { ratio: number; atMax: boolean; under: boolean } | null {
  if (price == null || price <= 0 || !e || e.mid <= 0) return null;
  const atMax = rank != null && rank >= MAX_RANK;
  return { ratio: price / e.mid, atMax, under: atMax && price < e.lo };
}

/**
 * Best deal first: listings at max rank by their price against the estimate, then the others by the
 * same share (only among themselves: it says nothing next to one at max rank), then those with no
 * estimate, in the order they came.
 */
export function byDeal<T>(list: T[], deal: (x: T) => ReturnType<typeof dealOf> | undefined): T[] {
  const group = (d: ReturnType<typeof dealOf> | undefined) => (!d ? 2 : d.atMax ? 0 : 1);
  return list
    .map((x) => ({ x, d: deal(x) }))
    .sort((a, b) => group(a.d) - group(b.d) || (a.d && b.d ? a.d.ratio - b.d.ratio : 0))
    .map((r) => r.x);
}
