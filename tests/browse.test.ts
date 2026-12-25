// Browsing everything warframe.market trades: categories from its tags, prices and filters.
import { test } from "node:test";
import assert from "node:assert/strict";
import { buildModel } from "../src/lib/core/model";
import { categoryCounts, categoryOf, filterRows, gathering, hiddenWords, marketRows, paceWords, type MarketFilter } from "../src/lib/core/browse";
import type { MarketItem } from "../src/lib/core/market";
import type { Bundle } from "../src/lib/core/types";

const item = (name: string, tags: string[], maxRank: number | null = null, gameRef: string | null = null): MarketItem => ({ id: name, slug: name.toLowerCase().replace(/ /g, "_"), gameRef, name, maxRank, subtypes: null, tags });
const ITEMS = [
  item("Kuva Wytch Scene", ["scene", "misc"]),
  item("Corpus Depository Scene", ["scene", "misc"]),
  item("Serration", ["mod", "rare", "rifle"], 10),
  item("Arcane Energize", ["arcane_enhancement", "legendary"], 5),
  item("Rhino Prime Systems Blueprint", ["prime", "blueprint", "warframe"]),
  item("Rhino Prime Set", ["prime", "set", "warframe"]),
  item("Lith A1 Relic", ["relic", "lith"]),
  item("Mandonel Barrel", ["weapon", "component", "archgun"], null, "/Lotus/Types/Recipes/Weapons/WeaponParts/TnConcreteArchgunBarrel"),
  item("Haav", ["fish", "duviri"]),
];
const bundle = {
  observed_at: 1_700_000_000,
  inventory: [{ item_id: "/Lotus/Types/Recipes/Weapons/WeaponParts/TnConcreteArchgunBarrel", name: "Tn Concrete Archgun Barrel", category: "resource", quantity: 3, mastered: false, image_name: null, rank: null, max_rank: null }],
  catalog: [],
  relics: [],
  prices: {
    prices: { "Kuva Wytch Scene": 284, "Corpus Depository Scene": 5, Serration: 2, "Arcane Energize": 6, "Mandonel Barrel": 4 },
    max_rank_prices: { Serration: 12, "Arcane Energize": 120 },
    trade_rate: { "Corpus Depository Scene": [2, 17, ""], Serration: [40, 17, ""], "Arcane Energize": [25, 17, ""], "Haav": [1, 2, ""] },
  },
} as unknown as Bundle;
const all: MarketFilter = { category: "all", min: null, max: null, minTrades: null, owned: false };
const names = (rows: { name: string }[]) => rows.map((r) => r.name);

test("each item goes under one category, by warframe.market's tags", () => {
  assert.deepEqual(ITEMS.map((i) => categoryOf(i.tags)), ["scene", "scene", "mod", "arcane", "prime", "set", "relic", "gear", "fish"]);
  assert.equal(categoryOf(null), "other");
});

test("rows carry prices, trade rates and what you hold", () => {
  const rows = marketRows(buildModel(bundle), ITEMS);
  const energize = rows.find((r) => r.name === "Arcane Energize")!;
  assert.deepEqual([energize.price, energize.priceMax, energize.tradesPerDay], [6, 120, 25]);
  assert.equal(rows.find((r) => r.name === "Mandonel Barrel")!.have, 3);
  assert.equal(rows.find((r) => r.name === "Kuva Wytch Scene")!.tradesPerDay, null);
});

test("filters: category, price either way, how often it sells, owned", () => {
  const rows = marketRows(buildModel(bundle), ITEMS);
  assert.deepEqual(names(filterRows(rows, { ...all, category: "scene" })), ["Kuva Wytch Scene", "Corpus Depository Scene"]);
  // At least 100: the maxed Energize counts; at most 10: the unranked one does.
  assert.deepEqual(names(filterRows(rows, { ...all, min: 100 })), ["Kuva Wytch Scene", "Arcane Energize"]);
  assert.deepEqual(names(filterRows(rows, { ...all, max: 10 })), ["Corpus Depository Scene", "Serration", "Arcane Energize", "Mandonel Barrel"]);
  assert.deepEqual(names(filterRows(rows, { ...all, category: "scene", minTrades: 1 })), ["Corpus Depository Scene"]);
  assert.deepEqual(names(filterRows(rows, { ...all, owned: true })), ["Mandonel Barrel"]);
});

test("the category menu counts what each category shows under the other filters", () => {
  const rows = marketRows(buildModel(bundle), ITEMS);
  const counts = (f: MarketFilter) => Object.fromEntries(categoryCounts(rows, f));
  assert.deepEqual(counts(all), { all: 9, scene: 2, mod: 1, arcane: 1, prime: 1, set: 1, relic: 1, gear: 1, fish: 1 });
  // At least 100p: two scenes become one, and the categories with nothing left drop out of the map.
  assert.deepEqual(counts({ ...all, min: 100 }), { all: 2, scene: 1, arcane: 1 });
  // The category picked doesn't narrow the others' counts: each says what picking it would show.
  assert.deepEqual(counts({ ...all, category: "scene", owned: true }), { all: 1, gear: 1 });
});

/** A price list `days` files old, today's the newest: `sold` names how many sold in all and how many files ago the first sale was. */
const list = (days: number, sold: Record<string, [total: number, files: number, last?: number]>): Bundle => {
  const day = (ago: number) => `2026-12-${String(22 - ago).padStart(2, "0")}`;
  // Something sells every day, and something last sold on each of them, as in the real list.
  const rate: Record<string, [number, number, string]> = { Daily: [20, days, day(0)] };
  for (let ago = 0; ago < days; ago++) rate[`Last sold ${ago} days ago`] = [1 / days, days, day(ago)];
  for (const [name, [total, files, last]] of Object.entries(sold)) rate[name] = [total / files, files, day(last ?? 0)];
  return { ...bundle, prices: { prices: { ...bundle.prices!.prices, Haav: 9 }, trade_rate: rate, dump_date: day(0) } } as unknown as Bundle;
};
const weekly = (b: Bundle) => names(filterRows(marketRows(buildModel(b), ITEMS), { ...all, weekly: true }));

test("a new install's first daily prices show what sells, not an empty page", () => {
  for (const days of [1, 4]) {
    const b = list(days, { Serration: [20 * days, days], Haav: [1, 1] });
    assert.deepEqual(weekly(b), ["Serration", "Haav"], `after ${days} file(s): all that sold in them`);
    assert.equal(buildModel(b).priceDays, days, "how many days of prices there are, for the page to say");
  }
});

test("how many files were read isn't on how many days it sold", () => {
  // Read for 20 days. Sold three times in that: under once a week however long ago the first was.
  assert.deepEqual(weekly(list(20, { Haav: [2, 20] })), []);
  assert.deepEqual(weekly(list(20, { Haav: [3, 20] })), ["Haav"]);
  // Its first sales in the list came today: TennoScope counts them over one file (2 a day), and the
  // 19 files before it, with none, count too.
  assert.deepEqual(weekly(list(20, { Haav: [2, 1] })), []);
  // Sold six times in the newest two files: often enough, however few files its average covers.
  assert.deepEqual(weekly(list(20, { Haav: [6, 2] })), ["Haav"]);
  // Its one sale was five files ago: an average over five files, but one sale in the 20 read.
  assert.deepEqual(weekly(list(20, { Haav: [1, 5, 4] })), []);
  // Once in seven files is once a week.
  assert.deepEqual(weekly(list(7, { Haav: [1, 7] })), ["Haav"]);
});

test("the same file read again isn't another day", () => {
  const b = list(2, { Serration: [40, 2] });
  for (const t of Object.values(b.prices!.trade_rate!)) t[1] = 9;
  assert.equal(buildModel(b).priceDays, 2);
});

/** A price list read once every `every` days, `files` times in all; TennoScope drops what last sold over 30 days ago. */
const nowAndThen = (every: number, files: number, sold: Record<string, [total: number, files: number, last: number]>): Bundle => {
  const day = (ago: number) => new Date(Date.UTC(2026, 11, 22 - ago * every)).toISOString().slice(0, 10);
  const rate: Record<string, [number, number, string]> = { Daily: [20, files, day(0)] };
  for (let ago = 0; ago < files; ago++) rate[`Last sold ${ago} files ago`] = [1 / files, files, day(ago)];
  for (const [name, [total, over, last]] of Object.entries(sold)) rate[name] = [total / over, over, day(last)];
  const kept = Object.entries(rate).filter(([, t]) => Date.parse(day(0)) - Date.parse(t[2]) <= 30 * 86_400_000);
  return { ...bundle, prices: { prices: { ...bundle.prices!.prices, "Rhino Prime Set": 80_000 }, trade_rate: Object.fromEntries(kept), dump_date: day(0) } } as unknown as Bundle;
};

test("read once a week for months, Sold weekly still filters, and the page doesn't say prices are being gathered", () => {
  for (const every of [7, 10]) {
    const b = nowAndThen(every, 20, { "Rhino Prime Set": [1, 20, 2], Serration: [400, 20, 0] });
    const m = buildModel(b);
    assert.ok((m.priceDays ?? 0) < 7, "few different days are ever left in it");
    assert.equal(gathering(m), null, `every ${every} days`);
    assert.deepEqual(weekly(b), ["Serration"], "one sale in 20 files is under once a week");
  }
});

test("prices are still being gathered while fewer than seven days, or seven files, are read", () => {
  assert.equal(gathering(buildModel(list(6, {}))), 6);
  assert.equal(gathering(buildModel(list(7, {}))), null);
  // Two files a week apart: a week has passed, but two days of prices don't tell what sells weekly.
  assert.equal(gathering(buildModel(nowAndThen(7, 2, {}))), 2);
  // The same day's file read ten times is one day.
  const again = list(1, {});
  for (const t of Object.values(again.prices!.trade_rate!)) t[1] = 10;
  assert.equal(gathering(buildModel(again)), 1);
});

test("a relic with no trade count isn't said not to have sold: under three sales in a day aren't counted", () => {
  const few = /Too few sales counted to tell/;
  for (const days of [1, 20]) {
    const m = buildModel(list(days, { Serration: [1, 20] }));
    const words = (tradesPerDay: number | null, category: "relic" | "fish") => paceWords(m, { category, tradesPerDay });
    assert.match(words(null, "relic"), few);
    assert.match(words(0.1, "relic"), few);
    assert.equal(words(2, "relic"), "2 sold/day");
    assert.equal(words(null, "fish"), days === 1 ? "None sold so far" : "No recent sales");
    assert.equal(words(0.1, "fish"), "Sold rarely");
  }
  assert.equal(paceWords(buildModel({ ...bundle, prices: { prices: {} } } as unknown as Bundle), { category: "relic", tradesPerDay: null }), "Sales not known");
});

test("what Sold weekly hides: relics are told apart from what didn't sell", () => {
  const early = buildModel(list(1, {}));
  const long = buildModel(list(20, {}));
  assert.deepEqual(hiddenWords(early, [{ category: "fish" }, { category: "mod" }]), ["2 more didn't sell in the day of prices read so far: their prices may not be real."]);
  assert.deepEqual(hiddenWords(long, [{ category: "fish" }, { category: "relic" }]), [
    "1 more sells less than once a week: its price may not be real.",
    "1 relic had too few sales counted to tell how often it sells: under three of one in a day aren't counted.",
  ]);
  assert.deepEqual(hiddenWords(long, [{ category: "relic" }, { category: "relic" }]), ["2 relics had too few sales counted to tell how often they sell: under three of one in a day aren't counted."]);
  assert.deepEqual(hiddenWords(long, []), []);
});

test("without trade counts, Sold weekly hides nothing it can't judge", () => {
  const b = { ...bundle, prices: { prices: { Haav: 9 }, dump_date: "2026-12-22" } } as unknown as Bundle;
  assert.equal(weekly(b).length, ITEMS.length);
  assert.equal(buildModel(b).priceDays, 0);
  // Counts without a date (an older list, the demo's): how many days isn't known, the counts still are.
  assert.equal(buildModel(bundle).priceDays, null);
});

test("sells weekly: prices from fewer than one sale a week can be left out", () => {
  const rows = marketRows(buildModel(bundle), ITEMS);
  // Kuva Wytch Scene has a price but no sales lately; the Depository sells twice a day.
  assert.deepEqual(names(filterRows(rows, { ...all, category: "scene", weekly: true })), ["Corpus Depository Scene"]);
  assert.equal(filterRows(rows, { ...all, category: "scene", weekly: false }).length, 2);
  // Two sales in the last two of 17 files: not once a week.
  assert.deepEqual(names(filterRows(rows, { ...all, category: "fish", weekly: true })), []);
});
