// A trade never closes a listing that still has its copy: a set marked Sold by hand before its
// trade is read isn't taken for its loose parts, and a trade made while MyOrbiter wasn't signed in
// is logged with its listing left. When it isn't sure, it says what to do. The trades are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../src/lib/core/trades";
import * as N from "../src/lib/core/saleNotice";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { soldAfterUnmarked } from "../src/lib/core/soldMarks";
import { buildModel, type Model } from "../src/lib/core/model";
import type { Trade, TradeItem } from "../src/lib/core/types";
import { emptyBundle, type Sale } from "../src/lib/backend";

const comp = (n: string, unique = `/Lotus/Types/Recipes/WarframeRecipes/NekrosPrime${n}Blueprint`) => ({ uniqueName: unique, name: n, ducats: 45, itemCount: 1 });
const model = buildModel({
  observed_at: 1, inventory: [], relics: [], prices: { prices: {}, max_rank_prices: {} },
  catalog: [{ uniqueName: "/Lotus/Powersuits/Nekros/NekrosPrime", name: "Nekros Prime", category: "Warframes", masterable: true, isPrime: true, components: [comp("Blueprint", "/Lotus/Types/Recipes/WarframeRecipes/NekrosPrimeBlueprint"), comp("Chassis"), comp("Systems")] }],
} as unknown as Parameters<typeof buildModel>[0]);
const PARTS = ["Nekros Prime Blueprint", "Nekros Prime Chassis Blueprint", "Nekros Prime Systems Blueprint"];
const SET = "Nekros Prime Set";
const items: MarketItem[] = [
  { id: "axi", slug: "axi_a1_relic", gameRef: "/R/AxiA1", name: "Axi A1 Relic", maxRank: null, subtypes: ["intact", "exceptional", "flawless", "radiant"], tags: ["relic"] },
  { id: "co", slug: "condition_overload", gameRef: "/M/CO", name: "Condition Overload", maxRank: 5, subtypes: null, tags: ["mod"] },
  { id: "gem", slug: "gem", gameRef: "/Gem", name: "Example Gem", maxRank: null, subtypes: null, tags: ["gem"] },
  { id: "imp", slug: "huras_kubrow_imprint", gameRef: "/I/Huras", name: "Huras Kubrow Imprint", maxRank: null, subtypes: null, tags: ["imprint"] },
  { id: "set", slug: "nekros_prime_set", gameRef: "/S/Set", name: SET, maxRank: null, subtypes: null, tags: ["set", "prime"] },
  ...PARTS.map((name, i) => ({ id: `p${i}`, slug: `p${i}`, gameRef: null, name, maxRank: null, subtypes: null, tags: ["prime"] })),
];
const index = indexItems(items);
const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const NOW = AT * 1000 + 5000;
const order = (id: string, itemId: string, platinum: number, quantity = 1, more: Partial<MyOrder> = {}): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null, ...more });
const line = (name: string, count = 1, rank: number | null = null): TradeItem => ({ name, rank, count });
const trade = (offered: TradeItem[], platinum: number, more: Partial<Trade> = {}): Trade => ({ uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum, ...more });
/** A sale as a Sold click on Orders logs it. */
const hand = (item: string, more: Partial<Sale> = {}): Sale => ({ at: AT * 1000 - 120_000, item, rank: null, quantity: 1, platinum: 80, ...more });
const whole = (n = 1) => PARTS.map((p) => line(p, n));
const chassis = order("c", "p1", 15);

async function mark(t: Trade, orders: MyOrder[], log: Sale[] = [], o: { model?: Model | null; leave?: boolean; soldOut?: { answered: Sale | "refused"; back?: MyOrder[] } } = {}) {
  let sales = log;
  let listed = orders;
  // A Sold from Orders on its way: its listing is lowered already, its sale logged only once
  // warframe.market answers, a few turns after its record goes (Orders.svelte's sendSale).
  let out = !!o.soldOut;
  if (o.soldOut)
    setTimeout(async () => {
      const { answered, back } = o.soldOut!;
      if (back) listed = back;
      out = false;
      for (let i = 0; i < 5; i++) await null;
      if (answered !== "refused") sales = [answered, ...sales];
    }, 30);
  const sent: [string, number][] = [];
  let lines: N.SoldLine[] | null = null;
  await T.markTrades([t], SESSION, {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x: Trade, soldByHand?: (name: string) => boolean) => (T.salesFromTrade as (...a: unknown[]) => T.TradeSale[] | null)(x, listed, index, o.model === undefined ? model : o.model, null, null, soldByHand),
    orders: () => listed,
    sold: async (x, want) => {
      const n = Math.min(want, listed.find((y) => y.id === x.id)!.quantity);
      sent.push([x.id, n]);
      listed = listed.map((y) => (y.id === x.id ? { ...y, quantity: y.quantity - n } : y)).filter((y) => y.quantity > 0);
      return { quantity: n };
    },
    soldOut: () => out,
    outcome: (_k, l) => (lines = l),
    failed: (_k, e) => assert.fail(String(e)),
    now: () => NOW,
  } as T.TradeMarking, new Set(o.leave ? [T.tradeKey(SESSION, t)] : []));
  if (o.soldOut) await new Promise((r) => setTimeout(r, 60));
  return { sales, sent, lines: lines as N.SoldLine[] | null, notice: N.saleNotice(t, lines).body };
}
const asks = (o: MyOrder, sales: Sale[]) => soldAfterUnmarked({ id: o.id, name: items.find((i) => i.id === o.itemId)!.name, rank: o.rank, subtype: o.subtype }, sales, [], NOW + 60_000);
const TWICE = /in your sales log twice/;
const copies = (sales: Sale[]) => sales.map((s) => [s.item, s.quantity, s.platinum, !!s.trade]);

// ---------------------------------------------------------------- a set sold by hand

test("a set marked Sold before its trade is read: the loose part's listing stays, and the sale is logged once", async () => {
  const r = await mark(trade(whole(), 80), [chassis], [hand(SET)]);
  assert.deepEqual(r.sent, []);
  assert.deepEqual(copies(r.sales), [[SET, 1, 80, true]]);
  assert.equal(r.notice, "Already in your sales log.");
  // Handled again: still that sale.
  const again = await mark(trade(whole(), 80), [chassis], r.sales);
  assert.deepEqual([again.sent, again.sales], [[], r.sales]);
});

test("a part traded beside the set sold by hand is a sale of its own", async () => {
  const r = await mark(trade([line(PARTS[0]), line(PARTS[1], 2), line(PARTS[2])], 95), [{ ...chassis, quantity: 2 }], [hand(SET)]);
  assert.deepEqual(r.sent, [["c", 1]]);
  assert.deepEqual(r.sales.map((s) => [s.item, s.quantity]), [[PARTS[1], 1], [SET, 1]]);
});

test("the parts sold one by one still close their listings: no set sold by hand near, one already a trade's, or a part missing", async () => {
  for (const [what, offered, log] of [
    ["none", whole(), []],
    ["over ten minutes before", whole(), [hand(SET, { at: AT * 1000 - 11 * 60_000 })]],
    ["another trade's", whole(), [hand(SET, { trade: "other|1" })]],
    ["a part missing", whole().slice(1), [hand(SET)]],
  ] as [string, TradeItem[], Sale[]][]) {
    const r = await mark(trade(offered, 80), [chassis], log);
    assert.deepEqual(r.sent, [["c", 1]], what);
  }
});

test("two sets traded, one sold by hand: the other is logged, nothing is closed, and the player is told to look", async () => {
  const r = await mark(trade(whole(2), 160), [{ ...chassis, quantity: 2 }], [hand(SET)]);
  assert.deepEqual(r.sent, []);
  assert.deepEqual(copies(r.sales), [[SET, 1, 80, true], [SET, 1, 80, true]]);
  assert.match(r.notice, /can't be sure.*lower or remove that listing in Orders/);
});

test("a set sold by hand before any inventory was read: which parts make it isn't known, so nothing is closed and the player is told", async () => {
  const r = await mark(trade(whole(), 80), [chassis], [hand(SET)], { model: null });
  assert.deepEqual(r.sent, []);
  assert.match(r.notice, /Nekros Prime Chassis Blueprint \(not marked sold: not sure which\)/);
  assert.equal(asks(chassis, r.sales)?.count, 1);
  assert.match(r.notice, TWICE);
  // Another set's sale has no say.
  assert.deepEqual((await mark(trade([line(PARTS[1])], 15), [chassis], [hand("Mag Prime Set")], { model: null })).sent, [["c", 1]]);
});

test("the parts of a set the item list doesn't have, or has without its parts, are held the same, and the player is told it may be logged twice", async () => {
  const none = buildModel(emptyBundle() as unknown as Parameters<typeof buildModel>[0]);
  const bare = buildModel({ observed_at: 1, inventory: [], relics: [], prices: { prices: {}, max_rank_prices: {} }, catalog: [{ uniqueName: "/Lotus/Powersuits/Nekros/NekrosPrime", name: "Nekros Prime", category: "Warframes", masterable: true, isPrime: true }] } as unknown as Parameters<typeof buildModel>[0]);
  for (const [what, m] of [["none read", none], ["no parts", bare]] as const) {
    const r = await mark(trade(whole(), 80), [chassis], [hand(SET)], { model: m });
    assert.deepEqual(r.sent, [], what);
    assert.match(r.notice, TWICE, what);
    assert.equal(N.saleNoticePage(r.lines), "market");
    // With no part listed the sale may be in the log twice all the same, and it is told late too.
    const unlisted = await mark(trade(whole(), 80), [], [hand(SET)], { model: m });
    assert.match(unlisted.notice, /weren't listed[^]*/, what);
    assert.match(unlisted.notice, TWICE, what);
    const late = N.lateSaleNotice(trade(whole(), 80), unlisted.lines!);
    assert.deepEqual([late.again, late.to, late.title.split(":")[0]], [true, "sales", "Check your sales log"], what);
    // No set sold by hand: the parts sell from their listings.
    const parts = await mark(trade(whole(), 80), [chassis], [], { model: m });
    assert.deepEqual(parts.sent, [["c", 1]], what);
    assert.doesNotMatch(parts.notice, TWICE, what);
  }
});

test("a set whose parts don't carry its whole name, or not all its name: held too", async () => {
  const more = indexItems([
    { id: "kset", slug: "kset", gameRef: null, name: "Kavasa Prime Kubrow Collar Set", maxRank: null, subtypes: null, tags: ["prime", "set"] },
    { id: "buckle", slug: "buckle", gameRef: null, name: "Kavasa Prime Buckle", maxRank: null, subtypes: null, tags: ["prime", "component"] },
    { id: "akset", slug: "akset", gameRef: null, name: "Aklex Prime Set", maxRank: null, subtypes: null, tags: ["prime", "set"] },
    { id: "link", slug: "link", gameRef: null, name: "Aklex Prime Link", maxRank: null, subtypes: null, tags: ["prime", "component"] },
    { id: "barrel", slug: "barrel", gameRef: null, name: "Lex Prime Barrel", maxRank: null, subtypes: null, tags: ["prime", "component"] },
    { id: "gem", slug: "gem", gameRef: "/Gem", name: "Example Gem", maxRank: null, subtypes: null, tags: ["gem"] },
  ] as MarketItem[]);
  const held = (names: string[], set: string, orders: MyOrder[]) => (T.salesFromTrade as (...a: unknown[]) => T.TradeSale[])(trade(names.map((n) => line(n)), 40), orders, more, null, null, null, (n: string) => n === set).map((x) => x.order?.id ?? null);
  assert.deepEqual(held(["Kavasa Prime Buckle"], "Kavasa Prime Kubrow Collar Set", [order("b", "buckle", 40)]), [null]);
  assert.deepEqual(held(["Aklex Prime Link", "Lex Prime Barrel", "Example Gem"], "Aklex Prime Set", [order("l", "link", 10), order("b", "barrel", 10), order("g", "gem", 20)]), [null, null, "g"]);
  assert.deepEqual(held(["Lex Prime Barrel"], "Aklex Prime Set", [order("b", "barrel", 40)]), ["b"], "nothing of that set in the trade");
});

// ---------------------------------------------------------------- a Sold still on its way

test("a trade read while the set's Sold is on its way waits for the answer: the part's listing stays, and the sale is logged once", async () => {
  const r = await mark(trade(whole(), 80), [chassis], [], { soldOut: { answered: hand(SET) } });
  assert.deepEqual(r.sent, []);
  assert.deepEqual(copies(r.sales), [[SET, 1, 80, true]]);
});

test("the same for one of two copies: no second one is marked", async () => {
  const r = await mark(trade([line("Example Gem")], 20), [order("g", "gem", 20, 1)], [], { soldOut: { answered: hand("Example Gem", { platinum: 20 }) } });
  assert.deepEqual([r.sent, r.sales.length], [[], 1]);
});

test("a Sold warframe.market refused: its listing is back, and the trade marks that one", async () => {
  const set = order("s", "set", 80);
  const r = await mark(trade(whole(), 80), [chassis], [], { soldOut: { answered: "refused", back: [set, chassis] } });
  assert.deepEqual(r.sent, [["s", 1]]);
  assert.deepEqual(copies(r.sales), [[SET, 1, 80, true]]);
});

test("App.svelte hands over the Solds with no answer yet", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /soldOut: \(\) => \(settings\.market\.soldOut \?\? \[\]\)\.some\(\(x\) => !x\.answer\)/);
});

// ---------------------------------------------------------------- not signed in

/** The reads of one run in order, as the trade effect of App.svelte takes them: what it acts on at each. */
function run(reads: { at: number; linked: boolean; trades: Trade[] }[], session: number | null = SESSION) {
  const X = T as unknown as { SignedOutReads?: new () => { read(linked: boolean, trades: Trade[], session: number | null, now: number): void } };
  const out = X.SignedOutReads ? new X.SignedOutReads() : undefined;
  let first: T.FirstRead | null = null;
  let [read, empty] = [false, false];
  const seen: string[] = [];
  const got = { recent: [] as Trade[], left: [] as Trade[] };
  for (const r of reads) {
    const keys = r.trades.map((t) => T.tradeKey(session, t));
    if (!r.trades.length) empty = true;
    first ??= { at: r.at, had: new Set(keys) };
    out?.read(r.linked, r.trades, session, r.at);
    if (!r.trades.length || !r.linked) continue;
    const m = (T.tradesToMark as (...a: unknown[]) => ReturnType<typeof T.tradesToMark>)(r.trades, session, seen, r.at, !read, empty, first, out);
    if (!m.fresh.length) continue;
    read = true;
    seen.push(...m.fresh);
    got.recent.push(...m.recent);
    got.left.push(...m.before, ...m.untimed);
  }
  return got;
}
const t = trade([line("Example Gem")], 20);
const old = trade([line("Condition Overload", 1, 0)], 15, { uptime: 10, at: SESSION + 10 });
const s = (n: number) => AT * 1000 + n * 1000;

test("a trade made while signed out is logged and left, however the run went before", () => {
  const cases: [string, { at: number; linked: boolean; trades: Trade[] }[]][] = [
    ["signed out from the start", [{ at: s(-60), linked: false, trades: [] }, { at: s(5), linked: false, trades: [t] }, { at: s(60), linked: true, trades: [t] }]],
    ["signed out part way", [{ at: s(-60), linked: true, trades: [old] }, { at: s(-30), linked: false, trades: [old] }, { at: s(5), linked: false, trades: [old, t] }, { at: s(60), linked: true, trades: [old, t] }]],
    ["written to the log only after the sign-in", [{ at: s(-60), linked: true, trades: [] }, { at: s(-30), linked: false, trades: [] }, { at: s(2), linked: true, trades: [] }, { at: s(9), linked: true, trades: [t] }]],
  ];
  for (const [what, reads] of cases) {
    const r = run(reads);
    assert.deepEqual([r.recent.includes(t), r.left.includes(t)], [false, true], what);
  }
});

test("one the log gives no time is left too, also in a log that had trades from before", () => {
  const u = { ...t, at: null };
  const uOld = { ...old, at: null };
  const cases: [string, { at: number; linked: boolean; trades: Trade[] }[]][] = [
    ["part way", [{ at: s(-90), linked: true, trades: [] }, { at: s(-60), linked: true, trades: [uOld] }, { at: s(5), linked: false, trades: [uOld, u] }, { at: s(60), linked: true, trades: [uOld, u] }]],
    ["from the start", [{ at: s(-60), linked: false, trades: [uOld] }, { at: s(5), linked: false, trades: [uOld, u] }, { at: s(60), linked: true, trades: [uOld, u] }]],
  ];
  for (const [what, reads] of cases) {
    const r = run(reads, null);
    assert.deepEqual([r.recent.includes(u), r.left.includes(u)], [false, true], what);
  }
  // Already there at this run's first read: it can be hours old, so nothing is done, as before.
  assert.deepEqual(run(cases[1][1], null).left.includes(uOld), false);
});

test("one with no time first read soon after a sign-in may be from before it: left; a minute later it is marked", () => {
  const u = { ...t, at: null };
  const uOld = { ...old, at: null };
  const before = [{ at: s(-200), linked: true, trades: [] }, { at: s(-190), linked: true, trades: [uOld] }, { at: s(-100), linked: false, trades: [uOld] }, { at: s(0), linked: true, trades: [uOld] }];
  for (const [at, left] of [[2, true], [30, true], [61, false]] as const) {
    const r = run([...before, { at: s(at), linked: true, trades: [uOld, u] }], null);
    assert.deepEqual([r.recent.includes(u), r.left.includes(u)], [!left, left], `${at} s after`);
  }
});

test("a trade made while signed in is marked, after a sign-in too", () => {
  assert.deepEqual(run([{ at: s(-60), linked: true, trades: [] }, { at: s(5), linked: true, trades: [t] }]).recent, [t]);
  assert.deepEqual(run([{ at: s(-60), linked: false, trades: [old] }, { at: s(-30), linked: true, trades: [old] }, { at: s(5), linked: true, trades: [old, t] }]).recent, [t]);
});

test("its notification says why the listing was left, and opens Orders", async () => {
  const r = await mark(t, [order("g", "gem", 20)], [], { leave: true });
  assert.match(r.notice, /left listed on warframe\.market.*while it wasn't signed in to warframe\.market/);
  assert.equal(N.saleNoticePage(r.lines), "market");
});

test("App.svelte notes the sign-in at every run, before it waits for anything, and hands it over", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  const noted = app.indexOf("tradeSignedOut.read(linked, trades, session, Date.now())");
  assert.ok(noted > 0 && noted < app.indexOf("if (!trades.length || !mkt.linked || mkt.ordersAt == null"));
  assert.match(app, /tradesToMark\(.+, tradeSignedOut\);/);
  assert.match(app, /salesOf: \(t, soldByHand\) => salesFromTrade\(.+, soldByHand\)/);
});

// ---------------------------------------------------------------- words

test("a trade with no time and no rank, listed ranked: Sold isn't said to ask, as it doesn't", async () => {
  const five = order("f", "co", 100, 1, { rank: 5 });
  const r = await mark(trade([line("Condition Overload")], 100, { at: null }), [five], [], { leave: true });
  assert.equal(asks(five, r.sales), null);
  assert.match(r.notice, /gave this trade no time, so MyOrbiter can't be sure it was made while it was running and signed in.*lower or remove that listing in Orders/);
  assert.doesNotMatch(r.notice, /asks whether/);
  assert.equal(N.saleNoticePage(r.lines), "market");
  // Listed unranked, it does.
  const zero = order("z", "co", 15, 1, { rank: 0 });
  const asked = await mark(trade([line("Condition Overload")], 15, { at: null }), [zero], [], { leave: true });
  assert.equal(asks(zero, asked.sales)?.count, 1);
  assert.match(asked.notice, /asks whether it is this sale/);
});

test("taken for a sale by hand on a guess: a listing it may have been instead is named, and only then", async () => {
  const intact = order("i", "axi", 5, 1, { subtype: "intact" });
  const relic = trade([line("Axi A1 Relic")], 5);
  const byHand = [hand("Axi A1 Relic", { subtype: "radiant" })];
  const up = await mark(relic, [intact], byHand);
  assert.deepEqual([up.sent, up.sales.length], [[], 1]);
  assert.match(up.notice, /^Taken for the sale you logged by hand.*may still be up.*Orders/);
  assert.equal(N.saleNoticePage(up.lines), "market");
  assert.match((await mark(trade([line("Imprint of Biscuit")], 30), [order("h", "imp", 30)], [hand("Huras Kubrow Imprint")])).notice, /may still be up/);
  // None left up, or only one it can't have been.
  for (const [x, orders, log] of [[relic, [], byHand], [trade([line("Axi A1 Relic [Radiant]")], 20), [intact], [hand("Axi A1 Relic")]]] as [Trade, MyOrder[], Sale[]][]) {
    const none = await mark(x, orders, log);
    assert.match(none.notice, /^Taken for the sale/);
    assert.doesNotMatch(none.notice, /still be up/);
    assert.equal(N.saleNoticePage(none.lines), "sales");
  }
});
