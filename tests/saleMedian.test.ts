// The median a sale is compared with is for the refinement and the rank that were sold, or there is
// none. Made-up prices and trades.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { buildModel } from "../src/lib/core/model";
import { indexItems, keepMedian, listedVariant, monthVsMedian, noMedianWhy, saleMarket, saleMedian, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { linePriced, markTrades, salesFromTrade, type TradeMarking } from "../src/lib/core/trades";
import { salesCsv } from "../src/lib/core/exportCsv";
import { salesOf } from "../src/lib/core/saleLog";
import { ranksFilled } from "../src/lib/core/rankRepair";
import type { Bundle, Trade, TradeItem } from "../src/lib/core/types";
import type { Sale } from "../src/lib/backend";

const item = (id: string, name: string, maxRank: number | null, subtypes: string[] | null, tags: string[]): MarketItem => ({ id, slug: id, gameRef: `/M/${id}`, name, maxRank, subtypes, tags }) as MarketItem;
const REFINEMENTS = ["intact", "exceptional", "flawless", "radiant"];
const index = indexItems([
  item("axi", "Axi A1 Relic", null, REFINEMENTS, ["relic"]),
  item("co", "Condition Overload", 5, null, ["mod"]),
  item("ae", "Arcane Energize", 5, null, ["arcane_enhancement"]),
  item("lone", "Lone Mod", 5, null, ["mod"]),
  item("ser", "Serration", 10, ["regular", "atragraph"], ["mod"]),
  item("ayr", "Ayatan Example Sculpture", null, null, ["ayatan_sculpture"]),
  item("rec", "Example Receiver", null, ["blueprint", "crafted"], ["component"]),
  item("fish", "Example Fish", null, ["small", "medium", "large"], ["fish"]),
  item("one", "Example Lens", null, ["only"], []),
  item("riv", "Rifle Riven Mod (Veiled)", null, ["unrevealed", "revealed"], ["mod"]),
  item("part", "Example Prime Barrel", null, null, ["prime"]),
]);
const none = indexItems([]);
const mod = (name: string, maxRank: number) => ({ uniqueName: `/C/${name}`, name, maxRank, tradable: true });
const m = buildModel({
  observed_at: null,
  inventory: [],
  catalog: [mod("Condition Overload", 5), mod("Arcane Energize", 5), mod("Lone Mod", 5)],
  relics: [],
  prices: {
    prices: { "Axi A1 Relic": 5, "Axi A1 Relic (Radiant)": 20, "Condition Overload": 9, "Arcane Energize": 14, "Lone Mod": 4, Serration: 3, "Example Prime Barrel": 11, "Ayatan Example Sculpture": 6, "Example Receiver": 5, "Example Fish": 4, "Example Lens": 2, "Rifle Riven Mod (Veiled)": 30 },
    max_rank_prices: { "Condition Overload": 60, "Arcane Energize": 300 },
  },
} as unknown as Bundle);

const NOW = Date.UTC(2026, 9, 20);
const sale = (name: string, rank: number | null, platinum: number, more: Partial<Sale> = {}): Sale => ({ at: NOW, item: name, rank, quantity: 1, platinum, ...more });

test("a relic's median is its refinement's, and none when that has no price or wasn't logged", () => {
  const relic = (subtype?: string) => saleMedian(m, index, sale("Axi A1 Relic", null, 20, subtype ? { subtype } : {}));
  assert.equal(relic("radiant"), 20);
  assert.equal(relic("intact"), 5);
  assert.equal(relic("flawless"), null);
  assert.equal(relic("exceptional"), null);
  assert.equal(relic(), null, "refinement not known: never the intact price");
  // The same before warframe.market's item list is in.
  assert.equal(saleMedian(m, none, sale("Axi A1 Relic", null, 20, { subtype: "radiant" })), 20);
  assert.equal(saleMedian(m, none, sale("Axi A1 Relic", null, 20)), null);
});

test("the maxed price at the maximum rank only; in between there is none", () => {
  for (const idx of [index, none]) {
    const of = (name: string, rank: number | null) => saleMedian(m, idx, sale(name, rank, 12));
    assert.equal(of("Condition Overload", 0), 9);
    assert.equal(of("Condition Overload", 3), null);
    assert.equal(of("Condition Overload", 4), null);
    assert.equal(of("Condition Overload", 5), 60);
    assert.equal(of("Arcane Energize", null), 14, "an arcane with no pips is unranked");
    assert.equal(of("Arcane Energize", 3), null);
    assert.equal(of("Arcane Energize", 5), 300);
    assert.equal(of("Lone Mod", 5), null, "maxed with no maxed price: never the unranked one");
    assert.equal(of("Nothing Known", 5), null, "a maximum rank nobody gave: not known to be maxed");
    assert.equal(of("Example Prime Barrel", null), 11);
  }
});

test("another variant than the one the daily price is for has none", () => {
  assert.equal(saleMedian(m, index, sale("Serration", 0, 3, { subtype: "regular" })), 3);
  assert.equal(saleMedian(m, index, sale("Serration", 0, 90, { subtype: "atragraph" })), null);
  assert.equal(saleMedian(m, none, sale("Serration", 0, 90, { subtype: "atragraph" })), null, "which variant is the first isn't known yet");
});

test("older sales: a kept median that was the intact relic's or the maxed copy's isn't shown", () => {
  assert.equal(saleMarket(m, index, sale("Axi A1 Relic", null, 20, { median: 5 })), null);
  assert.equal(saleMarket(m, index, sale("Condition Overload", 3, 12, { median: 60 })), null);
  assert.equal(saleMarket(m, index, sale("Arcane Energize", 3, 120, { median: 300 })), null);
  // A maxed copy's may be the unranked price, and nothing kept with it tells: none, however near
  // today's maxed price it is.
  for (const median of [4, 9, 20, 58, 60, 75]) {
    assert.equal(saleMarket(m, index, sale("Condition Overload", 5, 58, { median })), null);
    assert.equal(saleMarket(m, index, sale("Lone Mod", 5, 30, { median })), null);
  }
  // Marked as the maxed price: it stays as it was kept, not today's.
  assert.equal(saleMarket(m, index, sale("Condition Overload", 5, 70, { median: 75, medianRank: 5 })), 75);
  assert.equal(saleMarket(m, index, sale("Condition Overload", 5, 70, { median: 75, medianRank: 0 })), null, "marked for another rank");
  assert.equal(saleMarket(m, index, sale("Condition Overload", 0, 9, { median: 7 })), 7);
  assert.equal(saleMarket(m, index, sale("Example Prime Barrel", null, 9, { median: 8 })), 8);
  assert.equal(saleMarket(m, index, sale("Axi A1 Relic", null, 20, { median: 18, subtype: "radiant", medianSubtype: "radiant" })), 18);
  assert.equal(saleMarket(m, index, sale("Axi A1 Relic", null, 20, { median: 18, subtype: "radiant" })), null, "nothing says it is the radiant one's");
  // None kept: today's.
  assert.equal(saleMarket(m, index, sale("Example Prime Barrel", null, 9)), 11);
  assert.equal(saleMarket(m, index, sale("Condition Overload", 5, 58)), 60);
});

test("a veiled riven reads alike with or without its variant logged: one daily price, the cheaper variant's", () => {
  const riven = (name: string, more: Partial<Sale>) => sale(`${name} Riven Mod (Veiled)`, null, 30, more);
  const logged: Partial<Sale>[] = [{}, { subtype: "unrevealed" }, { subtype: "revealed" }];
  for (const idx of [index, none]) {
    assert.deepEqual(logged.map((x) => saleMedian(m, idx, riven("Rifle", x))), [30, 30, 30]);
    assert.deepEqual(logged.map((x) => saleMarket(m, idx, keepMedian(m, idx, riven("Rifle", x)))), [30, 30, 30]);
    assert.deepEqual(logged.map((x) => saleMarket(m, idx, riven("Rifle", { ...x, median: 28 }))), [28, 28, 28], "one an older version kept");
    // With no price it is the same dash, for the same reason.
    assert.deepEqual(logged.map((x) => saleMedian(m, idx, riven("Zaw", x))), [null, null, null]);
    for (const x of logged) assert.equal(noMedianWhy(m, idx, riven("Zaw", x)), "No daily price known for it.");
  }
});

test("a median an older version filled in for another refinement or variant isn't shown", () => {
  // What the version before refinements were kept did with every sale of the last two days that had none.
  const olderFill = (s: Sale): Sale => (s.median != null ? s : { ...s, median: m.price(s.item)! });
  const readBack = (s: Sale) => salesOf(JSON.parse(JSON.stringify([s])))[0];
  const there = (s: Sale) => readBack(olderFill(readBack(keepMedian(m, index, s))));
  for (const [name, subtype, filled] of [["Axi A1 Relic", "flawless", 5], ["Serration", "atragraph", 3], ["Example Receiver", "crafted", 5]] as const) {
    const back = there(sale(name, null, 9, { subtype }));
    assert.equal(back.median, filled, "the older version filled it in");
    for (const idx of [index, none]) assert.equal(saleMarket(m, idx, back), null, `${name} ${subtype}`);
    assert.match(noMedianWhy(m, index, back), /older version kept with it may be another (refinement|variant)'s/);
  }
  // One this version kept is left alone there, and shown here as it was kept.
  const radiant = there(sale("Axi A1 Relic", null, 18, { subtype: "radiant" }));
  assert.deepEqual([radiant.median, radiant.medianSubtype], [20, "radiant"]);
  assert.equal(saleMarket(m, index, radiant), 20);
  assert.equal(saleMarket(m, index, { ...radiant, subtype: "flawless" }), null, "kept for another refinement");
  // An intact relic's and a first variant's are what an older version kept too.
  assert.equal(saleMarket(m, index, sale("Axi A1 Relic", null, 5, { subtype: "intact", median: 6 })), 6);
  assert.equal(saleMarket(m, index, sale("Serration", 0, 5, { subtype: "regular", median: 4 })), 4);
  // Before warframe.market's list is in, which variant is the first isn't known.
  assert.equal(saleMarket(m, none, sale("Serration", 0, 5, { subtype: "regular", median: 4 })), null);
});

test("the refinement a median is for is read back whole, and goes with a damaged median", () => {
  const kept = sale("Axi A1 Relic", null, 20, { subtype: "radiant", median: 20, medianSubtype: "radiant" });
  assert.deepEqual(salesOf([kept]), [kept]);
  for (const bad of [5, null, {}, ""]) assert.equal("medianSubtype" in salesOf([{ ...kept, medianSubtype: bad }])[0], false);
  assert.equal("medianSubtype" in salesOf([{ ...kept, median: "20" }])[0], false, "nothing left for it to speak of");
});

test("a new sale's median is kept with the rank it is for", () => {
  const maxed = keepMedian(m, index, sale("Condition Overload", 5, 58));
  assert.deepEqual([maxed.median, maxed.medianRank], [60, 5]);
  assert.equal(saleMarket(m, index, maxed), 60);
  const plain = keepMedian(m, index, sale("Example Prime Barrel", null, 9));
  assert.deepEqual([plain.median, "medianRank" in plain], [11, false]);
  const between = sale("Condition Overload", 3, 12);
  assert.equal(keepMedian(m, index, between), between, "none to keep: the same sale");
});

test("a sculpture's median is the empty one's: none with stars in, nor when that isn't known", () => {
  const ay = (more: Partial<Sale>) => sale("Ayatan Example Sculpture", null, 25, more);
  for (const idx of [index, none]) {
    assert.equal(saleMedian(m, idx, ay({ stars: true })), null);
    assert.equal(saleMedian(m, idx, ay({})), null);
    assert.equal(saleMedian(m, idx, ay({ stars: false })), 6);
    // Kept by an older version, whatever was sold.
    assert.equal(saleMarket(m, idx, ay({ median: 6 })), null);
    assert.equal(saleMarket(m, idx, ay({ median: 7, stars: false })), 7);
  }
  assert.match(noMedianWhy(m, index, ay({ stars: true })), /empty one, and this one had stars in/);
  assert.match(noMedianWhy(m, index, ay({ median: 6 })), /stars in it wasn't logged/);
});

test("an item sold in variants has no median when which one sold wasn't logged", () => {
  for (const [name, rank, paid, median, first] of [["Serration", 0, 90, 3, "regular"], ["Serration", null, 90, 3, "regular"], ["Example Receiver", null, 25, 5, "blueprint"], ["Example Fish", null, 12, 4, "small"]] as const) {
    assert.equal(saleMedian(m, index, sale(name, rank, paid)), null, name);
    assert.equal(saleMarket(m, index, sale(name, rank, paid, { median })), null, `${name}: one an older version kept`);
    assert.match(noMedianWhy(m, index, sale(name, rank, paid, { median })), new RegExp(`variants \\(${first}, .*which one sold wasn't logged`));
    assert.equal(saleMedian(m, index, sale(name, rank, paid, { subtype: first })), median, "the one the price is for");
    assert.equal(saleMarket(m, index, sale(name, rank, paid, { subtype: first, median: 7 })), 7);
  }
  // One variant only: nothing to mix up. A veiled riven is compared as before.
  assert.equal(saleMedian(m, index, sale("Example Lens", null, 2)), 2);
  assert.equal(saleMedian(m, index, sale("Rifle Riven Mod (Veiled)", null, 30)), 30);
  assert.equal(saleMarket(m, index, sale("Rifle Riven Mod (Veiled)", null, 30, { median: 28 })), 28);
});

test("the 30-day figure leaves out sales with no median, and counts them", () => {
  const sales = [
    sale("Axi A1 Relic", null, 20, { subtype: "radiant" }),
    sale("Axi A1 Relic", null, 10, { subtype: "flawless" }),
    sale("Condition Overload", 3, 12, { median: 60 }),
    sale("Arcane Energize", 5, 150, { quantity: 2 }),
  ];
  const r = monthVsMedian(sales, (s) => saleMarket(m, index, s));
  assert.deepEqual(r, { share: 320 / 620, under: 1, without: 2 });
  assert.deepEqual(monthVsMedian(sales.slice(1, 3), (s) => saleMarket(m, index, s)), { share: null, under: 0, without: 2 });
});

test("why a sale has no median is said truly", () => {
  assert.match(noMedianWhy(m, index, sale("Axi A1 Relic", null, 20)), /refinement wasn't logged/);
  assert.match(noMedianWhy(m, index, sale("Axi A1 Relic", null, 20, { subtype: "flawless" })), /No daily price for a flawless one/);
  assert.match(noMedianWhy(m, index, sale("Condition Overload", 3, 12)), /Rank 3 of 5.*unranked and maxed/);
  assert.match(noMedianWhy(m, index, sale("Nothing Known", null, 12)), /No daily price known/);
  assert.match(noMedianWhy(m, index, sale("Condition Overload", 5, 58, { median: 60 })), /older version.*unranked/);
});

const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const listing = (id: string, itemId: string, platinum: number, quantity: number, subtype: string | null): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype, visible: true, updatedAt: null });
async function log(offered: TradeItem[], platinum: number, orders: MyOrder[]) {
  let sales: Sale[] = [];
  let listed = orders;
  const t: Trade = { uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum };
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x) => salesFromTrade(x, listed, index, m),
    orders: () => listed,
    sold: async (o, n) => {
      listed = listed.map((x) => (x.id === o.id ? { ...x, quantity: x.quantity - n } : x)).filter((x) => x.quantity > 0);
      return { quantity: n };
    },
    outcome: () => {},
    failed: (_k, e) => assert.fail(String(e)),
    now: () => AT * 1000 + 5000,
  };
  await markTrades([t], SESSION, io);
  return sales;
}
const relicLine = (name: string, count = 1): TradeItem => ({ name, rank: null, count });

test("a relic sold in a trade is logged with its refinement, listed or not, every copy", async () => {
  for (const r of ["Radiant", "Flawless", "Exceptional"]) {
    const kept = r.toLowerCase();
    const [marked] = await log([relicLine(`Axi A1 Relic [${r.toUpperCase()}]`)], 20, [listing("o", "axi", 20, 1, kept)]);
    assert.deepEqual([marked.item, marked.subtype, marked.unmarked], ["Axi A1 Relic", kept, undefined]);
    const [unlisted] = await log([relicLine(`Axi A1 Relic [${r}]`)], 20, []);
    assert.equal(unlisted.subtype, kept);
  }
  // 10p for three copies: two sales, at 3p and at 4p, both radiant.
  const split = await log([relicLine("Axi A1 Relic [Radiant]", 3)], 10, [listing("o", "axi", 3, 3, "radiant")]);
  assert.deepEqual(split.map((s) => [s.quantity, s.platinum, s.subtype]), [[2, 3, "radiant"], [1, 4, "radiant"]]);
  assert.equal(linePriced(sale("Axi A1 Relic", null, 3, { quantity: 2, subtype: "flawless" }), 1)[1].subtype, "flawless");
});

test("a refinement the log doesn't name is the matched listing's, else not known", async () => {
  const [matched] = await log([relicLine("Axi A1 Relic")], 5, [listing("o", "axi", 5, 1, null)]);
  assert.equal(matched.subtype, "intact", "a listing without one is intact");
  const [unmatched] = await log([relicLine("Axi A1 Relic")], 5, []);
  assert.equal("subtype" in unmatched, false);
  // Paid far from the listing's price: not that listing's copy, so not known either.
  const [far] = await log([relicLine("Axi A1 Relic")], 50, [listing("o", "axi", 5, 1, "intact")]);
  assert.equal("subtype" in far, false);
  const [mod0] = await log([{ name: "Condition Overload", rank: 0, count: 1 }], 9, []);
  assert.equal("subtype" in mod0, false, "nothing else gets one");
});

test("an item sold in variants: Sold on a listing keeps the listing's variant, a trade never names one, and its dash says so", async () => {
  const store = readFileSync("src/lib/marketStore.svelte.ts", "utf8");
  assert.match(store, /const subtype = listedVariant\(it, o\);\n\s*return \{ at, item: it\?\.name \?\? "order", rank: o\.rank, \.\.\.\(subtype \? \{ subtype \} : \{\}\)/, "Sold logs the listing's variant");
  for (const [id, name, rank, first, rest, median] of [["ser", "Serration", 0, "regular", "atragraph", 3], ["rec", "Example Receiver", null, "blueprint", "crafted", 5], ["fish", "Example Fish", null, "small", "medium, large", 4]] as const) {
    const o: MyOrder = { ...listing("o", id, median, 1, first), rank };
    // Sold on the listing: the player says it was this listing's copy.
    const byHand = sale(name, rank, median, { subtype: listedVariant(index.byId.get(id), o) });
    assert.equal(saleMarket(m, index, byHand), median, `${name}, Sold`);
    // The same listing closed by a trade: the game's log names no variant, and none is guessed from the listing.
    const [traded, ...more] = await log([{ name, rank, count: 1 }], median, [o]);
    assert.deepEqual([more.length, traded.item, traded.unmarked, "subtype" in traded, typeof traded.trade], [0, name, undefined, false, "string"], `${name}, traded`);
    assert.equal(saleMarket(m, index, traded), null);
    assert.equal(noMedianWhy(m, index, traded), `It comes in variants (${first}, ${rest}), and the game's log doesn't say which one was traded, so there's no price to compare with.`);
    // Logged by hand with no variant, the words stay: nothing was traded as far as the sale says.
    assert.match(noMedianWhy(m, index, sale(name, rank, median)), /which one sold wasn't logged/);
  }
});

test("the saved log keeps the refinement and drops a damaged one; a filled-in rank drops the unranked median", () => {
  const whole = sale("Axi A1 Relic", null, 20, { subtype: "radiant" });
  assert.deepEqual(salesOf([whole]), [whole]);
  for (const bad of [5, null, {}, ""]) assert.equal("subtype" in salesOf([{ ...whole, subtype: bad }])[0], false);
  const marked = sale("Condition Overload", 5, 58, { median: 60, medianRank: 5 });
  assert.deepEqual(salesOf([marked]), [marked]);
  for (const bad of ["5", null, 1.5, -1]) assert.equal("medianRank" in salesOf([{ ...marked, medianRank: bad }])[0], false);
  for (const stars of [true, false]) assert.equal(salesOf([{ ...whole, stars }])[0].stars, stars);
  assert.equal("stars" in salesOf([{ ...whole, stars: 1 }])[0], false);
  const [s] = ranksFilled([sale("Arcane Energize", null, 300, { trade: "k", median: 14 })], "k", [{ name: "Arcane Energize", rank: 5 }], () => undefined);
  assert.equal(s.rank, 5);
  assert.equal("median" in s, false);
});

test("the export has the refinement, and leaves out a median that wasn't for what was sold", () => {
  const sales = [sale("Axi A1 Relic", null, 20, { median: 5 }), sale("Axi A1 Relic", null, 20, { at: NOW + 1000, median: 18, subtype: "radiant", medianSubtype: "radiant" })];
  const rows = salesCsv(sales, (s) => (s.median != null && saleMarket(m, index, s) === s.median ? s.median : null)).trim().split("\n");
  assert.match(rows[0], /,median_then,source,variant$/);
  assert.match(rows[1], /,20,20,,by hand,$/);
  assert.match(rows[2], /,20,20,18,by hand,radiant$/);
  assert.match(salesCsv([sale("Ayatan Example Sculpture", null, 25, { stars: true })]), /,with stars\n$/);
});

test("Sales and the median kept with a new sale use that one rule", () => {
  const app = readFileSync("src/App.svelte", "utf8");
  const page = readFileSync("src/lib/tabs/Sales.svelte", "utf8");
  assert.match(app, /keepMedian\(m, index, s\)/);
  assert.match(page, /saleMarket\(model, mkt\.index, \{ \.\.\.s, item: itemOf\(s\) \}\)/);
  assert.match(page, /keepMedian\(model, mkt\.index, /);
  assert.match(page, /monthVsMedian\(month, market\)/);
  assert.doesNotMatch(page, /any rank above 0|Every sale near/);
});
