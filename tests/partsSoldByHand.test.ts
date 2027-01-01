// The parts of a set marked Sold one by one before the set's trade is read: the set's listing stays
// and the sale is logged once. And a riven given while MyOrbiter wasn't signed in: its auction is
// never closed by itself. The trades are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as T from "../src/lib/core/trades";
import * as N from "../src/lib/core/saleNotice";
import * as R from "../src/lib/core/rivenSold";
import type { MyAuction, RivenMeta } from "../src/lib/core/rivens";
import { indexItems, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { buildModel, type Model } from "../src/lib/core/model";
import type { RecipeData } from "../src/lib/core/buildPlan";
import type { Trade, TradeItem } from "../src/lib/core/types";
import { emptyBundle, type Sale } from "../src/lib/backend";

const comp = (frame: string, n: string, itemCount = 1) => ({ uniqueName: `/Lotus/Types/Recipes/WarframeRecipes/${frame}Prime${n}Blueprint`, name: n, ducats: 45, itemCount });
const prime = (frame: string, components: unknown[]) => ({ uniqueName: `/Lotus/Powersuits/${frame}/${frame}Prime`, name: `${frame} Prime`, category: "Warframes", masterable: true, isPrime: true, components });
const model = buildModel({
  observed_at: 1, inventory: [], relics: [], prices: { prices: {}, max_rank_prices: {} },
  catalog: [prime("Nekros", ["Blueprint", "Chassis", "Systems"].map((n) => (n === "Blueprint" ? { ...comp("Nekros", ""), name: n } : comp("Nekros", n)))), prime("Mag", [comp("Mag", "Chassis"), comp("Mag", "Systems", 2)])],
} as unknown as Parameters<typeof buildModel>[0]);
const emptyModel = buildModel(emptyBundle() as unknown as Parameters<typeof buildModel>[0]);
const [BP, CHASSIS, SYSTEMS] = ["Nekros Prime Blueprint", "Nekros Prime Chassis Blueprint", "Nekros Prime Systems Blueprint"];
const PARTS = [BP, CHASSIS, SYSTEMS];
const SET = "Nekros Prime Set";
const item = (id: string, name: string, tags: string[]): MarketItem => ({ id, slug: id, gameRef: null, name, maxRank: null, subtypes: null, tags });
const index = indexItems([
  item("set", SET, ["set", "prime"]),
  ...PARTS.map((name, i) => item(`p${i}`, name, ["prime"])),
  item("mset", "Mag Prime Set", ["set", "prime"]),
  item("m0", "Mag Prime Chassis Blueprint", ["prime"]),
  item("m1", "Mag Prime Systems Blueprint", ["prime"]),
  item("gem", "Example Gem", ["gem"]),
]);
const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const NOW = AT * 1000 + 5000;
const order = (id: string, itemId: string, platinum: number, quantity = 1): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype: null, visible: true, updatedAt: null });
const line = (name: string, count = 1): TradeItem => ({ name, rank: null, count });
const trade = (offered: TradeItem[], platinum: number, more: Partial<Trade> = {}): Trade => ({ uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum, ...more });
/** A sale as a Sold click on Orders logs it. */
const hand = (name: string, more: Partial<Sale> = {}): Sale => ({ at: AT * 1000 - 120_000, item: name, rank: null, quantity: 1, platinum: 25, ...more });
const whole = (n = 1) => PARTS.map((p) => line(p, n));
const set = order("s", "set", 80);

async function mark(t: Trade, orders: MyOrder[], log: Sale[], m: Model | null = model, o: { index?: typeof index; recipes?: RecipeData | null } = {}) {
  let sales = log;
  let listed = orders;
  const sent: [string, number][] = [];
  let lines: N.SoldLine[] | null = null;
  await T.markTrades([t], SESSION, {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x, byHand) => (T.salesFromTrade as (...a: unknown[]) => T.TradeSale[] | null)(x, listed, o.index ?? index, m, null, null, byHand, o.recipes ?? null),
    orders: () => listed,
    sold: async (x, want) => {
      const n = Math.min(want, listed.find((y) => y.id === x.id)!.quantity);
      sent.push([x.id, n]);
      listed = listed.map((y) => (y.id === x.id ? { ...y, quantity: y.quantity - n } : y)).filter((y) => y.quantity > 0);
      return { quantity: n };
    },
    outcome: (_k, l) => (lines = l),
    failed: (_k, e) => assert.fail(String(e)),
    now: () => NOW,
  });
  return { sales, sent, lines: lines as N.SoldLine[] | null, notice: N.saleNotice(t, lines).body };
}
/** The log by item: copies, sorted. */
const logged = (sales: Sale[]) => {
  const n = new Map<string, number>();
  for (const s of sales) n.set(s.item, (n.get(s.item) ?? 0) + s.quantity);
  return [...n].sort(([a], [b]) => (a < b ? -1 : 1));
};
const STILL = /No listing in this trade was marked sold on warframe\.market\. Still listed: (.*)\. Lower or remove what sold in Orders\./;
const up = (notice: string) => STILL.exec(notice)?.[1].split(", ") ?? null;

// ---------------------------------------------------------------- parts sold by hand

for (const [what, m] of [["parts known", model], ["empty item list", emptyModel], ["no inventory read", null]] as [string, Model | null][])
  test(`every part marked Sold with the set still listed: the set's listing stays, the sale is logged once, and the player is told (${what})`, async () => {
    const r = await mark(trade(whole(), 75), [set], PARTS.map((p) => hand(p)), m);
    assert.deepEqual(r.sent, []);
    assert.deepEqual(logged(r.sales), PARTS.map((p) => [p, 1]).sort());
    assert.ok(r.sales.every((s) => s.trade === T.tradeKey(SESSION, trade([], 0))), "each is the trade's");
    // The player is told the set is still up, and the notification opens Orders.
    assert.match(r.notice, /Already in your sales log\./);
    assert.deepEqual(up(r.notice), [SET]);
    assert.equal(N.saleNoticePage(r.lines), "market");
    // Handled again: still those sales, and the same words.
    const again = await mark(trade(whole(), 75), [set], r.sales, m);
    assert.deepEqual([again.sent, again.sales, again.notice], [[], r.sales, r.notice]);
    // A part's own listing, which its Sold has lowered, isn't named: only the set's.
    const own = await mark(trade(whole(), 75), [set, order("c", "p1", 15, 2)], PARTS.map((p) => hand(p)), m);
    assert.deepEqual([own.sent, up(own.notice)], [[], [SET]]);
    // The set not listed: nothing to look at.
    const none = await mark(trade(whole(), 75), [], PARTS.map((p) => hand(p)), m);
    assert.deepEqual(logged(none.sales), PARTS.map((p) => [p, 1]).sort());
    assert.equal(up(none.notice), null);
    assert.equal(N.saleNoticePage(none.lines), "sales");
  });

test("only some of the parts marked Sold when the trade is read: the others are logged, nothing is closed, and the player is told", async () => {
  for (const clicked of [[BP], [CHASSIS], [BP, SYSTEMS]]) {
    // The chassis has a listing of its own: with the set's, it stays.
    for (const orders of [[set], [set, order("c", "p1", 15, 2)]]) {
      const r = await mark(trade(whole(), 75), orders, clicked.map((p) => hand(p)));
      assert.deepEqual(r.sent, [], clicked.join());
      assert.deepEqual(logged(r.sales), PARTS.map((p) => [p, 1]).sort(), clicked.join());
      assert.ok(up(r.notice)?.includes(SET), r.notice);
      if (orders.length > 1 && !clicked.includes(CHASSIS)) assert.ok(up(r.notice)?.includes(CHASSIS), r.notice);
      assert.doesNotMatch(r.notice, /not listed|wasn't listed|weren't listed/);
      assert.equal(N.saleNoticePage(r.lines), "market");
      // Handled again: nothing more is logged or closed.
      const again = await mark(trade(whole(), 75), orders, r.sales);
      assert.deepEqual([again.sent, again.sales], [[], r.sales], clicked.join());
    }
  }
});

test("two sets traded, the parts of one marked Sold: the other is logged as a set, and nothing is closed", async () => {
  const r = await mark(trade(whole(2), 155), [order("s", "set", 80, 2)], PARTS.map((p) => hand(p)));
  assert.deepEqual(r.sent, []);
  assert.deepEqual(logged(r.sales), [...PARTS.map((p): [string, number] => [p, 1]), [SET, 1]].sort());
  assert.deepEqual(up(r.notice), [SET]);
  // The set of the first sold by hand and the parts of the second: both counted.
  const both = await mark(trade(whole(2), 155), [set], [hand(SET, { platinum: 80 }), ...PARTS.map((p) => hand(p))]);
  assert.deepEqual([both.sent, logged(both.sales)], [[], [...PARTS.map((p): [string, number] => [p, 1]), [SET, 1]].sort()]);
});

test("a part the set takes two of: one sale by hand of two, or two of one", async () => {
  const [c, s] = ["Mag Prime Chassis Blueprint", "Mag Prime Systems Blueprint"];
  for (const log of [[hand(c), hand(s, { quantity: 2 })], [hand(c), hand(s), hand(s)], [hand(s)]]) {
    const r = await mark(trade([line(c), line(s, 2)], 60), [order("m", "mset", 60)], log);
    assert.deepEqual(r.sent, []);
    assert.deepEqual(logged(r.sales), [[c, 1], [s, 2]]);
  }
});

test("something else in such a trade is logged and its listing left, and the player is told", async () => {
  const r = await mark(trade([...whole(), line("Example Gem")], 90), [set, order("g", "gem", 10)], PARTS.map((p) => hand(p)));
  assert.deepEqual(r.sent, []);
  assert.deepEqual(logged(r.sales), [["Example Gem", 1], ...PARTS.map((p): [string, number] => [p, 1])].sort());
  assert.deepEqual(up(r.notice)?.sort(), ["Example Gem", SET].sort());
});

test("sales of parts by hand that aren't this trade's change nothing: the set's listing closes", async () => {
  for (const [what, offered, log] of [
    ["none", whole(), []],
    ["over ten minutes before", whole(), PARTS.map((p) => hand(p, { at: AT * 1000 - 11 * 60_000 }))],
    ["another trade's", whole(), PARTS.map((p) => hand(p, { trade: "other|1" }))],
    ["a loose chassis traded beside the set", [line(BP), line(CHASSIS, 2), line(SYSTEMS)], [hand(CHASSIS)]],
  ] as [string, TradeItem[], Sale[]][]) {
    const r = await mark(trade(offered, 80), [set], log);
    assert.deepEqual(r.sent, [["s", 1]], what);
    assert.equal(r.sales.filter((s) => s.item === SET).length, 1, what);
  }
});

test("the player is told that Sold on the set still listed logs the sale again, unless Sold there asks", async () => {
  const AGAIN = /Lower or remove what sold in Orders\. Sold on Nekros Prime Set there would log this sale a second time\./;
  for (const m of [model, emptyModel, null]) assert.match((await mark(trade(whole(), 75), [set], PARTS.map((p) => hand(p)), m)).notice, AGAIN);
  // Some of the parts marked.
  assert.match((await mark(trade(whole(), 75), [set], [hand(BP)])).notice, AGAIN);
  // Two sets, the parts of one marked: the other is logged as the set, and Sold on it asks.
  const two = await mark(trade(whole(2), 155), [order("s", "set", 80, 2)], PARTS.map((p) => hand(p)));
  assert.doesNotMatch(two.notice, /would log this sale/);
  // Only something else still listed: nothing about a set.
  assert.doesNotMatch((await mark(trade([...whole(), line("Example Gem")], 90), [order("g", "gem", 10)], PARTS.map((p) => hand(p)))).notice, /would log this sale/);
});

// ---------------------------------------------------------------- a set's parts, from the Foundry recipes

const R_ = "/Lotus/Types/Recipes";
const at = (id: string, name: string, gameRef: string, tags = ["prime"]): MarketItem => ({ ...item(id, name, tags), gameRef });
/** As warframe.market gives them: a frame's parts by their blueprints' paths, a weapon's by their own. */
const real = [
  at("set", SET, "/Lotus/Powersuits/Necro/NekrosPrime", ["set", "prime"]),
  at("p0", BP, `${R_}/WarframeRecipes/NekrosPrimeBlueprint`),
  at("p1", CHASSIS, `${R_}/WarframeRecipes/NekrosPrimeChassisBlueprint`),
  at("p2", SYSTEMS, `${R_}/WarframeRecipes/NekrosPrimeSystemsBlueprint`),
  at("vset", "Vasto Prime Set", "/Lotus/Weapons/Tenno/Pistols/PrimeVasto/PrimeVastoPistol", ["set", "prime"]),
  at("aset", "Akvasto Prime Set", "/Lotus/Weapons/Tenno/Pistols/PrimeVasto/AkPrimeVasto/AkPrimeVastoPistol", ["set", "prime"]),
  at("a0", "Akvasto Prime Blueprint", `${R_}/Weapons/AkvastoPrimeBlueprint`),
  at("a1", "Akvasto Prime Link", `${R_}/Weapons/WeaponParts/AkvastoPrimeLink`),
  at("oset", "Onorix Set", "/Lotus/Weapons/Tenno/Melee/Onorix", ["set"]),
  at("o1", "Onorix Blade", `${R_}/Weapons/WeaponParts/OnorixBlade`, ["component"]),
  at("o2", "Onorix Handle", `${R_}/Weapons/WeaponParts/OnorixHandle`, ["component"]),
];
const realIndex = indexItems(real);
/** As the game's recipes give them: a frame's parts by their built paths, the item's own blueprint left out. */
const recipes: RecipeData = {
  checkedAt: 1, names: {},
  recipes: {
    "/Lotus/Powersuits/Necro/NekrosPrime": { c: 25000, i: [[`${R_}/WarframeRecipes/NekrosPrimeChassisComponent`, 1], [`${R_}/WarframeRecipes/NekrosPrimeSystemsComponent`, 1], ["/Lotus/Types/Items/MiscItems/OrokinCell", 3]] },
    "/Lotus/Weapons/Tenno/Pistols/PrimeVasto/AkPrimeVasto/AkPrimeVastoPistol": { c: 15000, i: [["/Lotus/Weapons/Tenno/Pistols/PrimeVasto/PrimeVastoPistol", 1], ["/Lotus/Weapons/Tenno/Pistols/PrimeVasto/PrimeVastoPistol", 1], [`${R_}/Weapons/WeaponParts/AkvastoPrimeLink`, 1]] },
    "/Lotus/Weapons/Tenno/Melee/Onorix": { c: 15000, i: [[`${R_}/Weapons/WeaponParts/OnorixBlade`, 1], [`${R_}/Weapons/WeaponParts/OnorixBlade`, 1], [`${R_}/Weapons/WeaponParts/OnorixHandle`, 1]] },
  },
};
const byRecipe = { index: realIndex, recipes };
const TWICE = /in your sales log twice/;

test("a set sold by hand with no inventory read: the Foundry recipes tell its parts, so the sale is logged once", async () => {
  for (const [what, m] of [["no inventory read", null], ["empty item list", emptyModel]] as [string, Model | null][]) {
    const log = [hand(SET, { platinum: 80 })];
    const r = await mark(trade(whole(), 80), [order("c", "p1", 15)], log, m, byRecipe);
    assert.deepEqual([r.sent, logged(r.sales)], [[], [[SET, 1]]], what);
    assert.match(r.notice, /Already in your sales log\./, what);
    assert.doesNotMatch(r.notice, TWICE, what);
    const again = await mark(trade(whole(), 80), [], r.sales, m, byRecipe);
    assert.deepEqual([again.sent, again.sales], [[], r.sales], what);
    // Another copy of the set still listed: it stays, and isn't said to be what sold.
    const left = await mark(trade(whole(), 80), [set], log, m, byRecipe);
    assert.deepEqual([left.sent, logged(left.sales), up(left.notice)], [[], [[SET, 1]], null], what);
  }
  // Counts, and a weapon that takes another whole one; a set that isn't prime.
  for (const [name, parts] of [["Akvasto Prime Set", [line("Akvasto Prime Blueprint"), line("Akvasto Prime Link")]], ["Onorix Set", [line("Onorix Blade", 2), line("Onorix Handle")]]] as [string, TradeItem[]][]) {
    const r = await mark(trade(parts, 30), [], [hand(name)], null, byRecipe);
    assert.deepEqual(logged(r.sales), [[name, 1]]);
    assert.doesNotMatch(r.notice, TWICE);
  }
});

test("a set sold by hand, its parts told by the recipes: what the trade holds beside it is logged, and nothing is closed", async () => {
  // A loose chassis beside the set.
  const beside = await mark(trade([line(BP), line(CHASSIS, 2), line(SYSTEMS)], 95), [order("c", "p1", 15), set], [hand(SET)], null, byRecipe);
  assert.deepEqual([beside.sent, logged(beside.sales)], [[], [[CHASSIS, 1], [SET, 1]]]);
  assert.ok(up(beside.notice)?.includes(CHASSIS), beside.notice);
  // Two sets, one sold by hand.
  const two = await mark(trade(whole(2), 160), [set], [hand(SET)], null, byRecipe);
  assert.deepEqual([two.sent, logged(two.sales), up(two.notice)], [[], [[SET, 2]], [SET]]);
  // Not the whole set: the part is a sale of its own, and its listing is left as before.
  const part = await mark(trade([line(CHASSIS)], 15), [order("c", "p1", 15)], [hand(SET)], null, byRecipe);
  assert.deepEqual([part.sent, logged(part.sales)], [[], [[CHASSIS, 1], [SET, 1]]]);
  for (const r of [beside, two, part]) {
    assert.doesNotMatch(r.notice, TWICE);
    assert.doesNotMatch(r.notice, /doesn't know that set's parts/);
  }
});

test("the recipes close nothing: with no set sold by hand, a trade is read as without them", async () => {
  for (const orders of [[set], [order("c", "p1", 15)], [set, order("c", "p1", 15)]])
    for (const log of [[], [hand(CHASSIS)], PARTS.map((p) => hand(p))]) {
      const [a, b] = [await mark(trade(whole(), 75), orders, log, null, byRecipe), await mark(trade(whole(), 75), orders, log, null, { index: realIndex })];
      assert.deepEqual([a.sent, a.sales, a.notice], [b.sent, b.sales, b.notice]);
    }
});

test("one loose part sold by hand while its set is listed: the set isn't said to be what sold when the recipes tell it takes more", async () => {
  const r = await mark(trade([line(CHASSIS)], 25), [set], [hand(CHASSIS)], null, byRecipe);
  assert.deepEqual([r.sent, up(r.notice), N.saleNoticePage(r.lines)], [[], null, "sales"]);
  // Not known: said, to be safe.
  assert.deepEqual(up((await mark(trade([line(CHASSIS)], 25), [set], [hand(CHASSIS)], null, { index: realIndex })).notice), [SET]);
});

test("parts the recipes and warframe.market's list don't agree on aren't known: the set and its parts are both logged, and the player is told", async () => {
  const without = (path: string): RecipeData => ({ ...recipes, recipes: Object.fromEntries(Object.entries(recipes.recipes).map(([k, v]) => [k, { ...v, i: v.i.filter(([p]) => !p.includes(path)) }])) });
  for (const [what, o] of [
    ["recipes not read", { index: realIndex, recipes: null }],
    ["no recipe for the set", { index: realIndex, recipes: { ...recipes, recipes: {} } }],
    ["a part the recipe lacks", { index: realIndex, recipes: without("Systems") }],
    ["a part the market's list lacks", { index: indexItems(real.filter((x) => x.id !== "p2")), recipes }],
    ["the set's own blueprint not in the market's list", { index: indexItems(real.filter((x) => x.id !== "p0")), recipes }],
  ] as [string, { index: typeof index; recipes: RecipeData | null }][]) {
    const r = await mark(trade(whole(), 80), [], [hand(SET)], null, o);
    assert.deepEqual([r.sent, logged(r.sales)], [[], [...PARTS.map((p): [string, number] => [p, 1]), [SET, 1]].sort()], what);
    assert.match(r.notice, TWICE, what);
  }
});

test("App.svelte hands the recipes over", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /salesOf: \(t, soldByHand\) => salesFromTrade\(.+, soldByHand, recipes\)/);
});

// ---------------------------------------------------------------- a riven, not signed in

const meta: RivenMeta = { weapons: [{ slug: "braton", gameRef: "/W/Braton", name: "Braton", group: "primary", rivenType: "rifle" }], attributes: [] };
const auction = { id: "a1", weapon: "braton", name: "crita-hexacan", starting: 100, buyout: 100, topBid: null, closed: false, visible: true, private: false, note: "", minRep: 0, updated: "", attributes: [], rerolls: 0, mr: 8, rank: 0, polarity: "madurai" } as MyAuction;
const given: TradeItem = { name: "Braton Crita-hexacan", rank: 0, count: 1, riven: true };
const s = (n: number) => AT * 1000 + n * 1000;

/** What becomes of the riven's auction when it is decided at the last of `reads`, as App.svelte's two effects take them. */
function decided(t: Trade, reads: { at: number; linked: boolean; has: boolean }[]) {
  const out = new T.SignedOutReads();
  const X = T as unknown as { madeSignedOut?: (t: Trade, session: number | null, out: T.SignedOutReads) => boolean };
  let seen: { at: number; firstRead: boolean } | null = null;
  for (const r of reads) {
    out.read(r.linked, r.has ? [t] : [], SESSION, r.at);
    if (r.has) seen ??= { at: r.at, firstRead: r === reads[0] };
  }
  const now = reads.at(-1)!.at;
  const recent = R.rivenRecent(t, now, { ...seen!, signedOut: X.madeSignedOut?.(t, SESSION, out) } as Parameters<typeof R.rivenRecent>[2], reads[0].at);
  return R.rivenVerdict({ trade: t, item: t.offered[0], autoTrades: true, linked: true, recent, auctions: [auction], meta, held: { rivens: [], at: AT * 1000 - 600_000 }, seen: seen!.at, sameRead: true });
}

test("a riven given while MyOrbiter ran but wasn't signed in: after signing in its auction is left and the player told why", () => {
  const timed = trade([given], 120);
  const untimed = { ...timed, at: null };
  for (const [what, t, reads] of [
    ["signed out from the start", timed, [[-60, false, false], [5, false, true], [60, true, true]]],
    ["signed out part way", timed, [[-60, true, false], [-30, false, false], [5, false, true], [60, true, true]]],
    ["written to the log only after the sign-in", timed, [[-60, true, false], [-30, false, false], [2, true, false], [9, true, true]]],
    ["no time in the log", untimed, [[-60, true, false], [-30, false, false], [5, false, true], [60, true, true]]],
    ["no time in the log, read just after the sign-in", untimed, [[-60, true, false], [-30, false, false], [2, true, false], [9, true, true]]],
  ] as [string, Trade, [number, boolean, boolean][]][]) {
    const v = decided(t, reads.map(([at, linked, has]) => ({ at: s(at), linked, has })));
    assert.equal(v.do, "tell", what);
    assert.match(v.do === "tell" ? v.why : "", /from before it last signed in to warframe\.market/, what);
  }
});

test("a riven given while signed in still has its auction closed, after an earlier sign-in too", () => {
  const t = trade([given], 120);
  assert.equal(decided(t, [[-60, true, false], [5, true, true]].map(([at, linked, has]) => ({ at: s(at as number), linked: !!linked, has: !!has }))).do, "close");
  assert.equal(decided(t, [[-90, false, false], [-60, true, false], [5, true, true]].map(([at, linked, has]) => ({ at: s(at as number), linked: !!linked, has: !!has }))).do, "close");
});

test("App.svelte decides a riven by the same note of the sign-in as the listings, taken before it", () => {
  const app = readFileSync(new URL("../src/App.svelte", import.meta.url), "utf8");
  assert.match(app, /rivenRecent\(t, now, \{.*signedOut: madeSignedOut\(t, session, tradeSignedOut\) \}/);
  const [noted, step] = ["tradeSignedOut.read(linked, trades, session, Date.now())", "rivenTradeStep({"].map((x) => app.indexOf(x));
  assert.ok(noted >= 0 && step >= 0, "both are there");
  assert.ok(noted < step);
});

test("the Guide says what happens to a trade made while signed out, and the feature list that a set of unknown parts is logged twice", () => {
  const read = (f: string) => readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
  assert.match(read("src/lib/tabs/Guide.svelte"), /made while MyOrbiter ran but wasn't signed in to warframe\.market, which is logged once you sign in/);
  const limits = read("docs/features.md").split("## Known limits")[1].split("\n## ")[0];
  assert.match(limits, /A set marked sold by hand and then traded, while MyOrbiter doesn't know which parts make it .* is in the sales log twice/);
});
