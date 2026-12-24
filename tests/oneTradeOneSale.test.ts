// One trade closes one listing, is counted once, and its notification is true: a sale by hand of
// one relic refinement and a trade of another are two sales; Stats finds the trade of a set, a
// refined relic or an imprint sold with a Sold click; a trade from before this run read the log
// closes nothing; "wasn't listed" is said only when it is so. The trades are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../src/lib/core/trades";
import { indexItems, salesCoveredByTrades, type MarketItem, type MyOrder } from "../src/lib/core/market";
import * as N from "../src/lib/core/saleNotice";
import { soldAfterUnmarked } from "../src/lib/core/soldMarks";
import { buildModel, type Model } from "../src/lib/core/model";
import type { Trade, TradeItem } from "../src/lib/core/types";
import type { Sale, TradeLogEntry } from "../src/lib/backend";

const REFINEMENTS = ["intact", "exceptional", "flawless", "radiant"];
const comp = (n: string, unique = `/Lotus/Types/Recipes/WarframeRecipes/NekrosPrime${n}Blueprint`) => ({ uniqueName: unique, name: n, ducats: 45, itemCount: 1 });
const m = buildModel({
  observed_at: 1, inventory: [], relics: [], prices: { prices: {}, max_rank_prices: {} },
  catalog: [{ uniqueName: "/Lotus/Powersuits/Nekros/NekrosPrime", name: "Nekros Prime", category: "Warframes", masterable: true, isPrime: true, components: [comp("Blueprint", "/Lotus/Types/Recipes/WarframeRecipes/NekrosPrimeBlueprint"), comp("Chassis"), comp("Systems")] }],
} as unknown as Parameters<typeof buildModel>[0]);
const PARTS = ["Nekros Prime Blueprint", "Nekros Prime Chassis Blueprint", "Nekros Prime Systems Blueprint"];
const SET = "Nekros Prime Set";
const items: MarketItem[] = [
  { id: "axi", slug: "axi_a1_relic", gameRef: "/R/AxiA1", name: "Axi A1 Relic", maxRank: null, subtypes: REFINEMENTS, tags: ["relic"] },
  { id: "co", slug: "condition_overload", gameRef: "/M/CO", name: "Condition Overload", maxRank: 5, subtypes: null, tags: ["mod"] },
  { id: "arc", slug: "arcane_energize", gameRef: "/A/E", name: "Arcane Energize", maxRank: 5, subtypes: null, tags: ["arcane_enhancement"] },
  { id: "gem", slug: "gem", gameRef: "/Gem", name: "Example Gem", maxRank: null, subtypes: null, tags: ["gem"] },
  { id: "imp", slug: "huras_kubrow_imprint", gameRef: "/K/HurasPowerSuit", name: "Huras Kubrow Imprint", maxRank: null, subtypes: null, tags: ["imprint"] },
  { id: "set", slug: "nekros_prime_set", gameRef: "/S/Set", name: SET, maxRank: null, subtypes: null, tags: ["set", "prime"] },
  ...PARTS.map((name, i) => ({ id: `p${i}`, slug: `p${i}`, gameRef: null, name, maxRank: null, subtypes: null, tags: ["prime"] })),
];
const index = indexItems(items);
const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const order = (id: string, itemId: string, platinum: number, quantity = 1, more: Partial<MyOrder> = {}): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null, ...more });
const line = (name: string, count = 1, rank: number | null = null): TradeItem => ({ name, rank, count });
const trade = (offered: TradeItem[], platinum: number, more: Partial<Trade> = {}): Trade => ({ uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum, ...more });

/** Marks one trade; `sold` takes no more than the listing holds, as the store's does. */
async function mark(t: Trade, orders: MyOrder[], log: Sale[] = [], o: { model?: Model | null; leave?: boolean; goneBeforeMark?: boolean } = {}) {
  let sales = log;
  let listed = orders;
  const sent: [string, number][] = [];
  let lines: N.SoldLine[] | null = null;
  const io: T.TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x) => {
      const out = T.salesFromTrade(x, listed, index, o.model ?? null);
      if (o.goneBeforeMark) listed = [];
      return out;
    },
    orders: () => listed,
    sold: async (x, want) => {
      const n = Math.min(want, listed.find((y) => y.id === x.id)!.quantity);
      sent.push([x.id, n]);
      listed = listed.map((y) => (y.id === x.id ? { ...y, quantity: y.quantity - n } : y)).filter((y) => y.quantity > 0);
      return { quantity: n };
    },
    outcome: (_k, l) => (lines = l),
    failed: (_k, e) => assert.fail(String(e)),
    now: () => AT * 1000 + 5000,
  };
  await T.markTrades([t], SESSION, io, new Set(o.leave ? [T.tradeKey(SESSION, t)] : []));
  return { sales, sent, lines: lines as N.SoldLine[] | null, notice: N.saleNotice(t, lines).body };
}
/** What a Sold on this listing asks a minute after the trade. */
const asks = (o: MyOrder, sales: Sale[]) => soldAfterUnmarked({ id: o.id, name: items.find((i) => i.id === o.itemId)!.name, rank: o.rank, subtype: o.subtype }, sales, [], AT * 1000 + 60_000);
const hand = (item: string, more: Partial<Sale> = {}): Sale => ({ at: AT * 1000 - 120_000, item, rank: null, quantity: 1, platinum: 5, ...more });

// ---------------------------------------------------------------- two refinements

const intactUp = order("i", "axi", 5, 1, { subtype: "intact" });
const radiantUp = order("r", "axi", 20, 1, { subtype: "radiant" });

test("an intact relic marked Sold and a radiant one traded minutes later are two sales, and the radiant listing closes", async () => {
  const r = await mark(trade([line("Axi A1 Relic [Radiant]")], 20), [intactUp, radiantUp], [hand("Axi A1 Relic", { subtype: "intact" })]);
  assert.deepEqual(r.sent, [["r", 1]]);
  assert.deepEqual(r.sales.map((s) => [s.subtype, s.quantity, s.platinum, !!s.trade]), [["radiant", 1, 20, true], ["intact", 1, 5, false]]);
});

test("one of each in one trade, one of them marked Sold before: each line takes its own, in either order, whatever the log calls the intact one", async () => {
  for (const by of ["intact", "radiant"])
    for (const name of ["Axi A1 Relic", "Axi A1 Relic [Intact]"])
      for (const radiantFirst of [true, false]) {
        const two = [line("Axi A1 Relic [Radiant]"), line(name)];
        // The other refinement is still up, with one more copy of it than was traded.
        const up = by === "intact" ? [intactUp, { ...radiantUp, quantity: 2 }] : [{ ...intactUp, quantity: 2 }, radiantUp];
        const r = await mark(trade(radiantFirst ? two : two.reverse(), 25), up, [hand("Axi A1 Relic", { subtype: by, platinum: by === "intact" ? 5 : 20 })]);
        const what = `${by} by hand, "${name}", radiant ${radiantFirst ? "first" : "last"}`;
        assert.equal(r.sent.filter(([id]) => id === (by === "intact" ? "i" : "r")).length, 0, `${what}: the one sold by hand isn't marked again`);
        assert.equal(r.sales.reduce((n, s) => n + s.quantity, 0), 2, `${what}: two copies sold, two in the log`);
        // The named line always finds its listing; an unnamed one only when a single intact listing is up.
        if (by === "intact") assert.deepEqual(r.sent, [["r", 1]], what);
        assert.deepEqual(r.lines!.map((l) => l.name), ["Axi A1 Relic", "Axi A1 Relic"]);
        assert.equal(r.lines![radiantFirst === (by === "radiant") ? 0 : 1].outcome, by === "intact" && name === "Axi A1 Relic" ? "hand guess listed" : "hand", `${what}: said beside the line it was`);
      }
});

test("a refinement not known on either side matches as before, and a known one goes before it", async () => {
  // The log names none.
  assert.deepEqual((await mark(trade([line("Axi A1 Relic")], 5), [intactUp], [hand("Axi A1 Relic", { subtype: "radiant" })])).sent, []);
  // The sale logged by hand has none (typed on Sales, or an older version's).
  assert.deepEqual((await mark(trade([line("Axi A1 Relic [Radiant]")], 20), [radiantUp], [hand("Axi A1 Relic")])).sent, []);
  // Both in the log: the radiant one is the radiant line's, so the other is left for the intact line.
  const log = [hand("Axi A1 Relic", { at: AT * 1000 }), hand("Axi A1 Relic", { subtype: "radiant" })];
  const r = await mark(trade([line("Axi A1 Relic [Radiant]"), line("Axi A1 Relic [Intact]")], 25), [intactUp, radiantUp], log);
  assert.deepEqual(r.sent, []);
  assert.ok(r.sales.every((s) => s.trade), "both claimed");
});

test("a trade of two refinements handled twice logs and marks nothing the second time, even claimed crosswise by an older version", async () => {
  const t = trade([line("Axi A1 Relic [Radiant]"), line("Axi A1 Relic [Intact]")], 25);
  const key = T.tradeKey(SESSION, t);
  const log = [hand("Axi A1 Relic", { subtype: "intact", trade: key }), hand("Axi A1 Relic", { subtype: "intact", trade: key, at: AT * 1000 })];
  const r = await mark(t, [intactUp, radiantUp], log);
  assert.deepEqual([r.sent, r.sales], [[], log]);
});

// ---------------------------------------------------------------- Stats

const entry = (offered: TradeItem[], platIn: number, more: Partial<TradeLogEntry> = {}): TradeLogEntry => ({ key: "s|1", at: AT * 1000, partner: "ExampleBuyer", offered, received: [], platOut: 0, platIn, ...more });
/** Stats' revenue as Stats.svelte adds it. */
function revenue(sales: Sale[], trades: TradeLogEntry[]) {
  const reading = (T as unknown as { tradeReading?: (m: Model, i: typeof index) => never }).tradeReading?.(m, index);
  const covered = (salesCoveredByTrades as (s: Sale[], t: TradeLogEntry[], r?: never) => Map<Sale, number>)(sales, trades, reading);
  return trades.reduce((n, t) => n + t.platIn, 0) + sales.reduce((n, s) => n + (s.quantity - (covered.get(s) ?? 0)) * s.platinum, 0);
}
const whole = PARTS.map((p) => line(p));

test("Stats counts a set, a refined relic and an imprint sold with a Sold click once", () => {
  assert.equal(revenue([hand(SET, { platinum: 80 })], [entry(whole, 80)]), 80);
  assert.equal(revenue([hand(SET, { platinum: 80, quantity: 2 })], [entry(PARTS.map((p) => line(p, 2)), 160)]), 160, "two sets in one trade");
  assert.equal(revenue([hand("Axi A1 Relic", { subtype: "radiant", platinum: 20 })], [entry([line("Axi A1 Relic [Radiant]")], 20)]), 20);
  assert.equal(revenue([hand("Axi A1 Relic", { platinum: 20 })], [entry([line("Axi A1 Relic [Radiant]")], 20)]), 20, "logged with no refinement");
  assert.equal(revenue([hand("Huras Kubrow Imprint", { platinum: 30 })], [entry([line("Imprint of Biscuit")], 30)]), 30);
});

test("Stats keeps what is another sale: another refinement, part of a set, a set beside parts sold on their own", () => {
  assert.equal(revenue([hand("Axi A1 Relic", { subtype: "intact", platinum: 5 })], [entry([line("Axi A1 Relic [Radiant]")], 20)]), 25);
  assert.equal(revenue([hand(SET, { platinum: 80 })], [entry(whole.slice(1), 40)]), 120, "two of three parts are no set");
  assert.equal(revenue([hand("Example Gem", { platinum: 7 })], [entry([line("Imprint of Biscuit")], 30)]), 37);
  // The parts were sold with a click each; the set was another sale, hours later.
  const parts = PARTS.map((p) => hand(p, { platinum: 16 }));
  const set = hand(SET, { platinum: 80, at: AT * 1000 + 5 * 3_600_000 });
  assert.equal(revenue([...parts, set], [entry(whole, 48)]), 128, "a trade's copies are counted once, as parts or as a set");
  assert.equal(revenue([...parts, set], [entry(whole, 48), entry(whole, 80, { key: "s|2", at: set.at })]), 128);
  // The set's trade, and a part left over in it.
  assert.equal(revenue([hand(SET, { platinum: 80 }), hand(PARTS[1], { platinum: 10 })], [entry([line(PARTS[0]), line(PARTS[1], 2), line(PARTS[2])], 90)]), 90);
});

test("Stats: a radiant sale takes the line that names it, so an intact one is left the other", () => {
  const both = [hand("Axi A1 Relic", { subtype: "radiant", platinum: 20 }), hand("Axi A1 Relic", { subtype: "intact" })];
  for (const lines of [[line("Axi A1 Relic"), line("Axi A1 Relic [Radiant]")], [line("Axi A1 Relic [Radiant]"), line("Axi A1 Relic")]])
    for (const sales of [both, [...both].reverse()]) assert.equal(revenue(sales, [entry(lines, 25)]), 25);
});

test("Stats.svelte gives the names' reading", () => {
  const stats = readFileSync(new URL("../src/lib/tabs/Stats.svelte", import.meta.url), "utf8");
  assert.match(stats, /salesCoveredByTrades\(settings\.market\.sales, .+, tradeReading\(model, mkt\.index\)\)/);
});

// ---------------------------------------------------------------- made before this run read the log

type Marked = ReturnType<typeof T.tradesToMark> & { before?: Trade[] };
const toMark = T.tradesToMark as (...a: unknown[]) => Marked;
const NOW = AT * 1000 + 600_000;

test("a trade made before this run read the game's log is logged, not marked; one made since is marked", () => {
  const t = trade([line("Example Gem")], 20);
  const key = T.tradeKey(SESSION, t);
  // Already in the log at the first read of it.
  const was = toMark([t], SESSION, [], NOW, true, false, { at: NOW - 1000, had: new Set([key]) });
  assert.deepEqual([was.recent, was.before, was.fresh], [[], [t], [key]]);
  // Written to the log a little after that read, with a time from before it.
  const late = toMark([t], SESSION, [], NOW, false, true, { at: NOW - 1000, had: new Set() });
  assert.deepEqual([late.recent, late.before], [[], [t]]);
  // Made since, however long the listings took to come.
  const since = toMark([t], SESSION, [], NOW, true, true, { at: AT * 1000 - 5000, had: new Set() });
  assert.deepEqual([since.recent, since.before], [[t], []]);
  // When this run read the log isn't known: not marked.
  assert.deepEqual(toMark([t], SESSION, [], NOW, false, false, { at: null, had: new Set() }).recent, []);
  // Over half an hour old: neither, as before.
  const old = toMark([t], SESSION, [], AT * 1000 + 31 * 60_000, true, false, { at: NOW, had: new Set([key]) });
  assert.deepEqual([old.recent, old.before], [[], []]);
  // One with no time goes by the reads, as before.
  const untimed = { ...t, at: null };
  assert.deepEqual(toMark([untimed], SESSION, [], NOW, false, false, { at: NOW - 1000, had: new Set() }).recent, [untimed]);
  assert.deepEqual(toMark([untimed], SESSION, [], NOW, true, false, { at: NOW - 1000, had: new Set([key]) }).before, []);
});

test("a sale from before is logged with its listing left, and the notification says why", async () => {
  const up = order("g", "gem", 20, 2);
  const r = await mark(trade([line("Example Gem")], 20), [up], [], { leave: true });
  assert.deepEqual(r.sent, []);
  assert.equal(r.sales.length, 1);
  assert.match(r.notice, /made before MyOrbiter read the game's log/);
  assert.doesNotMatch(r.notice, /gave this trade no time/);
  assert.equal(asks(up, r.sales)?.count, 1, "Sold on it asks whether it is this sale");
  // One the log gave no time says that.
  assert.match((await mark(trade([line("Example Gem")], 20, { at: null }), [up], [], { leave: true })).notice, /gave this trade no time/);
});

test("App.svelte notes each session's first read before it waits for the listings, and leaves the trades from before", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  const noted = app.indexOf("tradeSessionsFirst.set(read!");
  assert.ok(noted > 0 && noted < app.indexOf("if (!trades.length || !mkt.linked || mkt.ordersAt == null"), "before the wait");
  assert.match(app, /const acting = settings\.market\.autoTrades \? \[\.\.\.before, \.\.\.recent, \.\.\.untimed\] : \[\];/);
  assert.match(app, /const leave = new Set\(\[\.\.\.before, \.\.\.untimed\]\.map/);
});

// ---------------------------------------------------------------- "wasn't listed"

test("a listing the price kept from closing is told as listed, with the price as the reason and Sold to press", async () => {
  const up = order("c", "co", 15, 6, { rank: 0 });
  const r = await mark(trade([line("Condition Overload", 6, 0)], 40), [up]);
  assert.deepEqual(r.sent, []);
  assert.doesNotMatch(r.notice, /listed on warframe\.market\.$/);
  assert.match(r.notice, /not marked sold.*under half, or over double/);
  assert.match(r.notice, /Sold on it in Orders in the next ten minutes asks/);
  assert.equal(asks(up, r.sales)?.count, 6, "and it does ask");
});

test("listed, but not surely the copy sold: told so, and Sold asks", async () => {
  const cases: [string, Trade, MyOrder[]][] = [
    ["a refinement the log didn't name", trade([line("Axi A1 Relic")], 20), [radiantUp]],
    ["two listings, neither at the price paid", trade([line("Example Gem")], 17), [order("a", "gem", 15), order("b", "gem", 20)]],
    ["an imprint known by its pet's name", trade([line("Imprint of Huras Kubrow")], 30), [order("h", "imp", 30)]],
  ];
  for (const [what, t, orders] of cases) {
    const r = await mark(t, orders);
    assert.deepEqual(r.sent, [], what);
    assert.doesNotMatch(r.notice, /wasn't listed/, what);
    assert.match(r.notice, /can't be sure.*Sold on it in Orders in the next ten minutes asks/, what);
    for (const o of orders) assert.equal(asks(o, r.sales)?.count, 1, what);
  }
});

test("where Sold wouldn't ask, the player isn't told that it does", async () => {
  // No rank in the log, one listing at rank 5, paid far under it.
  const five = order("c", "co", 100, 1, { rank: 5 });
  const r = await mark(trade([line("Condition Overload")], 10), [five]);
  assert.equal(asks(five, r.sales), null);
  assert.match(r.notice, /under half, or over double.*lower or remove that listing in Orders/);
  assert.doesNotMatch(r.notice, /asks whether|wasn't listed/);
  // An imprint named by a pet whose breed isn't known.
  const huras = order("h", "imp", 30);
  const i = await mark(trade([line("Imprint of Biscuit")], 30), [huras]);
  assert.equal(asks(huras, i.sales), null);
  assert.match(i.notice, /can't be sure.*lower or remove that listing in Orders/);
  // A set's parts before any inventory was read: the set listed can't be told.
  const s = await mark(trade(whole, 80), [order("s", "set", 80)]);
  assert.doesNotMatch(s.notice, /weren't listed/);
});

test("listed only at another rank or refinement: said so; listed at none: wasn't listed", async () => {
  for (const [t, o] of [[trade([line("Arcane Energize")], 20), order("e", "arc", 100, 1, { rank: 5 })], [trade([line("Axi A1 Relic [Radiant]")], 20), intactUp]] as const) {
    const r = await mark(t, [o]);
    assert.deepEqual(r.sent, []);
    assert.match(r.notice, /listed only at another rank or refinement/);
    assert.equal(asks(o, r.sales), null);
  }
  assert.equal((await mark(trade([line("Example Gem")], 20), [intactUp])).notice, "Logged; it wasn't listed on warframe.market.");
  assert.equal((await mark(trade([line("Example Gem")], 20), [{ ...order("w", "gem", 20), type: "buy" }])).notice, "Logged; it wasn't listed on warframe.market.");
  assert.equal((await mark(trade([line(PARTS[1])], 20), [order("s", "set", 80)], [], { model: m })).notice, "Logged; it wasn't listed on warframe.market.", "a part alone is no set");
});

test("a listing that went before it was marked isn't told as never listed", async () => {
  const r = await mark(trade([line("Example Gem")], 20), [order("g", "gem", 20)], [], { goneBeforeMark: true });
  assert.match(r.notice, /no longer among your listings/);
  // Several items: said beside each.
  const two = await mark(trade([line("Example Gem"), line("Axi A1 Relic")], 25), [order("g", "gem", 20), radiantUp]);
  assert.equal(two.notice, "Example Gem (marked sold)\nAxi A1 Relic (not marked sold: not sure which)");
});

test("the notification opens Orders when there is something to do there, else Sales", () => {
  const page = (N as unknown as { saleNoticePage: (l: N.SoldLine[] | null) => string }).saleNoticePage;
  assert.equal(typeof page, "function");
  const l = (outcome: string) => ({ ...line("Example Gem"), outcome }) as N.SoldLine;
  for (const o of ["price", "price unasked", "which", "which unasked", "left", "left before", "left before unasked", "still listed", "unclear", "unsure"]) assert.equal(page([l("marked"), l(o)]), "market", o);
  for (const o of ["marked", "not listed", "other copy", "hand", "hand guess", "riven", "gone"]) assert.equal(page([l(o)]), "sales", o);
  assert.equal(page([{ ...l("marked"), short: { marked: 1, of: 2 } }]), "market");
  assert.equal(page(null), "sales");
});

// ---------------------------------------------------------------- words that promise no more than is known

test("a sale by hand taken for the trade's on a guess is told as one, a sure match as in the log", async () => {
  const said = async (name: string, by: Sale) => {
    const r = await mark(trade([line(name)], 60), [], [by]);
    assert.equal(r.sales.length, 1, "not logged again");
    return r.notice;
  };
  // Another breed for all the log says, and a refinement only one side names.
  for (const [name, by] of [
    ["Imprint of Biscuit", hand("Huras Kubrow Imprint")],
    ["Axi A1 Relic", hand("Axi A1 Relic", { subtype: "radiant" })],
    ["Axi A1 Relic [Radiant]", hand("Axi A1 Relic")],
  ] as const) {
    const words = await said(name, by);
    assert.match(words, /^Taken for the sale you logged by hand/, name);
    assert.doesNotMatch(words, /Already in your sales log/, name);
  }
  assert.equal(await said("Axi A1 Relic [Radiant]", hand("Axi A1 Relic", { subtype: "radiant" })), "Already in your sales log.");
  assert.equal(await said("Example Gem", hand("Example Gem")), "Already in your sales log.");
  // Logged by the trade itself, handled again: no guess, whatever the refinement.
  const t = trade([line("Axi A1 Relic")], 5);
  assert.equal((await mark(t, [], [hand("Axi A1 Relic", { subtype: "intact", trade: T.tradeKey(SESSION, t) })])).notice, "Already in your sales log.");
  const two = await mark(trade([line("Imprint of Biscuit"), line("Example Gem")], 60), [], [hand("Huras Kubrow Imprint")]);
  assert.equal(two.notice, "Imprint of Biscuit (taken for a sale logged by hand)\nExample Gem (not listed)");
});

test("Sold is said to ask only when it does on every listing the sale may have been", async () => {
  const [zero, five] = [order("z", "co", 15, 1, { rank: 0 }), order("f", "co", 100, 1, { rank: 5 })];
  // No rank in the log: either may be it, and Sold on the maxed one wouldn't ask.
  const r = await mark(trade([line("Condition Overload")], 15), [zero, five]);
  assert.deepEqual(r.sent, []);
  assert.equal(asks(five, r.sales), null);
  assert.match(r.notice, /can't be sure.*lower or remove that listing in Orders/);
  assert.doesNotMatch(r.notice, /asks whether|would log/);
  // The log names rank 0: the maxed one can't be it, so it doesn't count.
  const dear = await mark(trade([line("Condition Overload", 1, 0)], 40), [zero, five]);
  assert.match(dear.notice, /under half, or over double.*Sold on it in Orders in the next ten minutes asks/);
  const which = await mark(trade([line("Condition Overload", 1, 0)], 17), [zero, { ...zero, id: "z2", platinum: 20 }, five]);
  assert.match(which.notice, /can't be sure.*Sold on it in Orders in the next ten minutes asks/);
  for (const o of [zero, { ...zero, id: "z2" }]) assert.equal(asks(o, which.sales)?.count, 1);
  // From before this run, with no rank in the log and one maxed listing: left, and Sold on it wouldn't ask.
  const left = await mark(trade([line("Condition Overload")], 100), [five], [], { leave: true });
  assert.equal(asks(five, left.sales), null);
  assert.match(left.notice, /made before MyOrbiter read the game's log.*lower or remove that listing in Orders/);
  assert.doesNotMatch(left.notice, /asks whether/);
});
