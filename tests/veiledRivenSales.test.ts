// Veiled rivens sold in a trade. The game calls one "Rifle Riven Mod"; warframe.market lists it as
// "Rifle Riven Mod (Veiled)", in two variants (its challenge unrevealed or revealed). The names of
// the eight kinds are the game's published export's and warframe.market's item list's; the trades
// are made up.
import { test } from "node:test";
import assert from "node:assert/strict";
import { markTrades, salesFromTrade, tradeKey, type TradeMarking } from "../src/lib/core/trades";
import { buildModel } from "../src/lib/core/model";
import type { RivenRaw } from "../src/lib/core/rivens";
import { indexItems, salesCoveredByTrades, type MarketItem, type MyOrder } from "../src/lib/core/market";
import { importClosed } from "../src/lib/core/closedOrders";
import { matchOf } from "../src/lib/core/recentTrades";
import { saleNotice, type SoldLine } from "../src/lib/core/saleNotice";
import { soldAfterUnmarked } from "../src/lib/core/soldMarks";
import type { Bundle, InventoryRow, Trade, TradeItem } from "../src/lib/core/types";
import type { Sale, TradeLogEntry } from "../src/lib/backend";

const KINDS = ["Archgun", "Companion Weapon", "Kitgun", "Melee", "Pistol", "Rifle", "Shotgun", "Zaw"];
const items: MarketItem[] = KINDS.map((k) => ({
  id: k,
  slug: `${k.toLowerCase().replace(/ /g, "_")}_riven_mod_veiled`,
  gameRef: k === "Companion Weapon" ? null : `/M/${k}RandomModRare`,
  name: `${k} Riven Mod (Veiled)`,
  maxRank: null,
  subtypes: ["unrevealed", "revealed"],
  tags: k === "Companion Weapon" ? ["mod", "riven"] : ["mod", "riven_mod", "veiled_riven"],
}));
const index = indexItems(items);
const SESSION = 1_792_500_000;
const AT = SESSION + 100;
const order = (id: string, itemId: string, platinum: number, quantity = 1, subtype: string | null = "unrevealed"): MyOrder => ({ id, itemId, type: "sell", platinum, quantity, rank: null, subtype, visible: true, updatedAt: null });
const line = (name: string, count = 1, rank: number | null = 0): TradeItem => ({ name, rank, count });
const trade = (offered: TradeItem[], platinum: number): Trade => ({ uptime: 100, at: AT, partner: "ExampleBuyer", offered, received: [], platinum_offered: 0, platinum_received: platinum });

const PATH = "/Lotus/Upgrades/Mods/Randomized/";
/** Rivens of a kind as an inventory read holds them: unrevealed under `Raw…`, revealed and unveiled ones under one other path. */
const unrevealed = (kind: string, quantity: number): InventoryRow => ({ item_id: `${PATH}Raw${kind}RandomMod`, name: `${kind} Riven Mod`, category: "mod", quantity, mastered: false, image_name: null, rank: null, max_rank: null });
const others = (kind: string, quantity: number): InventoryRow => ({ ...unrevealed(kind, quantity), item_id: `${PATH}${kind}RandomModRare#0`, rank: 0 });
const unveiled = (kind: string, id: string): RivenRaw => ({ type: `${PATH}${kind}RandomModRare`, id, fp: { compat: "x", buffs: [] } }) as unknown as RivenRaw;
interface Read { model: ReturnType<typeof buildModel> | null; rivens: RivenRaw[] | null }
/** The last inventory read, by default from a minute before the trade. */
const read = (inventory: InventoryRow[], rivens: RivenRaw[] | null = [], at: number | null = AT - 60): Read => ({ model: buildModel({ observed_at: at, inventory, catalog: [], relics: [], prices: null } as unknown as Bundle), rivens });
/** Ten unrevealed ones of every kind, and no other riven. */
const PLENTY = read(KINDS.map((k) => unrevealed(k, 10)));

/** Marks one trade against `orders` with a sales log to start from, and says what was sent and logged. */
async function mark(t: Trade, orders: MyOrder[], log: Sale[] = [], held: Read = PLENTY) {
  let sales = log;
  let listed = orders;
  const sent: [string, number][] = [];
  let lines: SoldLine[] | null = null;
  const io: TradeMarking = {
    sales: () => sales,
    setSales: (s) => (sales = s),
    seen: () => {},
    salesOf: (x) => salesFromTrade(x, listed, index, held.model, null, held.rivens),
    orders: () => listed,
    sold: async (o, n) => {
      sent.push([o.id, n]);
      listed = listed.map((x) => (x.id === o.id ? { ...x, quantity: x.quantity - n } : x)).filter((x) => x.quantity > 0);
      return { quantity: n };
    },
    outcome: (_k, l) => (lines = l),
    failed: (_k, e) => assert.fail(String(e)),
    now: () => AT * 1000 + 5000,
  };
  await markTrades([t], SESSION, io);
  return { sales, sent, listed, lines: lines as SoldLine[] | null };
}

test("every kind of veiled riven finds its listing, with (Veiled) in the log or not, and is logged by the market's name", async () => {
  for (const k of KINDS)
    for (const name of [`${k} Riven Mod`, `${k} Riven Mod (Veiled)`])
      for (const rank of [0, null]) {
        const r = await mark(trade([line(name, 1, rank)], 30), [order("o", k, 30), order("other", k === "Rifle" ? "Melee" : "Rifle", 30)]);
        assert.deepEqual(r.sent, [["o", 1]], name);
        assert.equal(r.sales.length, 1);
        assert.equal(r.sales[0].item, `${k} Riven Mod (Veiled)`);
        assert.equal(r.sales[0].rank, null, "no rank, as its listing has none");
        assert.equal(r.lines![0].outcome, "marked");
      }
});

test("4 traded, 4 taken off the listing", async () => {
  const r = await mark(trade([line("Rifle Riven Mod", 4)], 120), [order("o", "Rifle", 30, 6)]);
  assert.deepEqual(r.sent, [["o", 4]]);
  assert.equal(r.listed[0].quantity, 2);
  assert.deepEqual(r.sales.map((s) => [s.quantity, s.platinum]), [[4, 30]]);
});

test("an unveiled riven never closes a veiled listing, whatever its name", async () => {
  for (const name of ["Braton Crita-hexacan", "Rifle Riven Mod", "Rifle Riven Mod (Veiled)"]) {
    const r = await mark(trade([{ ...line(name), riven: true }], 30), [order("o", "Rifle", 30)]);
    assert.deepEqual(r.sent, [], name);
    assert.equal(r.lines![0].outcome, "riven");
    assert.equal(r.sales[0].item, name);
  }
});

test("a riven of the kind's name with a rank isn't taken for a veiled one: nothing is closed, and the player isn't sent to log it twice", async () => {
  const t = trade([line("Rifle Riven Mod", 1, 3)], 30);
  const r = await mark(t, [order("o", "Rifle", 30)]);
  assert.deepEqual(r.sent, []);
  assert.equal(r.sales[0].item, "Rifle Riven Mod", "not given the veiled one's name");
  const { body } = saleNotice(t, r.lines);
  assert.match(body, /not marked sold/);
  assert.doesNotMatch(body, /wasn't listed/);
  // Sold asks nothing about a sale at another rank and would log it again: the words don't send there.
  assert.equal(soldAfterUnmarked({ id: "o", name: "Rifle Riven Mod (Veiled)", rank: null, subtype: "unrevealed" }, r.sales, [], AT * 1000 + 60_000), null);
  assert.doesNotMatch(body, /mark it sold/);
  // With no veiled one of that kind listed, it says just that.
  const none = await mark(t, [order("m", "Melee", 30)]);
  assert.equal(none.lines![0].outcome, "not listed");
});

test("a revealed riven held, but not listed: it may be the one sold, so the unrevealed listing stays and the player is told", async () => {
  const one = trade([line("Rifle Riven Mod")], 30);
  for (const held of [
    read([unrevealed("Rifle", 5), others("Rifle", 1)]),
    // One of the two on that path is unveiled: the other is revealed.
    read([unrevealed("Rifle", 5), others("Rifle", 2)], [unveiled("Rifle", "a")]),
    // Unveiled ones of another kind say nothing of this one.
    read([unrevealed("Rifle", 5), others("Rifle", 1), others("Melee", 1)], [unveiled("Melee", "a")]),
  ]) {
    const r = await mark(one, [order("o", "Rifle", 30)], [], held);
    assert.deepEqual(r.sent, []);
    assert.equal(r.lines![0].outcome, "unsure");
    assert.equal(r.sales.length, 1, "still logged");
    assert.equal(soldAfterUnmarked({ id: "o", name: "Rifle Riven Mod (Veiled)", rank: null, subtype: "unrevealed" }, r.sales, [], AT * 1000 + 60_000)?.count, 1, "Sold asks whether it is this sale");
  }
  // In a mixed trade with something not listed, where no price is compared.
  const mixed = await mark(trade([line("Rifle Riven Mod"), line("Forma")], 30), [order("o", "Rifle", 30)], [], read([unrevealed("Rifle", 5), others("Rifle", 1)]));
  assert.deepEqual(mixed.sent, []);
});

test("no revealed riven held before the trade: the unrevealed listing is closed, unveiled ones held or not", async () => {
  for (const held of [
    read([unrevealed("Rifle", 1)]),
    read([unrevealed("Rifle", 1)], null),
    read([unrevealed("Rifle", 1), others("Rifle", 2)], [unveiled("Rifle", "a"), unveiled("Rifle", "b")]),
    read([unrevealed("Rifle", 1), others("Melee", 1)]),
  ]) assert.deepEqual((await mark(trade([line("Rifle Riven Mod")], 30), [order("o", "Rifle", 30)], [], held)).sent, [["o", 1]]);
});

test("an inventory read that can't tell which riven was sold closes nothing", async () => {
  const cases: [string, Read][] = [
    ["no model", { model: null, rivens: null }],
    ["never read", read([], null, null)],
    ["read after the trade: a revealed one sold is gone from it", read([unrevealed("Rifle", 5)], [], AT + 5)],
    ["read over 3 hours before the trade: one may have been revealed or bought since", read([unrevealed("Rifle", 5)], [], AT - 3 * 3600 - 1)],
    ["read at an unknown time", read([unrevealed("Rifle", 5)], [], null)],
    ["the unveiled ones aren't known", read([unrevealed("Rifle", 5), others("Rifle", 1)], null)],
    ["fewer unrevealed ones held than sold", read([unrevealed("Rifle", 1)])],
    ["none of that kind held", read([unrevealed("Melee", 5)])],
  ];
  for (const [what, held] of cases) {
    const r = await mark(trade([line("Rifle Riven Mod", 2)], 60), [order("o", "Rifle", 30, 2)], [], held);
    assert.deepEqual(r.sent, [], what);
    assert.equal(r.lines![0].outcome, "unsure", what);
  }
  // A trade the log gives no time can't be placed before or after the read.
  assert.deepEqual((await mark({ ...trade([line("Rifle Riven Mod")], 30), at: null }, [order("o", "Rifle", 30)])).sent, []);
});

test("an inventory read of exactly 3 hours before the trade still says which riven was sold", async () => {
  assert.deepEqual((await mark(trade([line("Rifle Riven Mod")], 30), [order("o", "Rifle", 30)], [], read([unrevealed("Rifle", 5)], [], AT - 3 * 3600))).sent, [["o", 1]]);
});

test("not sure which riven was sold: the notification says Sold asks for ten minutes only, and what to do after", async () => {
  const t = trade([line("Rifle Riven Mod")], 30);
  const r = await mark(t, [order("o", "Rifle", 30)], [], read([unrevealed("Rifle", 5), others("Rifle", 1)]));
  const asks = (minutes: number) => soldAfterUnmarked({ id: "o", name: "Rifle Riven Mod (Veiled)", rank: null, subtype: "unrevealed" }, r.sales, [], AT * 1000 + 5000 + minutes * 60_000);
  assert.equal(asks(9)?.count, 1);
  assert.equal(asks(10), null, "after ten minutes Sold asks nothing and would log it again");
  const { body } = saleNotice(t, r.lines);
  assert.match(body, /not marked sold/);
  assert.match(body, /Sold on it in Orders in the next ten minutes asks whether it is this sale/);
  assert.match(body, /After that, lower or remove the listing instead: Sold would log the sale a second time/);
});

test("which variant was sold isn't in the log: with the revealed one listed nothing is closed, and the player is told", async () => {
  const revealed = order("r", "Rifle", 30, 1, "revealed");
  for (const orders of [[revealed], [order("u", "Rifle", 30), revealed], [revealed, order("u", "Rifle", 30, 1, null)]]) {
    const r = await mark(trade([line("Rifle Riven Mod")], 30), orders);
    assert.deepEqual(r.sent, []);
    assert.match(saleNotice(trade([line("Rifle Riven Mod")], 30), r.lines).body, /not marked sold/);
    // Sold on that listing soon after asks whether it is this sale, rather than log it again.
    const o = orders[0];
    assert.equal(soldAfterUnmarked({ id: o.id, name: "Rifle Riven Mod (Veiled)", rank: null, subtype: o.subtype }, r.sales, [], AT * 1000 + 60_000)?.count, 1);
  }
  // Listings of it at prices nobody paid: not known which either.
  const two = await mark(trade([line("Rifle Riven Mod")], 31), [order("a", "Rifle", 30), order("b", "Rifle", 35)]);
  assert.deepEqual(two.sent, []);
  assert.match(saleNotice(trade([line("Rifle Riven Mod")], 31), two.lines).body, /not marked sold/);
  // Among several items, said beside its own.
  const mixed = await mark(trade([line("Rifle Riven Mod"), line("Melee Riven Mod")], 60), [revealed, order("m", "Melee", 30)]);
  assert.deepEqual(mixed.sent, [["m", 1]]);
  assert.match(saleNotice(trade([line("Rifle Riven Mod"), line("Melee Riven Mod")], 60), mixed.lines).body, /Rifle Riven Mod \(Veiled\) \(not marked sold: not sure which\)/);
});

test("a veiled riven that isn't listed is said not to be", async () => {
  const r = await mark(trade([line("Rifle Riven Mod")], 30), []);
  assert.equal(r.lines![0].outcome, "not listed");
  assert.equal(r.sales[0].item, "Rifle Riven Mod (Veiled)");
});

test("a sale logged under the short name is the same sale: not logged, marked or imported again", async () => {
  const t = trade([line("Rifle Riven Mod", 2)], 60);
  const old: Sale = { at: AT * 1000, item: "Rifle Riven Mod", rank: 0, quantity: 2, platinum: 30, trade: tradeKey(SESSION, t) };
  const again = await mark(t, [order("o", "Rifle", 30, 2)], [old]);
  assert.deepEqual(again.sent, []);
  assert.deepEqual(again.sales, [old]);
  // Its closed order on warframe.market, imported.
  const r = importClosed([old], [{ id: "c1", kind: "sell", slug: "rifle_riven_mod_veiled", name: "Rifle Riven Mod (Veiled)", rank: null, quantity: 2, platinum: 30, closedAt: new Date(AT * 1000 + 60_000).toISOString() }]);
  assert.deepEqual([r.added, r.matched, r.sales.length], [0, 1, 1]);
  // Copy recent trades still finds it, and one under the market's name.
  const key = old.trade!;
  assert.match(matchOf(line("Rifle Riven Mod", 2), key, [old], []), /^logged as 2 × Rifle Riven Mod at 30p/);
  assert.match(matchOf(line("Rifle Riven Mod", 2), key, [{ ...old, item: "Rifle Riven Mod (Veiled)", rank: null }], []), /^logged as 2 × Rifle Riven Mod \(Veiled\)/);
});

test("a sale logged by hand under the market's name is claimed by the trade, and Stats counts it once", async () => {
  const hand: Sale = { at: AT * 1000 - 60_000, item: "Rifle Riven Mod (Veiled)", rank: null, quantity: 1, platinum: 30 };
  const t = trade([line("Rifle Riven Mod")], 30);
  const r = await mark(t, [order("o", "Rifle", 30)], [hand]);
  assert.deepEqual(r.sent, []);
  assert.deepEqual(r.sales, [{ ...hand, trade: tradeKey(SESSION, t) }]);
  const entry: TradeLogEntry = { key: "other|1", at: AT * 1000, partner: "ExampleBuyer", offered: t.offered, received: [], platOut: 0, platIn: 30 };
  assert.equal(salesCoveredByTrades([hand], [entry]).get(hand), 1);
  // Another kind, or a ranked riven of the kind's name, is another sale.
  assert.equal(salesCoveredByTrades([hand], [{ ...entry, offered: [line("Melee Riven Mod")] }]).size, 0);
  assert.equal(salesCoveredByTrades([hand], [{ ...entry, offered: [line("Rifle Riven Mod", 1, 3)] }]).size, 0);
});
