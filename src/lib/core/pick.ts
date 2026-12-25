// Which reward to take on the void fissure reward screen.
//
// Each card gets four marks between 0 and 1, and the score is their weighted average (0–100):
//   plat      what it sells for, as a share of the best-selling card on the screen (at least 10p,
//             so 2p against 1p isn't treated like 40p against 20p)
//   needed    a part for something you haven't mastered or built, that you don't have enough of
//   ducats    its ducat value, out of 100 (the most a part is worth at a Ducat Kiosk)
//   set       it finishes a set (1), or brings one to a single part away (0.5)
// The weights follow your priorities: plat, then unmastered, then ducats, then completing a set.
// A Forma Blueprint can't be traded, so it has no price: it counts as what you say it's worth to
// you (`forma`, 3p by default; twice that for a 2X Forma Blueprint).
// A Prime part whose price isn't known is not a 0p part: its score leaves platinum out, and a card
// is named the one to take only when it comes first whatever that part sells for (bestCard).

import type { Model, PrimePart } from "./model";
import { partAvailability, partNeeded, primeToBuild, setRows } from "./views";

export interface PickWeights {
  plat: number;
  needed: number;
  ducats: number;
  set: number;
  /** Not a weight: what a Forma Blueprint is worth to you in platinum (doubled for 2X). */
  forma: number;
}

/** The four weights the score averages (`forma` is a price, not one of them). */
export const WEIGHT_KEYS = ["plat", "needed", "ducats", "set"] as const;
export type WeightKey = (typeof WEIGHT_KEYS)[number];

/** Each priority counts double the next: plat, then unmastered, then ducats, then completing a set. */
export const defaultPickWeights = (): PickWeights => ({ plat: 8, needed: 4, ducats: 2, set: 1, forma: 3 });

/** "Forma Blueprint" → 1, "2X Forma Blueprint" → 2; 0 for anything else. */
export function formaCount(name: string): number {
  const m = /^(?:(\d+)\s*[xX×]\s+)?Forma(?: Blueprint)?$/.exec(name.trim());
  return m ? Number(m[1] ?? 1) : 0;
}

export interface PickCard {
  name: string;
  /** Where the name came from: TennoScope's reading of the screen, or the squad's relics. */
  price: number | null;
  /** The price is your own value for a Forma Blueprint (Settings → Fissures), not a market one. */
  priceIsYours?: boolean;
  /** The price is the one TennoScope's reward screen gave, not the daily price. */
  priceIsLive?: boolean;
  /** A Prime part whose price isn't known: `score` leaves platinum out, so it is worth at least that. */
  unpriced?: boolean;
  ducats: number;
  needed: boolean;
  /** For what, when needed: "Kompressa Prime". */
  neededFor: string | null;
  /** 1: finishes a set, 0.5: leaves it one part short, 0: neither. */
  set: number;
  setName: string | null;
  marks: { plat: number; needed: number; ducats: number; set: number };
  score: number;
  /** The score with the platinum mark at its lowest (0) and at its highest (1). */
  scoreRange: { low: number; high: number };
  /** Short reasons, most important first: "19p", "needed for Kompressa Prime", "45 ducats", "completes the set", "price not known". */
  reasons: string[];
}

/** A Prime part, by its name: also one too new for the catalog, whose price is as unknown. */
const PRIME_PART = /\bPrime\b/;

/** Below this, platinum differences between cards are small change. */
const PLAT_FLOOR = 10;

const norm = (s: string) => s.toLowerCase().replace(/\s+blueprint$/, "").replace(/\s+/g, " ").trim();

/** The model's name for a reward as TennoScope or a relic table spells it. */
const byNorm = new WeakMap<Model, Map<string, string>>();
export function resolveName(m: Model, raw: string): string {
  if (m.partByName.has(raw)) return raw;
  let index = byNorm.get(m);
  if (!index) {
    index = new Map();
    // The first name to give a spelling wins, as the search through the names did.
    for (const name of m.partByName.keys()) if (!index.has(norm(name))) index.set(norm(name), name);
    byNorm.set(m, index);
  }
  return index.get(norm(raw)) ?? raw;
}

/** One more set's worth: what's missing, per prime item, after the sets you already have. */
const gapsMemo = new WeakMap<Model, Map<string, { set: string; missing: number }>>();
function setGapsByPart(m: Model) {
  const had = gapsMemo.get(m);
  if (had) return had;
  const byPart = new Map<string, { set: string; missing: number }>();
  gapsMemo.set(m, byPart);
  for (const s of setRows(m)) {
    const missing = s.missing.reduce((n, x) => n + x.count, 0);
    if (missing === 0 || missing > 2) continue;
    for (const x of s.missing) byPart.set(x.name, { set: s.name, missing });
  }
  return byPart;
}

/**
 * What a needed part is for, on the card, and how many copies that takes: its own prime while that
 * is still to build and you hold less than one takes (a first Lex Prime Receiver is for Lex Prime),
 * else the weapon made from it (the second is for Aklex Prime, which takes two Lex Primes).
 */
function neededFor(m: Model, part: PrimePart): { item: string; needed: number } {
  const own = !m.isMastered(part.parentUnique) && m.owned(part.parentUnique) === 0;
  if (own && m.partHave(part.fullName) < part.required) return { item: part.parentName, needed: part.required };
  const build = primeToBuild(m, part.parentUnique);
  return { item: build.for || part.parentName, needed: build.copies * part.required };
}

/**
 * Whether you need a prime part, as the reward screen decides it (and Home's alerts and invasions,
 * through core/rewardNeed.ts): views.partNeeded, for the item neededFor names. Null when you don't,
 * or it isn't a prime part. `name` as the model has it.
 */
export function partNeed(m: Model, name: string): { item: string; unique: string; have: number; needed: number } | null {
  const part = m.partByName.get(name)?.[0];
  if (!part || !partNeeded(m, part)) return null;
  return { ...neededFor(m, part), unique: part.parentUnique, have: m.partHave(name) };
}

/** The set a prime part would finish (`missing` 1) or bring to one part short (2), if any. */
export function setGap(m: Model, name: string): { set: string; missing: number } | null {
  return setGapsByPart(m).get(name) ?? null;
}

/**
 * `live`: prices by card name from the reward screen itself (what TennoScope's overlay shows,
 * checked on warframe.market moments ago). They win over the daily price, so the score and the
 * number on the card agree.
 */
export function scoreCards(m: Model, names: string[], w: PickWeights = defaultPickWeights(), live: Record<string, number> = {}): PickCard[] {
  const gaps = setGapsByPart(m);
  const base = names.map((raw) => {
    const name = resolveName(m, raw);
    const part = m.partByName.get(name)?.[0];
    const liveP = live[raw] ?? live[name];
    const market = liveP ?? m.price(name);
    const forma = market == null ? formaCount(name) : 0;
    const formaValue = Number.isFinite(w.forma) && w.forma > 0 ? w.forma : 0;
    const price = forma && formaValue ? forma * formaValue : market;
    const unpriced = price == null && (!!part || PRIME_PART.test(name));
    const ducats = part?.ducats ?? 0;
    const need = partNeed(m, name);
    const gap = gaps.get(name);
    const set = gap ? (gap.missing === 1 ? 1 : 0.5) : 0;
    return { name, price, ...(forma && formaValue ? { priceIsYours: true } : {}), ...(liveP != null ? { priceIsLive: true } : {}), ...(unpriced ? { unpriced } : {}), ducats, needed: need != null, neededFor: need?.item ?? null, set, setName: gap?.set ?? null };
  });
  const best = Math.max(0, ...base.map((c) => c.price ?? 0));
  const total = w.plat + w.needed + w.ducats + w.set || 1;
  return base.map((c) => {
    const marks = {
      plat: (c.price ?? 0) / Math.max(best, PLAT_FLOOR),
      needed: c.needed ? 1 : 0,
      ducats: Math.min(1, c.ducats / 100),
      set: c.set,
    };
    const scoreAt = (plat: number) => Math.round((100 * (w.plat * plat + w.needed * marks.needed + w.ducats * marks.ducats + w.set * marks.set)) / total);
    const score = scoreAt(marks.plat);
    const reasons: string[] = [];
    if (c.price) reasons.push(c.priceIsYours ? `Forma, worth ${Math.round(c.price)}p to you` : `${Math.round(c.price)}p`);
    if (c.needed) reasons.push(`needed for ${c.neededFor}`);
    if (c.ducats) reasons.push(`${c.ducats} ducats`);
    if (c.set === 1) reasons.push(`completes ${c.setName}`);
    else if (c.set) reasons.push(`${c.setName} one part short`);
    if (c.unpriced) reasons.push("price not known");
    return { ...c, marks, score, scoreRange: { low: scoreAt(0), high: scoreAt(1) }, reasons };
  });
}

/** The cards that are Prime parts with no known price, each name once. */
export const unpricedNames = (cards: PickCard[]): string[] => [...new Set(cards.filter((c) => c.unpriced).map((c) => c.name))];

/**
 * What a card with no price says in its place, and on hover. Only a Forma is known not to be
 * traded; for anything else the app has no price, which is not the same.
 */
export function noPriceWords(c: PickCard): { word: string; title: string } {
  return formaCount(c.name) ? { word: "no price", title: "Not traded on warframe.market" } : { word: "price not known", title: "Its price isn't known: not in the daily prices, and TennoScope's overlay gave none" };
}

/** The first of the highest scores, the better price deciding between equal ones. */
function topOf(cards: PickCard[], score: (c: PickCard) => number, price: (c: PickCard) => number): number | null {
  let best: number | null = null;
  cards.forEach((c, i) => {
    if (best == null) return void (best = i);
    const b = cards[best];
    if (score(c) > score(b) || (score(c) === score(b) && price(c) > price(b))) best = i;
  });
  return best;
}

/**
 * The card to take: highest score, then the better price. Null when there's nothing to choose: no
 * cards, or none scores above 0 and none has a price (rewards the model knows nothing about, such
 * as Kuva), where the first card would be named for no reason.
 *
 * Null too when a Prime part's unknown price could change the answer. Each such part is tried at
 * both ends: worth nothing, then far the dearest card there, which makes every other price small
 * change. The marks move steadily between the two, so a card that comes first at both comes first
 * at any price: it is still named, on need, a set or ducats, as the weights say.
 */
export function bestCard(cards: PickCard[]): number | null {
  if (cards.every((c) => c.score <= 0 && !c.price)) return null;
  const best = topOf(cards, (c) => c.score, (c) => c.price ?? 0);
  for (const name of unpricedNames(cards)) {
    const dearest = (c: PickCard) => !!c.unpriced && c.name === name;
    if (topOf(cards, (c) => (dearest(c) ? c.scoreRange.high : c.scoreRange.low), (c) => (dearest(c) ? Infinity : (c.price ?? 0))) !== best) return null;
  }
  return best;
}

/**
 * Where a reward can still be had, for the overlay: null for what isn't a Prime part, or unknown.
 * The overlay knows three words: a part a trader's relic gives goes as "farmable" (gettable).
 */
export function vaultWord(m: Model, name: string): "vaulted" | "resurgence" | "farmable" | null {
  if (!m.partByName.has(name)) return null;
  const a = partAvailability(m, name);
  return a === "unknown" ? null : a === "vendor" ? "farmable" : a;
}
